use axum::http::Method;
use chrono::Utc;
use gpui::{Context, Div, Entity, Window, div, prelude::*, px};
use gpui_component::{
    Sizable, WindowExt,
    button::{Button, ButtonVariants},
    checkbox::Checkbox,
    input::{Input, InputEvent, InputState},
    live_region::LiveRegion,
    radio::{Radio, RadioGroup},
    spinner::Spinner,
};
use gpui_kit_assets::IconName;
use serde::Deserialize;
use serde_json::{Map, Value, json};

use super::{
    DRAFT, Event, Workspace,
    act::*,
    join::{Picked, pick, picker},
    parts::*,
    voice::Devices,
};
use crate::{
    clock,
    design::{self, *},
    model::plain,
    net::{self, password::valid_email, workspace::Fault},
    password_form::{alert, limited},
    saved, spelling,
};

const PHONE: usize = 15;
const PRIVACY: &str = "Sở thích và quyền riêng tư trong Khám phá";
const SHOWN: std::time::Duration = std::time::Duration::from_secs(3);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Page {
    Profile,
    Display,
    Language,
    Devices,
    Messages,
}

type Entry = (
    Page,
    IconName,
    &'static str,
    &'static [(&'static str, &'static str)],
);

const PAGES: [Entry; 5] = [
    (
        Page::Profile,
        IconName::User,
        "Hồ sơ",
        &[
            ("Ảnh đại diện", "avatar hình cá nhân"),
            ("Tên đăng nhập", "username đổi tên tài khoản"),
            ("Họ và tên", "đổi tên hiển thị"),
            ("Email", "thư điện tử mail"),
            ("Số điện thoại", "sđt phone"),
            ("Mật khẩu", "password đổi bảo mật"),
        ],
    ),
    (
        Page::Display,
        IconName::Monitor,
        "Hiển thị",
        &[
            ("Hiện trợ lý Mochi trên thanh bên", "trợ lý giọng nói"),
            ("Tin nhắn gọn hơn", "giao diện thu gọn khoảng cách"),
            (
                "Chữ trò chuyện lớn",
                "tăng cỡ chữ to font giao diện trợ năng",
            ),
            ("Giảm chuyển động", "hiệu ứng animation giao diện trợ năng"),
            ("Tăng tương phản", "màu sắc chữ đậm viền giao diện trợ năng"),
        ],
    ),
    (
        Page::Language,
        IconName::Clock,
        "Chính tả và thời gian",
        &[
            ("Kiểm tra chính tả", "lỗi gõ chữ"),
            ("Ngôn ngữ xem trước", "tiếng Việt English tiếng Anh"),
            ("Múi giờ", "thời gian khu vực"),
            ("Định dạng giờ", "thời gian 12 24"),
            ("Định dạng ngày", "thời gian tháng"),
        ],
    ),
    (
        Page::Devices,
        IconName::Mic,
        "Thiết bị và quyền",
        &[
            ("Micro", "mic âm thanh giọng nói thu thử quyền"),
            ("Loa hoặc tai nghe", "âm thanh tiếng nghe thử"),
            ("Camera", "webcam hình video thử quyền"),
            ("Quyền trong Windows", "cho phép"),
        ],
    ),
    (
        Page::Messages,
        IconName::MessageSquare,
        "Tin nhắn",
        &[("Kiểm tra chính tả", "lỗi gõ chữ")],
    ),
];

fn matches(query: &str, words: &str) -> bool {
    let exact = query.to_lowercase();
    let bare = plain(query);
    let (query, words) = match exact == bare {
        true => (bare, plain(words)),
        false => (exact, words.to_lowercase()),
    };
    query
        .split_whitespace()
        .all(|term| words.split_whitespace().any(|word| word.starts_with(term)))
}

fn found(query: &str) -> impl Iterator<Item = (&'static Entry, Vec<&'static str>)> {
    let query = query.trim().to_owned();
    PAGES.iter().filter_map(move |entry| {
        if query.is_empty() {
            return Some((entry, Vec::new()));
        }
        let options = entry.3.iter();
        let options = options.filter(|(name, more)| matches(&query, &format!("{name} {more}")));
        let options: Vec<_> = options.map(|(name, _)| *name).collect();
        (!options.is_empty() || matches(&query, entry.2)).then_some((entry, options))
    })
}

const TAKEN: &str = "Email này đã có tài khoản khác dùng.";

#[derive(Clone, Copy, PartialEq, Eq)]
enum Part {
    Face,
    Details,
}

#[derive(Clone, Debug, Deserialize)]
struct Details {
    #[serde(default)]
    email_verification: Option<String>,
    username: String,
    full_name: String,
    email: String,
    phone: Option<String>,
}

enum Load {
    Loading,
    Failed,
    Ready(Details),
}

struct EmailCheck {
    workspace: Entity<Workspace>,
    personal: Entity<Personal>,
    email: String,
    password: Entity<InputState>,
    google: bool,
    sign_out: bool,
    cancel: Option<tokio_util::sync::CancellationToken>,
    problem: Option<String>,
}

impl EmailCheck {
    fn submit(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let workspace = self.workspace.read(cx);
        if workspace.working {
            return;
        }
        self.problem = None;
        cx.notify();
        let mut body = self.personal.read(cx).changes(cx);
        if body.get("email").and_then(Value::as_str) != Some(self.email.as_str()) {
            return w.close_dialog(cx);
        }
        if self.google {
            let Some(session) = self.workspace.read(cx).auth.session() else {
                return;
            };
            self.cancel = Some(session.cancel.child_token());
        } else {
            let password = self.password.read(cx).value().to_string();
            if password.is_empty() {
                self.problem = Some("Nhập mật khẩu hiện tại để đổi email.".into());
                return begin(&self.password, w, cx);
            }
            body.insert("current_password".into(), Value::String(password));
            self.password.update(cx, |f, cx| f.set_value("", w, cx));
        }
        self.personal.update(cx, |form, cx| {
            form.submit(body, self.sign_out, self.cancel.clone(), w, cx)
        });
    }
}

