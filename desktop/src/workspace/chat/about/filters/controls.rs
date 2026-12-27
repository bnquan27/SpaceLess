use std::rc::Rc;

use chrono::NaiveDate;
use gpui::{Anchor, App, Context, Div, Entity, Render, Window, prelude::*, px};
use gpui_component::{
    WindowExt,
    button::Button,
    input::{InputEvent, InputState},
};
use gpui_kit_assets::IconName;

use super::super::{About, Chat, Kind};
use super::{Data, Filters};
use crate::{
    design::*,
    model::{Id, Person, Snapshot},
    workspace::{act, parts::*},
};

const TYPES: [(Data, &str); 4] = [
    (Data::Image, "Hình ảnh"),
    (Data::Video, "Video"),
    (Data::Link, "Liên kết"),
    (Data::File, "Tệp"),
];

pub(super) fn members(data: &Snapshot, room: Id) -> Vec<&Person> {
    let Some(room) = data.room(room) else {
        return Vec::new();
    };
    let mut people: Vec<_> = match room.channel_id {
        Some(id) => data
            .channel(id)
            .into_iter()
            .flat_map(|c| &c.members)
            .map(|m| &m.person)
            .collect(),
        None => room
            .member_ids
            .iter()
            .flatten()
            .filter_map(|id| data.person(*id))
            .collect(),
    };
    people.sort_by_key(|p| p.full_name.to_lowercase());
    people
}

fn dropdown(label: &'static str, value: Option<String>, width: f32) -> Button {
    let shown = value
        .as_ref()
        .map_or_else(|| label.to_string(), |v| format!("{label} · {v}"));
    Button::new(label)
        .h(px(AIR))
        .px(px(S))
        .when(value.is_some(), |b| b.bg(rgb(PICK)))
        .accessibility_label(shown.clone())
        .tooltip(shown.clone())
        .child(clipped(shown, LABEL, INK).max_w(px(width)))
        .child(icon(IconName::ChevronDown))
}

fn member<F: Fn(&Option<Person>, &mut Window, &mut App) + 'static>(
    chat: &Entity<Chat>,
    label: &'static str,
    selected: Option<&Person>,
    width: f32,
    update: F,
) -> impl IntoElement + use<F> {
    let chat = chat.clone();
    let button = dropdown(label, selected.map(|p| format!("@{}", p.username)), width);
    let selected = selected.map(|p| p.user_id);
    let update = Rc::new(update);
    opens(button, Anchor::TopLeft, move |menu, _, cx| {
        let chat = chat.read(cx);
        let item = |p: Option<&Person>| {
            let label = p.map_or_else(
                || "Tất cả".into(),
                |p| format!("{} · @{}", p.full_name, p.username),
            );
            let update = update.clone();
            let checked = p.map(|p| p.user_id) == selected;
            let person = p.cloned();
            choice(label, None)
                .checked(checked)
                .then(move |w, cx| update(&person, w, cx))
        };
        members(&chat.data, chat.room).into_iter().fold(
            menu.scrollable(true).max_h(px(FORM)).item(item(None)),
            |menu, p| menu.item(item(Some(p))),
        )
    })
}

impl Filters {
    fn toggle(&mut self, data: Data) {
        if self.has.contains(&data) {
            self.has.retain(|d| *d != data);
        } else {
            self.has.push(data);
        }
    }
}

impl About {
    pub(in crate::workspace::chat::about) fn filter_bar(&self, cx: &Context<Self>) -> Div {
        let filters = &self.filters;
        let types = TYPES
            .iter()
            .filter(|(data, _)| filters.has.contains(data))
            .map(|(_, label)| *label)
            .collect::<Vec<_>>()
            .join(", ");
        let this = cx.weak_entity();
        let has = filters.has.clone();
        let data = opens(
            dropdown("Có", (!types.is_empty()).then_some(types), 84.),
            Anchor::TopLeft,
            move |menu, _, _| {
                TYPES.into_iter().fold(menu, |menu, (data, label)| {
                    let this = this.clone();
                    menu.item(choice(label, None).checked(has.contains(&data)).then(
                        move |w, cx| {
                            this.update(cx, |s, cx| {
                                s.filters.toggle(data);
                                s.kind = Kind::Messages;
                                s.seek(w, cx);
                            })
                            .ok();
                        },
                    ))
                })
            },
        );
        row()
            .gap(px(XS))
            .child(member(
                &self.chat,
                "Từ",
                filters.sender.as_ref(),
                88.,
                cx.listener(|s, p: &Option<Person>, w, cx| {
                    s.filters.sender = p.clone();
                    s.seek(w, cx)
                }),
            ))
            .child(data)
            .child(member(
                &self.chat,
                "Lượt đề cập",
                filters.mention.as_ref(),
                126.,
                cx.listener(|s, p: &Option<Person>, w, cx| {
                    s.filters.mention = p.clone();
                    s.seek(w, cx)
                }),
            ))
            .child(
                Button::new("add-filter")
                    .h(px(AIR))
                    .label(filters.day.map_or_else(
                        || "Thêm bộ lọc".into(),
                        |day| day.format("%d/%m/%Y").to_string(),
                    ))
                    .accessibility_label("Thêm bộ lọc")
                    .on_click(cx.listener(|s, _, w, cx| s.custom(w, cx))),
            )
            .when(filters.active(), |d| {
                d.child(
                    tool("clear-filters", IconName::X, "Xóa bộ lọc").on_click(cx.listener(
                        |s, _, w, cx| {
                            s.filters = Filters::default();
                            s.seek(w, cx)
                        },
                    )),
                )
            })
    }

