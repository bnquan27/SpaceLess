use axum::http::Method;
use gpui::{Context, Div, Window, div, prelude::*, px};
use gpui_component::{
    Sizable, WindowExt,
    button::{Button, ButtonVariants},
    live_region::LiveRegion,
};
use gpui_kit_assets::IconName;
use serde_json::{Value, json};

use super::{Place, Workspace, count, parts::*, people::line};
use crate::{
    design::*,
    markup,
    model::{FriendRequest, Id, Person, Preview, Room, RoomKind, Snapshot},
    net::{self, workspace::Fault},
};

#[derive(Clone, Copy, Default, PartialEq)]
pub enum Contacts {
    #[default]
    All,
    Online,
    Requests,
    Blocked,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Decision {
    Accept,
    Decline,
    Withdraw,
}

struct Contact<'a> {
    person: &'a Person,
    room: Option<&'a Room>,
}

fn latest(preview: &Preview, me: Id) -> String {
    let mine = preview.sender_id == me;
    let text = markup::visible(&preview.content);
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let did = if preview.has_attachments {
        "gửi tệp đính kèm"
    } else if preview.is_forwarded {
        "chuyển tiếp một tin nhắn"
    } else {
        "gửi một tin nhắn"
    };
    match (mine, text.is_empty()) {
        (true, false) => format!("Bạn: {text}"),
        (false, false) => text,
        (true, true) => format!("Bạn đã {did}"),
        (false, true) => format!("Đã {did}"),
    }
}

fn invitations(received: usize, sent: usize) -> String {
    match (received, sent) {
        (received, 0) => format!("Lời mời ({received})"),
        (0, sent) => format!("Lời mời (đã gửi {sent})"),
        (received, sent) => format!("Lời mời ({received}, đã gửi {sent})"),
    }
}

fn contacts(data: &Snapshot) -> Vec<Contact<'_>> {
    let mut found: Vec<_> = data
        .dms
        .iter()
        .filter_map(|room| {
            Some(Contact {
                person: data.dm_peer(room)?,
                room: Some(room),
            })
        })
        .collect();
    for person in &data.friends {
        if data.dm_with(person.user_id).is_none() {
            found.push(Contact { person, room: None })
        }
    }
    found.sort_by_cached_key(|contact| {
        let last = contact.room.and_then(|room| room.last_message.as_ref());
        (
            std::cmp::Reverse(last.map(|last| last.time_created)),
            contact.person.full_name.to_lowercase(),
            contact.person.user_id,
        )
    });
    found
}

impl Workspace {
    pub fn direct(&self, data: &Snapshot) -> bool {
        matches!(self.place, Place::Room(id) if data.room(id).is_some_and(|room| room.kind == RoomKind::Dm))
    }

    fn refuse(&mut self, fault: Fault, w: &mut Window, cx: &mut Context<Self>) {
        self.report(&fault, cx);
        match w.has_active_dialog(cx) {
            true => self.problem = Some(fault.message),
            false => self.notice = Some(fault.message),
        }
        cx.notify()
    }

    pub fn message(&mut self, person: Id, w: &mut Window, cx: &mut Context<Self>) {
        let room = self.data.as_ref().and_then(|data| data.dm_with(person));
        if let Some(room) = room.map(|room| room.room_id) {
            w.close_dialog(cx);
            return self.open(Place::Room(room), w, cx);
        }
        if self.opening.replace(person) == Some(person) {
            return;
        }
        self.problem = None;
        let auth = self.auth.clone();
        let body = json!({ "target_user_id": person });
        let task =
            net::spawn(async move { auth.call::<Value>(Method::POST, "dms", Some(body)).await });
        cx.notify();
        cx.spawn_in(w, async move |this, cx| {
            let result = task.await.unwrap_or_else(|_| Err(Fault::network()));
            this.update_in(cx, |s, w, cx| match result {
                Ok(_) => s.refresh(move |s, w, cx| {
                    let made = s.data.as_ref().is_some_and(|d| d.dm_with(person).is_some());
                    if s.opening == Some(person) && made {
                        s.message(person, w, cx)
                    } else if s.opening == Some(person) {
                        s.opening = None
                    }
                }),
                Err(fault) => {
                    if s.opening == Some(person) {
                        s.opening = None
                    }
                    s.refresh(|_, _, _| {});
                    s.refuse(fault, w, cx)
                }
            })
            .ok();
        })
        .detach();
    }

