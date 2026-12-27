use axum::http::Method;
use gpui::{Context, Div, Entity, Window, div, prelude::*, px};
use gpui_component::{
    Selectable, Sizable,
    button::{Button, ButtonVariants},
    input::{InputEvent, InputState, Textarea, TextareaState},
    radio::{Radio, RadioGroup},
};
use gpui_kit_assets::IconName;
use serde_json::{Map, Value, json};

use super::{
    Place, Section, Workspace,
    act::*,
    join::{Picked, pick, picker},
    parts::*,
};
use crate::{
    design::*,
    model::{Channel, Id, JoinMode, Role, Snapshot},
    password_form::{alert, limited},
};

const ABOUT: usize = 2000;

pub struct Settings {
    workspace: Entity<Workspace>,
    pub channel: Id,
    name: Entity<InputState>,
    about: Entity<TextareaState>,
    mode: JoinMode,
    picked: Option<Picked>,
    error: Option<&'static str>,
    wrong: Option<String>,
}

impl Settings {
    fn changes(&self, channel: &Channel, cx: &Context<Self>) -> Map<String, Value> {
        let name = self.name.read(cx).value().trim().to_owned();
        let about = self.about.read(cx).value().to_string();
        let mut body = Map::new();
        if name != channel.channel_name {
            body.insert("channel_name".into(), json!(name));
        }
        if about != channel.description.as_deref().unwrap_or_default() {
            body.insert("description".into(), json!(about));
        }
        if self.mode != channel.join_mode {
            body.insert("join_mode".into(), json!(self.mode));
        }
        body
    }

    fn edited(&self, data: &Snapshot, cx: &Context<Self>) -> bool {
        self.picked.is_some()
            || data
                .channel(self.channel)
                .is_some_and(|channel| !self.changes(channel, cx).is_empty())
    }

    fn save(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let data = self.workspace.read(cx).data.clone();
        let Some(channel) = data.as_ref().and_then(|data| data.channel(self.channel)) else {
            return;
        };
        let body = self.changes(channel, cx);
        if body.get("channel_name") == Some(&json!("")) {
            self.error = Some("Nhập tên kênh.");
            cx.notify();
            return self.name.update(cx, |state, cx| state.focus(w, cx));
        }
        if self.about.read(cx).value().chars().count() > ABOUT {
            return self.about.update(cx, |state, cx| state.focus(w, cx));
        }
        if body.is_empty() {
            return;
        }
        let path = format!("channels/{}", self.channel);
        self.workspace.update(cx, |s, cx| {
            let body = Some(Value::Object(body));
            s.call(Method::PATCH, path, body, w, cx, |s, _, _, _| {
                s.notice = Some("Đã lưu cài đặt kênh.".into())
            })
        })
    }

    fn save_icon(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some(picked) = self.picked.clone() else {
            return;
        };
        let (this, channel) = (cx.entity(), self.channel);
        self.workspace.update(cx, |s, cx| {
            let work = picked.save(s.auth.clone(), channel);
            s.act(true, work, w, cx, move |s, _, _, cx| {
                this.update(cx, |form, cx| {
                    form.picked = None;
                    cx.notify()
                });
                s.notice = Some("Đã đổi ảnh đại diện kênh.".into())
            })
        })
    }
}

