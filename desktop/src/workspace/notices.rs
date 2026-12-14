use std::collections::HashSet;

use axum::http::Method;
use chrono::{DateTime, Utc};
use gpui::{
    Context, Entity, FocusHandle, FontWeight, Render, ScrollHandle, Window, div, prelude::*, px,
};
use gpui_component::{
    Sizable, WindowExt,
    button::{Button, ButtonVariants},
    checkbox::Checkbox,
    live_region::LiveRegion,
};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{Goal, Place, Workspace, act::form, find::close, parts::*, people::line};
use crate::{
    clock,
    design::*,
    markup,
    model::{Event, Id, RoomKind},
    net::{self, workspace::Fault},
    password_form::alert,
};

#[derive(Clone, Deserialize)]
struct Notice {
    id: Id,
    room_id: Id,
    #[serde(rename = "type")]
    kind: RoomKind,
    sender: String,
    target: Option<String>,
    text: String,
    time: DateTime<Utc>,
    unread: bool,
}

#[derive(Clone, Default, Deserialize)]
struct Page {
    items: Vec<Notice>,
    unread_count: u32,
    through: Option<String>,
}

#[derive(Default)]
pub struct Notices {
    page: Option<Page>,
    asked: u64,
    busy: bool,
    problem: Option<&'static str>,
}

impl Notices {
    pub fn unread(&self) -> u32 {
        self.page.as_ref().map_or(0, |page| page.unread_count)
    }
}

fn moment(time: DateTime<Utc>) -> String {
    let (day, hour) = (clock::day(time), clock::hour(time));
    match day == clock::today() {
        true => hour,
        false => format!("{hour}, {}", clock::short(day)),
    }
}

impl Workspace {
    pub fn noticed(&mut self, event: &Event, cx: &mut Context<Self>) {
        if matches!(
            event.kind.as_str(),
            "NOTIFICATIONS_CHANGED"
                | "MESSAGE_UPDATE"
                | "MESSAGE_DELETE"
                | "ROOM_UPDATE"
                | "ROOM_DELETE"
                | "MEMBER_REMOVE"
        ) {
            self.load_notices(cx)
        }
    }

    pub fn load_notices(&mut self, cx: &mut Context<Self>) {
        self.notices.asked += 1;
        let asked = self.notices.asked;
        let auth = self.auth.clone();
        let task =
            net::spawn(async move { auth.call::<Page>(Method::GET, "notifications", None).await });
        cx.spawn(async move |this, cx| {
            let result = task.await.unwrap_or_else(|_| Err(Fault::network()));
            this.update(cx, |s, cx| {
                if s.notices.asked != asked {
                    return;
                }
                match result {
                    Ok(page) => {
                        s.notices.page = Some(page);
                        s.notices.problem = None
                    }
                    Err(fault) => {
                        s.report(&fault, cx);
                        s.notices.problem = Some("Chưa tải được thông báo.")
                    }
                }
                cx.notify()
            })
            .ok();
        })
        .detach();
    }

    fn change_notices(&mut self, body: Value, cx: &mut Context<Self>) {
        if self.notices.busy {
            return;
        }
        self.notices.busy = true;
        let auth = self.auth.clone();
        let task = net::spawn(async move {
            auth.call::<Value>(Method::PATCH, "notifications", Some(body))
                .await
        });
        cx.notify();
        cx.spawn(async move |this, cx| {
            let result = task.await.unwrap_or_else(|_| Err(Fault::network()));
            this.update(cx, |s, cx| {
                s.notices.busy = false;
                match result {
                    Ok(_) => s.load_notices(cx),
                    Err(fault) => {
                        s.report(&fault, cx);
                        s.notices.problem = Some("Chưa cập nhật được thông báo.")
                    }
                }
                cx.notify()
            })
            .ok();
        })
        .detach();
    }

    fn follow(&mut self, notice: &Notice, w: &mut Window, cx: &mut Context<Self>) {
        if notice.unread {
            self.change_notices(json!({ "action": "read", "ids": [notice.id] }), cx)
        }
        w.close_dialog(cx);
        let known = |data: &crate::model::Snapshot| data.room(notice.room_id).is_some();
        match self.data.as_deref().is_some_and(known) {
            true => {
                self.open(Place::Room(notice.room_id), w, cx);
                let goal = Goal::Message(notice.id);
                if let Some(chat) = self.chats.get(&notice.room_id).cloned() {
                    w.defer(cx, move |w, cx| {
                        chat.update(cx, |chat, cx| chat.seek(goal, w, cx))
                    })
                }
            }
            false => self.notice = Some("Bạn không còn truy cập được phòng này.".into()),
        }
        cx.notify()
    }

    pub fn inbox(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.load_notices(cx);
        let view = form(cx, |workspace, cx| Inbox {
            workspace,
            chosen: HashSet::new(),
            invited: ScrollHandle::new(),
            listed: ScrollHandle::new(),
            stay: cx.focus_handle(),
            said: None,
        });
        let stay = view.read(cx).stay.clone();
        self.dialog("Thông báo", view.into(), w, cx);
        w.focus(&stay, cx)
    }
}

