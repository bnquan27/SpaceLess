use std::ops::Range;

use url::Url;

pub const LIMIT: usize = 4000;
const SPECIAL: &str = r"\*`[]()";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Style {
    Bold,
    Italic,
    Code,
}

#[derive(Debug, Default, PartialEq)]
pub struct Rich {
    pub text: String,
    pub styles: Vec<(Range<usize>, Style)>,
    pub links: Vec<(Range<usize>, Url)>,
}

pub fn web_url(value: &str) -> Option<Url> {
    let value = value.trim();
    if value
        .chars()
        .any(|c| c.is_whitespace() || c.is_control() || c == '\\')
    {
        return None;
    }
    let (scheme, rest) = value.split_once("://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    if !(scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https"))
        || authority.is_empty()
        || authority.contains('@')
    {
        return None;
    }
    let url = Url::parse(value).ok()?;
    (matches!(url.scheme(), "http" | "https")
        && url.has_host()
        && url.username().is_empty()
        && url.password().is_none())
    .then_some(url)
}

fn escaped(text: &str, allowed: &str) -> Option<char> {
    let mut chars = text.chars();
    (chars.next() == Some('\\'))
        .then(|| chars.next())
        .flatten()
        .filter(|c| allowed.contains(*c))
}

fn enclosed(text: &str, open: &str, close: &str) -> Option<(String, usize)> {
    let code = open == "`";
    let body = text.strip_prefix(open)?;
    let stop = close.chars().next()?;
    let mut inner = String::new();
    let mut at = 0;
    while let Some(c) = body[at..].chars().next() {
        if let Some(plain) = escaped(&body[at..], if code { r"\`" } else { SPECIAL }) {
            inner.push(plain);
            at += 1 + plain.len_utf8();
        } else if c == stop {
            let whole = open.len() + at + close.len();
            return (!inner.is_empty() && body[at..].starts_with(close)).then_some((inner, whole));
        } else if c == '\n' || (c == '\\' && !code) {
            return None;
        } else {
            inner.push(c);
            at += c.len_utf8();
        }
    }
    None
}

fn web_links(text: &str) -> Vec<(Range<usize>, Url)> {
    let lower = text.to_ascii_lowercase();
    let mut found = Vec::new();
    let mut from = 0;
    while let Some(start) = lower[from..].find("http").map(|at| from + at) {
        from = start + 4;
        let rest = &lower[start..];
        let before = text[..start].chars().next_back();
        if !(rest.starts_with("http://") || rest.starts_with("https://"))
            || before.is_some_and(|c| c.is_alphanumeric() || c == '_')
        {
            continue;
        }
        let length = rest
            .find(|c: char| c.is_whitespace() || "<>\"`".contains(c))
            .unwrap_or(rest.len());
        let mut label =
            text[start..start + length].trim_end_matches(['.', ',', '!', '?', ';', ':', '…']);
        for (open, close) in [('(', ')'), ('[', ']'), ('{', '}')] {
            while label.ends_with(close)
                && label.matches(close).count() > label.matches(open).count()
            {
                label = &label[..label.len() - 1];
            }
        }
        if let Some(url) = web_url(label) {
            from = start + label.len();
            found.push((start..from, url));
        }
    }
    found
}

impl Rich {
    fn add(&mut self, text: &str, style: Option<Style>) {
        let start = self.text.len();
        self.text.push_str(text);
        if let Some(style) = style {
            self.styles.push((start..self.text.len(), style));
        }
        if style != Some(Style::Code) {
            let links = web_links(text);
            self.links.extend(
                links
                    .into_iter()
                    .map(|(range, url)| (start + range.start..start + range.end, url)),
            );
        }
    }

    pub fn parse(source: &str) -> Self {
        let mut rich = Self::default();
        let mut plain = String::new();
        let mut at = 0;
        while let Some(c) = source[at..].chars().next() {
            let rest = &source[at..];
            if let Some(c) = escaped(rest, SPECIAL) {
                plain.push(c);
                at += 1 + c.len_utf8();
                continue;
            }
            if c == '['
                && let Some((label, length)) = enclosed(rest, "[", "](")
                && let Some(end) = rest[length..].find(|c: char| c == ')' || c.is_whitespace())
                && end > 0
                && rest[length + end..].starts_with(')')
            {
                let whole = length + end + 1;
                match web_url(&rest[length..length + end]) {
                    Some(url) => {
                        rich.add(&std::mem::take(&mut plain), None);
                        let start = rich.text.len();
                        rich.text.push_str(&label);
                        rich.links.push((start..rich.text.len(), url));
                    }
                    None => plain.push_str(&rest[..whole]),
                }
                at += whole;
                continue;
            }
            let styled = match c {
                '`' => enclosed(rest, "`", "`").map(|found| (found, Style::Code)),
                '*' => enclosed(rest, "**", "**")
                    .map(|found| (found, Style::Bold))
                    .or_else(|| enclosed(rest, "*", "*").map(|found| (found, Style::Italic))),
                _ => None,
            };
            match styled {
                Some(((inner, length), style)) => {
                    rich.add(&std::mem::take(&mut plain), None);
                    rich.add(&inner, Some(style));
                    at += length;
                }
                None => {
                    plain.push(c);
                    at += c.len_utf8();
                }
            }
        }
        rich.add(&plain, None);
        rich
    }
}

