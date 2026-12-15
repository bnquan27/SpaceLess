use std::sync::Arc;

use axum::http::Method;
use base64::{Engine, engine::general_purpose::STANDARD};
use gpui::{Context, Image, ObjectFit, Window, img, prelude::*, px};
use gpui_kit_assets::IconName;
use serde::Deserialize;
use serde_json::json;
use url::Url;

use super::{Chat, Workspace};
use crate::{
    design::*,
    markup::Rich,
    net::{self, auth::Auth, workspace::Fault},
    workspace::{image_format, parts::*},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Verdict {
    Blocked,
    NotListed,
    Unverified,
    Unavailable,
}

#[derive(Deserialize)]
struct Answer {
    status: Verdict,
    title: Option<String>,
    description: Option<String>,
    video: Option<bool>,
    thumbnail: Option<String>,
}

#[derive(Clone)]
pub struct Preview {
    verdict: Verdict,
    title: Option<String>,
    description: Option<String>,
    video: Option<bool>,
    image: Option<Arc<Image>>,
}

impl Preview {
    const UNKNOWN: Self = Self {
        verdict: Verdict::Unavailable,
        title: None,
        description: None,
        video: None,
        image: None,
    };

    pub fn shape(&self) -> (bool, bool, bool, bool) {
        (
            self.title.is_some(),
            self.image.is_some(),
            self.description.is_some(),
            self.video.unwrap_or(false),
        )
    }

    fn line(&self) -> &'static str {
        match self.verdict {
            Verdict::Blocked => "Liên kết bị cảnh báo nguy hiểm",
            Verdict::NotListed => "Không phát hiện cảnh báo đã biết",
            Verdict::Unverified | Verdict::Unavailable => {
                "Chưa xác minh được · Chỉ mở nếu bạn tin nguồn gửi"
            }
        }
    }
}

pub fn first(content: &str) -> Option<String> {
    let rich = Rich::parse(content);
    rich.links.first().map(|(_, url)| url.to_string())
}

async fn check(auth: Auth, url: String) -> Result<Preview, Fault> {
    let body = json!({ "url": url });
    let answer: Answer = auth.call(Method::POST, "link-previews", Some(body)).await?;
    let image = answer.thumbnail.and_then(|data| {
        let bytes = STANDARD.decode(data.split_once(";base64,")?.1).ok()?;
        Some(Arc::new(Image::from_bytes(image_format(&bytes)?, bytes)))
    });
    Ok(Preview {
        verdict: answer.status,
        description: answer.description,
        video: answer.video,
        title: answer.title.filter(|title| !title.trim().is_empty()),
        image,
    })
}

impl Workspace {
    pub fn visit(&mut self, url: Url, cx: &mut Context<Self>) {
        let task = net::spawn(check(self.auth.clone(), url.to_string()));
        cx.spawn(async move |this, cx| {
            let notice = match task.await.unwrap_or_else(|_| Err(Fault::network())) {
                Ok(Preview {
                    verdict: Verdict::Blocked,
                    ..
                }) => Some("Không mở: liên kết bị cảnh báo nguy hiểm.".to_owned()),
                #[cfg(feature = "qa")]
                Ok(_)
                    if std::env::var("SPACELESS_QA_BROWSER_URL").as_deref() != Ok(url.as_str()) =>
                {
                    Some(format!("Liên kết thử: {url}"))
                }
                Ok(_) => net::spawn(async move { open::that_detached(url.as_str()) })
                    .await
                    .is_ok_and(|opened| opened.is_ok())
                    .then_some(None)
                    .unwrap_or_else(|| Some("Không mở được liên kết.".into())),
                Err(fault) => Some(format!("Chưa mở được liên kết. {}", fault.message)),
            };
            this.update(cx, |s, cx| {
                s.notice = notice.or(s.notice.take());
                cx.notify()
            })
            .ok();
        })
        .detach();
    }
}

#[test]
fn video_sources() {
    for (link, expected) in [
        ("https://example.org/clip.MP4?t=10", true),
        ("https://example.org/clip.MKV?t=1", true),
        ("https://example.org/clip.avi", true),
        ("https://example.org/?file=.mp4", false),
        ("https://example.org/post", false),
    ] {
        assert_eq!(
            player_mime(&Url::parse(link).unwrap(), false).is_some(),
            expected
        );
    }
    assert_eq!(
        player_mime(&Url::parse("https://example.org/file").unwrap(), true),
        Some("video/mp4")
    );
    assert_eq!(
        player_mime(&Url::parse("https://example.org/file.mp3").unwrap(), false),
        Some("audio/mpeg")
    );
}

#[test]
fn youtube_opens_in_browser_even_with_video_metadata() {
    for link in [
        "https://youtu.be/M7lc1UVf-VE?t=10",
        "https://www.youtube.com/watch?v=M7lc1UVf-VE",
        "https://m.youtube.com/shorts/M7lc1UVf-VE",
        "https://music.youtube.com/watch?v=M7lc1UVf-VE",
        "https://youtube.com/live/M7lc1UVf-VE",
        "https://www.youtube-nocookie.com/embed/M7lc1UVf-VE",
    ] {
        let url = Url::parse(link).unwrap();
        assert_eq!(player_mime(&url, false), None);
        assert_eq!(player_mime(&url, true), None);
    }
}

