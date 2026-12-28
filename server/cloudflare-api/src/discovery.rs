use super::*;
#[path = "discovery_rank.rs"]
mod rank;
use rank::{Card, Profile};

const TOPICS: &[&str] = &[
    "Trò chơi",
    "Âm nhạc",
    "Công nghệ",
    "Học tập",
    "Nghệ thuật",
    "Thể thao",
    "Giải trí",
    "Đời sống",
    "Cộng đồng",
];

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Input {
    topics: Option<Vec<String>>,
    suggest_me: Option<bool>,
    enabled: Option<bool>,
    #[serde(default)]
    tags: Vec<String>,
    generation: Option<i64>,
    #[serde(default)]
    shown: Vec<Exposure>,
}
#[derive(Deserialize)]
struct Exposure {
    channel_id: Id,
    generation: i64,
}

fn labels(input: &mut Input) -> Result<()> {
    if let Some(topics) = &mut input.topics {
        topics.sort();
        topics.dedup();
        if topics.iter().any(|t| !TOPICS.contains(&t.as_str())) {
            return Err(bad("INVALID_TOPICS"));
        }
    }
    for t in &mut input.tags {
        *t = t
            .trim()
            .trim_start_matches('#')
            .nfc()
            .collect::<String>()
            .to_lowercase();
        if t.is_empty() || t.chars().count() > 32 || t.chars().any(char::is_control) {
            return Err(bad("INVALID_TAG"));
        }
    }
    input.tags.sort();
    input.tags.dedup();
    if input.tags.len() > 5 {
        return Err(bad("TOO_MANY_TAGS"));
    }
    Ok(())
}

