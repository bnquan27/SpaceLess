use std::collections::BTreeMap;
use unicode_normalization::UnicodeNormalization;

fn digit(word: &str) -> Option<i64> {
    Some(match word {
        "không" | "khong" => 0,
        "một" | "mot" | "mốt" => 1,
        "hai" => 2,
        "ba" => 3,
        "bốn" | "bon" | "tư" | "tu" => 4,
        "năm" | "nam" | "lăm" | "lam" => 5,
        "sáu" | "sau" => 6,
        "bảy" | "bẩy" | "bay" => 7,
        "tám" | "tam" => 8,
        "chín" | "chin" => 9,
        _ => return None,
    })
}

fn group(words: &[&str]) -> Option<(i64, usize)> {
    let mut n = 0;
    let mut i = 0;
    let hundred = |s: &str| matches!(s, "trăm" | "tram");
    if hundred(words.first()?) {
        n = 100;
        i = 1;
    } else if words.get(1).is_some_and(|s| hundred(s)) {
        let count = digit(words[0]).or_else(|| words[0].parse().ok())?;
        if count > 9 {
            return None;
        }
        n = count * 100;
        i = 2;
    }
    if i > 0 && matches!(words.get(i), Some(&"linh" | &"lẻ" | &"le")) {
        let d = digit(words.get(i + 1)?)?;
        return Some((n + d, i + 2));
    }
    let Some(&first) = words.get(i) else {
        return Some((n, i));
    };
    let next = words.get(i + 1).copied().unwrap_or_default();
    if matches!(first, "mười" | "muoi") {
        n += 10;
        i += 1;
    } else if matches!(next, "mươi" | "muoi" | "chục" | "chuc" | "lăm" | "mốt") {
        n += digit(first)? * 10;
        i += 1;
        if !matches!(next, "lăm" | "mốt") {
            i += 1;
        }
    } else if let Some(d) = digit(first) {
        if i > 0 {
            return None;
        }
        return Some((d, i + 1));
    } else if i > 0 {
        return Some((n, i));
    } else {
        return Some((first.parse().ok()?, 1));
    }
    if let Some(d) = words.get(i).and_then(|w| digit(w))
        && !matches!(
            words.get(i + 1),
            Some(&"phần" | &"suất" | &"người" | &"đêm")
        )
    {
        n += d;
        i += 1;
    }
    Some((n, i))
}

fn unit(word: &str, price: bool) -> Option<i64> {
    Some(match word {
        "đ" | "₫" | "d" | "đồng" | "dong" | "vnđ" | "vnd" => 1,
        "k" | "nghìn" | "nghin" | "ngàn" | "ngan" => 1_000,
        "tr" | "triệu" | "trieu" => 1_000_000,
        "m" | "củ" | "chai" if price => 1_000_000,
        "xị" | "lít" if price => 100_000,
        "cành" if price => 1_000,
        _ => return None,
    })
}

fn joined(a: &str, b: &str) -> bool {
    !a.is_empty() && !b.is_empty() && a.as_ptr().wrapping_add(a.len()) == b.as_ptr()
}

