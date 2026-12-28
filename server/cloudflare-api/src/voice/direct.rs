use super::*;

pub(super) fn busy() -> ApiError {
    ApiError::new(409, "CALL_BUSY", "Đang bận hoặc cuộc gọi đã kết thúc.")
}

async fn changed<C: GenericClient + Sync>(tx: &C, room: i64) -> Result<()> {
    events::emit(
        tx,
        Scope::Room(room),
        "DM_CALL_UPDATE",
        json!({"room_id":room.to_string()}),
    )
    .await
}

pub(super) async fn action(
    client: &mut Client,
    actor: &Actor,
    room: i64,
    action: &str,
    call: Option<i64>,
    env: &Env,
) -> Result<Response> {
    let tx = client.transaction().await?;
    auth::lock_session(&tx, actor, false).await?;
    let pair = tx
        .query_typed_opt(
            "SELECT lo,hi FROM callable_pairs WHERE room_id=$1 AND $2 IN (lo,hi)",
            &[(&room, Type::INT8), (&actor.user_id, Type::INT8)],
        )
        .await?
        .ok_or_else(not_found)?;
    let (lo, hi): (i64, i64) = (pair.get(0), pair.get(1));
    for user in [lo, hi] {
        tx.query_typed_one("SELECT pg_advisory_xact_lock($1)", &[(&user, Type::INT8)])
            .await?;
    }
    let peer = if actor.user_id == lo { hi } else { lo };
    let mut switched = false;
    let id = match action {
        "audio" | "video" => {
            let id = db::snowflake(&tx).await?;
            tx.query_typed_opt("INSERT INTO dm_calls(id,room_id,caller,callee,caller_sid,video)
                SELECT $1,$2,$3,$4,$5,$6 FROM callable_pairs WHERE room_id=$2
                AND NOT EXISTS (SELECT FROM voice_sessions WHERE user_id IN ($3,$4) AND state<>'REVOKE_PENDING'
                    AND NOT (user_id=$3 AND session_id=$5 AND call_id IS NULL))
                AND NOT EXISTS (SELECT FROM dm_calls WHERE ended_at IS NULL AND (caller IN ($3,$4) OR callee IN ($3,$4)))
                RETURNING id", &[(&id,Type::INT8),(&room,Type::INT8),(&actor.user_id,Type::INT8),(&peer,Type::INT8),(&actor.sid,Type::UUID),(&(action=="video"),Type::BOOL)])
                .await?.ok_or_else(busy)?;
            if let Some(row) = tx.query_typed_opt(
                "SELECT id FROM voice_sessions WHERE user_id=$1 AND session_id=$2 AND call_id IS NULL FOR UPDATE",
                &[(&actor.user_id, Type::INT8), (&actor.sid, Type::UUID)],
            ).await? {
                queue_revoke(&tx, row.get(0)).await?;
                switched = true;
            }
            id
        }
        "accept" | "decline" | "end" => {
            let id = call.ok_or_else(invalid_path)?;
            let query = match action {
                "accept" => "UPDATE dm_calls SET accepted_at=now(),callee_sid=$4 WHERE id=$1 AND room_id=$2 AND callee=$3
                    AND accepted_at IS NULL AND ended_at IS NULL AND started_at>now()-interval '30 seconds'
                    AND EXISTS (SELECT FROM callable_pairs WHERE room_id=$2)
                    AND NOT EXISTS (SELECT FROM voice_sessions v WHERE v.user_id IN (caller,callee) AND v.state<>'REVOKE_PENDING') RETURNING id",
                "decline" => "UPDATE dm_calls SET ended_at=now(),outcome='declined' WHERE id=$1 AND room_id=$2 AND callee=$3 AND $4::uuid IS NOT NULL AND accepted_at IS NULL AND ended_at IS NULL RETURNING id",
                _ => "UPDATE dm_calls SET ended_at=now(),outcome=CASE WHEN accepted_at IS NULL THEN 'cancelled' ELSE 'ended' END
                    WHERE id=$1 AND room_id=$2 AND ($3,$4) IN ((caller,caller_sid),(callee,callee_sid)) AND ended_at IS NULL RETURNING id",
            };
            tx.query_typed_opt(
                query,
                &[
                    (&id, Type::INT8),
                    (&room, Type::INT8),
                    (&actor.user_id, Type::INT8),
                    (&actor.sid, Type::UUID),
                ],
            )
            .await?
            .ok_or_else(busy)?;
            id
        }
        _ => return Err(invalid_path()),
    };
    changed(&tx, room).await?;
    if action == "end" {
        revoke_invalid(&tx).await?;
    }
    tx.commit().await?;
    if switched || action == "end" {
        flush_after_commit(client, env).await?;
    }
    Response::from_json(&json!({"id":id.to_string()})).map_err(|_| ApiError::internal())
}

pub(crate) async fn expire<C: GenericClient + Sync>(tx: &C) -> Result<()> {
    let rows=tx.query_typed("UPDATE dm_calls c SET ended_at=now(),outcome=CASE WHEN accepted_at IS NULL THEN 'missed' ELSE 'ended' END
        WHERE ended_at IS NULL AND (
          (accepted_at IS NULL AND started_at<=now()-interval '30 seconds')
          OR NOT EXISTS (SELECT FROM callable_pairs p WHERE p.room_id=c.room_id)
          OR EXISTS (SELECT FROM voice_sessions v WHERE v.call_id=c.id AND v.state='REVOKE_PENDING')
          OR (accepted_at<now()-interval '45 seconds' AND (SELECT count(*) FROM voice_sessions v WHERE v.call_id=c.id)<2)
          OR NOT EXISTS (SELECT FROM auth_sessions a WHERE a.session_id=c.caller_sid AND a.revoked_at IS NULL AND a.expires_at>now())
          OR (accepted_at IS NOT NULL AND NOT EXISTS (SELECT FROM auth_sessions a WHERE a.session_id=c.callee_sid AND a.revoked_at IS NULL AND a.expires_at>now()))
        ) RETURNING room_id", &[]).await?;
    for row in &rows {
        changed(tx, row.get(0)).await?;
    }
    if !rows.is_empty() {
        revoke_invalid(tx).await?;
    }
    Ok(())
}
