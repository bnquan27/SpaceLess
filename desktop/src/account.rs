use crate::{
    net::{
        self, Issue, NETWORK_ERROR,
        auth::{self, Auth, Profile, Registration, Resumed},
        links::Link,
        password::{strength, valid_email},
        recovery::Recovery,
    },
    password_form::{self, PasswordForm, Purpose, SLOW, limited},
    workspace::{self, Workspace},
};
use std::time::Duration;

use chrono::NaiveDate;
use gpui::{Context, Entity, FocusHandle, ScrollHandle, Task, Window, prelude::*};
use gpui_component::input::{InputEvent, InputState};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    Manual,
    Expired,
    PasswordChanged,
}

pub enum Stage {
    Checking,
    Blocked(Issue),
    SignedOut,
    ChoosingName { confirm: bool },
    SigningOut(Reason),
    SignedIn(Entity<Workspace>),
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Login,
    Forgot,
    Register,
    Verify,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Pending {
    Form,
    Google,
}

pub struct Feedback {
    pub error: bool,
    pub title: &'static str,
    pub message: String,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Field {
    LoginName,
    LoginPassword,
    RecoveryEmail,
    Username,
    FullName,
    Email,
    Phone,
    Birth,
    Password,
    Confirm,
    Otp,
}

impl Field {
    const ALL: [Self; 11] = [
        Self::LoginName,
        Self::LoginPassword,
        Self::RecoveryEmail,
        Self::Username,
        Self::FullName,
        Self::Email,
        Self::Phone,
        Self::Birth,
        Self::Password,
        Self::Confirm,
        Self::Otp,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Self::LoginName | Self::Username => "Tên đăng nhập",
            Self::LoginPassword | Self::Password => "Mật khẩu",
            Self::RecoveryEmail | Self::Email => "Email",
            Self::FullName => "Họ và tên",
            Self::Phone => "Số điện thoại",
            Self::Birth => "Ngày sinh",
            Self::Confirm => "Nhập lại mật khẩu",
            Self::Otp => "Mã xác thực gồm 6 chữ số",
        }
    }

    pub fn hint(self) -> Option<&'static str> {
        match self {
            Self::Username => Some("Chữ, số, dấu chấm, gạch dưới hoặc gạch ngang"),
            Self::Phone => Some("Ví dụ 0901 234 567"),
            Self::Birth => Some("Ngày/tháng/năm"),
            _ => None,
        }
    }

    fn placeholder(self) -> &'static str {
        match self {
            Self::RecoveryEmail | Self::Email => "Ví dụ ban@example.com",
            Self::Username => "Ví dụ bao.an_21",
            Self::Birth => "Ví dụ 31/12/2000",
            _ => "",
        }
    }

    fn limit(self) -> usize {
        match self {
            Self::LoginName | Self::Username => 50,
            Self::LoginPassword => 128,
            Self::RecoveryEmail | Self::FullName | Self::Email => 100,
            Self::Phone => 20,
            Self::Birth => 10,
            Self::Otp => 6,
            Self::Password | Self::Confirm => 256,
        }
    }

    pub fn secret(self) -> bool {
        matches!(self, Self::LoginPassword | Self::Password | Self::Confirm)
    }
}

#[derive(Clone, Copy)]
pub enum Stop {
    Show,
    Forgot,
    Submit,
    Cancel,
    Google,
    Register,
    Back,
    Dismiss,
}

impl Mode {
    fn fields(self) -> &'static [Field] {
        match self {
            Self::Login => &[Field::LoginName, Field::LoginPassword],
            Self::Forgot => &[Field::RecoveryEmail],
            Self::Verify => &[Field::Otp],
            Self::Register => &[
                Field::Username,
                Field::FullName,
                Field::Email,
                Field::Phone,
                Field::Birth,
                Field::Password,
                Field::Confirm,
            ],
        }
    }
}

const RETRY: Duration = Duration::from_secs(10);