impl Render for EmailCheck {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let workspace = self.workspace.read(cx);
        let busy = workspace.working;
        let label = match (self.google, busy, self.sign_out) {
            (true, true, _) => "Đang chờ Google…",
            (_, true, _) => "Đang lưu…",
            (true, _, _) => "Xác nhận với Google",
            (_, _, true) => "Lưu và đăng xuất",
            _ => "Lưu hồ sơ",
        };
        col()
            .gap(px(M))
            .child(text("Email mới", LABEL, DIM))
            .child(
                div()
                    .text_size(px(BODY))
                    .whitespace_normal()
                    .child(self.email.clone()),
            )
            .when(self.google, |d| {
                d.child(text(
                    "Chọn đúng tài khoản Google đang dùng để xác nhận.",
                    LABEL,
                    INK,
                ))
            })
            .when(!self.google, |d| {
                d.child(field(&self.password, "Mật khẩu hiện tại", "", None, busy))
            })
            .children(self.problem.clone().map(alert))
            .child(
                row()
                    .flex_wrap()
                    .gap(px(S))
                    .justify_end()
                    .child(if self.google && busy {
                        Button::new("stop-google")
                            .label("Hủy chờ")
                            .on_click(cx.listener(|s, _, _, _| {
                                if let Some(cancel) = &s.cancel {
                                    cancel.cancel();
                                }
                            }))
                    } else {
                        cancel(busy)
                    })
                    .child(
                        confirm(label, busy)
                            .label(label)
                            .on_click(cx.listener(|s, _, w, cx| s.submit(w, cx))),
                    ),
            )
    }
}

pub struct Personal {
    workspace: Entity<Workspace>,
    search: Entity<InputState>,
    name: Entity<InputState>,
    email: Entity<InputState>,
    phone: Entity<InputState>,
    username: Entity<InputState>,
    load: Load,
    picked: Option<Picked>,
    wrong: Option<String>,
    errors: [Option<&'static str>; 4],
    asked: Part,
    devices: Option<Entity<Devices>>,
}

fn faults(name: &str, email: &str, phone: &str, had_phone: bool) -> [Option<&'static str>; 3] {
    let digits = phone.strip_prefix('+').unwrap_or(phone);
    let dialable = !digits.is_empty() && digits.bytes().all(|digit| digit.is_ascii_digit());
    [
        name.is_empty().then_some("Nhập họ và tên."),
        (!valid_email(email)).then_some("Email chưa đúng, ví dụ ban@example.com."),
        match phone.is_empty() {
            true => had_phone.then_some("Nhập số điện thoại."),
            false if !dialable => Some("Chỉ nhập chữ số, có thể bắt đầu bằng dấu +."),
            false => (digits.len() < 8).then_some("Số điện thoại cần ít nhất 8 chữ số."),
        },
    ]
}

fn username_error(value: &str) -> Option<&'static str> {
    if value.is_empty() {
        Some("Nhập tên đăng nhập.")
    } else if value.chars().count() > 50 || !crate::account::named(value) {
        Some("Dùng tối đa 50 chữ cái, chữ số hoặc các ký tự . _ -")
    } else {
        None
    }
}

impl Personal {
    fn values(&self, cx: &gpui::App) -> [String; 4] {
        [&self.name, &self.email, &self.phone, &self.username]
            .map(|field| field.read(cx).value().trim().to_owned())
    }

    fn changes(&self, cx: &gpui::App) -> Map<String, Value> {
        let Load::Ready(old) = &self.load else {
            return Map::new();
        };
        let before = [
            old.full_name.as_str(),
            &old.email,
            old.phone.as_deref().unwrap_or_default(),
            &old.username,
        ];
        ["full_name", "email", "phone", "username"]
            .into_iter()
            .zip(self.values(cx))
            .zip(before)
            .filter(|((_, now), before)| now != before)
            .map(|((key, now), _)| (key.to_owned(), json!(now)))
            .collect()
    }

    fn edited(&self, cx: &gpui::App) -> bool {
        self.picked.is_some() || !self.changes(cx).is_empty()
    }

    fn fill(&mut self, details: Details, w: &mut Window, cx: &mut Context<Self>) {
        for (field, value) in [
            (&self.username, details.username.clone()),
            (&self.name, details.full_name.clone()),
            (&self.email, details.email.clone()),
            (&self.phone, details.phone.clone().unwrap_or_default()),
        ] {
            field.update(cx, |field, cx| field.set_value(value, w, cx))
        }
        self.errors = [None; 4];
        self.load = Load::Ready(details);
        cx.notify()
    }

    fn fetch(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.load = Load::Loading;
        let auth = self.workspace.read(cx).auth.clone();
        let task = net::spawn(async move { auth.call(Method::GET, "users/me", None).await });
        cx.spawn_in(w, async move |this, cx| {
            let result = task.await.ok().and_then(Result::ok);
            this.update_in(cx, |s, w, cx| match result {
                Some(details) => s.fill(details, w, cx),
                None => {
                    s.load = Load::Failed;
                    cx.notify()
                }
            })
            .ok();
        })
        .detach();
        cx.notify()
    }

