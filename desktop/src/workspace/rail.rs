use gpui::{Anchor, Context, SharedString, div, prelude::*, px};
use gpui_component::button::{Button, ButtonVariants};
use gpui_kit_assets::IconName;

use super::{Event, Place, Workspace, mochi::Action, mochi_ui::avatar, parts::*, personal::Page, unread};
use crate::{
    design::*,
    model::{RoomKind, Snapshot},
    sync::Link,
};

fn entry(
    w: &mut gpui::Window,
    cx: &mut Context<Workspace>,
    id: impl Into<gpui::ElementId>,
    caption: Option<String>,
    label: String,
    selected: bool,
    mark: impl IntoElement,
    unread: u32,
) -> Button {
    let id = id.into();
    let key = gpui::ElementId::NamedChild(std::sync::Arc::new(id.clone()), "rail-focus".into());
    let focus = w
        .use_keyed_state(key, cx, |_, cx| cx.focus_handle())
        .read(cx)
        .clone();
    let hint = focus.is_focused(w) && w.last_input_was_keyboard();
    Button::new(id)
        .track_focus(&focus)
        .ghost()
        .tooltip_placement(gpui_component::Placement::Right)
        .when(!hint, |button| button.tooltip(label.clone()))
        .when(hint, |button| {
            button.child(
                div().absolute().left(px(RAIL)).top(px(S)).child(
                    gpui::deferred(
                        text(label.clone(), SMALL, PANEL)
                            .bg(rgb(INK))
                            .rounded(px(S))
                            .px(px(M))
                            .py(px(S))
                            .max_w(px(300.))
                            .shadow_md(),
                    )
                    .with_priority(10),
                ),
            )
        })
        .accessibility_label(if selected {
            format!("{label}, đang mở")
        } else {
            label
        })
        .w_full()
        .h(px(if caption.is_some() { ENTRY } else { AIR + S }))
        .p_0()
        .child(
            col()
                .w(px(RAIL - M))
                .items_center()
                .gap(px(XS))
                .child(
                    div()
                        .relative()
                        .child(
                            row()
                                .size(px(AIR))
                                .justify_center()
                                .rounded(px(BOX))
                                .when(selected, |d| d.border_2().border_color(rgb(INK)))
                                .child(mark),
                        )
                        .children(
                            badge(unread).map(|badge| badge.absolute().top(px(XS)).right(px(-M))),
                        ),
                )
                .children(caption.map(|name| {
                    clipped(name, TIME, if selected { INK } else { DIM })
                        .max_w_full()
                        .when(selected, |d| d.font_weight(gpui::FontWeight::SEMIBOLD))
                })),
        )
}

const SLOW: u64 = 1000;

impl Workspace {
    pub fn rail(
        &self,
        data: &Snapshot,
        w: &mut gpui::Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let current = self.current();
        let talks = data.dms.iter().filter(|room| room.kind == RoomKind::Dm);
        let letters: u32 = talks.map(|room| room.unread_count).sum();
        let askers = data.askers().count() as u32;
        let mut home = "Tổng quan".to_owned();
        if letters > 0 {
            home = format!("{home}, {} tin riêng chưa đọc", super::count(letters))
        }
        if askers > 0 {
            home = format!("{home}, {askers} lời mời kết bạn")
        }
        let notices = Self::waiting_invitations(data) as u32 + self.notices.unread();
        let channels = data
            .channels
            .iter()
            .map(|channel| {
                let id = channel.channel_id;
                let unread = unread(data, id);
                let code = self.codes.get(&id);
                let mut label = channel.channel_name.clone();
                if let Some(code) = code {
                    label = format!("{label} ({code})");
                }
                if unread > 0 {
                    label = format!("{label}, {} tin chưa đọc", super::count(unread));
                }
                let selected = current == Some(id);
                let button = entry(
                    w,
                    cx,
                    ("channel", id.0),
                    Some(
                        code.cloned()
                            .unwrap_or_else(|| channel.channel_name.clone()),
                    ),
                    label,
                    selected,
                    self.mark(channel, MARK),
                    unread,
                )
                .on_click(cx.listener(move |s, _, w, cx| {
                    let place = s
                        .rooms
                        .get(&id)
                        .copied()
                        .filter(|room| s.channel_of(*room).is_some() && !s.dials(*room))
                        .map_or(Place::Channel(id), Place::Room);
                    s.open(place, w, cx)
                }));
                kept(("keep", id.0), &self.rail_scroll, selected, button)
            })
            .collect::<Vec<_>>();
        col()
            .w(px(RAIL))
            .flex_shrink_0()
            .h_full()
            .bg(rgb(PANEL))
            .border_r_1()
            .border_color(rgb(LINE))
            .px(px(S))
            .py(px(M))
            .gap(px(XS))
            .child(
                entry(
                    w,
                    cx,
                    "home",
                    None,
                    home,
                    self.place == Place::Home || self.direct(data),
                    icon(IconName::House),
                    letters + askers,
                )
                .on_click(cx.listener(|s, _, w, cx| s.open(Place::Home, w, cx))),
            )
            .child(
                entry(
                    w,
                    cx,
                    "find",
                    None,
                    "Tìm kênh, phòng hoặc bạn bè (Ctrl+K)".into(),
                    false,
                    icon(IconName::Search),
                    0,
                )
                .on_click(cx.listener(|s, _, w, cx| s.find(w, cx))),
            )
            .child(
                entry(
                    w,
                    cx,
                    "inbox",
                    None,
                    match notices {
                        0 => "Thông báo và lời mời".into(),
                        count => format!("Thông báo và lời mời, {} mục mới", super::count(count)),
                    },
                    false,
                    icon(IconName::Bell),
                    notices,
                )
                .on_click(cx.listener(|s, _, w, cx| s.inbox(w, cx))),
            )
            .child(div().mx(px(M)).my(px(XS)).h(px(1.)).bg(rgb(LINE)))
            .when(data.channels.is_empty(), |d| d.child(div().flex_1()))
            .when(!data.channels.is_empty(), |d| {
                d.child(
                    pane(
                        &self.rail_scroll,
                        col()
                            .id("channels")
                            .role(gpui::Role::List)
                            .aria_label("Kênh của bạn")
                            .size_full()
                            .pl(px(XS + 2.))
                            .pr(px(M - 2.))
                            .py(px(XS))
                            .gap(px(XS))
                            .children(channels),
                    )
                    .flex_1()
                    .mx(px(-S)),
                )
            })
            .child(div().mx(px(M)).my(px(XS)).h(px(1.)).bg(rgb(LINE)))
            .when(self.saver.is_some() && !self.mochi.hidden, |d| {
                d.child(
                    entry(
                        w,
                        cx,
                        "mochi-start",
                        None,
                        match (self.mochi.active, self.mochi.mini) {
                            (false, _) => "Gọi Mochi bằng mic",
                            (true, true) => "Mở rộng Mochi",
                            (true, false) => "Thu nhỏ Mochi",
                        }
                        .into(),
                        self.mochi.active,
                        avatar("mochi-launcher", 36.),
                        0,
                    )
                    .on_click(cx.listener(|s, _, w, cx| {
                        if s.mochi.active {
                            s.mochi.settings = false;
                            s.mochi.mini = !s.mochi.mini;
                            cx.notify();
                        } else {
                            s.mochi_action(Action::Start, w, cx);
                        }
                    })),
                )
            })
            .child(
                entry(
                    w,
                    cx,
                    "discover",
                    None,
                    "Khám phá kênh và bạn bè".into(),
                    self.place == Place::Discover,
                    icon(IconName::LayoutGrid),
                    0,
                )
                .on_click(cx.listener(|s, _, w, cx| s.discover("discovery/feed".into(), 0, w, cx))),
            )
            .child(
                entry(
                    w,
                    cx,
                    "add",
                    None,
                    "Tạo hoặc tham gia kênh".into(),
                    false,
                    icon(IconName::Plus),
                    0,
                )
                .on_click(cx.listener(|s, _, w, cx| s.create(w, cx))),
            )
            .child(self.account(data, w, cx))
            .child(self.signal())
    }

