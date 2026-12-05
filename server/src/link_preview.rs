use std::{net::{IpAddr, Ipv4Addr}, time::Duration};

use axum::{Json, Router, routing::post};
use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{Client, StatusCode, Url, header::{CONTENT_TYPE, HeaderValue, LOCATION}, redirect::Policy};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::{net::lookup_host, sync::Semaphore, time::timeout};

use crate::{Actor, AppState, Result};

const HTML_LIMIT: usize = 384 * 1024;
const IMAGE_LIMIT: usize = 1024 * 1024;
static REQUESTS: Semaphore = Semaphore::const_new(8);

pub fn routes() -> Router<AppState> {
    Router::new().route("/link-previews", post(preview))
}

#[derive(Deserialize)]
struct Input { url: String }

async fn preview(_actor: Actor, Json(input): Json<Input>) -> Result<Json<Value>> {
    let Some(url) = Url::parse(&input.url).ok().filter(allowed_url) else {
        return Ok(Json(json!({"status":"unavailable"})));
    };
    let Ok(_permit) = REQUESTS.try_acquire() else {
        return Ok(Json(json!({"status":"unavailable"})));
    };
    let result = timeout(Duration::from_secs(7), inspect(url)).await;
    Ok(Json(result.unwrap_or_else(|_| json!({"status":"unavailable"}))))
}

fn allowed_url(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https") && url.port().is_none()
        && url.username().is_empty() && url.password().is_none() && url.as_str().len() <= 4096
        && url.host_str().is_some_and(|host| host.contains('.') && !host.trim_end_matches('.').ends_with(".localhost")
            && host.trim_end_matches('.').parse::<IpAddr>().is_err())
}

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a,b,c,_] = v4.octets();
            !(v4.is_private() || v4.is_loopback() || v4.is_link_local() || v4.is_documentation()
                || v4 == Ipv4Addr::BROADCAST || a == 0 || a >= 224 || (a == 100 && (64..=127).contains(&b))
                || (a == 192 && (b == 0 && c == 0 || b == 88 && c == 99)) || (a == 198 && (b == 18 || b == 19)))
        }
        IpAddr::V6(v6) => {
            let [a,b,..] = v6.segments();
            (a & 0xe000) == 0x2000 && !(a == 0x2001 && (b <= 0x1ff || b == 0xdb8) || a == 0x2002 || a == 0x3fff)
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Verdict { Unknown, NotListed, Blocked }

fn web_risk_key() -> Option<String> {
    std::env::var("APP_WEB_RISK_API_KEY").ok().filter(|key| !key.trim().is_empty())
}

pub(crate) fn log_web_risk_configuration() {
    tracing::info!(configured = web_risk_key().is_some(), "Web Risk configuration (credentials not validated)");
}

fn unverified(reason: &'static str) -> Verdict {
    tracing::debug!(reason, "Web Risk lookup did not verify the URL");
    Verdict::Unknown
}

fn web_risk_http_failure(status: StatusCode) -> Option<&'static str> {
    match status {
        StatusCode::OK => None,
        StatusCode::BAD_REQUEST => Some("bad_request"),
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Some("permission_denied"),
        StatusCode::TOO_MANY_REQUESTS => Some("rate_limited"),
        _ if status.is_server_error() => Some("provider_unavailable"),
        _ => Some("unexpected_http_status"),
    }
}

fn web_risk_verdict(body: &[u8]) -> Verdict {
    match serde_json::from_slice::<Value>(body) {
        Ok(Value::Object(object)) if object.is_empty() => Verdict::NotListed,
        Ok(value) if value.pointer("/threat/threatTypes").and_then(Value::as_array)
            .is_some_and(|types| !types.is_empty() && types.iter().all(Value::is_string)) => Verdict::Blocked,
        _ => unverified("invalid_response"),
    }
}

fn can_share_with_web_risk(url: &Url) -> bool {
    url.query().is_none() && url.fragment().is_none()
}

async fn reputation(url: &Url) -> Verdict {
    // Query strings and fragments can contain one-time credentials. Do not send a
    // modified URL instead: the result would not describe the original link.
    if !can_share_with_web_risk(url) { return unverified("url_has_query_or_fragment"); }
    let Some(key) = web_risk_key() else { return unverified("not_configured"); };
    let Ok(mut key) = HeaderValue::from_str(key.trim()) else { return unverified("invalid_key_format"); };
    key.set_sensitive(true);
    let mut endpoint = Url::parse("https://webrisk.googleapis.com/v1/uris:search").expect("valid Web Risk endpoint");
    endpoint.query_pairs_mut().append_pair("uri", url.as_str())
        .append_pair("threatTypes", "MALWARE").append_pair("threatTypes", "SOCIAL_ENGINEERING").append_pair("threatTypes", "UNWANTED_SOFTWARE");
    let Ok(client) = Client::builder().no_proxy().redirect(Policy::none()).timeout(Duration::from_secs(2)).build() else { return unverified("client_setup"); };
    let response = match client.get(endpoint).header("x-goog-api-key", key).send().await {
        Ok(response) => response,
        Err(error) if error.is_timeout() => return unverified("timeout"),
        Err(_) => return unverified("transport_error"),
    };
    if let Some(reason) = web_risk_http_failure(response.status()) { return unverified(reason); }
    let Some(body) = bounded(response, 8192).await else { return unverified("response_read_failed"); };
    web_risk_verdict(&body)
}