fn player_mime(url: &Url, video: bool) -> Option<&'static str> {
    let host = url.host_str()?.trim_end_matches('.');
    if ["youtube.com", "youtu.be", "youtube-nocookie.com"]
        .iter()
        .any(|domain| {
            host == *domain
                || host
                    .strip_suffix(domain)
                    .is_some_and(|prefix| prefix.ends_with('.'))
        })
    {
        return None;
    }
    let path = url.path().to_ascii_lowercase();
    if path.ends_with(".mp3") {
        return Some("audio/mpeg");
    }
    let extension = path.rsplit_once('.').map_or("", |(_, ext)| ext);
    (video
        || crate::net::files::video_extension(extension)
        || (host.trim_start_matches("www.") == "vimeo.com" && path.len() > 1))
        .then_some("video/mp4")
}

impl Chat {
    pub(super) fn open_link(&self, url: Url, w: &mut Window, cx: &mut Context<Self>) {
        let preview = self.previews.get(url.as_str()).and_then(Option::as_ref);
        if preview.is_some_and(|p| p.verdict == Verdict::Blocked) {
            return;
        }
        if let Some(mime) = player_mime(&url, preview.is_some_and(|p| p.video == Some(true))) {
            let name = preview
                .and_then(|p| p.title.clone())
                .unwrap_or_else(|| url.host_str().unwrap_or_default().to_string());
            super::player::open(self.auth.clone(), url.to_string(), name, mime, true, w, cx)
        } else {
            self.tell(|workspace, cx| workspace.visit(url, cx), cx)
        }
    }
    fn look_up(&mut self, url: &str, cx: &mut Context<Self>) {
        if self.previews.contains_key(url) {
            return;
        }
        self.previews.insert(url.into(), None);
        let url = url.to_owned();
        let task = net::spawn(check(self.auth.clone(), url.clone()));
        cx.spawn(async move |this, cx| {
            let preview = task.await.ok().and_then(Result::ok);
            this.update(cx, |s, cx| {
                s.previews
                    .insert(url, Some(preview.unwrap_or(Preview::UNKNOWN)));
                s.arrange();
                cx.notify()
            })
            .ok();
        })
        .detach();
    }

    pub fn preview(
        &mut self,
        id: crate::model::Id,
        content: &str,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) -> Option<impl IntoElement + use<>> {
        let address = first(content)?;
        let url = Url::parse(&address).ok()?;
        self.look_up(&address, cx);
        let host = url.host_str().unwrap_or_default().to_owned();
        let preview = self.previews.get(&address).cloned().flatten();
        let title = preview.as_ref().and_then(|preview| preview.title.clone());
        let image = preview.as_ref().and_then(|preview| preview.image.clone());
        let blocked = preview
            .as_ref()
            .is_some_and(|preview| preview.verdict == Verdict::Blocked);
        let state = preview
            .as_ref()
            .map_or("Đang kiểm tra liên kết…", Preview::line);
        let detail = match &title {
            Some(_) => format!("{host} · {state}"),
            None => state.to_owned(),
        };
        let mime = player_mime(
            &url,
            preview.as_ref().is_some_and(|p| p.video == Some(true)),
        );
        let video = mime.is_some();
        let audio = mime == Some("audio/mpeg");
        let description = preview.as_ref().and_then(|p| p.description.clone());
        Some(
            row()
                .id(("link-preview", id.0))
                .when(!blocked, |d| {
                    d.cursor_pointer()
                        .hover(|d| d.border_color(rgb(INK)))
                        .on_click(cx.listener(move |s, _, w, cx| s.open_link(url.clone(), w, cx)))
                })
                .mt(px(XS))
                .max_w(px(DIALOG))
                .gap(px(M))
                .p(px(S))
                .rounded(px(RADIUS))
                .border_1()
                .border_color(rgb(LINE))
                .bg(rgb(PANEL))
                .child(match image {
                    Some(image) => img(image)
                        .w(px(if video { 144. } else { 92. }))
                        .h(px(if video { 81. } else { 68. }))
                        .flex_shrink_0()
                        .rounded(px(XS))
                        .object_fit(ObjectFit::Cover)
                        .into_any_element(),
                    None => icon(match blocked {
                        true => IconName::TriangleAlert,
                        false => IconName::Link,
                    })
                    .into_any_element(),
                })
                .child(
                    col()
                        .flex_1()
                        .min_w_0()
                        .child(
                            clipped(title.unwrap_or(host), SMALL, INK)
                                .font_weight(gpui::FontWeight::SEMIBOLD),
                        )
                        .children(description.map(|text| clipped(text, SMALL, DIM)))
                        .when(video && !blocked, |d| {
                            d.child(clipped(
                                if audio {
                                    "▶ Nghe MP3"
                                } else {
                                    "▶ Xem video"
                                },
                                SMALL,
                                INK,
                            ))
                        })
                        .child(clipped(detail, TIME, if blocked { INK } else { DIM })),
                )
                .into_any_element(),
        )
    }
}
