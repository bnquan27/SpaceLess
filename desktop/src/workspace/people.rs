use axum::http::Method;
use gpui::{
    Anchor, Context, Div, ElementId, Entity, ScrollHandle, SharedString, Stateful, Window, div,
    prelude::*, px,
};
use gpui_component::{
    Sizable, WindowExt,
    button::{Button, ButtonVariants},
    input::Input,
};
use gpui_kit_assets::IconName;
use serde_json::json;

use super::{Workspace, act::*, find::close, parts::*};
use crate::{
    design::*,
    edit,
    model::{Channel, Id, JoinMode, Person, Role, Snapshot, matches},
    password_form::alert,
};

pub fn line(id: impl Into<ElementId>, label: impl Into<SharedString>) -> Stateful<Div> {
    row()
        .id(id)
        .role(gpui::Role::ListItem)
        .aria_label(label)
        .w_full()
        .min_h(px(ENTRY - S))
        .gap(px(M))
        .border_b_1()
        .border_color(rgb(LINE))
}

const FEW: usize = 8;

impl Workspace {
    pub fn waiting_invitations(data: &Snapshot) -> usize {
        let me = data.profile.user_id;
        data.invitations
            .iter()
            .filter(|invitation| {
                invitation.invitee_id == me && data.channel(invitation.channel_id).is_none()
            })
            .count()
    }

    pub fn send_invitation(
        &mut self,
        channel: Id,
        person: &Person,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let path = format!("channels/{channel}/invitations");
        let body = json!({ "target_user_id": person.user_id });
        self.call(Method::POST, path, Some(body), w, cx, |_, _, _, _| {})
    }

    pub fn invite(&mut self, channel: Id, w: &mut Window, cx: &mut Context<Self>) {
        let view = form(cx, |workspace, _| Invite {
            workspace,
            channel,
            scroll: ScrollHandle::new(),
        });
        self.dialog("Mời bạn bè", view.into(), w, cx)
    }

    fn remove(
        &mut self,
        channel: &Channel,
        person: &Person,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let path = format!("channels/{}/members/{}", channel.channel_id, person.user_id);
        let name = person.full_name.clone();
        self.ask(
            format!("Khai trừ {name}?"),
            vec![
                "Người này mất quyền vào mọi phòng của kênh ngay lập tức.",
                "Bạn vẫn có thể mời lại sau.",
            ],
            "Khai trừ",
            move |s, w, cx| {
                let name = name.clone();
                s.call(
                    Method::DELETE,
                    path.clone(),
                    None,
                    w,
                    cx,
                    move |s, _, w, cx| s.finish(format!("Đã khai trừ {name}."), w, cx),
                )
            },
            w,
            cx,
        )
    }

    pub fn heirs(&mut self, channel: &Channel, w: &mut Window, cx: &mut Context<Self>) {
        let id = channel.channel_id;
        let view = form(cx, |workspace, _| Heirs {
            workspace,
            channel: id,
            scroll: ScrollHandle::new(),
        });
        self.dialog("Chọn chủ kênh mới", view.into(), w, cx)
    }

    fn crown(
        &mut self,
        channel: &Channel,
        person: &Person,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let path = format!("channels/{}/transfer-ownership", channel.channel_id);
        let (id, name) = (person.user_id, person.full_name.clone());
        self.ask(
            format!("Chuyển quyền chủ kênh cho {name}?"),
            vec![
                "Bạn sẽ trở thành điều hành viên.",
                "Chỉ chủ mới có thể chuyển quyền lại cho bạn.",
            ],
            "Chuyển quyền",
            move |s, w, cx| {
                let name = name.clone();
                let body = json!({ "target_user_id": id });
                s.call(
                    Method::POST,
                    path.clone(),
                    Some(body),
                    w,
                    cx,
                    move |s, _, w, cx| s.finish(format!("{name} hiện là chủ kênh."), w, cx),
                )
            },
            w,
            cx,
        )
    }

    fn promote(
        &mut self,
        channel: Id,
        person: &Person,
        role: Role,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let path = format!("channels/{channel}/members/{}/role", person.user_id);
        let notice = format!(
            "{} hiện là {}.",
            person.full_name,
            role.label().to_lowercase()
        );
        let body = json!({ "role": role });
        self.call(Method::PATCH, path, Some(body), w, cx, move |s, _, _, _| {
            s.notice = Some(notice)
        })
    }

