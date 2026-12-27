use serde_json::json;

use super::super::Search;
use super::{
    controls::{members, parse_day},
    *,
};
use crate::model::{Id, Snapshot};

fn message(content: &str) -> Message {
    serde_json::from_value(json!({
        "message_id": "5", "room_sequence": "3", "client_id": "", "sender_id": "1",
        "content": content, "time_created": "2026-12-24T23:30:00Z",
        "attachments": [
            {"attachment_id":"1","file_name":"ảnh.png","file_size_bytes":1,"mime_type":"image/png"},
            {"attachment_id":"2","file_name":"phim.mp4","file_size_bytes":2,"mime_type":"video/mp4"},
            {"attachment_id":"3","file_name":"bài.pdf","file_size_bytes":3,"mime_type":"application/pdf"}
        ]
    })).unwrap()
}

#[test]
fn member_options_follow_channel_and_dm_membership() {
    let person = |id: &str| json!({"user_id":id,"username":id,"full_name":id,"role":"MEMBER"});
    let room = |id: &str, kind: &str, channel: Option<&str>| {
        json!({
            "room_id":id, "channel_id":channel, "room_name":"A", "type":kind, "is_private":false,
            "is_read_only":false, "member_ids":["1","3"], "last_message_sequence":"0",
            "last_read_sequence":"0", "unread_count":0
        })
    };
    let data: Snapshot = serde_json::from_value(json!({
        "profile": person("1"), "friends": [person("3"),person("4")],
        "channels": [{"channel_id":"10","channel_name":"A","role":"MEMBER","join_mode":"PRIVATE",
            "members":[person("2"),person("1")]}],
        "rooms":[room("20","TEXT",Some("10"))],"dms":[room("30","DM",None)],
        "categories":[], "friend_requests":[], "blocks":[], "invitations":[], "voice_states":[], "revisions":{}
    })).unwrap();
    let ids = |room| {
        members(&data, Id(room))
            .into_iter()
            .map(|p| p.user_id.0)
            .collect::<Vec<_>>()
    };
    assert_eq!(ids(20), [1, 2]);
    assert_eq!(ids(30), [1, 3]);
}

#[test]
fn mentions_use_whole_visible_handles() {
    for text in ["@AN.", "Chào **@an**!", "(@an)"] {
        assert!(mentions(&Rich::parse(text), "an"), "{text}");
    }
    for text in [
        "@anh",
        "@an.le",
        "@an-2",
        "@an_1",
        "foo@an",
        "https://example.org/@an",
    ] {
        assert!(!mentions(&Rich::parse(text), "an"), "{text}");
    }
    assert!(mentions(&Rich::parse("@Bảo.An,"), "bảo.an"));
}

#[test]
fn search_combines_fields_and_refreshes_the_same_hits() {
    let mut item = message("Chào @an, [xem ở đây](https://example.org)");
    let day = clock::day(item.time_created);
    let mut filters = Filters {
        sender: Some(Person::stranger(Id(1))),
        mention: Some(Person {
            username: "an".into(),
            ..Person::stranger(Id(2))
        }),
        day: Some(day),
        has: vec![Data::Link],
    };
    assert!(filters.line(&item, "chao").is_some());
    assert!(filters.line(&item, "khác").is_none());
    assert_eq!(filters.files(&item, Kind::Media, "anh").count(), 1);
    filters.day = day.succ_opt();
    assert!(filters.line(&item, "").is_none());
    assert_eq!(filters.files(&item, Kind::Files, "").count(), 0);
    filters.day = Some(day);
    item.content = "@an".into();
    assert!(filters.line(&item, "").is_none());
    filters.has.push(Data::Video);
    assert!(filters.line(&item, "").is_some());
    assert_eq!(filters.files(&item, Kind::Files, "").count(), 1);
    let mut search = Search {
        query: String::new(),
        kind: Kind::Files,
        filters,
        id: Id(5),
        hits: vec![],
    };
    search.refresh(std::slice::from_ref(&item));
    assert_eq!(search.hits, [Id(5)]);
    item.sender_id = Id(2);
    search.refresh(std::slice::from_ref(&item));
    assert!(search.hits.is_empty());
    item.sender_id = Id(1);
    item.content = "@anh".into();
    search.kind = Kind::Messages;
    search.refresh(&[item]);
    assert!(search.hits.is_empty());
}

#[test]
fn attachment_only_messages_and_date_validation() {
    let item = message("");
    for (data, file) in [
        (Data::Image, "ảnh.png"),
        (Data::Video, "phim.mp4"),
        (Data::File, "bài.pdf"),
    ] {
        let filters = Filters {
            has: vec![data],
            ..Filters::default()
        };
        assert_eq!(filters.line(&item, "").as_deref(), Some(file));
    }
    assert_eq!(parse_day("  ").unwrap(), None);
    assert!(parse_day("29/02/2026").is_err());
    assert_eq!(
        parse_day("29/02/2024").unwrap(),
        NaiveDate::from_ymd_opt(2024, 2, 29)
    );
}