    fn save(&mut self, sign_out: bool, w: &mut Window, cx: &mut Context<Self>) {
        let Load::Ready(old) = &self.load else {
            return;
        };
        let body = self.changes(cx);
        if body.is_empty() || self.workspace.read(cx).working {
            return;
        }
        self.asked = Part::Details;
        let [name, email, phone, username] = self.values(cx);
        self.errors[..3].copy_from_slice(&faults(&name, &email, &phone, old.phone.is_some()));
        self.errors[3] = username_error(&username);
        if !body.contains_key("phone") {
            self.errors[2] = None
        }
        cx.notify();
        if let Some(at) = self.errors.iter().position(Option::is_some) {
            let field = [&self.name, &self.email, &self.phone, &self.username][at];
            return field.update(cx, |field, cx| field.focus(w, cx));
        }
        if body.contains_key("email") {
            let google = match old.email_verification.as_deref() {
                Some("google") => true,
                Some("password") => false,
                _ => {
                    self.errors[1] = Some("Máy chủ chưa hỗ trợ xác nhận đổi email.");
                    return;
                }
            };
            let personal = cx.entity();
            self.workspace.update(cx, |s, cx| {
                let dialog = form(cx, |workspace, cx| {
                    let password = cx.new(|cx| limited(128, true, w, cx));
                    cx.subscribe_in(
                        &password,
                        w,
                        |view: &mut EmailCheck, _, event: &InputEvent, w, cx| {
                            if matches!(event, InputEvent::PressEnter { .. }) {
                                view.submit(w, cx);
                            }
                        },
                    )
                    .detach();
                    cx.observe_in(&workspace, w, |view: &mut EmailCheck, workspace, w, cx| {
                        if workspace
                            .read(cx)
                            .problem
                            .as_deref()
                            .is_some_and(|message| message != TAKEN)
                        {
                            view.problem = workspace.update(cx, |s, _| s.problem.take());
                            if !view.google {
                                begin(&view.password, w, cx);
                            }
                            cx.notify();
                        }
                    })
                    .detach();
                    EmailCheck {
                        problem: None,
                        workspace,
                        personal,
                        password,
                        email,
                        google,
                        sign_out,
                        cancel: None,
                    }
                });
                let field = dialog.read(cx).password.clone();
                s.dialog("Xác nhận đổi email", dialog.into(), w, cx);
                if !google {
                    begin(&field, w, cx);
                }
            });
            return;
        }
        self.submit(body, sign_out, None, w, cx)
    }

    fn submit(
        &mut self,
        body: Map<String, Value>,
        sign_out: bool,
        google: Option<tokio_util::sync::CancellationToken>,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let this = cx.entity();
        self.workspace.update(cx, |s, cx| {
            let (auth, email) = (s.auth.clone(), body.contains_key("email"));
            let work = async move {
                let body_has_username = body.contains_key("username");
                let body = Value::Object(body);
                let saved = match google {
                    Some(cancel) => auth.google_profile(body, cancel).await,
                    None => {
                        auth.call::<Value>(Method::PATCH, "users/me", Some(body))
                            .await
                    }
                };
                saved.map_err(|fault| match fault.status {
                    409 if email && !body_has_username => Fault::new(409, TAKEN),
                    _ => fault,
                })
            };
            s.act(true, work, w, cx, move |s, saved, w, cx| {
                if let Ok(details) = serde_json::from_value::<Details>(saved) {
                    let _ = s.auth.remember_username(&details.username);
                    if email {
                        w.close_dialog(cx);
                    }
                    this.update(cx, |form, cx| form.fill(details, w, cx));
                    s.notice = Some("Đã lưu hồ sơ.".into());
                    if sign_out {
                        s.confirm_sign_out(true, w, cx);
                    }
                } else {
                    s.problem =
                        Some("Chưa xác nhận được hồ sơ đã lưu. Vui lòng kiểm tra lại.".into());
                }
            })
        })
    }

    fn save_face(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some(picked) = self.picked.clone() else {
            return;
        };
        self.asked = Part::Face;
        let this = cx.entity();
        self.workspace.update(cx, |s, cx| {
            let work = picked.save_face(s.auth.clone());
            s.act(true, work, w, cx, move |s, _, _, cx| {
                this.update(cx, |form, cx| {
                    form.picked = None;
                    cx.notify()
                });
                s.notice = Some("Đã đổi ảnh đại diện.".into())
            })
        })
    }

    fn drop_face(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.asked = Part::Face;
        self.workspace.update(cx, |s, cx| {
            let auth = s.auth.clone();
            let work = async move {
                let body = json!({ "avatar_upload_id": null });
                auth.call::<Value>(Method::PATCH, "users/me", Some(body))
                    .await
            };
            s.act(true, work, w, cx, |s, _, _, _| {
                s.notice = Some("Đã gỡ ảnh đại diện.".into())
            })
        })
    }

    fn heard(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if self.workspace.read(cx).personal_page != Some(Page::Devices) {
            self.devices = None
        }
        if self.workspace.read(cx).problem.as_deref() == Some(TAKEN) {
            self.workspace.update(cx, |s, _| s.problem = None);
            w.close_dialog(cx);
            self.errors[1] = Some(TAKEN);
            self.email.update(cx, |field, cx| field.focus(w, cx))
        }
    }

    fn change(&mut self, change: impl FnOnce(&mut Looks), cx: &mut Context<Self>) {
        let mut looks = looks();
        change(&mut looks);
        set_looks(looks);
        design::apply(cx);
        cx.refresh_windows();
        let task = net::spawn(saved::keep_looks());
        self.workspace.update(cx, |s, cx| {
            for chat in s.chats.values() {
                chat.update(cx, |chat, cx| chat.restyle(cx))
            }
            cx.spawn(async move |this, cx| {
                if task.await.unwrap_or(false) {
                    return;
                }
                let message = "Đã áp dụng cho phiên này. Thiết bị không cho phép lưu lựa chọn.";
                this.update(cx, |s, cx| {
                    s.notice = Some(message.into());
                    cx.notify()
                })
                .ok();
            })
            .detach()
        })
    }

    fn toggle(
        &self,
        id: &'static str,
        label: &'static str,
        about: &'static str,
        on: bool,
        set: fn(&mut Looks, bool),
        cx: &mut Context<Self>,
    ) -> Div {
        let on_top = self.workspace.read(cx).sought_name() == Some(label);
        div()
            .rounded(px(RADIUS))
            .when(on_top, |d| d.bg(rgb(PICK)))
            .child(
                Checkbox::new(id)
                    .large()
                    .checked(on)
                    .accessibility_label(format!("{label}. {about}"))
                    .child(
                        col()
                            .pb(px(XS))
                            .gap(px(XS))
                            .child(label)
                            .child(text(about, SMALL, DIM)),
                    )
                    .on_click(cx.listener(move |s, on: &bool, _, cx| {
                        let on = *on;
                        s.change(|looks| set(looks, on), cx)
                    })),
            )
    }