    pub fn members_page(&self, data: &Snapshot, channel: &Channel, cx: &mut Context<Self>) -> Div {
        let mut members: Vec<_> = channel.members.iter().collect();
        members.sort_by_key(|member| member.role);
        let me = data.profile.user_id;
        let query = self.filter.read(cx).value();
        let total = members.len();
        members.retain(|member| {
            let person = &member.person;
            matches(&query, &format!("{} {}", person.full_name, person.username))
        });
        col()
            .gap(px(S))
            .when(total > FEW, |d| {
                d.child(
                    div().max_w(px(FORM)).child(edit::field(
                        &self.filter,
                        Input::new(&self.filter)
                            .prefix(icon(IconName::Search))
                            .aria_label("Lọc thành viên theo tên"),
                    )),
                )
            })
            .when(members.is_empty(), |d| {
                d.child(text("Không có ai khớp tên này.", LABEL, DIM).py(px(M)))
            })
            .child(
                col()
                    .id("members")
                    .role(gpui::Role::List)
                    .aria_label("Thành viên và vai trò")
                    .children(members.into_iter().map(|member| {
                        let person = &member.person;
                        let own = channel.role == Role::Creator && person.user_id != me;
                        let kick = person.user_id != me
                            && (own
                                || (channel.role == Role::Moderator
                                    && member.role == Role::Member));
                        let id = person.user_id.0;
                        let row = line(
                            ("member", id),
                            format!("{}, {}", person.full_name, member.role.label()),
                        )
                        .child(self.face(person, MARK))
                        .child(
                            col()
                                .flex_1()
                                .min_w_0()
                                .child(clipped(person.full_name.clone(), LABEL, INK))
                                .child(clipped(format!("@{}", person.username), SMALL, DIM)),
                        )
                        .map(|d| {
                            if !own {
                                return d.child(caption(member.role.label(), LABEL, DIM));
                            }
                            let this = cx.entity().downgrade();
                            let (person, current) = (person.clone(), member.role);
                            let channel = channel.clone();
                            d.child(opens(
                                Button::new(("role", id))
                                    .large()
                                    .h(px(AIR))
                                    .off(self.working)
                                    .child(
                                        row()
                                            .gap(px(S))
                                            .child(current.label())
                                            .child(icon(IconName::ChevronDown)),
                                    )
                                    .accessibility_label(format!(
                                        "Vai trò của {}: {}",
                                        person.full_name,
                                        current.label()
                                    )),
                                Anchor::TopLeft,
                                move |menu, _, _| {
                                    let pick = |role: Role| {
                                        let (this, person) = (this.clone(), person.clone());
                                        let channel = channel.channel_id;
                                        choice(role.label(), None).checked(role == current).then(
                                            move |w, cx| {
                                                if role == current {
                                                    return;
                                                }
                                                this.update(cx, |s, cx| {
                                                    s.promote(channel, &person, role, w, cx)
                                                })
                                                .ok();
                                            },
                                        )
                                    };
                                    let (this, person) = (this.clone(), person.clone());
                                    let channel = channel.clone();
                                    menu.item(pick(Role::Member))
                                        .item(pick(Role::Moderator))
                                        .separator()
                                        .item(
                                            choice("Chuyển quyền chủ kênh…", Some(IconName::Crown))
                                                .then(move |w, cx| {
                                                    this.update(cx, |s, cx| {
                                                        s.crown(&channel, &person, w, cx)
                                                    })
                                                    .ok();
                                                }),
                                        )
                                },
                            ))
                        })
                        .when(kick, |d| {
                            let (person, channel) = (person.clone(), channel.clone());
                            let label = format!("Khai trừ {}", person.full_name);
                            let button = match self.wide {
                                true => Button::new(("kick", id))
                                    .large()
                                    .h(px(AIR))
                                    .icon(icon(IconName::UserMinus))
                                    .label("Khai trừ")
                                    .accessibility_label(label),
                                false => tool(("kick", id), IconName::UserMinus, label),
                            };
                            d.child(button.off(self.working).on_click(
                                cx.listener(move |s, _, w, cx| s.remove(&channel, &person, w, cx)),
                            ))
                        });
                        kept(("keep", id), &self.page_scroll, false, row)
                    })),
            )
    }
}

pub fn invited(data: &Snapshot, channel: Id, person: Id) -> bool {
    data.invitations
        .iter()
        .any(|sent| sent.channel_id == channel && sent.invitee_id == person)
}

pub fn offer(id: Id, sent: bool, working: bool, name: &str) -> Button {
    let label = if sent { "Đã mời" } else { "Mời" };
    Button::new(("invite", id.0))
        .large()
        .h(px(AIR))
        .off(sent || working)
        .label(label)
        .accessibility_label(format!("{label} {name}"))
}

struct Heirs {
    workspace: Entity<Workspace>,
    channel: Id,
    scroll: ScrollHandle,
}

