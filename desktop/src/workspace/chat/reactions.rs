use axum::http::Method;
use gpui::{Context, Entity, Render, ScrollHandle, Window, prelude::*, px};
use gpui_component::{Sizable, button::Button, live_region::LiveRegion, spinner::Spinner};
use serde::Deserialize;

use super::{Chat, Workspace};
use crate::{
    design::*,
    model::{Id, Person},
    net::{self, auth::Auth, workspace::Fault},
    password_form::alert,
    workspace::{act::form, find::close, parts::*, people::line},
};

#[derive(Clone, Deserialize)]
struct Reaction {
    #[serde(flatten)]
    person: Person,
    reaction_type: String,
}

#[derive(Deserialize)]
struct Page {
    items: Vec<Reaction>,
    next_cursor: Option<Id>,
}

#[test]
fn reaction_preview_filters_by_the_exact_emoji_and_limits_names() {
    let path = preview_path(Id(5), Id(7), "❤️&+");
    let url = url::Url::parse(&format!("https://example.test/{path}")).unwrap();
    assert_eq!(url.path(), "/rooms/5/messages/7/reactions");
    let params = url
        .query_pairs()
        .collect::<std::collections::HashMap<_, _>>();
    assert_eq!(params["reaction_type"], "❤️&+");
    assert_eq!(params["limit"], "3");
    assert_eq!(
        preview_text(&["An", "Bình", "Chi"], 5),
        "An, Bình, Chi và 2 người khác"
    );
    assert_eq!(preview_text(&["An"], 1), "An");
    assert_eq!(preview_text(&[], 1), "Không còn biểu cảm này.");
}

fn preview_path(room: Id, message: Id, emoji: &str) -> String {
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("limit", "3")
        .append_pair("reaction_type", emoji)
        .finish();
    format!("rooms/{room}/messages/{message}/reactions?{query}")
}

fn preview_text(names: &[&str], count: u32) -> String {
    if names.is_empty() {
        return "Không còn biểu cảm này.".into();
    }
    let mut label = names.join(", ");
    if let Some(more) = count.checked_sub(names.len() as u32).filter(|n| *n > 0) {
        label.push_str(&format!(" và {more} người khác"));
    }
    label
}

struct Preview(String);

impl Render for Preview {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        text(self.0.clone(), LABEL, PAPER)
            .font_family(FONT)
            .max_w(px(280.))
            .ml(px(AIR + L))
            .bg(gpui::rgb(INK))
            .rounded_md()
            .px(px(M))
            .py(px(S))
    }
}

impl Chat {
    pub(super) fn reaction_preview(
        &self,
        id: Id,
        emoji: String,
        count: u32,
    ) -> impl Fn(&mut Window, &mut gpui::App) -> gpui::AnyView + use<> {
        let auth = self.auth.clone();
        let room = self.room;
        move |_, cx| {
            let auth = auth.clone();
            let path = preview_path(room, id, &emoji);
            cx.new(|cx| {
                let task =
                    net::spawn(async move { auth.call::<Page>(Method::GET, &path, None).await });
                cx.spawn(async move |this: gpui::WeakEntity<Preview>, cx| {
                    let result = task.await;
                    this.update(cx, |s, cx| {
                        s.0 = match result {
                            Ok(Ok(page)) => {
                                let names: Vec<_> = page
                                    .items
                                    .iter()
                                    .map(|i| i.person.full_name.as_str())
                                    .collect();
                                preview_text(&names, count)
                            }
                            _ => "Không tải được danh sách biểu cảm.".into(),
                        };
                        cx.notify()
                    })
                    .ok();
                })
                .detach();
                Preview("Đang tải…".into())
            })
            .into()
        }
    }
}

struct Picker {
    chat: Entity<Chat>,
    id: Id,
    focus: [gpui::FocusHandle; super::row::REACTIONS.len()],
}

impl Chat {
    pub(super) fn pick_reaction(&mut self, id: Id, w: &mut Window, cx: &mut Context<Self>) {
        let chat = cx.entity();
        let focus: [_; super::row::REACTIONS.len()] = std::array::from_fn(|_| cx.focus_handle());
        self.workspace
            .update(cx, |s, cx| {
                let view = form(cx, |_, _| Picker {
                    chat,
                    id,
                    focus: focus.clone(),
                });
                s.dialog("Thả cảm xúc", view.into(), w, cx);
                s.dialog_call = true;
                w.on_next_frame(move |w, cx| w.focus(&focus[0], cx));
            })
            .ok();
    }
}

