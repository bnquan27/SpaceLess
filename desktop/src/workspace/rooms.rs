use std::collections::BTreeSet;

use axum::http::Method;
use gpui::{Anchor, Context, Div, Entity, ScrollHandle, Window, div, prelude::*, px};
use gpui_component::{
    Disableable, Sizable,
    button::{Button, ButtonVariants},
    input::{Input, InputEvent, InputState},
    live_region::LiveRegion,
    radio::{Radio, RadioGroup},
    tooltip::Tooltip,
};
use gpui_kit_assets::IconName;
use serde_json::{Map, Value, json};

use super::{Workspace, act::*, parts::*, people::line};
use crate::{
    design::*,
    edit,
    model::{Category, Channel, Id, Role, Room, RoomKind, Snapshot, matches},
    password_form::{alert, limited},
};

fn shifted<T: Copy + PartialEq>(
    list: &[T],
    item: T,
    up: bool,
    beside: impl Fn(T) -> bool,
) -> Option<Vec<T>> {
    let from = list.iter().position(|other| *other == item)?;
    let to = if up {
        list[..from].iter().rposition(|other| beside(*other))?
    } else {
        from + 1 + list[from + 1..].iter().position(|other| beside(*other))?
    };
    let mut list = list.to_vec();
    list.swap(from, to);
    Some(list)
}

fn categories(data: &Snapshot, channel: Id) -> Vec<&Category> {
    data.categories
        .iter()
        .filter(|category| category.channel_id == channel)
        .collect()
}

fn grouped(data: &Snapshot, channel: Id, category: Option<Id>) -> Vec<&Room> {
    data.rooms
        .iter()
        .filter(|room| room.channel_id == Some(channel) && room.category_id == category)
        .collect()
}

impl Workspace {
    fn order_room(
        &mut self,
        channel: Id,
        room: Id,
        up: bool,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(data) = self.data.clone() else {
            return;
        };
        let groups: Vec<_> = std::iter::once(None)
            .chain(
                categories(&data, channel)
                    .iter()
                    .map(|category| Some(category.category_id)),
            )
            .map(|category| {
                let ids: Vec<_> = grouped(&data, channel, category)
                    .iter()
                    .map(|room| room.room_id)
                    .collect();
                let kind = |id| data.room(id).map(|room| room.kind);
                let beside = |other| category.is_some() || kind(other) == kind(room);
                let ids = shifted(&ids, room, up, beside).unwrap_or(ids);
                json!({ "category_id": category, "room_ids": ids })
            })
            .collect();
        let path = format!("channels/{channel}/rooms/order");
        let body = json!({ "groups": groups });
        self.call(Method::PUT, path, Some(body), w, cx, |_, _, _, _| {})
    }

    fn order_category(
        &mut self,
        channel: Id,
        category: Id,
        up: bool,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(data) = self.data.clone() else {
            return;
        };
        let ids: Vec<_> = categories(&data, channel)
            .iter()
            .map(|category| category.category_id)
            .collect();
        let Some(ids) = shifted(&ids, category, up, |_| true) else {
            return;
        };
        let path = format!("channels/{channel}/categories/order");
        let body = json!({ "category_ids": ids });
        self.call(Method::PUT, path, Some(body), w, cx, |_, _, _, _| {})
    }

    fn add_category(&mut self, channel: Id, w: &mut Window, cx: &mut Context<Self>) {
        let prompt = Prompt {
            warning: "",
            label: "Tên danh mục",
            value: String::new(),
            confirm: "Tạo danh mục",
            exact: None,
            blank: false,
        };
        let run = move |s: &mut Self, name: String, w: &mut Window, cx: &mut Context<Self>| {
            let path = format!("channels/{channel}/categories");
            let body = json!({ "category_name": name });
            s.call(Method::POST, path, Some(body), w, cx, move |s, _, w, cx| {
                s.finish(format!("Đã tạo danh mục {name}."), w, cx)
            })
        };
        self.prompt("Tạo danh mục", prompt, run, w, cx)
    }