    pub fn resolve(
        &mut self,
        request: Id,
        decision: Decision,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.resolving.contains_key(&request) {
            return;
        }
        self.resolving.insert(request, decision);
        let asked = self.data.as_ref().and_then(|data| {
            let mut requests = data.friend_requests.iter();
            requests.find(|known| known.request_id == request).cloned()
        });
        self.problem = None;
        let auth = self.auth.clone();
        let task = net::spawn(async move {
            let (method, body) = match decision {
                Decision::Accept => (Method::PATCH, Some(json!({ "decision": "ACCEPT" }))),
                Decision::Decline => (Method::PATCH, Some(json!({ "decision": "DECLINE" }))),
                Decision::Withdraw => (Method::DELETE, None),
            };
            let path = format!("friends/requests/{request}");
            auth.call::<Value>(method, &path, body).await
        });
        cx.notify();
        cx.spawn_in(w, async move |this, cx| {
            let result = task.await.unwrap_or_else(|_| Err(Fault::network()));
            this.update_in(cx, |s, w, cx| {
                let done = asked.filter(|_| result.is_ok());
                s.refresh(move |s, w, cx| {
                    s.resolving.remove(&request);
                    let Some(asked) = done.filter(|_| s.place == Place::Home) else {
                        return;
                    };
                    s.answered.push((asked, decision));
                    if !w.has_active_dialog(cx) {
                        w.focus(&s.answer_focus, cx)
                    }
                });
                if let Err(mut fault) = result {
                    if matches!(fault.status, 404 | 409) {
                        fault.message = "Lời mời này đã thay đổi hoặc không còn chờ trả lời.".into()
                    }
                    s.refuse(fault, w, cx)
                }
            })
            .ok();
        })
        .detach();
    }

    pub fn contacts_page(&self, data: &Snapshot, cx: &mut Context<Self>) -> Div {
        let people = contacts(data);
        let online = |person: &Person| data.online(person.user_id) == Some(true);
        let known = data.friends.is_empty() || !data.presence.is_empty();
        let here = people
            .iter()
            .filter(|c| !c.room.is_some_and(|r| r.is_read_only) && online(c.person))
            .count();
        let total = people.len();
        let incoming = data.askers().count();
        let requests = data.friend_requests.len() + self.answered.len();
        let blocked = data.blocks.len();
        let me = data.profile.user_id;
        let sent = data.friend_requests.iter().filter(|r| r.requester_id == me);
        let tabs = [
            (
                Contacts::All,
                "all",
                format!("Bạn bè ({})", data.friends.len()),
            ),
            (
                Contacts::Online,
                "online",
                match known {
                    true => format!("Trực tuyến ({here})"),
                    false => "Trực tuyến".into(),
                },
            ),
            (
                Contacts::Requests,
                "requests",
                invitations(incoming, sent.count()),
            ),
            (Contacts::Blocked, "blocked", format!("Đã chặn ({blocked})")),
        ]
        .into_iter()
        .filter(|(target, ..)| {
            *target != Contacts::Blocked || blocked > 0 || self.contacts == Contacts::Blocked
        })
        .map(|(target, key, label)| {
            let button = tab(key, label, self.contacts == target).on_click(cx.listener(
                move |s, _, _, cx| {
                    s.contacts = target;
                    s.answered.clear();
                    cx.notify()
                },
            ));
            match target {
                Contacts::Blocked => {
                    let held = div().id("blocked-tab").rounded(px(RADIUS)).child(button);
                    Ring(self.blocked_focus.clone(), held).into_any_element()
                }
                _ => button.into_any_element(),
            }
        })
        .collect::<Vec<_>>();
        let (past, current): (Vec<_>, Vec<_>) = people
            .into_iter()
            .filter(|contact| self.contacts == Contacts::All || online(contact.person))
            .partition(|contact| contact.room.is_some_and(|room| room.is_read_only));
        let mut list = |people: Vec<Contact>| -> Vec<_> {
            let people = people.iter();
            people
                .map(|contact| self.contact(data, contact, false, cx).into_any_element())
                .collect()
        };
        let (current, past) = (list(current), list(past));
        let empty = match self.contacts {
            Contacts::All if total == 0 && incoming == 0 => {
                Some("Chưa có bạn bè. Tìm theo tên đăng nhập để gửi lời mời kết bạn.")
            }
            Contacts::Online if !known => Some("Đang đồng bộ trạng thái trực tuyến…"),
            Contacts::Online if here == 0 => Some("Không có bạn bè nào đang trực tuyến."),
            Contacts::Requests if requests == 0 => Some("Không có lời mời kết bạn nào đang chờ."),
            Contacts::Blocked if blocked == 0 => Some("Bạn không chặn ai."),
            _ => None,
        };
        col()
            .child(
                row()
                    .gap(px(M))
                    .justify_between()
                    .child(heading("Bạn bè và tin nhắn riêng", LABEL, 2))
                    .child(
                        Button::new("find-friend")
                            .ghost()
                            .large()
                            .h(px(AIR))
                            .child(icon(IconName::UserPlus))
                            .label("Tìm bạn")
                            .tooltip("Tìm bạn theo tên đăng nhập")
                            .on_click(cx.listener(|s, _, w, cx| s.find_friend(w, cx))),
                    ),
            )
            .child(
                row()
                    .flex_wrap()
                    .gap(px(XS))
                    .ml(px(-M))
                    .py(px(S))
                    .children(tabs),
            )
            .children(empty.map(|message| text(message, LABEL, DIM).py(px(S))))
            .map(|d| match self.contacts {
                Contacts::Requests => d
                    .children(self.requests(data, true, "Đã nhận", cx))
                    .children(self.requests(data, false, "Đã gửi", cx)),
                Contacts::All => d
                    .children(self.requests(data, true, "Lời mời kết bạn", cx))
                    .children(current)
                    .when(!past.is_empty(), |d| {
                        d.child(
                            heading("Chỉ đọc, không còn là bạn bè", SMALL, 3)
                                .text_color(rgb(DIM))
                                .pt(px(L))
                                .pb(px(XS)),
                        )
                        .children(past)
                    }),
                Contacts::Online => d.children(current),
                Contacts::Blocked => d.children(self.blocked(data, cx)),
            })
    }

