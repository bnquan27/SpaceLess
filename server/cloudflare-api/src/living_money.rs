use std::collections::BTreeMap;

pub fn parse_vnd(text: &str) -> Option<i64> {
    let mut amount = None;
    let mut consumed = 0;
    for (start, character) in text.char_indices() {
        if start < consumed || !character.is_ascii_digit() {
            continue;
        }
        let before = &text[..start];
        let tail = &text[start..];
        let end = tail
            .find(|character: char| !character.is_ascii_digit() && !matches!(character, '.' | ','))
            .unwrap_or(tail.len());
        let number = tail[..end].trim_end_matches(['.', ',']);
        consumed = start + number.len();
        let after_number = &text[consumed..];
        let after_space = after_number.trim_start();
        let unit_end = after_space
            .find(|character: char| !character.is_alphabetic() && character != '₫')
            .unwrap_or(after_space.len());
        let scale = match after_space[..unit_end].to_lowercase().as_str() {
            "₫" | "đ" | "d" | "vnd" | "vnđ" | "đồng" | "dong" => 1,
            "k" | "nghìn" | "nghin" | "ngàn" | "ngan" => 1_000,
            "tr" | "triệu" | "trieu" => 1_000_000,
            _ => continue,
        };
        let after_unit = &after_space[unit_end..];
        let fraction_end = after_unit
            .find(|character: char| !character.is_ascii_digit())
            .unwrap_or(after_unit.len());
        let after_amount = &after_unit[fraction_end..];
        consumed = text.len() - after_amount.len();

        if before.chars().next_back().is_some_and(|character| {
            character.is_alphabetic() || matches!(character, '_' | '@' | '#')
        }) {
            continue;
        }

        let operators = ['-', '–', '—', '−', '+', '/', '~', '±', '*', '×', '÷', '='];
        let next = after_amount.trim_start();
        let range_end = next.strip_prefix(operators).or_else(|| {
            let word = next.split_whitespace().next()?;
            matches!(word.to_lowercase().as_str(), "đến" | "tới" | "den" | "toi")
                .then_some(&next[word.len()..])
        });
        if amount.is_some()
            || before
                .trim_end()
                .chars()
                .next_back()
                .is_some_and(|character| {
                    character.is_ascii_digit() || operators.contains(&character)
                })
            || before.ends_with('.')
            || before.strip_suffix(':').is_some_and(|prefix| {
                prefix.ends_with(|character: char| character.is_ascii_digit())
            })
            || after_amount.chars().next().is_some_and(|character| {
                character.is_alphanumeric() || matches!(character, '_' | '%')
            })
            || range_end
                .and_then(|rest| rest.trim_start().chars().next())
                .is_some_and(|character| character.is_ascii_digit())
        {
            return None;
        }

        let shorthand = &after_unit[..fraction_end];
        let value = if scale == 1 {
            if !shorthand.is_empty() {
                return None;
            }
            integer_vnd(number)?
        } else if let Some((whole, fraction)) = number.split_once(['.', ',']) {
            if !shorthand.is_empty() || number.contains('.') && fraction.len() == 3 {
                return None;
            }
            scaled_vnd(whole, fraction, scale)?
        } else {
            if scale != 1_000_000 && !shorthand.is_empty() {
                return None;
            }
            scaled_vnd(number, shorthand, scale)?
        };
        if value == 0 {
            return None;
        }
        amount = Some(value);
    }
    amount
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
