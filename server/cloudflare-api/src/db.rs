use std::{
    future::{Ready, ready},
    ops::{Deref, DerefMut},
};
use tokio_postgres::{Client, GenericClient, tls::TlsConnect, types::Type};
use worker::{Env, Socket, State, js_sys, wasm_bindgen_futures, worker_sys};

use crate::auth::ApiError;

pub struct DbClient {
    client: Client,
    _socket: SessionSocket,
}

impl Deref for DbClient {
    type Target = Client;
    fn deref(&self) -> &Client {
        &self.client
    }
}

impl DerefMut for DbClient {
    fn deref_mut(&mut self) -> &mut Client {
        &mut self.client
    }
}

// Keep a handle to both halves of the transport, including after a TLS upgrade.
struct SessionSocket(worker_sys::Socket);

impl Drop for SessionSocket {
    fn drop(&mut self) {
        if let Ok(closed) = self.0.close() {
            wasm_bindgen_futures::spawn_local(async move {
                let _ = wasm_bindgen_futures::JsFuture::from(closed).await;
            });
        }
    }
}

impl TlsConnect<Socket> for &mut SessionSocket {
    type Stream = Socket;
    type Error = std::io::Error;
    type Future = Ready<Result<Socket, Self::Error>>;

    fn connect(self, _plain: Socket) -> Self::Future {
        ready(
            self.0
                .start_tls()
                .map(|tls| {
                    self.0 = tls.clone();
                    tls.into()
                })
                .map_err(|_| std::io::Error::other("PostgreSQL TLS upgrade failed")),
        )
    }
}

pub async fn connect(env: &Env, state: &State) -> Result<DbClient, ()> {
    connect_binding(env, state, "DB").await
}

pub(crate) async fn connect_history_cache(env: &Env, state: &State) -> Result<DbClient, ()> {
    connect_binding(env, state, "DB_CACHED").await
}

async fn connect_binding(env: &Env, state: &State, binding: &str) -> Result<DbClient, ()> {
    let hyperdrive = env.hyperdrive(binding).map_err(|_| ())?;
    let config = hyperdrive
        .connection_string()
        .parse::<tokio_postgres::Config>()
        .map_err(|_| ())?;
    let options = js_sys::Object::new();
    js_sys::Reflect::set(&options, &"secureTransport".into(), &"starttls".into())
        .map_err(|_| ())?;
    let address = format!("{}:{}", hyperdrive.host(), hyperdrive.port());
    let mut socket =
        SessionSocket(worker_sys::connect(address.into(), options.into()).map_err(|_| ())?);
    let (client, connection) = config
        .connect_raw(Socket::from(socket.0.clone()), &mut socket)
        .await
        .map_err(|_| ())?;
    state.wait_until(async move {
        // PostgreSQL driver errors may contain credentials or query values.
        let _ = connection.await;
    });
    Ok(DbClient {
        client,
        _socket: socket,
    })
}

pub(crate) async fn snowflake<C: GenericClient + Sync>(client: &C) -> Result<i64, ApiError> {
    // ID 1023 is reserved for the Worker connected to the staging database.
    let row = client.query_typed_opt(
        "WITH clock AS (SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint - 1704067200000 AS ms)
         INSERT INTO snowflake_workers AS w (worker_id,last_ms,sequence)
         SELECT 1023,ms,0 FROM clock WHERE ms BETWEEN 1 AND 2199023255551
         ON CONFLICT (worker_id) DO UPDATE SET last_ms=EXCLUDED.last_ms,
           sequence=CASE WHEN EXCLUDED.last_ms > w.last_ms THEN 0 ELSE w.sequence + 1 END
         WHERE EXCLUDED.last_ms > w.last_ms OR (EXCLUDED.last_ms=w.last_ms AND w.sequence<4095)
         RETURNING last_ms,sequence", &[],
    ).await?.ok_or_else(ApiError::unavailable)?;
    let millis: i64 = row.try_get(0)?;
    let sequence: i32 = row.try_get(1)?;
    Ok((millis << 22) | (1023_i64 << 12) | i64::from(sequence))
}

pub(crate) async fn lock_pair<C: GenericClient + Sync>(
    client: &C,
    first: i64,
    second: i64,
) -> Result<(), ApiError> {
    let (lo, hi) = (first.min(second), first.max(second));
    client
        .query_typed_one(
            "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
            &[(&format!("social:{lo}:{hi}"), Type::TEXT)],
        )
        .await?;
    Ok(())
}