    fn profile(&self, cx: &mut Context<Self>) -> Div {
        let workspace = self.workspace.read(cx);
        let working = workspace.working;
        let Some(data) = workspace.data.clone() else {
            return div();
        };
        let face = workspace
            .portrait(&data.profile, ENTRY, false)
            .into_any_element();
        let scroll = workspace.personal_scroll.clone();
        let sought_name = workspace.sought_name();
        let busy = |part| working && self.asked == part;
        let problem = |part| {
            let problem = workspace.problem.clone();
            problem.filter(|_| self.asked == part).map(alert)
        };
        let (face_problem, details_problem) = (problem(Part::Face), problem(Part::Details));
        let button = |id: &'static str, label: &'static str| {
            Button::new(id)
                .large()
                .h(px(TARGET))
                .off(working)
                .label(label)
        };
        let picture = col()
            .gap(px(S))
            .child(picker(
                self.picked.as_ref(),
                face,
                ENTRY,
                ENTRY / 2.,
                tool("pick-face", IconName::ImagePlus, "Chọn ảnh đại diện")
                    .off(working)
                    .on_click(cx.listener(|_, _, w, cx| {
                        pick(w, cx, |s: &mut Self, picked, _| match picked {
                            Ok(picked) => (s.picked, s.wrong) = (Some(picked), None),
                            Err(message) => s.wrong = Some(message),
                        })
                    })),
            ))
            .children(self.wrong.clone().map(alert))
            .children(face_problem)
            .when(
                self.picked.is_none() && data.profile.avatar_url.is_some(),
                |d| {
                    d.child(
                        row().child(
                            button("remove-face", "Gỡ ảnh đại diện")
                                .icon(icon(IconName::Trash))
                                .on_click(cx.listener(|s, _, w, cx| s.drop_face(w, cx))),
                        ),
                    )
                },
            )
            .when(self.picked.is_some(), |d| {
                d.child(
                    row()
                        .gap(px(S))
                        .child(
                            button(
                                "save-face",
                                match busy(Part::Face) {
                                    true => "Đang lưu ảnh…",
                                    false => "Lưu ảnh đại diện",
                                },
                            )
                            .primary()
                            .on_click(cx.listener(|s, _, w, cx| s.save_face(w, cx))),
                        )
                        .child(
                            tool("drop-face", IconName::X, "Bỏ ảnh đã chọn")
                                .off(working)
                                .on_click(cx.listener(|s, _, _, cx| {
                                    s.picked = None;
                                    s.workspace.update(cx, |s, _| s.problem = None);
                                    cx.notify()
                                })),
                        ),
                )
            });
        let details = match &self.load {
            Load::Loading => row()
                .gap(px(S))
                .child(Spinner::new())
                .child(LiveRegion::new("loading-profile", "Đang tải hồ sơ…")),
            Load::Failed => col()
                .gap(px(M))
                .items_start()
                .child(alert("Chưa tải được hồ sơ.".into()))
                .child(
                    button("reload-profile", "Thử lại")
                        .on_click(cx.listener(|s, _, w, cx| s.fetch(w, cx))),
                ),
            Load::Ready(old) => {
                let changes = self.changes(cx);
                let dirty = !changes.is_empty();
                let email = match changes.contains_key("email") {
                    true => "Liên kết đặt lại mật khẩu đã gửi tới email cũ sẽ hết hiệu lực.",
                    false => "",
                };
                let error = |at: usize| self.errors[at].map(Into::into);
                let restored = old.clone();
                col()
                    .gap(px(M))
                    .child(sought(
                        "keep-username",
                        &scroll,
                        sought_name == Some("Tên đăng nhập"),
                        field(
                            &self.username,
                            "Tên đăng nhập",
                            "Ví dụ bao.an_21",
                            error(3),
                            working,
                        ),
                    ))
                    .child(sought(
                        "keep-full-name",
                        &scroll,
                        sought_name == Some("Họ và tên"),
                        field(
                            &self.name,
                            "Họ và tên",
                            full(&self.name, cx),
                            error(0),
                            working,
                        ),
                    ))
                    .child(sought(
                        "keep-email",
                        &scroll,
                        sought_name == Some("Email"),
                        field(&self.email, "Email", email, error(1), working),
                    ))
                    .child(sought(
                        "keep-phone",
                        &scroll,
                        sought_name == Some("Số điện thoại"),
                        field(
                            &self.phone,
                            "Số điện thoại",
                            match self.phone.read(cx).value().len() {
                                PHONE.. => "Đã đủ 15 ký tự, không nhập thêm được.",
                                _ => {
                                    "Ít nhất 8 chữ số, tối đa 15 ký tự. Có thể bắt đầu bằng dấu +."
                                }
                            },
                            error(2),
                            working,
                        ),
                    ))
                    .child(kept(
                        "keep-save-profile",
                        &scroll,
                        false,
                        col().gap(px(S)).children(details_problem).child(
                            row()
                                .flex_wrap()
                                .gap(px(M))
                                .child(
                                    button(
                                        "save-profile",
                                        if busy(Part::Details) {
                                            "Đang lưu…"
                                        } else {
                                            "Lưu hồ sơ"
                                        },
                                    )
                                    .primary()
                                    .icon(icon(IconName::Check))
                                    .off(working || !dirty)
                                    .on_click(cx.listener(|s, _, w, cx| s.save(false, w, cx))),
                                )
                                .when(dirty && self.picked.is_none(), |d| {
                                    d.child(
                                        button("save-sign-out", "Lưu và đăng xuất")
                                            .off(working)
                                            .on_click(
                                                cx.listener(|s, _, w, cx| s.save(true, w, cx)),
                                            ),
                                    )
                                })
                                .when(dirty, |d| {
                                    d.child(button("drop-profile", "Bỏ thay đổi").on_click(
                                        cx.listener(move |s, _, w, cx| {
                                            s.fill(restored.clone(), w, cx)
                                        }),
                                    ))
                                    .child(
                                        LiveRegion::new("unsaved", "Có thay đổi chưa lưu.")
                                            .text_size(px(LABEL))
                                            .text_color(rgb(DIM)),
                                    )
                                }),
                        ),
                    ))
            }
        };
        col()
            .gap(px(XL))
            .child(sought(
                "keep-face",
                &scroll,
                sought_name == Some("Ảnh đại diện"),
                picture,
            ))
            .child(details)
            .child(sought(
                "keep-password",
                &scroll,
                sought_name == Some("Mật khẩu"),
                col()
                    .gap(px(S))
                    .items_start()
                    .pt(px(XL))
                    .border_t_1()
                    .border_color(rgb(LINE))
                    .child(heading("Mật khẩu", LABEL, 3))
                    .child(
                        button("change-password", "Đổi mật khẩu…")
                            .icon(icon(IconName::KeyRound))
                            .on_click(cx.listener(|s, _, _, cx| {
                                s.workspace
                                    .update(cx, |_, cx| cx.emit(Event::ChangePassword))
                            })),
                    ),
            ))
    }