    fn blocked(&self, data: &Snapshot, cx: &mut Context<Self>) -> Vec<gpui::AnyElement> {
        let people = data.blocks.iter().filter_map(|id| data.person(*id));
        people
            .map(|person| {
                let (id, name) = (person.user_id, person.full_name.clone());
                let (shown, freed) = (person.clone(), person.clone());
                let entry =
                    line(("blocked", id.0), format!("Đã chặn {name}"))
                        .gap(px(S))
                        .py(px(S))
                        .child(self.who(person).on_click(
                            cx.listener(move |s, _, w, cx| s.profile(shown.clone(), w, cx)),
                        ))
                        .child(
                            Button::new(("unblock", id.0))
                                .large()
                                .h(px(AIR))
                                .label("Bỏ chặn")
                                .off(self.working)
                                .accessibility_label(format!("Bỏ chặn {name}"))
                                .on_click(cx.listener(move |s, _, w, cx| s.unblock(&freed, w, cx))),
                        );
                kept(("keep-blocked", id.0), &self.page_scroll, false, entry).into_any_element()
            })
            .collect()
    }

    pub(super) fn who(&self, person: &Person) -> Button {
        Button::new(("who", person.user_id.0))
            .ghost()
            .flex_1()
            .min_w(px(SIDE))
            .h(px(ENTRY - S))
            .px(px(S))
            .accessibility_label(format!("Hồ sơ của {}", person.full_name))
            .child(
                row()
                    .w_full()
                    .gap(px(M))
                    .child(self.face(person, MARK))
                    .child(
                        col()
                            .flex_1()
                            .min_w_0()
                            .items_start()
                            .child(clipped(person.full_name.clone(), LABEL, INK).max_w_full())
                            .when(!person.username.is_empty(), |d| {
                                d.child(
                                    clipped(format!("@{}", person.username), SMALL, DIM)
                                        .max_w_full(),
                                )
                            }),
                    ),
            )
    }

    pub fn contacts_bar(&self, data: &Snapshot, cx: &mut Context<Self>) -> Div {
        let rows: Vec<_> = contacts(data)
            .iter()
            .map(|contact| self.contact(data, contact, true, cx).into_any_element())
            .collect();
        col()
            .w(px(SIDE))
            .flex_shrink_0()
            .h_full()
            .bg(rgb(PANEL))
            .border_r_1()
            .border_color(rgb(LINE))
            .child(
                title_bar(S)
                    .child(heading("Tin nhắn riêng", TITLE, 2).flex_1().pl(px(S)))
                    .child(
                        tool("find-friend", IconName::UserPlus, "Tìm bạn")
                            .on_click(cx.listener(|s, _, w, cx| s.find_friend(w, cx))),
                    ),
            )
            .child(
                pane(
                    &self.side_scroll,
                    col()
                        .id("contacts")
                        .size_full()
                        .px(px(S))
                        .py(px(S))
                        .children(rows),
                )
                .flex_1(),
            )
    }

