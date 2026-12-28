use super::*;
use crate::model::DirectCall;
use axum::http::Method;
use gpui_kit_assets::IconName;
use parts::{clipped, tool};
use std::time::Instant;

#[derive(Default)]
pub(super) struct State {
    pub(super) local: Option<Id>,
    pub(super) active: Option<Id>,
    pub(super) camera: bool,
    pub(super) small: bool,
    history: Option<Id>,
    confirm: Option<(Id, bool)>,
    pub(super) busy: bool,
    timer: Option<(Id, bool, Instant, u64)>,
}

fn duration(seconds: u64) -> String {
    format!("{:02}:{:02}", seconds / 60, seconds % 60)
}

impl Workspace {
    fn current_direct(&self) -> Option<&DirectCall> {
        let data = self.data.as_ref()?;
        data.dm_calls.iter().find(|c| {
            c.outcome.is_none()
                && (c.id == self.direct_call.local.unwrap_or_default()
                    || (!c.accepted && c.caller != data.profile.user_id))
        })
    }

    pub(super) fn sync_direct(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let call = self.current_direct().cloned();
        if let Some(id) = self.direct_call.local
            && let Some(ended) = self.data.as_ref().and_then(|d| {
                d.dm_calls
                    .iter()
                    .find(|c| c.id == id && c.outcome.is_some())
            })
        {
            let outcome = ended.outcome.clone();
            self.direct_call.local = None;
            self.direct_call.camera = false;
            if self.direct_call.active.is_some() {
                self.hang_up(w, cx);
            }
            self.notice = Some(
                match outcome.as_deref() {
                    Some("declined") => "Cuộc gọi bị từ chối.",
                    Some("missed") => "Không có người trả lời.",
                    _ => "Cuộc gọi đã kết thúc.",
                }
                .into(),
            );
        }
        let Some(call) = call else {
            self.direct_call.timer = None;
            return;
        };
        if call.accepted
            && self.direct_call.local == Some(call.id)
            && self.direct_call.active.is_none()
        {
            self.direct_call.active = Some(call.id);
            self.direct_call.small = false;
            self.enter(call.room, w, cx);
        }
        if self
            .direct_call
            .timer
            .is_some_and(|(id, a, _, _)| id == call.id && a == call.accepted)
        {
            return;
        }
        let start = Instant::now();
        self.direct_call.timer = Some((call.id, call.accepted, start, call.seconds));
        cx.spawn_in(w, async move |this, cx| {
            loop {
                let keep = this
                    .update_in(cx, |s, w, cx| {
                        if !s.direct_call.timer.is_some_and(|(_, _, t, _)| t == start) {
                            return false;
                        }
                        let elapsed = start.elapsed().as_secs();
                        if !call.accepted {
                            if call.seconds + elapsed >= 30 {
                                s.direct_call.timer = None;
                                s.direct_action(call.room, "expire", None, false, w, cx);
                                return false;
                            }
                            if elapsed % 4 == 0 {
                                #[cfg(windows)]
                                unsafe {
                                    #[link(name = "user32")]
                                    unsafe extern "system" {
                                        fn MessageBeep(kind: u32) -> i32;
                                    }
                                    MessageBeep(0x40);
                                }
                            }
                        }
                        cx.notify();
                        true
                    })
                    .unwrap_or(false);
                if !keep {
                    break;
                }
                cx.background_executor().timer(Duration::from_secs(1)).await;
            }
        })
        .detach();
    }

    pub(super) fn finish_direct(
        &mut self,
        room: Id,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        let Some(id) = self.direct_call.active.take() else {
            return false;
        };
        self.direct_call.small = false;
        self.direct_call.camera = false;
        self.direct_call.timer = None;
        if self.direct_call.local.take() == Some(id) {
            self.direct_action(room, "end", Some(id), false, w, cx);
        }
        true
    }