pub struct Account {
    pub stage: Stage,
    pub mode: Mode,
    pub pending: Option<Pending>,
    pub slow: bool,
    attempt: usize,
    checking: bool,
    again: Option<Task<()>>,
    pub feedback: Option<Feedback>,
    pub visible: bool,
    pub google: bool,
    pub password_form: Option<Entity<PasswordForm>>,
    pub retry_focus: FocusHandle,
    pub stops: [FocusHandle; 8],
    pub scroll: ScrollHandle,
    pub seen_focus: Option<FocusHandle>,
    pub focus_moved: bool,
    inputs: [Entity<InputState>; 11],
    errors: [Option<&'static str>; 11],
    challenge_id: String,
    pub resend_in: u64,
    pub sending_code: bool,
    pub invite: Option<String>,
    unsure: bool,
    auth: Auth,
    recovery: Recovery,
}

fn dated(value: &str) -> bool {
    let parts: Vec<_> = value.trim().split('/').map(str::len).collect();
    value
        .chars()
        .all(|c| c.is_ascii_digit() || c == '/' || c == ' ')
        && matches!(parts[..], [8] | [1..=2, 1..=2, 4])
}

pub(crate) fn named(value: &str) -> bool {
    value
        .trim()
        .chars()
        .all(|c| c.is_alphanumeric() || "_-.".contains(c) || ('\u{300}'..='\u{36f}').contains(&c))
}

fn phone(value: &str) -> String {
    value.chars().filter(|c| !" .-()".contains(*c)).collect()
}

fn dialled(value: &str) -> bool {
    let value = phone(value);
    let digits = value.strip_prefix('+').unwrap_or(&value);
    !digits.is_empty() && digits.bytes().all(|c| c.is_ascii_digit())
}

pub fn birth_date(value: &str) -> Option<NaiveDate> {
    let value = value.trim();
    let digits = value.len() == 8 && value.bytes().all(|byte| byte.is_ascii_digit());
    NaiveDate::parse_from_str(value, if digits { "%d%m%Y" } else { "%d/%m/%Y" })
        .ok()
        .filter(|date| *date >= NaiveDate::from_ymd_opt(1900, 1, 1).unwrap())
}

fn profile_problem(field: Field, value: &str) -> Option<&'static str> {
    let empty = value.trim().is_empty();
    match field {
        Field::LoginName | Field::Username if empty => Some("Nhập tên đăng nhập."),
        Field::Username if !named(value) => Some("Viết liền như bao.an_21, không có dấu cách."),
        Field::RecoveryEmail if empty => Some("Nhập email đã đăng ký."),
        Field::Email if empty => Some("Nhập email."),
        Field::RecoveryEmail | Field::Email if !valid_email(value.trim()) => {
            Some("Email chưa đúng, ví dụ ban@example.com.")
        }
        Field::FullName if empty => Some("Nhập họ và tên."),
        Field::Phone if empty => Some("Nhập số điện thoại."),
        Field::Phone if !dialled(value) => Some("Chỉ nhập số, hoặc + ở đầu."),
        Field::Birth if empty => Some("Nhập ngày sinh."),
        Field::Birth => match birth_date(value) {
            None if dated(value) => Some("Ngày không hợp lệ."),
            None => Some("Nhập theo mẫu 31/12/2004."),
            Some(date) if date > chrono::Local::now().date_naive() => {
                Some("Ngày sinh không thể ở tương lai.")
            }
            Some(_) => None,
        },
        _ => None,
    }
}

fn problem(field: Field, value: &str, original: Option<&str>) -> Option<&'static str> {
    match field {
        Field::Otp if value.len() != 6 || !value.bytes().all(|c| c.is_ascii_digit()) => {
            Some("Nhập đủ 6 chữ số trong email.")
        }
        Field::LoginPassword | Field::Password if value.is_empty() => Some("Nhập mật khẩu."),
        Field::Password if !strength(value).valid() => Some("Mật khẩu chưa đủ điều kiện."),
        Field::Confirm if value.is_empty() => Some("Cần xác nhận mật khẩu."),
        Field::Confirm if Some(value) != original => Some("Mật khẩu nhập lại không khớp."),
        Field::LoginPassword | Field::Password | Field::Confirm => None,
        _ => profile_problem(field, value),
    }
}

