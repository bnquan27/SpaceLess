use super::*;

impl Chat {
    pub(in crate::workspace) fn fixture_list(&self) -> ListState {
        self.list.clone()
    }

    pub(in crate::workspace) fn large_fixture(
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
            has_newer: false,
            last_message_sequence: Id(n),
            revision: Id(1),
            read_state: vec![],
        }]);
        chat.stage = Stage::Ready;
        chat.arrange();
        assert_eq!(chat.thread.items.len(), n as usize);
        chat.cursor = Some(chat.rows.last().unwrap().key.clone());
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
        let chat = cx.new(|cx| Chat::large_fixture(workspace.clone(), 3, w, cx));
        chat.update(cx, |chat, _| {
            chat.visible = true;
            chat.thread.items[2].sender_id = Id(4);
            assert_eq!(chat.recall_target(None), Ok(Id(2)));
            assert_eq!(chat.recall_target(Some(1)), Ok(Id(1)));
            assert_eq!(chat.recall_target(Some(3)), Err("not_found"));
            chat.thread.newer = Some(Id(4));
            assert_eq!(chat.recall_target(None), Err("not_found"));
            chat.visible = false;
            assert_eq!(chat.recall_target(Some(1)), Err("not_allowed"));
        });
        gpui_component::Root::new(workspace, w, cx)
    });
}

#[test]
fn message_jump_keeps_draft_focus_and_restarts_the_highlight() {
    struct Frame(Entity<Chat>);

    impl Render for Frame {
        fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
            col().w(px(680.)).h(px(720.)).child(self.0.clone())
        }
    }

    let mut app = gpui::TestAppContext::single();
    app.update(|cx| {
        gpui_component::init(cx);
        crate::design::apply(cx);
    });
    let mut view = None;
    let (_root, cx) = app.add_window_view(|w, cx| {
        let workspace = cx.new(|cx| Workspace::new(Default::default(), w, cx));
        let chat = cx.new(|cx| Chat::large_fixture(workspace, 1000, w, cx));
        view = Some(chat.clone());
        let frame = cx.new(|_| Frame(chat));
        gpui_component::Root::new(frame, w, cx)
    });
    let view = view.unwrap();
    for id in [Id(500), Id(12), Id(12)] {
        cx.update(|w, cx| {
            view.update(cx, |s, cx| {
                s.asked = 1;
                s.requesting = id == Id(500);
                s.seek(Goal::Message(id), w, cx);
                if s.requesting {
                    assert!(s.highlight.is_none());
                    assert!(s.draft.focus_handle(cx).is_focused(w));
                    s.requesting = false;
                    s.aim(w, cx);
                }
                assert!(s.cursor.is_none());
                assert!(s.draft.focus_handle(cx).is_focused(w));
                let (target, start) = s.highlight.unwrap();
                assert_eq!(target, id);
                assert!(start.elapsed().as_secs_f32() < 3.);
            });
            super::super::ROWS_DRAWN.with_borrow_mut(Vec::clear);
            w.refresh();
            w.draw(cx).clear(cx);
            super::super::ROWS_DRAWN
                .with_borrow(|rows| assert!(rows.contains(&(id.0 as usize - 1))));
            view.update(cx, |s, _| {
                s.highlight.as_mut().unwrap().1 -= std::time::Duration::from_secs(4);
            });
        });
    }
    cx.update(|w, cx| {
        w.refresh();
        w.draw(cx).clear(cx);
        assert!(view.read(cx).highlight.is_none());
    });
}
