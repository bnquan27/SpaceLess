use std::time::Duration;

use crate::{
    design::*,
    edit,
    net::{
        self,
        auth::{Auth, Refusal},
        password::{self, RULES, strength},
        recovery::{self, UNCERTAIN},
    },
};
use gpui::{Context, Div, Entity, EventEmitter, Window, div, prelude::*, px};
use gpui_component::{
    Disableable, Icon, Sizable,
    button::{Button, ButtonVariants},
    input::{Input, InputEvent, InputState},
    live_region::LiveRegion,
};
use gpui_kit_assets::IconName;

pub const SLOW: Duration = Duration::from_secs(5);

pub enum Purpose {
    Reset(String),
    Change(Auth),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Phase {
    Editing,
    Saving,
    Spent,
    Done,
}

#[derive(Clone, Copy)]
enum Slot {
    Current,
    Fresh,
    Confirm,
}

impl Slot {
    const ALL: [Self; 3] = [Self::Current, Self::Fresh, Self::Confirm];
}

pub enum Event {
    Closed,
    Refused,
    Unsure,
    Changed,
    Renew,
}

pub struct PasswordForm {
    purpose: Purpose,
    inside: bool,
    phase: Phase,
    notice: Option<String>,
    unsure: Option<String>,
    slow: bool,
    errors: [Option<String>; 3],
    visible: bool,
    inputs: [Entity<InputState>; 3],
    next: gpui::FocusHandle,
}

impl EventEmitter<Event> for PasswordForm {}

pub fn meter(value: &str) -> impl IntoElement {
    let level = strength(value);
    let filled = level as usize;
    let missing = password::missing(value);
    col()
        .gap(px(XS))
        .child(
            row()
                .justify_between()
                .child(text("Độ mạnh mật khẩu", SMALL, DIM))
                .child(
                    LiveRegion::new("strength", level.label())
                        .text_size(px(SMALL))
                        .font_weight(gpui::FontWeight::SEMIBOLD),
                ),
        )
        .child(row().gap(px(XS)).children((0..3).map(|i| {
            div()
                .flex_1()
                .h(px(XS))
                .rounded(px(XS))
                .bg(rgb(if i < filled { INK } else { LINE }))
        })))
        .child(
            LiveRegion::new(
                "requirement",
                if value.is_empty() {
                    RULES.to_owned()
                } else if missing.is_empty() && filled < 3 {
                    format!(
                        "Đủ điều kiện. Mạnh hơn nếu {}.",
                        password::stronger(value).join(" và ")
                    )
                } else if missing.is_empty() {
                    "Đủ điều kiện đặt mật khẩu.".to_owned()
                } else {
                    format!("Còn thiếu: {}.", missing.join(", "))
                },
            )
            .text_size(px(SMALL))
            .line_height(px(XL))
            .min_h(px(XL * 2.))
            .text_color(rgb(DIM)),
        )
}

pub fn visibility(visible: bool, count: usize) -> Button {
    let action = if visible { "Ẩn" } else { "Hiện" };
    let label = match count {
        2 => format!("{action} cả hai mật khẩu"),
        3 => format!("{action} cả ba mật khẩu"),
        _ => format!("{action} mật khẩu"),
    };
    Button::new("visibility")
        .large()
        .ghost()
        .compact()
        .h(px(GUTTER))
        .icon(
            Icon::new(if visible {
                IconName::EyeOff
            } else {
                IconName::Eye
            })
            .size(px(ICON)),
        )
        .label(label)
}

pub fn back() -> Button {
    Button::new("back")
        .large()
        .ghost()
        .compact()
        .h(px(GUTTER))
        .ml(-px(S))
        .icon(Icon::new(IconName::ArrowLeft).size(px(ICON)))
        .label("Quay lại đăng nhập")
}

pub fn dismiss() -> Button {
    Button::new("dismiss")
        .ghost()
        .icon(Icon::new(IconName::X).size(px(ICON)))
        .tooltip("Đóng thông báo (Esc)")
        .accessibility_label("Đóng thông báo")
        .size(px(GUTTER))
}

pub fn notice(error: bool, title: &'static str, message: String) -> Div {
    let spoken = LiveRegion::new("feedback", format!("{title}. {message}"));
    row()
        .items_start()
        .gap(px(M))
        .p(px(M))
        .rounded(px(BOX))
        .border_1()
        .relative()
        .border_color(rgb(if error { INK } else { BORDER }))
        .bg(rgb(PANEL))
        .child(
            div().pt(px(2.)).child(
                Icon::new(if error {
                    IconName::CircleAlert
                } else {
                    IconName::CircleCheck
                })
                .size(px(ICON)),
            ),
        )
        .child(
            col()
                .flex_1()
                .min_w_0()
                .gap(px(2.))
                .child(caption(title, LABEL, INK).font_weight(gpui::FontWeight::SEMIBOLD))
                .child(caption(message, SMALL, INK))
                .child(
                    if error { spoken.assertive() } else { spoken }
                        .absolute()
                        .inset_0()
                        .overflow_hidden()
                        .opacity(0.),
                ),
        )
}

pub fn alert(message: String) -> impl IntoElement {
    row()
        .items_start()
        .gap(px(S))
        .child(
            div()
                .pt(px(2.))
                .child(Icon::new(IconName::CircleAlert).size(px(L))),
        )
        .child(
            LiveRegion::new("alert", message)
                .assertive()
                .flex_1()
                .min_w_0()
                .text_size(px(LABEL))
                .font_weight(gpui::FontWeight::SEMIBOLD),
        )
}

pub fn limited(
    limit: usize,
    masked: bool,
    w: &mut Window,
    cx: &mut Context<InputState>,
) -> InputState {
    InputState::new(w, cx)
        .masked(masked)
        .validate(move |value, _| value.chars().count() <= limit)
}

impl PasswordForm {
    pub fn new(purpose: Purpose, inside: bool, w: &mut Window, cx: &mut Context<Self>) -> Self {
        let inputs = std::array::from_fn(|i| {
            let field = cx.new(|cx| limited(256, true, w, cx));
            cx.subscribe_in(&field, w, move |s, _, e: &InputEvent, w, cx| match e {
                InputEvent::PressEnter { .. } => s.submit(w, cx),
                InputEvent::Change => {
                    s.errors[i] = None;
                    if i == Slot::Fresh as usize {
                        s.errors[Slot::Confirm as usize] = None
                    }
                    cx.notify()
                }
                InputEvent::Blur => s.left(Slot::ALL[i], cx),
                _ => {}
            })
            .detach();
            field
        });
        let broken = matches!(&purpose, Purpose::Reset(token) if token.is_empty());
        let form = Self {
            purpose,
            inside,
            phase: if broken { Phase::Spent } else { Phase::Editing },
            notice: broken.then(|| {
                "Liên kết bị thiếu hoặc sai. Hãy mở lại từ email hoặc yêu cầu email mới.".into()
            }),
            unsure: None,
            slow: false,
            errors: [const { None }; 3],
            visible: false,
            inputs,
            next: cx.focus_handle(),
        };
        if broken {
            w.focus(&form.next, cx);
        } else {
            form.focus(form.slots()[0], w, cx);
        }
        form
    }