impl Account {
    pub fn new(
        links: UnboundedSender<Link>,
        mut inbox: UnboundedReceiver<Link>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let inputs = Field::ALL.map(|field| {
            let state = cx.new(|cx| {
                limited(field.limit(), field.secret(), window, cx).placeholder(field.placeholder())
            });
            cx.subscribe_in(&state, window, move |s, _, e: &InputEvent, w, cx| match e {
                InputEvent::PressEnter { .. } => s.submit(w, cx),
                InputEvent::Change => {
                    s.errors[field as usize] = None;
                    if field == Field::Password {
                        s.errors[Field::Confirm as usize] = None
                    }
                    if s.pending.is_none() {
                        s.feedback = None;
                    }
                    cx.notify()
                }
                InputEvent::Blur => s.left(field, cx),
                _ => {}
            })
            .detach();
            state
        });
        cx.spawn_in(window, async move |this, cx| {
            while let Some(link) = inbox.recv().await {
                let open = this.update_in(cx, |s, w, cx| s.open_link(link, w, cx));
                if open.is_err() {
                    return;
                }
            }
        })
        .detach();
        let mut network = net::watch_network();
        cx.spawn_in(window, async move |this, cx| {
            while network.changed().await.is_ok() {
                let seen = this.update_in(cx, |s, w, cx| {
                    if s.pending.is_none()
                        && matches!(s.stage, Stage::SignedOut | Stage::Blocked(_))
                    {
                        s.check(w, cx)
                    }
                });
                if seen.is_err() {
                    return;
                }
            }
        })
        .detach();
        let mut account = Self {
            stage: Stage::Checking,
            mode: Mode::Login,
            pending: None,
            slow: false,
            attempt: 0,
            checking: false,
            again: None,
            feedback: None,
            visible: false,
            google: auth::google_client_id().is_ok(),
            password_form: None,
            retry_focus: cx.focus_handle(),
            stops: std::array::from_fn(|_| cx.focus_handle()),
            scroll: ScrollHandle::new(),
            seen_focus: None,
            focus_moved: false,
            inputs,
            errors: [None; 11],
            challenge_id: String::new(),
            resend_in: 0,
            sending_code: false,
            invite: None,
            unsure: false,
            auth: Auth::default(),
            recovery: Recovery::new(links),
        };
        account.check(window, cx);
        account
    }

    pub fn input(&self, field: Field) -> &Entity<InputState> {
        &self.inputs[field as usize]
    }

