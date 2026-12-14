use std::sync::Arc;

use axum::http::Method;
use gpui::{
    AnyElement, Context, Entity, Image, ObjectFit, PathPromptOptions, Window, img, prelude::*, px,
};
use gpui_component::{
    Disableable, Sizable,
    button::{Button, ButtonVariants},
    input::{InputEvent, InputState},
};
use gpui_kit_assets::IconName;
use serde_json::{Value, json};
use url::Url;

use super::{Place, Workspace, act::*, image_format, parts::*};
use crate::{
    design::*,
    model::Id,
    net::{self, auth::Auth, workspace::Fault},
    password_form::{alert, limited},
};

const ICON_LIMIT: usize = 2_000_000;
const ICON_RULES: &str = "Chọn ảnh PNG, JPG hoặc WebP, tối đa 2 MB.";
const WEB: Option<&str> = option_env!("SPACELESS_WEB_URL");

fn code(value: &str) -> Option<String> {
    ((1..=256).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-')))
    .then(|| value.to_owned())
}

pub fn invite_code(input: &str) -> Option<String> {
    let input = input.trim();
    if let Some(code) = code(input) {
        return Some(code);
    }
    let url = Url::parse(input).ok()?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    match url.scheme() {
        "spacelessapp" if url.host_str() == Some("invite") && url.port().is_none() => {
            code(url.path().strip_prefix('/')?)
        }
        "http" | "https" => code(url.path().strip_prefix("/invite/")?),
        _ => None,
    }
}

pub fn invite_url(code: &str) -> String {
    let web = WEB.unwrap_or("https://spaceless.whgaming200.workers.dev");
    format!("{}/invite/{code}", web.trim_end_matches('/'))
}

#[derive(Clone)]
pub struct Picked {
    pub name: String,
    pub image: Arc<Image>,
}

impl Picked {
    async fn read(path: std::path::PathBuf) -> Result<Self, String> {
        let unread = |_| "Không đọc được tệp này. Hãy chọn ảnh khác.".to_owned();
        let size = tokio::fs::metadata(&path).await.map_err(unread)?.len();
        if size > ICON_LIMIT as u64 {
            return Err("Ảnh vượt quá 2 MB. Hãy chọn ảnh nhẹ hơn.".into());
        }
        let bytes = tokio::fs::read(&path).await.map_err(unread)?;
        let format = image_format(&bytes)
            .filter(|format| *format != gpui::ImageFormat::Gif)
            .ok_or("Tệp này không phải ảnh PNG, JPG hoặc WebP. Hãy chọn ảnh khác.")?;
        let name = path.file_name().unwrap_or_default();
        Ok(Self {
            name: name.to_string_lossy().into_owned(),
            image: Arc::new(Image::from_bytes(format, bytes)),
        })
    }

    pub async fn save(self, auth: Auth, channel: Id) -> Result<(), Fault> {
        let mime = self.image.format.mime_type();
        let bytes = self.image.bytes.clone();
        let upload = auth.upload_icon(channel, &self.name, mime, bytes).await?;
        let body = json!({ "icon_upload_id": upload });
        auth.call::<Value>(Method::PATCH, &format!("channels/{channel}"), Some(body))
            .await?;
        Ok(())
    }

    pub async fn save_face(self, auth: Auth) -> Result<(), Fault> {
        let mime = self.image.format.mime_type();
        let bytes = self.image.bytes.clone();
        let upload = auth.upload_face(&self.name, mime, bytes).await?;
        let body = json!({ "avatar_upload_id": upload });
        auth.call::<Value>(Method::PATCH, "users/me", Some(body))
            .await?;
        Ok(())
    }

    pub fn face(&self, size: f32, corner: f32) -> impl IntoElement {
        img(self.image.clone())
            .size(px(size))
            .flex_shrink_0()
            .rounded(px(corner))
            .object_fit(ObjectFit::Cover)
    }
}

pub fn pick<V: 'static>(
    w: &mut Window,
    cx: &mut Context<V>,
    done: impl FnOnce(&mut V, Result<Picked, String>, &mut Context<V>) + 'static,
) {
    let fixed = std::env::var_os("SPACELESS_QA_FILE").filter(|_| cfg!(feature = "qa"));
    let chosen = fixed.is_none().then(|| {
        cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: None,
        })
    });
    cx.spawn_in(w, async move |this, cx| {
        let path = match fixed {
            Some(path) => path.into(),
            None => match chosen.expect("picker requested without a QA fixture").await {
                Ok(Ok(Some(mut paths))) if !paths.is_empty() => paths.remove(0),
                _ => return,
            },
        };
        let picked = net::spawn(Picked::read(path)).await;
        this.update(cx, |s, cx| {
            let fault = |_| Err("Không đọc được tệp này. Hãy chọn ảnh khác.".into());
            done(s, picked.unwrap_or_else(fault), cx);
            cx.notify()
        })
        .ok();
    })
    .detach();
}

