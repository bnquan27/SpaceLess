use gpui::{
    App, ClickEvent, Context, Entity, FontWeight, HighlightStyle, Render, ScrollHandle, StyledText,
    Window, div, prelude::*, px,
};
use gpui_component::{
    Sizable, WindowExt,
    button::{Button, ButtonVariants},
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
    workspace::{act::form, find::close, parts::*},
};

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Messages,
    Media,
    Files,
}

#[derive(Clone)]
pub(super) struct Search {
    pub(super) query: String,
    kind: Kind,
    pub(super) id: Id,
    hits: Vec<Id>,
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
                .filter(|item| match self.kind {
                    Kind::Messages => {
                        !item.content.is_empty()
                            && matches(&self.query, &markup::visible(&item.content))
                    }
                    kind => item.attachments.iter().any(|file| {
                        file.mime_type.starts_with("image/") == (kind == Kind::Media)
                            && matches(&self.query, &file.file_name)
                    }),
                })
                .map(|item| item.message_id),
        );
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
        query: "tối".into(),
        kind: Kind::Messages,
        id: Id(9),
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

struct About {
    chat: Entity<Chat>,
    query: Entity<InputState>,
    kind: Kind,
    scroll: ScrollHandle,
    hunting: bool,
    selected: usize,
}

impl Workspace {
    pub fn about(&mut self, room: Id, w: &mut Window, cx: &mut Context<Self>) {
        let Some(chat) = self.chats.get(&room).cloned() else {
            return;
        };
        let saved = chat.read(cx).search.clone();
        let view = form(cx, |_, cx| {
            let query = cx.new(|cx| {
                InputState::new(w, cx)
                    .placeholder("Nhập một phần nội dung hoặc tên tệp")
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
                        if let Some(id) = s.ids(cx).get(s.selected) {
                            s.go(*id, w, cx)
                        }
                    }
                    _ => {}
                },
            )
            .detach();
            About {
                chat,
                query,
                kind: saved.as_ref().map_or(Kind::Messages, |s| s.kind),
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

        let name = view.read(cx).chat.read(cx).conversation();
        self.dialog(format!("Tìm trong {name}"), view.into(), w, cx);
        self.dialog_call = true;
        crate::workspace::act::begin(&query, w, cx)
    }
}

impl About {
    fn seek(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.selected = 0;
        self.hunting = !self.query.read(cx).value().trim().is_empty();
        self.hunt(w, cx)
    }

    fn hunt(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let chat = self.chat.read(cx);
        if self.hunting && !matches!(chat.older, Older::Loading) {
            let failed = matches!(chat.older, Older::Failed);
            if failed || !chat.thread.more || self.lines(cx).len() + self.files(cx).len() > 0 {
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

    fn lines(&self, cx: &gpui::App) -> Vec<(Id, String, String, Option<String>)> {
        let query = self.query.read(cx).value();
        let chat = self.chat.read(cx);
        if self.kind != Kind::Messages {
            return Vec::new();
        }
        let items = &chat.thread.items;
        items
            .iter()
            .enumerate()
            .rev()
            .filter(|(_, item)| !item.content.is_empty())
            .filter_map(|(index, item)| {
                let text = markup::visible(&item.content);
                matches(&query, &text).then(|| {
                    let name = chat.person(item.sender_id).full_name;
                    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
                    (
                        item.message_id,
                        format!(
                            "{name} · {} · Tin #{}",
                            Self::when(item),
                            item.room_sequence
                        ),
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

    fn files(&self, cx: &gpui::App) -> Vec<(Id, String, Attachment)> {
        let query = self.query.read(cx).value();
        let chat = self.chat.read(cx);
        if self.kind == Kind::Messages {
            return Vec::new();
        }
        let items = chat.thread.items.iter().rev();
        items
            .flat_map(|item| item.attachments.iter().map(move |file| (item, file)))
            .filter(|(_, file)| {
                file.mime_type.starts_with("image/") == (self.kind == Kind::Media)
                    && matches(&query, &file.file_name)
            })
            .map(|(item, file)| {
                let name = chat.person(item.sender_id).full_name;
                let from = format!(
                    "{name} · {} · Tin #{}",
                    Self::when(item),
                    item.room_sequence
                );
                (item.message_id, from, file.clone())
            })
            .collect()
    }

    fn ids(&self, cx: &App) -> Vec<Id> {
        let lines = self.lines(cx).into_iter().map(|line| line.0);
        lines
            .chain(self.files(cx).into_iter().map(|file| file.0))
            .collect()
    }

    fn go(&self, id: Id, w: &mut Window, cx: &mut App) {
        let chat = self.chat.clone();
        let mut hits = self.ids(cx);
        hits.dedup();
        let query = self.query.read(cx).value().to_string();
        chat.update(cx, |chat, _| {
            chat.search = Some(Search {
                query,
                kind: self.kind,
                id,
                hits,
            })
        });
        w.close_dialog(cx);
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
            this.update(cx, |s, cx| s.go(id, w, cx)).ok();
        }
    }
}

impl Render for About {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let query = self.query.read(cx).value();
        let (kind, hunting) = (self.kind, self.hunting);
        let chat = self.chat.read(cx);
        let call = chat
            .workspace
            .upgrade()
            .and_then(|s| s.read(cx).dialog_status());
        let (loaded, more) = (chat.thread.items.len(), chat.thread.more);
        let loading = matches!(chat.older, Older::Loading);
        let (found, files) = (self.lines(cx), self.files(cx));
        let count = found.len() + files.len();
        let selected = self.selected.min(count.saturating_sub(1));
        let what = match kind {
            Kind::Messages => "tin",
            Kind::Media => "ảnh",
            Kind::Files => "tệp",
        };
        let status = match count {
            0 if self.hunting => format!("Đã tìm trong {loaded} tin, đang tải tin cũ hơn…"),
            0 if !more => format!("Không có {what} nào khớp trong cả hội thoại."),
            0 => format!("Không có {what} nào khớp trong {loaded} tin đã tải."),
            _ if !more => format!("{count} {what} trong cả hội thoại."),
            _ => format!("{count} {what} trong {loaded} tin gần nhất. Tin cũ hơn chưa được tìm."),
        };
        let status = match count {
            0 => status,
            _ => format!(
                "{status} Đang chọn {}/{count}. ↑ ↓ để chọn, Enter để mở.",
                selected + 1
            ),
        };
        let tabs = [
            (Kind::Messages, "Tin nhắn"),
            (Kind::Media, "Ảnh"),
            (Kind::Files, "Tệp"),
        ]
        .map(|(target, label)| {
            tab(label, label, kind == target).on_click(cx.listener(move |s, _, w, cx| {
                s.kind = target;
                s.seek(w, cx)
            }))
        });
        let bold = HighlightStyle {
            font_weight: Some(FontWeight::BOLD),
            ..Default::default()
        };
        let rows = found
            .into_iter()
            .enumerate()
            .map(|(at, (id, from, text, context))| {
                let context = context.filter(|_| at == selected);
                let marked = spans(&query, &text).into_iter().map(|range| (range, bold));
                let line = StyledText::new(text.clone()).with_highlights(marked);
                let button = Button::new(("found", id.0))
                    .ghost()
                    .tab_stop(false)
                    .w_full()
                    .h(px(if context.is_some() {
                        ENTRY + M
                    } else {
                        ENTRY - S
                    }))
                    .px(px(S))
                    .when(at == selected, |b| {
                        b.bg(rgb(PICK)).border_l_4().border_color(rgb(INK))
                    })
                    .accessibility_label(format!("Tới tin của {from}: {text}"))
                    .child(
                        col()
                            .w_full()
                            .min_w_0()
                            .items_start()
                            .child(clipped(from, SMALL, DIM).max_w_full())
                            .child(
                                div()
                                    .max_w_full()
                                    .min_w_0()
                                    .truncate()
                                    .text_size(px(LABEL))
                                    .line_height(px(LABEL * 1.5))
                                    .text_color(rgb(INK))
                                    .child(line),
                            )
                            .when_some(context, |d, label| {
                                d.child(clipped(label, TIME, DIM).max_w_full())
                            }),
                    )
                    .on_click(self.reach(id, cx));
                kept(("keep", id.0), &self.scroll, at == selected, button).into_any_element()
            });
        let mut rows: Vec<_> = rows.collect();
        for (at, (id, from, file)) in files.into_iter().enumerate() {
            let label = format!("Tới tin có {}, {from}", file.file_name);
            let card = self
                .chat
                .update(cx, |chat, cx| chat.file(&file, cx).into_any_element());
            let entry = col()
                .py(px(S))
                .gap(px(XS))
                .child(
                    row()
                        .gap(px(S))
                        .child(clipped(from, SMALL, DIM).flex_1())
                        .child(
                            Button::new(("reach", at))
                                .large()
                                .h(px(MARK))
                                .label("Tới tin")
                                .accessibility_label(label)
                                .on_click(self.reach(id, cx)),
                        ),
                )
                .child(card);
            let chosen = rows.len() == selected;
            let entry = entry.when(chosen, |d| {
                d.bg(rgb(PICK))
                    .border_l_4()
                    .border_color(rgb(INK))
                    .rounded(px(RADIUS))
            });
            rows.push(kept(("keep-file", at), &self.scroll, chosen, entry).into_any_element())
        }
        col()
            .font_family(FONT)
            .gap(px(if call.is_some() { S } else { M }))
            .on_key_down(cx.listener(move |s, e: &gpui::KeyDownEvent, _, cx| {
                s.selected = match e.keystroke.key.as_str() {
                    "down" if count > 0 => (selected + 1) % count,
                    "up" if count > 0 => (selected + count - 1) % count,
                    _ => return,
                };
                cx.stop_propagation();
                cx.notify()
            }))
            .child(edit::field(
                &self.query,
                Input::new(&self.query)
                    .prefix(icon(IconName::Search))
                    .when(!query.is_empty(), |input| {
                        let query = self.query.clone();
                        input.suffix(
                            tool("clear", IconName::X, "Xóa từ khóa")
                                .size(px(MARK))
                                .on_click(move |_, w, cx| {
                                    query.update(cx, |query, cx| {
                                        query.set_value("", w, cx);
                                        query.focus(w, cx)
                                    })
                                }),
                        )
                    })
                    .aria_label("Tìm trong hội thoại"),
            ))
            .child(row().gap(px(XS)).children(tabs))
            .child(pane(
                &self.scroll,
                col()
                    .id("results")
                    .role(gpui::Role::List)
                    .aria_label("Kết quả")
                    .max_h(px(if call.is_some() { 236. } else { FORM }))
                    .p(px(XS))
                    .pr(px(L))
                    .children(rows),
            ))
            .child(
                LiveRegion::new("found-state", status)
                    .text_size(px(SMALL))
                    .text_color(gpui::rgb(DIM)),
            )
            .child(
                row()
                    .justify_end()
                    .gap(px(S))
                    .when(more, |d| {
                        d.child(
                            Button::new("older")
                                .large()
                                .h(px(TARGET))
                                .loading(loading && !hunting)
                                .label(match hunting {
                                    true => "Dừng tìm",
                                    false => "Tải tin cũ hơn",
                                })
                                .on_click(cx.listener(move |s, _, w, cx| {
                                    s.hunting = false;
                                    if !hunting {
                                        s.chat.update(cx, |chat, cx| chat.load_older(w, cx))
                                    }
                                    cx.notify()
                                })),
                        )
                    })
                    .child(close()),
            )
            .children(call)
    }
}
