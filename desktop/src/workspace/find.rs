use axum::http::Method;
use gpui::{Context, Entity, ScrollHandle, WeakEntity, Window, div, prelude::*, px};
use gpui_component::{
    Sizable, WindowExt,
    button::{Button, ButtonVariants},
    input::{Input, InputEvent, InputState},
    live_region::LiveRegion,
};
use gpui_kit_assets::IconName;
use serde::Deserialize;

use super::{Place, Workspace, act::Prompt, parts::*};
use crate::{
    design::*,
    edit,
    model::{Id, Person, RoomKind, Snapshot, matches},
};

const SHORTCUTS: [(&str, &str); 15] = [
    ("", "Đọc và tìm"),
    ("Ctrl+K", "Tìm kênh, phòng hoặc bạn bè"),
    ("Ctrl+F", "Tìm tin, ảnh và tệp trong phòng"),
    (
        "F3, Shift+F3",
        "F3 tới tin cũ hơn, Shift+F3 tới tin mới hơn",
    ),
    ("F6", "Đọc tin, dùng ↑ ↓ để chuyển tin"),
    ("Chuột phải", "Mở Thao tác trên tin nhắn"),
    ("Enter khi đọc", "Mở menu thao tác của tin đang chọn"),
    ("Esc", "Đóng bảng hoặc về bản nháp"),
    ("", "Soạn tin"),
    ("Enter", "Gửi tin nhắn khi đang soạn"),
    ("Shift+Enter", "Xuống dòng mà chưa gửi"),
    ("Esc khi sửa", "Hủy sửa, về vị trí trước khi sửa"),
    ("", "Cuộc gọi"),
    ("Ctrl+Shift+M", "Bật hoặc tắt mic khi gọi"),
    ("Ctrl+Shift+L", "Rời phòng thoại"),
];

#[derive(Clone, Copy)]
enum Goal {
    Place(Place),
    Person(Id),
}

struct Target {
    goal: Goal,
    image: IconName,
    name: String,
    detail: String,
}

struct Find {
    workspace: WeakEntity<Workspace>,
    query: Entity<InputState>,
    targets: Vec<Target>,
    selected: usize,
    scroll: ScrollHandle,
}

#[derive(Deserialize)]
struct Search {
    items: Vec<Person>,
}

impl Workspace {
    pub fn find_friend(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.prompt(
            "Tìm bạn",
            Prompt {
                warning: "Nhập đúng tên đăng nhập của người bạn muốn kết bạn, ví dụ @bao.an.",
                label: "Tên đăng nhập",
                value: String::new(),
                confirm: "Tìm bạn",
                exact: None,
                blank: false,
            },
            |s, raw, w, cx| {
                let name = raw.strip_prefix('@').unwrap_or(&raw).to_lowercase();
                if name.is_empty() {
                    s.problem = Some("Nhập tên đăng nhập sau dấu @.".into());
                    cx.notify();
                    return;
                }
                if s.data
                    .as_ref()
                    .is_some_and(|data| data.profile.username.to_lowercase() == name)
                {
                    s.problem = Some("Đây là tên của bạn. Hãy nhập tên người khác.".into());
                    cx.notify();
                    return;
                }
                let auth = s.auth.clone();
                let query = url::form_urlencoded::Serializer::new(String::new())
                    .append_pair("q", &name)
                    .append_pair("limit", "50")
                    .finish();
                s.act(
                    false,
                    async move {
                        let found: Search = auth
                            .call(Method::GET, &format!("users/search?{query}"), None)
                            .await?;
                        Ok(found
                            .items
                            .into_iter()
                            .find(|person| person.username.to_lowercase() == name))
                    },
                    w,
                    cx,
                    |s, person, w, cx| {
                        if let Some(person) = person {
                            w.close_dialog(cx);
                            s.profile(person, w, cx);
                        } else {
                            s.problem = Some(
                                "Không tìm thấy tên đăng nhập này. Hãy kiểm tra lại từng ký tự."
                                    .into(),
                            );
                        }
                    },
                )
            },
            w,
            cx,
        )
    }