    fn rename_category(&mut self, category: &Category, w: &mut Window, cx: &mut Context<Self>) {
        let path = format!(
            "channels/{}/categories/{}",
            category.channel_id, category.category_id
        );
        let prompt = Prompt {
            warning: "",
            label: "Tên danh mục",
            value: category.category_name.clone(),
            confirm: "Lưu tên",
            exact: None,
            blank: false,
        };
        let run = move |s: &mut Self, name: String, w: &mut Window, cx: &mut Context<Self>| {
            let body = json!({ "category_name": name });
            s.call(
                Method::PATCH,
                path.clone(),
                Some(body),
                w,
                cx,
                |s, _, w, cx| s.finish("Đã đổi tên danh mục.".into(), w, cx),
            )
        };
        self.prompt("Đổi tên danh mục", prompt, run, w, cx)
    }

    fn delete_category(&mut self, category: &Category, w: &mut Window, cx: &mut Context<Self>) {
        let id = Some(category.category_id);
        let full = self
            .data
            .iter()
            .any(|data| data.rooms.iter().any(|room| room.category_id == id));
        let path = format!(
            "channels/{}/categories/{}",
            category.channel_id, category.category_id
        );
        self.ask(
            format!("Xóa danh mục {}?", category.category_name),
            vec![match full {
                true => "Các phòng bên trong vẫn còn và chuyển ra ngoài danh mục.",
                false => "Danh mục này không có phòng nào.",
            }],
            "Xóa danh mục",
            move |s, w, cx| {
                s.call(Method::DELETE, path.clone(), None, w, cx, |s, _, w, cx| {
                    s.finish("Đã xóa danh mục.".into(), w, cx)
                })
            },
            w,
            cx,
        )
    }

    fn delete_room(&mut self, channel: Id, room: &Room, w: &mut Window, cx: &mut Context<Self>) {
        let path = format!("channels/{channel}/rooms/{}", room.room_id);
        self.ask(
            format!("Xóa phòng {}?", room.room_name),
            vec![
                if room.kind == RoomKind::Voice {
                    "Người đang thoại sẽ rời phòng."
                } else {
                    "Mọi người sẽ không còn xem được tin nhắn trong phòng."
                },
                "Không thể hoàn tác.",
            ],
            "Xóa phòng",
            move |s, w, cx| {
                s.call(Method::DELETE, path.clone(), None, w, cx, |s, _, w, cx| {
                    s.finish("Đã xóa phòng.".into(), w, cx)
                })
            },
            w,
            cx,
        )
    }