impl Render for Settings {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let workspace = self.workspace.read(cx);
        let working = workspace.working;
        let data = workspace.data.clone();
        let Some(channel) = data.as_ref().and_then(|data| data.channel(self.channel)) else {
            return div();
        };
        let current = workspace.mark(channel, ENTRY).into_any_element();
        let length = self.about.read(cx).value().chars().count();
        let dirty = !self.changes(channel, cx).is_empty();
        let id = self.channel;
        let name = channel.channel_name.clone();
        let scroll = workspace.page_scroll.clone();
        let button = |key: &'static str, label: &'static str| {
            Button::new(key)
                .large()
                .h(px(TARGET))
                .off(working)
                .label(label)
        };
        col()
            .gap(px(XL))
            .child(kept(
                "keep-icon",
                &scroll,
                false,
                picker(
                    self.picked.as_ref(),
                    current,
                    ENTRY,
                    BOX,
                    button("pick", "Chọn ảnh đại diện").on_click(cx.listener(|_, _, w, cx| {
                        pick(w, cx, |s: &mut Self, picked, _| match picked {
                            Ok(picked) => (s.picked, s.wrong) = (Some(picked), None),
                            Err(message) => s.wrong = Some(message),
                        })
                    })),
                ),
            ))
            .children(self.wrong.clone().map(alert))
            .when(self.picked.is_some(), |d| {
                d.child(
                    row()
                        .gap(px(S))
                        .child(
                            button("save-icon", "Lưu ảnh đại diện")
                                .primary()
                                .on_click(cx.listener(|s, _, w, cx| s.save_icon(w, cx))),
                        )
                        .child(button("drop-icon", "Bỏ ảnh đã chọn").on_click(cx.listener(
                            |s, _, _, cx| {
                                s.picked = None;
                                cx.notify()
                            },
                        ))),
                )
            })
            .child(kept(
                "keep-name",
                &scroll,
                false,
                field(
                    &self.name,
                    "Tên kênh",
                    full(&self.name, cx),
                    self.error.map(Into::into),
                    working,
                ),
            ))
            .child(kept(
                "keep-about",
                &scroll,
                false,
                col()
                    .gap(px(XS))
                    .child(
                        row()
                            .justify_between()
                            .child(
                                caption("Giới thiệu kênh", LABEL, INK)
                                    .font_weight(gpui::FontWeight::SEMIBOLD),
                            )
                            .child(caption(format!("{length}/{ABOUT}"), SMALL, DIM)),
                    )
                    .child(
                        Textarea::new(&self.about)
                            .text_size(px(BODY))
                            .disabled(working)
                            .aria_label("Giới thiệu kênh, tối đa 2000 ký tự"),
                    )
                    .when(length > ABOUT, |d| {
                        d.child(alert(
                            "Rút gọn phần giới thiệu còn tối đa 2000 ký tự.".into(),
                        ))
                    }),
            ))
            .child(kept(
                "keep-mode",
                &scroll,
                false,
                col()
                    .gap(px(S))
                    .child(
                        caption("Ai được mời người khác", LABEL, INK)
                            .font_weight(gpui::FontWeight::SEMIBOLD),
                    )
                    .child(
                        div()
                            .id("join")
                            .role(gpui::Role::Group)
                            .aria_label("Ai được mời người khác")
                            .child(
                                RadioGroup::vertical("join-mode")
                                    .selected_index(Some((self.mode == JoinMode::Private) as usize))
                                    .disabled(working)
                                    .child(
                                        Radio::new("Mọi")
                                            .large()
                                            .label("Mọi thành viên, kể cả bằng liên kết mời"),
                                    )
                                    .child(
                                        Radio::new("Chỉ").large().label(
                                            "Chỉ chủ kênh và điều hành viên, tắt liên kết mời",
                                        ),
                                    )
                                    .on_click(cx.listener(|s, at: &usize, _, cx| {
                                        s.mode = [JoinMode::PublicLink, JoinMode::Private][*at];
                                        cx.notify()
                                    })),
                            ),
                    ),
            ))
            .child(kept(
                "keep-save",
                &scroll,
                false,
                row()
                    .gap(px(M))
                    .child(
                        button(
                            "save",
                            if working {
                                "Đang lưu…"
                            } else {
                                "Lưu cài đặt"
                            },
                        )
                        .primary()
                        .off(working || !dirty)
                        .on_click(cx.listener(|s, _, w, cx| s.save(w, cx))),
                    )
                    .when(dirty, |d| {
                        d.child(button("drop-changes", "Bỏ thay đổi").on_click(cx.listener(
                            move |s, _, w, cx| {
                                s.workspace.update(cx, |s, cx| {
                                    s.settings.remove(&id);
                                    s.manage(id, Section::General, w, cx)
                                })
                            },
                        )))
                        .child(caption(
                            "Có thay đổi chưa lưu.",
                            LABEL,
                            DIM,
                        ))
                    }),
            ))
            .when(channel.role == Role::Creator, |d| {
                d.child(button("publish", "Cài đặt Khám phá").on_click(cx.listener(move |s, _, w, cx| {
                    s.workspace.update(cx, |s, cx| s.discover(format!("channels/{id}/discovery"), 0, w, cx))
                }))).child(kept(
                    "keep-delete",
                    &scroll,
                    false,
                    col()
                        .gap(px(S))
                        .items_start()
                        .pt(px(XL))
                        .border_t_1()
                        .border_color(rgb(LINE))
                        .child(heading("Xóa kênh", LABEL, 3))
                        .child(text(
                            "Mọi phòng và tin nhắn sẽ mất với tất cả thành viên.",
                            LABEL,
                            DIM,
                        ))
                        .child(
                            button("delete", "Xóa kênh…")
                                .icon(icon(IconName::Trash))
                                .on_click(cx.listener(move |s, _, w, cx| {
                                    let name = name.clone();
                                    s.workspace
                                        .update(cx, |s, cx| s.delete_channel(id, name, w, cx))
                                })),
                        ),
                ))
            })
    }
}

