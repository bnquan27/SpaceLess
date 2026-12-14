use base64::{Engine, engine::general_purpose::STANDARD};
use std::net::{IpAddr, Ipv4Addr};

pub(crate) fn allowed_url(url: &super::PreviewUrl) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.as_str().len() <= 4096
        && url.host_str().is_some_and(|host| {
            host.contains('.')
                && !["localhost", "local", "internal", "home.arpa"]
                    .iter()
                    .any(|suffix| {
                        let host = host.trim_end_matches('.');
                        host == *suffix || host.ends_with(&format!(".{suffix}"))
                    })
                && host.trim_end_matches('.').parse::<IpAddr>().is_err()
        })
}

pub(crate) fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, c, _] = v4.octets();
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_documentation()
                || v4 == Ipv4Addr::BROADCAST
                || a == 0
                || a >= 224
                || (a == 100 && (64..=127).contains(&b))
                || (a == 192 && (b == 0 && c == 0 || b == 88 && c == 99))
                || (a == 198 && (b == 18 || b == 19)))
        }
        IpAddr::V6(v6) => {
            let [a, b, ..] = v6.segments();
            (a & 0xe000) == 0x2000
                && !(a == 0x2001 && (b <= 0x1ff || b == 0xdb8) || a == 0x2002 || a == 0x3fff)
        }
    }
}

pub(crate) fn thumbnail_png(bytes: &[u8]) -> Option<String> {
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(3072);
    limits.max_image_height = Some(3072);
    limits.max_alloc = Some(48 * 1024 * 1024);
    reader.limits(limits);
    let image = reader.decode().ok()?.thumbnail(320, 180);
    let mut output = std::io::Cursor::new(Vec::new());
    image.write_to(&mut output, image::ImageFormat::Png).ok()?;
    Some(format!(
        "data:image/png;base64,{}",
        STANDARD.encode(output.into_inner())
    ))
}