struct Inbox {
    workspace: Entity<Workspace>,
    chosen: HashSet<Id>,
    invited: ScrollHandle,
    listed: ScrollHandle,
    stay: FocusHandle,
    said: Option<String>,
}

impl Inbox {
    fn bar(&self, page: &Page, busy: bool, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let ids: Vec<Id> = page.items.iter().map(|item| item.id).collect();
        let chosen: Vec<Id> = ids
            .iter()
            .filter(|id| self.chosen.contains(id))
            .copied()
            .collect();
        let all = chosen.len() == ids.len();
        let count = chosen.len();
        let through = page.through.clone().filter(|_| page.unread_count > 0);
        row()
            .justify_between()
            .gap(px(S))
            .child(
                tick("all", "Chọn tất cả")
                    .checked(all)
                    .indeterminate(count > 0 && !all)
                    .on_click(cx.listener(move |s, on: &bool, _, cx| {
                        s.chosen = match on {
                            true => ids.iter().copied().collect(),
                            false => HashSet::new(),
                        };
                        cx.notify()
                    })),
            )
            .child(match count {
                0 => Button::new("read-all")
                    .large()
                    .h(px(AIR))
                    .label("Đánh dấu tất cả đã đọc")
                    .off(busy || through.is_none())
                    .on_click(cx.listener(move |s, _, _, cx| {
                        let body = json!({ "action": "read_all", "through": through });
                        s.workspace.update(cx, |s, cx| s.change_notices(body, cx))
                    })),
                count => Button::new("dismiss")
                    .large()
                    .h(px(AIR))
                    .label(format!("Ẩn {count} thông báo"))
                    .off(busy)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        let body = json!({ "action": "dismiss", "ids": chosen });
                        s.chosen.clear();
                        s.workspace.update(cx, |s, cx| s.change_notices(body, cx))
                    })),
            })
    }

    fn item(&self, notice: &Notice, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let id = notice.id;
        let place = match notice.kind {
            RoomKind::Dm => "Tin nhắn riêng".to_owned(),
            _ => format!("# {}", notice.target.as_deref().unwrap_or_default()),
        };
        let text = match markup::visible(&notice.text) {
            text if text.trim().is_empty() => "Tin chuyển tiếp hoặc tệp đính kèm".to_owned(),
            text => text.split_whitespace().collect::<Vec<_>>().join(" "),
        };
        let time = moment(notice.time);
        let weight = match notice.unread {
            true => FontWeight::SEMIBOLD,
            false => FontWeight::NORMAL,
        };
        let state = if notice.unread { "Chưa đọc. " } else { "" };
        let label = format!("{state}{}, {place}, {time}. {text}", notice.sender);
        let opened = notice.clone();
        let row = row()
            .w_full()
            .gap(px(S))
            .border_b_1()
            .border_color(rgb(LINE))
            .child(
                Checkbox::new(("choose", id.0))
                    .large()
                    .accessibility_label(format!("Chọn thông báo của {}: {text}", notice.sender))
                    .checked(self.chosen.contains(&id))
                    .on_click(cx.listener(move |s, on: &bool, _, cx| {
                        match on {
                            true => s.chosen.insert(id),
                            false => s.chosen.remove(&id),
                        };
                        cx.notify()
                    })),
            )
            .child(
                Button::new(("notice", id.0))
                    .ghost()
                    .flex_1()
                    .min_w_0()
                    .h(px(ENTRY + S))
                    .px(px(S))
                    .accessibility_label(label)
                    .child(
                        row()
                            .w_full()
                            .gap(px(M))
                            .child(
                                col()
                                    .flex_1()
                                    .min_w_0()
                                    .items_start()
                                    .child(
                                        row()
                                            .w_full()
                                            .gap(px(S))
                                            .child(
                                                clipped(notice.sender.clone(), LABEL, INK)
                                                    .font_weight(weight),
                                            )
                                            .child(
                                                caption(format!("{place} · {time}"), TIME, DIM)
                                                    .flex_shrink_0(),
                                            ),
                                    )
                                    .child(
                                        clipped(text, LABEL, INK)
                                            .w_full()
                                            .text_left()
                                            .font_weight(weight),
                                    ),
                            )
                            .child(
                                div()
                                    .size(px(S))
                                    .flex_shrink_0()
                                    .rounded_full()
                                    .when(notice.unread, |d| d.bg(rgb(INK))),
                            ),
                    )
                    .on_click(cx.listener(move |s, _, w, cx| {
                        s.workspace.update(cx, |s, cx| s.follow(&opened, w, cx))
                    })),
            );
        kept(("keep", id.0), &self.listed, false, row)
    }

    fn invitations(&self, cx: &mut Context<Self>) -> Vec<impl IntoElement + use<>> {
        let workspace = self.workspace.read(cx);
        let data = workspace.data.clone();
        let working = workspace.working;
        data.iter()
            .flat_map(|data| {
                let me = data.profile.user_id;
                data.invitations
                    .iter()
                    .filter(move |invitation| {
                        invitation.invitee_id == me && data.channel(invitation.channel_id).is_none()
                    })
                    .map(|invitation| (invitation, data.person(invitation.inviter_id)))
            })
            .map(|(invitation, inviter)| {
                let (id, channel) = (invitation.invitation_id, invitation.channel_id);
                let name = invitation.channel_name.clone();
                let answer = |accept: bool, label: &'static str| {
                    let shown = name.clone();
                    Button::new((if accept { "accept" } else { "decline" }, id.0))
                        .large()
                        .h(px(AIR))
                        .off(working)
                        .label(label)
                        .accessibility_label(format!("{label} lời mời vào {name}"))
                        .on_click(cx.listener(move |s, _, w, cx| {
                            let name = shown.clone();
                            let decision = if accept { "ACCEPT" } else { "DECLINE" };
                            let this = cx.entity();
                            s.workspace.update(cx, |s, cx| {
                                s.call(
                                    Method::PATCH,
                                    format!("invitations/{id}"),
                                    Some(json!({ "decision": decision })),
                                    w,
                                    cx,
                                    move |s, _, w, cx| {
                                        if accept {
                                            let notice = format!("Đã tham gia kênh {name}.");
                                            s.finish(notice, w, cx);
                                            s.go(Place::Channel(channel), w, cx)
                                        } else {
                                            this.update(cx, |s, cx| {
                                                s.said =
                                                    Some(format!("Đã từ chối lời mời vào {name}."));
                                                cx.notify()
                                            })
                                        }
                                    },
                                )
                            })
                        }))
                };
                let from = inviter.map(|person| format!("{} mời bạn", person.full_name));
                let row = line(
                    ("invitation", id.0),
                    format!(
                        "Lời mời vào {name}. {}",
                        from.as_deref().unwrap_or_default()
                    ),
                )
                .child(
                    col()
                        .flex_1()
                        .min_w_0()
                        .child(clipped(name.clone(), LABEL, INK))
                        .children(from.map(|from| clipped(from, SMALL, DIM))),
                )
                .child(answer(false, "Từ chối"))
                .child(answer(true, "Tham gia").primary());
                kept(("keep", id.0), &self.invited, false, row)
            })
            .collect()
    }
}

