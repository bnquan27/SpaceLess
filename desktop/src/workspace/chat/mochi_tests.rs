use super::*;

impl Chat {
    fn recall_fixture(
        workspace: Entity<Workspace>,
        n: u64,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let data: Snapshot = serde_json::from_value(serde_json::json!({
            "profile":{"user_id":"1","username":"test","full_name":"Test"},
            "rooms":[{"room_id":"2","room_name":"Test","type":"TEXT","is_private":false,
            "is_read_only":false,"last_message_sequence":n.to_string(),"last_read_sequence":"0","unread_count":0}],
            "channels":[],"categories":[],"dms":[],"friends":[],"friend_requests":[],
            "blocks":[],"invitations":[],"voice_states":[],"revisions":{}
        })).unwrap();
        let data = Arc::new(data);
        let mut chat = Self::new(
            workspace.downgrade(),
            Auth::default(),
            &data.rooms[0],
            data.clone(),
            String::new(),
            w,
            cx,
        );
        let now = chrono::Utc::now();
        chat.thread.refresh(vec![Page {
            has_newer: false,
            items: (1..=n)
                .map(|i| Message {
                    message_id: Id(i),
                    sender_id: Id(1),
                    client_id: i.to_string(),
                    room_sequence: Id(i),
                    content: format!("Tin nhắn **{i}** với nội dung dài và `code`").repeat(3),
                    time_created: now,
                    time_edited: None,
                    reply_context: None,
                    forward_context: None,
                    attachments: vec![],
                    reaction_counts: Default::default(),
                    my_reaction: None,
                })
                .collect(),
            has_more: false,
            last_message_sequence: Id(n),
            revision: Id(1),
            read_state: vec![],
        }]);
        chat
    }
}

#[test]
fn mochi_recall_targets_only_own_messages_in_the_visible_chat() {
    let mut app = gpui::TestAppContext::single();
    app.update(|cx| {
        gpui_component::init(cx);
        crate::design::apply(cx);
    });
    app.add_window_view(|w, cx| {
        let workspace = cx.new(|cx| Workspace::new(Default::default(), w, cx));
        let chat = cx.new(|cx| Chat::recall_fixture(workspace.clone(), 3, w, cx));
        chat.update(cx, |chat, _| {
            chat.visible = true;
            chat.thread.items[2].sender_id = Id(4);
            assert_eq!(chat.recall_target(None), Ok(Id(2)));
            assert_eq!(chat.recall_target(Some(1)), Ok(Id(1)));
            assert_eq!(chat.recall_target(Some(3)), Err("not_found"));
            chat.visible = false;
            assert_eq!(chat.recall_target(Some(1)), Err("not_allowed"));
        });
        gpui_component::Root::new(workspace, w, cx)
    });
}
