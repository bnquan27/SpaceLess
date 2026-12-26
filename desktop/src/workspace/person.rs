use axum::http::Method;
use gpui::{
    Anchor, App, ClickEvent, Context, Entity, FocusHandle, Render, Window, div, prelude::*, px,
};
use gpui_component::{
    Sizable, WindowExt,
    button::{Button, ButtonVariants},
    slider::{Slider, SliderEvent, SliderState},
};
use gpui_kit_assets::IconName;
use serde_json::json;

use super::{
    Place, Workspace,
    act::{Prompt, confirm, form},
    chat::Chat,
    contacts::{Decision, presence},
    find::close,
    parts::*,
    people,
};
use crate::{
    design::*,
    model::{Id, Person},
    password_form::alert,
};

const NICKNAME: usize = 50;

struct Profile {
    workspace: Entity<Workspace>,
    person: Person,
    stay: FocusHandle,
    volume: Option<(String, Entity<SliderState>)>,
}

type Act = fn(&mut Workspace, &Person, &mut Window, &mut Context<Workspace>);

pub(super) fn nickname(raw: &str) -> String {
    let name: String = raw.chars().filter(|c| !c.is_control()).collect();
    let nfc = icu_normalizer::ComposingNormalizerBorrowed::new_nfc();
    nfc.normalize(name.trim()).into_owned()
}

impl Workspace {
    pub fn profile(&mut self, person: Person, w: &mut Window, cx: &mut Context<Self>) {
        let title = person.full_name.clone();
        let sent = self.data.as_ref().is_some_and(|data| {
            let me = data.profile.user_id;
            let mut requests = data.friend_requests.iter();
            requests.any(|r| r.requester_id == me && r.user.user_id == person.user_id)
        });
        let view = form(cx, |workspace, cx| Profile {
            workspace,
            person,
            stay: cx.focus_handle(),
            volume: None,
        });
        let stay = view.read(cx).stay.clone();
        self.dialog(title, view.into(), w, cx);
        if sent {
            w.focus(&stay, cx)
        }
    }

    fn open_room(&self) -> Option<&Entity<Chat>> {
        match self.place {
            Place::Room(id) => self.chats.get(&id),
            _ => None,
        }
    }

    fn mention(&mut self, person: &Person, w: &mut Window, cx: &mut Context<Self>) {
        let Some(chat) = self.open_room().cloned() else {
            return;
        };
        w.close_dialog(cx);
        let name = format!("@{} ", person.username);
        w.defer(cx, move |w, cx| {
            chat.update(cx, |chat, cx| chat.insert(&name, w, cx))
        })
    }

    pub(super) fn save_nickname(
        &mut self,
        id: Id,
        raw: &str,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        let name = nickname(raw);
        if name.chars().count() > NICKNAME {
            self.problem = Some("Rút biệt danh còn tối đa 50 ký tự.".into());
            cx.notify();
            return false;
        }
        let notice = match name.is_empty() {
            true => "Đã dùng lại tên gốc.",
            false => "Đã lưu biệt danh.",
        };
        match name.is_empty() {
            true => self.saved.nicknames.remove(&id),
            false => self.saved.nicknames.insert(id, name),
        };
        self.keep();
        self.name_people(w, cx);
        self.finish(notice.into(), w, cx);
        cx.notify();
        true
    }

    fn rename_person(&mut self, person: &Person, w: &mut Window, cx: &mut Context<Self>) {
        let id = person.user_id;
        let real = person.original.as_ref().unwrap_or(&person.full_name);
        let title = format!("Biệt danh cho {real}");
        let prompt = Prompt {
            warning: "Chỉ bạn thấy biệt danh này, trên máy này. Để trống để dùng lại tên gốc.",
            label: "Biệt danh, tối đa 50 ký tự",
            value: self.saved.nicknames.get(&id).cloned().unwrap_or_default(),
            confirm: "Lưu biệt danh",
            exact: None,
            blank: true,
        };
        w.close_dialog(cx);
        self.prompt(
            title,
            prompt,
            move |s, raw, w, cx| {
                s.save_nickname(id, &raw, w, cx);
            },
            w,
            cx,
        )
    }

    fn unfriend(&mut self, person: &Person, w: &mut Window, cx: &mut Context<Self>) {
        let (id, name) = (person.user_id, person.full_name.clone());
        w.close_dialog(cx);
        self.ask(
            format!("Xóa bạn với {name}?"),
            vec![
                "Hai bạn vẫn xem được tin nhắn riêng cũ, nhưng không gửi thêm được.",
                "Muốn nhắn tiếp, hai bạn cần kết bạn lại.",
            ],
            "Xóa bạn",
            move |s, w, cx| {
                let (path, name) = (format!("friends/{id}"), name.clone());
                s.call(Method::DELETE, path, None, w, cx, move |s, _, w, cx| {
                    s.finish(format!("Đã xóa bạn với {name}."), w, cx)
                })
            },
            w,
            cx,
        )
    }

