#[path = "../../../server/cloudflare-api/src/living_money.rs"]
pub mod living_money;
#[path = "../../../server/cloudflare-api/src/living_rules.rs"]
mod living_rules;

use std::io::{self, BufRead};

fn main() -> io::Result<()> {
    let mode = std::env::args().nth(1);
    for line in io::stdin().lock().lines() {
        let line = line?;
        if mode.as_deref() == Some("route") && line.trim_start().starts_with('{') {
            let input: living_rules::state::Input = serde_json::from_str(&line)?;
            println!("{}", input.route()?);
            continue;
        }
        let messages: Vec<String> = serde_json::from_str(&line)
            .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        if mode.as_deref() == Some("money") {
            let amount = messages
                .first()
                .and_then(|text| living_money::parse_vnd(text));
            println!("{}", serde_json::json!(amount));
        } else if mode.as_deref() == Some("route") {
            println!("{}", living_rules::route(&messages));
        } else {
            println!("{}", living_rules::predict(&messages));
        }
    }
    Ok(())
}
