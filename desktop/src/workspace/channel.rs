use gpui::{Anchor, Context, Window, prelude::*, px};
use gpui_component::{
    Sizable,
    button::{Button, ButtonVariants},
};
use gpui_kit_assets::IconName;

use super::{Place, Section, Workspace, contacts::presence, join::invite_url, parts::*, rooms_in};
use crate::{
    design::*,
    model::{Channel, JoinMode, Role, Room, RoomKind, Snapshot},
};

impl Workspace {
    fn room_list_width(&self, data: &Snapshot) -> f32 {
        match self.place {
            Place::Room(id)
                if !self.wide
                    && data
                        .room(id)
                        .is_some_and(|room| room.kind != RoomKind::Voice) =>
            {
                SIDE - ENTRY
            }
            _ => SIDE,
        }
    }

    pub fn sidebar(
        &self,
        data: &Snapshot,
        channel: &Channel,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let id = channel.channel_id;
        let group = |title: String, rooms: Vec<&Room>, cx: &mut Context<Self>| {
            (!rooms.is_empty()).then(|| {
                col()
                    .gap(px(XS))
                    .pb(px(L))
                    .child(
                        clipped(title, SMALL, DIM)
                            .font_weight(gpui::FontWeight::SEMIBOLD)
                            .px(px(M))
                            .pb(px(XS)),
                    )
                    .children(
                        rooms
                            .into_iter()
                            .map(|room| self.entry(data, room, cx).into_any_element()),
                    )
            })
        };
        let loose = |kind| {
            rooms_in(data, id, kind)
                .filter(|room| room.category_id.is_none())
                .collect()
        };
        let mut groups = vec![
            group("Phòng chữ".into(), loose(RoomKind::Text), cx),
            group("Phòng thoại".into(), loose(RoomKind::Voice), cx),
        ];
        for category in data.categories.iter().filter(|g| g.channel_id == id) {
            let rooms = data
                .rooms
                .iter()
                .filter(|room| room.category_id == Some(category.category_id))
                .collect();
            groups.push(group(category.category_name.clone(), rooms, cx));
        }
        let empty = groups.iter().all(Option::is_none);
        let width = self.room_list_width(data);
        col()
            .w(px(width))
            .flex_shrink_0()
            .h_full()
            .bg(rgb(PANEL))
            .border_r_1()
            .border_color(rgb(LINE))
            .child(title_bar(S).child(self.channel_menu(channel, width, cx)))
            .child(
                pane(
                    &self.side_scroll,
                    col()
                        .id("rooms")
                        .size_full()
                        .px(px(S))
                        .py(px(L))
                        .when(empty, |d| {
                            d.child(text("Chưa có phòng.", LABEL, DIM).px(px(M)))
                        })
                        .children(groups.into_iter().flatten())
                        .when(channel.role.manages(), |d| {
                            d.child(kept(
                                "keep-new",
                                &self.side_scroll,
                                false,
                                Button::new("new-room")
                                    .ghost()
                                    .w_full()
                                    .h(px(AIR))
                                    .px(px(S))
                                    .accessibility_label("Tạo phòng")
                                    .child(
                                        row()
                                            .w_full()
                                            .gap(px(S))
                                            .child(icon(IconName::Plus))
                                            .child(caption("Tạo phòng", LABEL, DIM)),
                                    )
                                    .on_click(
                                        cx.listener(move |s, _, w, cx| {
                                            s.room_form(id, None, w, cx)
                                        }),
                                    ),
                            ))
                        }),
                )
                .flex_1(),
            )
    }

