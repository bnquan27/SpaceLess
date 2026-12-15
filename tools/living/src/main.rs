#[path = "../../../server/cloudflare-api/src/living_money.rs"]
pub mod living_money;
#[path = "../../../server/cloudflare-api/src/living_rules.rs"]
mod living_rules;

use std::io::{self, BufRead};

fn main() -> io::Result<()> {
    let money = std::env::args().nth(1).as_deref() == Some("money");
    for line in io::stdin().lock().lines() {
        let messages: Vec<String> = serde_json::from_str(&line?)
            .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        if money {
            let amount = messages
                .first()
                .and_then(|text| living_money::parse_vnd(text));
            println!("{}", serde_json::json!(amount));
        } else {
            println!("{}", living_rules::predict(&messages));
        }
    }
    Ok(())
}
