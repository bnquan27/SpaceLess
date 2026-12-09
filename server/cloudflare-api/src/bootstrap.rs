use serde_json::{Map, Value, json};
use tokio_postgres::{Client, IsolationLevel, types::Type};
use worker::{Env, Request, Response};

use crate::auth::{self, ApiError};
use crate::realtime;

pub(crate) async fn handle(
    req: Request,
    client: &mut Client,
    secret: &[u8],
    env: &Env,
) -> Result<Response, ApiError> {
    let actor = auth::actor(&req, secret)?;
    let tx = client
        .build_transaction()
        .read_only(true)
        .isolation_level(IsolationLevel::RepeatableRead)
        .start()
        .await?;
    auth::validate_session(&tx, &actor).await?;
    let profile = auth::profile(&tx, actor.user_id).await?;
    let row = tx
        .query_typed_one(
            include_str!("../../src/sql/bootstrap.sql"),
            &[(&actor.user_id, Type::INT8)],
        )
        .await?;
    let mut snapshot: Value = row.try_get(0)?;
    snapshot["profile"] = profile;
    let peers = realtime::presence_peers(&tx, actor.user_id).await?;
    tx.commit().await?;
    let states = futures_util::future::join_all(
        peers.iter().map(|peer| realtime::presence_of(env, *peer)),
    )
    .await;
    let mut presence = Map::new();
    for (peer, state) in peers.into_iter().zip(states) {
        if let Some(state) = state {
            presence.insert(
                peer.to_string(),
                json!({"online":state.online,"version":state.version}),
            );
        }
    }
    // Kept under its original name for released clients; it covers friends and channel co-members.
    snapshot["friend_presence"] = Value::Object(presence);
    Response::from_json(&snapshot).map_err(|_| ApiError::internal())
}