    fn custom(&self, w: &mut Window, cx: &mut Context<Self>) {
        let about = cx.entity();
        let filters = self.filters.clone();
        let view = cx.new(|cx| {
            let date = cx.new(|cx| {
                InputState::new(w, cx)
                    .placeholder("Ngày/tháng/năm")
                    .default_value(
                        filters
                            .day
                            .map(|day| day.format("%d/%m/%Y").to_string())
                            .unwrap_or_default(),
                    )
            });
            cx.subscribe_in(
                &date,
                w,
                |s: &mut Custom, _, event: &InputEvent, w, cx| match event {
                    InputEvent::PressEnter { .. } => s.apply(w, cx),
                    InputEvent::Change => {
                        s.error = None;
                        cx.notify()
                    }
                    _ => {}
                },
            )
            .detach();
            Custom {
                about,
                filters,
                date,
                error: None,
            }
        });
        w.open_dialog(cx, move |dialog, _, _| {
            dialog
                .title("Thêm bộ lọc")
                .w(px(DIALOG))
                .p(px(PAD))
                .child(view.clone())
        });
    }
}

struct Custom {
    about: Entity<About>,
    filters: Filters,
    date: Entity<InputState>,
    error: Option<String>,
}

pub(super) fn parse_day(value: &str) -> Result<Option<NaiveDate>, chrono::ParseError> {
    let value = value.trim();
    if value.is_empty() {
        return Ok(None);
    }
    NaiveDate::parse_from_str(value, "%d/%m/%Y").map(Some)
}

impl Custom {
    fn apply(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Ok(day) = parse_day(&self.date.read(cx).value()) else {
            self.error = Some("Ngày không hợp lệ. Ví dụ 24/12/2026.".into());
            self.date.update(cx, |date, cx| date.focus(w, cx));
            cx.notify();
            return;
        };
        self.filters.day = day;
        self.about.update(cx, |s, cx| {
            if s.filters.has != self.filters.has {
                s.kind = Kind::Messages;
            }
            s.filters = self.filters.clone();
            s.seek(w, cx)
        });
        w.close_dialog(cx)
    }
}

impl Render for Custom {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let chat = &self.about.read(cx).chat;
        let types = TYPES.map(|(data, label)| {
            tick(label, label)
                .checked(self.filters.has.contains(&data))
                .on_click(cx.listener(move |s, _, _, cx| {
                    s.filters.toggle(data);
                    cx.notify()
                }))
        });
        col()
            .gap(px(M))
            .font_family(FONT)
            .child(member(
                chat,
                "Từ",
                self.filters.sender.as_ref(),
                FORM,
                cx.listener(|s, p: &Option<Person>, _, cx| {
                    s.filters.sender = p.clone();
                    cx.notify()
                }),
            ))
            .child(
                col()
                    .gap(px(S))
                    .child(text("Có bất kỳ loại nào", LABEL, INK))
                    .child(row().flex_wrap().gap(px(M)).children(types)),
            )
            .child(member(
                chat,
                "Lượt đề cập",
                self.filters.mention.as_ref(),
                FORM,
                cx.listener(|s, p: &Option<Person>, _, cx| {
                    s.filters.mention = p.clone();
                    cx.notify()
                }),
            ))
            .child(act::field(
                &self.date,
                "Ngày",
                "Ngày gửi tin, ví dụ 24/12/2026",
                self.error.clone(),
                false,
            ))
            .child(
                row()
                    .justify_end()
                    .gap(px(S))
                    .child(act::cancel(false))
                    .child(
                        act::confirm("Áp dụng", false)
                            .on_click(cx.listener(|s, _, w, cx| s.apply(w, cx))),
                    ),
            )
    }
}

#[cfg(all(test, feature = "qa"))]
#[test]
fn custom_filter_cancel_and_apply() {
    use crate::workspace::Workspace;
    use std::cell::RefCell;

    let mut app = gpui::TestAppContext::single();
    let dialog = Rc::new(RefCell::new(None));
    app.update(|cx| {
        gpui_component::init(cx);
        crate::design::apply(cx);
        let dialog = dialog.clone();
        cx.observe_new(move |_: &mut Custom, _, cx| {
            *dialog.borrow_mut() = Some(cx.entity());
        })
        .detach();
    });
    let mut view = None;
    let (_root, cx) = app.add_window_view(|w, cx| {
        let workspace = cx.new(|cx| Workspace::new(Default::default(), w, cx));
        let chat = cx.new(|cx| Chat::large_fixture(workspace, 3, w, cx));
        let query = cx.new(|cx| InputState::new(w, cx));
        let about = cx.new(|_| About {
            chat,
            query,
            kind: Kind::Messages,
            filters: Filters::default(),
            scroll: gpui::ScrollHandle::new(),
            hunting: false,
            selected: 0,
        });
        view = Some(about.clone());
        gpui_component::Root::new(about, w, cx)
    });
    let view = view.unwrap();
    for apply in [false, true] {
        cx.update(|w, cx| view.update(cx, |s, cx| s.custom(w, cx)));
        cx.update(|w, cx| {
            w.simulate_next_frame(cx);
            assert!(w.has_active_dialog(cx));
            let custom = dialog.borrow_mut().take().unwrap();
            custom.update(cx, |s, cx| {
                s.filters.toggle(Data::Video);
                if apply {
                    s.apply(w, cx)
                } else {
                    w.close_dialog(cx)
                }
            });
            assert!(!w.has_active_dialog(cx));
            assert_eq!(view.read(cx).filters.active(), apply);
            assert_eq!(view.read(cx).ids(cx).len(), if apply { 0 } else { 3 });
        });
    }
}