    pub fn saving(&self) -> bool {
        self.phase == Phase::Saving
    }

    pub fn resetting(&self) -> bool {
        matches!(self.purpose, Purpose::Reset(_))
    }

    fn slots(&self) -> &'static [Slot] {
        if self.resetting() {
            &[Slot::Fresh, Slot::Confirm]
        } else {
            &[Slot::Current, Slot::Fresh, Slot::Confirm]
        }
    }

    fn focus(&self, slot: Slot, w: &mut Window, cx: &mut Context<Self>) {
        self.inputs[slot as usize].update(cx, |field, cx| field.focus(w, cx))
    }

    fn left(&mut self, slot: Slot, cx: &mut Context<Self>) {
        if !self.inputs[slot as usize].read(cx).value().is_empty()
            && let Some(problem) = self.problem(slot, cx)
        {
            self.errors[slot as usize] = Some(problem.into());
            cx.notify()
        }
    }

    fn problem(&self, slot: Slot, cx: &Context<Self>) -> Option<&'static str> {
        let [current, fresh, confirm] = std::array::from_fn(|i| self.inputs[i].read(cx).value());
        match slot {
            Slot::Current if current.is_empty() => Some("Nhập mật khẩu hiện tại."),
            Slot::Current => None,
            Slot::Fresh if fresh.is_empty() => Some("Nhập mật khẩu mới."),
            Slot::Fresh if !strength(&fresh).valid() => Some("Mật khẩu chưa đủ điều kiện."),
            Slot::Fresh if !self.resetting() && fresh == current => {
                Some("Mật khẩu mới cần khác mật khẩu hiện tại.")
            }
            Slot::Fresh => None,
            Slot::Confirm if confirm.is_empty() => Some("Cần xác nhận mật khẩu."),
            Slot::Confirm if fresh != confirm => Some("Mật khẩu nhập lại không khớp."),
            Slot::Confirm => None,
        }
    }

    fn submit(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if self.phase != Phase::Editing {
            return;
        }
        self.notice = None;
        for slot in self.slots() {
            self.errors[*slot as usize] = self.problem(*slot, cx).map(Into::into);
        }
        cx.notify();
        if let Some(slot) = self
            .slots()
            .iter()
            .find(|slot| self.errors[**slot as usize].is_some())
        {
            return self.focus(*slot, w, cx);
        }
        self.phase = Phase::Saving;
        self.slow = false;
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(SLOW).await;
            this.update(cx, |s, cx| {
                s.slow = true;
                cx.notify()
            })
            .ok();
        })
        .detach();
        let [current, fresh, _] =
            std::array::from_fn(|i| self.inputs[i].read(cx).value().to_string());
        let task = match &self.purpose {
            Purpose::Reset(token) => net::spawn(recovery::reset(token.clone(), fresh)),
            Purpose::Change(auth) => net::spawn(recovery::change(auth.clone(), current, fresh)),
        };
        cx.spawn_in(w, async move |this, cx| {
            let result = task
                .await
                .unwrap_or_else(|_| Err("Chưa đổi được mật khẩu. Hãy thử lại.".to_owned().into()));
            this.update_in(cx, |s, w, cx| s.saved(result, w, cx)).ok();
        })
        .detach();
    }

    fn saved(&mut self, result: Result<(), Refusal>, w: &mut Window, cx: &mut Context<Self>) {
        cx.notify();
        let Err(Refusal { code, message }) = result else {
            self.phase = Phase::Done;
            for field in &self.inputs {
                field.update(cx, |field, cx| field.set_value("", w, cx));
            }
            w.focus(&self.next, cx);
            cx.emit(Event::Changed);
            return;
        };
        self.phase = Phase::Editing;
        cx.emit(Event::Refused);
        let slot = match code.as_str() {
            "INVALID_RESET_TOKEN" => {
                self.phase = Phase::Spent;
                self.notice = self.unsure.take().or(Some(message));
                return w.focus(&self.next, cx);
            }
            UNCERTAIN => {
                self.unsure = Some(message);
                cx.emit(Event::Unsure);
                return w.focus(&self.next, cx);
            }
            "WRONG_PASSWORD" => Slot::Current,
            "PASSWORD_UNCHANGED" | "INVALID_PASSWORD" => Slot::Fresh,
            _ => {
                self.notice = Some(message);
                return self.focus(self.slots()[0], w, cx);
            }
        };
        self.errors[slot as usize] = Some(message);
        self.focus(slot, w, cx)
    }

    fn input(&self, slot: Slot) -> impl IntoElement {
        let (label, rules) = match slot {
            Slot::Current => ("Mật khẩu hiện tại", None),
            Slot::Fresh => ("Mật khẩu mới", Some(RULES)),
            Slot::Confirm => ("Nhập lại mật khẩu mới", None),
        };
        let error = self.errors[slot as usize].clone();
        let wrong = error.is_some();
        let name = edit::spoken(label, [error.as_deref(), rules]);
        let state = &self.inputs[slot as usize];
        edit::labelled(
            label,
            "",
            error.map(Into::into),
            edit::field(
                state,
                edit::marked(Input::new(state), wrong)
                    .readonly(self.phase == Phase::Saving)
                    .aria_label(name),
            ),
        )
    }

    fn step(&self, id: &'static str, label: &'static str) -> Button {
        Button::new(id)
            .large()
            .primary()
            .track_focus(&self.next)
            .mt(px(S))
            .w_full()
            .h(px(TARGET))
            .label(label)
    }
}