fn decode(text: &str) -> String {
    text.replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

fn attributes(mut input: &str) -> Vec<(&str, &str)> {
    let mut result = Vec::new();
    while !input.is_empty() && result.len() < 64 {
        input = input.trim_start_matches(|c: char| c.is_ascii_whitespace() || c == '/');
        if input.is_empty() {
            break;
        }
        let end = input
            .find(|c: char| c.is_ascii_whitespace() || c == '=')
            .unwrap_or(input.len());
        let name = &input[..end];
        input = input[end..].trim_start();
        let Some(rest) = input.strip_prefix('=') else {
            continue;
        };
        input = rest.trim_start();
        if let Some(quote) = input.chars().next().filter(|c| matches!(c, '\'' | '"')) {
            input = &input[1..];
            let Some(end) = input.find(quote) else {
                break;
            };
            result.push((name, &input[..end]));
            input = &input[end + 1..];
        } else {
            let end = input.find(char::is_whitespace).unwrap_or(input.len());
            result.push((name, &input[..end]));
            input = &input[end..];
        }
    }
    result
}

pub(crate) fn metadata(
    html: &str,
) -> (
    Option<String>,
    Option<String>,
    Option<String>,
    bool,
    Option<String>,
) {
    let mut source = None;
    let (mut description, mut video) = (None, false);
    let lower = html.to_ascii_lowercase();
    let mut offset = 0;
    let (mut title, mut fallback, mut image) = (None, None, None);
    while let Some(relative) = lower[offset..].find('<') {
        let start = offset + relative;
        let rest = &lower[start..];
        if rest.starts_with("<!--") {
            let Some(end) = rest.find("-->") else {
                break;
            };
            offset = start + end + 3;
            continue;
        }
        if rest.starts_with("</head") || rest.starts_with("<body") {
            break;
        }
        let mut quote = None;
        let Some(end) = rest
            .bytes()
            .enumerate()
            .skip(1)
            .find_map(|(i, b)| match (quote, b) {
                (None, b'>') => Some(i),
                (None, b'\'' | b'"') => {
                    quote = Some(b);
                    None
                }
                (Some(q), b) if q == b => {
                    quote = None;
                    None
                }
                _ => None,
            })
        else {
            break;
        };
        offset = start + end + 1;
        let tag = &html[start + 1..start + end];
        let name_end = tag
            .find(|c: char| c.is_ascii_whitespace() || c == '/')
            .unwrap_or(tag.len());
        let name = &tag[..name_end];
        if ["title", "script", "style", "noscript", "template"]
            .iter()
            .any(|value| name.eq_ignore_ascii_case(value))
        {
            let close = format!("</{}", name.to_ascii_lowercase());
            let Some(end) = lower[offset..].find(&close) else {
                break;
            };
            if name.eq_ignore_ascii_case("title") && fallback.is_none() {
                fallback = Some(decode(&html[offset..offset + end]));
            }
            offset += end;
        } else if name.eq_ignore_ascii_case("meta") {
            let attrs = attributes(&tag[name_end..]);
            let field = |key: &str| {
                attrs
                    .iter()
                    .find(|(n, _)| n.eq_ignore_ascii_case(key))
                    .map(|(_, v)| *v)
            };
            if let (Some(key), Some(value)) = (
                field("property").or_else(|| field("name")),
                field("content"),
            ) {
                let key = key.to_ascii_lowercase();
                let value = value.trim();
                if value.is_empty() {
                    continue;
                }
                match key.as_str() {
                    "og:description" | "twitter:description" | "description"
                        if description.is_none() || key == "og:description" =>
                    {
                        description = Some(
                            decode(value)
                                .split_whitespace()
                                .collect::<Vec<_>>()
                                .join(" ")
                                .chars()
                                .filter(|c| !c.is_control())
                                .take(280)
                                .collect(),
                        )
                    }
                    "og:video" | "og:video:url" | "og:video:secure_url" => {
                        video = true;
                        if source.is_none() || key == "og:video:secure_url" {
                            source = Some(decode(value));
                        }
                    }
                    "og:type" if value.to_ascii_lowercase().starts_with("video") => video = true,
                    _ => {}
                }
                if key == "og:title" || (key == "twitter:title" && title.is_none()) {
                    title = Some(decode(value));
                }
                if matches!(
                    key.as_str(),
                    "og:image" | "og:image:url" | "twitter:image" | "twitter:image:src"
                ) && image.is_none()
                {
                    image = Some(decode(value));
                }
            }
        }
    }
    (
        title
            .or(fallback)
            .map(|s| {
                s.split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .chars()
                    .filter(|c| !c.is_control())
                    .take(200)
                    .collect::<String>()
            })
            .filter(|s| !s.is_empty()),
        image,
        description,
        video,
        source,
    )
}

#[cfg(test)]
mod tests {
    use super::super::PreviewUrl;
    use super::*;

    #[test]
    fn only_public_http_destinations_are_allowed() {
        for url in [
            "file:///test",
            "http://localhost/",
            "https://localhost./",
            "https://sub.localhost/",
            "https://router.local/",
            "http://host.internal/",
            "http://router.home.arpa/",
            "https://127.0.0.1/",
            "https://[::1]/",
            "http://2130706433/",
            "http://user@example.com/",
            "http://example.com:8080/",
        ] {
            assert!(!allowed_url(&PreviewUrl::parse(url).unwrap()), "{url}");
        }
        for url in [
            "https://example.com/",
            "https://example.com/?token=test#fragment",
        ] {
            assert!(allowed_url(&PreviewUrl::parse(url).unwrap()));
        }
        for ip in [
            "127.0.0.1",
            "10.0.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "192.0.2.1",
            "198.18.0.1",
            "224.0.0.1",
            "::1",
            "::ffff:127.0.0.1",
            "fc00::1",
            "2001:db8::1",
        ] {
            assert!(!public_ip(ip.parse().unwrap()), "{ip}");
        }
        assert!(public_ip("8.8.8.8".parse().unwrap()));
        assert!(public_ip("2606:4700::1111".parse().unwrap()));
    }

    #[test]
    fn social_metadata() {
        assert_eq!(
            metadata(
                r#"<meta name="twitter:title" content="Clip"><meta name="description" content="Watch &amp; learn"><meta property="og:type" content="video.other"><meta name="twitter:image" content="/poster.jpg">"#
            ),
            (
                Some("Clip".into()),
                Some("/poster.jpg".into()),
                Some("Watch & learn".into()),
                true,
                None
            )
        );
    }
    #[test]
    fn preview_metadata_does_not_execute_or_use_script_markup() {
        let html = r#"<head><!--<meta property="og:title" content="wrong">--><script>"<meta property='og:title' content='wrong'>"</script><TITLE>Fallback</TITLE><meta content="A &amp; B > C" property="og:title"><meta property='og:image' content='/image.png'></head>"#;
        assert_eq!(
            metadata(html),
            (
                Some("A & B > C".into()),
                Some("/image.png".into()),
                None,
                false,
                None
            )
        );
        assert_eq!(
            metadata("<title>Only title</title>"),
            (Some("Only title".into()), None, None, false, None)
        );
        assert!(thumbnail_png(b"<svg onload='alert(1)'></svg>").is_none());
    }
}
