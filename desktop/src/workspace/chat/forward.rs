use std::collections::{HashMap, HashSet};

use axum::http::Method;
use gpui::{Context, Entity, Render, ScrollHandle, Window, prelude::*, px};
use gpui_component::{
    Disableable,
    input::{Input, InputEvent, InputState, Textarea, TextareaState},
    live_region::LiveRegion,
};
use gpui_kit_assets::IconName;
use serde_json::{Value, json};

use super::{Chat, Workspace, outbox::client_id, row::quote};
use crate::{
    design::*,
    edit, markup,
    model::{Id, RoomKind, matches},
    net::{self, auth::Auth, workspace::Fault},
    password_form::limited,
    thread::Quote,
    workspace::{
        act::{confirm, footer, form},
        parts::*,
        people::line,
    },
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(in crate::workspace) enum Target {
    Room(Id),
    Friend(Id),
}

fn pending<'a>(
    chosen: &'a [(Target, String)],
    sent: &'a HashSet<Target>,
) -> impl Iterator<Item = &'a (Target, String)> {
    chosen.iter().filter(|(target, _)| !sent.contains(target))
}

struct Forward {
    workspace: Entity<Workspace>,
    from: Id,
    message: Quote,
    search: Entity<InputState>,
    note: Entity<TextareaState>,
    chosen: Vec<(Target, String)>,
    receipts: HashMap<Target, String>,
    sent: HashSet<Target>,
    scroll: ScrollHandle,
}

impl Chat {
    pub fn forward(&mut self, id: Id, w: &mut Window, cx: &mut Context<Self>) {
        let Some(item) = self.thread.find(id) else {
            return;
        };
        let text = [
            item.forward_context.as_ref().map(|from| from.text.as_str()),
            Some(item.content.as_str()),
        ];
        let message = Quote {
            message_id: id,
            sender_name: self.person(item.sender_id).full_name,
            text: text
                .into_iter()
                .flatten()
                .filter(|text| !text.is_empty())
                .collect::<Vec<_>>()
                .join("\n"),
            has_attachments: false,
        };
        let from = self.room;
        self.workspace
            .update(cx, |s, cx| {
                let view = form(cx, |workspace, cx| {
                    let search = cx
                        .new(|cx| limited(100, false, w, cx).placeholder("Tìm phòng hoặc bạn bè"));
                    let note = cx.new(|cx| {
                        TextareaState::new(w, cx)
                            .auto_grow(1, 3)
                            .placeholder("Thêm lời nhắn (tùy chọn)")
                    });
                    cx.subscribe(&search, |_, _, _: &InputEvent, cx| cx.notify())
                        .detach();
                    cx.subscribe(&note, |_, _, _: &InputEvent, cx| cx.notify())
                        .detach();
                    Forward {
                        workspace,
                        from,
                        message,
                        search,
                        note,
                        chosen: Vec::new(),
                        receipts: HashMap::new(),
                        sent: HashSet::new(),
                        scroll: ScrollHandle::new(),
                    }
                });
                let search = view.read(cx).search.clone();
                s.dialog("Chuyển tiếp tin nhắn", view.into(), w, cx);
                search.update(cx, |search, cx| search.focus(w, cx))
            })
            .ok();
    }
}

pub(in crate::workspace) async fn send(auth: Auth, target: Target, mut body: Value, client: String) -> Result<(), Fault> {
    let room = destination(&auth, target).await?;
    body["client_id"] = json!(client);
    let path = format!("rooms/{room}/messages");
    auth.call::<Value>(Method::POST, &path, Some(body)).await?;
    Ok(())
}

pub(in crate::workspace) async fn destination(auth: &Auth, target: Target) -> Result<Id, Fault> {
    match target {
        Target::Room(room) => Ok(room),
        Target::Friend(person) => {
            let peer = json!({ "target_user_id": person });
            let dm: Value = auth.call(Method::POST, "dms", Some(peer)).await?;
            serde_json::from_value(dm["room_id"].clone())
                .map_err(|_| Fault::new(502, net::INVALID_RESPONSE))
        }
    }
}

