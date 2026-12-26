use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio_postgres::{Client, GenericClient, IsolationLevel, types::Type};
use worker::{Env, Method, Request, Response, State};

use crate::{
    auth::{self, Actor, ApiError},
    db, events, files,
};

type Result<T> = std::result::Result<T, ApiError>;

#[derive(Clone, Copy)]
pub(crate) enum MessagesRoute {
    History(i64),
    Send(i64),
    Read(i64),
    Edit(i64, i64),
    Remove(i64, i64),
    React(i64, i64),
    Unreact(i64, i64),
    Reactions(i64, i64),
}

pub(crate) struct MessageResponse {
    pub response: Response,
    pub wake: bool,
}

fn bad(code: &'static str) -> ApiError {
    ApiError::new(400, code, "Yêu cầu không hợp lệ.")
}

fn not_found() -> ApiError {
    ApiError::new(404, "NOT_FOUND", "Không tìm thấy tài nguyên.")
}

fn conflict(code: &'static str) -> ApiError {
    ApiError::new(409, code, "Trạng thái tài nguyên đã thay đổi.")
}

fn decimal(value: &str, zero: bool, code: &'static str) -> Result<i64> {
    let parsed = value.parse::<i64>().map_err(|_| bad(code))?;
    if parsed < 0 || (!zero && parsed == 0) || parsed.to_string() != value {
        return Err(bad(code));
    }
    Ok(parsed)
}

pub(crate) fn route(req: &Request) -> Result<Option<MessagesRoute>> {
    let path = req.path();
    let Some(tail) = path.strip_prefix("/api/v1/rooms/") else {
        return Ok(None);
    };
    let parts: Vec<_> = tail.split('/').collect();
    let parse = |value| decimal(value, false, "INVALID_PATH");
    Ok(Some(match (req.method(), parts.as_slice()) {
        (Method::Get, [room, "messages"]) => MessagesRoute::History(parse(room)?),
        (Method::Post, [room, "messages"]) => MessagesRoute::Send(parse(room)?),
        (Method::Put, [room, "read-state"]) => MessagesRoute::Read(parse(room)?),
        (Method::Patch, [room, "messages", message]) => {
            MessagesRoute::Edit(parse(room)?, parse(message)?)
        }
        (Method::Delete, [room, "messages", message]) => {
            MessagesRoute::Remove(parse(room)?, parse(message)?)
        }
        (Method::Put, [room, "messages", message, "reactions", "me"]) => {
            MessagesRoute::React(parse(room)?, parse(message)?)
        }
        (Method::Delete, [room, "messages", message, "reactions", "me"]) => {
            MessagesRoute::Unreact(parse(room)?, parse(message)?)
        }
        (Method::Get, [room, "messages", message, "reactions"]) => {
            MessagesRoute::Reactions(parse(room)?, parse(message)?)
        }
        _ => return Ok(None),
    }))
}

struct RoomAccess {
    kind: String,
    channel_id: Option<i64>,
    last_sequence: i64,
    writable: bool,
}

async fn access<C: GenericClient + Sync>(
    client: &C,
    user: i64,
    room: i64,
) -> Result<Option<RoomAccess>> {
    let row = client.query_typed(
        "SELECT r.kind, r.channel_id, r.last_sequence,
         CASE WHEN r.kind='DM' THEN EXISTS(SELECT 1 FROM relations x WHERE x.lo=p.lo AND x.hi=p.hi AND x.status='FRIEND')
           AND NOT EXISTS(SELECT 1 FROM user_blocks b WHERE (b.blocker_id,b.blocked_id) IN ((p.lo,p.hi),(p.hi,p.lo)))
           ELSE true END AS writable
         FROM rooms r
         LEFT JOIN channel_room_access access ON access.room_id=r.id AND access.user_id=$1
         LEFT JOIN dm_pairs p ON p.room_id=r.id
         WHERE r.id=$2 AND r.is_available AND
           ((r.kind='DM' AND $1 IN (p.lo,p.hi)) OR access.user_id IS NOT NULL)",
        &[(&user, Type::INT8), (&room, Type::INT8)],
    ).await?.pop();
    Ok(row.map(|row| RoomAccess {
        kind: row.get(0),
        channel_id: row.get(1),
        last_sequence: row.get(2),
        writable: row.get(3),
    }))
}

fn text_room(access: &RoomAccess) -> Result<()> {
    if access.kind == "VOICE" {
        return Err(not_found());
    }
    Ok(())
}

