use std::{
    collections::{HashMap, HashSet},
    rc::Rc,
};

use axum::http::Method;
use chrono::{DateTime, Utc};
use gpui::{
    Context, Entity, FocusHandle, FontWeight, Global, KeyBinding, ListAlignment,
    ListSizingBehavior, ListState, Render, ScrollHandle, Window, actions, canvas, div, list,
    prelude::*, px,
};
use gpui_component::{
    Sizable, WindowExt,
    button::{Button, ButtonVariants},
    checkbox::Checkbox,
    live_region::LiveRegion,
    scroll::ScrollableElement,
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
    pub(super) jumping: bool,
    page: Option<Rc<Page>>,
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
                        s.notices.page = Some(Rc::new(page));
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
                self.notices.jumping = true;
                self.open(Place::Room(notice.room_id), w, cx);
                self.notices.jumping = false;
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
        let view = form(cx, Inbox::new);
        let stay = view.read(cx).stay.clone();
        self.dialog("Thông báo", view.into(), w, cx);
        w.focus(&stay, cx)
    }
}

struct Inbox {
    workspace: Entity<Workspace>,
    chosen: HashSet<Id>,
    invited: ScrollHandle,
    listed: ListState,
    page: Option<Rc<Page>>,
    rows: Vec<(FocusHandle, FocusHandle)>,
    drawn: Vec<usize>,
    focused_row: Option<usize>,
    bulk: FocusHandle,
    before_rows: FocusHandle,
    pending_focus: Option<(usize, bool, Option<FocusHandle>)>,
    stay: FocusHandle,
    said: Option<String>,
}

actions!(notice_inbox, [NextControl, PreviousControl]);

struct InboxKeys;

impl Global for InboxKeys {}

impl Inbox {
    fn new(workspace: Entity<Workspace>, cx: &mut Context<Self>) -> Self {
        if cx.try_global::<InboxKeys>().is_none() {
            cx.set_global(InboxKeys);
            cx.bind_keys([
                KeyBinding::new("tab", NextControl, Some("NotificationInbox")),
                KeyBinding::new("shift-tab", PreviousControl, Some("NotificationInbox")),
            ]);
        }
        Self {
            workspace,
            chosen: HashSet::new(),
            invited: ScrollHandle::new(),
            listed: ListState::new(0, ListAlignment::Top, px(ENTRY * 6.)),
            page: None,
            rows: Vec::new(),
            drawn: Vec::new(),
            focused_row: None,
            bulk: cx.focus_handle(),
            before_rows: cx.focus_handle().tab_stop(false),
            pending_focus: None,
            stay: cx.focus_handle(),
            said: None,
        }
    }

    fn sync_rows(&mut self, page: Rc<Page>, w: &Window, cx: &mut Context<Self>) {
        let focused = self
            .drawn
            .drain(..)
            .find(|&ix| self.rows[ix].0.contains_focused(w, cx));
        if self.page.as_ref().is_some_and(|old| Rc::ptr_eq(old, &page)) {
            if focused != self.focused_row {
                let top = self.listed.logical_scroll_top();
                if let Some(ix) = self.focused_row {
                    self.listed.splice(ix..ix + 1, 1);
                }
                if let Some(ix) = focused {
                    self.listed
                        .splice_focusable(ix..ix + 1, [Some(self.rows[ix].0.clone())]);
                }
                self.focused_row = focused;
                self.listed.scroll_to(top);
            }
            return;
        }
        let focused_id = focused.map(|ix| self.page.as_ref().unwrap().items[ix].id);
        let old = self.page.replace(page.clone());
        let mut rows: HashMap<_, _> = old
            .iter()
            .flat_map(|page| &page.items)
            .map(|notice| notice.id)
            .zip(self.rows.drain(..))
            .collect();
        self.rows = page
            .items
            .iter()
            .map(|notice| {
                rows.remove(&notice.id)
                    .unwrap_or_else(|| (cx.focus_handle().tab_stop(false), cx.focus_handle()))
            })
            .collect();
        self.chosen.retain(|id| !rows.contains_key(id));
        self.pending_focus = None;
        let top = self.listed.logical_scroll_top();
        self.focused_row =
            focused_id.and_then(|id| page.items.iter().position(|item| item.id == id));
        self.listed.splice_focusable(
            0..self.listed.item_count(),
            self.rows
                .iter()
                .enumerate()
                .map(|(ix, (row, _))| (Some(ix) == self.focused_row).then(|| row.clone())),
        );
        self.listed
            .clone()
            .with_uniform_item_height(px(ENTRY + S + 1.));
        self.listed.scroll_to(top);
    }

    fn tab_row(&mut self, ix: usize, back: bool, w: &mut Window, cx: &mut Context<Self>) {
        if back == self.rows[ix].1.is_focused(w) {
            cx.propagate();
            return;
        }
        let next = if back {
            ix.checked_sub(1)
        } else {
            Some(ix + 1)
        };
        if let Some(next) = next.filter(|next| *next < self.rows.len()) {
            self.focus_row(next, back, w, cx);
        } else if back {
            w.focus(&self.before_rows, cx);
            w.focus_prev(cx);
        } else {
            cx.propagate();
        }
    }

    fn focus_row(&mut self, ix: usize, open: bool, w: &mut Window, cx: &mut Context<Self>) {
        self.listed.scroll_to_reveal_item(ix);
        self.pending_focus = Some((ix, open, w.focused(cx)));
        w.prevent_default();
        cx.stop_propagation();
        cx.notify();
    }