fn amount(words: &[&str], price: bool) -> Option<(i64, usize)> {
    let first = *words.first()?;
    let half = |s: &str| matches!(s, "rưỡi" | "ruoi");
    let mut end = 1;
    while words
        .get(end)
        .is_some_and(|w| w.len() == 3 && w.bytes().all(|b| b.is_ascii_digit()))
        && first.bytes().all(|b| b.is_ascii_digit())
    {
        end += 1;
    }
    if end > 1 {
        if !matches!(
            words.get(end),
            Some(&"đồng" | &"dong" | &"vnđ" | &"vnd" | &"₫")
        ) {
            return None;
        }
        return Some((integer_vnd(&words[..end].join("."))?, end + 1));
    }
    let numeric = first.as_bytes().first()?.is_ascii_digit();
    let (count, mut i) = if numeric && !matches!(words.get(1), Some(&"trăm" | &"tram")) {
        (0, 1)
    } else if first == "củ" && price {
        (1, 0)
    } else {
        group(words)?
    };
    let name = words.get(i).copied().unwrap_or_default();
    let Some(scale) = unit(name, price) else {
        if !price
            || numeric
            || count < 10
            || (half(name) && count % 100 != 0)
            || !matches!(
                name,
                "" | "rưỡi"
                    | "ruoi"
                    | "nha"
                    | "nhé"
                    | "thôi"
                    | "đó"
                    | "tiền"
                    | "vào"
                    | "một"
                    | "ạ"
                    | "."
                    | ","
                    | "!"
                    | "?"
            )
        {
            return None;
        }
        let extra = half(name);
        if name == "một" && !matches!(words.get(i + 1), Some(&"phần" | &"suất" | &"người"))
        {
            return None;
        }
        return Some((
            count
                .checked_mul(1000)?
                .checked_add(if extra { 50_000 } else { 0 })?,
            i + usize::from(extra),
        ));
    };
    i += 1;
    let mut total = if numeric && i == 2 {
        if scale == 1 {
            integer_vnd(first)?
        } else if let Some((whole, part)) = first.split_once(['.', ',']) {
            if first.contains('.') && part.len() == 3 {
                return None;
            }
            scaled_vnd(whole, part, scale)?
        } else {
            scaled_vnd(first, "", scale)?
        }
    } else {
        count.checked_mul(scale)?
    };
    let mut last = scale;
    while last > 1 && i < words.len() {
        if half(words[i]) {
            if first.contains(['.', ',']) || (last == 1000 && total >= 100000) {
                return None;
            }
            total = total.checked_add(last / 2)?;
            i += 1;
            break;
        }
        if unit(words[i], price) == Some(1) {
            i += 1;
            break;
        }
        let link = matches!(words[i], "lẻ" | "le" | "linh");
        i += usize::from(link);
        let Some((part, len)) = group(&words[i..]) else {
            if link || words[i].as_bytes()[0].is_ascii_digit() {
                return None;
            }
            break;
        };
        let suffix = words.get(i + len).copied().unwrap_or_default();
        if let Some(smaller) = unit(suffix, price) {
            let addition = part.checked_mul(smaller)?;
            if smaller >= last || addition >= last || joined(words[i - 1], words[i]) {
                return None;
            }
            total = total.checked_add(addition)?;
            last = smaller;
            i += len + 1;
        } else if matches!(name, "tr" | "m")
            && last == scale
            && !first.contains(['.', ','])
            && len == 1
            && words[i].bytes().all(|b| b.is_ascii_digit())
        {
            if matches!(suffix, "người" | "suất" | "phần" | "vé" | "ngày" | "đêm") {
                return None;
            }
            total = total.checked_add(scaled_vnd("0", words[i], scale)?)?;
            i += 1;
            break;
        } else if words[i] == "một" && matches!(suffix, "đêm" | "người" | "phần" | "suất")
        {
            break;
        } else {
            return None;
        }
    }
    Some((total, i))
}

fn tokenize(mut text: &str) -> Vec<&str> {
    let mut words = Vec::new();
    while let Some(first) = text.chars().next() {
        let mut length = first.len_utf8();
        if first.is_ascii_digit() {
            let bytes = text.as_bytes();
            while length < bytes.len()
                && (bytes[length].is_ascii_digit()
                    || (matches!(bytes[length], b'.' | b',')
                        && bytes.get(length + 1).is_some_and(u8::is_ascii_digit)))
            {
                length += 1;
            }
        } else if first.is_alphabetic() {
            length = text
                .find(|ch: char| !ch.is_alphabetic())
                .unwrap_or(text.len());
        }
        if !first.is_whitespace() {
            words.push(&text[..length]);
        }
        text = &text[length..];
    }
    words
}