    fn display(&self, cx: &mut Context<Self>) -> Div {
        let looks = looks();
        let now = chrono::Utc::now();
        let sample = |name: &'static str, time: String, words: &'static str| {
            col()
                .gap(px(if looks.condensed { 0. } else { XS }))
                .child(
                    row()
                        .gap(px(S))
                        .child(strong(name, LABEL))
                        .child(caption(time, TIME, DIM)),
                )
                .child(text(words, speech(), INK).line_height(px(speech() * 1.5)))
        };
        col()
            .gap(px(L))
            .child(text("Áp dụng ngay và lưu trên thiết bị này.", LABEL, DIM))
            .child(
                tick("show-mochi", "Hiện trợ lý Mochi trên thanh bên")
                    .checked(!self.workspace.read(cx).mochi.hidden)
                    .on_click(cx.listener(|s, on: &bool, _, cx| {
                        s.workspace.update(cx, |s, cx| {
                            s.mochi.hidden = !on;
                            cx.notify();
                        })
                    })),
            )
            .child(self.toggle(
                "condensed",
                "Tin nhắn gọn hơn",
                "Giảm khoảng cách giữa các tin nhắn.",
                looks.condensed,
                |looks, on| looks.condensed = on,
                cx,
            ))
            .child(self.toggle(
                "large",
                "Chữ trò chuyện lớn",
                "Tăng cỡ chữ nội dung tin nhắn.",
                looks.large,
                |looks, on| looks.large = on,
                cx,
            ))
            .child(self.toggle(
                "still",
                "Giảm chuyển động",
                "Tắt hiệu ứng chuyển động. Lựa chọn giảm chuyển động của Windows luôn được áp dụng.",
                looks.still,
                |looks, on| looks.still = on,
                cx,
            ))
            .child(self.toggle(
                "contrast",
                "Tăng tương phản",
                "Làm đậm chữ phụ, viền và đường phân cách.",
                looks.contrast,
                |looks, on| looks.contrast = on,
                cx,
            ))
            .child(
                col()
                    .gap(px(M))
                    .pt(px(XL))
                    .border_t_1()
                    .border_color(rgb(LINE))
                    .child(heading("Xem trước tin nhắn", LABEL, 3))
                    .child(
                        col()
                            .gap(px(if looks.condensed { XS } else { L }))
                            .child(sample(
                                "Bạn",
                                crate::clock::hour(now - chrono::TimeDelta::minutes(1)),
                                "Hẹn gặp mọi người trong phòng trò chuyện!",
                            ))
                            .child(sample(
                                "SpaceLess",
                                crate::clock::hour(now),
                                "Không gian quen thuộc, dễ đọc hơn.",
                            )),
                    ),
            )
    }

    fn choose(
        &self,
        id: &'static str,
        title: &'static str,
        options: &[String],
        at: usize,
        set: fn(&mut Looks, usize),
        cx: &mut Context<Self>,
    ) -> Div {
        let group = options.iter().enumerate().fold(
            RadioGroup::vertical(id).selected_index(Some(at)),
            |group, (index, label)| {
                group.child(
                    Radio::new((id, index))
                        .large()
                        .py(px(XS))
                        .label(label.clone()),
                )
            },
        );
        col().gap(px(S)).child(strong(title, LABEL)).child(
            div()
                .id((id, options.len()))
                .role(gpui::Role::Group)
                .aria_label(title)
                .child(group.on_click(cx.listener(move |s, at: &usize, _, cx| {
                    let at = *at;
                    s.change(|looks| set(looks, at), cx)
                }))),
        )
    }

    fn spelling_toggle(&self, cx: &mut Context<Self>) -> Div {
        self.toggle(
            "spelling",
            "Kiểm tra chính tả",
            if spelling::knows_vietnamese() {
                "Gạch chân từ có thể sai khi soạn tin nhắn. Lưu trên thiết bị này."
            } else {
                "Gạch chân từ có thể sai khi soạn tin tiếng Anh. Windows trên máy này chưa có bộ kiểm tra tiếng Việt."
            },
            !looks().unchecked,
            |looks, on| looks.unchecked = !on,
            cx,
        )
    }