    pub fn error(&self, field: Field) -> Option<&'static str> {
        self.errors[field as usize]
    }

    fn value(&self, field: Field, cx: &Context<Self>) -> String {
        self.input(field).read(cx).value().to_string()
    }

    fn focus(&self, field: Field, w: &mut Window, cx: &mut Context<Self>) {
        self.input(field).update(cx, |s, cx| s.focus(w, cx));
    }

    fn focus_form(&self, w: &mut Window, cx: &mut Context<Self>) {
        if self.password_form.is_some() {
            return;
        }
        if matches!(self.stage, Stage::ChoosingName { .. }) {
            return self.focus(Field::Username, w, cx);
        }
        let filled = !self.value(Field::LoginName, cx).is_empty();
        self.focus(
            match self.mode {
                Mode::Login if filled => Field::LoginPassword,
                mode => mode.fields()[0],
            },
            w,
            cx,
        );
    }

    fn check(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if self.checking {
            return;
        }
        self.checking = true;
        let auth = self.auth.clone();
        let task = net::spawn(async move {
            net::check_connection().await?;
            auth.resume().await.map_err(|_| Issue::Unavailable)
        });
        cx.spawn_in(w, async move |this, cx| {
            let status = task.await.unwrap_or(Err(Issue::Unreachable));
            this.update_in(cx, |s, w, cx| {
                s.checking = false;
                s.checked(status, w, cx)
            })
            .ok();
        })
        .detach();
    }

    fn check_again(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.again = Some(cx.spawn_in(w, async move |this, cx| {
            cx.background_executor().timer(RETRY).await;
            this.update_in(cx, |s, w, cx| {
                if matches!(s.stage, Stage::Blocked(_)) {
                    s.check(w, cx)
                }
            })
            .ok();
        }));
    }

    fn left(&mut self, field: Field, cx: &mut Context<Self>) {
        let value = self.value(field, cx);
        let original = (field == Field::Confirm).then(|| self.value(Field::Password, cx));
        if !value.trim().is_empty()
            && let Some(problem) = problem(field, &value, original.as_deref())
        {
            self.errors[field as usize] = Some(problem);
            cx.notify()
        }
    }

    fn checked(&mut self, status: Result<Resumed, Issue>, w: &mut Window, cx: &mut Context<Self>) {
        let waiting = matches!(self.stage, Stage::Checking);
        match (&self.stage, status) {
            (_, Ok(Resumed::SignedIn(profile))) => return self.signed_in(Ok(profile), w, cx),
            (Stage::Checking | Stage::Blocked(_), Ok(resumed)) => {
                self.stage = Stage::SignedOut;
                if let Resumed::Expired(name) = resumed {
                    self.input(Field::LoginName)
                        .update(cx, |s, cx| s.set_value(name, w, cx));
                    self.feedback = Some(Feedback {
                        error: true,
                        title: "Phiên đăng nhập đã hết hạn",
                        message: "Vui lòng đăng nhập lại.".into(),
                    });
                }
                self.focus_form(w, cx);
            }
            (Stage::SignedOut, Ok(_)) => {
                self.feedback
                    .take_if(|feedback| feedback.message == NETWORK_ERROR);
            }
            (Stage::Checking | Stage::Blocked(_), Err(issue)) => {
                self.stage = Stage::Blocked(issue);
                if waiting && self.password_form.is_none() {
                    w.focus(&self.retry_focus, cx);
                }
                if issue != Issue::Configuration {
                    self.check_again(w, cx)
                }
            }
            _ => return,
        }
        cx.notify()
    }

    pub fn retry(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.stage = Stage::Checking;
        self.check(w, cx);
        cx.notify()
    }

    fn open_link(&mut self, link: Link, w: &mut Window, cx: &mut Context<Self>) {
        w.activate_window();
        match link {
            Link::Focus => {}
            Link::Forgot => {
                if matches!(
                    self.stage,
                    Stage::Checking | Stage::Blocked(_) | Stage::SignedOut
                ) && self.password_form.is_none()
                    && self.pending.is_none()
                {
                    self.set_mode(Mode::Forgot, w, cx);
                }
            }
            Link::Reset(token) => self.open_password_form(Purpose::Reset(token), w, cx),
            Link::Invite(code) => match &self.stage {
                Stage::SignedIn(workspace) if self.password_form.is_none() => {
                    workspace.update(cx, |s, cx| s.invited(code, w, cx))
                }
                _ => {
                    self.invite = Some(code);
                    cx.notify()
                }
            },
        }
    }

    fn open_password_form(&mut self, purpose: Purpose, w: &mut Window, cx: &mut Context<Self>) {
        let inside = matches!(self.stage, Stage::SignedIn(_));
        let form = cx.new(|cx| PasswordForm::new(purpose, inside, w, cx));
        cx.subscribe_in(&form, w, |s, form, event, w, cx| match event {
            password_form::Event::Changed => {
                if matches!(s.stage, Stage::SignedIn(_)) {
                    s.sign_out(Reason::PasswordChanged, w, cx)
                }
            }
            password_form::Event::Unsure => s.unsure = true,
            password_form::Event::Refused => {
                if !form.read(cx).resetting() && !matches!(s.stage, Stage::SignedIn(_)) {
                    s.password_form = None;
                    if matches!(s.stage, Stage::SignedOut) {
                        s.focus_form(w, cx)
                    }
                    cx.notify()
                }
            }
            password_form::Event::Closed | password_form::Event::Renew => {
                if s.password_form.as_ref() != Some(form) {
                    return;
                }
                s.password_form = None;
                if let Stage::SignedIn(workspace) = &s.stage {
                    let invite = s.invite.take();
                    workspace.update(cx, |s, cx| {
                        s.focus(w, cx);
                        if let Some(code) = invite {
                            s.invited(code, w, cx)
                        }
                    })
                }
                s.mode = match event {
                    password_form::Event::Renew => Mode::Forgot,
                    _ => Mode::Login,
                };
                match s.stage {
                    Stage::Blocked(_) => w.focus(&s.retry_focus, cx),
                    Stage::SignedOut => s.focus_form(w, cx),
                    _ => {}
                }
                cx.notify()
            }
        })
        .detach();
        self.password_form = Some(form);
        cx.notify()
    }

    pub fn change_password(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.open_password_form(Purpose::Change(self.auth.clone()), w, cx)
    }

    pub fn set_mode(&mut self, mode: Mode, w: &mut Window, cx: &mut Context<Self>) {
        if self.pending.is_some() {
            return;
        }
        if self.mode == Mode::Verify && mode != Mode::Verify {
            self.challenge_id.clear();
            self.resend_in = 0;
            self.input(Field::Otp)
                .update(cx, |s, cx| s.set_value("", w, cx));
        }
        self.mode = mode;
        self.feedback = None;
        self.errors = [None; 11];
        self.scroll.set_offset(Default::default());
        self.set_visible(false, w, cx);
        self.focus_form(w, cx);
        cx.notify()
    }

    pub fn set_visible(&mut self, visible: bool, w: &mut Window, cx: &mut Context<Self>) {
        self.visible = visible;
        for field in Field::ALL.into_iter().filter(|field| field.secret()) {
            self.input(field)
                .update(cx, |s, cx| s.set_masked(!visible, w, cx));
        }
        cx.notify()
    }

    pub fn edit_username(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if self.pending.is_none() {
            self.stage = Stage::ChoosingName { confirm: false };
            self.focus(Field::Username, w, cx);
            cx.notify();
        }
    }

    fn choose_username(&mut self, confirm: bool, w: &mut Window, cx: &mut Context<Self>) {
        if self.pending.is_some() {
            return;
        }
        let name = self.value(Field::Username, cx).trim().to_owned();
        if let Some(error) = profile_problem(Field::Username, &name) {
            self.errors[Field::Username as usize] = Some(error);
            self.focus(Field::Username, w, cx);
            return cx.notify();
        }
        if !confirm {
            self.stage = Stage::ChoosingName { confirm: true };
            w.focus(&self.stops[Stop::Back as usize], cx);
            return cx.notify();
        }
        let auth = self.auth.clone();
        self.run(
            Pending::Form,
            async move { auth.choose_username(name).await },
            |s, result, w, cx| match result {
                Ok(profile) => s.signed_in(Ok(profile), w, cx),
                Err(message) => {
                    s.edit_username(w, cx);
                    s.fail("Chưa lưu được tên", message, w, cx);
                }
            },
            w,
            cx,
        )
    }

    pub fn dismiss(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if matches!(self.stage, Stage::ChoosingName { confirm: true }) {
            self.edit_username(w, cx)
        } else if self.pending.is_some() {
            self.cancel(w, cx)
        } else if self.feedback.take().is_some() {
            self.focus_form(w, cx);
            cx.notify()
        } else if self.mode == Mode::Verify && matches!(self.stage, Stage::SignedOut) {
            self.set_mode(Mode::Register, w, cx)
        } else if self.mode != Mode::Login && matches!(self.stage, Stage::SignedOut) {
            self.set_mode(Mode::Login, w, cx)
        }
    }

    pub fn submit(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if let Stage::ChoosingName { confirm } = self.stage {
            return self.choose_username(confirm, w, cx);
        }
        if self.pending.is_some() || !matches!(self.stage, Stage::SignedOut) {
            return;
        }
        self.feedback = None;
        let password = self.value(Field::Password, cx);
        let fields = self.mode.fields();
        for field in fields {
            self.errors[*field as usize] =
                problem(*field, &self.value(*field, cx), Some(&password));
        }
        if let Some(field) = fields.iter().find(|field| self.error(**field).is_some()) {
            self.focus(*field, w, cx);
            cx.notify();
            return;
        }
        match self.mode {
            Mode::Login => {
                let name = self.value(Field::LoginName, cx).trim().to_owned();
                let password = self.value(Field::LoginPassword, cx);
                self.run(
                    Pending::Form,
                    self.auth.password_login(name, password),
                    Self::signed_in,
                    w,
                    cx,
                );
            }
            Mode::Forgot => {
                let recovery = self.recovery.clone();
                let email = self.value(Field::RecoveryEmail, cx).trim().to_owned();
                self.run(
                    Pending::Form,
                    async move { recovery.forgot(email).await },
                    Self::requested,
                    w,
                    cx,
                );
            }
            Mode::Register => self.send_code(w, cx),
            Mode::Verify => {
                let Some(date) = birth_date(&self.value(Field::Birth, cx)) else {
                    return self.set_mode(Mode::Register, w, cx);
                };
                let input = Registration {
                    challenge_id: self.challenge_id.clone(),
                    otp: self.value(Field::Otp, cx),
                    username: self.value(Field::Username, cx),
                    full_name: self.value(Field::FullName, cx),
                    email: self.value(Field::Email, cx),
                    phone: phone(&self.value(Field::Phone, cx)),
                    date_of_birth: date.format("%Y-%m-%d").to_string(),
                    password,
                };
                self.run(
                    Pending::Form,
                    auth::register(input),
                    Self::registered,
                    w,
                    cx,
                );
            }
        }
    }

    pub fn send_code(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if self.pending.is_some()
            || self.resend_in != 0
            || !matches!(self.mode, Mode::Register | Mode::Verify)
        {
            return;
        }
        self.sending_code = true;
        self.feedback = None;
        let work = auth::request_otp(
            self.value(Field::Username, cx),
            self.value(Field::Email, cx),
        );
        self.run(Pending::Form, work, Self::code_sent, w, cx);
    }

    fn code_sent(
        &mut self,
        result: Result<String, String>,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.sending_code = false;
        let id = match result {
            Ok(id) => id,
            Err(message) => return self.fail("Chưa gửi được mã", message, w, cx),
        };
        self.challenge_id = id.clone();
        self.input(Field::Otp)
            .update(cx, |s, cx| s.set_value("", w, cx));
        self.set_mode(Mode::Verify, w, cx);
        self.resend_in = 60;
        let start = std::time::Instant::now();
        cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(Duration::from_secs(1)).await;
                if !this
                    .update(cx, |s, cx| {
                        if s.challenge_id != id {
                            return false;
                        }
                        s.resend_in = 60u64.saturating_sub(start.elapsed().as_secs());
                        cx.notify();
                        s.resend_in != 0
                    })
                    .unwrap_or(false)
                {
                    break;
                }
            }
        })
        .detach();
    }

    pub fn google_login(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if self.pending.is_some() || !self.google {
            return;
        }
        self.feedback = None;
        self.errors = [None; 11];
        self.run(
            Pending::Google,
            self.auth.google_login(),
            |s, result, w, cx| {
                w.activate_window();
                s.signed_in(result, w, cx)
            },
            w,
            cx,
        );
    }

    pub fn cancel(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if !self.auth.cancel() || self.pending.take().is_none() {
            return;
        }
        self.attempt += 1;
        let message = match self.mode {
            Mode::Login => None,
            Mode::Forgot => {
                Some("Email có thể đã được gửi. Hãy kiểm tra hộp thư trước khi thử lại.")
            }
            Mode::Register => Some("Hãy yêu cầu mã mới sau 60 giây."),
            Mode::Verify if self.sending_code => Some("Hãy yêu cầu mã mới sau 60 giây."),
            Mode::Verify => {
                Some("Tài khoản có thể đã được tạo. Hãy thử đăng nhập trước khi tạo lại.")
            }
        };
        self.sending_code = false;
        self.feedback = message.map(|message| Feedback {
            error: true,
            title: "Đã dừng chờ",
            message: message.into(),
        });
        self.focus_form(w, cx);
        cx.notify()
    }

    fn run<T: Send + 'static>(
        &mut self,
        pending: Pending,
        work: impl Future<Output = Result<T, String>> + Send + 'static,
        finish: fn(&mut Self, Result<T, String>, &mut Window, &mut Context<Self>),
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.pending = Some(pending);
        self.slow = false;
        self.attempt += 1;
        let attempt = self.attempt;
        cx.notify();
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(SLOW).await;
            this.update(cx, |s, cx| {
                s.slow = s.pending == Some(Pending::Form) && s.attempt == attempt;
                cx.notify()
            })
            .ok();
        })
        .detach();
        let task = net::spawn(work);
        cx.spawn_in(w, async move |this, cx| {
            let result = task
                .await
                .unwrap_or_else(|_| Err("Chưa hoàn tất yêu cầu. Vui lòng thử lại.".into()));
            this.update_in(cx, |s, w, cx| {
                if s.attempt != attempt {
                    return;
                }
                s.pending = None;
                finish(s, result, w, cx);
                cx.notify()
            })
            .ok();
        })
        .detach();
    }

    fn fail(
        &mut self,
        title: &'static str,
        message: String,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.feedback = Some(Feedback {
            error: true,
            title,
            message,
        });
        self.scroll.set_offset(Default::default());
        self.focus_form(w, cx)
    }

    fn signed_in(
        &mut self,
        result: Result<Profile, String>,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let profile = match result {
            Ok(profile) => profile,
            Err(message) => return self.fail("Chưa thể đăng nhập", message, w, cx),
        };
        if profile.needs_username {
            self.stage = Stage::ChoosingName { confirm: false };
            self.feedback = None;
            self.errors = [None; 11];
            self.scroll.set_offset(Default::default());
            for field in [Field::Username, Field::LoginName, Field::LoginPassword] {
                self.input(field).update(cx, |s, cx| s.set_value("", w, cx));
            }
            self.focus_form(w, cx);
            return cx.notify();
        }
        self.input(Field::LoginName)
            .update(cx, |s, cx| s.set_value(profile.username, w, cx));
        self.input(Field::LoginPassword)
            .update(cx, |s, cx| s.set_value("", w, cx));
        self.set_visible(false, w, cx);
        self.feedback = None;
        self.unsure = false;
        let workspace = cx.new(|cx| Workspace::new(self.auth.clone(), w, cx));
        cx.subscribe_in(&workspace, w, |s, _, event, w, cx| match event {
            workspace::Event::SignOut => s.sign_out(Reason::Manual, w, cx),
            workspace::Event::ChangePassword => s.change_password(w, cx),
            workspace::Event::Expired => s.sign_out(Reason::Expired, w, cx),
        })
        .detach();
        if self.password_form.is_none() {
            workspace.update(cx, |s, cx| s.focus(w, cx));
        }
        if let Some(code) = self.invite.take() {
            workspace.update(cx, |s, cx| s.invited(code, w, cx));
        }
        self.stage = Stage::SignedIn(workspace);
        let auth = self.auth.clone();
        let task = net::spawn(async move { auth.expired().await });
        cx.spawn_in(w, async move |this, cx| {
            if task.await.unwrap_or(false) {
                this.update_in(cx, |s, w, cx| s.sign_out(Reason::Expired, w, cx))
                    .ok();
            }
        })
        .detach();
    }

    fn requested(&mut self, result: Result<(), String>, w: &mut Window, cx: &mut Context<Self>) {
        match result {
            Ok(()) => {
                self.feedback = Some(Feedback {
                    error: false,
                    title: "Kiểm tra hộp thư",
                    message: "Nếu địa chỉ đã đăng ký, bạn sẽ nhận được email. Giữ cửa sổ này mở và bấm liên kết trong thư trên máy này trong vòng 15 phút.".into(),
                });
                w.focus(&self.stops[Stop::Submit as usize], cx)
            }
            Err(message) if message.contains("thử lại") => {
                self.fail("Chưa gửi được yêu cầu", message, w, cx)
            }
            Err(message) => {
                let message = format!("{message} Hãy thử lại sau ít phút.");
                self.fail("Chưa gửi được yêu cầu", message, w, cx)
            }
        }
    }

    fn registered(
        &mut self,
        result: Result<Option<Profile>, String>,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match result {
            Ok(None) => {
                self.set_mode(Mode::Register, w, cx);
                self.fail(
                    "Chưa tạo được tài khoản",
                    "Tên đăng nhập hoặc email đã được sử dụng. Đổi một trong hai rồi thử lại. Nếu đây là tài khoản của bạn, hãy quay lại đăng nhập hoặc chọn Quên mật khẩu."
                        .into(),
                    w,
                    cx,
                );
                for field in [Field::Username, Field::Email] {
                    self.errors[field as usize] = Some("Có thể đã được sử dụng.");
                }
            }
            Ok(Some(profile)) => {
                let password = self.value(Field::Password, cx);
                for field in Mode::Register.fields() {
                    self.input(*field)
                        .update(cx, |s, cx| s.set_value("", w, cx));
                }
                for (field, value) in [
                    (Field::LoginName, profile.username),
                    (Field::LoginPassword, password),
                ] {
                    self.input(field)
                        .update(cx, |s, cx| s.set_value(value, w, cx));
                }
                self.set_mode(Mode::Login, w, cx);
                self.submit(w, cx)
            }
            Err(message) => self.fail("Chưa tạo được tài khoản", message, w, cx),
        }
    }

    pub fn sign_out(&mut self, reason: Reason, w: &mut Window, cx: &mut Context<Self>) {
        if let Stage::SigningOut(current) = &mut self.stage {
            if reason == Reason::PasswordChanged {
                *current = reason;
            }
            return;
        }
        self.stage = Stage::SigningOut(reason);
        self.mode = Mode::Login;
        if reason == Reason::Expired {
            self.password_form.take_if(|form| {
                let form = form.read(cx);
                !form.resetting() && !form.saving()
            });
        }
        cx.notify();
        let auth = self.auth.clone();
        let task = net::spawn(async move { auth.logout().await });
        cx.spawn_in(w, async move |this, cx| {
            let result = task.await.unwrap_or_else(|_| {
                Err("Đã xóa phiên trên thiết bị. Chưa thể xác nhận đăng xuất tại máy chủ.".into())
            });
            this.update_in(cx, |s, w, cx| s.signed_out(result, w, cx))
                .ok();
        })
        .detach();
    }

    fn signed_out(&mut self, result: Result<(), String>, w: &mut Window, cx: &mut Context<Self>) {
        let Stage::SigningOut(reason) = self.stage else {
            return;
        };
        if reason == Reason::Manual {
            self.input(Field::LoginName)
                .update(cx, |s, cx| s.set_value("", w, cx));
        }
        self.feedback = match (reason, result) {
            (Reason::PasswordChanged, _) => Some((
                "Đã đổi mật khẩu",
                "Hãy đăng nhập lại bằng mật khẩu mới.".to_owned(),
            )),
            (_, Err(message)) => Some(("Đã đăng xuất trên thiết bị này", message)),
            (Reason::Expired, _) if self.unsure => Some((
                "Phiên đăng nhập đã kết thúc",
                "Mật khẩu có thể đã được đổi. Hãy thử đăng nhập bằng mật khẩu mới trước."
                    .to_owned(),
            )),
            (Reason::Expired, _) => Some((
                "Phiên đăng nhập đã hết hạn",
                "Vui lòng đăng nhập lại.".to_owned(),
            )),
            (Reason::Manual, _) => None,
        }
        .map(|(title, message)| Feedback {
            error: reason != Reason::PasswordChanged,
            title,
            message,
        });
        self.retry(w, cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registration_fields_report_the_first_problem() {
        let tomorrow = (chrono::Local::now() + chrono::Duration::days(1))
            .format("%d/%m/%Y")
            .to_string();
        for (field, value, valid) in [
            (Field::Username, " ", false),
            (Field::Username, "baoan", true),
            (Field::Username, "bao an", false),
            (Field::Username, "bao@an", false),
            (Field::Username, " bảo.an_1-2 ", true),
            (Field::Username, "ba\u{309}o", true),
            (Field::Phone, "abc", false),
            (Field::Phone, "+", false),
            (Field::Phone, "+84901234567", true),
            (Field::Phone, "0901 234-567", true),
            (Field::Email, "ban", false),
            (Field::Email, " ban@example.com ", true),
            (Field::Birth, "31/02/2000", false),
            (Field::Birth, "2000-01-31", false),
            (Field::Birth, "01/02/204", false),
            (Field::Birth, &tomorrow, false),
            (Field::Birth, "1/2/2004", true),
            (Field::Birth, "01022004", true),
        ] {
            assert_eq!(profile_problem(field, value).is_none(), valid, "{value}");
        }
        let sample = format!("Aa!{:05}", rand::random::<u16>());
        assert!(problem(Field::Password, &sample[..3], None).is_some());
        assert!(problem(Field::Password, &sample, None).is_none());
        assert!(problem(Field::Confirm, &sample, Some(&sample)).is_none());
        assert!(problem(Field::Confirm, &sample, Some(&sample[..7])).is_some());
        for (value, shaped) in [
            ("31/02/2030", true),
            ("31022030", true),
            ("2000-01-31", false),
            ("01/02/204", false),
        ] {
            assert_eq!(dated(value), shaped, "{value}");
        }
        assert_eq!(birth_date("01/02/2004").unwrap().to_string(), "2004-02-01");
    }
}