pub fn parse_vnd(text: &str) -> Option<i64> {
    let text = text.to_lowercase().nfc().collect::<String>();
    let words = tokenize(&text);
    let price = matches!(words.as_slice(),[a,"m",b] if a.parse::<u32>().is_ok() && b.parse::<u32>().is_ok())
        || words.iter().any(|w| {
            matches!(
                *w,
                "tiền"
                    | "tien"
                    | "giá"
                    | "gia"
                    | "phí"
                    | "bill"
                    | "hết"
                    | "tốn"
                    | "nợ"
                    | "góp"
                    | "thuê"
                    | "cọc"
                    | "chuyển"
                    | "ứng"
                    | "trả"
                    | "quỹ"
                    | "tính"
                    | "buffet"
                    | "bữa"
                    | "suất"
                    | "ly"
                    | "vé"
            )
        })
        || text.contains("thanh lý")
        || text.contains("ngân sách")
        || text.contains("hóa đơn")
        || text.contains("mua lại")
        || text.contains("mỗi người")
        || text.contains("tổng cộng");
    let mut found = None;
    let mut i = 0;
    while i < words.len() {
        let word = words[i];
        let numeric = word.as_bytes()[0].is_ascii_digit();
        let before = words.get(i.wrapping_sub(1)).copied().unwrap_or_default();
        let next = words.get(i + 1).copied().unwrap_or_default();
        let physical = matches!(next, "chai" | "lít" | "củ" | "cành" | "xị" | "m")
            && (matches!(before, "cao" | "dài" | "rộng" | "sâu" | "cách")
                || words[i + 2..].iter().take(2).any(|s| {
                    matches!(
                        *s,
                        "nước"
                            | "bia"
                            | "sữa"
                            | "dầu"
                            | "xăng"
                            | "rượu"
                            | "khoai"
                            | "hoa"
                            | "vải"
                            | "dây"
                    )
                })
                || (next == "lít" && matches!(before, "còn" | "đổ" | "chứa" | "mua")));
        if physical {
            i += 2;
            if next == "m"
                && words
                    .get(i)
                    .is_some_and(|s| s.as_bytes()[0].is_ascii_digit())
            {
                i += 1;
            }
            continue;
        }
        let Some((value, len)) = amount(&words[i..], price) else {
            if (numeric || digit(word).is_some()) && unit(next, price).is_some() {
                return None;
            }
            i += 1;
            continue;
        };
        let after = words.get(i + len).copied().unwrap_or_default();
        let operator = |s: &str| {
            matches!(
                s,
                "-" | "–" | "—" | "−" | "+" | "/" | "~" | "±" | "*" | "×" | "÷" | "="
            )
        };

        if found.is_some()
            || value <= 0
            || operator(before)
            || matches!(before, "@" | "#" | "_")
            || (before == "." && joined(before, word))
            || (matches!(before, "trăm" | "tram" | "triệu" | "trieu")
                && i >= 2
                && digit(words[i - 2]).is_some())
            || (matches!(
                after,
                "rưỡi" | "ruoi" | "trăm" | "tram" | "triệu" | "trieu" | "nghìn" | "ngàn"
            ))
            || before.as_bytes().first().is_some_and(u8::is_ascii_digit)
            || (numeric
                && joined(before, word)
                && before.chars().next().is_some_and(char::is_alphabetic))
            || (before == ":" && i >= 2 && words[i - 2].parse::<u64>().is_ok())
            || matches!(after, "%" | "_")
            || (joined(words[i + len - 1], after)
                && after.chars().next().is_some_and(char::is_alphanumeric))
            || ((operator(after) || matches!(after, "đến" | "tới" | "den" | "toi"))
                && words
                    .get(i + len + 1)
                    .is_some_and(|w| w.as_bytes()[0].is_ascii_digit()))
        {
            return None;
        }
        found = Some(value);
        i += len;
    }
    found
}

fn integer_vnd(number: &str) -> Option<i64> {
    if !number.contains('.') {
        return number.parse().ok();
    }
    let mut groups = number.split('.');
    let first = groups.next()?;
    if first.len() > 3 || first.starts_with('0') {
        return None;
    }
    let mut amount = first.parse::<i64>().ok()?;
    for group in groups {
        if group.len() != 3 {
            return None;
        }
        amount = amount
            .checked_mul(1_000)?
            .checked_add(group.parse().ok()?)?;
    }
    Some(amount)
}

fn scaled_vnd(whole: &str, fraction: &str, scale: i64) -> Option<i64> {
    let whole = whole.parse::<i64>().ok()?.checked_mul(scale)?;
    if fraction.is_empty() {
        return Some(whole);
    }
    if !fraction.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let divisor = 10_i64.checked_pow(fraction.len().try_into().ok()?)?;
    if divisor > scale {
        return None;
    }
    whole.checked_add(fraction.parse::<i64>().ok()? * (scale / divisor))
}

#[derive(Debug, PartialEq, Eq)]
pub enum SplitError {
    InvalidAmount,
    InvalidMember,
    EmptyParticipants,
    DuplicateParticipant,
    PayerConfirmationRequired,
}

#[derive(Debug, PartialEq, Eq)]
pub struct EqualSplit {
    amount_vnd: i64,
    payer_id: i64,
    participant_ids: Vec<i64>,
}