impl Render for PasswordForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let changing = !self.resetting();
        if self.phase == Phase::Done {
            return col()
                .w(px(FORM))
                .gap(px(M))
                .child(Icon::new(IconName::CircleCheck).size(px(GUTTER)))
                .child(heading("Đã đổi mật khẩu", DISPLAY, 1))
                .child(
                    LiveRegion::new(
                        "changed",
                        "Các phiên đăng nhập cũ đã kết thúc. Hãy đăng nhập lại bằng mật khẩu mới.",
                    )
                    .text_size(px(BODY)),
                )
                .child(
                    self.step("finish", "Quay lại đăng nhập")
                        .on_click(cx.listener(|_, _, _, cx| cx.emit(Event::Closed))),
                );
        }
        let saving = self.phase == Phase::Saving;
        let value = self.inputs[Slot::Fresh as usize].read(cx).value();
        let (title, detail) = if changing {
            (
                "Đổi mật khẩu",
                "Sau khi đổi, bạn cần đăng nhập lại trên mọi thiết bị.",
            )
        } else {
            (
                "Đặt mật khẩu mới",
                "Liên kết trong email chỉ dùng được một lần, trong vòng 15 phút.",
            )
        };
        let page =
            col()
                .w(px(FORM))
                .on_key_down(cx.listener(move |s, e: &gpui::KeyDownEvent, _, cx| {
                    if e.keystroke.key == "escape" && !saving {
                        cx.stop_propagation();
                        if s.phase == Phase::Editing
                            && (s.notice.take().is_some() || s.unsure.take().is_some())
                        {
                            return cx.notify();
                        }
                        cx.emit(Event::Closed)
                    }
                }));
        let intro = col()
            .gap(px(XS))
            .mb(px(XL))
            .child(heading(title, DISPLAY, 1))
            .when(self.phase != Phase::Spent, |d| {
                d.child(text(detail, LABEL, DIM))
            });
        let close = if self.inside {
            Button::new("close")
                .large()
                .mt(px(S))
                .w_full()
                .h(px(TARGET))
                .label("Hủy")
        } else {
            back()
        }
        .disabled(saving)
        .when(saving, |b| b.text_color(rgb(DIM)))
        .on_click(cx.listener(|_, _, _, cx| cx.emit(Event::Closed)));
        let (above, below) = if self.inside {
            (None, (!saving).then_some(close))
        } else {
            (Some(row().mb(px(M)).child(close)), None)
        };
        let page = page.children(above).child(intro);
        let message = self.notice.clone();
        if self.phase == Phase::Spent {
            return page
                .children(
                    message.map(|message| notice(true, "Liên kết không còn dùng được", message)),
                )
                .when(!self.inside, |d| {
                    d.child(
                        self.step("renew", "Nhập email để nhận liên kết mới")
                            .mt(px(L))
                            .on_click(cx.listener(|_, _, _, cx| cx.emit(Event::Renew))),
                    )
                })
                .children(below);
        }
        let message = message.map(|message| ("Chưa đổi được mật khẩu", message));
        let unsure = self.unsure.clone();
        let message = message.or(unsure.map(|message| ("Chưa rõ kết quả", message)));
        page.children(message.map(|(title, message)| {
            notice(true, title, message)
                .mb(px(L))
                .child(dismiss().on_click(cx.listener(|s, _, w, cx| {
                    s.notice = None;
                    s.unsure = None;
                    s.focus(s.slots()[0], w, cx);
                    cx.notify()
                })))
        }))
        .when(changing, |d| d.child(self.input(Slot::Current)))
        .child(div().mt(px(S)).child(self.input(Slot::Fresh)))
        .child(div().mt(px(XS)).child(meter(&value)))
        .child(div().mt(px(M)).child(self.input(Slot::Confirm)))
        .child(
            row().child(
                visibility(self.visible, self.slots().len())
                    .disabled(saving)
                    .when(saving, |b| b.text_color(rgb(DIM)))
                    .ml(-px(S))
                    .on_click(cx.listener(|s, _, w, cx| {
                        s.visible = !s.visible;
                        for field in &s.inputs {
                            field.update(cx, |f, cx| f.set_masked(!s.visible, w, cx));
                        }
                        cx.notify()
                    })),
            ),
        )
        .child(
            self.step(
                "save",
                if saving {
                    "Đang đổi mật khẩu…"
                } else {
                    "Lưu mật khẩu mới"
                },
            )
            .loading(saving)
            .on_click(cx.listener(|s, _, w, cx| s.submit(w, cx))),
        )
        .when(saving && self.slow, |d| {
            d.child(
                LiveRegion::new(
                    "slow",
                    "Máy chủ phản hồi chậm. Hãy chờ thêm, vì đổi mật khẩu không thể dừng giữa chừng.",
                )
                .mt(px(S))
                .text_size(px(SMALL)),
            )
        })
        .children(below)
    }
}
