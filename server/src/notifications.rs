use axum::{Json, Router, extract::State, routing::get};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgConnection;

use crate::{Actor, ApiError, AppState, Id, Result, db, sync::{self, Scope}};

const VISIBLE: &str = "FROM message_notifications n JOIN messages m ON m.id=n.message_id
    JOIN rooms r ON r.id=m.room_id JOIN users u ON u.id=m.sender_id
    LEFT JOIN dm_pairs p ON p.room_id=r.id
    WHERE n.user_id=$1 AND n.dismissed_at IS NULL AND r.is_available AND (
        (r.kind='DM' AND $1 IN (p.lo,p.hi)) OR EXISTS (
            SELECT 1 FROM channel_room_access a WHERE a.room_id=r.id AND a.user_id=$1))";

pub fn routes() -> Router<AppState> {
    Router::new().route("/notifications", get(list).patch(update))
}

pub async fn receive(conn: &mut PgConnection, sender: Id, room: Id, message: Id) -> Result<()> {
    let viewers: Vec<_> = db::room_viewers(conn, room).await?.into_iter().filter(|&id| id != sender).collect();
    if viewers.is_empty() { return Ok(()); }
    sync::emit(conn, Scope::Users(viewers.clone()), "NOTIFICATIONS_CHANGED", json!({})).await?;
    sqlx::query("INSERT INTO message_notifications(user_id,message_id) SELECT unnest($1::bigint[]), $2 ON CONFLICT DO NOTHING")
        .bind(viewers.iter().map(|id| id.0).collect::<Vec<_>>()).bind(message.0).execute(conn).await?;
    Ok(())
}

pub(crate) async fn read_through(conn: &mut PgConnection, user: Id, room: Id, sequence: i64) -> Result<()> {
    if sequence <= 0 { return Ok(()); }
    // Notification creation and PATCH acquire this stream lock before touching inbox rows.
    sqlx::query("SELECT revision FROM stream_revisions WHERE stream=$1 FOR UPDATE")
        .bind(format!("user:{user}")).execute(&mut *conn).await?;
    let updated = sqlx::query("UPDATE message_notifications n SET read_at=clock_timestamp()
        FROM messages m WHERE m.id=n.message_id AND n.user_id=$1 AND m.room_id=$2
        AND m.sequence<=$3 AND n.read_at IS NULL AND n.dismissed_at IS NULL")
        .bind(user.0).bind(room.0).bind(sequence).execute(&mut *conn).await?;
    if updated.rows_affected() > 0 {
        sync::emit(conn, Scope::Users(vec![user]), "NOTIFICATIONS_CHANGED", json!({})).await?;
    }
    Ok(())
}

async fn list(State(state): State<AppState>, actor: Actor) -> Result<Json<Value>> {
    let sql = format!("WITH visible AS (SELECT n.created_at, m.id, n.read_at, jsonb_build_object(
        'id',m.id::text,'room_id',r.id::text,'channel_id',r.channel_id::text,'type',r.kind,
        'sender_id',m.sender_id::text,'sender',u.full_name,'target',r.name,'text',left(coalesce(m.content,''),240),
        'time',m.created_at,'unread',n.read_at IS NULL) AS item {VISIBLE}),
        latest AS (SELECT * FROM visible ORDER BY created_at DESC,id DESC LIMIT 100)
        SELECT jsonb_build_object('items',COALESCE((SELECT jsonb_agg(item ORDER BY created_at DESC,id DESC) FROM latest),'[]'::jsonb),
        'unread_count',(SELECT count(*) FROM visible WHERE read_at IS NULL),'through',(SELECT max(created_at) FROM visible))");
    Ok(Json(sqlx::query_scalar(&sql).bind(actor.user_id.0).fetch_one(&state.pool).await?))
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
enum Change {
    Read { ids: Vec<Id> },
    ReadAll { through: DateTime<Utc> },
    Dismiss { ids: Vec<Id> },
}

async fn update(State(state): State<AppState>, actor: Actor, Json(change): Json<Change>) -> Result<Json<Value>> {
    let (assignment, ids, through) = match change {
        Change::Read { ids } => ("read_at=clock_timestamp()", Some(ids), None),
        Change::ReadAll { through } => ("read_at=clock_timestamp()", None, Some(through)),
        Change::Dismiss { ids } => ("dismissed_at=clock_timestamp()", Some(ids), None),
    };
    if ids.as_ref().is_some_and(|ids| ids.is_empty() || ids.len() > 100) { return Err(ApiError::bad("INVALID_NOTIFICATION_SELECTION")); }
    let mut tx = state.pool.begin().await?;
    db::lock_session(&mut tx, &actor).await?;
    sync::emit(&mut tx, Scope::Users(vec![actor.user_id]), "NOTIFICATIONS_CHANGED", json!({})).await?;
    let sql = format!("UPDATE message_notifications SET {assignment} WHERE user_id=$1 AND message_id IN (
        SELECT m.id {VISIBLE} AND (($2::bigint[] IS NOT NULL AND m.id=ANY($2)) OR n.created_at <= LEAST($3,clock_timestamp()) AND $3 IS NOT NULL))");
    sqlx::query(&sql).bind(actor.user_id.0).bind(ids.map(|ids| ids.into_iter().map(|id| id.0).collect::<Vec<_>>()))
        .bind(through).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(json!({})))
}