async fn bounded(mut response: reqwest::Response, max: usize) -> Option<Vec<u8>> {
    if response.content_length().is_some_and(|n| n > max as u64) { return None; }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if data.len() + chunk.len() > max { return None; }
        data.extend_from_slice(&chunk);
    }
    Some(data)
}

async fn fetch(mut url: Url, image: bool) -> std::result::Result<(Url, Vec<u8>, Verdict), Verdict> {
    let mut verdict = Verdict::NotListed;
    for _ in 0..=3 {
        if !allowed_url(&url) { return Err(Verdict::Unknown); }
        let host = url.host_str().ok_or(Verdict::Unknown)?;
        let port = url.port_or_known_default().ok_or(Verdict::Unknown)?;
        let addresses: Vec<_> = lookup_host((host,port)).await.map_err(|_| Verdict::Unknown)?.take(33).collect();
        if addresses.is_empty() || addresses.len() > 32 || addresses.iter().any(|addr| !public_ip(addr.ip())) { return Err(Verdict::Unknown); }
        match reputation(&url).await {
            Verdict::Blocked => return Err(Verdict::Blocked),
            Verdict::Unknown => verdict = Verdict::Unknown,
            Verdict::NotListed => {},
        }
        let client = Client::builder().no_proxy().redirect(Policy::none())
            .resolve_to_addrs(host,&addresses).timeout(Duration::from_secs(3))
            .user_agent("SpaceLessApp link preview").build().map_err(|_| Verdict::Unknown)?;
        let mut request_url = url.clone();
        request_url.set_fragment(None);
        let response = client.get(request_url).send().await.map_err(|_| Verdict::Unknown)?;
        if response.status().is_redirection() {
            let location = response.headers().get(LOCATION).and_then(|v| v.to_str().ok()).ok_or(Verdict::Unknown)?;
            url = url.join(location).map_err(|_| Verdict::Unknown)?;
            continue;
        }
        let mime = response.headers().get(CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").split(';').next().unwrap_or("").trim();
        if !response.status().is_success() || !(if image { matches!(mime, "image/png" | "image/jpeg" | "image/webp") } else { matches!(mime, "text/html" | "application/xhtml+xml") }) {
            return Err(Verdict::Unknown);
        }
        let data = bounded(response, if image { IMAGE_LIMIT } else { HTML_LIMIT }).await.ok_or(Verdict::Unknown)?;
        return Ok((url, data, verdict));
    }
    Err(Verdict::Unknown)
}

async fn inspect(url: Url) -> Value {
    let (page, bytes, verdict) = match fetch(url, false).await {
        Ok(value) => value,
        Err(Verdict::Blocked) => return json!({"status":"blocked"}),
        Err(_) => return json!({"status":"unavailable"}),
    };
    let (title, image) = metadata(&String::from_utf8_lossy(&bytes));
    let mut thumbnail = None;
    if let Some(src) = image.and_then(|src| page.join(&src).ok()) {
        // Failure to load the image must not discard valid page metadata.
        if let Ok(Ok((_, bytes, _))) = timeout(Duration::from_secs(2), fetch(src, true)).await {
            thumbnail = tokio::task::spawn_blocking(move || thumbnail_png(&bytes)).await.ok().flatten();
        }
    }
    json!({"status":if verdict == Verdict::NotListed {"not_listed"} else {"unverified"},"title":title,"thumbnail":thumbnail})
}

fn thumbnail_png(bytes: &[u8]) -> Option<String> {
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format().ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(3072); limits.max_image_height = Some(3072); limits.max_alloc = Some(48 * 1024 * 1024);
    reader.limits(limits);
    let image = reader.decode().ok()?.thumbnail(320,180);
    let mut output = std::io::Cursor::new(Vec::new());
    image.write_to(&mut output, image::ImageFormat::Png).ok()?;
    Some(format!("data:image/png;base64,{}", STANDARD.encode(output.into_inner())))
}

fn decode(text: &str) -> String {
    text.replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}

fn attributes(mut input: &str) -> Vec<(&str, &str)> {
    let mut result = Vec::new();
    while !input.is_empty() && result.len() < 64 {
        input = input.trim_start_matches(|c: char| c.is_ascii_whitespace() || c == '/');
        if input.is_empty() { break; }
        let end = input.find(|c: char| c.is_ascii_whitespace() || c == '=').unwrap_or(input.len());
        let name = &input[..end];
        input = input[end..].trim_start();
        let Some(rest) = input.strip_prefix('=') else { continue; };
        input = rest.trim_start();
        if let Some(quote) = input.chars().next().filter(|c| matches!(c, '\'' | '"')) {
            input = &input[1..];
            let Some(end) = input.find(quote) else { break; };
            result.push((name, &input[..end])); input = &input[end+1..];
        } else {
            let end = input.find(char::is_whitespace).unwrap_or(input.len());
            result.push((name, &input[..end])); input = &input[end..];
        }
    }
    result
}

fn metadata(html: &str) -> (Option<String>, Option<String>) {
    let lower = html.to_ascii_lowercase();
    let mut offset = 0;
    let (mut title, mut fallback, mut image) = (None, None, None);
    while let Some(relative) = lower[offset..].find('<') {
        let start = offset + relative;
        let rest = &lower[start..];
        if rest.starts_with("<!--") {
            let Some(end) = rest.find("-->") else { break; }; offset = start + end + 3; continue;
        }
        if rest.starts_with("</head") || rest.starts_with("<body") { break; }
        let mut quote = None;
        let Some(end) = rest.bytes().enumerate().skip(1).find_map(|(i,b)| match (quote,b) {
            (None,b'>' ) => Some(i), (None,b'\'' | b'"') => { quote=Some(b); None },
            (Some(q),b) if q==b => { quote=None; None }, _ => None,
        }) else { break; };
        offset = start + end + 1;
        let tag = &html[start+1..start+end];
        let name_end = tag.find(|c: char| c.is_ascii_whitespace() || c=='/').unwrap_or(tag.len());
        let name = &tag[..name_end];
        if ["title", "script", "style", "noscript", "template"].iter().any(|value| name.eq_ignore_ascii_case(value)) {
            let close = format!("</{}", name.to_ascii_lowercase());
            let Some(end) = lower[offset..].find(&close) else { break; };
            if name.eq_ignore_ascii_case("title") && fallback.is_none() { fallback = Some(decode(&html[offset..offset+end])); }
            offset += end;
        } else if name.eq_ignore_ascii_case("meta") {
            let attrs = attributes(&tag[name_end..]);
            let field = |key: &str| attrs.iter().find(|(n,_)| n.eq_ignore_ascii_case(key)).map(|(_,v)| *v);
            if let (Some(key),Some(value)) = (field("property").or_else(|| field("name")), field("content")) {
                if key.eq_ignore_ascii_case("og:title") && title.is_none() { title = Some(decode(value)); }
                if key.eq_ignore_ascii_case("og:image") && image.is_none() { image = Some(decode(value)); }
            }
        }
    }
    (title.or(fallback).map(|s| s.split_whitespace().collect::<Vec<_>>().join(" ").chars().filter(|c| !c.is_control()).take(200).collect::<String>()).filter(|s| !s.is_empty()), image)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn web_risk_requires_a_recognized_success_response() {
        assert_eq!(web_risk_verdict(b"{}"), Verdict::NotListed);
        assert_eq!(web_risk_verdict(br#"{"threat":{"threatTypes":["MALWARE"]}}"#), Verdict::Blocked);
        for body in ["null", "{\"threat\":{}}", "{\"threat\":{\"threatTypes\":[]}}", "{\"error\":{}}", "not JSON"] {
            assert_eq!(web_risk_verdict(body.as_bytes()), Verdict::Unknown);
        }
    }

    #[test]
    fn web_risk_does_not_share_queries_or_fragments() {
        assert!(can_share_with_web_risk(&Url::parse("https://example.com/path").unwrap()));
        for url in ["https://example.com/?token=qa", "https://example.com/?", "https://example.com/#qa"] {
            assert!(!can_share_with_web_risk(&Url::parse(url).unwrap()));
        }
    }

    #[test]
    fn web_risk_http_errors_never_count_as_success() {
        assert_eq!(web_risk_http_failure(StatusCode::OK), None);
        for (code, reason) in [(302, "unexpected_http_status"), (400, "bad_request"),
            (401, "permission_denied"), (403, "permission_denied"), (429, "rate_limited"),
            (503, "provider_unavailable")] {
            assert_eq!(web_risk_http_failure(StatusCode::from_u16(code).unwrap()), Some(reason));
        }
    }

    #[test]
    fn public_only() {
        for ip in ["127.0.0.1", "10.0.0.1", "169.254.1.1", "100.64.1.1", "::1", "::ffff:127.0.0.1", "fc00::1", "2001:db8::1"] { assert!(!public_ip(ip.parse().unwrap())); }
        for ip in ["8.8.8.8", "2606:4700::1111"] { assert!(public_ip(ip.parse().unwrap())); }
        for url in ["http://localhost/", "https://127.0.0.1/", "file:///test", "http://user@example.com/", "http://example.com:8080/"] { assert!(!allowed_url(&Url::parse(url).unwrap())); }
    }
    #[test]
    fn metadata_is_inert_text() {
        let html = r#"<head><!--<meta property="og:title" content="wrong">--><script>"<meta property='og:title' content='wrong'>"</script><TITLE>Fallback</TITLE><meta content="A &amp; B > C" property="og:title"><meta property='og:image' content='/image.png'></head>"#;
        assert_eq!(metadata(html), (Some("A & B > C".into()),Some("/image.png".into())));
        assert_eq!(metadata("<title>Only title</title>"), (Some("Only title".into()),None));
    }
}