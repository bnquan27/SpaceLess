mod dates;
mod filters;
mod panel;
use filters::{Field, Filters};
use gpui::{
    App, ClickEvent, Context, Entity, FontWeight, HighlightStyle, Render, ScrollHandle, StyledText,
    Window, div, prelude::*, px,
};
use gpui_component::{
    Sizable, WindowExt,
    button::{Button, ButtonCustomVariant, ButtonVariants},
    input::{Input, InputEvent, InputState},
    live_region::LiveRegion,
};
use gpui_kit_assets::IconName;

use super::{Chat, Goal, Older, Workspace, row::clock};
use crate::{
    clock,
    design::*,
    edit, markup,
    model::{Id, matches, spans},
    thread::{Attachment, Message, day_name},
    workspace::{Place, act::form, parts::*},
};

pub(in crate::workspace) fn search_control(button: Button, cx: &App) -> Button {
    button
        .custom(
            ButtonCustomVariant::new(cx)
                .color(rgb(INK).into())
                .foreground(rgb(INK).into())
                .hover(rgb(PAPER).into())
                .active(rgb(PAPER).into()),
        )
        .bg(rgb(PAPER))
        .border_1()
        .border_color(rgb(BORDER))
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Messages,
    Media,
    Video,
    Links,
    Files,
}

impl Kind {
    fn line(self, filters: &Filters, item: &Message, query: &str) -> Option<String> {
        if self == Self::Messages {
            return filters.line(item, query);
        }
        let rich = markup::Rich::parse(&item.content);
        if self == Self::Links {
            return (!rich.links.is_empty()
                && (matches(query, &rich.text)
                    || rich
                        .links
                        .iter()
                        .any(|(_, url)| matches(query, url.as_str()))))
            .then_some(rich.text);
        }
        let caption = matches(query, &rich.text);
        item.attachments
            .iter()
            .any(|file| {
                attachment_kind(file) == self && (caption || matches(query, &file.file_name))
            })
            .then_some(rich.text)
    }
}

fn attachment_kind(file: &Attachment) -> Kind {
    match file.mime_type.split('/').next() {
        Some("image") => Kind::Media,
        Some("video") => Kind::Video,
        _ => Kind::Files,
    }
}

fn search_width(w: &Window, advanced: bool) -> gpui::Pixels {
    let width = w.viewport_size().width;
    if advanced {
        (width * 0.40).clamp(px(405.), px(480.))
    } else {
        (width * 0.275).clamp(px(300.), px(336.))
    }
}

#[derive(Clone, PartialEq)]
pub(super) struct Recent {
    query: String,
    filters: Filters,
    kind: Kind,
}

#[derive(Clone)]
pub(super) struct Search {
    pub(super) query: String,
    kind: Kind,
    pub(super) id: Id,
    oldest: bool,
    hits: Vec<Id>,
    filters: Filters,
}

impl Search {
    pub(super) fn index(&self) -> Option<(usize, usize)> {
        self.hits
            .iter()
            .position(|id| *id == self.id)
            .map(|at| (at, self.hits.len()))
    }

    pub(super) fn refresh(&mut self, items: &[Message]) {
        self.hits.clear();
        self.hits.extend(
            items
                .iter()
                .rev()
                .filter(|item| self.kind.line(&self.filters, item, &self.query).is_some())
                .map(|item| item.message_id),
        );
        if self.oldest {
            self.hits.reverse()
        }
    }

    pub(super) fn words(&self, id: Id) -> Option<&str> {
        (self.id == id && self.kind == Kind::Messages && !self.query.trim().is_empty())
            .then_some(&self.query)
    }

    fn advance(&mut self, back: bool) -> Option<Id> {
        let (at, count) = self.index()?;
        let next = if back {
            (at + count - 1) % count
        } else {
            (at + 1) % count
        };
        self.id = self.hits[next];
        Some(self.id)
    }
}