    pub fn rooms_page(&self, data: &Snapshot, channel: &Channel, cx: &mut Context<Self>) -> Div {
        let id = channel.channel_id;
        let working = self.working;
        let list = categories(data, id);
        let count = list.len();
        let action = |key: &'static str, label: &'static str, image| {
            Button::new(key)
                .large()
                .h(px(TARGET))
                .icon(icon(image))
                .label(label)
        };
        let move_tools = |key: u64, kind: &str, name: &str, at: usize, count: usize| {
            [
                (IconName::ArrowUp, "lên", at > 0),
                (IconName::ArrowDown, "xuống", at + 1 < count),
            ]
            .map(|(image, way, possible)| {
                tool(
                    gpui::SharedString::from(format!("{way}-{key}")),
                    image,
                    format!("Chuyển {kind} {name} {way}"),
                )
                .disabled(working || !possible)
            })
        };
        let rows = |category: Option<Id>, kind: Option<RoomKind>, cx: &mut Context<Self>| {
            let mut rooms = grouped(data, id, category);
            rooms.retain(|room| kind.is_none_or(|kind| room.kind == kind));
            let count = rooms.len();
            let rows: Vec<_> = rooms
                .into_iter()
                .enumerate()
                .map(|(at, room)| {
                    let target = room.room_id;
                    let (edited, removed) = (room.clone(), room.clone());
                    let [up, down] = move_tools(target.0, "phòng", &room.room_name, at, count);
                    let row = line(
                        ("room-row", target.0),
                        format!(
                            "{}{}",
                            room.room_name,
                            if room.is_private { ", riêng tư" } else { "" }
                        ),
                    )
                    .child(icon(if room.kind == RoomKind::Voice {
                        IconName::Volume2
                    } else {
                        IconName::Hash
                    }))
                    .child(clipped(room.room_name.clone(), LABEL, INK).flex_1())
                    .when(room.is_private, |d| {
                        d.child(
                            div()
                                .id(("private", target.0))
                                .tooltip(|w, cx| Tooltip::new("Phòng riêng tư").build(w, cx))
                                .child(icon(IconName::Lock).size(px(LABEL))),
                        )
                    })
                    .child(up.on_click(
                        cx.listener(move |s, _, w, cx| s.order_room(id, target, true, w, cx)),
                    ))
                    .child(down.on_click(
                        cx.listener(move |s, _, w, cx| s.order_room(id, target, false, w, cx)),
                    ))
                    .child(
                        tool(
                            ("edit", target.0),
                            IconName::Pencil,
                            format!("Sửa phòng {}", room.room_name),
                        )
                        .on_click(cx.listener(move |s, _, w, cx| {
                            s.room_form(id, Some(edited.clone()), w, cx)
                        })),
                    )
                    .child(
                        tool(
                            ("delete", target.0),
                            IconName::Trash,
                            format!("Xóa phòng {}", room.room_name),
                        )
                        .on_click(
                            cx.listener(move |s, _, w, cx| s.delete_room(id, &removed, w, cx)),
                        ),
                    );
                    kept(("keep", target.0), &self.page_scroll, false, row)
                })
                .collect();
            let empty = rows.is_empty();
            col()
                .id(category.map_or(kind.map_or(0, |kind| kind as u64), |id| id.0))
                .role(gpui::Role::List)
                .aria_label("Phòng")
                .when(empty, |d| {
                    d.child(line("none", "Chưa có phòng").child(caption(
                        "Chưa có phòng.",
                        LABEL,
                        DIM,
                    )))
                })
                .children(rows)
        };
        col()
            .gap(px(GUTTER))
            .child(
                row()
                    .gap(px(S))
                    .child(
                        action("new-room", "Tạo phòng", IconName::Plus)
                            .primary()
                            .on_click(cx.listener(move |s, _, w, cx| s.room_form(id, None, w, cx))),
                    )
                    .child(
                        action("new-category", "Tạo danh mục", IconName::FolderPlus)
                            .on_click(cx.listener(move |s, _, w, cx| s.add_category(id, w, cx))),
                    ),
            )
            .children(
                [
                    ("Phòng chữ", RoomKind::Text),
                    ("Phòng thoại", RoomKind::Voice),
                ]
                .map(|(title, kind)| {
                    col().child(heading(title, LABEL, 3).pb(px(XS))).child(rows(
                        None,
                        Some(kind),
                        cx,
                    ))
                }),
            )
            .children(list.into_iter().enumerate().map(|(at, category)| {
                let target = category.category_id;
                let (renamed, removed) = (category.clone(), category.clone());
                let [up, down] =
                    move_tools(target.0, "danh mục", &category.category_name, at, count);
                col()
                    .child(kept(
                        ("keep", target.0),
                        &self.page_scroll,
                        false,
                        row()
                            .w_full()
                            .gap(px(M))
                            .child(
                                clipped(category.category_name.clone(), LABEL, INK)
                                    .flex_1()
                                    .font_weight(gpui::FontWeight::SEMIBOLD)
                                    .id(("category", target.0))
                                    .role(gpui::Role::Heading)
                                    .aria_level(3)
                                    .aria_label(category.category_name.clone()),
                            )
                            .child(up.on_click(cx.listener(move |s, _, w, cx| {
                                s.order_category(id, target, true, w, cx)
                            })))
                            .child(down.on_click(cx.listener(move |s, _, w, cx| {
                                s.order_category(id, target, false, w, cx)
                            })))
                            .child(
                                tool(
                                    ("rename", target.0),
                                    IconName::Pencil,
                                    format!("Đổi tên danh mục {}", category.category_name),
                                )
                                .on_click(cx.listener(
                                    move |s, _, w, cx| s.rename_category(&renamed, w, cx),
                                )),
                            )
                            .child(
                                tool(
                                    ("drop", target.0),
                                    IconName::Trash,
                                    format!("Xóa danh mục {}", category.category_name),
                                )
                                .on_click(cx.listener(
                                    move |s, _, w, cx| s.delete_category(&removed, w, cx),
                                )),
                            ),
                    ))
                    .child(rows(Some(target), None, cx))
            }))
    }