impl Workspace {
    pub fn unsaved(&self, channel: Id, cx: &mut Context<Self>) -> bool {
        let Some((data, form)) = self.data.clone().zip(self.settings.get(&channel)) else {
            return false;
        };
        form.update(cx, |form, cx| form.edited(&data, cx))
    }

    pub fn forget_settings(&mut self, cx: &mut Context<Self>) {
        let Some(data) = self.data.clone() else {
            return;
        };
        let forms = std::mem::take(&mut self.settings);
        let workspace = cx.weak_entity();
        cx.defer(move |cx| {
            let kept = forms
                .into_iter()
                .filter(|(_, form)| form.update(cx, |form, cx| form.edited(&data, cx)))
                .collect();
            workspace.update(cx, |s, _| s.settings = kept).ok();
        })
    }

    pub fn manage(
        &mut self,
        channel: Id,
        section: Section,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(data) = self.data.clone() else {
            return;
        };
        let Some(data) = data.channel(channel).filter(|data| data.role.manages()) else {
            return;
        };
        if !self.settings.contains_key(&channel) {
            let name = data.channel_name.clone();
            let about = data.description.clone().unwrap_or_default();
            let mode = data.join_mode;
            let settings = form(cx, |workspace, cx| {
                let name = cx.new(|cx| limited(NAME, false, w, cx).default_value(name));
                cx.subscribe_in(&name, w, |s: &mut Settings, _, e: &InputEvent, w, cx| {
                    match e {
                        InputEvent::PressEnter { .. } => s.save(w, cx),
                        InputEvent::Change => s.error = None,
                        _ => return,
                    }
                    cx.notify()
                })
                .detach();
                let about = cx.new(|cx| {
                    TextareaState::new(w, cx)
                        .auto_grow(3, 8)
                        .default_value(about)
                });
                cx.observe(&about, |_, _, cx| cx.notify()).detach();
                Settings {
                    workspace,
                    channel,
                    name,
                    about,
                    mode,
                    picked: None,
                    error: None,
                    wrong: None,
                }
            });
            self.settings.insert(channel, settings);
        }
        self.problem = None;
        self.open(Place::Manage(channel, section), w, cx)
    }

