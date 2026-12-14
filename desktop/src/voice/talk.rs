use std::{
    collections::{HashMap, HashSet},
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::sheet::{self, Pointer, Sheet};

pub const EVENTS: &str = "spaceless.voice.event.v1";
pub const SNAPSHOTS: &str = "spaceless.voice.snapshot.v1";
pub const PACKET: usize = 12_000;
pub const SNAPSHOT: usize = 2_000_000;
pub const TEXT: usize = 1000;
pub const NAME: usize = 120;
const IDENTIFIER: usize = 80;
const MESSAGES: usize = 100;
const CLOCK: u64 = 9_007_199_254_740_989;
const ANSWER: Duration = Duration::from_secs(2);

pub fn units(text: &str) -> usize {
    text.encode_utf16().count()
}

pub fn fits(text: &str, limit: usize) -> bool {
    !text.is_empty() && units(text) <= limit
}

pub fn cut(name: &str) -> String {
    let mut used = 0;
    name.chars()
        .take_while(|c| {
            used += c.len_utf16();
            used <= NAME
        })
        .collect()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Line {
    pub id: String,
    pub clock: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sent_at: Option<i64>,
    pub text: String,
    #[serde(default)]
    pub name: String,
}

impl Line {
    fn valid(&self) -> bool {
        fits(&self.id, IDENTIFIER)
            && self.clock <= CLOCK
            && fits(&self.text, TEXT)
            && fits(&self.name, NAME)
    }
}

#[derive(Debug, PartialEq)]
pub enum Heard {
    Chat(Line),
    Sync,
    Stroke(Value),
    Point(Pointer),
    Board,
    Snapshot(Vec<Line>, Box<sheet::News>),
}

pub fn event(bytes: &[u8]) -> Option<Heard> {
    if bytes.len() > PACKET {
        return None;
    }
    let mut value: Value = serde_json::from_slice(bytes).ok()?;
    match value["kind"].as_str()? {
        "chat" => serde_json::from_value(value).ok().map(Heard::Chat),
        "sync" => Some(Heard::Sync),
        "stroke" => Some(Heard::Stroke(value["stroke"].take())),
        "cursor" => Pointer::read(&value).map(Heard::Point),
        "board" => Some(Heard::Board),
        _ => None,
    }
}

pub fn snapshot(text: &str) -> Option<Heard> {
    if units(text) > SNAPSHOT {
        return None;
    }
    let mut value: Value = serde_json::from_str(text).ok()?;
    let lines = value["messages"].as_array_mut().map(std::mem::take);
    let lines = lines.filter(|lines| lines.len() <= MESSAGES);
    Some(Heard::Snapshot(
        lines
            .into_iter()
            .flatten()
            .filter_map(|line| serde_json::from_value(line).ok())
            .collect(),
        Box::new(sheet::News::read(&mut value)),
    ))
}

#[derive(Debug, PartialEq)]
pub enum Say {
    Event(String),
    Glance(String),
    Snapshot { text: String, to: Option<String> },
}

#[derive(Default)]
pub struct Talk {
    lines: Vec<Line>,
    mine: HashSet<String>,
    times: HashMap<String, chrono::DateTime<chrono::Utc>>,
    clock: u64,
    answered: HashMap<String, Instant>,
    pub sheet: Sheet,
}

impl Talk {
    pub fn lines(&self) -> &[Line] {
        &self.lines
    }

    pub fn local_time(&self, line: &Line) -> Option<String> {
        self.times
            .get(&line.id)
            .map(|time| crate::clock::hour(*time))
    }

    fn live(&mut self, line: Line) -> bool {
        let id = line.id.clone();
        let changed = self.merge([line]);
        if changed && self.lines.iter().any(|line| line.id == id) {
            self.times.insert(id, chrono::Utc::now());
        }
        changed
    }

    pub fn mine(&self, line: &Line) -> bool {
        self.mine.contains(&line.id)
    }

    fn merge(&mut self, lines: impl IntoIterator<Item = Line>) -> bool {
        let mut changed = false;
        for line in lines {
            if !line.valid() || self.lines.iter().any(|known| known.id == line.id) {
                continue;
            }
            self.clock = self.clock.max(line.clock);
            self.lines.push(line);
            changed = true;
        }
        self.lines
            .sort_by(|a, b| (a.clock, &a.id).cmp(&(b.clock, &b.id)));
        let extra = self.lines.len().saturating_sub(MESSAGES);
        for old in self.lines.drain(..extra) {
            self.mine.remove(&old.id);
            self.times.remove(&old.id);
        }
        #[cfg(feature = "qa")]
        if changed
            && self.lines.len() == MESSAGES
            && std::env::var_os("SPACELESS_QA_HISTORY").is_some()
        {
            // Report only verified synthetic sequences, never message bodies or participant IDs.
            for end in [101usize, 102] {
                if self
                    .lines
                    .iter()
                    .enumerate()
                    .all(|(index, line)| line.text == (end + 1 - MESSAGES + index).to_string())
                {
                    eprintln!("QA-HISTORY {end}");
                }
            }
        }
        #[cfg(feature = "qa")]
        if std::env::var("SPACELESS_QA_WIRE").as_deref() == Ok("receive") {
            let matched = self
                .lines
                .iter()
                .map(|line| line.text.as_str())
                .eq(["hello", "wire-1", "wire-3", "wire-5"]);
            let invalid = self
                .lines
                .iter()
                .any(|line| matches!(line.id.as_str(), "wire-2" | "wire-4"));
            eprintln!("QA-WIRE merge {} {matched} {invalid}", self.lines.len());
        }
        changed
    }

    pub fn say(&mut self, text: &str, name: &str) -> Option<Say> {
        let text = text.trim();
        if !fits(text, TEXT) {
            return None;
        }
        self.clock = (self.clock + 1).min(CLOCK);
        let line = Line {
            id: format!("{:032x}", rand::random::<u128>()),
            clock: self.clock,
            sent_at: Some(chrono::Utc::now().timestamp()),
            text: text.into(),
            name: cut(name),
        };
        let event = json!({"kind": "chat", "id": line.id, "clock": line.clock, "text": line.text, "sent_at":line.sent_at});
        self.mine.insert(line.id.clone());
        self.live(line);
        Some(Say::Event(event.to_string()))
    }

    pub fn ask(&self) -> Vec<Say> {
        let mut says = vec![Say::Event(json!({"kind": "sync"}).to_string())];
        says.extend(self.share(None));
        says
    }

    fn share(&self, to: Option<String>) -> Vec<Say> {
        if self.lines.is_empty() && self.sheet.empty() {
            return Vec::new();
        }
        let mut whole = json!({"messages": self.lines});
        self.sheet.describe(&mut whole);
        let mut says = vec![Say::Snapshot {
            text: whole.to_string(),
            to: to.clone(),
        }];
        says.extend(self.sheet.send_pictures(to));
        says
    }

    pub fn hear(&mut self, heard: Heard, from: &str, name: &str) -> (bool, Vec<Say>) {
        match heard {
            Heard::Chat(mut line) => {
                line.name = cut(name);
                (self.live(line), Vec::new())
            }
            Heard::Snapshot(lines, news) => {
                self.sheet.hear(*news);
                self.clock = self.clock.max(self.sheet.newest_stroke());
                (self.merge(lines), Vec::new())
            }
            Heard::Stroke(stroke) => {
                self.sheet.draw(stroke);
                self.clock = self.clock.max(self.sheet.newest_stroke());
                (false, Vec::new())
            }
            Heard::Point(pointer) => {
                self.sheet.point(pointer, from, cut(name));
                (false, Vec::new())
            }
            Heard::Board => {
                self.sheet.started(cut(name), true);
                (false, Vec::new())
            }
            Heard::Sync => {
                self.answered.retain(|_, time| time.elapsed() < ANSWER);
                if self.answered.contains_key(from) {
                    return (false, Vec::new());
                }
                let answer = self.share(Some(from.into()));
                if !answer.is_empty() {
                    self.answered.insert(from.into(), Instant::now());
                }
                (false, answer)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(id: &str, clock: u64) -> Line {
        Line {
            id: id.into(),
            clock,
            sent_at: None,
            text: "chào".into(),
            name: "An".into(),
        }
    }

    #[test]
    fn history_does_not_inherit_the_time_we_joined() {
        let mut talk = Talk::default();
        let past = Heard::Snapshot(vec![line("past", 1)], Default::default());
        talk.hear(past, "a", "");
        talk.hear(Heard::Chat(line("now", 2)), "a", "An");
        talk.say("hello", "Bình").unwrap();
        assert!(talk.local_time(&talk.lines()[0]).is_none());
        assert!(talk.local_time(&talk.lines()[1]).is_some());
        assert!(talk.local_time(&talk.lines()[2]).is_some());
        for n in 1..=105 {
            talk.say(&n.to_string(), "Bình").unwrap();
        }
        assert_eq!(talk.times.len(), MESSAGES);
    }

    #[test]
    fn messages_keep_one_order_and_never_repeat() {
        let mut talk = Talk::default();
        talk.merge([line("b", 2), line("c", 1), line("a", 2)]);
        talk.merge([line("a", 2), line("c", 9)]);
        let ids: Vec<_> = talk.lines().iter().map(|line| line.id.as_str()).collect();
        assert_eq!(ids, ["c", "a", "b"]);
        talk.say("sau", "Bình");
        assert_eq!(talk.lines().last().unwrap().clock, 3);
    }

    #[test]
    fn only_the_newest_hundred_messages_stay() {
        let mut talk = Talk::default();
        talk.merge((0..150).map(|n| line(&format!("{n:03}"), n)));
        assert_eq!(talk.lines().len(), 100);
        assert_eq!(talk.lines()[0].clock, 50);
    }

    #[test]
    fn late_joiner_and_sender_keep_only_the_last_hundred() {
        let mut sender = Talk::default();
        for n in 1..=105 {
            sender.say(&n.to_string(), "An").unwrap();
        }
        assert_eq!(sender.mine.len(), MESSAGES);
        let [Say::Snapshot { text, .. }] = &sender.share(None)[..] else {
            panic!()
        };
        let mut reader = Talk::default();
        reader.hear(snapshot(text).unwrap(), "voice-1", "");
        assert_eq!(reader.lines().len(), MESSAGES);
        assert_eq!(reader.lines().first().unwrap().text, "6");
        assert_eq!(reader.lines().last().unwrap().text, "105");
        assert!(reader.mine.is_empty());
    }

    #[test]
    fn the_text_limit_matches_the_old_client() {
        let mut talk = Talk::default();
        assert!(talk.say(&"a".repeat(1000), "An").is_some());
        assert!(talk.say(&"a".repeat(1001), "An").is_none());
        assert!(talk.say(&"😀".repeat(501), "An").is_none());
        assert!(talk.say("  ", "An").is_none());
    }

    #[test]
    fn events_match_the_shared_protocol() {
        let mut talk = Talk::default();
        let Some(Say::Event(sent)) = talk.say("xin chào", "An") else {
            panic!()
        };
        let Some(Heard::Chat(heard)) = event(sent.as_bytes()) else {
            panic!()
        };
        assert_eq!(heard.text, "xin chào");
        assert!(heard.sent_at.is_some());
        assert_eq!(heard.sent_at, talk.lines()[0].sent_at);
        let mut other = Talk::default();
        assert!(other.hear(Heard::Chat(heard), "voice-1", "An").0);
        assert_eq!(other.lines()[0].name, "An");
        let away = event(br#"{"kind":"cursor","seq":1,"point":null}"#);
        assert!(matches!(away, Some(Heard::Point(_))));
        assert!(event(br#"{"kind":"cursor","seq":1,"point":[1,2]}"#).is_none());
        assert!(event(&[b' '; PACKET + 1]).is_none());
    }

    #[test]
    fn newcomers_join_a_board_without_an_invitation() {
        let mut talk = Talk::default();
        assert!(talk.sheet.start("An".into()).is_some());
        let [Say::Snapshot { text, .. }] = &talk.hear(Heard::Sync, "voice-2", "").1[..] else {
            panic!()
        };
        let mut late = Talk::default();
        late.hear(snapshot(text).unwrap(), "voice-1", "");
        assert_eq!(late.sheet.starter.as_deref(), Some("An"));
        assert_eq!(late.sheet.invitation, None);
        assert!(snapshot(&" ".repeat(SNAPSHOT + 1)).is_none());
    }

    #[test]
    fn newcomers_receive_the_history_once() {
        let mut talk = Talk::default();
        assert!(talk.hear(Heard::Sync, "voice-2", "").1.is_empty());
        talk.say("một", "An");
        let [Say::Snapshot { text, to }] = &talk.hear(Heard::Sync, "voice-2", "").1[..] else {
            panic!()
        };
        assert_eq!(to.as_deref(), Some("voice-2"));
        assert!(talk.hear(Heard::Sync, "voice-2", "").1.is_empty());
        let mut late = Talk::default();
        assert!(late.hear(snapshot(text).unwrap(), "voice-1", "").0);
        assert_eq!(late.lines()[0].name, "An");
        assert!(!late.mine(&late.lines()[0]));
        assert_eq!(late.lines()[0].sent_at, talk.lines()[0].sent_at);
        let old =
            snapshot(r#"{"messages":[{"id":"1","clock":2,"text":"hi","name":"An"}]}"#).unwrap();
        let Heard::Snapshot(old, _) = old else {
            panic!()
        };
        assert_eq!(old[0].sent_at, None);
    }
}