    pub fn room_form(
        &mut self,
        channel: Id,
        room: Option<Room>,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let title = match &room {
            Some(room) => format!("Sửa phòng {}", room.room_name),
            None => "Tạo phòng".to_owned(),
        };
        let view = form(cx, |workspace, cx| {
            let name = room.as_ref().map(|room| room.room_name.clone());
            let state =
                cx.new(|cx| limited(NAME, false, w, cx).default_value(name.unwrap_or_default()));
            cx.subscribe_in(&state, w, |s: &mut RoomForm, _, e: &InputEvent, w, cx| {
                match e {
                    InputEvent::PressEnter { .. } => s.submit(w, cx),
                    InputEvent::Change => s.error = None,
                    _ => return,
                }
                cx.notify()
            })
            .detach();
            let filter = cx.new(|cx| InputState::new(w, cx).placeholder("Lọc theo tên"));
            cx.observe(&filter, |_, _, cx| cx.notify()).detach();
            RoomForm {
                workspace,
                channel,
                state,
                kind: room.as_ref().map_or(RoomKind::Text, |room| room.kind),
                private: room.as_ref().is_some_and(|room| room.is_private),
                category: room.as_ref().and_then(|room| room.category_id),
                replace: !room.as_ref().is_some_and(|room| room.is_private),
                room,
                access: Access::default(),
                error: None,
                filter,
                scroll: ScrollHandle::new(),
                sure: false,
            }
        });
        let state = view.read(cx).state.clone();
        self.dialog(title, view.into(), w, cx);
        begin(&state, w, cx)
    }
}

const FIXED: f32 = 240.;
const ALERT: f32 = 60.;

#[derive(Default)]
struct Access {
    members: BTreeSet<Id>,
    hosts: BTreeSet<Id>,
    denied: BTreeSet<Id>,
}

struct RoomForm {
    workspace: Entity<Workspace>,
    channel: Id,
    room: Option<Room>,
    state: Entity<InputState>,
    kind: RoomKind,
    private: bool,
    category: Option<Id>,
    replace: bool,
    access: Access,
    error: Option<String>,
    filter: Entity<InputState>,
    scroll: ScrollHandle,
    sure: bool,
}

fn set(list: &mut BTreeSet<Id>, id: Id, on: bool) {
    if on {
        list.insert(id);
    } else {
        list.remove(&id);
    }
}

fn changes(
    room: &Room,
    name: &str,
    category: Option<Id>,
    private: bool,
    access: Option<&Access>,
    creator: bool,
) -> Map<String, Value> {
    let mut body = Map::new();
    if name != room.room_name {
        body.insert("room_name".into(), json!(name));
    }
    if category != room.category_id {
        body.insert("category_id".into(), json!(category));
    }
    if private != room.is_private {
        body.insert("is_private".into(), json!(private));
    }
    if let Some(access) = access.filter(|_| private) {
        body.insert("member_ids".into(), json!(access.members));
        body.insert("room_mod_ids".into(), json!(access.hosts));
        if creator {
            body.insert("denied_moderator_ids".into(), json!(access.denied));
        }
    }
    body
}

impl RoomForm {
    fn submit(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if self.workspace.read(cx).working {
            return;
        }
        let name = self.state.read(cx).value().trim().to_owned();
        if name.is_empty() {
            self.error = Some("Nhập tên phòng.".into());
            cx.notify();
            return self.state.update(cx, |state, cx| state.focus(w, cx));
        }
        let choices = self
            .workspace
            .read(cx)
            .data
            .as_ref()
            .and_then(|data| data.channel(self.channel))
            .is_some_and(|channel| channel.members.iter().any(|m| m.role == Role::Member));
        let empty = choices && self.private && self.replace && self.access.members.is_empty();
        if empty && !self.sure {
            self.sure = true;
            return cx.notify();
        }
        let id = self.channel;
        let creator = self.creator(cx);
        let Some(room) = &self.room else {
            let members = if self.private {
                self.access.members.clone()
            } else {
                BTreeSet::new()
            };
            let body = json!({
                "room_name": name, "type": self.kind, "is_private": self.private,
                "category_id": self.category, "member_ids": members,
            });
            let path = format!("channels/{id}/rooms");
            return self.workspace.update(cx, |s, cx| {
                s.call(Method::POST, path, Some(body), w, cx, move |s, _, w, cx| {
                    s.finish(format!("Đã tạo phòng {name}."), w, cx)
                })
            });
        };
        let access = self.replace.then_some(&self.access);
        let body = changes(room, &name, self.category, self.private, access, creator);
        let path = format!("channels/{id}/rooms/{}", room.room_id);
        self.workspace.update(cx, |s, cx| {
            if body.is_empty() {
                return gpui_component::WindowExt::close_dialog(w, cx);
            }
            let body = Some(Value::Object(body));
            s.call(Method::PATCH, path, body, w, cx, move |s, _, w, cx| {
                s.finish(format!("Đã lưu phòng {name}."), w, cx)
            })
        })
    }