#[test]
fn search_navigation_wraps_and_does_not_jump_after_deletion() {
    let mut search = Search {
        filters: Filters::default(),
        query: "tối".into(),
        kind: Kind::Messages,
        id: Id(9),
        oldest: false,
        hits: vec![Id(9), Id(7), Id(5)],
    };
    assert_eq!(search.advance(true), Some(Id(5)));
    assert_eq!(search.advance(false), Some(Id(9)));
    assert_eq!(search.advance(false), Some(Id(7)));
    search.hits.retain(|id| *id != Id(7));
    assert_eq!(search.advance(false), None);
}

impl Chat {
    pub(super) fn next_result(&mut self, back: bool, w: &mut Window, cx: &mut Context<Self>) {
        if let Some(id) = self.search.as_mut().and_then(|s| s.advance(back)) {
            self.seek(Goal::Message(id), w, cx);
            cx.notify()
        }
    }
}

pub(in crate::workspace) struct About {
    docked: bool,
    oldest: bool,
    chat: Entity<Chat>,
    query: Entity<InputState>,
    narrow: Entity<InputState>,
    month: chrono::NaiveDate,
    filters: Filters,
    draft: Option<Filters>,
    picking: Option<Field>,
    kind: Kind,
    result_scroll: ScrollHandle,
    choice: usize,
    scroll: ScrollHandle,
    hunting: bool,
    selected: usize,
}

impl Workspace {
    pub fn about(&mut self, room: Id, w: &mut Window, cx: &mut Context<Self>) {
        self.room_search(room, true, w, cx)
    }

    pub fn room_search(&mut self, room: Id, resume: bool, w: &mut Window, cx: &mut Context<Self>) {
        let Some(chat) = self.chats.get(&room).cloned() else {
            return;
        };
        if resume
            && let Some(view) = &self.results
            && view.read(cx).chat == chat
        {
            let search = view.read(cx);
            if search.draft.is_none() {
                let field = if search.picking.is_some() {
                    search.narrow.clone()
                } else {
                    search.query.clone()
                };
                crate::workspace::act::begin(&field, w, cx);
            }
            return;
        }
        let saved = if resume {
            chat.read(cx).search.clone()
        } else {
            None
        };
        self.results = None;
        cx.notify();
        let current = chat.read(cx);
        let placeholder = match current.info().and_then(|room| current.data.dm_peer(room)) {
            Some(peer) => About::dm_label(&peer.full_name),
            None => format!("Tìm trong {}", current.conversation()),
        };
        let view = form(cx, |_, cx| {
            let query = cx.new(|cx| {
                InputState::new(w, cx)
                    .placeholder(placeholder)
                    .default_value(saved.as_ref().map(|s| s.query.clone()).unwrap_or_default())
            });
            cx.observe_in(&chat, w, |s: &mut About, _, w, cx| s.hunt(w, cx))
                .detach();
            cx.subscribe_in(
                &query,
                w,
                |s: &mut About, _, e: &InputEvent, w, cx| match e {
                    InputEvent::Change => s.seek(w, cx),
                    InputEvent::PressEnter { .. } => {
                        if s.query.read(cx).value().trim().is_empty()
                            && s.filters == Filters::default()
                            && !s.docked
                            && s.kind == Kind::Messages
                        {
                            return;
                        }
                        if let Some(id) = s.ids(cx).get(s.selected) {
                            s.go(*id, w, cx)
                        }
                    }
                    _ => {}
                },
            )
            .detach();
            let narrow = cx.new(|cx| InputState::new(w, cx));
            cx.subscribe_in(
                &narrow,
                w,
                |s: &mut About, _, e: &InputEvent, w, cx| match e {
                    InputEvent::Change => {
                        s.choice = 0;
                        cx.notify()
                    }
                    InputEvent::PressEnter { .. } => s.choose(s.choice, w, cx),
                    _ => {}
                },
            )
            .detach();

            About {
                docked: resume && saved.is_some(),
                oldest: saved.as_ref().is_some_and(|s| s.oldest),
                narrow,
                month: clock::today(),
                filters: saved
                    .as_ref()
                    .map(|s| s.filters.clone())
                    .unwrap_or_default(),
                draft: None,
                picking: None,
                chat,
                query,
                kind: saved.as_ref().map_or(Kind::Messages, |s| s.kind),
                result_scroll: ScrollHandle::new(),
                choice: 0,
                scroll: ScrollHandle::new(),
                hunting: false,
                selected: 0,
            }
        });
        if let Some(saved) = saved {
            view.update(cx, |s, cx| {
                s.selected = s
                    .ids(cx)
                    .iter()
                    .position(|id| *id == saved.id)
                    .unwrap_or_default();
            })
        }
        let query = view.read(cx).query.clone();

        self.results = Some(view);
        crate::workspace::act::begin(&query, w, cx)
    }
}

