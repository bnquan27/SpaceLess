use super::*;

#[test]
fn blocks_unfinished_responses() {
    let quote = crate::thread::Quote {
        message_id: Id(9),
        sender_name: "Vy".into(),
        text: Card {
            kind: Kind::Order,
            ..card()
        }
        .encode(),
        has_attachments: false,
    };
    let mode = Mode::Reply(quote);
    assert!(validate_send(PICK, &mode).is_some());
    assert!(validate_send("Món của mình: Bún đậu", &mode).is_none());
    assert!(validate_send("Living Chat · Hẹn ăn", &Mode::Write).is_some());
    assert!(validate_send("Một câu bình thường", &Mode::Write).is_none());
}

fn card() -> Card {
    Card {
        kind: Kind::Split,
        values: ["Ăn trưa".into(), "100000".into(), "3".into()],
    }
}

#[test]
fn amount_and_rounding() {
    let mut c = card();
    assert_eq!(
        c.details(),
        "100.000 đ  ·  3 người  ·  1 người × 33.334 đ, 2 người × 33.333 đ"
    );
    c.values[2] = "4".into();
    assert!(c.details().ends_with("25.000 đ/người"));
    for bad in ["-1", "1", "0", "3.2", "1001", ""] {
        c.values[2] = bad.into();
        assert!(c.valid().is_err());
    }
}

#[test]
fn plain_text_fallback() {
    for kind in KINDS {
        let c = Card { kind, ..card() };
        assert_eq!(Card::parse(&c.encode()), Some(c.clone()));
        assert_eq!(Card::parse(&(c.encode() + "\ntrả rồi")), None);
    }
    assert!(Card::parse("Living Chat · Chia tiền\nx\n10k\n2").is_none());
    assert!(Card::parse("Living Chat · Hẹn ăn\nx\n\ny").is_none());
}

#[test]
fn only_last_reply_per_member() {
    let make = |sender: u64, root: u64, body: &str| -> Message {
        serde_json::from_value(serde_json::json!({
            "message_id":"20","sender_id":sender.to_string(),"room_sequence":"12","client_id":"test",
            "time_created":"2026-12-01T12:00:00Z","content":body,
            "reply_context":{"message_id":root.to_string(),"sender_name":"A","text":"","has_attachments":false}
        })).unwrap()
    };
    let rows = [
        make(1, 7, "Món của mình: Bánh"),
        make(2, 7, "Món của mình: Trà"),
        make(1, 7, "Món của mình: Phở"),
        make(3, 8, "Món của mình: Cơm"),
        make(2, 7, LEAVE),
        make(4, 7, JOIN),
    ];
    assert_eq!(
        participants(Kind::Order, Id(7), &rows),
        BTreeMap::from([(Id(1), "Phở")])
    );
    assert_eq!(
        participants(Kind::Meal, Id(7), &rows),
        BTreeMap::from([(Id(4), "")])
    );
}