    fn block(&mut self, person: &Person, w: &mut Window, cx: &mut Context<Self>) {
        let (id, name) = (person.user_id, person.full_name.clone());
        let real = person.original.as_ref().unwrap_or(&name).clone();
        let names = (person.username.clone(), real);
        w.close_dialog(cx);
        self.ask(
            format!("Chặn {name}?"),
            vec![
                "Nếu đang là bạn bè, hai bạn sẽ không còn là bạn bè. Hai bạn không nhắn tin riêng và không mời nhau vào kênh được.",
                "Bạn có thể bỏ chặn ở thẻ Đã chặn trong trang Tổng quan.",
            ],
            "Chặn",
            move |s, w, cx| {
                let (body, name) = (json!({ "target_user_id": id }), name.clone());
                s.saved.peers.insert(id, names.clone());
                s.keep();
                let done = move |s: &mut Self, _, w: &mut Window, cx: &mut Context<Self>| {
                    s.finish(format!("Đã chặn {name}."), w, cx);
                    if s.place == Place::Home {
                        w.focus(&s.blocked_focus, cx)
                    }
                };
                s.call(Method::POST, "blocks".into(), Some(body), w, cx, done)
            },
            w,
            cx,
        )
    }

    pub fn unblock(&mut self, person: &Person, w: &mut Window, cx: &mut Context<Self>) {
        let path = format!("blocks/{}", person.user_id);
        let name = person.full_name.clone();
        self.call(Method::DELETE, path, None, w, cx, move |s, _, w, cx| {
            s.notice = Some(format!("Đã bỏ chặn {name}."));
            if s.place == Place::Home && !w.has_active_dialog(cx) {
                w.focus(&s.blocked_focus, cx)
            }
        })
    }

    fn befriend(&mut self, person: &Person, w: &mut Window, cx: &mut Context<Self>) {
        let body = json!({ "target_user_id": person.user_id });
        let path = "friends/requests".into();
        self.call(Method::POST, path, Some(body), w, cx, |_, _, _, _| {})
    }

    fn copy_person(&mut self, person: &Person, w: &mut Window, cx: &mut Context<Self>) {
        w.close_dialog(cx);
        self.copy(person.user_id.to_string(), "Đã sao chép mã người dùng.", cx)
    }
}

impl Profile {
    fn heard(&self, cx: &App) -> Option<(String, u32)> {
        let workspace = self.workspace.read(cx);
        let data = workspace.data.as_deref()?;
        workspace.voice.heard(data, self.person.user_id)
    }

    fn refresh_volume(&mut self, cx: &mut Context<Self>) {
        let heard = self.heard(cx);
        if self.volume.as_ref().map(|v| &v.0) == heard.as_ref().map(|v| &v.0) {
            return;
        }
        self.volume = heard.map(|(identity, level)| {
            let slider = cx.new(|_| {
                let slider = SliderState::new().min(0.).max(200.).step(5.);
                slider.default_value(level as f32)
            });
            cx.subscribe(&slider, |s, sender, e: &SliderEvent, cx| {
                if let SliderEvent::Change(value) = e
                    && s.volume
                        .as_ref()
                        .is_some_and(|(_, current)| current == &sender)
                {
                    s.set_volume(value.start() as u32, cx)
                }
            })
            .detach();
            (identity, slider)
        });
    }

    fn set_volume(&mut self, level: u32, cx: &mut Context<Self>) {
        let Some((identity, _)) = self.heard(cx) else {
            return;
        };
        if !self.volume.as_ref().is_some_and(|(id, _)| *id == identity) {
            return;
        }
        self.workspace
            .update(cx, |s, _| s.voice.set_volume(identity, level));
        cx.notify()
    }

    fn mute(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some((_, slider)) = self.volume.clone() else {
            return;
        };
        let level = if slider.read(cx).value().start() == 0. {
            100
        } else {
            0
        };
        slider.update(cx, |slider, cx| slider.set_value(level as f32, w, cx));
        self.set_volume(level, cx)
    }

    fn known(&self, cx: &App) -> Option<Person> {
        let data = self.workspace.read(cx).data.as_ref()?;
        data.person(self.person.user_id).cloned()
    }

    fn run(&mut self, act: Act, w: &mut Window, cx: &mut Context<Self>) {
        let person = self.known(cx).unwrap_or_else(|| self.person.clone());
        self.workspace.update(cx, |s, cx| act(s, &person, w, cx))
    }

    fn on(act: Act, cx: &Context<Self>) -> impl Fn(&ClickEvent, &mut Window, &mut App) + use<> {
        let this = cx.weak_entity();
        move |_, w, cx| {
            this.update(cx, |s, cx| s.run(act, w, cx)).ok();
        }
    }

