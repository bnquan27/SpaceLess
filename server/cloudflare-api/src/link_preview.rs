use std::{cell::Cell, net::IpAddr};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tokio_postgres::Client;
use worker::{
    AbortSignal, Fetch, Headers, Request, RequestInit, RequestRedirect, Response, Url, web_sys,
};

use crate::auth::{self, ApiError};

#[path = "link_preview_content.rs"]
mod content;
use content::{allowed_url, metadata, public_ip, thumbnail_png};
type PreviewUrl = Url;

const HTML_LIMIT: usize = 384 * 1024;
const IMAGE_LIMIT: usize = 1024 * 1024;

thread_local! {
    static ACTIVE_PREVIEWS: Cell<u8> = const { Cell::new(0) };
}

struct PreviewPermit;
impl PreviewPermit {
    fn acquire() -> Option<Self> {
        ACTIVE_PREVIEWS.with(|count| {
            if count.get() >= 4 {
                return None;
            }
            count.set(count.get() + 1);
            Some(Self)
        })
    }
}
impl Drop for PreviewPermit {
    fn drop(&mut self) {
        ACTIVE_PREVIEWS.with(|count| count.set(count.get() - 1));
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    url: String,
    #[serde(default)]
    media: bool,
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum Preview {
    Unavailable,
    Unverified {
        title: Option<String>,
        thumbnail: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        video: Option<bool>,
    },
}

pub(crate) async fn handle(
    req: Request,
    client: &mut Client,
    secret: &[u8],
) -> Result<Response, ApiError> {
    let actor = auth::actor(&req, secret)?;
    auth::validate_session(client, &actor).await?;
    let input: Input = auth::json_body(req).await?;
    let result = match (
        Url::parse(&input.url).ok().filter(allowed_url),
        PreviewPermit::acquire(),
    ) {
        (Some(url), Some(_permit)) => {
            let signal = AbortSignal::from(web_sys::AbortSignal::timeout_with_u32(7_000));
            if input.media {
                return serve_media(url, &signal)
                    .await
                    .ok_or_else(ApiError::unavailable);
            }
            inspect(url, &signal).await.unwrap_or(Preview::Unavailable)
        }
        _ => Preview::Unavailable,
    };
    Response::from_json(&result).map_err(|_| ApiError::internal())
}

async fn bounded(mut response: Response, limit: usize) -> Option<Vec<u8>> {
    if response
        .headers()
        .get("Content-Length")
        .ok()
        .flatten()
        .and_then(|value| value.parse::<usize>().ok())
        .is_some_and(|length| length > limit)
    {
        return None;
    }
    let mut bytes = Vec::new();
    let mut stream = response.stream().ok()?;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.ok()?;
        if chunk.len() > limit - bytes.len() {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    Some(bytes)
}

async fn send(url: &Url, accept: &str, signal: &AbortSignal) -> Option<Response> {
    let headers = Headers::new();
    headers.set("Accept", accept).ok()?;
    headers
        .set("User-Agent", "SpaceLessApp link preview")
        .ok()?;
    let request = Request::new_with_init(
        url.as_str(),
        RequestInit::new()
            .with_headers(headers)
            .with_redirect(RequestRedirect::Manual),
    )
    .ok()?;
    Fetch::Request(request).send_with_signal(signal).await.ok()
}

#[derive(Deserialize)]
struct DnsResponse {
    #[serde(rename = "Status")]
    status: u32,
    #[serde(rename = "Answer", default)]
    answers: Vec<DnsAnswer>,
}
#[derive(Deserialize)]
struct DnsAnswer {
    #[serde(rename = "type")]
    kind: u32,
    data: String,
}

pub(super) async fn public_web_page(url: &str) -> bool {
    let Ok(url) = Url::parse(url) else { return false };
    if url.scheme() != "https" || !allowed_url(&url) {
        return false;
    }
    let signal = AbortSignal::from(web_sys::AbortSignal::timeout_with_u32(4_000));
    public_host(url.host_str().unwrap_or_default(), &signal).await.is_some()
}

async fn public_host(host: &str, signal: &AbortSignal) -> Option<()> {
    let mut addresses = 0;
    for kind in ["A", "AAAA"] {
        let mut endpoint = Url::parse("https://cloudflare-dns.com/dns-query").ok()?;
        endpoint
            .query_pairs_mut()
            .append_pair("name", host)
            .append_pair("type", kind);
        let response = send(&endpoint, "application/dns-json", signal).await?;
        if response.status_code() != 200 {
            return None;
        }
        let dns: DnsResponse = serde_json::from_slice(&bounded(response, 16 * 1024).await?).ok()?;
        if dns.status != 0 || dns.answers.len() > 64 {
            return None;
        }
        for answer in dns.answers {
            if matches!(answer.kind, 1 | 28) {
                if !public_ip(answer.data.parse::<IpAddr>().ok()?) {
                    return None;
                }
                addresses += 1;
                if addresses > 32 {
                    return None;
                }
            }
        }
    }
    (addresses > 0).then_some(())
}

async fn fetch(
    mut url: Url,
    image: bool,
    media: bool,
    signal: &AbortSignal,
) -> Option<(Url, Vec<u8>, String)> {
    for hop in 0..=3 {
        if !allowed_url(&url) {
            return None;
        }
        public_host(url.host_str()?, signal).await?;
        url.set_fragment(None);
        let response = send(
            &url,
            if image {
                "image/png,image/jpeg,image/webp"
            } else {
                "text/html,application/xhtml+xml,image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime,video/x-m4v,video/x-matroska,video/x-msvideo,video/avi,audio/mpeg"
            },
            signal,
        )
        .await?;
        if matches!(response.status_code(), 301 | 302 | 303 | 307 | 308) {
            if hop == 3 {
                return None;
            }
            url = url.join(&response.headers().get("Location").ok()??).ok()?;
            continue;
        }
        let mime = response.headers().get("Content-Type").ok()??;
        let mime = mime.split(';').next()?.trim().to_ascii_lowercase();
        if !image
            && (200..300).contains(&response.status_code())
            && (crate::video::supported(&mime) || mime == "audio/mpeg")
        {
            let bytes = if media {
                bounded(response, 25_000_000).await?
            } else {
                vec![]
            };
            return Some((url, bytes, mime));
        }
        let image = image || mime.starts_with("image/");
        if !(200..300).contains(&response.status_code())
            || !(if image {
                matches!(mime.as_str(), "image/png" | "image/jpeg" | "image/webp")
            } else {
                matches!(mime.as_str(), "text/html" | "application/xhtml+xml")
            })
        {
            return None;
        }
        let bytes = bounded(response, if image { IMAGE_LIMIT } else { HTML_LIMIT }).await?;
        return Some((url, bytes, mime));
    }
    None
}

async fn serve_media(url: Url, signal: &AbortSignal) -> Option<Response> {
    let (page, mut bytes, mut mime) = fetch(url, false, true, signal).await?;
    if matches!(mime.as_str(), "text/html" | "application/xhtml+xml") {
        let src = metadata(&String::from_utf8_lossy(&bytes)).4?;
        (_, bytes, mime) = fetch(page.join(&src).ok()?, false, true, signal).await?;
    }
    if !crate::video::supported(&mime) && mime != "audio/mpeg" {
        return None;
    }
    crate::file_content::validate_bytes(&bytes, &mime, 0).ok()?;
    let mut response = Response::from_bytes(bytes).ok()?;
    let headers = response.headers_mut();
    headers.set("Content-Type", &mime).ok()?;
    headers.set("Cache-Control", "private, no-store").ok()?;
    headers.set("X-Content-Type-Options", "nosniff").ok()?;
    Some(response)
}

fn youtube_id(url: &Url) -> Option<String> {
    let host = url.host_str()?;
    let mut path = url.path_segments()?;
    let id = match host {
        "youtu.be" => path.next()?.to_owned(),
        "youtube.com" | "www.youtube.com" | "m.youtube.com" | "music.youtube.com" => {
            match path.next()? {
                "watch" => url
                    .query_pairs()
                    .find(|(key, _)| key == "v")?
                    .1
                    .into_owned(),
                "shorts" | "embed" | "live" => path.next()?.to_owned(),
                _ => return None,
            }
        }
        _ => return None,
    };
    (id.len() == 11
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')))
    .then_some(id)
}

async fn youtube(id: &str, signal: &AbortSignal) -> Preview {
    let details = async {
        let mut url = Url::parse("https://www.youtube.com/oembed").ok()?;
        url.query_pairs_mut()
            .append_pair("format", "json")
            .append_pair("url", &format!("https://www.youtube.com/watch?v={id}"));
        let response = send(&url, "application/json", signal).await?;
        if response.status_code() != 200 {
            return None;
        }
        let value: serde_json::Value =
            serde_json::from_slice(&bounded(response, 32 * 1024).await?).ok()?;
        Some((
            value["title"]
                .as_str()?
                .chars()
                .take(160)
                .collect::<String>(),
            value["author_name"]
                .as_str()?
                .chars()
                .take(100)
                .collect::<String>(),
        ))
    };
    let poster = async {
        let url = Url::parse(&format!("https://i.ytimg.com/vi/{id}/mqdefault.jpg")).ok()?;
        let response = send(&url, "image/jpeg", signal).await?;
        if response.status_code() != 200 {
            return None;
        }
        thumbnail_png(&bounded(response, IMAGE_LIMIT).await?)
    };
    let (info, thumbnail) = futures_util::join!(details, poster);
    let (title, description) =
        info.unwrap_or_else(|| ("Video YouTube".into(), format!("YouTube · {id}")));
    Preview::Unverified {
        title: Some(title),
        description: Some(description),
        thumbnail,
        video: Some(true),
    }
}

#[test]
fn youtube_urls_only_pass_video_ids() {
    for path in [
        "www.youtube.com/watch?v=M7lc1UVf-VE&t=42",
        "youtu.be/M7lc1UVf-VE",
        "m.youtube.com/shorts/M7lc1UVf-VE",
    ] {
        assert_eq!(
            youtube_id(&Url::parse(&format!("https://{path}")).unwrap()).as_deref(),
            Some("M7lc1UVf-VE")
        );
    }
    for path in [
        "youtube.com.example.org/watch?v=M7lc1UVf-VE",
        "youtube.com/watch?v=123%2F4567890",
        "youtu.be/short",
    ] {
        assert!(youtube_id(&Url::parse(&format!("https://{path}")).unwrap()).is_none());
    }
}

async fn inspect(url: Url, signal: &AbortSignal) -> Option<Preview> {
    if let Some(id) = youtube_id(&url) {
        return Some(youtube(&id, signal).await);
    }
    if let Some(host) = url
        .host_str()
        .filter(|host| *host == "facebook.com" || host.ends_with(".facebook.com"))
    {
        let title = if url.path().contains("/posts/") {
            "Bài viết Facebook"
        } else if url.path().starts_with("/reel/") {
            "Facebook Reels"
        } else {
            "Facebook"
        };
        return Some(Preview::Unverified {
            title: Some(title.into()),
            description: Some(host.into()),
            thumbnail: None,
            video: None,
        });
    }
    let (page, bytes, mime) = fetch(url, false, false, signal).await?;
    if mime.starts_with("image/") || mime.starts_with("video/") {
        let video = mime.starts_with("video/");
        return Some(Preview::Unverified {
            title: None,
            description: None,
            video: video.then_some(true),
            thumbnail: if video { None } else { thumbnail_png(&bytes) },
        });
    }
    let (title, image, description, video, _) = metadata(&String::from_utf8_lossy(&bytes));
    let thumbnail = match image.and_then(|src| page.join(&src).ok()) {
        Some(src) => fetch(src, true, false, signal)
            .await
            .and_then(|(_, bytes, _)| thumbnail_png(&bytes)),
        None => None,
    };
    Some(Preview::Unverified {
        title,
        thumbnail,
        description,
        video: video.then_some(true),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_contract_never_implies_a_reputation_check() {
        let value = Preview::Unverified {
            title: Some("Example Domain".into()),
            thumbnail: None,
            description: None,
            video: None,
        };
        assert_eq!(
            serde_json::to_value(value).unwrap(),
            serde_json::json!({
                "status": "unverified", "title": "Example Domain", "thumbnail": null,
            })
        );
    }

    #[test]
    fn preview_slots_release_after_completion() {
        let permits = (0..4)
            .map(|_| PreviewPermit::acquire().unwrap())
            .collect::<Vec<_>>();
        assert!(PreviewPermit::acquire().is_none());
        drop(permits);
        assert!(PreviewPermit::acquire().is_some());
    }
}