pub(crate) async fn lock_write<C: GenericClient + Sync>(
    client: &C,
    actor: &Actor,
    room: i64,
) -> Result<()> {
    auth::lock_session(client, actor, false).await?;
    let room_access = access(client, actor.user_id, room)
        .await?
        .ok_or_else(not_found)?;
    if let Some(channel) = room_access.channel_id {
        if client
            .query_typed(
                "SELECT id FROM channels WHERE id=$1 AND is_available FOR SHARE",
                &[(&channel, Type::INT8)],
            )
            .await?
            .is_empty()
        {
            return Err(not_found());
        }
    } else {
        let pair = client
            .query_typed(
                "SELECT lo,hi FROM dm_pairs WHERE room_id=$1",
                &[(&room, Type::INT8)],
            )
            .await?
            .pop()
            .ok_or_else(not_found)?;
        let lo: i64 = pair.get(0);
        let hi: i64 = pair.get(1);
        db::lock_pair(client, lo, hi).await?;
    }
    if client
        .query_typed(
            "SELECT id FROM rooms WHERE id=$1 AND is_available FOR UPDATE",
            &[(&room, Type::INT8)],
        )
        .await?
        .is_empty()
    {
        return Err(not_found());
    }
    let room_access = access(client, actor.user_id, room)
        .await?
        .ok_or_else(not_found)?;
    text_room(&room_access)?;
    if !room_access.writable {
        return Err(ApiError::new(
            403,
            "FORBIDDEN",
            "Bạn không có quyền thực hiện thao tác này.",
        ));
    }
    Ok(())
}

const MESSAGE_VIEW: &str = "SELECT jsonb_build_object(
    'message_id',m.id::text,'room_id',m.room_id::text,'sender_id',m.sender_id::text,
    'client_id',m.client_id,'room_sequence',m.sequence::text,'content',COALESCE(m.content,''),
    'time_created',m.created_at,'time_edited',m.edited_at,
    'reply_context',m.reply_context,'forward_context',m.forward_context,
    'attachments',COALESCE((SELECT jsonb_agg(jsonb_build_object('attachment_id',a.id::text,
        'file_name',u.file_name,'mime_type',u.mime_type,'file_size_bytes',u.size_bytes) ORDER BY a.id)
        FROM message_attachments a JOIN file_uploads u ON u.id=a.upload_id WHERE a.message_id=m.id),'[]'),
    'reaction_counts',COALESCE((SELECT jsonb_object_agg(reaction_type,amount) FROM
        (SELECT reaction_type,count(*) amount FROM message_reactions WHERE message_id=m.id GROUP BY reaction_type) counts),'{}'),
    'my_reaction',(SELECT reaction_type FROM message_reactions WHERE message_id=m.id AND user_id=$1))
    FROM messages m";