    fn language(&self, cx: &mut Context<Self>) -> Div {
        let scroll = self.workspace.read(cx).personal_scroll.clone();
        let sought_name = self.workspace.read(cx).sought_name();
        let (looks, now) = (looks(), Utc::now());
        let choices = [
            self.choose(
                "preview-language",
                "Ngôn ngữ xem trước",
                &["Tiếng Việt".into(), "English".into()],
                looks.english_preview as usize,
                |looks, at| looks.english_preview = at == 1,
                cx,
            ),
            self.choose(
                "zone",
                "Múi giờ",
                &clock::ZONES.map(|(name, _)| name.to_owned()),
                looks.zone,
                |looks, at| looks.zone = at,
                cx,
            ),
            self.choose(
                "hours",
                "Định dạng giờ",
                &["24 giờ (20:30)".into(), "12 giờ (8:30 CH)".into()],
                looks.halves as usize,
                |looks, at| looks.halves = at == 1,
                cx,
            ),
            self.choose(
                "dates",
                "Định dạng ngày",
                &[
                    "Ngày đứng trước (31/12/2026)".into(),
                    "Tháng đứng trước (12/31/2026)".into(),
                ],
                looks.month_first as usize,
                |looks, at| looks.month_first = at == 1,
                cx,
            ),
        ];
        col()
            .gap(px(XL))
            .child(self.spelling_toggle(cx))
            .child(
                col()
                    .gap(px(L))
                    .pt(px(XL))
                    .border_t_1()
                    .border_color(rgb(LINE))
                    .child(heading("Ngày và giờ", LABEL, 3))
                    .child(text(
                        "Ngôn ngữ chỉ đổi mẫu xem trước. Múi giờ và định dạng áp dụng cho tin nhắn và thông báo.",
                        LABEL,
                        DIM,
                    ))
                    .child(
                        div()
                            .p(px(L))
                            .rounded(px(BOX))
                            .bg(rgb(PANEL))
                            .child(LiveRegion::new("sample", format!(
                                "{}  ·  {}",
                                clock::preview(now, looks),
                                clock::date(clock::day(now))
                            ))),
                    )
                    .children(
                        choices
                            .into_iter()
                            .enumerate()
                            .map(|(at, choice)| {
                                let names = ["Ngôn ngữ xem trước", "Múi giờ", "Định dạng giờ", "Định dạng ngày"];
                                let on = sought_name == Some(names[at]);
                                sought(("keep-choice", at), &scroll, on, choice)
                            }),
                    ),
            )
    }
}

impl Render for Personal {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        match self.workspace.read(cx).personal_page {
            Some(Page::Profile) => self.profile(cx),
            Some(Page::Display) => self.display(cx),
            Some(Page::Messages) => col().gap(px(L)).child(self.spelling_toggle(cx)).child(text(
                "Lựa chọn này cũng áp dụng trong mục Chính tả và thời gian.",
                LABEL,
                DIM,
            )),
            Some(Page::Language) => self.language(cx),
            Some(Page::Devices) => div().children(self.devices.clone()),
            None => div(),
        }
    }
}

impl Workspace {
    fn personal(&mut self, w: &mut Window, cx: &mut Context<Self>) -> Entity<Personal> {
        if let Some(view) = &self.personal {
            return view.clone();
        }
        let view = form(cx, |workspace, cx| {
            let fields =
                [NAME, NAME, PHONE, 50].map(|limit| cx.new(|cx| limited(limit, false, w, cx)));
            for (at, field) in fields.iter().enumerate() {
                cx.subscribe_in(
                    field,
                    w,
                    move |s: &mut Personal, _, e: &InputEvent, w, cx| {
                        match e {
                            InputEvent::PressEnter { .. } => s.save(false, w, cx),
                            InputEvent::Change => s.errors[at] = None,
                            _ => return,
                        }
                        cx.notify()
                    },
                )
                .detach();
            }
            let [name, email, phone, username] = fields;
            cx.observe_in(&workspace, w, |s: &mut Personal, _, w, cx| s.heard(w, cx))
                .detach();
            Personal {
                workspace,
                search: cx.new(|cx| InputState::new(w, cx).placeholder("Tìm cài đặt")),
                name,
                email,
                phone,
                username,
                load: Load::Loading,
                picked: None,
                wrong: None,
                errors: [None; 4],
                asked: Part::Details,
                devices: None,
            }
        });
        let search = view.read(cx).search.clone();
        cx.observe(&search, |_, _, cx| cx.notify()).detach();
        cx.subscribe_in(&search, w, |s, search, e: &InputEvent, w, cx| {
            let query = search.read(cx).value();
            if let InputEvent::PressEnter { .. } = e {
                if let Some((entry, hit)) = found(&query).next() {
                    s.seek(hit, cx);
                    s.personalize(entry.0, w, cx)
                } else if matches(&query, PRIVACY) {
                    s.interests(false, w, cx)
                }
            }
        })
        .detach();
        self.personal = Some(view.clone());
        view
    }