impl EqualSplit {
    pub fn new(
        amount_vnd: i64,
        payer_id: i64,
        participant_ids: &[i64],
    ) -> Result<Self, SplitError> {
        if amount_vnd <= 0 {
            return Err(SplitError::InvalidAmount);
        }
        if payer_id <= 0 || participant_ids.iter().any(|id| *id <= 0) {
            return Err(SplitError::InvalidMember);
        }
        if participant_ids.is_empty() {
            return Err(SplitError::EmptyParticipants);
        }
        let mut participant_ids = participant_ids.to_vec();
        participant_ids.sort_unstable();
        if participant_ids.windows(2).any(|pair| pair[0] == pair[1]) {
            return Err(SplitError::DuplicateParticipant);
        }
        Ok(Self {
            amount_vnd,
            payer_id,
            participant_ids,
        })
    }

    pub fn confirm(&self, actor_id: i64) -> Result<Vec<(i64, i64)>, SplitError> {
        if actor_id != self.payer_id {
            return Err(SplitError::PayerConfirmationRequired);
        }
        let count = self.participant_ids.len() as i64;
        let per_person = self.amount_vnd / count;
        let remainder = (self.amount_vnd % count) as usize;
        let mut balances: BTreeMap<i64, i64> = self
            .participant_ids
            .iter()
            .enumerate()
            .map(|(index, id)| (*id, -per_person - i64::from(index < remainder)))
            .collect();
        *balances.entry(self.payer_id).or_default() += self.amount_vnd;
        Ok(balances.into_iter().collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_composite_amounts_without_dropping_digits() {
        for (text, expected) in [
            ("Báo giá 8 tr 4", 8_400_000),
            ("Đã trả 6 triệu rưỡi", 6_500_000),
            ("2 triệu bốn trăm tám mươi nghìn", 2_480_000),
            ("5 triệu 2 trăm ngàn", 5_200_000),
            ("hai triệu 305 nghìn", 2_305_000),
            ("ba trieu le bay nghin", 3_007_000),
            ("sáu mươi tư nghìn chín trăm đồng", 64_900),
            ("Góp 3m07 tiền nhà", 3_070_000),
            ("1m3", 1_300_000),
            ("Mỗi người hai trăm", 200_000),
            ("Mua 2 chai nước giá 30k", 30_000),
            ("Tôi cao 1m8, vé 70k", 70_000),
            ("Phí xe 65 000 VNĐ", 65_000),
            ("1 230 500 đồng", 1_230_500),
            ("Tiền cơm bốn chục", 40_000),
            ("Quán tính ba xị rưỡi", 350_000),
        ] {
            assert_eq!(parse_vnd(text), Some(expected), "{text}");
        }
    }

    #[test]
    fn rejects_non_prices_and_incomplete_money_expressions() {
        for text in [
            "Cao 1m75",
            "Giá 3m2 vải",
            "Hết xăng còn 3 lít",
            "Hết 5 chai bia rồi",
            "Tiền ăn một trăm hai",
            "Tổng cộng hai triệu lẻ",
            "Bàn dài 2m",
            "mua 3 lít sữa",
            "Cho 2 chai nước",
            "hai trăm người",
            "Mua năm chục vé",
            "Tiền ăn cho hai trăm người",
            "Tôi cao một mét",
            "Tiền ship 3 triệu 50k hoặc 4 triệu",
            "2 triệu 3 triệu",
            "5 triệu 2 trăm nghìn 4 triệu",
            "hai trăm",
            "giá 50k đến 80k",
            "Đặt cọc 1tr 2 người",
            "giá 10 00 000 đồng",
        ] {
            assert_eq!(parse_vnd(text), None, "{text}");
        }
    }

    #[test]
    fn parses_distinct_vietnamese_money_forms() {
        let forms = [
            ("Tổng bill {n}k nha!", 1_000, 0),
            ("Chuyển tớ ({n} K).", 1_000, 0),
            ("Mỗi bạn gửi {n} nghìn nhé", 1_000, 0),
            ("Phần mình {n} NGHIN", 1_000, 0),
            ("Món của Huy {n} ngàn đó", 1_000, 0),
            ("ban gui lai {n} ngan nhe", 1_000, 0),
            ("Giá {n}.000đ.", 1_000, 0),
            ("Tiền ship {n}.000 ₫, mình trả.", 1_000, 0),
            ("Cọc {n}.000 VND", 1_000, 0),
            ("Chia {n}.250 đồng nè", 1_000, 250),
            ("Hóa đơn:{n}.000.001 VNĐ", 1_000_000, 1),
            ("Quân ứng {n}tr trước", 1_000_000, 0),
            ("Chi {n} triệu nha", 1_000_000, 0),
            ("chot {n} trieu", 1_000_000, 0),
            ("Chốt {n}tr2 nha", 1_000_000, 200_000),
            ("Hết {n}tr025", 1_000_000, 25_000),
            ("Quỹ còn {n},25 triệu", 1_000_000, 250_000),
            ("Ứng {n}.75tr cho nhóm", 1_000_000, 750_000),
            ("Thêm {n},5k phí", 1_000, 500),
            ("Trả {n}đ cho 2 món lúc 12:30", 1, 0),
        ];
        let mut distinct = std::collections::BTreeSet::new();
        for number in [1_i64, 4, 12, 50, 75, 811] {
            for (form, scale, extra) in forms {
                let input = form.replace("{n}", &number.to_string());
                assert!(distinct.insert(input.clone()));
                assert_eq!(parse_vnd(&input), Some(number * scale + extra), "{input}");
            }
        }
        assert_eq!(distinct.len(), 120);
    }

    #[test]
    fn refuses_ambiguous_invalid_or_unmarked_values() {
        for input in [
            "",
            "đi ăn lúc 18:30",
            "50000",
            "2 USD",
            "50km",
            "50kg",
            "@quan50k",
            "https://example.com/50k",
            "50k và 60k",
            "50k hoặc 50k",
            "50k hoặc -50k",
            "10-20k",
            "10 – 20k",
            "50k tới 100",
            "50k - 100",
            "50k * 3",
            "lúc 18:30k",
            "-50k",
            "±50k",
            "50 500đ",
            "50.00đ",
            "50,000đ",
            "1.200tr",
            "1tr2k",
            "1,2tr3",
            "1tr0000001",
            "0,0001k",
            "0đ",
            "9223372036854775808đ",
            "9223372036855tr",
            "50.00đ và 20k",
        ] {
            assert_eq!(parse_vnd(input), None, "{input}");
        }
        assert_eq!(parse_vnd("9.223.372.036.854.775.807đ"), Some(i64::MAX));
    }

    #[test]
    fn pays_only_after_payer_confirmation_in_stable_id_order() {
        let draft = EqualSplit::new(100, 10, &[20, 10, 2]).unwrap();
        assert_eq!(draft.confirm(2), Err(SplitError::PayerConfirmationRequired));
        assert_eq!(draft.confirm(10), Ok(vec![(2, -34), (10, 67), (20, -33)]));
        assert_eq!(
            draft.confirm(10),
            EqualSplit::new(100, 10, &[2, 20, 10]).unwrap().confirm(10)
        );
    }

    #[test]
    fn splits_zero_sum_at_bounds_and_with_an_outside_payer() {
        for amount in [1, 2, 3, 1_006, i64::MAX] {
            for payer in [1, 10, 15, 99] {
                let balances = EqualSplit::new(amount, payer, &[1, 10, 20])
                    .unwrap()
                    .confirm(payer)
                    .unwrap();
                assert_eq!(
                    balances
                        .iter()
                        .map(|(_, net)| i128::from(*net))
                        .sum::<i128>(),
                    0
                );
            }
        }
        assert_eq!(
            EqualSplit::new(2, 9, &[20, 10, 2]).unwrap().confirm(9),
            Ok(vec![(2, -1), (9, 2), (10, -1), (20, 0)])
        );
    }

    #[test]
    fn rejects_invalid_expenses() {
        assert_eq!(EqualSplit::new(0, 1, &[2]), Err(SplitError::InvalidAmount));
        assert_eq!(EqualSplit::new(-1, 1, &[2]), Err(SplitError::InvalidAmount));
        assert_eq!(EqualSplit::new(1, 0, &[2]), Err(SplitError::InvalidMember));
        assert_eq!(EqualSplit::new(1, 1, &[-2]), Err(SplitError::InvalidMember));
        assert_eq!(
            EqualSplit::new(1, 1, &[]),
            Err(SplitError::EmptyParticipants)
        );
        assert_eq!(
            EqualSplit::new(1, 1, &[2, 2]),
            Err(SplitError::DuplicateParticipant)
        );
    }
}