pub fn picker(
    picked: Option<&Picked>,
    current: AnyElement,
    size: f32,
    corner: f32,
    button: Button,
) -> impl IntoElement {
    row()
        .gap(px(L))
        .child(match picked {
            Some(picked) => picked.face(size, corner).into_any_element(),
            None => current,
        })
        .child(
            col()
                .min_w_0()
                .items_start()
                .gap(px(XS))
                .child(button)
                .child(
                    text(
                        picked.map_or(ICON_RULES.to_owned(), |picked| picked.name.clone()),
                        SMALL,
                        DIM,
                    )
                    .truncate()
                    .max_w_full(),
                ),
        )
}

struct Create {
    workspace: Entity<Workspace>,
    state: Entity<InputState>,
    picked: Option<Picked>,
    made: Option<(Id, String)>,
    error: Option<String>,
    wrong: Option<String>,
}

impl Create {
    fn submit(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if self.workspace.read(cx).working {
            return;
        }
        let name = self.state.read(cx).value().trim().to_owned();
        if name.is_empty() {
            self.error = Some("Nhập tên kênh.".into());
            cx.notify();
            return self.state.update(cx, |state, cx| state.focus(w, cx));
        }
        let auth = self.workspace.read(cx).auth.clone();
        let (made, picked) = (self.made.clone(), self.picked.clone());
        let this = cx.entity();
        let work = async move {
            let (id, name) = match made {
                Some(made) => made,
                None => {
                    let body = json!({ "channel_name": name });
                    let reply: Value = auth.call(Method::POST, "channels", Some(body)).await?;
                    let id = serde_json::from_value(reply["channel"]["channel_id"].clone());
                    (
                        id.map_err(|_| Fault::new(502, net::INVALID_RESPONSE))?,
                        name,
                    )
                }
            };
            let icon = match picked {
                Some(picked) => picked.save(auth, id).await,
                None => Ok(()),
            };
            Ok((id, name, icon))
        };
        self.workspace.update(cx, |s, cx| {
            s.act(true, work, w, cx, move |s, (id, name, icon), w, cx| {
                if let Err(fault) = icon {
                    this.update(cx, |form, _| form.made = Some((id, name)));
                    s.problem = Some(format!(
                        "Kênh đã tạo. Ảnh đại diện chưa được lưu. {}",
                        fault.message
                    ));
                    return s.report(&fault, cx);
                }
                s.finish(format!("Đã tạo kênh {name}."), w, cx);
                s.go(Place::Channel(id), w, cx)
            })
        })
    }
}