impl Forward {
    fn submit(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let note = self.note.read(cx).value().trim().to_owned();
        let waiting: Vec<_> = pending(&self.chosen, &self.sent).cloned().collect();
        if waiting.is_empty() || note.chars().count() > markup::LIMIT {
            return;
        }
        let jobs: Vec<_> = waiting
            .into_iter()
            .map(|(target, name)| {
                let client = self.receipts.entry(target).or_insert_with(client_id);
                (target, name, client.clone())
            })
            .collect();
        let body = json!({
            "content": note,
            "forward_from": { "room_id": self.from, "message_id": self.message.message_id },
        });
        let this = cx.entity();
        self.workspace.update(cx, |s, cx| {
            let auth = s.auth.clone();
            let total = self.chosen.len();
            let work = async move {
                let mut done = Vec::new();
                for (target, name, client) in jobs {
                    let result = send(auth.clone(), target, body.clone(), client).await;
                    done.push((target, name, result));
                }
                Ok(done)
            };
            s.act(true, work, w, cx, move |s, done, w, cx| {
                let fault = this.update(cx, |view, cx| {
                    let mut fault = None;
                    let mut missed = Vec::new();
                    for (target, name, result) in done {
                        match result {
                            Ok(()) => {
                                view.sent.insert(target);
                            }
                            Err(error) => {
                                missed.push(name);
                                fault = Some(error)
                            }
                        }
                    }
                    cx.notify();
                    fault.map(|fault| (fault, missed.join(", ")))
                });
                match fault {
                    None => s.finish(format!("Đã chuyển tiếp tới {total} nơi."), w, cx),
                    Some((fault, missed)) => {
                        s.report(&fault, cx);
                        s.problem = Some(format!(
                            "Chưa gửi được tới {}. {} Bấm gửi lại để thử tiếp.",
                            missed,
                            super::outbox::reason(fault)
                        ))
                    }
                }
            })
        })
    }

    fn targets(&self, cx: &gpui::App) -> Vec<(Target, String, String)> {
        let Some(data) = self.workspace.read(cx).data.clone() else {
            return Vec::new();
        };
        let query = self.search.read(cx).value();
        let rooms = data
            .rooms
            .iter()
            .filter(|room| room.kind == RoomKind::Text && !room.is_read_only)
            .map(|room| {
                let channel = room.channel_id.and_then(|id| data.channel(id));
                let channel = channel.map(|channel| channel.channel_name.clone());
                (
                    Target::Room(room.room_id),
                    room.room_name.clone(),
                    channel.unwrap_or_default(),
                )
            });
        let friends = data.friends.iter().map(|friend| {
            (
                Target::Friend(friend.user_id),
                friend.full_name.clone(),
                format!("@{}", friend.username),
            )
        });
        rooms
            .chain(friends)
            .filter(|(_, name, detail)| matches(&query, &format!("{name} {detail}")))
            .collect()
    }
}

