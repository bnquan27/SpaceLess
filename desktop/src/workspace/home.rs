use gpui::{Context, Div, prelude::*, px};
use gpui_component::{
    Sizable,
    button::{Button, ButtonVariants},
};
use gpui_kit_assets::IconName;

use super::{Place, Workspace, parts::*, talking, unread};
use crate::{
    design::*,
    model::{Channel, RoomKind, Snapshot},
};

fn section(title: &'static str) -> Div {
    col().child(heading(title, LABEL, 2).pb(px(S)))
}

fn blank(message: &'static str) -> Div {
    text(message, LABEL, DIM).py(px(S))
}

impl Workspace {
    fn shortcuts<'a>(&self, data: &'a Snapshot) -> Vec<&'a Channel> {
        let mut channels: Vec<_> = data.channels.iter().collect();
        channels.sort_by_key(|channel| {
            let visited = self.saved.recent.iter();
            let mut visited = visited.enumerate();
            visited
                .find(|(_, id)| **id == channel.channel_id)
                .map_or(usize::MAX, |(at, _)| at)
        });
        channels
    }

    pub fn home(&self, data: &Snapshot, cx: &mut Context<Self>) -> impl IntoElement {
        let channels = self.shortcuts(data);
        let empty = channels.is_empty();
        let calls: Vec<_> = data
            .rooms
            .iter()
            .filter(|room| room.kind == RoomKind::Voice)
            .filter_map(|room| {
                let friends: Vec<_> = talking(data, room.room_id)
                    .filter(|person| {
                        data.friends
                            .iter()
                            .any(|friend| friend.user_id == person.user_id)
                    })
                    .collect();
                (!friends.is_empty()).then_some((room, friends))
            })
            .take(3)
            .collect();
        col()
            .size_full()
            .child(title_bar(GUTTER).child(heading("Tổng quan", TITLE, 1)))
            .child(
                pane(
                    &self.page_scroll,
                        row()
                            .id("home")
                            .size_full()
                            .items_start()
                            .map(|d| match self.wide {
                                true => d.justify_center(),
                                false => d.flex_col(),
                            })
                            .px(px(GUTTER))
                            .py(px(PAD))
                            .gap(px(AIR))
                            .child(
                                col()
                                    .map(|d| match self.wide {
                                        true => d.flex_1(),
                                        false => d.flex_shrink_0().w_full(),
                                    })
                                    .min_w_0()
                                    .max_w(px(REGISTER))
                                    .gap(px(GUTTER))
                                    .when(empty, |d| d.child(section("Bắt đầu với một kênh")
                                        .child(blank("Kênh là nơi nhóm của bạn trò chuyện. Tạo kênh mới, hoặc vào kênh có sẵn bằng liên kết mời."))
.child(
                                                    row()
                                                        .gap(px(S))
                                                        .child(
                                                            Button::new("create")
                                                                .large()
                                                                .primary()
                                                                .h(px(TARGET))
                                                                .label("Tạo kênh")
                                                                .on_click(cx.listener(|s, _, w, cx| s.create(w, cx))),
                                                        )
                                                        .child(
                                                            Button::new("join")
                                                                .large()
                                                                .h(px(TARGET))
                                                                .label("Dùng liên kết mời")
                                                                .on_click(cx.listener(|s, _, w, cx| s.join(None, w, cx))),
                                                        ),
                                                )))
                                    .child(self.contacts_page(data, cx)),

                            )
                            .child(
                                col()
                                    .map(|d| match self.wide {
                                        true => d.flex_1().max_w(px(FORM)),
                                        false => d.flex_shrink_0().w_full().max_w(px(REGISTER)),
                                    })
                                    .min_w_0()
                                    .gap(px(GUTTER))
                                    .child(
                                        section("Kênh của bạn")
                                        .when(empty, |d| d.child(blank("Chưa có kênh nào.")))
                                        .children(
                                            channels.into_iter().map(|channel| {
                                                self.shortcut(data, channel, cx).into_any_element()
                                            }),
                                        ),
                                    )
                                    .child(
                                        section("Bạn bè đang thoại")
                                            .when(calls.is_empty(), |d| {
                                                d.child(blank("Chưa có bạn bè trong phòng thoại."))
                                            })
                                            .children(calls.iter().map(|(room, friends)| {
                                                let names = friends
                                                    .iter()
                                                    .map(|friend| friend.full_name.as_str())
                                                    .collect::<Vec<_>>()
                                                    .join(", ");
                                                let id = room.room_id;
                                                Button::new(("call", id.0))
                                                    .ghost()
                                                    .accessibility_label(format!(
                                                        "Mở phòng thoại {}, có {names}",
                                                        room.room_name
                                                    ))
                                                    .w_full()
                                                    .h(px(ENTRY))
                                                    .px(px(S))
                                                    .child(
                                                        row()
                                                            .w_full()
                                                            .gap(px(M))
                                                            .child(icon(IconName::Volume2))
                                                            .child(
                                                                col()
                                                                    .flex_1()
                                                                    .min_w_0()
                                                                    .items_start()
                                                                    .child(clipped(
                                                                        room.room_name.clone(),
                                                                        LABEL,
                                                                        INK,
                                                                    ))
                                                                    .child(
                                                                        clipped(names, SMALL, DIM)
                                                                            .max_w_full(),
                                                                    ),
                                                            ),
                                                    )
                                                    .on_click(cx.listener(move |s, _, w, cx| {
                                                        s.open(Place::Room(id), w, cx)
                                                    }))
                                            })),
                                    ),
                            ),
                    )
                    .flex_1(),
            )
    }

    fn shortcut(
        &self,
        data: &Snapshot,
        channel: &Channel,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let id = channel.channel_id;
        let code = self
            .codes
            .get(&id)
            .map_or(String::new(), |code| format!(" · {code}"));
        let detail = format!("{} thành viên{code}", channel.members.len());
        let unread = unread(data, id);
        let button = Button::new(("recent", id.0))
            .ghost()
            .accessibility_label(format!("Mở kênh {}, {detail}", channel.channel_name))
            .w_full()
            .h(px(ENTRY))
            .px(px(S))
            .child(
                row()
                    .w_full()
                    .gap(px(M))
                    .child(self.mark(channel, AIR))
                    .child(
                        col()
                            .flex_1()
                            .min_w_0()
                            .items_start()
                            .child(
                                clipped(channel.channel_name.clone(), LABEL, INK)
                                    .max_w_full()
                                    .font_weight(gpui::FontWeight::SEMIBOLD),
                            )
                            .child(clipped(detail, SMALL, DIM)),
                    )
                    .children(badge(unread)),
            )
            .on_click(cx.listener(move |s, _, w, cx| s.open(Place::Channel(id), w, cx)));
        kept(("keep", id.0), &self.page_scroll, false, button)
    }
}