    fn creator(&self, cx: &Context<Self>) -> bool {
        let data = self.workspace.read(cx).data.as_ref();
        data.and_then(|data| data.channel(self.channel))
            .is_some_and(|channel| channel.role == Role::Creator)
    }

    fn people(&self, channel: &Channel, working: bool, cx: &mut Context<Self>) -> Div {
        let creator = channel.role == Role::Creator;
        let editing = self.room.is_some();
        let listed: Vec<_> = channel
            .members
            .iter()
            .filter(|member| {
                member.role == Role::Member
                    || (creator && editing && member.role == Role::Moderator)
            })
            .collect();
        let total = listed
            .iter()
            .filter(|member| member.role == Role::Member)
            .count();
        let picked = self.access.members.len();
        let empty = listed.is_empty();
        let query = self.filter.read(cx).value();
        let part = |id: &'static str, d: Div| kept(id, &self.scroll, false, d);
        let (hosts, members): (Vec<_>, Vec<_>) = listed
            .into_iter()
            .filter(|member| matches(&query, &member.person.full_name))
            .partition(|member| member.role == Role::Moderator);
        let none = hosts.is_empty() && members.is_empty() && !empty;
        let mut person = |member: &crate::model::Member| {
            let id = member.person.user_id;
            let name = member.person.full_name.clone();
            let allowed = self.access.members.contains(&id);
            let row = line(("person", id.0), name.clone())
                .child(clipped(name.clone(), LABEL, INK).flex_1())
                .map(|d| {
                    if member.role == Role::Moderator {
                        return d.child(
                            tick(("deny", id.0), "Chặn khỏi phòng")
                                .accessibility_label(format!("Chặn {name} khỏi phòng"))
                                .checked(self.access.denied.contains(&id))
                                .disabled(working)
                                .on_click(cx.listener(move |s, on: &bool, _, cx| {
                                    set(&mut s.access.denied, id, *on);
                                    cx.notify()
                                })),
                        );
                    }
                    d.when(editing && allowed, |d| {
                        d.child(
                            tick(("host", id.0), "Điều hành phòng")
                                .accessibility_label(format!("Cho {name} điều hành phòng"))
                                .checked(self.access.hosts.contains(&id))
                                .disabled(working)
                                .on_click(cx.listener(move |s, on: &bool, _, cx| {
                                    set(&mut s.access.hosts, id, *on);
                                    cx.notify()
                                })),
                        )
                    })
                    .child(
                        tick(("allow", id.0), "Được vào")
                            .accessibility_label(format!("Cho {name} vào phòng"))
                            .checked(allowed)
                            .disabled(working)
                            .on_click(cx.listener(move |s, on: &bool, _, cx| {
                                set(&mut s.access.members, id, *on);
                                s.sure = false;
                                if !on {
                                    s.access.hosts.remove(&id);
                                }
                                cx.notify()
                            })),
                    )
                });
            kept(("keep", id.0), &self.scroll, false, row)
        };
        let members: Vec<_> = members.into_iter().map(&mut person).collect();
        let hosts: Vec<_> = hosts.into_iter().map(person).collect();
        col()
            .gap(px(S))
            .child(text(
                if empty {
                    "Kênh chưa có thành viên khác để chọn. Chủ kênh và điều hành viên luôn vào được."
                } else {
                    "Chủ kênh và điều hành viên luôn vào được. Thành viên chỉ vào được khi bạn chọn."
                },
                SMALL,
                DIM,
            ))
            .when(!empty, |d| {
                d.child(part(
                    "part-filter",
                    row()
                        .gap(px(M))
                        .child(
                            div().flex_1().child(edit::field(
                                &self.filter,
                                Input::new(&self.filter)
                                    .prefix(icon(IconName::Search))
                                    .aria_label("Lọc thành viên theo tên"),
                            )),
                        )
                        .when(total > 0, |d| {
                            d.child(
                                LiveRegion::new("picked", format!("Đã chọn {picked}/{total}"))
                                    .text_size(px(LABEL)),
                            )
                        }),
                ))
                .child(
                    div()
                        .id("people")
                        .when(none, |d| {
                            d.child(text("Không có ai khớp tên này.", LABEL, DIM).py(px(M)))
                        })
                        .when(!hosts.is_empty(), |d| {
                            d.child(
                                heading("Điều hành viên, luôn vào được nếu không bị chặn", SMALL, 3)
                                    .pt(px(S)),
                            )
                            .children(hosts)
                            .when(!members.is_empty(), |d| {
                                d.child(heading("Thành viên", SMALL, 3).pt(px(L)))
                            })
                        })
                        .children(members),
                )
            })
    }
}

