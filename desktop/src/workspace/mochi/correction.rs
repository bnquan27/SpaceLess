use std::ops::Range;

#[derive(Clone, Copy)]
pub struct CorrectionRule<'a> {
    pub phrase: &'a str,
    pub replacement: &'a str,
}

#[cfg(any(test, feature = "qa"))]
pub const QA_RULES: &[CorrectionRule<'_>] = &[CorrectionRule {
    phrase: "giúp tôi sữa tin nhắn",
    replacement: "giúp tôi sửa tin nhắn",
}];

#[derive(Debug, PartialEq)]
pub struct DisplayText {
    pub text: String,
    pub changed: Range<usize>,
}

pub fn safe(text: &str) -> bool {
    text.chars()
        .all(|c| c.is_alphabetic() || c.is_whitespace() || matches!(c, ',' | '!' | '?' | '…' | '.'))
        && !text
            .split_whitespace()
            .any(|word| word.trim_end_matches('.').contains('.'))
        && !text.split(|c: char| !c.is_alphabetic()).any(|word| {
            matches!(
                word.to_lowercase().as_str(),
                "không"
                    | "khong"
                    | "đừng"
                    | "dung"
                    | "chưa"
                    | "chua"
                    | "chẳng"
                    | "chả"
                    | "gửi"
                    | "gui"
                    | "gởi"
                    | "send"
                    | "hủy"
                    | "huỷ"
                    | "thôi"
            )
        })
}

pub fn edit(raw: &str, phrase: &str, replacement: &str) -> Result<String, &'static str> {
    if phrase.is_empty() || replacement.is_empty() || phrase == replacement {
        return Err("Nhập hai cụm từ khác nhau.");
    }
    if [phrase, replacement]
        .iter()
        .any(|s| s.chars().count() > 64 || s.contains(char::is_control))
    {
        return Err("Mỗi cụm từ tối đa 64 ký tự trên một dòng.");
    }
    let start = raw
        .find(phrase)
        .ok_or("Không tìm thấy cụm từ trong bản gốc.")?;
    if raw.rfind(phrase) != Some(start) {
        return Err("Cụm từ xuất hiện nhiều lần. Hãy nhập thêm từ bên cạnh.");
    }
    Ok(raw.replacen(phrase, replacement, 1))
}

pub fn memorable(raw: &str, phrase: &str, replacement: &str) -> bool {
    raw.split_whitespace().count() > phrase.split_whitespace().count()
        && [phrase, replacement].iter().all(|s| {
            s.split_whitespace().all(|w| {
                w.chars().all(char::is_alphabetic)
                    && !matches!(
                        w.to_lowercase().as_str(),
                        "anh" | "chị" | "em" | "bạn" | "tôi" | "mình" | "cậu" | "ông" | "bà"
                    )
            })
        })
        && correct(
            raw,
            &[CorrectionRule {
                phrase,
                replacement,
            }],
        )
        .is_some()
}

pub fn correct(text: &str, rules: &[CorrectionRule<'_>]) -> Option<DisplayText> {
    if rules.is_empty() || !safe(text) {
        return None;
    }
    let mut found = None;
    for &CorrectionRule {
        phrase,
        replacement,
    } in rules
    {
        if phrase == replacement
            || phrase.split_whitespace().count() < 2
            || replacement.trim().is_empty()
            || !safe(replacement)
        {
            continue;
        }
        for (start, _) in text
            .char_indices()
            .filter(|(start, _)| text[*start..].starts_with(phrase))
        {
            let end = start + phrase.len();
            if text[..start].ends_with(char::is_alphabetic)
                || text[end..].starts_with(char::is_alphabetic)
            {
                continue;
            }
            if found.is_some() {
                return None;
            }
            found = Some((start..end, replacement));
        }
    }
    let (range, replacement) = found?;
    let changed = range.start..range.start + replacement.len();
    let mut text = text.to_owned();
    text.replace_range(range, replacement);
    Some(DisplayText { text, changed })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manual_edits_require_one_occurrence_and_memory_requires_context() {
        assert!(
            correct(
                "a a a",
                &[CorrectionRule {
                    phrase: "a a",
                    replacement: "b"
                }]
            )
            .is_none()
        );
        assert!(edit("aaaa", "aaa", "b").is_err());
        assert!(edit("Xin chào", "vắng", "b").is_err());
        assert_eq!(
            edit("Xin chào", "chào", "chào nhé").unwrap(),
            "Xin chào nhé"
        );
        assert!(memorable("Đọc văn bản này", "văn bản", "văn kiện"));
        assert!(!memorable("Đọc văn bản.", "Đọc văn bản", "văn kiện"));
        assert!(!memorable("Đọc văn bản", "bản", "kiện"));
        assert!(!memorable("Gặp anh Nam nhé", "anh Nam", "anh Năm"));
        assert!(!memorable("Đừng đọc văn bản", "văn bản", "văn kiện"));
    }

    #[test]
    fn corrects_one_contextual_phrase_from_original_bytes() {
        let original = "Này, giúp tôi sữa tin nhắn nhé!";
        let display = correct(original, QA_RULES).unwrap();
        assert_eq!(display.text, "Này, giúp tôi sửa tin nhắn nhé!");
        assert_eq!(
            &display.text[display.changed.clone()],
            QA_RULES[0].replacement
        );
        assert_eq!(correct(original, QA_RULES), Some(display));
        assert_eq!(correct(original, &[QA_RULES[0]; 2]), None);
    }

    #[test]
    fn keeps_ambiguous_and_sensitive_text() {
        assert!(!safe("Đừng,đọc văn bản"));
        assert!(!safe("Đọc văn bản,gửi đi"));
        assert!(!safe("Đọc văn bản a.vn."));
        assert!(safe("Đọc văn bản,nhé."));
        for text in [
            "",
            "giúp tôi mua sữa",
            "giúp tôi sửa tin nhắn",
            "sữa tin nhắn",
            "Đừng giúp tôi sữa tin nhắn",
            "giúp tôi sữa tin nhắn 2",
            "giúp tôi sữa tin nhắn gửi cho Ánh",
            "Ánh Anh",
            "giúp tôi sữa tin nhắn a.vn",
            "giúp tôi sữa tin nhắn a/b",
            "giúp tôi sữa tin nhắn\u{301}",
            "giúp tôi sữa tin nhắnx",
            "xgiúp tôi sữa tin nhắn",
        ] {
            assert_eq!(correct(text, QA_RULES), None, "{text}");
        }
    }
}
