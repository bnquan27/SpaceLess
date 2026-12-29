use std::sync::{Arc, LazyLock};

use crate::{
    account::{Account, Feedback, Field, Mode, Pending, Stage, Stop},
    design::*,
    edit,
    net::{Issue, password::RULES},
    password_form::{back, dismiss, meter, notice, visibility},
};
use gpui::{
    Context, Div, FocusHandle, Focusable, Image, ImageFormat, PathBuilder, Window, canvas, div,
    img, point, prelude::*, px,
};
use gpui_component::{
    ActiveTheme, Disableable, ElementExt, Icon, Sizable,
    button::{Button, ButtonVariants},
    input::Input,
    live_region::LiveRegion,
    scroll::ScrollableElement,
    spinner::Spinner,
};
use gpui_kit_assets::IconName;

const GOOGLE: &[u8] = include_bytes!("google.svg");
const GOOGLE_WAIT: &str =
    "Đang chờ Google trong trình duyệt. Hoàn tất trong 3 phút rồi quay lại ứng dụng.";

pub fn brand() -> impl IntoElement {
    let symbol=Icon::default().data(br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" stroke="black" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M6 19.5C.5 14 7.5 5 13 10.5l6 11C24.5 27 31.5 18 26 12.5L20 9l-8 14-6-3.5Z"/></svg>"#).size(px(MARK)).text_color(rgb(PAPER));
    row()
        .gap(px(M))
        .child(
            row()
                .justify_center()
                .bg(rgb(INK))
                .rounded(px(BOX))
                .size(px(MARK))
                .child(symbol),
        )
        .child(strong("SpaceLess", TITLE))
}

fn loops() -> impl IntoElement {
    canvas(
        |_, _, _| (),
        |bounds, _, w, _| {
            let center = bounds.center();
            let unit = f32::from(bounds.size.width) * 0.38;
            for i in 0..30 {
                let offset = (i as f32 - 14.5) / 29.;
                let mut path = PathBuilder::stroke(px(1.35));
                for j in 0..=300 {
                    let t = j as f32 / 300. * std::f32::consts::TAU;
                    let x = t.cos() * (1. + offset * 0.24);
                    let y = (2. * t).sin() * (0.44 + offset * 0.28) + offset * 0.34;
                    let p = center + point(px(unit * (x + 0.26 * y)), px(unit * (y - 0.26 * x)));
                    if j == 0 {
                        path.move_to(p)
                    } else {
                        path.line_to(p)
                    }
                }
                if let Ok(path) = path.build() {
                    w.paint_path(path, rgb(INK))
                }
            }
        },
    )
    .size_full()
}

fn issue_text(issue: Issue) -> (IconName, &'static str, &'static str) {
    match issue {
        Issue::Offline => (
            IconName::WifiOff,
            "Thiết bị đang mất kết nối mạng",
            "Kiểm tra Wi-Fi hoặc cáp mạng. SpaceLess sẽ tự kết nối lại khi có mạng.",
        ),
        Issue::Unreachable => (
            IconName::CircleAlert,
            "Không thể kết nối tới máy chủ",
            "SpaceLess sẽ tự thử lại sau mỗi 10 giây. Bạn cũng có thể thử ngay.",
        ),
        Issue::Unavailable => (
            IconName::CircleAlert,
            "Máy chủ đang gặp sự cố",
            "Dịch vụ tạm thời không khả dụng. SpaceLess sẽ tự thử lại sau mỗi 10 giây.",
        ),
        Issue::Maintenance => (
            IconName::Wrench,
            "Máy chủ đang bảo trì",
            "SpaceLess sẽ tự mở lại khi bảo trì xong.",
        ),
        Issue::Configuration => (
            IconName::CircleAlert,
            "Không thể đọc cấu hình kết nối",
            "Vui lòng mở đúng bản SpaceLess hoặc khởi động lại ứng dụng.",
        ),
    }
}

fn waiting(message: &'static str) -> Div {
    col()
        .w(px(FORM))
        .gap(px(M))
        .child(row().h(px(GUTTER)).child(Spinner::new().large()))
        .child(
            LiveRegion::new("waiting", message)
                .text_size(px(TITLE))
                .font_weight(gpui::FontWeight::SEMIBOLD),
        )
}

impl Account {
    fn reveal(&self, focus: &FocusHandle, child: impl IntoElement) -> Div {
        let (focus, scroll) = (focus.clone(), self.scroll.clone());
        div().child(child).when(self.focus_moved, |d| {
            d.on_prepaint(move |bounds, w, _| {
                if !focus.is_focused(w) {
                    return;
                }
                let (view, mut offset) = (scroll.bounds(), scroll.offset());
                if bounds.bottom() + px(PAD) > view.bottom() {
                    offset.y -= bounds.bottom() + px(PAD) - view.bottom();
                } else if bounds.top() - px(PAD) < view.top() {
                    offset.y += view.top() - bounds.top() + px(PAD);
                } else {
                    return;
                }
                scroll.set_offset(offset);
                w.on_next_frame(|w, _| w.refresh())
            })
        })
    }

    fn stop(&self, stop: Stop, button: Button) -> Div {
        let focus = &self.stops[stop as usize];
        let idle = match self.pending {
            None => false,
            Some(Pending::Form) => !matches!(stop, Stop::Submit | Stop::Cancel),
            Some(Pending::Google) => !matches!(stop, Stop::Google),
        };
        self.reveal(
            focus,
            button
                .track_focus(focus)
                .when(idle, |b| b.disabled(true).text_color(rgb(DIM))),
        )
    }

    fn field(&self, field: Field, cx: &Context<Self>) -> Div {
        let error = self.error(field);
        let rules = (field == Field::Password).then_some(RULES);
        let name = edit::spoken(field.label(), [error.or(field.hint()), rules]);
        edit::labelled(
            field.label(),
            field.hint().unwrap_or_default(),
            error.map(Into::into),
            self.reveal(
                &self.input(field).focus_handle(cx),
                edit::field(
                    self.input(field),
                    edit::marked(
                        Input::new(self.input(field)),
                        error.is_some() && !self.input(field).read(cx).value().is_empty(),
                    )
                    .readonly(self.pending.is_some())
                    .aria_label(name),
                ),
            ),
        )
        .flex_1()
        .min_w_0()
    }

    fn notice(&self, feedback: &Feedback, cx: &mut Context<Self>) -> impl IntoElement {
        notice(feedback.error, feedback.title, feedback.message.clone())
            .mb(px(L))
            .child(self.stop(
                Stop::Dismiss,
                dismiss().on_click(cx.listener(|s, _, w, cx| s.dismiss(w, cx))),
            ))
    }

    fn submit_button(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let busy = self.pending == Some(Pending::Form);
        let label = match (self.mode, busy) {
            (Mode::Login, false) => "Đăng nhập",
            (Mode::Login, true) => "Đang đăng nhập…",
            (Mode::Forgot, false) => "Gửi email khôi phục",
            (Mode::Forgot, true) => "Đang gửi yêu cầu…",
            (Mode::Register, false) => "Tiếp tục",
            (Mode::Register, true) => "Đang gửi mã…",
            (Mode::Verify, false) => "Tạo tài khoản",
            (Mode::Verify, true) if self.sending_code => "Đang gửi lại mã…",
            (Mode::Verify, true) => "Đang xác thực…",
        };
        col()
            .gap(px(S))
            .child(
                row()
                    .gap(px(S))
                    .child(
                        self.stop(
                            Stop::Submit,
                            Button::new("submit")
                                .large()
                                .primary()
                                .w_full()
                                .h(px(TARGET))
                                .loading(busy)
                                .label(label)
                                .on_click(cx.listener(|s, _, w, cx| s.submit(w, cx))),
                        )
                        .flex_1(),
                    )
                    .when(busy, |d| {
                        d.child(
                            self.stop(
                                Stop::Cancel,
                                Button::new("cancel")
                                    .large()
                                    .h(px(TARGET))
                                    .label("Hủy")
                                    .accessibility_label("Hủy yêu cầu đang chờ (Esc)")
                                    .on_click(cx.listener(|s, _, w, cx| s.cancel(w, cx))),
                            ),
                        )
                    }),
            )
            .when(busy && self.slow, |d| {
                d.child(
                    LiveRegion::new(
                        "slow",
                        "Máy chủ phản hồi chậm. Bạn có thể chờ thêm hoặc hủy.",
                    )
                    .text_size(px(SMALL)),
                )
            })
    }

    fn back(&self, cx: &mut Context<Self>) -> impl IntoElement {
        row().mb(px(M)).child(self.stop(
            Stop::Back,
            back().on_click(cx.listener(|s, _, w, cx| s.set_mode(Mode::Login, w, cx))),
        ))
    }

    fn title(&self, title: &'static str, detail: &'static str) -> impl IntoElement {
        col()
            .gap(px(XS))
            .mb(px(XL))
            .child(heading(title, DISPLAY, 1))
            .child(text(detail, LABEL, DIM))
    }

    fn username_dialog(&self, confirm: bool, cx: &mut Context<Self>) -> Div {
        let busy = self.pending.is_some();
        let title = if confirm {
            "Xác nhận tên đăng nhập"
        } else {
            "Chọn tên đăng nhập"
        };
        let name = self
            .input(Field::Username)
            .read(cx)
            .value()
            .trim()
            .to_owned();
        let body = col()
            .w(px(FORM))
            .gap(px(L))
            .child(heading(title, TITLE, 1))
            .when(!confirm, |d| {
                d.child(text(
                    "Bạn đã đăng nhập bằng Google. Hãy chọn tên cho tài khoản SpaceLess.",
                    LABEL,
                    DIM,
                ))
            })
            .children(
                self.feedback
                    .as_ref()
                    .map(|feedback| self.notice(feedback, cx)),
            )
            .child(if confirm {
                div().text_size(px(TITLE)).whitespace_normal().child(name)
            } else {
                div().child(self.field(Field::Username, cx))
            })
            .child(strong(
                "Bạn có thể đổi tên đăng nhập trong Cài đặt → Hồ sơ.",
                LABEL,
            ))
            .child(
                row()
                    .gap(px(S))
                    .justify_end()
                    .child(
                        self.stop(
                            Stop::Back,
                            Button::new("name-back")
                                .large()
                                .h(px(TARGET))
                                .disabled(busy)
                                .label(if confirm {
                                    "Sửa lại"
                                } else {
                                    "Đăng xuất"
                                })
                                .on_click(cx.listener(move |s, _, w, cx| {
                                    if confirm {
                                        s.edit_username(w, cx)
                                    } else {
                                        s.sign_out(crate::account::Reason::Manual, w, cx)
                                    }
                                })),
                        ),
                    )
                    .child(
                        self.stop(
                            Stop::Submit,
                            Button::new("name-confirm")
                                .large()
                                .primary()
                                .h(px(TARGET))
                                .loading(busy)
                                .label(if busy {
                                    "Đang lưu…"
                                } else if confirm {
                                    "Xác nhận và vào app"
                                } else {
                                    "Tiếp tục"
                                })
                                .on_click(cx.listener(|s, _, w, cx| s.submit(w, cx))),
                        ),
                    ),
            );
        div().child(
            div()
                .id("first-username")
                .role(gpui::Role::Dialog)
                .aria_label(title)
                .border_1()
                .border_color(rgb(LINE))
                .rounded(px(M))
                .p(px(L))
                .child(body),
        )
    }

    fn google_form(&self, cx: &mut Context<Self>) -> Div {
        static LOGO: LazyLock<Arc<Image>> =
            LazyLock::new(|| Arc::new(Image::from_bytes(ImageFormat::Svg, GOOGLE.to_vec())));
        if !self.google {
            return div();
        }
        let waiting = self.pending == Some(Pending::Google);
        let button = Button::new("google").large().w_full().h(px(TARGET));
        col()
            .child(
                row()
                    .gap(px(M))
                    .my(px(L))
                    .child(div().h(px(1.)).flex_1().bg(rgb(LINE)))
                    .child(text("hoặc", SMALL, DIM))
                    .child(div().h(px(1.)).flex_1().bg(rgb(LINE))),
            )
            .when(waiting, |d| {
                d.child(
                    row().mb(px(S)).gap(px(S)).child(Spinner::new()).child(
                        LiveRegion::new("google-wait", GOOGLE_WAIT)
                            .flex_1()
                            .min_w_0()
                            .text_size(px(SMALL)),
                    ),
                )
            })
            .child(self.stop(
                Stop::Google,
                if waiting {
                    button
                        .label("Hủy đăng nhập Google")
                        .on_click(cx.listener(|s, _, w, cx| s.cancel(w, cx)))
                } else {
                    button
                        .accessibility_label("Tiếp tục với Google")
                        .child(
                            row()
                                .gap(px(S))
                                .child(img(LOGO.clone()).size(px(ICON)))
                                .child("Tiếp tục với Google"),
                        )
                        .on_click(cx.listener(|s, _, w, cx| s.google_login(w, cx)))
                },
            ))
    }

    fn login_form(&self, cx: &mut Context<Self>) -> Div {
        col()
            .w(px(FORM))
            .child(self.title(
                "Đăng nhập",
                "Nhắn tin, gọi thoại và chia sẻ màn hình cùng nhóm.",
            ))
            .when_some(self.feedback.as_ref(), |d, f| d.child(self.notice(f, cx)))
            .when(self.invite.is_some() && self.feedback.is_none(), |d| {
                let message = "Đăng nhập để mở lời mời vào kênh.";
                d.child(notice(false, "Đã nhận lời mời", message.into()).mb(px(L)))
            })
            .child(self.field(Field::LoginName, cx))
            .child(div().mt(px(S)).child(self.field(Field::LoginPassword, cx)))
            .child(
                row()
                    .justify_between()
                    .mt(px(S))
                    .mb(px(L))
                    .child(
                        self.stop(
                            Stop::Show,
                            visibility(self.visible, 1).ml(-px(S)).on_click(
                                cx.listener(|s, _, w, cx| s.set_visible(!s.visible, w, cx)),
                            ),
                        ),
                    )
                    .child(
                        self.stop(
                            Stop::Forgot,
                            Button::new("forgot")
                                .large()
                                .ghost()
                                .compact()
                                .underline()
                                .h(px(GUTTER))
                                .mr(-px(S))
                                .label("Quên mật khẩu?")
                                .on_click(
                                    cx.listener(|s, _, w, cx| s.set_mode(Mode::Forgot, w, cx)),
                                ),
                        ),
                    ),
            )
            .child(self.submit_button(cx))
            .child(self.google_form(cx))
            .child(
                row()
                    .mt(px(L))
                    .gap(px(M))
                    .justify_center()
                    .child(text("Chưa có tài khoản?", LABEL, DIM))
                    .child(
                        self.stop(
                            Stop::Register,
                            Button::new("register")
                                .large()
                                .ghost()
                                .compact()
                                .underline()
                                .h(px(GUTTER))
                                .label("Tạo tài khoản")
                                .on_click(
                                    cx.listener(|s, _, w, cx| s.set_mode(Mode::Register, w, cx)),
                                ),
                        ),
                    ),
            )
    }

    fn forgot_form(&self, cx: &mut Context<Self>) -> Div {
        if let Some(sent) = self.feedback.as_ref().filter(|f| !f.error) {
            return col()
                .w(px(FORM))
                .child(self.back(cx))
                .child(col()
                    .id("check-inbox")
                    .track_focus(&self.stops[Stop::Submit as usize])
                    .gap(px(M))
                    .child(heading(sent.title, DISPLAY, 1))
                    .child(LiveRegion::new("recovery-sent", sent.message.clone()).text_size(px(BODY))))
                .child(text("Chưa thấy thư? Kiểm tra thư rác. Sau vài phút, bạn có thể kiểm tra lại địa chỉ và gửi lại.", LABEL, DIM).my(px(L)))
                .child(self.stop(Stop::Dismiss,
                    Button::new("review-email")
                        .large()
                        .w_full()
                        .h(px(TARGET))
                        .label("Kiểm tra lại địa chỉ email")
                        .on_click(cx.listener(|s, _, w, cx| s.dismiss(w, cx)))));
        }
        col()
            .w(px(FORM))
            .child(self.back(cx))
            .child(self.title(
                "Khôi phục mật khẩu",
                "Nhập email đã đăng ký để nhận liên kết đặt lại mật khẩu.",
            ))
            .when_some(self.feedback.as_ref(), |d, f| d.child(self.notice(f, cx)))
            .child(self.field(Field::RecoveryEmail, cx))
            .child(div().mt(px(S)).child(self.submit_button(cx)))
    }

    fn verify_form(&self, cx: &mut Context<Self>) -> Div {
        let email = self.input(Field::Email).read(cx).value();
        let resend = if self.resend_in == 0 {
            "Gửi lại mã".to_string()
        } else {
            format!("Gửi lại mã sau {} giây", self.resend_in)
        };
        col().w(px(FORM))
            .child(row().mb(px(M)).child(self.stop(Stop::Back,
                back().label("Sửa thông tin đăng ký").on_click(cx.listener(|s,_,w,cx| s.set_mode(Mode::Register,w,cx))))))
            .child(heading("Xác thực email",DISPLAY,1))
            .child(text(format!("Bước 2/2 · Nhập mã đã gửi đến {}", email.trim()),LABEL,DIM).mt(px(S)))
            .child(text("Mã có hiệu lực 5 phút. Bạn có tối đa 5 lần nhập sai. Nếu chưa thấy thư, hãy kiểm tra thư rác.",LABEL,DIM).mt(px(XS)).mb(px(L)))
            .when_some(self.feedback.as_ref(), |d,f| d.child(self.notice(f,cx)))
            .child(self.field(Field::Otp,cx))
            .child(div().mt(px(S)).child(self.submit_button(cx)))
            .child(div().mt(px(M)).child(self.stop(Stop::Register,
                Button::new("resend-otp").large().w_full().h(px(TARGET))
                .disabled(self.resend_in>0 || self.pending.is_some()).label(resend)
                .on_click(cx.listener(|s,_,w,cx| s.send_code(w,cx))))))
    }

    fn register_form(&self, cx: &mut Context<Self>) -> Div {
        let value = self.input(Field::Password).read(cx).value();
        let pair = |a: Div, b: Div| row().items_start().gap(px(L)).mb(px(S)).child(a).child(b);
        col()
            .w(px(REGISTER))
            .child(self.back(cx))
            .child(self.title(
                "Tạo tài khoản",
                "Bước 1/2 · Khi bạn tiếp tục, SpaceLess sẽ gửi mã xác thực đến email bên dưới.",
            ))
            .when_some(self.feedback.as_ref(), |d, f| d.child(self.notice(f, cx)))
            .child(pair(
                self.field(Field::Username, cx),
                self.field(Field::FullName, cx),
            ))
            .child(pair(
                self.field(Field::Email, cx),
                row()
                    .flex_1()
                    .min_w_0()
                    .items_start()
                    .gap(px(L))
                    .child(self.field(Field::Phone, cx))
                    .child(self.field(Field::Birth, cx)),
            ))
            .child(pair(
                self.field(Field::Password, cx),
                self.field(Field::Confirm, cx),
            ))
            .child(meter(&value))
            .child(
                row().my(px(S)).child(
                    self.stop(
                        Stop::Show,
                        visibility(self.visible, 2)
                            .ml(-px(S))
                            .on_click(cx.listener(|s, _, w, cx| s.set_visible(!s.visible, w, cx))),
                    ),
                ),
            )
            .child(self.submit_button(cx))
    }

    fn blocked(&self, issue: Issue, w: &Window, cx: &mut Context<Self>) -> Div {
        let ring = self.retry_focus.is_focused(w) && !w.last_input_was_keyboard();
        let (icon, title, detail) = issue_text(issue);
        col()
            .w(px(FORM))
            .gap(px(M))
            .child(Icon::new(icon).size(px(GUTTER)))
            .child(heading(title, TITLE, 1))
            .child(
                LiveRegion::new("issue", detail)
                    .assertive()
                    .text_size(px(BODY)),
            )
            .child(
                row()
                    .mt(px(S))
                    .gap(px(S))
                    .child(
                        div()
                            .relative()
                            .when(ring, |d| {
                                d.child(
                                    div()
                                        .absolute()
                                        .inset(px(-3.))
                                        .rounded(px(BOX + 3.))
                                        .border_2()
                                        .border_color(cx.theme().ring.opacity(0.5)),
                                )
                            })
                            .child(
                                Button::new("retry")
                                    .large()
                                    .primary()
                                    .track_focus(&self.retry_focus)
                                    .min_w(px(CHOICE))
                                    .h(px(TARGET))
                                    .label("Thử lại")
                                    .on_click(cx.listener(|s, _, w, cx| s.retry(w, cx))),
                            ),
                    )
                    .when(issue != Issue::Offline, |d| {
                        d.child(
                            Button::new("quit")
                                .large()
                                .h(px(TARGET))
                                .label("Thoát ứng dụng")
                                .on_click(|_, _, cx| cx.quit()),
                        )
                    }),
            )
    }
}

impl Render for Account {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let focused = window.focused(cx);
        self.focus_moved = focused != self.seen_focus;
        self.seen_focus = focused;
        let wide = window.viewport_size().width >= px(WIDE);
        let content = if let Some(form) = &self.password_form {
            div().child(form.clone())
        } else {
            match &self.stage {
                Stage::ChoosingName { confirm } => self.username_dialog(*confirm, cx),
                Stage::Checking => waiting("Đang kết nối tới máy chủ…"),
                Stage::SigningOut(_) => waiting("Đang đăng xuất…"),
                Stage::Blocked(issue) => self.blocked(*issue, window, cx),
                Stage::SignedIn(workspace) => {
                    return workspace.clone().into_any_element();
                }
                Stage::SignedOut => match self.mode {
                    Mode::Login => self.login_form(cx),
                    Mode::Forgot => self.forgot_form(cx),
                    Mode::Register => self.register_form(cx),
                    Mode::Verify => self.verify_form(cx),
                },
            }
        };
        row()
            .on_key_down(cx.listener(|s, e: &gpui::KeyDownEvent, w, cx| {
                if e.keystroke.key == "escape" {
                    s.dismiss(w, cx)
                }
            }))
            .size_full()
            .font_family(FONT)
            .text_size(px(BODY))
            .bg(rgb(PAPER))
            .text_color(rgb(INK))
            .when(wide, |d| {
                d.child(
                    col()
                        .relative()
                        .h_full()
                        .flex_1()
                        .min_w_0()
                        .bg(rgb(PANEL))
                        .child(div().absolute().top(px(AIR)).left(px(AIR)).child(brand()))
                        .child(loops()),
                )
            })
            .child(
                col()
                    .h_full()
                    .flex_shrink_0()
                    .map(|d| {
                        if !wide {
                            d.w_full()
                        } else if self.mode == Mode::Register && self.password_form.is_none() {
                            d.w(px(REGISTER + 2. * AIR))
                        } else {
                            d.w(gpui::relative(0.5))
                        }
                    })
                    .relative()
                    .vertical_scrollbar(&self.scroll)
                    .child(
                        div()
                            .id("form-scroll")
                            .size_full()
                            .track_scroll(&self.scroll)
                            .overflow_y_scroll()
                            .child(
                                col()
                                    .min_h_full()
                                    .items_center()
                                    .justify_center()
                                    .py(px(if self.mode == Mode::Register { M } else { PAD }))
                                    .when(
                                        !wide
                                            && self.mode != Mode::Register
                                            && self.password_form.is_none(),
                                        |d| d.child(row().w(px(FORM)).mb(px(PAD)).child(brand())),
                                    )
                                    .child(content),
                            ),
                    ),
            )
            .into_any_element()
    }
}
