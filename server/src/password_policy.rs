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
        assert!(valid_new_password("Abcdef1!"));
        assert!(valid_new_password("ĐặngMinh1!"));
        for value in ["", "Abcd1!", "abcdef1!", "Abcdefg!", "Abcdef12", "Abcdef1 ", "Abcdef1\n"] { assert!(!valid_new_password(value)); }
        assert!(valid_new_password(&format!("A1!{}", "🪐".repeat(125))));
        assert!(!valid_new_password(&format!("A1!{}", "🪐".repeat(126))));
    }
}