    pub fn sought_name(&self) -> Option<&'static str> {
        self.sought.as_ref().map(|(name, _)| *name)
    }

    fn seek(&mut self, options: Vec<&'static str>, cx: &mut Context<Self>) {
        self.sought = options.first().map(|name| {
            let fade = cx.spawn(async move |this, cx| {
                cx.background_executor().timer(SHOWN).await;
                this.update(cx, |s, cx| {
                    s.sought = None;
                    cx.notify()
                })
                .ok();
            });
            (*name, fade)
        });
        cx.notify()
    }

    pub(super) fn retry_profile(&self, w: &mut Window, cx: &mut Context<Self>) {
        if let Some(view) = &self.personal
            && matches!(view.read(cx).load, Load::Failed)
        {
            let view = view.clone();
            w.defer(cx, move |w, cx| {
                view.update(cx, |view, cx| view.fetch(w, cx))
            })
        }
    }

    pub fn personalize(&mut self, page: Page, w: &mut Window, cx: &mut Context<Self>) {
        let view = self.personal(w, cx);
        if self.personal_page.is_none() {
            let search = view.read(cx).search.clone();
            search.update(cx, |search, cx| {
                search.set_value("", w, cx);
                search.focus(w, cx)
            });
            if !view.read(cx).edited(cx) {
                let view = view.clone();
                w.defer(cx, move |w, cx| {
                    view.update(cx, |view, cx| view.fetch(w, cx))
                })
            }
        }
        if self.personal_page != Some(page) {
            self.personal_scroll.set_offset(Default::default());
            if page == Page::Devices {
                let devices = self.device_form(true, cx);
                view.update(cx, |view, _| view.devices = Some(devices))
            }
        }
        self.personal_page = Some(page);
        self.notice = None;
        self.problem = None;
        cx.notify()
    }

    pub fn personal_edited(&self, cx: &gpui::App) -> bool {
        let view = self.personal.as_ref();
        view.is_some_and(|view| view.read(cx).edited(cx))
    }

    fn clear_settings_search(&mut self, w: &mut Window, cx: &mut Context<Self>) -> bool {
        let search = self
            .personal
            .as_ref()
            .map(|view| view.read(cx).search.clone());
        let Some(search) = search.filter(|search| !search.read(cx).value().is_empty()) else {
            return false;
        };
        search.update(cx, |search, cx| search.set_value("", w, cx));
        true
    }

    fn leave_settings(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.personal_page = None;
        self.sought = None;
        self.problem = None;
        if self.personal_edited(cx) {
            self.notice = Some(DRAFT.into());
        }
        self.rest(w, cx)
    }

    pub(super) fn settings_dialog(
        &self,
        page: Page,
        toast: Option<Div>,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> gpui_base::Dialog {
        let workspace = cx.weak_entity();
        let nested = w.has_active_dialog(cx);
        let panel = row()
            .size_full()
            .max_w(px(SIDE + REGISTER + 2. * PAD))
            .max_h(px(MIN_H + PAD))
            .items_stretch()
            .occlude()
            .bg(rgb(PAPER))
            .border_1()
            .border_color(rgb(BORDER))
            .rounded(px(BOX))
            .shadow_lg()
            .overflow_hidden()
            .children(self.settings_bar(page, cx))
            .child(
                col()
                    .flex_1()
                    .min_w_0()
                    .child(self.settings_page(page, cx))
                    .children(toast),
            );
        gpui_base::Dialog::new(cx)
            .accessibility_label("Cài đặt người dùng")
            .focus_handle(self.personal_focus.clone())
            .layer(0, !nested)
            .flex_col()
            .backdrop(div().size_full().occlude().bg(rgb(INK).opacity(0.36)))
            .popup(
                col()
                    .flex_1()
                    .min_h_0()
                    .w_full()
                    .items_center()
                    .justify_center()
                    .p(px(L))
                    .child(panel),
            )
            .children(self.controls(nested && self.dialog_call, cx))
            .on_ok(|_, _, _| false)
            .on_open_change(move |_, reason, w, cx| {
                workspace
                    .update(cx, |s, cx| {
                        if reason == gpui_base::DialogChangeReason::Cancel
                            && (s.notice.take().is_some() || s.clear_settings_search(w, cx))
                        {
                            cx.notify()
                        } else {
                            s.leave_settings(w, cx)
                        }
                    })
                    .ok();
            })
    }

    fn settings_bar(&self, page: Page, cx: &mut Context<Self>) -> Option<impl IntoElement> {
        let search = self.personal.as_ref()?.read(cx).search.clone();
        let query = search.read(cx).value().to_string();
        let privacy = matches(&query, PRIVACY);
        let entries: Vec<_> = found(&query)
            .map(|((target, image, name, _), options)| {
                let (target, selected) = (*target, *target == page);
                let hit = (!options.is_empty()).then(|| options.join(", "));
                let draft = target == Page::Profile && self.personal_edited(cx);
                picked(selected).child(
                    Button::new(*name)
                        .ghost()
                        .w_full()
                        .h_auto()
                        .min_h(px(AIR))
                        .py(px(XS))
                        .px(px(S))
                        .accessibility_label(match (selected, &hit) {
                            _ if draft => format!("{name}, chưa lưu"),
                            (true, _) => format!("{name}, đang mở"),
                            (_, Some(hit)) => format!("{name}: {hit}"),
                            _ => (*name).to_owned(),
                        })
                        .child(
                            row()
                                .w_full()
                                .gap(px(S))
                                .child(icon(image.clone()))
                                .child(
                                    col()
                                        .flex_1()
                                        .min_w_0()
                                        .items_start()
                                        .child(clipped(*name, LABEL, INK).when(selected, |d| {
                                            d.font_weight(gpui::FontWeight::SEMIBOLD)
                                        }))
                                        .children(hit.map(|hit| {
                                            text(hit, SMALL, DIM)
                                                .pb(px(2.))
                                                .text_left()
                                                .whitespace_normal()
                                        })),
                                )
                                .when(draft, |d| d.child(caption("Chưa lưu", TIME, INK))),
                        )
                        .on_click(cx.listener(move |s, _, w, cx| {
                            s.seek(options.clone(), cx);
                            s.personalize(target, w, cx)
                        })),
                )
            })
            .collect();
        let empty = entries.is_empty() && !privacy;
        Some(
            col()
                .w(px(SIDE))
                .flex_shrink_0()
                .h_full()
                .bg(rgb(PANEL))
                .rounded_l(px(BOX - 1.))
                .border_r_1()
                .border_color(rgb(LINE))
                .child(title_bar(L).child(heading("Cài đặt", TITLE, 1)))
                .child(
                    col()
                        .id("settings-navigation")
                        .flex_1()
                        .min_h_0()
                        .overflow_y_scroll()
                        .p(px(S))
                        .gap(px(XS))
                        .child(
                            div().pb(px(S)).child(crate::edit::field(
                                &search,
                                Input::new(&search)
                                    .prefix(icon(IconName::Search))
                                    .cleanable(true)
                                    .aria_label("Tìm cài đặt"),
                            )),
                        )
                        .when(!query.is_empty(), |d| {
                            d.child(caption(if empty { "Esc để xóa" } else { "Enter để mở · Esc để xóa" }, SMALL, DIM))
                        })
                        .when(empty, |d| {
                            d.child(
                                LiveRegion::new("no-settings", "Không có cài đặt phù hợp. Thử từ khác, ví dụ: micro, cỡ chữ, múi giờ.")
                                    .px(px(M))
                                    .text_size(px(LABEL))
                                    .text_color(rgb(DIM)),
                            )
                        })
                        .children(entries)
                        .when(privacy, |d| d.child(
                            Button::new("privacy-discovery")
                                .ghost()
                                .w_full()
                                .h(px(AIR))
                                .px(px(S))
                                .accessibility_label(PRIVACY)
                                .tooltip(PRIVACY)
                                .child(row().w_full().gap(px(S))
                                    .child(icon(IconName::SlidersHorizontal))
                                    .child(clipped("Sở thích và riêng tư", LABEL, INK).flex_1())
                                    .child(icon(IconName::ChevronRight)))
                                .on_click(cx.listener(|s, _, w, cx| s.interests(false, w, cx))),
                        )),
                )
                .child(div().border_t_1().border_color(rgb(LINE)).p(px(S)).child(
                    Button::new("settings-sign-out")
                        .ghost()
                        .w_full()
                        .h(px(TARGET))
                        .icon(icon(IconName::LogOut))
                        .label("Đăng xuất…")
                        .on_click(cx.listener(|s, _, w, cx| s.sign_out(w, cx))),
                )),
        )
    }

    fn settings_page(&self, page: Page, cx: &mut Context<Self>) -> Div {
        let title = PAGES.iter().find(|(target, ..)| *target == page).unwrap().2;
        col()
            .flex_1()
            .min_h_0()
            .child(
                title_bar(PAD)
                    .child(heading(title, TITLE, 2).flex_1())
                    .child(
                        tool("close-personal", IconName::X, "Đóng cài đặt (Esc)")
                            .on_click(cx.listener(|s, _, w, cx| s.leave_settings(w, cx))),
                    ),
            )
            .child(
                pane(
                    &self.personal_scroll,
                    div().id("personal").size_full().p(px(PAD)).child(
                        col()
                            .max_w(px(REGISTER))
                            .gap(px(L))
                            .children(self.personal.clone()),
                    ),
                )
                .flex_1(),
            )
    }
}