    fn contact(
        &self,
        data: &Snapshot,
        contact: &Contact,
        narrow: bool,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let Contact { person, room } = contact;
        let id = person.user_id;
        let last = room.and_then(|room| room.last_message.as_ref());
        let unread = room.map_or(0, |room| room.unread_count);
        let chosen = room.is_some_and(|room| self.place == Place::Room(room.room_id));
        let closed = room.is_some_and(|room| room.is_read_only);
        let state = match closed {
            true => "Chỉ đọc",
            false => presence(data, id),
        };
        let detail = match last {
            Some(last) if closed && narrow => {
                format!("Chỉ đọc · {}", latest(last, data.profile.user_id))
            }
            Some(last) => latest(last, data.profile.user_id),
            None => state.to_owned(),
        };
        let action = if closed {
            "Xem tin nhắn"
        } else {
            "Nhắn tin"
        };
        let mut tip = format!("{action} với {}", person.full_name);
        if !person.username.is_empty() {
            tip = format!("{tip} (@{})", person.username);
        }
        let mut label = tip.clone();
        if last.is_some() && !(closed && narrow) {
            label = format!("{label}, {state}");
        }
        label = format!("{label}, {detail}");
        if unread > 0 {
            label = format!("{label}, {} tin chưa đọc", count(unread))
        }
        let pending = room.and_then(|room| self.pending(room.room_id));
        if let Some(pending) = pending {
            label = format!("{label}, {}", pending.to_lowercase())
        }
        if chosen {
            label += ", đang mở"
        }
        let button = Button::new(("contact", id.0))
            .ghost()
            .flex_1()
            .min_w_0()
            .h(px(ENTRY - S))
            .px(px(S))
            .loading(self.opening == Some(id))
            .tooltip(tip)
            .accessibility_label(label)
            .child(
                row()
                    .w_full()
                    .gap(px(M))
                    .child(self.face(person, MARK).children(badge(unread).map(|badge| {
                        badge
                            .absolute()
                            .top(px(-S))
                            .right(px(-S))
                            .px(px(XS))
                            .border_1()
                            .border_color(gpui::rgb(PAPER))
                    })))
                    .child(
                        col()
                            .flex_1()
                            .min_w_0()
                            .child(
                                clipped(person.full_name.clone(), LABEL, INK)
                                    .w_full()
                                    .when(chosen || unread > 0, |name| {
                                        name.font_weight(gpui::FontWeight::SEMIBOLD)
                                    }),
                            )
                            .child(
                                row()
                                    .w_full()
                                    .gap(px(S))
                                    .child(
                                        clipped(detail, SMALL, if unread > 0 { INK } else { DIM })
                                            .flex_1(),
                                    )
                                    .children(pending.map(|label| caption(label, TIME, DIM))),
                            ),
                    )
                    .when(!narrow, |d| {
                        d.child(
                            div()
                                .id(("message", id.0))
                                .child(icon(IconName::MessageCircle))
                                .tooltip(move |w, cx| {
                                    gpui_component::tooltip::Tooltip::new(action).build(w, cx)
                                }),
                        )
                    }),
            )
            .on_click(cx.listener(move |s, _, w, cx| s.message(id, w, cx)));
        let person = Person::clone(person);
        let entry = match narrow {
            true => picked(chosen),
            false => row().gap(px(XS)),
        };
        let entry = entry.w_full().child(match narrow {
            true => button.w_full(),
            false => button,
        });
        let entry = entry.when(!narrow, |d| {
            d.child(
                tool(
                    ("who", id.0),
                    IconName::User,
                    format!("Hồ sơ của {}", person.full_name),
                )
                .on_click(cx.listener(move |s, _, w, cx| s.profile(person.clone(), w, cx))),
            )
        });
        let scroll = match narrow {
            true => &self.side_scroll,
            false => &self.page_scroll,
        };
        kept(("keep-contact", id.0), scroll, chosen, entry)
    }