    fn delete_channel(
        &mut self,
        channel: Id,
        name: String,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let prompt = Prompt {
            warning: "Mọi phòng và tin nhắn sẽ mất với tất cả thành viên. Không thể hoàn tác.",
            label: "Nhập tên kênh để xác nhận",
            value: String::new(),
            confirm: "Xóa kênh",
            exact: Some(name.clone()),
            blank: false,
        };
        let title = format!("Xóa kênh {name}?");
        let run = move |s: &mut Self, name: String, w: &mut Window, cx: &mut Context<Self>| {
            let path = format!("channels/{channel}");
            s.call(Method::DELETE, path, None, w, cx, move |s, _, w, cx| {
                s.finish(format!("Đã xóa kênh {name}."), w, cx)
            })
        };
        self.prompt(title, prompt, run, w, cx)
    }

    pub fn leave(&mut self, channel: &Channel, w: &mut Window, cx: &mut Context<Self>) {
        let name = channel.channel_name.clone();
        let id = channel.channel_id;
        if channel.role == Role::Creator {
            if channel.members.len() > 1 {
                return self.heirs(channel, w, cx);
            }
            return self.ask(
                format!("Rời kênh {name}?"),
                vec!["Bạn là người duy nhất trong kênh. Nếu không dùng nữa, bạn có thể xóa kênh."],
                "Xóa kênh…",
                move |s, w, cx| {
                    gpui_component::WindowExt::close_dialog(w, cx);
                    s.delete_channel(id, name.clone(), w, cx)
                },
                w,
                cx,
            );
        }
        let path = format!("channels/{}/members/me", channel.channel_id);
        self.ask(
            format!("Rời kênh {name}?"),
            vec![
                "Bạn sẽ không xem được các phòng và tin nhắn của kênh nữa.",
                "Muốn quay lại, bạn cần được mời hoặc có liên kết mời.",
            ],
            "Rời kênh",
            move |s, w, cx| {
                let name = name.clone();
                s.call(
                    Method::DELETE,
                    path.clone(),
                    None,
                    w,
                    cx,
                    move |s, _, w, cx| s.finish(format!("Đã rời kênh {name}."), w, cx),
                )
            },
            w,
            cx,
        )
    }

    pub fn manage_page(
        &self,
        data: &Snapshot,
        channel: &Channel,
        section: Section,
        cx: &mut Context<Self>,
    ) -> Div {
        let id = channel.channel_id;
        let tabs = [
            (Section::General, "Chung"),
            (Section::Rooms, "Phòng"),
            (Section::Members, "Thành viên"),
        ]
        .map(|(target, label)| {
            let selected = target == section;
            Button::new(label)
                .ghost()
                .large()
                .h(px(AIR))
                .selected(selected)
                .label(label)
                .accessibility_label(if selected {
                    format!("{label}, đang mở")
                } else {
                    label.to_owned()
                })
                .on_click(cx.listener(move |s, _, w, cx| s.manage(id, target, w, cx)))
        });
        let body = match section {
            Section::General => div().children(self.settings.get(&id).cloned()),
            Section::Rooms => self.rooms_page(data, channel, cx),
            Section::Members => self.members_page(data, channel, cx),
        };
        col()
            .size_full()
            .child(
                title_bar(GUTTER)
                    .child(heading("Cài đặt kênh", TITLE, 1).flex_1())
                    .children(tabs)
                    .child(
                        tool("close-settings", IconName::X, "Đóng cài đặt kênh").on_click(
                            cx.listener(move |s, _, w, cx| s.open(Place::Channel(id), w, cx)),
                        ),
                    ),
            )
            .child(
                pane(
                    &self.page_scroll,
                    div()
                        .id("manage")
                        .size_full()
                        .px(px(GUTTER))
                        .py(px(PAD))
                        .child(
                            col()
                                .max_w(px(REGISTER))
                                .gap(px(L))
                                .children(self.problem.clone().map(alert))
                                .child(body),
                        ),
                )
                .flex_1(),
            )
    }
}