impl Render for Inbox {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let invitations = self.invitations(cx);
        let workspace = self.workspace.clone();
        let workspace = workspace.read(cx);
        let trouble = workspace.notices.problem;
        let busy = workspace.notices.busy;
        let problem = workspace.problem.clone();
        let loading = workspace.notices.page.is_none() && trouble.is_none();
        let page = workspace.notices.page.clone();
        let items = page.as_ref().map_or(0, |page| page.items.len());
        col()
            .font_family(FONT)
            .gap(px(M))
            .when(loading, |d| {
                d.child(LiveRegion::new("loading", "Đang tải thông báo…").text_size(px(LABEL)))
            })
            .children(trouble.map(|message| {
                row()
                    .gap(px(M))
                    .child(div().flex_1().min_w_0().child(alert(message.into())))
                    .child(
                        Button::new("again")
                            .large()
                            .h(px(AIR))
                            .label("Thử lại")
                            .on_click(cx.listener(|s, _, _, cx| {
                                s.workspace.update(cx, |s, cx| s.load_notices(cx))
                            })),
                    )
            }))
            .when(!invitations.is_empty(), |d| {
                d.child(
                    col()
                        .child(heading("Lời mời vào kênh", LABEL, 2))
                        .child(pane(
                            &self.invited,
                            col()
                                .id("invitations")
                                .pr(px(L))
                                .max_h(px(ENTRY * 3.))
                                .children(invitations),
                        )),
                )
            })
            .when(!loading && trouble.is_none() && items == 0, |d| {
                d.child(text("Chưa có thông báo tin nhắn nào.", BODY, DIM))
            })
            .children(page.filter(|page| !page.items.is_empty()).map(|page| {
                col()
                    .gap(px(S))
                    .child(self.bar(&page, busy, cx))
                    .child(pane(
                        &self.listed,
                        col()
                            .id("notices")
                            .pr(px(L))
                            .role(gpui::Role::List)
                            .aria_label("Tin nhắn mới")
                            .max_h(px(ENTRY * 6.))
                            .children(page.items.iter().map(|notice| self.item(notice, cx))),
                    ))
            }))
            .children(
                self.said
                    .clone()
                    .map(|said| LiveRegion::new("said", said).text_size(px(LABEL))),
            )
            .children(problem.map(alert))
            .child(row().justify_end().child(close().track_focus(&self.stay)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_direct_message_notice_has_no_room_name() {
        let page = r#"{"items":[{"id":"1","room_id":"2","type":"DM","sender":"An","target":null,
            "text":"chào","time":"2026-12-13T15:00:00+07:00","unread":true}],
            "unread_count":1,"through":null}"#;
        let page: Page = serde_json::from_str(page).unwrap();
        assert_eq!(page.items[0].target, None);
    }
}