    fn more(
        &self,
        friend: bool,
        blocked: bool,
        known: bool,
        cx: &Context<Self>,
    ) -> impl IntoElement + use<> {
        let this = cx.weak_entity();
        let room = self.workspace.read(cx).open_room();
        let mentions = known && room.is_some_and(|chat| chat.read(cx).mentionable());
        opens(
            Button::new("more")
                .large()
                .h(px(TARGET))
                .icon(icon(IconName::Ellipsis))
                .label("Thao tác khác"),
            Anchor::BottomLeft,
            move |menu, _, _| {
                let item = |label: &'static str, image, act: Act| {
                    let this = this.clone();
                    choice(label, Some(image)).then(move |w, cx| {
                        this.update(cx, |s, cx| s.run(act, w, cx)).ok();
                    })
                };
                menu.when(mentions, |menu| {
                    menu.item(item(
                        "Nhắc tên trong phòng đang mở",
                        IconName::AtSign,
                        Workspace::mention,
                    ))
                })
                .when(known, |menu| {
                    menu.item(item(
                        "Đặt biệt danh…",
                        IconName::Pencil,
                        Workspace::rename_person,
                    ))
                })
                .item(item(
                    "Sao chép mã người dùng",
                    IconName::Copy,
                    Workspace::copy_person,
                ))
                .when(!blocked, |menu| menu.separator())
                .when(friend, |menu| {
                    menu.item(item("Xóa bạn…", IconName::UserMinus, Workspace::unfriend))
                })
                .when(!blocked, |menu| {
                    menu.item(item("Chặn…", IconName::Ban, Workspace::block))
                })
            },
        )
    }
}