#[cfg(feature = "qa")]
#[test]
fn settings_keep_the_current_page_and_unsaved_profile() {
    let mut app = gpui::TestAppContext::single();
    app.update(|cx| {
        gpui_component::init(cx);
        crate::design::apply(cx);
    });
    app.add_window_view(|w, cx| {
        let workspace = cx.new(|cx| Workspace::new(Default::default(), w, cx));
        workspace.update(cx, |s, cx| {
            s.place = super::Place::Discover;
            s.filter
                .update(cx, |field, cx| field.set_value("Rust", w, cx));
            let view = s.personal(w, cx);
            view.update(cx, |view, cx| {
                view.fill(
                    Details {
                        email_verification: None,
                        username: "minhan".into(),
                        full_name: "Minh An".into(),
                        email: "an@example.test".into(),
                        phone: None,
                    },
                    w,
                    cx,
                );
                view.name.update(cx, |name, cx| name.set_value("An", w, cx));
            });
            s.personalize(Page::Profile, w, cx);
            let search = view.read(cx).search.clone();
            search.update(cx, |field, cx| field.set_value("mochi", w, cx));
            s.personalize(Page::Display, w, cx);
            assert!(s.clear_settings_search(w, cx));
            assert!(!s.clear_settings_search(w, cx));
            assert_eq!(s.personal_page, Some(Page::Display));
            assert_eq!(s.place, super::Place::Discover);
            s.leave_settings(w, cx);
            assert_eq!(s.personal_page, None);
            assert_eq!(s.notice.as_deref(), Some(DRAFT));
            assert_eq!(s.filter.read(cx).value().as_ref(), "Rust");
            s.personalize(Page::Profile, w, cx);
            assert_eq!(view.read(cx).changes(cx)["full_name"], "An");
        });
        gpui_component::Root::new(workspace, w, cx)
    });
}

#[test]
fn a_setting_is_found_by_its_name_or_by_what_it_holds() {
    let names = |query| found(query).map(|(entry, _)| entry.0).collect::<Vec<_>>();
    assert_eq!(names("").len(), 5);
    assert_eq!(names("Hồ sơ"), [Page::Profile]);
    assert_eq!(names("chinh ta"), [Page::Language, Page::Messages]);
    assert_eq!(names("camera"), [Page::Devices]);
    assert!(names("thanh toán").is_empty());
    assert_eq!(names("ngôn ngữ"), [Page::Language]);
    assert_eq!(names("English"), [Page::Language]);
    for (query, page) in [
        ("cỡ chữ", Page::Display),
        ("mochi", Page::Display),
        ("giao diện", Page::Display),
        ("âm thanh", Page::Devices),
        ("avatar", Page::Profile),
        ("giờ", Page::Language),
    ] {
        assert_eq!(names(query), [page], "{query}");
    }
    let (_, hit) = found("tuong phan").next().unwrap();
    assert_eq!(hit, ["Tăng tương phản"]);
}

#[test]
fn the_profile_follows_the_rules_of_the_server() {
    assert!(username_error("Hà.2_test-3").is_none());
    assert!(username_error("").is_some());
    assert!(username_error("a b").is_some());
    assert!(username_error(&"a".repeat(51)).is_some());
    let wrong = |name, email, phone, had| faults(name, email, phone, had).map(|e| e.is_some());
    assert_eq!(
        wrong("Lê Hà", "ha@example.com", "+84901234567", true),
        [false; 3]
    );
    assert_eq!(wrong("", "ha", "09 01", false), [true; 3]);
    assert_eq!(wrong("Hà", "ha@example.com", "", false), [false; 3]);
    assert_eq!(
        wrong("Hà", "ha@example.com", "", true),
        [false, false, true]
    );
    assert_eq!(
        wrong("Hà", "ha@example.com", "09", false),
        [false, false, true]
    );
    assert_eq!(
        wrong("Hà", "ha@example.com", "+", false),
        [false, false, true]
    );
}