impl Render for RoomForm {
    fn render(&mut self, w: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let workspace = self.workspace.clone();
        let (data, working) = {
            let workspace = workspace.read(cx);
            (workspace.data.clone(), workspace.working)
        };
        let label =
            |text: &'static str| caption(text, LABEL, INK).font_weight(gpui::FontWeight::SEMIBOLD);
        let names: Vec<_> = data
            .iter()
            .flat_map(|data| categories(data, self.channel))
            .map(|category| (category.category_id, category.category_name.clone()))
            .collect();
        let shown = names
            .iter()
            .find(|(id, _)| Some(*id) == self.category)
            .map_or("Ngoài danh mục".to_owned(), |(_, name)| name.clone());
        let this = cx.entity().downgrade();
        let chosen = self.category;
        let category = opens(
            Button::new("category")
                .large()
                .h(px(AIR))
                .off(working)
                .child(
                    row()
                        .gap(px(S))
                        .child(shown.clone())
                        .child(icon(IconName::ChevronDown)),
                )
                .accessibility_label(format!("Danh mục: {shown}")),
            Anchor::TopLeft,
            move |menu, _, _| {
                let pick = |id: Option<Id>, name: String| {
                    let this = this.clone();
                    choice(name, None).checked(id == chosen).then(move |_, cx| {
                        this.update(cx, |s, cx| {
                            s.category = id;
                            cx.notify()
                        })
                        .ok();
                    })
                };
                names.iter().fold(
                    menu.item(pick(None, "Ngoài danh mục".into())),
                    |menu, (id, name)| menu.item(pick(Some(*id), name.clone())),
                )
            },
        );
        let locked = self.room.as_ref().is_some_and(|room| room.is_private);
        let people = data
            .as_ref()
            .and_then(|data| data.channel(self.channel))
            .filter(|_| self.private && self.replace)
            .map(|channel| self.people(channel, working, cx));
        let part = |id: &'static str, d: Div| kept(id, &self.scroll, false, d);
        let kinds = self.room.is_none().then(|| {
            let kinds = RadioGroup::horizontal("kind")
                .selected_index(Some((self.kind == RoomKind::Voice) as usize))
                .disabled(working)
                .child(Radio::new("Phòng chữ").large().label("Phòng chữ"))
                .child(Radio::new("Phòng thoại").large().label("Phòng thoại"))
                .on_click(cx.listener(|s, at: &usize, _, cx| {
                    s.kind = [RoomKind::Text, RoomKind::Voice][*at];
                    cx.notify()
                }));
            part(
                "part-kind",
                col().gap(px(S)).child(label("Loại phòng")).child(
                    div()
                        .id("kinds")
                        .role(gpui::Role::Group)
                        .aria_label("Loại phòng")
                        .child(kinds),
                ),
            )
        });
        let private = tick(
            "private",
            "Phòng riêng tư, chỉ người được chọn mới vào được",
        )
        .checked(self.private)
        .disabled(working)
        .on_click(cx.listener(|s, on: &bool, _, cx| {
            (s.private, s.sure) = (*on, false);
            cx.notify()
        }));
        let replace = tick("replace", "Chọn lại từ đầu, thay toàn bộ danh sách cũ")
            .checked(self.replace)
            .disabled(working)
            .on_click(cx.listener(|s, on: &bool, _, cx| {
                (s.replace, s.sure) = (*on, false);
                cx.notify()
            }));
        let name = field(
            &self.state,
            "Tên phòng",
            full(&self.state, cx),
            self.error.clone(),
            working,
        );
        let alerts = self.sure as u8 + workspace.read(cx).problem.is_some() as u8;
        let tall = w.viewport_size().height - px(FIXED + ALERT * alerts as f32);
        col()
            .font_family(FONT)
            .gap(px(M))
            .child(pane(
                &self.scroll,
                col()
                    .id("room")
                    .max_h(tall.max(px(CHOICE)))
                    .gap(px(M))
                    .p(px(XS))
                    .pr(px(L))
                    .child(part("part-name", name))
                    .children(kinds)
                    .child(part(
                        "part-category",
                        row()
                            .justify_between()
                            .child(label("Danh mục"))
                            .child(category),
                    ))
                    .child(part("part-private", div().child(private)))
                    .when(self.private && locked, |d| {
                        d.child(text(
                            "Ứng dụng không xem được danh sách hiện tại. Nếu không chọn lại, danh sách giữ nguyên.",
                            SMALL,
                            DIM,
                        ))
                        .child(part("part-replace", div().child(replace)))
                    })
                    .children(people),
            ))
            .when(self.sure, |d| {
                d.child(alert(
                    "Bạn chưa chọn ai. Chỉ chủ kênh và điều hành viên sẽ vào được phòng.".into(),
                ))
            })
            .child(footer(
                workspace.read(cx),
                "Hủy",
                confirm(
                    match (self.sure, self.room.is_some()) {
                        (true, true) => "Vẫn lưu phòng",
                        (true, false) => "Vẫn tạo phòng",
                        (false, true) => "Lưu phòng",
                        (false, false) => "Tạo phòng",
                    },
                    working,
                )
                .on_click(cx.listener(|s, _, w, cx| s.submit(w, cx))),
            ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn items_move_one_place_inside_the_list() {
        let any = |_| true;
        assert_eq!(shifted(&[1, 2, 3], 2, true, any), Some(vec![2, 1, 3]));
        assert_eq!(shifted(&[1, 2, 3], 2, false, any), Some(vec![1, 3, 2]));
        assert_eq!(shifted(&[1, 2, 3], 1, true, any), None);
        assert_eq!(shifted(&[1, 2, 3], 3, false, any), None);
        assert_eq!(shifted(&[1], 9, true, any), None);
        let odd = |item| item % 2 == 1;
        assert_eq!(shifted(&[1, 2, 3, 4], 3, true, odd), Some(vec![3, 2, 1, 4]));
        assert_eq!(shifted(&[1, 2, 3, 4], 3, false, odd), None);
    }

    #[test]
    fn saving_a_room_sends_only_what_changed() {
        let room: Room = serde_json::from_value(json!({
            "room_id": "1", "channel_id": "2", "category_id": "3", "room_name": "chung",
            "type": "TEXT", "is_private": true, "is_read_only": false,
            "last_message_sequence": "0", "last_read_sequence": "0", "unread_count": 0
        }))
        .unwrap();
        let access = Access {
            members: [Id(5)].into(),
            hosts: [Id(5)].into(),
            denied: [Id(6)].into(),
        };
        let send = |name, category, private, access, creator| {
            Value::Object(changes(&room, name, category, private, access, creator))
        };
        assert_eq!(send("chung", Some(Id(3)), true, None, true), json!({}));
        assert_eq!(
            send("mới", None, true, None, true),
            json!({"room_name": "mới", "category_id": null})
        );
        assert_eq!(
            send("chung", Some(Id(3)), false, Some(&access), true),
            json!({"is_private": false})
        );
        assert_eq!(
            send("chung", Some(Id(3)), true, Some(&access), false),
            json!({"member_ids": ["5"], "room_mod_ids": ["5"]})
        );
        assert_eq!(
            send("chung", Some(Id(3)), true, Some(&access), true)["denied_moderator_ids"],
            json!(["6"])
        );
    }
}