impl Render for Profile {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.refresh_volume(cx);
        let found = self.known(cx);
        let known = found.is_some();
        let person = found.unwrap_or_else(|| self.person.clone());
        let id = person.user_id;
        let workspace = self.workspace.read(cx);
        let working = workspace.working;
        let data = workspace.data.clone();
        let data = data.as_deref();
        let own = data.is_some_and(|data| data.profile.user_id == id);
        let friend = data.is_some_and(|data| data.friends.iter().any(|p| p.user_id == id));
        let blocked = data.is_some_and(|data| data.blocks.contains(&id));
        let dm = data.and_then(|data| data.dm_with(id));
        let here = dm.is_some_and(|room| workspace.place == Place::Room(room.room_id));
        let request = data.and_then(|data| {
            let mut requests = data.friend_requests.iter();
            requests.find(|request| request.user.user_id == id)
        });
        let state = data.map_or("", |data| presence(data, id));
        let shared: Vec<_> = data
            .iter()
            .flat_map(|data| &data.channels)
            .filter_map(|channel| {
                let mut members = channel.members.iter();
                let member = members.find(|member| member.person.user_id == id)?;
                Some(
                    row()
                        .id(("shared", channel.channel_id.0))
                        .role(gpui::Role::ListItem)
                        .aria_label(format!("{}, {}", channel.channel_name, member.role.label()))
                        .gap(px(M))
                        .child(workspace.mark(channel, MARK))
                        .child(clipped(channel.channel_name.clone(), LABEL, INK).flex_1())
                        .child(caption(member.role.label(), SMALL, DIM)),
                )
            })
            .collect();
        let face = workspace.face(&person, ENTRY);
        let invites: Vec<_> = data
            .filter(|_| friend)
            .iter()
            .flat_map(|data| data.channels.iter().map(move |channel| (*data, channel)))
            .filter(|(_, channel)| {
                let mut members = channel.members.iter();
                channel.can_invite() && !members.any(|member| member.person.user_id == id)
            })
            .map(|(data, channel)| {
                let target = channel.channel_id;
                let name = &channel.channel_name;
                let sent = people::invited(data, target, id);
                people::line(("open", target.0), name.clone())
                    .child(workspace.mark(channel, MARK))
                    .child(clipped(name.clone(), LABEL, INK).flex_1())
                    .child(
                        people::offer(target, sent, working, &format!("vào {name}")).on_click(
                            cx.listener(move |s, _, w, cx| {
                                let person = s.person.clone();
                                s.workspace
                                    .update(cx, |s, cx| s.send_invitation(target, &person, w, cx))
                            }),
                        ),
                    )
            })
            .collect();
        let resolving = request.is_some_and(|r| workspace.resolving.contains_key(&r.request_id));
        let opening = workspace.opening == Some(id);
        let problem = workspace.problem.clone();
        let answer = |key: &'static str, label: &'static str, request: Id, decision: Decision| {
            Button::new(key)
                .large()
                .h(px(TARGET))
                .label(label)
                .off(resolving)
                .on_click(cx.listener(move |s, _, w, cx| {
                    s.workspace
                        .update(cx, |s, cx| s.resolve(request, decision, w, cx))
                }))
        };
        let (note, mut actions) = match request {
            _ if own || (friend && !blocked) => (None, Vec::new()),
            _ if blocked => (
                Some("Bạn đang chặn người này. Bỏ chặn không tự kết bạn lại."),
                vec![confirm("Bỏ chặn", working).on_click(Self::on(Workspace::unblock, cx))],
            ),
            Some(request) if request.requester_id == id => (
                Some("Người này đã gửi lời mời kết bạn cho bạn."),
                vec![
                    answer("accept", "Chấp nhận", request.request_id, Decision::Accept).primary(),
                    answer("decline", "Từ chối", request.request_id, Decision::Decline),
                ],
            ),
            Some(request) => (
                Some("Đã gửi lời mời kết bạn. Đang chờ người này trả lời."),
                vec![answer(
                    "withdraw",
                    "Thu hồi lời mời",
                    request.request_id,
                    Decision::Withdraw,
                )],
            ),
            None => (
                None,
                vec![
                    confirm("Gửi lời mời kết bạn", working)
                        .on_click(Self::on(Workspace::befriend, cx)),
                ],
            ),
        };
        let talk = match friend && !blocked {
            _ if here || own => None,
            true => Some(confirm("Nhắn tin", opening)),
            false => dm.is_some().then(|| {
                Button::new("history")
                    .large()
                    .h(px(TARGET))
                    .label("Xem tin nhắn cũ")
            }),
        };
        actions.extend(talk.map(|button| {
            button.on_click(
                cx.listener(move |s, _, w, cx| {
                    s.workspace.update(cx, |s, cx| s.message(id, w, cx))
                }),
            )
        }));
        let more = (!own).then(|| self.more(friend, blocked, known, cx));
        let volume = self.volume.clone().map(|(_, slider)| {
            let level = slider.read(cx).value().start() as u32;
            col()
                .gap(px(S))
                .child(heading("Âm lượng trong cuộc gọi", LABEL, 2))
                .child(
                    row()
                        .gap(px(M))
                        .child(div().flex_1().child(track(
                            Slider::new(&slider).accessibility_label(format!(
                                "Âm lượng của {}, {level}%",
                                person.full_name
                            )),
                        )))
                        .child(caption(format!("{level}%"), LABEL, INK).w(px(AIR + S))),
                )
                .child(
                    Button::new("mute")
                        .large()
                        .h(px(TARGET))
                        .icon(icon(if level == 0 {
                            IconName::Volume2
                        } else {
                            IconName::VolumeX
                        }))
                        .label(if level == 0 { "Bật âm" } else { "Tắt âm" })
                        .on_click(cx.listener(|s, _, w, cx| s.mute(w, cx))),
                )
        });
        col()
            .font_family(FONT)
            .gap(px(L))
            .child(
                row().gap(px(L)).child(face).child(
                    col()
                        .min_w_0()
                        .when(!person.username.is_empty(), |d| {
                            d.child(text(format!("@{}", person.username), LABEL, INK))
                        })
                        .children(
                            person
                                .original
                                .as_ref()
                                .map(|name| text(format!("Tên gốc: {name}"), SMALL, DIM)),
                        )
                        .when(own, |d| d.child(text(state, SMALL, DIM)))
                        .when(friend, |d| {
                            d.child(text(format!("Bạn bè · {state}"), SMALL, DIM))
                        }),
                ),
            )
            .children(volume)
            .children(note.map(|note| text(note, LABEL, DIM)))
            .when(!own && !shared.is_empty(), |d| {
                d.child(
                    col()
                        .gap(px(S))
                        .child(heading("Kênh chung", LABEL, 2))
                        .children(shared),
                )
            })
            .when(!invites.is_empty(), |d| {
                d.child(
                    col()
                        .gap(px(S))
                        .child(heading("Mời vào kênh", LABEL, 2))
                        .children(invites),
                )
            })
            .children(problem.map(alert))
            .child(
                row()
                    .flex_wrap()
                    .gap(px(S))
                    .children(actions)
                    .children(more)
                    .child(div().flex_1())
                    .when(own, |d| {
                        d.child(
                            Button::new("copy-id")
                                .large()
                                .h(px(TARGET))
                                .icon(icon(IconName::Copy))
                                .label("Sao chép mã người dùng")
                                .on_click(Self::on(Workspace::copy_person, cx)),
                        )
                    })
                    .child(close().track_focus(&self.stay)),
            )
    }
}

#[test]
fn nicknames_are_trimmed_composed_and_free_of_control_characters() {
    assert_eq!(nickname("  Bo\u{302}\u{301} \n"), "Bố");
    assert_eq!(nickname("\u{7}"), "");
}