async fn settings(tx: &Transaction<'_>, id: Id, user: i64, input: Option<Input>) -> Result<Value> {
    let c = locked_channel(tx, id).await?;
    if c.creator_id != user || !c.is_available {
        return Err(forbidden());
    }
    let row=tx.query_typed_one("SELECT (SELECT count(*) FROM channel_members WHERE channel_id=$1),created_at+interval '24 hours',created_at<=now()-interval '24 hours' FROM channels WHERE id=$1",&[(&id.0,Type::INT8)]).await?;
    let missing = (3 - row.get::<_, i64>(0)).max(0);
    let mut reasons = vec![];
    if !c.public_link_enabled() {
        reasons.push("Bật liên kết công khai");
    }
    if c.description.as_deref().unwrap_or("").trim().is_empty() {
        reasons.push("Thêm mô tả");
    }
    if missing > 0 {
        reasons.push("Cần ít nhất 3 thành viên");
    }
    if !row.get::<_, bool>(2) {
        reasons.push("Cần đủ 24 giờ từ lúc tạo");
    }
    if let Some(v) = input {
        let enabled = v.enabled.ok_or_else(|| bad("MISSING_ENABLED"))?;
        let topics = v.topics.unwrap_or_default();
        if topics.len() > 3 || enabled && topics.is_empty() {
            return Err(bad("INVALID_TOPICS"));
        }
        if enabled && let Some(&reason) = reasons.first() {
            return Err(ApiError::new(409, "NOT_ELIGIBLE", reason));
        }
        let changed=tx.query_typed_opt("INSERT INTO channel_discovery AS d(channel_id,enabled,topics,tags,first_listed) VALUES($1,$2,$3,$4,CASE WHEN $2 THEN now() END)
 ON CONFLICT(channel_id) DO UPDATE SET enabled=$2,topics=$3,tags=$4,generation=d.generation+1,
 first_listed=coalesce(d.first_listed,excluded.first_listed),history_start=now()
 WHERE (d.enabled,d.topics,d.tags) IS DISTINCT FROM ($2,$3,$4) RETURNING generation",&[(&id.0,Type::INT8),(&enabled,Type::BOOL),(&topics,Type::TEXT_ARRAY),(&v.tags,Type::TEXT_ARRAY)]).await?;
        if changed.is_some() {
            tx.query_typed(
                "DELETE FROM discovery_daily WHERE channel_id=$1",
                &[(&id.0, Type::INT8)],
            )
            .await?;
        }
    }
    let d=tx.query_typed_one("SELECT coalesce(enabled,false),coalesce(topics,'{}'),coalesce(tags,'{}') FROM (SELECT $1 AS id) x LEFT JOIN channel_discovery ON channel_id=x.id",&[(&id.0,Type::INT8)]).await?;
    Ok(
        json!({"channel_id":id,"catalog":TOPICS,"enabled":d.get::<_,bool>(0),"topics":d.get::<_,Vec<String>>(1),"tags":d.get::<_,Vec<String>>(2),"missing":missing,"eligible_at":row.get::<_,chrono::DateTime<chrono::Utc>>(1),"reasons":reasons,"name":c.name}),
    )
}

async fn snapshot(
    tx: &Transaction<'_>,
    user: i64,
    topics: &Option<Vec<String>>,
    popular: bool,
) -> Result<Uuid> {
    let mut profile = Profile::default();
    if !popular {
        profile.learn(topics.clone().unwrap_or_default(), 0, 6);
        for row in tx
            .query_typed(
                "SELECT labels,age,points FROM discovery_signals($1)",
                &[(&user, Type::INT8)],
            )
            .await?
        {
            profile.learn(row.get(0), row.get(1), row.get(2));
        }
    }
    let rows=tx.query_typed(
        "SELECT d.channel_id,d.generation,d.topics,d.tags,
                (SELECT count(*) FROM channel_members m WHERE m.channel_id=d.channel_id),
                a.recent,a.previous, floor(extract(epoch FROM now()-d.history_start)/86400)::int,
                (extract(epoch FROM d.first_listed)*1000000)::bigint
         FROM channel_discovery d CROSS JOIN LATERAL discovery_activity_counts(d.channel_id) a
         WHERE d.enabled AND discovery_visible($1,d.channel_id) AND (NOT $2 OR d.topics && $3)
           AND NOT EXISTS(SELECT FROM channel_members m WHERE m.user_id=$1 AND m.channel_id=d.channel_id)
           AND NOT EXISTS(SELECT FROM discovery_hidden WHERE user_id=$1 AND kind='channels' AND target=d.channel_id)
         ORDER BY d.channel_id DESC",&[(&user,Type::INT8),(&popular,Type::BOOL),(topics,Type::TEXT_ARRAY)]).await?;
    let cards: Vec<_> = rows
        .iter()
        .map(|r| Card {
            topics: r.get(2),
            tags: r.get(3),
            members: r.get(4),
            active: r.get(5),
            prev: r.get(6),
            history_days: r.get(7),
            listed: r.get(8),
        })
        .collect();
    let mut ids = Vec::<i64>::with_capacity(rows.len());
    let mut versions = Vec::<i64>::with_capacity(rows.len());
    let mut reasons = Vec::with_capacity(rows.len());
    let order = if popular {
        let mut matches: Vec<_> = (0..cards.len()).map(|i| (i, "Cùng sở thích")).collect();
        matches.sort_by_key(|&(i, _)| std::cmp::Reverse(cards[i].members));
        matches
    } else {
        rank::rank(&cards, &profile)
    };
    for (i, reason) in order {
        ids.push(rows[i].get(0));
        versions.push(rows[i].get(1));
        reasons.push(reason);
    }
    let row=tx.query_typed_one(
        "WITH evicted AS (DELETE FROM discovery_pages WHERE id IN
          (SELECT id FROM discovery_pages WHERE user_id=$1 ORDER BY created_at DESC OFFSET 3))
         INSERT INTO discovery_pages(user_id,topics,ids,generations,reasons) VALUES($1,$2,$3,$4,$5) RETURNING id",
        &[(&user,Type::INT8),(topics,Type::TEXT_ARRAY),(&ids,Type::INT8_ARRAY),(&versions,Type::INT8_ARRAY),(&reasons,Type::TEXT_ARRAY)]).await?;
    Ok(row.get(0))
}

async fn feed(
    tx: &Transaction<'_>,
    user: i64,
    topics: Option<Vec<String>>,
    offset: usize,
    cursor: Option<Uuid>,
    popular: bool,
) -> Result<Value> {
    let session = match cursor {
        Some(id) => id,
        None => snapshot(tx, user, &topics, popular).await?,
    };
    let start = i32::try_from(offset)
        .ok()
        .filter(|n| *n <= i32::MAX - 10)
        .ok_or_else(|| bad("INVALID_OFFSET"))?;
    let row=tx.query_typed_opt(
        "SELECT cardinality(ids)>$3+10,ids[($3+1):($3+10)],generations[($3+1):($3+10)],reasons[($3+1):($3+10)]
         FROM discovery_pages WHERE id=$1 AND user_id=$2 AND topics IS NOT DISTINCT FROM $4
           AND created_at>now()-interval '30 minutes'",
        &[(&session,Type::UUID),(&user,Type::INT8),(&start,Type::INT4),(&topics,Type::TEXT_ARRAY)]).await?
        .ok_or_else(||conflict("STALE_DISCOVERY"))?;
    let ids: Vec<i64> = row.get(1);
    let versions: Vec<i64> = row.get(2);
    let reasons: Vec<String> = row.get(3);
    let rows=tx.query_typed(
        "SELECT c.id,c.name,c.description,d.generation,d.topics,d.tags,
                (SELECT count(*) FROM channel_members WHERE channel_id=c.id),a.recent,
                c.icon_upload_id,c.background_upload_id,x.pos
         FROM unnest($2,$3) WITH ORDINALITY x(id,version,pos)
         JOIN channels c ON c.id=x.id
         JOIN channel_discovery d ON d.channel_id=x.id AND d.generation=x.version
         CROSS JOIN LATERAL discovery_activity_counts(c.id) a
         WHERE discovery_visible($1,c.id)
           AND NOT EXISTS(SELECT FROM channel_members WHERE user_id=$1 AND channel_id=c.id)
           AND NOT EXISTS(SELECT FROM discovery_hidden WHERE user_id=$1 AND kind='channels' AND target=c.id)
         ORDER BY x.pos",
        &[(&user,Type::INT8),(&ids,Type::INT8_ARRAY),(&versions,Type::INT8_ARRAY)]).await?;
    let items:Vec<_>=rows.iter().map(|r|{
        let image=|col:usize|r.get::<_,Option<i64>>(col).map(|id|format!("/api/v1/images/{id}/url"));
        json!({"id":Id(r.get(0)),"name":r.get::<_,String>(1),"description":r.get::<_,Option<String>>(2),
               "generation":r.get::<_,i64>(3),"topics":r.get::<_,Vec<String>>(4),"tags":r.get::<_,Vec<String>>(5),
               "members":r.get::<_,i64>(6),"active":r.get::<_,i64>(7),"icon_url":image(8),"background_url":image(9),
               "reason":reasons[r.get::<_,i64>(10) as usize-1]})
    }).collect();
    Ok(
        json!({"items":items,"more":row.get::<_,bool>(0),"cursor":session.to_string(),"catalog":TOPICS,"topics":topics}),
    )
}

pub(super) async fn handle(
    client: &mut Client,
    env: &Env,
    actor: &Actor,
    req: Request,
) -> Result<Response> {
    use Method::{Delete, Get, Post, Put};
    let path = req.path();
    let parts = path
        .trim_start_matches("/api/v1/")
        .split('/')
        .collect::<Vec<_>>();
    let cursor = req
        .url()
        .map_err(|_| bad("INVALID_PATH"))?
        .query_pairs()
        .find(|p| p.0 == "cursor")
        .map(|p| Uuid::parse_str(&p.1).map_err(|_| bad("INVALID_CURSOR")))
        .transpose()?;
    let offset = req
        .url()
        .map_err(|_| bad("INVALID_PATH"))?
        .query_pairs()
        .find(|p| p.0 == "offset")
        .and_then(|p| p.1.parse::<usize>().ok())
        .unwrap_or(0);
    let method = req.method();
    let mut v = if matches!(method, Put | Post) && parts.get(1) != Some(&"hidden") {
        auth::json_body::<Input>(req).await?
    } else {
        Input::default()
    };
    labels(&mut v)?;
    let user = actor.user_id;
    let tx = client.transaction().await?;
    auth::lock_session(&tx, actor, false).await?;
    let id = |s: &str| s.parse::<Id>().map_err(|_| bad("INVALID_ID"));
    let data = match (method.clone(), parts.as_slice()) {
        (Get | Put, ["channels", c, "discovery"]) => {
            settings(&tx, id(c)?, user, (method == Put).then_some(v)).await?
        }
        (Get | Put, ["discovery", "preferences"]) | (Get, ["discovery", "feed" | "popular"]) => {
            if method == Put {
                tx.query_typed("INSERT INTO discovery_preferences AS p(user_id,topics,suggest_me) VALUES($1,$2,coalesce($3,true)) ON CONFLICT(user_id) DO UPDATE SET topics=coalesce($2,p.topics),suggest_me=coalesce($3,p.suggest_me)",&[(&user,Type::INT8),(&v.topics,Type::TEXT_ARRAY),(&v.suggest_me,Type::BOOL)]).await?;
            }
            let r = tx
                .query_typed_opt(
                    "SELECT topics,suggest_me FROM discovery_preferences WHERE user_id=$1",
                    &[(&user, Type::INT8)],
                )
                .await?;
            let topics = r.as_ref().and_then(|r| r.get::<_, Option<Vec<String>>>(0));
            if parts[1] != "preferences" {
                feed(&tx, user, topics, offset, cursor, parts[1] == "popular").await?
            } else {
                json!({"topics":topics,"catalog":TOPICS,"suggest_me":r.is_none_or(|r|r.get::<_,bool>(1))})
            }
        }
        (Get, ["discovery", "people"]) => {
            let rows = tx.query_typed(
                "SELECT person, coalesce(nullif(u.full_name,''),u.username), shared, u.username, d.avatar_upload_id
                 FROM discovery_people($1) JOIN users u ON u.id=person
                 LEFT JOIN user_details d ON d.user_id=person
                 ORDER BY shared DESC,smallest,person LIMIT 11 OFFSET $2",
                &[(&user, Type::INT8), (&(offset as i64), Type::INT8)],
            ).await?;
            let items: Vec<_> = rows.iter().take(10).map(|r| {
                let avatar: Option<i64> = r.get(4);
                json!({
                    "id": Id(r.get(0)), "name": r.get::<_,String>(1), "shared": r.get::<_,i64>(2),
                    "username": r.get::<_,String>(3),
                    "avatar_url": avatar.map(|id| format!("/api/v1/images/{id}/url"))
                })
            }).collect();
            json!({"items":items,"more":rows.len()>10})
        }
        (
            Put | Delete,
            [
                "discovery",
                "hidden",
                kind @ ("channels" | "people"),
                target,
            ],
        ) => {
            let sql = if method == Put {
                "INSERT INTO discovery_hidden(user_id,kind,target) VALUES($1,$2,$3) ON CONFLICT DO NOTHING"
            } else {
                "DELETE FROM discovery_hidden WHERE user_id=$1 AND kind=$2 AND target=$3"
            };
            tx.query_typed(
                sql,
                &[
                    (&user, Type::INT8),
                    (kind, Type::TEXT),
                    (&id(target)?.0, Type::INT8),
                ],
            )
            .await?;
            json!({})
        }
        (Post, ["discovery", "events"]) => {
            if v.shown.len() > 10 {
                return Err(bad("INVALID_BATCH"));
            }
            let ids: Vec<_> = v.shown.iter().map(|e| e.channel_id.0).collect();
            let versions: Vec<_> = v.shown.iter().map(|e| e.generation).collect();
            tx.query_typed("INSERT INTO discovery_daily(user_id,channel_id,shown)
 SELECT DISTINCT $1,d.channel_id,now() FROM unnest($2,$3) x(id,version) JOIN channel_discovery d ON d.channel_id=x.id AND d.generation=x.version
 WHERE discovery_visible($1,x.id) AND NOT EXISTS(SELECT FROM channel_members WHERE channel_id=x.id AND user_id=$1)
 ON CONFLICT(user_id,channel_id,day) DO UPDATE SET shown=now() WHERE discovery_daily.shown IS NULL",&[(&user,Type::INT8),(&ids,Type::INT8_ARRAY),(&versions,Type::INT8_ARRAY)]).await?;
            json!({})
        }
        (Get, ["discovery", "channels", c]) | (Post, ["discovery", "channels", c, "join"]) => {
            let cid = id(c)?;
            let channel = locked_channel(&tx, cid).await?;
            let params = &[
                (
                    &user as &(dyn tokio_postgres::types::ToSql + Sync),
                    Type::INT8,
                ),
                (&cid.0, Type::INT8),
            ];
            let r=tx.query_typed_opt("SELECT generation,topics,tags,(SELECT count(*) FROM channel_members WHERE channel_id=$2),
 (SELECT recent FROM discovery_activity_counts($2))
 FROM channel_discovery WHERE channel_id=$2 AND discovery_visible($1,$2)
 AND NOT EXISTS(SELECT FROM discovery_hidden WHERE user_id=$1 AND kind='channels' AND target=$2)",params).await?.ok_or_else(not_found)?;
            let generation: i64 = r.get(0);
            if method == Post {
                if Some(generation) != v.generation {
                    return Err(conflict("STALE_DISCOVERY"));
                }
                if role(&tx, cid, Id(user)).await?.is_none() {
                    add_member(&tx, cid, Id(user)).await?;
                    tx.query_typed("UPDATE discovery_daily a SET via_feed=true WHERE user_id=$1 AND channel_id=$2 AND day=(now() AT TIME ZONE 'UTC')::date
 AND EXISTS(SELECT FROM discovery_daily WHERE user_id=$1 AND channel_id=$2 AND shown>=now()-interval '24 hours')",params).await?;
                }
                json!({"channel_id":cid})
            } else {
                let mut preview = channel.preview();
                preview["generation"] = json!(generation);
                preview["topics"] = json!(r.get::<_, Vec<String>>(1));
                preview["tags"] = json!(r.get::<_, Vec<String>>(2));
                preview["members"] = json!(r.get::<_, i64>(3));
                preview["active"] = json!(r.get::<_, i64>(4));
                tx.query_typed("INSERT INTO discovery_daily(user_id,channel_id,preview) VALUES($1,$2,true) ON CONFLICT(user_id,channel_id,day) DO UPDATE SET preview=true WHERE NOT discovery_daily.preview",params).await?;
                let members = tx
                    .query_typed(
                        "SELECT user_id FROM channel_members WHERE channel_id=$1 LIMIT 41",
                        &[(&cid.0, Type::INT8)],
                    )
                    .await?;
                tx.commit().await?;
                if members.len() <= 40 {
                    let states = futures_util::future::join_all(
                        members
                            .iter()
                            .map(|m| crate::realtime::presence_of(env, m.get(0))),
                    )
                    .await;
                    if states.iter().all(Option::is_some) {
                        preview["online"] =
                            json!(states.into_iter().flatten().filter(|p| p.online).count());
                    }
                }
                if client.query_typed_opt("SELECT generation FROM channel_discovery WHERE channel_id=$2 AND discovery_visible($1,$2) AND generation=$3",&[(&user,Type::INT8),(&cid.0,Type::INT8),(&generation,Type::INT8)]).await?.is_none(){return Err(not_found());}
                return reply(preview, 200);
            }
        }
        _ => return Err(not_found()),
    };
    tx.commit().await?;
    reply(data, 200)
}
