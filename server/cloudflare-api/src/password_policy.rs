pub fn valid_new_password(password: &str) -> bool {
    (8..=128).contains(&password.chars().count())
        && password.chars().any(char::is_uppercase)
        && password.bytes().any(|c| c.is_ascii_digit())
        && password.chars().any(|c| !c.is_alphanumeric() && !c.is_whitespace() && !c.is_control())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_medium_and_rejects_missing_requirements() {
        let random = uuid::Uuid::new_v4().simple().to_string();
        let medium = format!("A{}1!", &random[..5]);
        assert_eq!(medium.chars().count(), 8);
        assert!(valid_new_password(&medium));
        assert!(valid_new_password(&format!("Đặng{}1!", &random[..5])));
        let no_digit: String = medium.chars().map(|c| if c.is_ascii_digit() { 'x' } else { c }).collect();
        for value in [String::new(), format!("A{}1!", &random[..3]), medium.to_lowercase(), no_digit, medium.replace('!', "x"), medium.replace('!', " "), medium.replace('!', "\n")] { assert!(!valid_new_password(&value)); }
        assert!(valid_new_password(&format!("{medium}{}", "🪐".repeat(120))));
        assert!(!valid_new_password(&format!("{medium}{}", "🪐".repeat(121))));
    }
}