impl Render for Picker {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        use gpui_component::WindowExt;
        let chat = self.chat.read(cx);
        let Some(item) = chat.thread.find(self.id) else {
            return col()
                .id("missing-message")
                .child(text("Tin này không còn trong cuộc trò chuyện.", BODY, INK))
                .child(close());
        };
        let body = crate::markup::visible(&item.content);
        let author = chat.person(item.sender_id).full_name;
        col()
            .id("reaction-picker")
            .on_key_down(cx.listener(|s, e: &gpui::KeyDownEvent, w, cx| {
                let Some(i) = s.focus.iter().position(|handle| handle.is_focused(w)) else {
                    return;
                };
                let n = s.focus.len();
                let next = match e.keystroke.key.as_str() {
                    "up" | "left" => (i + n - 1) % n,
                    "down" | "right" => (i + 1) % n,
                    _ => return,
                };
                w.focus(&s.focus[next], cx);
                cx.stop_propagation();
            }))
            .gap(px(S))
            .child(clipped(
                format!(
                    "{author} · {} · Tin #{}",
                    super::row::clock(item.time_created),
                    item.room_sequence
                ),
                SMALL,
                DIM,
            ))
            .child(clipped(
                if body.trim().is_empty() {
                    "Tin đính kèm".to_owned()
                } else {
                    body
                },
                BODY,
                INK,
            ))
            .child(
                row().w_full().gap(px(XS)).children(
                    super::row::REACTIONS
                        .into_iter()
                        .enumerate()
                        .map(|(i, (emoji, name))| {
                            let remove = item.my_reaction.as_deref() == Some(emoji);
                            Button::new(name)
                                .flex_1()
                                .min_w_0()
                                .px(px(XS))
                                .h(px(ENTRY))
                                .track_focus(&self.focus[i])
                                .accessibility_label(if remove {
                                    format!("Gỡ {name}")
                                } else {
                                    name.to_owned()
                                })
                                .child(
                                    col()
                                        .items_center()
                                        .child(caption(emoji, TITLE, INK))
                                        .child(caption(
                                            if remove {
                                                format!("Gỡ {name}")
                                            } else {
                                                name.to_owned()
                                            },
                                            TIME,
                                            INK,
                                        )),
                                )
                                .on_click(cx.listener(move |s, _, w, cx| {
                                    w.close_dialog(cx);
                                    s.chat.update(cx, |chat, cx| {
                                        chat.react(s.id, emoji.to_owned(), cx)
                                    })
                                }))
                        }),
                ),
            )
            .child(
                row()
                    .justify_between()
                    .child(caption("← → chọn · Enter xác nhận · Esc đóng", SMALL, DIM))
                    .child(close()),
            )
            .children(
                chat.workspace
                    .upgrade()
                    .and_then(|s| s.read(cx).dialog_status()),
            )
    }
}

struct Reactions {
    workspace: Entity<Workspace>,
    auth: Auth,
    path: String,
    items: Vec<Reaction>,
    next: Option<Id>,
    loading: bool,
    problem: Option<String>,
    scroll: ScrollHandle,
}

impl Chat {
    pub fn show_reactions(&mut self, id: Id, w: &mut Window, cx: &mut Context<Self>) {
        let path = format!("rooms/{}/messages/{id}/reactions?limit=25", self.room);
        let auth = self.auth.clone();
        self.workspace
            .update(cx, |s, cx| {
                let view = form(cx, |workspace, cx| {
                    let mut view = Reactions {
                        workspace,
                        auth,
                        path,
                        items: Vec::new(),
                        next: None,
                        loading: false,
                        problem: None,
                        scroll: ScrollHandle::new(),
                    };
                    view.load(cx);
                    view
                });
                s.dialog("Biểu cảm", view.into(), w, cx)
            })
            .ok();
    }
}

impl Reactions {
    fn load(&mut self, cx: &mut Context<Self>) {
        if self.loading {
            return;
        }
        self.loading = true;
        self.problem = None;
        let auth = self.auth.clone();
        let path = match self.next {
            Some(next) => format!("{}&cursor={next}", self.path),
            None => self.path.clone(),
        };
        let task = net::spawn(async move { auth.call::<Page>(Method::GET, &path, None).await });
        cx.notify();
        cx.spawn(async move |this, cx| {
            let result = task.await.unwrap_or_else(|_| Err(Fault::network()));
            this.update(cx, |s, cx| {
                s.loading = false;
                match result {
                    Ok(page) => {
                        s.items.extend(page.items);
                        s.next = page.next_cursor
                    }
                    Err(fault) => s.problem = Some(fault.message),
                }
                cx.notify()
            })
            .ok();
        })
        .detach();
    }
}

impl Render for Reactions {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let workspace = self.workspace.read(cx);
        let rows: Vec<_> = self
            .items
            .iter()
            .map(|item| {
                let name = item.person.full_name.clone();
                line(
                    ("reaction", item.person.user_id.0),
                    format!("{name}, {}", item.reaction_type),
                )
                .child(workspace.face(&item.person, MARK))
                .child(clipped(name, LABEL, INK).flex_1())
                .child(caption(item.reaction_type.clone(), TITLE, INK))
            })
            .collect();
        let empty = rows.is_empty() && !self.loading && self.problem.is_none();
        let more = !self.loading && (self.next.is_some() || self.problem.is_some());
        col()
            .font_family(FONT)
            .gap(px(M))
            .child(pane(
                &self.scroll,
                col()
                    .id("reactions")
                    .role(gpui::Role::List)
                    .aria_label("Người thả biểu cảm")
                    .max_h(px(FORM))
                    .pr(px(L))
                    .children(rows),
            ))
            .when(empty, |d| {
                d.child(text("Không còn biểu cảm nào.", LABEL, DIM))
            })
            .when(self.loading, |d| {
                d.child(
                    row()
                        .gap(px(S))
                        .child(Spinner::new())
                        .child(LiveRegion::new("loading", "Đang tải…")),
                )
            })
            .children(self.problem.clone().map(alert))
            .child(
                row()
                    .justify_end()
                    .gap(px(S))
                    .when(more, |d| {
                        d.child(
                            Button::new("more")
                                .large()
                                .h(px(TARGET))
                                .label(match self.problem.is_some() {
                                    true => "Thử lại",
                                    false => "Xem thêm",
                                })
                                .on_click(cx.listener(|s, _, _, cx| s.load(cx))),
                        )
                    })
                    .child(close()),
            )
    }
}