    fn account(
        &self,
        data: &Snapshot,
        w: &mut gpui::Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let profile = &data.profile;
        let name = profile.full_name.clone();
        let this = cx.entity().downgrade();
        opens(
            entry(
                w,
                cx,
                "account",
                None,
                if self.link == Link::Ready {
                    format!("Tài khoản của {name}, đang trực tuyến")
                } else {
                    format!("Tài khoản của {name}, đang kết nối lại")
                },
                false,
                self.face(profile, MARK),
                0,
            ),
            Anchor::BottomLeft,
            move |menu, _, _| {
                let item = |label: &'static str, image, event: fn() -> Event| {
                    let this = this.clone();
                    choice(label, Some(image)).then(move |_, cx| {
                        this.update(cx, |_, cx| cx.emit(event())).ok();
                    })
                };
                let help = this.clone();
                menu.min_w(px(SIDE))
                    .label(name.clone())
                    .item(item("Đổi mật khẩu", IconName::KeyRound, || {
                        Event::ChangePassword
                    }))
                    .item(choice("Cài đặt", Some(IconName::Settings)).then({
                        let this = this.clone();
                        move |w, cx| {
                            this.update(cx, |s, cx| s.personalize(Page::Profile, w, cx))
                                .ok();
                        }
                    }))
                    .item(
                        choice("Trợ giúp (F1)", Some(IconName::CircleQuestionMark)).then(
                            move |w, cx| {
                                help.update(cx, |s, cx| s.help(w, cx)).ok();
                            },
                        ),
                    )
                    .separator()
                    .item(choice("Đăng xuất", Some(IconName::LogOut)).then({
                        let this = this.clone();
                        move |w, cx| {
                            this.update(cx, |s, cx| s.sign_out(w, cx)).ok();
                        }
                    }))
            },
        )
    }

    fn signal(&self) -> impl IntoElement {
        let ready = self.link == Link::Ready;
        let label: SharedString = match (ready, self.ping) {
            (true, Some(0)) => "Đã kết nối, độ trễ dưới một mili giây".into(),
            (true, Some(ping)) => format!("Đã kết nối, độ trễ {ping} mili giây").into(),
            (true, None) => "Đã kết nối, đang đo độ trễ".into(),
            (false, _) => "Mất kết nối, đang thử lại".into(),
        };
        row()
            .id("signal")
            .role(gpui::Role::Status)
            .aria_label(label.clone())
            .tooltip(move |w, cx| gpui_component::tooltip::Tooltip::new(label.clone()).build(w, cx))
            .h(px(XL))
            .mx(px(-S))
            .justify_center()
            .gap(px(XS))
            .child(
                icon(match (ready, self.ping) {
                    (true, Some(SLOW..)) => IconName::WifiLow,
                    (true, _) => IconName::Wifi,
                    (false, _) => IconName::WifiOff,
                })
                .size(px(M)),
            )
            .child(caption(
                match (ready, self.ping) {
                    (true, Some(0)) => "<1 ms".into(),
                    (true, Some(SLOW..)) => "Mạng chậm".into(),
                    (true, Some(ping)) => format!("{ping} ms"),
                    (true, None) => "Đã kết nối".into(),
                    (false, _) => "Mất kết nối".into(),
                },
                TIME,
                DIM,
            ))
    }
}