pub(crate) async fn message_view<C: GenericClient + Sync>(
    client: &C,
    user: i64,
    room: i64,
    id: i64,
) -> Result<Option<Value>> {
    Ok(client
        .query_typed(
            &format!("{MESSAGE_VIEW} WHERE m.room_id=$2 AND m.id=$3"),
            &[(&user, Type::INT8), (&room, Type::INT8), (&id, Type::INT8)],
        )
        .await?
        .pop()
        .map(|row| row.get(0)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SendMessage {
    client_id: String,
    content: Option<String>,
    #[serde(default)]
    upload_ids: Vec<String>,
    reply_to: Option<events::Id>,
    forward_from: Option<MessageSource>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MessageSource {
    room_id: events::Id,
    message_id: events::Id,
}

fn validate_send(input: &SendMessage) -> Result<&str> {
    let client_len = input.client_id.chars().count();
    if input.client_id.trim().is_empty() || client_len > 128 || input.client_id.contains('\0') {
        return Err(bad("INVALID_CLIENT_ID"));
    }
    if input.upload_ids.len() > 5 {
        return Err(bad("INVALID_UPLOADS"));
    }
    let content = input.content.as_deref().unwrap_or_default();
    if content.chars().count() > 4_000
        || content.contains('\0')
        || (content.trim().is_empty()
            && input.upload_ids.is_empty()
            && input.forward_from.is_none())
    {
        return Err(bad("INVALID_CONTENT"));
    }
    if input.reply_to.is_some() && input.forward_from.is_some() {
        return Err(bad("INVALID_MESSAGE_CONTEXT"));
    }
    Ok(content)
}

fn request_hash(content: &str, uploads: &[i64]) -> String {
    let mut hash = Sha256::new();
    hash.update((content.len() as i64).to_be_bytes());
    hash.update(content.as_bytes());
    for upload in uploads {
        hash.update(upload.to_be_bytes());
    }
    format!("{:x}", hash.finalize())
}

async fn existing<C: GenericClient + Sync>(
    client: &C,
    user: i64,
    room: i64,
    client_id: &str,
    hash: &str,
) -> Result<Option<Value>> {
    let previous = client.query_typed(
        "SELECT r.request_hash, m.id FROM message_send_receipts r LEFT JOIN messages m ON m.id=r.message_id
         WHERE r.room_id=$1 AND r.sender_id=$2 AND r.client_id=$3",
        &[(&room, Type::INT8), (&user, Type::INT8), (&client_id, Type::TEXT)],
    ).await?.pop();
    let Some(previous) = previous else {
        return Ok(None);
    };
    let stored: Option<String> = previous.get(0);
    if stored.is_some_and(|stored| stored != hash) {
        return Err(conflict("CLIENT_ID_REUSED"));
    }
    let id: i64 = previous
        .get::<_, Option<i64>>(1)
        .ok_or_else(|| conflict("MESSAGE_DELETED"))?;
    message_view(client, user, room, id)
        .await?
        .ok_or_else(ApiError::internal)
        .map(Some)
}

async fn send(
    req: Request,
    client: &mut Client,
    actor: &Actor,
    room: i64,
    env: &Env,
) -> Result<MessageResponse> {
    let input: SendMessage = auth::json_body(req).await?;
    let content = validate_send(&input)?;
    let mut uploads = input
        .upload_ids
        .iter()
        .map(|id| decimal(id, false, "INVALID_UPLOADS"))
        .collect::<Result<Vec<_>>>()?;
    uploads.sort_unstable();
    if uploads.windows(2).any(|ids| ids[0] == ids[1]) {
        return Err(bad("INVALID_UPLOADS"));
    }
    let mut hash = request_hash(content, &uploads);
    if input.reply_to.is_some() || input.forward_from.is_some() {
        let source = input.forward_from.as_ref().map(|source| {
            (
                source.room_id.0.to_string(),
                source.message_id.0.to_string(),
            )
        });
        hash = format!(
            "{:x}",
            Sha256::digest(format!(
                "{hash}:{}:{}",
                input
                    .reply_to
                    .map(|id| id.0.to_string())
                    .unwrap_or_default(),
                serde_json::to_string(&source).map_err(|_| ApiError::internal())?
            ))
        );
    }
    let verified = if uploads.is_empty() {
        Vec::new()
    } else {
        if let Some(response) = retry_existing(client, actor, room, &input.client_id, &hash).await?
        {
            return Ok(response);
        }
        if input.client_id.chars().count() > 64 {
            return Err(bad("INVALID_CLIENT_ID"));
        }
        match files::verify_uploads(env, client, actor.user_id, room, &uploads).await {
            Ok(verified) => verified,
            Err(error) => {
                if let Some(response) =
                    retry_existing(client, actor, room, &input.client_id, &hash).await?
                {
                    return Ok(response);
                }
                return Err(error);
            }
        }
    };
    let tx = client
        .build_transaction()
        .read_only(false)
        .isolation_level(IsolationLevel::ReadCommitted)
        .start()
        .await?;
    lock_write(&tx, actor, room).await?;
    if let Some(view) = existing(&tx, actor.user_id, room, &input.client_id, &hash).await? {
        let response = Response::from_json(&view).map_err(|_| ApiError::internal())?;
        tx.commit().await?;
        return Ok(MessageResponse {
            response,
            wake: false,
        });
    }
    if input.client_id.chars().count() > 64 {
        return Err(bad("INVALID_CLIENT_ID"));
    }
    if tx
        .query_typed(
            include_str!("sql/claim_message_send.sql"),
            &[(&actor.user_id, Type::INT8)],
        )
        .await?
        .is_empty()
    {
        return Err(ApiError::new(
            429,
            "MESSAGE_RATE_LIMITED",
            "NÀY BÌNH TĨNH, BẠN ĐANG GỬI TIN NHẮN QUÁ NHANH",
        )
        .with_retry_after(2));
    }
    let reply = if let Some(id) = input.reply_to {
        Some(message_context(&tx, actor.user_id, room, id.0, false).await?)
    } else {
        None
    };
    let forward = if let Some(source) = &input.forward_from {
        Some(
            message_context(
                &tx,
                actor.user_id,
                source.room_id.0,
                source.message_id.0,
                true,
            )
            .await?,
        )
    } else {
        None
    };
    let id = db::snowflake(&tx).await?;
    let row = tx
        .query_typed(
            "UPDATE rooms SET last_sequence=last_sequence+1 WHERE id=$1 RETURNING last_sequence",
            &[(&room, Type::INT8)],
        )
        .await?
        .pop()
        .ok_or_else(not_found)?;
    let sequence: i64 = row.get(0);
    tx.query_typed("INSERT INTO messages(id,room_id,sender_id,client_id,sequence,content,reply_context,forward_context) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
        &[(&id, Type::INT8), (&room, Type::INT8), (&actor.user_id, Type::INT8), (&input.client_id, Type::TEXT), (&sequence, Type::INT8), (&(!content.is_empty()).then_some(content), Type::TEXT), (&reply, Type::JSONB), (&forward, Type::JSONB)]).await?;
    tx.query_typed("INSERT INTO message_send_receipts(room_id,sender_id,client_id,message_id,request_hash) VALUES($1,$2,$3,$4,$5)",
        &[(&room, Type::INT8), (&actor.user_id, Type::INT8), (&input.client_id, Type::TEXT), (&id, Type::INT8), (&hash, Type::TEXT)]).await?;
    files::attach_message(&tx, actor.user_id, room, id, verified).await?;
    let view = message_view(&tx, actor.user_id, room, id)
        .await?
        .ok_or_else(ApiError::internal)?;
    events::emit(
        &tx,
        events::Scope::Room(room),
        "MESSAGE_CREATE",
        json!({"room_id": room.to_string(), "message_id": id.to_string()}),
    )
    .await?;
    crate::notifications::receive(&tx, actor.user_id, room, id).await?;
    let response = Response::from_json(&view)
        .map_err(|_| ApiError::internal())?
        .with_status(201);
    tx.commit().await?;
    Ok(MessageResponse {
        response,
        wake: true,
    })
}

async fn retry_existing(
    client: &mut Client,
    actor: &Actor,
    room: i64,
    client_id: &str,
    hash: &str,
) -> Result<Option<MessageResponse>> {
    let tx = client.transaction().await?;
    lock_write(&tx, actor, room).await?;
    let value = existing(&tx, actor.user_id, room, client_id, hash).await?;
    tx.commit().await?;
    value
        .map(|view| {
            Response::from_json(&view)
                .map(|response| MessageResponse {
                    response,
                    wake: false,
                })
                .map_err(|_| ApiError::internal())
        })
        .transpose()
}

#[derive(Default)]
struct HistoryQuery {
    message: Option<i64>,
    sequence: Option<i64>,
    before: Option<i64>,
    after: Option<i64>,
    through: Option<i64>,
    limit: Option<i64>,
}

fn history_query(req: &Request) -> Result<HistoryQuery> {
    let url = req.url().map_err(|_| bad("INVALID_QUERY"))?;
    let mut query = HistoryQuery::default();
    for (name, value) in url.query_pairs() {
        let field = match name.as_ref() {
            "around_message_id" => &mut query.message,
            "around_sequence" => &mut query.sequence,
            "before_sequence" => &mut query.before,
            "after_sequence" => &mut query.after,
            "through_sequence" => &mut query.through,
            "limit" => &mut query.limit,
            _ => return Err(bad("INVALID_QUERY")),
        };
        if field.is_some() {
            return Err(bad("INVALID_QUERY"));
        }
        *field = Some(if name == "limit" {
            value.parse().map_err(|_| bad("INVALID_QUERY"))?
        } else {
            decimal(&value, name != "around_message_id", "INVALID_SEQUENCE")?
        });
    }
    if [query.before, query.after, query.message, query.sequence]
        .into_iter()
        .flatten()
        .count()
        > 1
        || (query.through.is_some() && query.after.is_none())
    {
        return Err(bad("INVALID_CURSOR"));
    }
    if !(1..=100).contains(&query.limit.unwrap_or(50)) {
        return Err(bad("INVALID_LIMIT"));
    }
    Ok(query)
}

pub(crate) async fn room_viewers<C: GenericClient + Sync>(
    client: &C,
    room: i64,
) -> Result<Vec<i64>> {
    Ok(client.query_typed(
        "SELECT user_id FROM channel_room_access WHERE room_id=$1
         UNION ALL SELECT u.id FROM rooms r JOIN dm_pairs p ON p.room_id=r.id
         JOIN users u ON u.id IN (p.lo,p.hi) AND u.is_available WHERE r.id=$1 AND r.is_available ORDER BY 1",
        &[(&room, Type::INT8)],
    ).await?.into_iter().map(|row| row.get(0)).collect())
}

async fn history(
    req: Request,
    client: &mut Client,
    actor: &Actor,
    room: i64,
    env: &Env,
    state: &State,
) -> Result<MessageResponse> {
    let mut query = history_query(&req)?;
    let tx = client
        .build_transaction()
        .read_only(true)
        .isolation_level(IsolationLevel::RepeatableRead)
        .start()
        .await?;
    auth::validate_session(&tx, actor).await?;
    let room_access = access(&tx, actor.user_id, room)
        .await?
        .ok_or_else(not_found)?;
    text_room(&room_access)?;
    let high = query.through.unwrap_or(room_access.last_sequence);
    if high > room_access.last_sequence || query.after.is_some_and(|after| after > high) {
        return Err(bad("INVALID_CURSOR"));
    }
    let limit = query.limit.unwrap_or(50);
    let fetch_limit = limit + 1;
    let anchored = query.message.is_some() || query.sequence.is_some();
    if anchored {
        let offset = match query.sequence {
            Some(_) => (limit + 1) / 2,
            None => (limit - 1) / 2,
        };
        query.before = tx
            .query_typed(
                "SELECT sequence FROM messages WHERE room_id=$1 AND sequence >
             COALESCE($3::bigint, (SELECT sequence FROM messages WHERE room_id=$1 AND id=$2))
             ORDER BY sequence LIMIT 1 OFFSET $4",
                &[
                    (&room, Type::INT8),
                    (&query.message, Type::INT8),
                    (&query.sequence, Type::INT8),
                    (&offset, Type::INT8),
                ],
            )
            .await?
            .first()
            .map(|row| row.get(0));
    }
    let stream = format!("room:{room}");
    let revision = tx
        .query_typed(
            "SELECT revision FROM stream_revisions WHERE stream=$1",
            &[(&stream, Type::TEXT)],
        )
        .await?
        .pop()
        .map(|row| row.get::<_, i64>(0))
        .unwrap_or(0);
    let cached = if let Ok(cache) = db::connect_history_cache(env, state).await {
        match crate::history_cache::load(&cache, crate::history_cache::Page {
            user: actor.user_id, room, before: query.before, after: query.after,
            through: high, limit: fetch_limit, revision,
        }).await {
            Ok(items) => items,
            Err(_) => { worker::console_warn!("History cache unavailable; using fresh snapshot."); None }
        }
    } else { None };
    let mut items = if let Some(items) = cached { items } else {
        let rows = if let Some(after) = query.after {
        tx.query_typed(&format!("{MESSAGE_VIEW} WHERE m.room_id=$2 AND m.sequence>$3 AND m.sequence<=$4 ORDER BY m.sequence LIMIT $5"),
            &[(&actor.user_id, Type::INT8), (&room, Type::INT8), (&after, Type::INT8), (&high, Type::INT8), (&fetch_limit, Type::INT8)]).await?
    } else {
        tx.query_typed(&format!("{MESSAGE_VIEW} WHERE m.room_id=$2 AND ($3::bigint IS NULL OR m.sequence<$3) ORDER BY m.sequence DESC LIMIT $4"),
            &[(&actor.user_id, Type::INT8), (&room, Type::INT8), (&query.before, Type::INT8), (&fetch_limit, Type::INT8)]).await?
    };
        rows.into_iter().map(|row| row.get::<_,Value>(0)).collect()
    };
    let has_more = items.len() > limit as usize;
    items.truncate(limit as usize);
    let cursor = if query.after.is_some() && !has_more {
        json!(high.to_string())
    } else {
        items
            .last()
            .map(|item| item["room_sequence"].clone())
            .unwrap_or(Value::Null)
    };
    let viewers = room_viewers(&tx, room).await?;
    let read_state: Vec<Value> = tx.query_typed(
        "SELECT jsonb_build_object('user_id',user_id::text,'last_read_sequence',last_sequence::text,'last_read_at',read_at)
         FROM message_reads WHERE room_id=$1 AND user_id=ANY($2) ORDER BY user_id",
        &[(&room, Type::INT8), (&viewers, Type::INT8_ARRAY)],
    ).await?.into_iter().map(|row| row.get(0)).collect();
    let response = Response::from_json(
        &json!({"items": items, "last_message_sequence": room_access.last_sequence.to_string(),
        "through_sequence": high.to_string(), "next_cursor": cursor, "has_more": has_more,
        "has_newer": anchored && query.before.is_some(),
        "read_state": read_state, "revision": revision.to_string()}),
    )
    .map_err(|_| ApiError::internal())?;
    tx.commit().await?;
    Ok(MessageResponse {
        response,
        wake: false,
    })
}

pub(crate) async fn handle(
    route: MessagesRoute,
    req: Request,
    client: &mut Client,
    secret: &[u8],
    env: &Env,
    state: &State,
) -> Result<MessageResponse> {
    if secret.len() < 32 {
        return Err(ApiError::unavailable());
    }
    let actor = auth::actor(&req, secret)?;
    match route {
        MessagesRoute::Send(room) => send(req, client, &actor, room, env).await,
        MessagesRoute::History(room) => history(req, client, &actor, room, env, state).await,
        route => action(route, req, client, &actor).await,
    }
}

pub(crate) async fn lock_read<C: GenericClient + Sync>(
    client: &C,
    user_id: i64,
    room_id: i64,
) -> Result<bool> {
    let Some(room) = access(client, user_id, room_id).await? else {
        return Ok(false);
    };
    if let Some(channel) = room.channel_id {
        if client
            .query_typed(
                "SELECT id FROM channels WHERE id=$1 AND is_available FOR SHARE",
                &[(&channel, Type::INT8)],
            )
            .await?
            .is_empty()
        {
            return Ok(false);
        }
    }
    if client
        .query_typed(
            "SELECT id FROM rooms WHERE id=$1 AND is_available FOR SHARE",
            &[(&room_id, Type::INT8)],
        )
        .await?
        .is_empty()
    {
        return Ok(false);
    }
    Ok(access(client, user_id, room_id).await?.is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plaintext_hash_matches_independent_utf8_backfill_fixture() {
        assert_eq!(
            request_hash("Xin chào", &[]),
            "a8a1733e503bac7227dc7ef821e30c0b6808e16ab4522bdcb773cd82ffa75823"
        );
        assert_ne!(
            request_hash("Xin chào", &[]),
            request_hash("Xin chào ", &[])
        );
    }

    #[test]
    fn message_validation_preserves_content_and_accepts_attachment_only() {
        let mut message = SendMessage {
            client_id: "retry-1".into(),
            content: Some(" Xin chào\n".into()),
            upload_ids: Vec::new(),
            reply_to: None,
            forward_from: None,
        };
        assert_eq!(validate_send(&message).unwrap(), " Xin chào\n");
        message.upload_ids.push("9007199254740993".into());
        message.content = None;
        assert_eq!(validate_send(&message).unwrap(), "");
        message.upload_ids.clear();
        message.content = Some(" \n".into());
        assert!(validate_send(&message).is_err());
        message.content = Some("a\0b".into());
        assert!(validate_send(&message).is_err());
    }

    #[test]
    fn message_ids_are_canonical() {
        assert!(decimal("01", false, "INVALID_ID").is_err());
        assert!(decimal("9007199254740993", false, "INVALID_ID").is_ok());
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReadState {
    last_read_sequence: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EditMessage {
    content: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reaction {
    reaction_type: String,
}

async fn action(
    route: MessagesRoute,
    req: Request,
    client: &mut Client,
    actor: &Actor,
) -> Result<MessageResponse> {
    let room = match route {
        MessagesRoute::Read(room)
        | MessagesRoute::Edit(room, _)
        | MessagesRoute::Remove(room, _)
        | MessagesRoute::React(room, _)
        | MessagesRoute::Unreact(room, _)
        | MessagesRoute::Reactions(room, _) => room,
        _ => return Err(ApiError::internal()),
    };
    let tx = client.transaction().await?;
    if matches!(route, MessagesRoute::Read(_) | MessagesRoute::Reactions(_, _)) {
        auth::lock_session(&tx, actor, false).await?;
        if !lock_read(&tx, actor.user_id, room).await? {
            return Err(not_found());
        }
        let access = access(&tx, actor.user_id, room).await?.ok_or_else(not_found)?;
        text_room(&access)?;
    } else {
        lock_write(&tx, actor, room).await?;
    }
    let response = match route {
        MessagesRoute::Read(_) => {
            let input: ReadState = auth::json_body(req).await?;
            let wanted = decimal(&input.last_read_sequence, true, "INVALID_SEQUENCE")?;
            let last: i64 = tx.query_typed_one("SELECT last_sequence FROM rooms WHERE id=$1 FOR UPDATE", &[(&room,Type::INT8)]).await?.get(0);
            if wanted > last { return Err(bad("INVALID_SEQUENCE")); }
            let updated=tx.query_typed_opt("INSERT INTO message_reads(room_id,user_id,last_sequence,read_at) VALUES($1,$2,$3,CASE WHEN $3>0 THEN now() END) ON CONFLICT(room_id,user_id) DO UPDATE SET last_sequence=excluded.last_sequence,read_at=excluded.read_at WHERE message_reads.last_sequence<excluded.last_sequence RETURNING last_sequence,read_at", &[(&room,Type::INT8),(&actor.user_id,Type::INT8),(&wanted,Type::INT8)]).await?;
            let changed=updated.is_some() && wanted>0;
            if changed {
                tx.query_typed("SELECT discovery_read($1,$2)", &[(&actor.user_id,Type::INT8),(&room,Type::INT8)]).await?;
            }
            let row=match updated {Some(row)=>row,None=>tx.query_typed_one("SELECT last_sequence,read_at FROM message_reads WHERE room_id=$1 AND user_id=$2", &[(&room,Type::INT8),(&actor.user_id,Type::INT8)]).await?};
            let sequence:i64=row.get(0);
            let at:Option<chrono::DateTime<chrono::Utc>>=row.get(1);
            let view=json!({"room_id":room.to_string(),"user_id":actor.user_id.to_string(),"last_read_sequence":sequence.to_string(),"last_read_at":at});
            crate::notifications::read_through(&tx,actor.user_id,room,sequence).await?;
            if changed { events::emit(&tx,events::Scope::Room(room),"MESSAGE_READ_UPDATE",view.clone()).await?; }
            Response::from_json(&view)
        }
        MessagesRoute::Reactions(_, message) => {
            if message_view(&tx,actor.user_id,room,message).await?.is_none() { return Err(not_found()); }
            let mut cursor=0i64;
            let mut limit=25i64;
            let mut reaction:Option<String>=None;
            let url=req.url().map_err(|_|bad("INVALID_QUERY"))?;
            let mut seen=std::collections::HashSet::new();
            for (key,value) in url.query_pairs() {
                if !seen.insert(key.to_string()) { return Err(bad("INVALID_QUERY")); }
                match key.as_ref() {
                    "cursor" => cursor=decimal(&value,false,"INVALID_CURSOR")?,
                    "limit" => limit=value.parse().map_err(|_|bad("INVALID_LIMIT"))?,
                    "reaction_type" => reaction=Some(value.into_owned()),
                    _ => return Err(bad("INVALID_QUERY")),
                }
            }
            if !(1..=100).contains(&limit) { return Err(bad("INVALID_LIMIT")); }
            let rows=tx.query_typed("SELECT jsonb_build_object('user_id',u.id::text,'username',u.username,'full_name',u.full_name,'avatar_url',CASE WHEN d.avatar_upload_id IS NOT NULL THEN '/api/v1/images/'||d.avatar_upload_id||'/url' END,'reaction_type',r.reaction_type,'time_reacted',r.time_reacted) FROM message_reactions r JOIN users u ON u.id=r.user_id AND u.is_available JOIN user_details d ON d.user_id=u.id WHERE r.message_id=$1 AND u.id>$2 AND ($3::text IS NULL OR r.reaction_type=$3) ORDER BY u.id LIMIT $4", &[(&message,Type::INT8),(&cursor,Type::INT8),(&reaction,Type::TEXT),(&(limit+1),Type::INT8)]).await?;
            let more=rows.len()>limit as usize;
            let items:Vec<Value>=rows.into_iter().take(limit as usize).map(|row|row.get(0)).collect();
            let next=if more { items.last().map(|item|item["user_id"].clone()) } else {None};
            Response::from_json(&json!({"items":items,"next_cursor":next,"has_more":more}))
        }
        route => {
            let message=match route { MessagesRoute::Edit(_,id)|MessagesRoute::Remove(_,id)|MessagesRoute::React(_,id)|MessagesRoute::Unreact(_,id)=>id,_=>return Err(ApiError::internal()) };
            let row=tx.query_typed_opt("SELECT sender_id,sequence FROM messages WHERE room_id=$1 AND id=$2 FOR UPDATE", &[(&room,Type::INT8),(&message,Type::INT8)]).await?.ok_or_else(not_found)?;
            let author:i64=row.get(0);
            let sequence:i64=row.get(1);
            let mut kind="MESSAGE_UPDATE";
            let response=match route {
                MessagesRoute::Edit(_,_)=>{
                    if author!=actor.user_id { return Err(ApiError::new(403,"FORBIDDEN","Bạn không có quyền sửa tin nhắn.")); }
                    let input:EditMessage=auth::json_body(req).await?;
                    let attached:bool=tx.query_typed_one("SELECT EXISTS(SELECT 1 FROM message_attachments WHERE message_id=$1)", &[(&message,Type::INT8)]).await?.get(0);
                    if input.content.chars().count()>4000 || input.content.contains('\0') || (input.content.trim().is_empty() && !attached) { return Err(bad("INVALID_CONTENT")); }
                    let content=(!input.content.is_empty()).then_some(input.content);
                    tx.query_typed("UPDATE messages SET content=$2,edited_at=now() WHERE id=$1 AND content IS DISTINCT FROM $2", &[(&message,Type::INT8),(&content,Type::TEXT)]).await?;
                    let view=message_view(&tx,actor.user_id,room,message).await?.ok_or_else(not_found)?;
                    Response::from_json(&view)
                }
                MessagesRoute::Remove(_,_)=>{
                    let moderate:bool=tx.query_typed_one("SELECT EXISTS(SELECT 1 FROM rooms r JOIN channel_members c ON c.channel_id=r.channel_id WHERE r.id=$1 AND c.user_id=$2 AND (c.role_id=1 OR (c.role_id=2 AND NOT EXISTS(SELECT 1 FROM room_moderator_denials d WHERE d.room_id=r.id AND d.user_id=$2))))", &[(&room,Type::INT8),(&actor.user_id,Type::INT8)]).await?.get(0);
                    if author!=actor.user_id && !moderate { return Err(ApiError::new(403,"FORBIDDEN","Bạn không có quyền xóa tin nhắn.")); }
                    tx.query_typed("UPDATE file_uploads SET status='DELETE_PENDING' WHERE id IN(SELECT upload_id FROM message_attachments WHERE message_id=$1)", &[(&message,Type::INT8)]).await?;
                    tx.query_typed("DELETE FROM messages WHERE id=$1", &[(&message,Type::INT8)]).await?;
                    kind="MESSAGE_DELETE";
                    Response::empty().map(|r|r.with_status(204))
                }
                MessagesRoute::React(_,_)=>{
                    let input:Reaction=auth::json_body(req).await?;
                    if input.reaction_type.trim().is_empty()||input.reaction_type.chars().count()>50||input.reaction_type.chars().any(char::is_control) {return Err(bad("INVALID_REACTION"));}
                    tx.query_typed("INSERT INTO message_reactions(message_id,user_id,reaction_type) VALUES($1,$2,$3) ON CONFLICT(message_id,user_id) DO UPDATE SET reaction_type=excluded.reaction_type,time_reacted=excluded.time_reacted", &[(&message,Type::INT8),(&actor.user_id,Type::INT8),(&input.reaction_type,Type::TEXT)]).await?;
                    kind="MESSAGE_REACTION_UPDATE";
                    Response::empty().map(|r|r.with_status(204))
                }
                MessagesRoute::Unreact(_,_)=>{
                    tx.query_typed("DELETE FROM message_reactions WHERE message_id=$1 AND user_id=$2", &[(&message,Type::INT8),(&actor.user_id,Type::INT8)]).await?;
                    kind="MESSAGE_REACTION_UPDATE";
                    Response::empty().map(|r|r.with_status(204))
                }
                _=>return Err(ApiError::internal()),
            };
            events::emit(&tx,events::Scope::Room(room),kind,json!({"room_id":room.to_string(),"message_id":message.to_string(),"room_sequence":sequence.to_string()})).await?;
            response
        }
    }.map_err(|_|ApiError::internal())?;
    tx.commit().await?;
    Ok(MessageResponse {
        response,
        wake: !matches!(route, MessagesRoute::Reactions(_, _)),
    })
}

async fn message_context<C: GenericClient + Sync>(
    client: &C,
    user: i64,
    room: i64,
    message: i64,
    forwarding: bool,
) -> Result<Value> {
    if !lock_read(client, user, room).await? {
        return Err(not_found());
    }
    let room_access = access(client, user, room).await?.ok_or_else(not_found)?;
    text_room(&room_access)?;
    let row=client.query_typed_opt("SELECT jsonb_build_object('message_id',m.id::text,'room_id',m.room_id::text,'sender_name',u.full_name,'text',concat_ws(E'\\n',m.forward_context->>'text',m.content),'has_attachments',EXISTS(SELECT 1 FROM message_attachments WHERE message_id=m.id)) FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.room_id=$1 AND m.id=$2 FOR SHARE OF m", &[(&room,Type::INT8),(&message,Type::INT8)]).await?.ok_or_else(not_found)?;
    let context: Value = row.get(0);
    if forwarding && context["has_attachments"] == true {
        return Err(bad("FORWARD_ATTACHMENTS_UNAVAILABLE"));
    }
    Ok(context)
}