    fn outcome(
        &self,
        request: &FriendRequest,
        decision: Decision,
        cx: &mut Context<Self>,
    ) -> Vec<gpui::AnyElement> {
        let person = request.user.user_id;
        let said = match decision {
            Decision::Accept => "Đã là bạn bè",
            Decision::Decline => "Đã từ chối",
            Decision::Withdraw => "Đã thu hồi",
        };
        let said = LiveRegion::new(("answered", request.request_id.0), said)
            .text_size(px(LABEL))
            .text_color(rgb(DIM))
            .pr(px(S));
        let mut shown = vec![said.into_any_element()];
        if decision == Decision::Accept {
            let button = tool(
                ("greet", person.0),
                IconName::MessageCircle,
                format!("Nhắn tin với {}", request.user.full_name),
            )
            .loading(self.opening == Some(person))
            .on_click(cx.listener(move |s, _, w, cx| s.message(person, w, cx)));
            shown.push(button.into_any_element())
        }
        shown
    }

    fn answers(
        &self,
        request: &FriendRequest,
        incoming: bool,
        cx: &mut Context<Self>,
    ) -> Vec<gpui::AnyElement> {
        let id = request.request_id;
        let name = &request.user.full_name;
        let chosen = self.resolving.get(&id).copied();
        let answer = |key: &'static str, image, label: &'static str, decision| {
            tool(
                (key, id.0),
                image,
                format!("{label} lời mời kết bạn với {name}"),
            )
            .off(chosen.is_some())
            .loading(chosen == Some(decision))
            .on_click(cx.listener(move |s, _, w, cx| s.resolve(id, decision, w, cx)))
        };
        match incoming {
            true => vec![
                answer("decline", IconName::X, "Từ chối", Decision::Decline).into_any_element(),
                answer("accept", IconName::Check, "Chấp nhận", Decision::Accept)
                    .primary()
                    .into_any_element(),
            ],
            false => vec![
                answer("withdraw", IconName::Undo2, "Thu hồi", Decision::Withdraw)
                    .into_any_element(),
            ],
        }
    }

    fn requests(
        &self,
        data: &Snapshot,
        incoming: bool,
        title: &'static str,
        cx: &mut Context<Self>,
    ) -> Option<Div> {
        let me = data.profile.user_id;
        let mut requests: Vec<_> = data
            .friend_requests
            .iter()
            .map(|request| (request, None))
            .chain(self.answered.iter().map(|(request, d)| (request, Some(*d))))
            .filter(|(request, _)| (request.requester_id != me) == incoming)
            .collect();
        requests.sort_by_key(|(request, _)| std::cmp::Reverse(request.request_id));
        let latest = self.answered.last().map(|(request, _)| request.request_id);
        let rows: Vec<_> = requests
            .into_iter()
            .map(|(request, answer)| {
                let id = request.request_id;
                let person = request.user.clone();
                let name = person.full_name.clone();
                let who = self
                    .who(&person)
                    .on_click(cx.listener(move |s, _, w, cx| s.profile(person.clone(), w, cx)));
                let answers = match answer {
                    Some(decision) => self.outcome(request, decision, cx),
                    None => self.answers(request, incoming, cx),
                };
                let entry = line(("request", id.0), format!("Lời mời kết bạn với {name}"))
                    .flex_wrap()
                    .gap(px(S))
                    .py(px(S))
                    .child(who)
                    .children(answers);
                let entry = match latest == Some(id) {
                    true => Ring(self.answer_focus.clone(), entry).into_any_element(),
                    false => entry.into_any_element(),
                };
                kept(("keep-request", id.0), &self.page_scroll, false, entry).into_any_element()
            })
            .collect();
        (!rows.is_empty()).then(|| {
            col()
                .pb(px(L))
                .child(
                    heading(title, SMALL, 3)
                        .text_color(rgb(DIM))
                        .pt(px(S))
                        .pb(px(XS)),
                )
                .children(rows)
        })
    }
}

pub fn presence(data: &Snapshot, id: Id) -> &'static str {
    match data.online(id) {
        Some(true) => "Đang trực tuyến",
        Some(false) => "Ngoại tuyến",
        None => "Chưa rõ trạng thái",
    }
}

#[test]
fn direct_message_previews_name_only_the_reader() {
    let preview = |sender, content: &str| Preview {
        message_id: Id(1),
        sender_id: Id(sender),
        time_created: chrono::Utc::now(),
        content: content.into(),
        is_forwarded: false,
        has_attachments: true,
    };
    assert_eq!(latest(&preview(1, "Mai  trả"), Id(1)), "Bạn: Mai trả");
    assert_eq!(latest(&preview(2, "Mai trả"), Id(1)), "Mai trả");
    assert_eq!(latest(&preview(2, ""), Id(1)), "Đã gửi tệp đính kèm");
    assert_eq!(invitations(0, 2), "Lời mời (đã gửi 2)");
    assert_eq!(invitations(3, 0), "Lời mời (3)");
}