impl About {
    pub(in crate::workspace) fn visible(&self, place: Place, cx: &App) -> bool {
        let chat = self.chat.read(cx);
        self.draft.is_none() && place == Place::Room(chat.room) && chat.info().is_some()
    }

    pub(in crate::workspace) fn docked(&self) -> bool {
        self.docked
    }

    pub(in crate::workspace) fn dm_label(name: &str) -> String {
        if name.chars().count() > 12 {
            "Tìm trong tin nhắn".to_owned()
        } else {
            format!("Tìm kiếm {name}")
        }
    }

    pub(in crate::workspace) fn header(view: Entity<Self>, cx: &App) -> gpui::Div {
        let search = view.read(cx);
        let workspace = search.chat.read(cx).workspace.clone();
        let input = Input::new(&search.query)
            .large()
            .min_h(px(MARK))
            .max_h(px(MARK))
            .aria_label("Tìm trong hội thoại")
            .suffix(
                tool("close-results", IconName::X, "Đóng tìm kiếm (Esc)")
                    .size(px(26.))
                    .on_click(move |_, w, cx| {
                        workspace
                            .update(cx, |s, cx| {
                                s.results = None;
                                s.rest(w, cx)
                            })
                            .ok();
                    }),
            );
        div()
            .w(px(190.))
            .flex_none()
            .child(input)
            .on_key_down(move |e, _, cx| {
                let key = e.keystroke.key.as_str();
                if !matches!(key, "up" | "down") {
                    return;
                }
                view.update(cx, |s, cx| {
                    let count = s.ids(cx).len();
                    if count > 0 {
                        s.selected = if key == "down" {
                            (s.selected + 1) % count
                        } else {
                            (s.selected + count - 1) % count
                        };
                        cx.stop_propagation();
                        cx.notify()
                    }
                })
            })
    }

    pub(in crate::workspace) fn suggestions(view: Entity<Self>, w: &Window, cx: &App) -> gpui::Div {
        let workspace = view.read(cx).chat.read(cx).workspace.clone();
        div()
            .absolute()
            .top(px(HEADER))
            .right(px(HEADER))
            .w(search_width(w, false))
            .p(px(M))
            .occlude()
            .rounded(px(RADIUS))
            .shadow_lg()
            .bg(rgb(PAPER))
            .on_mouse_down_out(move |_, w, cx| {
                workspace
                    .update(cx, |s, cx| {
                        s.results = None;
                        s.rest(w, cx)
                    })
                    .ok();
            })
            .child(view)
    }

    fn popup(view: Entity<Self>, w: &mut Window, cx: &mut App) {
        w.open_dialog(cx, move |dialog, w, cx| {
            let cancel = view.clone();
            dialog
                .centered()
                .w(search_width(w, true))
                .margin_top(px(HEADER))
                .p(px(M))
                .close_button(false)
                .on_cancel(move |_, _, cx| {
                    cancel.update(cx, |s, cx| {
                        s.picking = None;
                        s.draft = None;
                        s.refresh_workspace(cx);
                    });
                    true
                })
                .when(view.read(cx).draft.is_some(), |d| d.child(view.clone()))
        });
    }