impl Render for Forward {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let targets = self.targets(cx);
        let workspace = self.workspace.read(cx);
        let data = workspace.data.clone();
        let working = workspace.working;
        let again = !self.sent.is_empty() || workspace.problem.is_some();
        let too_long = self.note.read(cx).value().chars().count() > markup::LIMIT;
        let rows: Vec<_> = targets
            .iter()
            .map(|(target, name, detail)| {
                let target = *target;
                let shown = if detail.is_empty() {
                    name.clone()
                } else {
                    format!("{name} ({detail})")
                };
                let sent = self.sent.contains(&target);
                let (key, keep) = match target {
                    Target::Room(id) => (("room", id.0), "keep-room"),
                    Target::Friend(id) => (("friend", id.0), "keep-friend"),
                };
                let face = match target {
                    Target::Friend(id) => data
                        .as_ref()
                        .and_then(|data| data.person(id))
                        .map(|person| workspace.face(person, MARK).into_any_element()),
                    Target::Room(_) => Some(
                        row()
                            .size(px(MARK))
                            .justify_center()
                            .flex_shrink_0()
                            .child(icon(IconName::Hash))
                            .into_any_element(),
                    ),
                };
                let row = line(key, name.clone())
                    .children(face)
                    .child(
                        col()
                            .flex_1()
                            .min_w_0()
                            .child(clipped(name.clone(), LABEL, INK))
                            .child(clipped(
                                match sent {
                                    true => format!("{detail} · Đã gửi"),
                                    false => detail.clone(),
                                },
                                TIME,
                                DIM,
                            )),
                    )
                    .child(
                        tick((key.0, key.1 ^ 1), "Chọn")
                            .accessibility_label(format!("Chọn {name}, {detail}"))
                            .checked(self.chosen.iter().any(|(known, _)| *known == target))
                            .disabled(sent || working)
                            .on_click(cx.listener(move |s, on: &bool, _, cx| {
                                s.chosen.retain(|(known, _)| *known != target);
                                if *on {
                                    s.chosen.push((target, shown.clone()))
                                }
                                cx.notify()
                            })),
                    );
                kept((keep, key.1), &self.scroll, false, row)
            })
            .collect();
        let places: Vec<_> = pending(&self.chosen, &self.sent)
            .map(|(_, name)| name.as_str())
            .collect();
        let left = places.len();
        let places = format!("Gửi tới {left} nơi: {}", places.join(", "));
        let label = if again {
            "Gửi lại"
        } else {
            "Chuyển tiếp"
        };
        col()
            .font_family(FONT)
            .gap(px(M))
            .child(quote(
                format!("Tin của {}", self.message.sender_name),
                &self.message,
            ))
            .child(edit::field(
                &self.search,
                Input::new(&self.search)
                    .prefix(icon(IconName::Search))
                    .aria_label("Tìm phòng hoặc bạn bè"),
            ))
            .child(pane(
                &self.scroll,
                col()
                    .id("targets")
                    .role(gpui::Role::List)
                    .aria_label("Nơi nhận")
                    .h(px(ENTRY * 3.5))
                    .pr(px(L))
                    .when(rows.is_empty(), |d| {
                        d.child(text("Không có nơi nhận phù hợp.", LABEL, DIM).py(px(M)))
                    })
                    .children(rows),
            ))
            .when(left > 0, |d| {
                d.child(LiveRegion::new("places", places).text_size(px(SMALL)))
            })
            .child(
                Textarea::new(&self.note)
                    .readonly(working || !self.receipts.is_empty())
                    .text_size(px(LABEL))
                    .aria_label("Lời nhắn kèm theo, tùy chọn"),
            )
            .when(too_long, |d| {
                d.child(text("Lời nhắn dài quá 4000 ký tự.", SMALL, INK))
            })
            .child(footer(
                workspace,
                if self.sent.is_empty() {
                    "Hủy"
                } else {
                    "Đóng"
                },
                confirm(label, working)
                    .disabled(left == 0 || too_long)
                    .when(left == 0 || too_long, |b| b.text_color(rgb(DIM)))
                    .on_click(cx.listener(|s, _, w, cx| s.submit(w, cx))),
            ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retry_only_lists_unsent_destinations_even_with_matching_names_or_ids() {
        let chosen = [
            (Target::Room(Id(1)), "An (Kênh A)".into()),
            (Target::Room(Id(2)), "An (Kênh B)".into()),
            (Target::Friend(Id(1)), "An (@an)".into()),
        ];
        let mut sent = HashSet::from([Target::Room(Id(1))]);
        assert!(pending(&chosen, &sent).eq(chosen[1..].iter()));
        sent.extend([Target::Room(Id(2)), Target::Friend(Id(1))]);
        assert_eq!(pending(&chosen, &sent).count(), 0);
    }
}
