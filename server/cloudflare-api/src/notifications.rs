use crate::{
    auth::{self, ApiError},
    events::{self, Id, Scope},
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio_postgres::{Client, GenericClient, types::Type};
use worker::{Method, Request, Response};
type Result<T> = std::result::Result<T, ApiError>;
const VISIBLE: &str = "FROM message_notifications n JOIN messages m ON m.id=n.message_id JOIN rooms r ON r.id=m.room_id JOIN users u ON u.id=m.sender_id LEFT JOIN dm_pairs p ON p.room_id=r.id WHERE n.user_id=$1 AND n.dismissed_at IS NULL AND r.is_available AND ((r.kind='DM' AND $1 IN(p.lo,p.hi)) OR EXISTS(SELECT 1 FROM channel_room_access a WHERE a.room_id=r.id AND a.user_id=$1))";

pub(crate) async fn receive<C: GenericClient + Sync>(
    client: &C,
    sender: i64,
    room: i64,
    message: i64,
) -> Result<()> {
    let users: Vec<_> = crate::messages::room_viewers(client, room)
        .await?
        .into_iter()
        .filter(|id| *id != sender)
        .collect();
    if users.is_empty() {
        return Ok(());
    }
    events::emit(
        client,
        Scope::Users(users.clone()),
        "NOTIFICATIONS_CHANGED",
        json!({}),
    )
    .await?;
    client.query_typed("INSERT INTO message_notifications(user_id,message_id) SELECT unnest($1::bigint[]),$2 ON CONFLICT DO NOTHING", &[(&users,Type::INT8_ARRAY),(&message,Type::INT8)]).await?;
    Ok(())
}

pub(crate) async fn read_through<C: GenericClient + Sync>(
    client: &C,
    user: i64,
    room: i64,
    sequence: i64,
) -> Result<()> {
    client
        .query_typed(
            "SELECT revision FROM stream_revisions WHERE stream=$1 FOR UPDATE",
            &[(&format!("user:{user}"), Type::TEXT)],
        )
        .await?;
    let changed=client.query_typed("UPDATE message_notifications n SET read_at=clock_timestamp() FROM messages m WHERE m.id=n.message_id AND n.user_id=$1 AND m.room_id=$2 AND m.sequence<=$3 AND n.read_at IS NULL AND n.dismissed_at IS NULL RETURNING n.message_id", &[(&user,Type::INT8),(&room,Type::INT8),(&sequence,Type::INT8)]).await?;
    if !changed.is_empty() {
        events::emit(
            client,
            Scope::User(user),
            "NOTIFICATIONS_CHANGED",
            json!({}),
        )
        .await?;
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Change {
    Read { ids: Vec<Id> },
    ReadAll { through: DateTime<Utc> },
    Dismiss { ids: Vec<Id> },
}

pub(crate) async fn handle(req: Request, client: &mut Client, key: &[u8]) -> Result<Response> {
    let actor = auth::actor(&req, key)?;
    if req.method() == Method::Get {
        let tx = client.transaction().await?;
        auth::validate_session(&tx, &actor).await?;
        let sql = format!(
            "WITH visible AS (SELECT n.created_at,m.id,n.read_at,jsonb_build_object('id',m.id::text,'room_id',r.id::text,'channel_id',r.channel_id::text,'type',r.kind,'sender_id',m.sender_id::text,'sender',u.full_name,'target',r.name,'text',left(coalesce(m.content,''),240),'time',m.created_at,'unread',n.read_at IS NULL) item {VISIBLE}), latest AS(SELECT * FROM visible ORDER BY created_at DESC,id DESC LIMIT 100) SELECT jsonb_build_object('items',COALESCE((SELECT jsonb_agg(item ORDER BY created_at DESC,id DESC) FROM latest),'[]'::jsonb),'unread_count',(SELECT count(*) FROM visible WHERE read_at IS NULL),'through',(SELECT max(created_at) FROM visible))"
        );
        let body: Value = tx
            .query_typed_one(&sql, &[(&actor.user_id, Type::INT8)])
            .await?
            .get(0);
        tx.commit().await?;
        return Response::from_json(&body).map_err(|_| ApiError::internal());
    }
    let change: Change = auth::json_body(req).await?;
    let (assignment, ids, through) = match change {
        Change::Read { ids } => ("read_at=clock_timestamp()", Some(ids), None),
        Change::Dismiss { ids } => ("dismissed_at=clock_timestamp()", Some(ids), None),
        Change::ReadAll { through } => ("read_at=clock_timestamp()", None, Some(through)),
    };
    if ids
        .as_ref()
        .is_some_and(|ids| ids.is_empty() || ids.len() > 100)
    {
        return Err(ApiError::new(
            400,
            "INVALID_NOTIFICATION_SELECTION",
            "Yêu cầu không hợp lệ.",
        ));
    }
    let ids = ids.map(|ids| ids.into_iter().map(|id| id.0).collect::<Vec<_>>());
    let tx = client.transaction().await?;
    auth::lock_session(&tx, &actor, true).await?;
    events::emit(
        &tx,
        Scope::User(actor.user_id),
        "NOTIFICATIONS_CHANGED",
        json!({}),
    )
    .await?;
    let sql = format!(
        "UPDATE message_notifications SET {assignment} WHERE user_id=$1 AND message_id IN(SELECT m.id {VISIBLE} AND (($2::bigint[] IS NOT NULL AND m.id=ANY($2)) OR n.created_at<=LEAST($3,clock_timestamp()) AND $3 IS NOT NULL)) RETURNING message_id"
    );
    tx.query_typed(
        &sql,
        &[
            (&actor.user_id, Type::INT8),
            (&ids, Type::INT8_ARRAY),
            (&through, Type::TIMESTAMPTZ),
        ],
    )
    .await?;
    tx.commit().await?;
    Response::from_json(&json!({})).map_err(|_| ApiError::internal())
}
