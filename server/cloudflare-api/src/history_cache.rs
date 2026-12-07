use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use tokio_postgres::{
    Client, Row,
    types::{ToSql, Type},
};

pub(crate) struct Page {
    pub user: i64,
    pub room: i64,
    pub before: Option<i64>,
    pub after: Option<i64>,
    pub through: i64,
    pub limit: i64,
    pub revision: i64,
}

pub(crate) async fn load(
    client: &Client,
    page: Page,
) -> Result<Option<Vec<Value>>, tokio_postgres::Error> {
    let order = if page.after.is_some() { "ASC" } else { "DESC" };
    let sql = format!("WITH version AS (
        SELECT $1::bigint viewer_id, COALESCE((SELECT revision FROM stream_revisions WHERE stream='room:'||$2::text),0)::bigint current_revision
    ), page AS (
        SELECT id,room_id,sender_id,client_id,sequence,content,created_at,edited_at,reply_context,forward_context
        FROM messages WHERE room_id=$2 AND ($3::bigint IS NULL OR sequence<$3)
        AND ($4::bigint IS NULL OR sequence>$4) AND sequence<=$5 ORDER BY sequence {order} LIMIT $6
    ) SELECT v.current_revision,v.viewer_id,p.*,
        a.attachment_ids,a.file_names,a.mime_types,a.file_sizes,r.reaction_types,r.reaction_amounts,
        (SELECT reaction_type FROM message_reactions WHERE message_id=p.id AND user_id=$1) my_reaction
    FROM version v LEFT JOIN page p ON v.current_revision=$7
    LEFT JOIN LATERAL (
        SELECT array_agg(a.id ORDER BY a.id) attachment_ids,array_agg(u.file_name ORDER BY a.id) file_names,
        array_agg(u.mime_type ORDER BY a.id) mime_types,array_agg(u.size_bytes ORDER BY a.id) file_sizes
        FROM message_attachments a JOIN file_uploads u ON u.id=a.upload_id WHERE a.message_id=p.id
    ) a ON true
    LEFT JOIN LATERAL (
        SELECT array_agg(c.reaction_type ORDER BY c.reaction_type) reaction_types,
        array_agg(c.amount ORDER BY c.reaction_type) reaction_amounts
        FROM (SELECT reaction_type,count(*)::bigint amount FROM message_reactions WHERE message_id=p.id GROUP BY reaction_type) c
    ) r ON true ORDER BY p.sequence {order}");
    let params: [(&(dyn ToSql + Sync), Type); 7] = [
        (&page.user, Type::INT8),
        (&page.room, Type::INT8),
        (&page.before, Type::INT8),
        (&page.after, Type::INT8),
        (&page.through, Type::INT8),
        (&page.limit, Type::INT8),
        (&page.revision, Type::INT8),
    ];
    let rows = client.query_typed(&sql, &params).await?;
    if rows
        .first()
        .map(|row| row.try_get::<_, i64>("current_revision"))
        .transpose()?
        != Some(page.revision)
    {
        return Ok(None);
    }
    let mut items = Vec::new();
    for row in rows {
        if let Some(id) = row.try_get::<_, Option<i64>>("id")? {
            items.push(message(&row, id)?);
        }
    }
    Ok(Some(items))
}

fn message(row: &Row, id: i64) -> Result<Value, tokio_postgres::Error> {
    let ids = row
        .try_get::<_, Option<Vec<i64>>>("attachment_ids")?
        .unwrap_or_default();
    let names = row
        .try_get::<_, Option<Vec<String>>>("file_names")?
        .unwrap_or_default();
    let mimes = row
        .try_get::<_, Option<Vec<Option<String>>>>("mime_types")?
        .unwrap_or_default();
    let sizes = row
        .try_get::<_, Option<Vec<i64>>>("file_sizes")?
        .unwrap_or_default();
    let attachments: Vec<_> = ids.into_iter().zip(names).zip(mimes).zip(sizes)
        .map(|(((id,name),mime),size)|json!({"attachment_id":id.to_string(),"file_name":name,"mime_type":mime,"file_size_bytes":size})).collect();
    let types = row
        .try_get::<_, Option<Vec<String>>>("reaction_types")?
        .unwrap_or_default();
    let amounts = row
        .try_get::<_, Option<Vec<i64>>>("reaction_amounts")?
        .unwrap_or_default();
    let counts: serde_json::Map<String, Value> = types
        .into_iter()
        .zip(amounts)
        .map(|(kind, n)| (kind, json!(n)))
        .collect();
    Ok(json!({
        "message_id":id.to_string(),
        "room_id":row.try_get::<_,i64>("room_id")?.to_string(),
        "sender_id":row.try_get::<_,i64>("sender_id")?.to_string(),
        "client_id":row.try_get::<_,String>("client_id")?,
        "room_sequence":row.try_get::<_,i64>("sequence")?.to_string(),
        "content":row.try_get::<_,Option<String>>("content")?.unwrap_or_default(),
        "time_created":row.try_get::<_,DateTime<Utc>>("created_at")?,
        "time_edited":row.try_get::<_,Option<DateTime<Utc>>>("edited_at")?,
        "reply_context":row.try_get::<_,Option<Value>>("reply_context")?,
        "forward_context":row.try_get::<_,Option<Value>>("forward_context")?,
        "attachments":attachments,"reaction_counts":counts,"my_reaction":row.try_get::<_,Option<String>>("my_reaction")?,
    }))
}