pub fn blank(source: &str) -> bool {
    matches!(source.trim(), "" | "****" | "**" | "``")
}

pub fn visible(source: &str) -> String {
    Rich::parse(source).text
}

pub fn wrap(text: &str, style: Style) -> String {
    let mark = match style {
        Style::Bold => "**",
        Style::Italic => "*",
        Style::Code => "`",
    };
    let inside = |line: &str| {
        let inner = line.strip_prefix(mark)?.strip_suffix(mark)?;
        let same = style != Style::Italic || !inner.starts_with('*');
        (same && !inner.is_empty()).then(|| inner.to_owned())
    };
    let lines: Vec<_> = text.split('\n').collect();
    let whole: Option<Vec<_>> = lines
        .iter()
        .filter(|line| !line.is_empty())
        .map(|line| inside(line))
        .collect();
    if let Some(inner) = whole.filter(|inner| !inner.is_empty()) {
        let mut inner = inner.into_iter();
        return lines
            .iter()
            .map(|line| match line.is_empty() {
                true => String::new(),
                false => inner.next().unwrap_or_default(),
            })
            .collect::<Vec<_>>()
            .join("\n");
    }
    lines
        .iter()
        .map(|line| match line.is_empty() {
            true => String::new(),
            false => format!("{mark}{line}{mark}"),
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn styles(source: &str) -> (String, Vec<(String, Style)>) {
        let rich = Rich::parse(source);
        let styles = rich
            .styles
            .iter()
            .map(|(range, style)| (rich.text[range.clone()].to_owned(), *style))
            .collect();
        (rich.text, styles)
    }

    #[test]
    fn inline_marks_follow_the_previous_client() {
        for (source, text, marks) in [
            (
                "**đậm** và *nghiêng*",
                "đậm và nghiêng",
                vec![("đậm", Style::Bold), ("nghiêng", Style::Italic)],
            ),
            (r"\*giữ\* nguyên", "*giữ* nguyên", vec![]),
            (r"`a\`b*c*`", "a`b*c*", vec![("a`b*c*", Style::Code)]),
            (r"**a\*b**", "a*b", vec![("a*b", Style::Bold)]),
            ("2 * 3 = 6", "2 * 3 = 6", vec![]),
            ("**hở", "**hở", vec![]),
            ("*a\nb*", "*a\nb*", vec![]),
            ("****", "****", vec![]),
            (r"C:\tep", r"C:\tep", vec![]),
        ] {
            let marks: Vec<_> = marks.into_iter().map(|(t, s)| (t.to_owned(), s)).collect();
            assert_eq!(styles(source), (text.to_owned(), marks), "{source}");
        }
    }

    #[test]
    fn links_are_found_without_trailing_punctuation() {
        for (source, label, url) in [
            ("xem https://a.vn/x.", "https://a.vn/x", "https://a.vn/x"),
            (
                "(https://a.vn/b_(c))",
                "https://a.vn/b_(c)",
                "https://a.vn/b_(c)",
            ),
            ("[Tài liệu](https://a.vn/t)", "Tài liệu", "https://a.vn/t"),
            ("**HTTPS://A.vn**", "HTTPS://A.vn", "https://a.vn/"),
        ] {
            let rich = Rich::parse(source);
            assert_eq!(rich.links.len(), 1, "{source}");
            assert_eq!(&rich.text[rich.links[0].0.clone()], label);
            assert_eq!(rich.links[0].1.as_str(), url);
        }
        for source in [
            "xhttps://a.vn",
            "`https://a.vn`",
            "https://u:p@a.vn",
            "https://@a.vn",
            "http://:x@a.vn",
            "https:///a.vn",
            "https:a.vn/path://x",
            "[x](javascript:alert(1))",
            "ftp://a.vn",
            "http://",
        ] {
            assert!(Rich::parse(source).links.is_empty(), "{source}");
        }
        assert_eq!(visible("[x](ftp://a.vn)"), "[x](ftp://a.vn)");
    }

    #[test]
    fn wrapping_twice_restores_the_selection() {
        for style in [Style::Bold, Style::Italic, Style::Code] {
            let once = wrap("một\n\nhai", style);
            assert_eq!(visible(&once), "một\n\nhai");
            assert_eq!(wrap(&once, style), "một\n\nhai");
        }
        assert_eq!(wrap("**a**", Style::Italic), "***a***");
    }
}