    fn direct_action(
        &mut self,
        room: Id,
        action: &'static str,
        id: Option<Id>,
        camera: bool,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.direct_call.busy && !matches!(action, "end" | "expire") {
            return;
        }
        self.direct_call.busy = true;
        self.direct_call.confirm = None;
        let auth = self.auth.clone();
        let mut path = format!("rooms/{room}/calls/{action}");
        if let Some(id) = id {
            path.push_str(&format!("?call_id={id}"));
        }
        let task = net::spawn(async move {
            auth.call::<serde_json::Value>(Method::POST, &path, None)
                .await
        });
        cx.spawn_in(w, async move |this, cx| {
            let result = task.await.unwrap_or_else(|_| Err(Fault::network()));
            this.update_in(cx, |s, w, cx| {
                s.direct_call.busy = false;
                match result {
                    Ok(value) if matches!(action, "audio" | "video" | "accept") => {
                        s.direct_call.local = serde_json::from_value(value["id"].clone()).ok();
                        s.direct_call.camera = camera;
                        s.sync_direct(w, cx);
                    }
                    Ok(_) => {
                        if action == "end" {
                            s.direct_call.local = None;
                        }
                    }
                    Err(f) => {
                        s.notice = Some(match f.status {
                            404 | 405 => {
                                "Máy chủ chưa hỗ trợ gọi riêng hoặc bạn không còn quyền gọi.".into()
                            }
                            409 => "Người dùng đang bận hoặc cuộc gọi đã kết thúc.".into(),
                            _ => f.message,
                        })
                    }
                }
                s.refresh(|_, _, _| {});
                cx.notify();
            })
            .ok();
        })
        .detach();
        cx.notify();
    }

    fn start_direct(&mut self, room: Id, video: bool, w: &mut Window, cx: &mut Context<Self>) {
        if self.direct_call.busy || self.current_direct().is_some() {
            return;
        }
        if self.voice.call.room().is_some() {
            if self.direct_call.confirm != Some((room, video)) {
                self.direct_call.confirm = Some((room, video));
                cx.notify();
                return;
            }
            self.hang_up(w, cx);
        }
        self.direct_action(
            room,
            if video { "video" } else { "audio" },
            None,
            video,
            w,
            cx,
        );
    }

    pub(super) fn direct_tools(&self, room: &Room, cx: &mut Context<Self>) -> Div {
        let id = room.room_id;
        row()
            .gap(px(S))
            .when(
                !room.is_read_only
                    && self.current_direct().is_none()
                    && self.direct_call.local.is_none(),
                |d| {
                    d.child(
                        tool("dm-audio", IconName::Phone, "Gọi thoại").on_click(
                            cx.listener(move |s, _, w, cx| s.start_direct(id, false, w, cx)),
                        ),
                    )
                    .child(
                        tool("dm-video", IconName::Video, "Gọi video").on_click(
                            cx.listener(move |s, _, w, cx| s.start_direct(id, true, w, cx)),
                        ),
                    )
                },
            )
            .child(
                tool("dm-history", IconName::Clock, "Lịch sử cuộc gọi").on_click(cx.listener(
                    move |s, _, _, cx| {
                        s.direct_call.history = (s.direct_call.history != Some(id)).then_some(id);
                        cx.notify()
                    },
                )),
            )
    }

    pub(super) fn direct_history(&self, room: &Room, _: &mut Context<Self>) -> Option<Div> {
        if self.direct_call.history != Some(room.room_id) {
            return None;
        }
        let data = self.data.as_ref()?;
        let mut list = col()
            .gap(px(S))
            .p(px(M))
            .border_b_1()
            .border_color(rgb(LINE));
        let mut count = 0;
        for call in data
            .dm_calls
            .iter()
            .filter(|c| c.room == room.room_id && c.outcome.is_some())
        {
            let direction = if call.caller == data.profile.user_id {
                "Gọi đi"
            } else {
                "Gọi đến"
            };
            let kind = if call.video { "Video" } else { "Thoại" };
            let status = match call.outcome.as_deref() {
                Some("missed") if call.caller == data.profile.user_id => "Không trả lời".into(),
                Some("missed") => "Gọi nhỡ".into(),
                Some("declined") => "Đã từ chối".into(),
                Some("cancelled") => "Đã hủy".into(),
                _ => duration(call.seconds),
            };
            list = list.child(clipped(
                format!(
                    "{}  ·  {direction}  ·  {kind}  ·  {status}",
                    crate::clock::preview(call.started, looks())
                ),
                SMALL,
                INK,
            ));
            count += 1;
        }
        if count == 0 {
            list = list.child(clipped("Chưa có cuộc gọi", SMALL, DIM));
        }
        Some(list)
    }