impl Render for Heirs {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let workspace = self.workspace.read(cx);
        let data = workspace.data.clone();
        let channel = data.as_ref().and_then(|data| data.channel(self.channel));
        let others = channel.into_iter().flat_map(|channel| {
            let others = channel.members.iter();
            others
                .filter(|member| member.role != Role::Creator)
                .map(move |member| (channel, &member.person))
        });
        let rows: Vec<_> = others
            .map(|(channel, person)| {
                let id = person.user_id.0;
                let row = line(("heir", id), person.full_name.clone())
                    .child(workspace.face(person, MARK))
                    .child(
                        col()
                            .flex_1()
                            .min_w_0()
                            .child(clipped(person.full_name.clone(), LABEL, INK))
                            .child(clipped(format!("@{}", person.username), SMALL, DIM)),
                    )
                    .child({
                        let (channel, person) = (channel.clone(), person.clone());
                        Button::new(("crown", id))
                            .large()
                            .h(px(AIR))
                            .label("Chuyển quyền…")
                            .accessibility_label(format!("Chuyển quyền cho {}", person.full_name))
                            .on_click(cx.listener(move |s, _, w, cx| {
                                w.close_dialog(cx);
                                s.workspace
                                    .update(cx, |s, cx| s.crown(&channel, &person, w, cx))
                            }))
                    });
                kept(("keep", id), &self.scroll, false, row)
            })
            .collect();
        col()
            .font_family(FONT)
            .gap(px(M))
            .child(text(
                "Kênh luôn cần một chủ. Chuyển quyền cho một người, sau đó bạn có thể rời kênh.",
                BODY,
                INK,
            ))
            .child(pane(
                &self.scroll,
                col()
                    .id("heirs")
                    .role(gpui::Role::List)
                    .aria_label("Thành viên có thể làm chủ kênh")
                    .pr(px(L))
                    .max_h(px(FORM))
                    .children(rows),
            ))
            .child(row().justify_end().child(cancel(false)))
    }
}

struct Invite {
    workspace: Entity<Workspace>,
    channel: Id,
    scroll: ScrollHandle,
}

impl Render for Invite {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let workspace = self.workspace.read(cx);
        let id = self.channel;
        let data = workspace.data.clone();
        let channel = data.as_ref().and_then(|data| data.channel(id));
        let link = channel
            .filter(|channel| channel.join_mode == JoinMode::PublicLink)
            .cloned();
        let alone = data.as_ref().is_some_and(|data| data.friends.is_empty());
        let friends: Vec<_> = data
            .iter()
            .flat_map(|data| &data.friends)
            .filter(|friend| {
                channel.is_some_and(|channel| {
                    !channel
                        .members
                        .iter()
                        .any(|member| member.person.user_id == friend.user_id)
                })
            })
            .collect();
        let nobody = friends.is_empty();
        col()
            .font_family(FONT)
            .gap(px(M))
            .when(nobody, |d| {
                let message = match alone {
                    true => "Bạn chưa có bạn bè để mời.",
                    false => "Mọi bạn bè của bạn đã ở trong kênh.",
                };
                let hint = match link.is_some() {
                    true => "Gửi liên kết mời để người khác tự tham gia.",
                    false => "Kênh này không dùng liên kết mời.",
                };
                d.child(text(format!("{message} {hint}"), BODY, INK))
            })
            .child(pane(
                &self.scroll,
                col()
                    .id("friends")
                    .pr(px(L))
                    .max_h(px(FORM))
                    .children(friends.into_iter().map(|friend| {
                        let sent = data
                            .as_ref()
                            .is_some_and(|data| invited(data, id, friend.user_id));
                        let person = friend.clone();
                        let row = line(("friend", friend.user_id.0), friend.full_name.clone())
                            .child(workspace.face(friend, MARK))
                            .child(clipped(friend.full_name.clone(), LABEL, INK).flex_1())
                            .child(
                                offer(friend.user_id, sent, workspace.working, &friend.full_name)
                                    .on_click(cx.listener(move |s, _, w, cx| {
                                        let id = s.channel;
                                        s.workspace.update(cx, |s, cx| {
                                            s.send_invitation(id, &person, w, cx)
                                        })
                                    })),
                            );
                        kept(("keep", friend.user_id.0), &self.scroll, false, row)
                    })),
            ))
            .children(workspace.problem.clone().map(alert))
            .child(
                row()
                    .justify_end()
                    .gap(px(S))
                    .children(link.map(|channel| {
                        Button::new("copy-link")
                            .large()
                            .h(px(TARGET))
                            .when(nobody, |b| b.primary())
                            .icon(icon(IconName::Link))
                            .label("Sao chép liên kết mời")
                            .on_click(cx.listener(move |s, _, w, cx| {
                                w.close_dialog(cx);
                                s.workspace.update(cx, |s, cx| s.copy_invite(&channel, cx))
                            }))
                    }))
                    .child(close()),
            )
    }
}
