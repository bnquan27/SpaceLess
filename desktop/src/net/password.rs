pub const RULES: &str =
    "Từ 8 đến 128 ký tự, có ít nhất 1 chữ hoa, 1 số và 1 ký tự đặc biệt (không phải khoảng trắng).";

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Debug)]
pub enum Strength {
    Empty,
    Weak,
    Medium,
    Strong,
}

impl Strength {
    pub fn label(self) -> &'static str {
        match self {
            Self::Empty => "Chưa nhập",
            Self::Weak => "Yếu",
            Self::Medium => "Trung bình",
            Self::Strong => "Mạnh",
        }
    }

    pub fn valid(self) -> bool {
        self >= Self::Medium
    }
}

pub fn missing(password: &str) -> Vec<&'static str> {
    let length = password.chars().count();
    [
        (length >= 8, "ít nhất 8 ký tự"),
        (length <= 128, "không quá 128 ký tự"),
        (password.chars().any(char::is_uppercase), "chữ hoa"),
        (password.bytes().any(|c| c.is_ascii_digit()), "số"),
        (
            password
                .chars()
                .any(|c| !c.is_alphanumeric() && !c.is_whitespace() && !c.is_control()),
            "ký tự đặc biệt",
        ),
    ]
    .into_iter()
    .filter_map(|(met, label)| (!met).then_some(label))
    .collect()
}

pub fn stronger(password: &str) -> Vec<&'static str> {
    [
        (password.chars().count() >= 12, "dài từ 12 ký tự"),
        (password.chars().any(char::is_lowercase), "có chữ thường"),
    ]
    .into_iter()
    .filter_map(|(met, label)| (!met).then_some(label))
    .collect()
}

pub fn strength(password: &str) -> Strength {
    if password.is_empty() {
        Strength::Empty
    } else if !missing(password).is_empty() {
        Strength::Weak
    } else if stronger(password).is_empty() {
        Strength::Strong
    } else {
        Strength::Medium
    }
}

pub fn valid_email(value: &str) -> bool {
    let Some((local, domain)) = value.split_once('@') else {
        return false;
    };
    !local.is_empty()
        && local
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b".!#$%&'*+/=?^_`{|}~-".contains(&c))
        && domain.split('.').all(|label| {
            (1..=63).contains(&label.len())
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strength_follows_the_server_rules() {
        let digit = rand::random::<u8>() % 10;
        let short = format!("Abcde{digit}!");
        let minimum = format!("Abcdef{digit}!");
        let uppercase = format!("ABCDEFGHIJ{digit}!");
        let mixed = uppercase.to_ascii_lowercase().replacen('a', "A", 1);
        assert_eq!(strength(&minimum[..0]), Strength::Empty);
        assert_eq!(strength(&short), Strength::Weak);
        assert_eq!(strength(&minimum), Strength::Medium);
        assert_eq!(strength(&uppercase), Strength::Medium);
        assert_eq!(strength(&mixed), Strength::Strong);
        assert_eq!(strength(&format!("Đặng123{digit}!")), Strength::Medium);
        assert!(strength(&format!("{minimum}{}", "🪐".repeat(120))).valid());
        assert!(!strength(&format!("{minimum}{}", "🪐".repeat(121))).valid());
        assert_eq!(
            missing(&minimum.to_lowercase().replace('!', " ")),
            ["chữ hoa", "ký tự đặc biệt"]
        );
        assert_eq!(missing(&minimum.replace(char::is_numeric, "g")), ["số"]);
        assert_eq!(missing(&short), ["ít nhất 8 ký tự"]);
        assert_eq!(stronger(&minimum), ["dài từ 12 ký tự"]);
        assert_eq!(stronger(&uppercase), ["có chữ thường"]);
    }

    #[test]
    fn email_matches_the_browser_field_rules() {
        for value in ["ban@example.com", "a.b+c@mail.example.vn", "ban@localhost"] {
            assert!(valid_email(value), "{value}");
        }
        for value in [
            "",
            "ban",
            "@example.com",
            "ban@",
            "ban@-a.com",
            "ban@a..com",
            "b n@a.com",
            "a@b@c.vn",
        ] {
            assert!(!valid_email(value), "{value}");
        }
    }
}