    fn channel_menu(
        &self,
        channel: &Channel,
        width: f32,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let this = cx.entity().downgrade();
        let channel = channel.clone();
        opens(
            Button::new("channel-menu")
                .ghost()
                .w_full()
                .h(px(TARGET))
                .px(px(S))
                .tooltip(channel.channel_name.clone())
                .accessibility_label(format!(
                    "Kênh {}, mở danh mục thao tác",
                    channel.channel_name
                ))
                .child(
                    row()
                        .w(px(width - 4. * S))
                        .gap(px(S))
                        .child(
                            clipped(channel.channel_name.clone(), TITLE, INK)
                                .flex_1()
                                .font_weight(gpui::FontWeight::SEMIBOLD),
                        )
                        .child(icon(IconName::ChevronDown)),
                ),
            Anchor::TopLeft,
            move |menu, _, _| {
                type Act = fn(&mut Workspace, &Channel, &mut Window, &mut Context<Workspace>);
                let item = |label: &'static str, image, act: Act| {
                    let (this, channel) = (this.clone(), channel.clone());
                    choice(label, Some(image)).then(move |w, cx| {
                        this.update(cx, |s, cx| act(s, &channel, w, cx)).ok();
                    })
                };
                let invites = channel.can_invite();
                let link = channel.join_mode == JoinMode::PublicLink;
                let manages = channel.role.manages();
                menu.min_w(px(SIDE))
                    .item(item(
                        "Tổng quan kênh",
                        IconName::LayoutGrid,
                        |s, c, w, cx| s.open(Place::Channel(c.channel_id), w, cx),
                    ))
                    .when(invites, |menu| {
                        menu.item(item(
                            "Mời bạn bè…",
                            IconName::UserPlus,
                            |s, c, w, cx| s.invite(c.channel_id, w, cx),
                        ))
                    })
                    .when(invites && link, |menu| {
                        menu.item(item(
                            "Sao chép liên kết mời",
                            IconName::Link,
                            |s, c, _, cx| s.copy_invite(c, cx),
                        ))
                    })
                    .when(manages, |menu| {
                        menu.separator()
                            .item(item("Tạo phòng…", IconName::Plus, |s, c, w, cx| {
                                s.room_form(c.channel_id, None, w, cx)
                            }))
                            .item(item(
                                "Cài đặt kênh",
                                IconName::Settings,
                                |s, c, w, cx| s.manage(c.channel_id, Section::General, w, cx),
                            ))
                    })
                    .separator()
                    .item(item("Rời kênh…", IconName::LogOut, |s, c, w, cx| {
                        s.leave(c, w, cx)
                    }))
            },
        )
    }

    pub fn copy_invite(&mut self, channel: &Channel, cx: &mut Context<Self>) {
        match &channel.invite_code {
            Some(code) => self.copy(invite_url(code), "Đã sao chép liên kết mời.", cx),
            None => {
                self.notice = Some("Kênh này chưa có liên kết mời.".into());
                cx.notify()
            }
        }
    }

    fn entry(&self, data: &Snapshot, room: &Room, cx: &mut Context<Self>) -> impl IntoElement {
        let id = room.room_id;
        let selected = self.place == Place::Room(id);
        let image = match room.kind {
            RoomKind::Voice => IconName::Volume2,
            _ => IconName::Hash,
        };
        let mut label = match room.kind {
            RoomKind::Voice => format!("Phòng thoại {}", room.room_name),
            _ => format!("Phòng chữ {}", room.room_name),
        };
        if room.is_private {
            label += ", riêng tư";
        }
        if room.unread_count > 0 {
            label = format!("{label}, {} tin chưa đọc", super::count(room.unread_count));
        }
        if selected {
            label += ", đang mở";
        }
        let pending = self.pending(id);
        if let Some(pending) = pending {
            label = format!("{label}, {}", pending.to_lowercase());
        }
        let strong = selected || room.unread_count > 0;
        let entry = col()
            .child(
                picked(selected).child(
                    Button::new(("room", id.0))
                        .ghost()
                        .w_full()
                        .h(px(AIR))
                        .px(px(S))
                        .tooltip(match room.is_private {
                            true => format!("{} · Phòng riêng tư", room.room_name),
                            false => room.room_name.clone(),
                        })
                        .accessibility_label(label)
                        .child(
                            row()
                                .w_full()
                                .gap(px(S))
                                .child(icon(image))
                                .child(
                                    clipped(room.room_name.clone(), LABEL, INK)
                                        .flex_1()
                                        .when(strong, |d| {
                                            d.font_weight(gpui::FontWeight::SEMIBOLD)
                                        }),
                                )
                                .when(
                                    room.category_id.is_some() && room.kind == RoomKind::Voice,
                                    |d| d.child(caption("Thoại", SMALL, DIM).flex_shrink_0()),
                                )
                                .when(room.is_private, |d| {
                                    d.child(icon(IconName::Lock).size(px(LABEL)))
                                })
                                .children(
                                    pending
                                        .filter(|_| room.unread_count == 0)
                                        .map(|label| caption(label, TIME, DIM)),
                                )
                                .children(badge(room.unread_count)),
                        )
                        .on_click(cx.listener(move |s, _, w, cx| s.open(Place::Room(id), w, cx))),
                ),
            )
            .children(self.voice.roster(data, id).map(|person| {
                row().pl(px(GUTTER)).py(px(XS)).gap(px(S)).child(clipped(
                    person.full_name.clone(),
                    SMALL,
                    DIM,
                ))
            }));
        kept(("keep", id.0), &self.side_scroll, selected, entry)
    }

    pub fn overview(
        &self,
        data: &Snapshot,
        channel: &Channel,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let id = channel.channel_id;
        let last = self
            .rooms
            .get(&id)
            .and_then(|room| data.room(*room))
            .filter(|room| room.channel_id == Some(id));
        let unread: Vec<_> = rooms_in(data, id, RoomKind::Text)
            .filter(|room| room.unread_count > 0)
            .collect();
        let entry = match last {
            Some(room) => Some(("Quay lại phòng gần nhất", room)),
            None if !unread.is_empty() => None,
            None => rooms_in(data, id, RoomKind::Text)
                .min_by_key(|room| {
                    data.categories
                        .iter()
                        .position(|group| Some(group.category_id) == room.category_id)
                })
                .map(|room| ("Bắt đầu trò chuyện", room))
                .or_else(|| {
                    rooms_in(data, id, RoomKind::Voice)
                        .next()
                        .map(|room| ("Vào phòng thoại", room))
                }),
        };
        let code = self
            .codes
            .get(&id)
            .map_or(String::new(), |code| format!(" · {code}"));
        col()
            .size_full()
            .child(
                title_bar(GUTTER)
                    .child(heading("Tổng quan kênh", TITLE, 1).flex_1())
                    .child(self.members_button(cx)),
            )
            .child(
                col()
                    .id("channel-overview")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .track_scroll(&self.page_scroll)
                    .px(px(GUTTER))
                    .py(px(GUTTER))
                    .child(
                        col()
                            .max_w(px(REGISTER))
                            .gap(px(GUTTER))
                            .child(
                                row().gap(px(XL)).child(self.mark(channel, ENTRY)).child(
                                    col()
                                        .min_w_0()
                                        .gap(px(XS))
                                        .child(strong(channel.channel_name.clone(), PAD))
                                        .child(text(
                                            format!(
                                                "{} thành viên{code} · Bạn là {}",
                                                channel.members.len(),
                                                channel.role.label().to_lowercase()
                                            ),
                                            LABEL,
                                            DIM,
                                        )),
                                ),
                            )
                            .children(
                                channel
                                    .description
                                    .as_ref()
                                    .filter(|value| !value.trim().is_empty())
                                    .map(|value| text(value.clone(), BODY, INK)),
                            )
                            .when(!unread.is_empty(), |d| {
                                d.child(
                                    col()
                                        .items_start()
                                        .gap(px(XS))
                                        .child(
                                            heading("Phòng có tin chưa đọc", LABEL, 2).pb(px(XS)),
                                        )
                                        .children(unread.iter().map(|room| {
                                            let target = room.room_id;
                                            let count = super::count(room.unread_count);
                                            Button::new(("unread", target.0))
                                                .ghost()
                                                .large()
                                                .h(px(AIR))
                                                .px(px(S))
                                                .accessibility_label(format!(
                                                    "Mở {}, {count} tin chưa đọc",
                                                    room.room_name
                                                ))
                                                .child(
                                                    row()
                                                        .gap(px(S))
                                                        .child(icon(IconName::Hash))
                                                        .child(clipped(
                                                            room.room_name.clone(),
                                                            LABEL,
                                                            INK,
                                                        ))
                                                        .children(badge(room.unread_count)),
                                                )
                                                .on_click(cx.listener(move |s, _, w, cx| {
                                                    s.open(Place::Room(target), w, cx)
                                                }))
                                        })),
                                )
                            })
                            .children(match entry {
                                Some((title, room)) => Some({
                                    let target = room.room_id;
                                    col()
                                        .items_start()
                                        .gap(px(S))
                                        .when(room.kind != RoomKind::Voice, |d| {
                                            d.child(heading(title, LABEL, 2))
                                        })
                                        .child(
                                            Button::new("enter")
                                                .primary()
                                                .large()
                                                .h(px(TARGET))
                                                .max_w_full()
                                                .icon(icon(match room.kind {
                                                    RoomKind::Voice => IconName::Volume2,
                                                    _ => IconName::Hash,
                                                }))
                                                .label(if room.kind == RoomKind::Voice {
                                                    format!("Vào phòng thoại {}", room.room_name)
                                                } else {
                                                    format!("Mở {}", room.room_name)
                                                })
                                                .on_click(cx.listener(move |s, _, w, cx| {
                                                    s.open(Place::Room(target), w, cx)
                                                })),
                                        )
                                        .when(room.kind == RoomKind::Voice, |d| {
                                            d.child(caption(
                                                "Mic và camera sẽ tắt khi vào phòng.",
                                                SMALL,
                                                DIM,
                                            ))
                                        })
                                }),
                                None if !unread.is_empty() => None,
                                None => Some(
                                    col()
                                        .items_start()
                                        .gap(px(S))
                                        .child(heading("Kênh chưa có phòng nào", LABEL, 2))
                                        .when(channel.role.manages(), |d| {
                                            d.child(
                                                Button::new("first-room")
                                                    .primary()
                                                    .large()
                                                    .h(px(TARGET))
                                                    .icon(icon(IconName::Plus))
                                                    .label("Tạo phòng đầu tiên")
                                                    .on_click(cx.listener(move |s, _, w, cx| {
                                                        s.room_form(id, None, w, cx)
                                                    })),
                                            )
                                        }),
                                ),
                            })
                            .when(channel.can_invite() && channel.members.len() == 1, |d| {
                                d.child(
                                    col()
                                        .items_start()
                                        .gap(px(S))
                                        .child(heading("Kênh mới chỉ có bạn", LABEL, 2))
                                        .child(
                                            Button::new("first-invite")
                                                .large()
                                                .h(px(TARGET))
                                                .icon(icon(IconName::UserPlus))
                                                .label("Mời bạn bè")
                                                .on_click(cx.listener(move |s, _, w, cx| {
                                                    s.invite(id, w, cx)
                                                })),
                                        ),
                                )
                            }),
                    ),
            )
    }

    fn members_button(&self, cx: &mut Context<Self>) -> Button {
        tool(
            "members",
            IconName::Users,
            if self.members {
                "Ẩn thành viên kênh (Esc)"
            } else {
                "Xem thành viên kênh"
            },
        )
        .track_focus(&self.members_focus)
        .when(self.members, |b| {
            b.bg(rgb(PICK)).border_1().border_color(rgb(INK))
        })
        .on_click(cx.listener(|s, _, w, cx| s.toggle_members(w, cx)))
    }

    pub fn room(
        &self,
        data: &Snapshot,
        room: &Room,
        toast: Option<gpui::Div>,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let voice = room.kind == RoomKind::Voice;
        let peer = data.dm_peer(room);
        let results = self.results.as_ref().filter(|v| {
            let search = v.read(cx);
            search.docked() && search.visible(self.place, cx)
        });
        col()
            .size_full()
            .child(
                title_bar(GUTTER)
                    .map(|bar| {
                        #[cfg(feature = "qa")]
                        let bar = crate::qa::measure_room(bar, &room.room_name, self.members);
                        bar
                    })
                    .child(match peer {
                        Some(person) => self.face(person, MARK).into_any_element(),
                        None => icon(if voice {
                            IconName::Volume2
                        } else {
                            IconName::Hash
                        })
                        .into_any_element(),
                    })
                    .child(
                        col()
                            .flex_1()
                            .min_w_0()
                            .child(
                                strong(
                                    peer.map_or(&room.room_name, |p| &p.full_name).clone(),
                                    TITLE,
                                )
                                .truncate(),
                            )
                            .child(clipped(
                                if voice && !self.wide && self.showing_talk() {
                                    format!(
                                        "{} · {}",
                                        if room.is_private {
                                            "Riêng tư"
                                        } else {
                                            "Thoại"
                                        },
                                        room.channel_id
                                            .and_then(|id| data.channel(id))
                                            .map_or("", |c| c.channel_name.as_str())
                                    )
                                } else {
                                    match (voice, room.is_private) {
                                        _ if room.kind == RoomKind::Dm => {
                                            match peer.filter(|_| !room.is_read_only) {
                                                Some(person) => presence(data, person.user_id),
                                                None => "Chỉ đọc",
                                            }
                                        }
                                        (true, true) => "Riêng tư",
                                        (true, false) => "Phòng thoại",
                                        (false, true) => "Phòng chữ riêng tư",
                                        (false, false) => "Phòng chữ",
                                    }
                                    .to_owned()
                                },
                                SMALL,
                                DIM,
                            )),
                    )
                    .when_some(results, |d, view| {
                        d.child(super::chat::About::header(view.clone(), cx))
                    })
                    .when(!voice && results.is_none(), |d| {
                        let id = room.room_id;
                        let label = format!(
                            "Tìm kiếm {}",
                            peer.map_or(&room.room_name, |p| &p.full_name)
                        );
                        d.child(
                            super::chat::search_control(Button::new("find-in-room"), cx)
                                .h(px(MARK))
                                .when(self.wide, |b| {
                                    let hint = peer.map_or_else(
                                        || label.clone(),
                                        |p| super::chat::About::dm_label(&p.full_name),
                                    );
                                    b.w(px(190.))
                                        .flex_none()
                                        .child(clipped(hint, LABEL, DIM).flex_1())
                                })
                                .child(icon(IconName::Search))
                                .accessibility_label(format!("{label} (Ctrl+F)"))
                                .on_click(
                                    cx.listener(move |s, _, w, cx| s.room_search(id, false, w, cx)),
                                ),
                        )
                    })
                    .when_some(peer.cloned(), |d, person| {
                        d.child(self.direct_tools(room, cx))
                        .child(
                            tool(
                                "peer",
                                IconName::User,
                                format!("Hồ sơ của {}", person.full_name),
                            )
                            .on_click(
                                cx.listener(move |s, _, w, cx| s.profile(person.clone(), w, cx)),
                            ),
                        )
                    })
                    .children(
                        self.talk_toggle(room.room_id, cx)
                            .map(|_| self.board_toggle(cx)),
                    )
                    .children(self.talk_toggle(room.room_id, cx))
                    .when(room.channel_id.is_some(), |d| {
                        d.child(self.members_button(cx))
                    }),
            )
            .child({
                let chat = col()
                    .flex_1()
                    .min_w_0()
                    .min_h_0()
                    .children(toast)
                    .children(self.direct_history(room, cx))
                    .map(|d| {
                        if voice
                            || (self.direct_call.active.is_some()
                                && self.voice.call.is_in(room.room_id)
                                && !self.direct_call.small)
                        {
                            d.child(self.stage(data, room, cx))
                        } else {
                            d.children(self.chats.get(&room.room_id).cloned())
                        }
                    });
                match results {
                    Some(view) => row()
                        .flex_1()
                        .min_h_0()
                        .items_stretch()
                        .child(chat)
                        .child(view.clone()),
                    None => chat,
                }
            })
    }

    pub fn people(
        &self,
        data: &Snapshot,
        channel: &Channel,
        compact: bool,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let me = data.profile.user_id;
        let groups = [Role::Creator, Role::Moderator, Role::Member].map(|role| {
            let members: Vec<_> = channel
                .members
                .iter()
                .filter(|member| member.role == role)
                .collect();
            (!members.is_empty()).then(|| {
                col()
                    .pb(px(L))
                    .gap(px(XS))
                    .child(
                        caption(format!("{} ({})", role.label(), members.len()), SMALL, DIM)
                            .font_weight(gpui::FontWeight::SEMIBOLD)
                            .px(px(S))
                            .pb(px(XS)),
                    )
                    .children(members.into_iter().map(|member| {
                        let person = member.person.clone();
                        let state = match data.online(person.user_id) {
                            Some(true) => "Đang trực tuyến",
                            Some(false) => "Ngoại tuyến",
                            None => "Chưa rõ trạng thái",
                        };
                        let name = if person.user_id == me {
                            format!("{} (bạn)", person.full_name)
                        } else {
                            person.full_name.clone()
                        };
                        let id = person.user_id.0;
                        let button = Button::new(("member", id))
                            .ghost()
                            .w_full()
                            .h(px(ENTRY - S))
                            .px(px(S))
                            .tooltip(name.clone())
                            .accessibility_label(format!(
                                "Xem hồ sơ {name}, {}, {state}",
                                role.label()
                            ))
                            .child(
                                row()
                                    .w_full()
                                    .gap(px(M))
                                    .child(self.face(&person, MARK))
                                    .child(
                                        col()
                                            .flex_1()
                                            .min_w_0()
                                            .items_start()
                                            .child(clipped(name, LABEL, INK).max_w_full())
                                            .child(caption(state, TIME, DIM)),
                                    )
                                    .when(role != Role::Member, |d| {
                                        d.child(icon(match role {
                                            Role::Creator => IconName::Crown,
                                            _ => IconName::Shield,
                                        }))
                                    }),
                            )
                            .on_click(
                                cx.listener(move |s, _, w, cx| s.profile(person.clone(), w, cx)),
                            );
                        kept(("keep", id), &self.people_scroll, false, button)
                    }))
            })
        });
        col()
            .w(px(SIDE))
            .flex_shrink_0()
            .h_full()
            .bg(rgb(PANEL))
            .map(|d| {
                if compact {
                    d.border_r_1()
                } else {
                    d.border_l_1()
                }
            })
            .border_color(rgb(LINE))
            .child(match compact {
                true => title_bar(S)
                    .child(
                        tool(
                            "close-members",
                            IconName::ArrowLeft,
                            "Về danh sách phòng (Esc)",
                        )
                        .on_click(cx.listener(|s, _, w, cx| s.toggle_members(w, cx))),
                    )
                    .child(
                        col()
                            .flex_1()
                            .min_w_0()
                            .child(strong(channel.channel_name.clone(), TITLE).truncate())
                            .child(heading("Thành viên", SMALL, 2).text_color(rgb(DIM))),
                    ),
                false => title_bar(S)
                    .child(heading("Thành viên", TITLE, 2).flex_1().pl(px(S)))
                    .child(
                        tool(
                            "close-members",
                            IconName::X,
                            "Đóng danh sách thành viên (Esc)",
                        )
                        .on_click(cx.listener(|s, _, w, cx| s.toggle_members(w, cx))),
                    ),
            })
            .child(
                pane(
                    &self.people_scroll,
                    col()
                        .id("people")
                        .role(gpui::Role::List)
                        .aria_label(format!("Thành viên kênh {}", channel.channel_name))
                        .size_full()
                        .px(px(S))
                        .py(px(L))
                        .children(groups.into_iter().flatten()),
                )
                .flex_1(),
            )
    }
}