    fn targets(&self, data: &Snapshot) -> Vec<Target> {
        let channels = data.channels.iter().map(|channel| {
            let id = channel.channel_id;
            Target {
                goal: Goal::Place(Place::Channel(id)),
                image: IconName::LayoutGrid,
                name: channel.channel_name.clone(),
                detail: self
                    .codes
                    .get(&id)
                    .map_or("Kênh".into(), |code| format!("Kênh {code}")),
            }
        });
        let rooms = data.rooms.iter().filter_map(|room| {
            let channel = data.channel(room.channel_id?)?;
            let voice = room.kind == RoomKind::Voice;
            let code = self
                .codes
                .get(&channel.channel_id)
                .map_or(String::new(), |code| format!(" {code}"));
            Some(Target {
                goal: Goal::Place(Place::Room(room.room_id)),
                image: if voice {
                    IconName::Volume2
                } else {
                    IconName::Hash
                },
                name: room.room_name.clone(),
                detail: format!("{}{code}", channel.channel_name),
            })
        });
        let friends = data.friends.iter().map(|person| Target {
            goal: Goal::Person(person.user_id),
            image: IconName::User,
            name: person.full_name.clone(),
            detail: format!("Tin nhắn riêng · @{}", person.username),
        });
        channels.chain(rooms).chain(friends).collect()
    }

    pub fn find(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if w.has_active_dialog(cx) {
            return;
        }
        let Some(data) = &self.data else { return };
        let targets = self.targets(data);
        let workspace = cx.entity().downgrade();
        let view = cx.new(|cx| {
            let query =
                cx.new(|cx| InputState::new(w, cx).placeholder("Tên kênh, phòng hoặc bạn bè"));
            cx.subscribe_in(
                &query,
                w,
                |s: &mut Find, _, e: &InputEvent, w, cx| match e {
                    InputEvent::PressEnter { .. } => s.open(s.selected, w, cx),
                    InputEvent::Change => {
                        s.selected = 0;
                        cx.notify()
                    }
                    _ => {}
                },
            )
            .detach();
            Find {
                workspace,
                query,
                targets,
                selected: 0,
                scroll: ScrollHandle::new(),
            }
        });
        let query = view.read(cx).query.clone();
        self.dialog("Tìm nhanh", view.into(), w, cx);
        query.update(cx, |query, cx| query.focus(w, cx));
    }

    pub fn help(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if w.has_active_dialog(cx) {
            return;
        }
        let view = super::act::form(cx, |workspace, _| Help(workspace));
        self.dialog("Trợ giúp", view.into(), w, cx);
        self.dialog_call = true;
    }
}

fn results<'a>(targets: &'a [Target], query: &str) -> Vec<&'a Target> {
    let term = crate::model::plain(query.trim());
    if term.is_empty() {
        return targets.iter().take(8).collect();
    }
    let mut found: Vec<_> = targets
        .iter()
        .filter(|target| matches(&term, &format!("{} {}", target.name, target.detail)))
        .collect();
    found.sort_by_cached_key(|target| crate::model::plain(&target.name) != term);
    found.truncate(40);
    found
}

#[test]
fn exact_room_precedes_a_channel_matching_both_words() {
    let target = |name: &str| Target {
        goal: Goal::Place(Place::Home),
        image: IconName::Hash,
        name: name.into(),
        detail: String::new(),
    };
    let targets = [target("Nhóm học tối"), target("Học nhóm")];
    assert_eq!(results(&targets, "hoc nhom")[0].name, "Học nhóm");
    assert_eq!(results(&targets, "")[0].name, "Nhóm học tối");
}

impl Find {
    fn found(&self, cx: &Context<Self>) -> Vec<&Target> {
        let query = self.query.read(cx).value();
        results(&self.targets, &query)
    }

    fn open(&mut self, index: usize, w: &mut Window, cx: &mut Context<Self>) {
        let Some(goal) = self.found(cx).get(index).map(|target| target.goal) else {
            return;
        };
        w.close_dialog(cx);
        let open = |s: &mut Workspace, cx: &mut Context<Workspace>| match goal {
            Goal::Place(place) => s.open(place, w, cx),
            Goal::Person(id) => s.message(id, w, cx),
        };
        self.workspace.update(cx, open).ok();
    }
}

