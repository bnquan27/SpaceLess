#[path = "../../../../desktop/src/workspace/mochi/correction.rs"]
pub mod correction;

use std::io::{self, Read, Write};

fn main() -> io::Result<()> {
    let mut raw = String::new();
    io::stdin().read_to_string(&mut raw)?;
    let shown = correction::correct(&raw, correction::QA_RULES);
    let text = shown.as_ref().map_or(&raw, |line| &line.text);
    io::stdout().write_all(text.as_bytes())
}