    pub(super) fn direct_banner(&self, cx: &mut Context<Self>) -> Option<Div> {
        let data = self.data.as_ref()?;
        let bar = row()
            .flex_shrink_0()
            .gap(px(S))
            .px(px(L))
            .py(px(S))
            .bg(rgb(PAPER))
            .border_b_1()
            .border_color(rgb(LINE));
        if let Some((room, video)) = self.direct_call.confirm {
            return Some(
                bar.child(clipped("Rời phòng thoại để gọi riêng?", BODY, INK).flex_1())
                    .child(
                        Button::new("stay")
                            .ghost()
                            .label("Ở lại")
                            .on_click(cx.listener(|s, _, _, cx| {
                                s.direct_call.confirm = None;
                                cx.notify()
                            })),
                    )
                    .child(
                        Button::new("switch-dm")
                            .primary()
                            .label("Rời và gọi")
                            .on_click(
                                cx.listener(move |s, _, w, cx| s.start_direct(room, video, w, cx)),
                            ),
                    ),
            );
        }
        let call = self.current_direct()?;
        let room = call.room;
        let id = call.id;
        let peer = data.dm_peer(data.room(room)?)?;
        let incoming = call.caller != data.profile.user_id;
        let kind = if call.video { "video" } else { "thoại" };
        let label = if call.accepted {
            let seconds = self
                .direct_call
                .timer
                .map_or(call.seconds, |(_, _, t, n)| n + t.elapsed().as_secs());
            if self.connected() {
                format!("{} · {}", peer.full_name, duration(seconds))
            } else {
                format!("Đang kết nối với {}…", peer.full_name)
            }
        } else if incoming {
            format!("{} đang gọi {kind}", peer.full_name)
        } else {
            format!("Đang gọi {kind} cho {}…", peer.full_name)
        };
        let bar = bar
            .child(self.face(peer, MARK))
            .child(clipped(label, BODY, INK).flex_1());
        if call.accepted {
            let shown = self.place == Place::Room(room) && !self.direct_call.small;
            return Some(
                bar.child(
                    Button::new("dm-size")
                        .ghost()
                        .label(if shown {
                            "Thu nhỏ"
                        } else {
                            "Mở cuộc gọi"
                        })
                        .on_click(cx.listener(move |s, _, w, cx| {
                            s.direct_call.small = shown;
                            s.open(Place::Room(room), w, cx);
                        })),
                )
                .when(!self.connected(), |d| {
                    d.child(
                        Button::new("stop-connect")
                            .label("Gác máy")
                            .on_click(cx.listener(|s, _, w, cx| s.hang_up(w, cx))),
                    )
                }),
            );
        }
        Some(
            bar.child(
                Button::new("dm-stop")
                    .ghost()
                    .label(if incoming {
                        "Từ chối"
                    } else {
                        "Hủy gọi"
                    })
                    .on_click(cx.listener(move |s, _, w, cx| {
                        s.direct_action(
                            room,
                            if incoming { "decline" } else { "end" },
                            Some(id),
                            false,
                            w,
                            cx,
                        )
                    })),
            )
            .when(incoming, |d| {
                d.child(
                    Button::new("dm-answer")
                        .primary()
                        .label("Nghe máy")
                        .on_click(cx.listener(move |s, _, w, cx| {
                            s.direct_action(room, "accept", Some(id), false, w, cx)
                        })),
                )
                .when(call.video, |d| {
                    d.child(Button::new("dm-answer-video").label("Nhận video").on_click(
                        cx.listener(move |s, _, w, cx| {
                            s.direct_action(room, "accept", Some(id), true, w, cx)
                        }),
                    ))
                })
            }),
        )
    }
}