impl Render for Find {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let found = self.found(cx);
        let count = found.len();
        let status = if count == 0 {
            "Không tìm thấy. Ô này chỉ tìm theo tên kênh, phòng và bạn bè.".to_owned()
        } else {
            let title = match self.query.read(cx).value().trim().is_empty() {
                true => "Gợi ý".to_owned(),
                false => format!("{count} kết quả"),
            };
            format!("{title} · ↑ ↓ để chọn, Enter để mở")
        };
        col()
            .font_family(FONT)
            .gap(px(M))
            .on_key_down(cx.listener(move |s, e: &gpui::KeyDownEvent, _, cx| {
                s.selected = match e.keystroke.key.as_str() {
                    "down" if count > 0 => (s.selected + 1) % count,
                    "up" if count > 0 => (s.selected + count - 1) % count,
                    _ => return,
                };
                cx.stop_propagation();
                cx.notify()
            }))
            .child(edit::field(
                &self.query,
                Input::new(&self.query)
                    .prefix(icon(IconName::Search))
                    .aria_label("Tên kênh, phòng hoặc bạn bè"),
            ))
            .child(pane(
                &self.scroll,
                col()
                    .id("found")
                    .pr(px(L))
                    .role(gpui::Role::List)
                    .aria_label("Kết quả tìm kiếm")
                    .max_h(px(FORM))
                    .children(found.into_iter().enumerate().map(|(i, target)| {
                        let button = Button::new(("found", i))
                            .ghost()
                            .tab_stop(false)
                            .w_full()
                            .h(px(ENTRY - S))
                            .px(px(S))
                            .accessibility_label(format!("{}, {}", target.name, target.detail))
                            .when(i == self.selected, |d| {
                                d.bg(rgb(PICK)).border_l_4().border_color(rgb(INK))
                            })
                            .child(
                                row().w_full().gap(px(M)).child(icon(target.image)).child(
                                    col()
                                        .flex_1()
                                        .min_w_0()
                                        .items_start()
                                        .child(
                                            clipped(target.name.clone(), LABEL, INK)
                                                .max_w_full()
                                                .font_weight(gpui::FontWeight::SEMIBOLD),
                                        )
                                        .child(
                                            clipped(target.detail.clone(), SMALL, DIM).max_w_full(),
                                        ),
                                ),
                            )
                            .on_click(cx.listener(move |s, _, w, cx| s.open(i, w, cx)));
                        kept(("keep", i), &self.scroll, i == self.selected, button)
                    })),
            ))
            .child(
                LiveRegion::new("found-state", status)
                    .text_size(px(SMALL))
                    .text_color(rgb(DIM)),
            )
    }
}

pub fn close() -> Button {
    Button::new("close-dialog")
        .large()
        .h(px(TARGET))
        .label("Đóng")
        .on_click(|_, w, cx| w.close_dialog(cx))
}

struct Help(Entity<Workspace>);

impl Render for Help {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        col()
            .font_family(FONT)
            .gap(px(1.))
            .children(SHORTCUTS.map(|(keys, action)| {
                if keys.is_empty() {
                    return heading(action, LABEL, 2).pt(px(XS)).into_any_element();
                }
                row()
                    .id(keys)
                    .role(gpui::Role::ListItem)
                    .aria_label(format!("{keys}: {action}"))
                    .gap(px(L))
                    .child(
                        div().w(px(CHOICE + M)).flex_shrink_0().child(
                            caption(keys, LABEL, INK).font_weight(gpui::FontWeight::SEMIBOLD),
                        ),
                    )
                    .child(caption(action, LABEL, INK))
                    .into_any_element()
            }))
            .child(
                row()
                    .justify_between()
                    .child(caption(
                        format!("Phiên bản {}", env!("CARGO_PKG_VERSION")),
                        SMALL,
                        DIM,
                    ))
                    .child(close()),
            )
            .children(self.0.read(cx).dialog_status())
    }
}