    fn refresh_workspace(&self, cx: &mut Context<Self>) {
        if let Some(workspace) = self.chat.read(cx).workspace.upgrade() {
            workspace.update(cx, |_, cx| cx.notify());
        }
        cx.notify()
    }
    fn seek(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.selected = 0;
        self.hunting =
            self.filters != Filters::default() || !self.query.read(cx).value().trim().is_empty();
        if !self.docked && self.hunting {
            self.docked = true;
            self.refresh_workspace(cx)
        }
        self.hunt(w, cx)
    }

    fn hunt(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let chat = self.chat.read(cx);
        if self.hunting && !matches!(chat.older, Older::Loading) {
            let failed = matches!(chat.older, Older::Failed);
            if failed || !chat.thread.more || !self.lines(cx).is_empty() {
                self.hunting = false
            } else {
                self.chat.update(cx, |chat, cx| chat.load_older(w, cx))
            }
        }
        cx.notify()
    }

    fn when(item: &Message) -> String {
        let today = crate::clock::today();
        let time = item.time_created;
        format!("{}, {}", day_name(clock::day(time), today), clock(time))
    }

    fn lines(
        &self,
        cx: &gpui::App,
    ) -> Vec<(Id, crate::model::Person, String, String, Option<String>)> {
        let query = self.query.read(cx).value();
        let chat = self.chat.read(cx);
        let items = &chat.thread.items;
        items
            .iter()
            .enumerate()
            .rev()
            .filter_map(|(index, item)| {
                self.kind.line(&self.filters, item, &query).map(|text| {
                    let person = chat.person(item.sender_id);
                    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
                    (
                        item.message_id,
                        person,
                        Self::when(item),
                        text,
                        index.checked_sub(1).and_then(|i| {
                            let prior = &items[i];
                            super::previous_excerpt(
                                item.room_sequence,
                                prior.room_sequence,
                                &prior.content,
                            )
                        }),
                    )
                })
            })
            .collect()
    }

    fn ids(&self, cx: &App) -> Vec<Id> {
        let mut ids: Vec<_> = self.lines(cx).into_iter().map(|line| line.0).collect();
        if self.oldest {
            ids.reverse()
        }
        ids
    }

    fn go(&self, id: Id, w: &mut Window, cx: &mut App) {
        let chat = self.chat.clone();
        let mut hits = self.ids(cx);
        hits.dedup();
        let query = self.query.read(cx).value().to_string();
        chat.update(cx, |chat, _| {
            let recent = Recent {
                query: query.clone(),
                filters: self.filters.clone(),
                kind: self.kind,
            };
            if !query.trim().is_empty() || self.filters != Filters::default() {
                chat.search_history.retain(|r| r != &recent);
                chat.search_history.insert(0, recent);
                chat.search_history.truncate(8);
            }
            chat.search = Some(Search {
                filters: self.filters.clone(),
                query,
                kind: self.kind,
                id,
                hits,
                oldest: self.oldest,
            })
        });
        w.defer(cx, move |w, cx| {
            chat.update(cx, |chat, cx| chat.seek(Goal::Message(id), w, cx))
        })
    }

    fn reach(
        &self,
        id: Id,
        cx: &Context<Self>,
    ) -> impl Fn(&ClickEvent, &mut Window, &mut App) + use<> {
        let this = cx.weak_entity();
        move |_, w, cx| {
            this.update(cx, |s, cx| {
                s.selected = s
                    .ids(cx)
                    .iter()
                    .position(|hit| *hit == id)
                    .unwrap_or_default();
                s.go(id, w, cx);
                cx.notify()
            })
            .ok();
        }
    }
}

impl Render for About {
    fn render(&mut self, w: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let height = w.viewport_size().height;
        if let Some(field) = self.picking {
            return self.picker(field, height, cx);
        }
        if let Some(draft) = &self.draft {
            return self.modal(draft, w, cx);
        }
        if self.docked {
            return self.panel(w, cx);
        }
        let input = edit::field(
            &self.query,
            Input::new(&self.query)
                .prefix(icon(IconName::Search))
                .aria_label("Tìm trong hội thoại"),
        );
        col().gap(px(M)).child(input).child(self.home(height, cx))
    }
}