impl Render for Create {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let workspace = self.workspace.read(cx);
        let working = workspace.working;
        let blank = row()
            .justify_center()
            .size(px(ENTRY))
            .flex_shrink_0()
            .rounded(px(BOX))
            .border_1()
            .border_dashed()
            .border_color(rgb(BORDER))
            .child(icon(IconName::ImagePlus));
        let retry = self.made.is_some();
        col()
            .font_family(FONT)
            .gap(px(M))
            .child(field(
                &self.state,
                "Tên kênh",
                full(&self.state, cx),
                self.error.clone(),
                working || retry,
            ))
            .child(picker(
                self.picked.as_ref(),
                blank.into_any_element(),
                ENTRY,
                BOX,
                Button::new("pick")
                    .large()
                    .h(px(AIR))
                    .off(working)
                    .label(if self.picked.is_some() && !retry {
                        "Bỏ ảnh đã chọn"
                    } else if retry {
                        "Chọn ảnh khác"
                    } else {
                        "Chọn ảnh đại diện (tùy chọn)"
                    })
                    .on_click(cx.listener(|s, _, w, cx| {
                        if s.made.is_none() && s.picked.take().is_some() {
                            s.wrong = None;
                            return cx.notify();
                        }
                        pick(w, cx, |s: &mut Self, picked, _| match picked {
                            Ok(picked) => (s.picked, s.wrong) = (Some(picked), None),
                            Err(message) => s.wrong = Some(message),
                        })
                    })),
            ))
            .children(self.wrong.clone().map(alert))
            .when(!retry, |d| {
                d.child(
                    row().child(
                        Button::new("join-instead")
                            .ghost()
                            .large()
                            .compact()
                            .underline()
                            .h(px(GUTTER))
                            .disabled(working)
                            .label("Đã có liên kết mời? Tham gia kênh")
                            .on_click(cx.listener(|s, _, w, cx| {
                                use gpui_component::WindowExt;
                                w.close_dialog(cx);
                                s.workspace.update(cx, |s, cx| s.join(None, w, cx))
                            })),
                    ),
                )
            })
            .child(footer(
                workspace,
                if retry { "Để sau" } else { "Hủy" },
                confirm(
                    if retry {
                        "Thử lưu ảnh lại"
                    } else {
                        "Tạo kênh"
                    },
                    working,
                )
                .on_click(cx.listener(|s, _, w, cx| s.submit(w, cx))),
            ))
    }
}

struct Found {
    code: String,
    channel: Id,
    name: String,
}

struct Join {
    workspace: Entity<Workspace>,
    state: Entity<InputState>,
    found: Option<Found>,
    error: Option<String>,
}

impl Join {
    fn submit(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if self.workspace.read(cx).working {
            return;
        }
        let this = cx.entity();
        if let Some(found) = &self.found {
            let (id, name) = (found.channel, found.name.clone());
            let path = format!("channel-links/{}/join", found.code);
            return self.workspace.update(cx, |s, cx| {
                if s.data
                    .as_ref()
                    .is_some_and(|data| data.channel(id).is_some())
                {
                    gpui_component::WindowExt::close_dialog(w, cx);
                    return s.go(Place::Channel(id), w, cx);
                }
                s.call(Method::POST, path, None, w, cx, move |s, _, w, cx| {
                    s.finish(format!("Đã tham gia kênh {name}."), w, cx);
                    s.go(Place::Channel(id), w, cx)
                })
            });
        }
        let link = self.state.read(cx).value();
        let Some(code) = invite_code(&link) else {
            self.error = Some(match link.trim().is_empty() {
                true => "Dán liên kết mời vào ô này.".into(),
                false => "Liên kết mời chưa hợp lệ. Hãy kiểm tra lại.".into(),
            });
            cx.notify();
            return self.state.update(cx, |state, cx| state.focus(w, cx));
        };
        self.workspace.update(cx, |s, cx| {
            let auth = s.auth.clone();
            let path = format!("channel-links/{code}");
            let work = async move {
                let reply: Result<Value, Fault> = auth.call(Method::GET, &path, None).await;
                reply.map_err(|fault| match fault.status {
                    404 => Fault::new(
                        0,
                        "Liên kết này không còn dùng được. Hãy xin liên kết mới từ người mời.",
                    ),
                    _ => fault,
                })
            };
            s.act(false, work, w, cx, move |s, reply, _, cx| {
                let channel = serde_json::from_value(reply["channel_id"].clone());
                let (Ok(channel), Some(name)) = (channel, reply["channel_name"].as_str()) else {
                    s.problem = Some(net::INVALID_RESPONSE.into());
                    return;
                };
                let name = name.to_owned();
                this.update(cx, |form, cx| {
                    form.found = Some(Found {
                        code,
                        channel,
                        name,
                    });
                    cx.notify()
                })
            })
        })
    }
}