    fn bar(&self, page: Rc<Page>, busy: bool, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let count = self.chosen.len();
        let all = count == page.items.len();
        let through = page.through.clone().filter(|_| page.unread_count > 0);
        let disabled = busy || (count == 0 && through.is_none());
        row()
            .on_action(cx.listener(move |s, _: &NextControl, w, cx| {
                if disabled || s.bulk.is_focused(w) {
                    s.focus_row(0, false, w, cx);
                } else {
                    cx.propagate();
                }
            }))
            .justify_between()
            .gap(px(S))
            .child(
                tick("all", "Chọn tất cả")
                    .checked(all)
                    .indeterminate(count > 0 && !all)
                    .on_click(cx.listener(move |s, on: &bool, _, cx| {
                        s.chosen = match on {
                            true => page.items.iter().map(|notice| notice.id).collect(),
                            false => HashSet::new(),
                        };
                        cx.notify()
                    })),
            )
            .child(match count {
                0 => Button::new("read-all")
                    .track_focus(&self.bulk)
                    .large()
                    .h(px(AIR))
                    .label("Đánh dấu tất cả đã đọc")
                    .off(disabled)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        let body = json!({ "action": "read_all", "through": through });
                        s.workspace.update(cx, |s, cx| s.change_notices(body, cx))
                    })),
                count => Button::new("dismiss")
                    .track_focus(&self.bulk)
                    .large()
                    .h(px(AIR))
                    .label(format!("Ẩn {count} thông báo"))
                    .off(busy)
                    .on_click(cx.listener(move |s, _, _, cx| {
                        let chosen = std::mem::take(&mut s.chosen);
                        let body = json!({ "action": "dismiss", "ids": chosen });
                        s.workspace.update(cx, |s, cx| s.change_notices(body, cx))
                    })),
            })
            .child(div().absolute().track_focus(&self.before_rows))
    }

    fn item(&self, ix: usize, notice: &Notice, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        #[cfg(all(test, feature = "qa"))]
        super::ROWS_DRAWN.with_borrow_mut(|rows| rows.push(ix));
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
        let (focus, open) = &self.rows[ix];
        let row = row()
            .id(("keep", id.0))
            .w_full()
            .gap(px(S))
            .border_b_1()
            .border_color(rgb(LINE))
            .track_focus(focus)
            .on_action(cx.listener(move |s, _: &NextControl, w, cx| s.tab_row(ix, false, w, cx)))
            .on_action(cx.listener(move |s, _: &PreviousControl, w, cx| s.tab_row(ix, true, w, cx)))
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
                    .track_focus(open)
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
        row.when_some(
            self.pending_focus
                .clone()
                .filter(|(target, _, _)| *target == ix),
            |row, (_, open, previous)| {
                row.child(
                    canvas(
                        cx.processor(move |s, _, w, _| {
                            if s.pending_focus.take().is_none() {
                                return;
                            }
                            let target = s.rows[ix].1.clone();
                            let previous = previous.clone();
                            w.on_next_frame(move |w, cx| {
                                if w.focused(cx) == previous {
                                    w.focus(&target, cx);
                                    if !open {
                                        w.focus_prev(cx);
                                    }
                                }
                            });
                        }),
                        |_, _, _, _| {},
                    )
                    .absolute(),
                )
            },
        )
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
    fn render(&mut self, w: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let invitations = self.invitations(cx);
        let workspace = self.workspace.clone();
        let workspace = workspace.read(cx);
        let trouble = workspace.notices.problem;
        let busy = workspace.notices.busy;
        let problem = workspace.problem.clone();
        let loading = workspace.notices.page.is_none() && trouble.is_none();
        let page = workspace.notices.page.clone();
        let items = page.as_ref().map_or(0, |page| page.items.len());
        if let Some(page) = &page {
            self.sync_rows(page.clone(), w, cx);
        }
        col()
            .key_context("NotificationInbox")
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
                let bar = self.bar(page.clone(), busy, cx);
                let draw = cx.processor(move |s, ix, _, cx| {
                    s.drawn.push(ix);
                    s.item(ix, &page.items[ix], cx).into_any_element()
                });
                let state = self.listed.clone();
                let width = state.viewport_bounds().size.width;
                col().gap(px(S)).child(bar).child(
                    div()
                        .id("notices")
                        .relative()
                        .min_h_0()
                        .role(gpui::Role::List)
                        .aria_label("Tin nhắn mới")
                        .child(
                            list(self.listed.clone(), draw)
                                .with_sizing_behavior(ListSizingBehavior::Infer)
                                .w_full()
                                .pr(px(L))
                                .max_h(px(ENTRY * 6.)),
                        )
                        .child(
                            canvas(
                                move |_, w, _| {
                                    if state.viewport_bounds().size.width != width {
                                        state.clone().with_uniform_item_height(px(ENTRY + S + 1.));
                                        w.on_next_frame(|w, _| w.refresh());
                                    }
                                },
                                |_, _, _, _| {},
                            )
                            .absolute(),
                        )
                        .vertical_scrollbar(&self.listed),
                )
            }))
            .children(
                self.said
                    .clone()
                    .map(|said| LiveRegion::new("said", said).text_size(px(LABEL))),
            )
            .children(problem.map(alert))
            .child(
                row()
                    .justify_end()
                    .on_action(cx.listener(move |s, _: &PreviousControl, w, cx| {
                        if items > 0 {
                            s.focus_row(items - 1, true, w, cx);
                        } else {
                            cx.propagate();
                        }
                    }))
                    .child(close().track_focus(&self.stay)),
            )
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

#[cfg(all(test, feature = "qa"))]
mod perf;
