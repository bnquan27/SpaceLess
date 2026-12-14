use std::collections::BTreeMap;

use super::*;
use serde_json::json;

fn snapshot() -> Snapshot {
    let person = |id: &str, name: &str| json!({"user_id":id,"username":name,"full_name":name,"avatar_url":null});
    let room = |id: &str, kind: &str| {
        json!({"room_id":id,"channel_id":(kind != "DM").then_some("10"),"category_id":null,
            "room_name":"Phòng","type":kind,"is_private":false,"is_read_only":false,"member_ids":null,
            "last_message_sequence":"4","last_read_sequence":"4","unread_count":0})
    };
    serde_json::from_value(json!({
        "profile": person("1", "An"),
        "channels": [], "categories": [],
        "rooms": [room("20", "TEXT")], "dms": [room("30", "DM")],
        "friends": [person("2", "Bình")],
        "friend_presence": {"2":{"online":false,"version":"5"}},
        "friend_requests": [], "blocks": [], "invitations": [], "voice_states": [],
        "revisions": {"user:1":"7","room:20":"3"},
    }))
    .unwrap()
}

fn event(kind: &str, stream: &str, revision: u64, data: Value) -> Event {
    serde_json::from_value(
        json!({"type":kind,"stream":stream,"revision":revision.to_string(),"data":data}),
    )
    .unwrap()
}

#[test]
fn events_apply_once_in_order_and_gaps_ask_for_a_reload() {
    let mut state = snapshot();
    let message = |revision: u64, sender: &str| {
        event(
            "MESSAGE_CREATE",
            "room:20",
            revision,
            json!({"room_id":"20","room_sequence":(revision + 1).to_string(),"sender_id":sender}),
        )
    };
    let fresh = Applied::Fresh { reload: false };
    assert_eq!(state.apply(&message(4, "2")), fresh);
    assert_eq!(state.apply(&message(4, "2")), Applied::Stale);
    assert_eq!(state.apply(&message(6, "2")), Applied::Gap);
    assert_eq!(state.apply(&message(5, "1")), fresh);
    assert_eq!(state.rooms[0].unread_count, 1);
    assert_eq!(state.rooms[0].last_message_sequence, Id(6));
    let read = event(
        "MESSAGE_READ_UPDATE",
        "room:20",
        6,
        json!({"room_id":"20","user_id":"1","last_read_sequence":"6"}),
    );
    assert_eq!(state.apply(&read), fresh);
    assert_eq!(state.rooms[0].unread_count, 0);
    for (kind, reload) in [
        ("CHANNEL_UPDATE", true),
        ("NOTIFICATIONS_CHANGED", false),
        ("MESSAGE_DELETE", true),
    ] {
        let revision = state.revisions["user:1"].0 + 1;
        assert_eq!(
            state.apply(&event(kind, "user:1", revision, json!({}))),
            Applied::Fresh { reload }
        );
    }
}

#[test]
fn direct_messages_keep_the_latest_preview() {
    let mut state = snapshot();
    let data = |text: &str| {
        json!({"room_id":"30","message_id":"9","room_sequence":"5","sender_id":"2","content":text,
            "time_created":"2026-12-12T01:02:03Z","attachments":[{}],"forward_context":null})
    };
    state.apply(&event("MESSAGE_CREATE", "room:30", 1, data("Chào")));
    state.apply(&event("MESSAGE_UPDATE", "room:30", 2, data("Chào An")));
    let last = state.dms[0].last_message.as_ref().unwrap();
    assert_eq!(last.content, "Chào An");
    assert!(last.has_attachments && !last.is_forwarded);
}

#[test]
fn older_presence_never_replaces_newer_presence() {
    let mut state = snapshot();
    let seen = |online, version| Presence {
        online,
        version: Id(version),
    };
    assert!(!state.see(Id(2), seen(true, 5)));
    assert!(state.see(Id(2), seen(true, 6)));
    assert!(!state.see(Id(9), seen(true, 1)));
    assert_eq!(state.online(Id(2)), Some(true));
    assert_eq!(state.online(Id(9)), None);
}

#[test]
fn channels_with_the_same_name_get_distinct_codes() {
    let channel = |id: &str, name: &str| -> Channel {
        serde_json::from_value(json!({"channel_id":id,"channel_name":name,"description":null,
            "role":"CREATOR","join_mode":"PUBLIC_LINK","invite_code":"a","icon_url":null,"members":[]}))
        .unwrap()
    };
    let codes = duplicate_codes(&[
        channel("11234567", "Nhóm học"),
        channel("21234567", " nhóm HỌC "),
        channel("3", "Khác"),
    ]);
    assert_eq!(codes[&Id(11234567)], "#11234567");
    assert_eq!(codes[&Id(21234567)], "#21234567");
    assert!(!codes.contains_key(&Id(3)));
}

#[test]
fn search_ignores_vietnamese_marks() {
    assert!(matches("dac san", "Đặc sản miền Trung"));
    assert!(matches("trung dac", "Đặc sản miền Trung"));
    assert!(matches("ĐẶC", "Đa\u{323}\u{306}c sản"));
    assert!(!matches("bac", "Đặc sản miền Trung"));
    assert_eq!(initials("bảo  an"), "BA");
    assert_eq!(initials("Nguyễn Văn Đạt"), "NĐ");
    assert_eq!(initials("An"), "A");
}

#[test]
fn nicknames_replace_names_until_removed_and_unknown_peers_stay_visible() {
    let mut state = snapshot();
    state.dms[0].member_ids = Some(vec![Id(1), Id(9)]);
    let mut saved = Saved {
        nicknames: BTreeMap::from([(Id(1), "Tôi".into()), (Id(2), "Bé".into())]),
        ..Saved::default()
    };
    assert!(!state.name_people(&mut saved));
    state.name_people(&mut saved);
    let friend = &state.friends[0];
    assert_eq!(
        (&*friend.full_name, friend.original.as_deref()),
        ("Bé", Some("Bình"))
    );
    assert_eq!(state.profile.full_name, "An");
    assert_eq!(
        state.dm_peer(&state.dms[0]).unwrap().full_name,
        "Thành viên 9"
    );
    assert_eq!(state.dm_with(Id(9)).unwrap().room_id, Id(30));
    state.dms[0].member_ids = Some(vec![Id(1), Id(2)]);
    assert!(state.name_people(&mut saved));
    saved.nicknames.clear();
    assert!(!state.name_people(&mut saved));
    let friend = &state.friends[0];
    assert_eq!((&*friend.full_name, &friend.original), ("Bình", &None));
    state.friends.clear();
    state.name_people(&mut saved);
    assert_eq!(state.dm_peer(&state.dms[0]).unwrap().full_name, "Bình");
}

#[test]
fn matched_words_are_found_without_accents() {
    let text = "Ok, 9 giờ ở Thư viện nhé";
    let found = spans("thu vien", text);
    let words: Vec<_> = found.iter().map(|range| &text[range.clone()]).collect();
    assert_eq!(words, ["Thư", "viện"]);
    assert_eq!(spans("ie ien", "viện"), [1..6]);
}