impl Render for Join {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let workspace = self.workspace.read(cx);
        let working = workspace.working;
        let inside = self.found.as_ref().is_some_and(|found| {
            let data = workspace.data.as_ref();
            data.is_some_and(|data| data.channel(found.channel).is_some())
        });
        let (label, message) = match &self.found {
            None => ("Kiểm tra liên kết", None),
            Some(found) if inside => (
                "Mở kênh",
                Some(format!("Bạn đã ở trong kênh {}.", found.name)),
            ),
            Some(found) => (
                "Tham gia kênh",
                Some(format!("Bạn được mời vào kênh {}.", found.name)),
            ),
        };
        col()
            .font_family(FONT)
            .gap(px(M))
            .child(field(
                &self.state,
                "Liên kết hoặc mã mời",
                "Dán liên kết bạn nhận được",
                self.error.clone(),
                working,
            ))
            .children(message.map(|message| {
                gpui_component::live_region::LiveRegion::new("found", message)
                    .text_size(px(BODY))
                    .font_weight(gpui::FontWeight::SEMIBOLD)
            }))
            .child(footer(
                workspace,
                "Hủy",
                confirm(label, working).on_click(cx.listener(|s, _, w, cx| s.submit(w, cx))),
            ))
    }
}

impl Workspace {
    pub fn create(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let view = form(cx, |workspace, cx| {
            let state = cx.new(|cx| limited(NAME, false, w, cx));
            cx.subscribe_in(&state, w, |s: &mut Create, _, e: &InputEvent, w, cx| {
                match e {
                    InputEvent::PressEnter { .. } => s.submit(w, cx),
                    InputEvent::Change => s.error = None,
                    _ => return,
                }
                cx.notify()
            })
            .detach();
            Create {
                workspace,
                state,
                picked: None,
                made: None,
                error: None,
                wrong: None,
            }
        });
        let state = view.read(cx).state.clone();
        self.dialog("Tạo kênh", view.into(), w, cx);
        state.update(cx, |state, cx| state.focus(w, cx))
    }

    pub fn join(&mut self, invite: Option<String>, w: &mut Window, cx: &mut Context<Self>) {
        let check = invite.is_some();
        let view = form(cx, |workspace, cx| {
            let state =
                cx.new(|cx| limited(2048, false, w, cx).default_value(invite.unwrap_or_default()));
            cx.subscribe_in(&state, w, |s: &mut Join, _, e: &InputEvent, w, cx| {
                match e {
                    InputEvent::PressEnter { .. } => s.submit(w, cx),
                    InputEvent::Change => (s.error, s.found) = (None, None),
                    _ => return,
                }
                cx.notify()
            })
            .detach();
            Join {
                workspace,
                state,
                found: None,
                error: None,
            }
        });
        let state = view.read(cx).state.clone();
        self.dialog("Tham gia kênh", view.clone().into(), w, cx);
        state.update(cx, |state, cx| state.focus(w, cx));
        if check {
            cx.defer_in(w, move |_, w, cx| {
                view.update(cx, |_, cx| cx.defer_in(w, |s, w, cx| s.submit(w, cx)))
            })
        }
    }

    pub fn invited(&mut self, code: String, w: &mut Window, cx: &mut Context<Self>) {
        if self.data.is_none() || self.working {
            self.invite = Some(code);
            return;
        }
        gpui_component::WindowExt::close_all_dialogs(w, cx);
        self.join(Some(code), w, cx)
    }
}

#[test]
fn invites_are_read_from_codes_web_and_app_links() {
    for (value, expected) in [
        ("abc_1", Some("abc_1")),
        (" https://example.com/invite/abc-1 ", Some("abc-1")),
        ("spacelessapp://invite/abc_1", Some("abc_1")),
        ("https://example.com/invite/abc?next=1", None),
        ("https://user@example.com/invite/abc", None),
        ("https://example.com/other/abc", None),
        ("spacelessapp://reset-password/abc", None),
        ("", None),
    ] {
        assert_eq!(invite_code(value).as_deref(), expected, "{value}");
    }
    assert!(invite_code(&"a".repeat(256)).is_some());
    assert!(invite_code(&"a".repeat(257)).is_none());
    assert_eq!(invite_code(&invite_url("abc")).as_deref(), Some("abc"));
}
