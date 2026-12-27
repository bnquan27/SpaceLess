use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Deserializer, Serialize};

use crate::model::{Event, Id};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Quote {
    pub message_id: Id,
    pub sender_name: String,
    #[serde(default, deserialize_with = "or_empty")]
    pub text: String,
    #[serde(default)]
    pub has_attachments: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct Attachment {
    pub attachment_id: Id,
    pub file_name: String,
    pub mime_type: String,
    pub file_size_bytes: u64,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Message {
    pub message_id: Id,
    pub sender_id: Id,
    pub client_id: String,
    pub room_sequence: Id,
    #[serde(default, deserialize_with = "or_empty")]
    pub content: String,
    pub time_created: DateTime<Utc>,
    #[serde(default)]
    pub time_edited: Option<DateTime<Utc>>,
    #[serde(default)]
    pub reply_context: Option<Quote>,
    #[serde(default)]
    pub forward_context: Option<Quote>,
    #[serde(default)]
    pub attachments: Vec<Attachment>,
    #[serde(default, deserialize_with = "or_empty")]
    pub reaction_counts: BTreeMap<String, u32>,
    #[serde(default)]
    pub my_reaction: Option<String>,
}

fn or_empty<'de, D: Deserializer<'de>, T: Default + Deserialize<'de>>(
    input: D,
) -> Result<T, D::Error> {
    Ok(Option::deserialize(input)?.unwrap_or_default())
}

#[derive(Clone, Debug, Deserialize)]
pub struct Reader {
    pub user_id: Id,
    pub last_read_sequence: Id,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Page {
    pub items: Vec<Message>,
    pub last_message_sequence: Id,
    pub has_more: bool,
    #[serde(default)]
    pub has_newer: bool,
    #[serde(default)]
    pub read_state: Vec<Reader>,
    pub revision: Id,
}

#[derive(Debug, Default)]
pub struct Thread {
    pub items: Vec<Message>,
    pub more: bool,
    pub newer: Option<Id>,
    pub last: Id,
    pub reads: HashMap<Id, Id>,
    pub revision: Id,
    starts: HashSet<Id>,
    gone: HashSet<Id>,
    journal: Vec<Event>,
    renewed: HashMap<Id, Id>,
}

fn target(event: &Event) -> Option<Id> {
    serde_json::from_value(event.data["message_id"].clone()).ok()
}

fn put(items: &mut Vec<Message>, message: Message) {
    match items.binary_search_by_key(&message.room_sequence, |item| item.room_sequence) {
        Ok(at) => items[at] = message,
        Err(at) => items.insert(at, message),
    }
}

fn replay(items: &mut Vec<Message>, event: &Event) {
    let Some(id) = target(event) else { return };
    let found = items.iter().position(|item| item.message_id == id);
    match (event.kind.as_str(), found) {
        ("MESSAGE_CREATE", _) => {
            if let Ok(message) = serde_json::from_value(event.data.clone()) {
                put(items, message)
            }
        }
        ("MESSAGE_UPDATE", Some(at)) => {
            if let Ok(message) = serde_json::from_value(event.data.clone()) {
                items[at] = message
            }
        }
        ("MESSAGE_REACTION_UPDATE", Some(at)) if event.data["reaction_counts"].is_object() => {
            let read = |key: &str| event.data[key].clone();
            items[at].reaction_counts =
                serde_json::from_value(read("reaction_counts")).unwrap_or_default();
            items[at].my_reaction = serde_json::from_value(read("my_reaction")).unwrap_or_default();
        }
        ("MESSAGE_DELETE", Some(at)) => {
            items.remove(at);
        }
        _ => {}
    }
}

impl Thread {
    pub fn begin(&mut self) {
        self.journal.clear()
    }

    pub fn apply(&mut self, event: &Event) {
        if event.revision <= self.revision {
            return;
        }
        self.revision = event.revision;
        self.journal.push(event.clone());
        self.observe(event);
        if self.newer.is_none() || event.kind != "MESSAGE_CREATE" {
            replay(&mut self.items, event);
        }
    }

    fn observe(&mut self, event: &Event) {
        let read = |key: &str| serde_json::from_value::<Id>(event.data[key].clone()).ok();
        match event.kind.as_str() {
            "MESSAGE_CREATE" => {
                self.last = self.last.max(read("room_sequence").unwrap_or_default())
            }
            "MESSAGE_DELETE" => self.gone.extend(target(event)),
            "MESSAGE_READ_UPDATE" => {
                if let (Some(user), Some(sequence)) = (read("user_id"), read("last_read_sequence"))
                {
                    self.read(user, sequence)
                }
            }
            _ => {}
        }
    }

    pub fn partial(&self, event: &Event) -> Option<(Id, Id)> {
        let missing = match event.kind.as_str() {
            "MESSAGE_UPDATE" => "time_created",
            "MESSAGE_REACTION_UPDATE" => "reaction_counts",
            _ => return None,
        };
        let item = self.find(target(event)?)?;
        event.data[missing]
            .is_null()
            .then_some((item.message_id, item.room_sequence))
    }

    pub fn renew(&mut self, page: Page) {
        for message in page.items {
            let id = message.message_id;
            let known = self.renewed.get(&id).copied().unwrap_or_default();
            if page.revision >= known
                && let Some(item) = self.items.iter_mut().find(|item| item.message_id == id)
            {
                *item = message;
                self.renewed.insert(id, page.revision);
            }
        }
    }

    pub fn read(&mut self, user: Id, sequence: Id) {
        let entry = self.reads.entry(user).or_default();
        *entry = sequence.max(*entry);
    }

    pub fn confirm(&mut self, message: Message) {
        if !self.gone.contains(&message.message_id) {
            self.last = self.last.max(message.room_sequence);
            if self.newer.is_none() {
                put(&mut self.items, message);
            }
        }
    }

    pub fn remove(&mut self, id: Id) {
        self.gone.insert(id);
        self.items.retain(|item| item.message_id != id);
    }

    pub fn refresh(&mut self, pages: Vec<Page>) {
        let Some((newest, oldest)) = pages.first().zip(pages.last()) else {
            return;
        };
        let base = newest.revision;
        let through = newest.last_message_sequence;
        self.more = oldest.has_more;
        self.newer = newest
            .has_newer
            .then(|| newest.items.iter().map(|item| item.room_sequence).max())
            .flatten();
        self.last = self.last.max(through);
        for reader in &newest.read_state {
            let entry = self.reads.entry(reader.user_id).or_default();
            *entry = reader.last_read_sequence.max(*entry);
        }
        let known = std::mem::take(&mut self.items);
        for message in pages.into_iter().flat_map(|page| page.items) {
            put(&mut self.items, message)
        }
        for message in known {
            let renewed = self.renewed.get(&message.message_id);
            let renewed = renewed.is_some_and(|revision| *revision > base);
            if self.newer.is_none_or(|end| message.room_sequence <= end)
                && (message.room_sequence > through || renewed)
            {
                put(&mut self.items, message)
            }
        }
        for event in &self.journal {
            if event.revision > base && (self.newer.is_none() || event.kind != "MESSAGE_CREATE") {
                replay(&mut self.items, event)
            }
        }
        self.items
            .retain(|item| !self.gone.contains(&item.message_id));
        self.revision = self.revision.max(base);
    }

    pub fn older(&mut self, page: Page) {
        self.more = page.has_more;
        self.starts
            .extend(self.items.first().map(|item| item.message_id));
        self.merge(page);
    }

    pub fn append_newer(&mut self, page: Page) {
        self.last = self.last.max(page.last_message_sequence);
        self.newer = if page.has_more {
            page.items.iter().map(|item| item.room_sequence).max()
        } else {
            (self.last > page.last_message_sequence).then_some(page.last_message_sequence)
        };
        self.merge(page);
    }

    fn merge(&mut self, page: Page) {
        let mut items = Vec::new();
        for message in page.items {
            put(&mut items, message)
        }
        for event in &self.journal {
            if event.revision > page.revision && event.kind != "MESSAGE_CREATE" {
                replay(&mut items, event)
            }
        }
        for message in items {
            if !self.gone.contains(&message.message_id) {
                put(&mut self.items, message)
            }
        }
    }

    pub fn trim(&mut self, keep: usize) {
        let extra = self.items.len().saturating_sub(keep);
        if extra > 0 {
            self.items.drain(..extra);
            self.more = true;
        }
    }

    pub fn find(&self, id: Id) -> Option<&Message> {
        self.items.iter().find(|item| item.message_id == id)
    }

    pub fn leads(&self, at: usize) -> bool {
        let item = &self.items[at];
        at == 0
            || self.starts.contains(&item.message_id)
            || !same_run(
                (
                    self.items[at - 1].sender_id,
                    self.items[at - 1].time_created,
                ),
                (item.sender_id, item.time_created),
            )
    }
}

pub fn same_run(before: (Id, DateTime<Utc>), after: (Id, DateTime<Utc>)) -> bool {
    let minute = |time: DateTime<Utc>| time.timestamp().div_euclid(60);
    before.0 == after.0 && minute(before.1) == minute(after.1)
}

pub fn day_name(date: chrono::NaiveDate, today: chrono::NaiveDate) -> String {
    match (today - date).num_days() {
        0 => "Hôm nay".into(),
        1 => "Hôm qua".into(),
        _ => crate::clock::date(date),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn message(sequence: u64, text: &str) -> Value {
        json!({
            "message_id": (100 + sequence).to_string(), "room_id": "1", "sender_id": "7",
            "client_id": format!("c{sequence}"), "room_sequence": sequence.to_string(),
            "content": text, "time_created": "2026-12-12T01:00:00Z", "time_edited": null,
            "reply_context": null, "forward_context": null, "attachments": [],
            "reaction_counts": {}, "my_reaction": null,
        })
    }

    fn page(range: std::ops::RangeInclusive<u64>, last: u64, revision: u64) -> Page {
        let items: Vec<_> = range.clone().rev().map(|s| message(s, "cũ")).collect();
        serde_json::from_value(json!({
            "items": items, "last_message_sequence": last.to_string(),
            "has_more": *range.start() > 1, "revision": revision.to_string(),
            "read_state": [{"user_id": "7", "last_read_sequence": "1"}],
        }))
        .unwrap()
    }

    fn event(kind: &str, revision: u64, data: Value) -> Event {
        serde_json::from_value(json!({
            "type": kind, "stream": "room:1", "revision": revision.to_string(), "data": data,
        }))
        .unwrap()
    }

    fn sequences(thread: &Thread) -> Vec<u64> {
        thread
            .items
            .iter()
            .map(|item| item.room_sequence.0)
            .collect()
    }

    #[test]
    fn a_new_minute_or_author_starts_a_new_header() {
        let at = |time: &str| time.parse::<DateTime<Utc>>().unwrap();
        let (early, late) = (at("2026-12-12T01:00:05Z"), at("2026-12-12T01:00:59Z"));
        assert!(same_run((Id(7), early), (Id(7), late)));
        assert!(!same_run(
            (Id(7), late),
            (Id(7), at("2026-12-12T01:01:00Z"))
        ));
        assert!(!same_run((Id(7), early), (Id(8), late)));
    }

    #[test]
    fn a_window_in_a_large_room_stays_contiguous_until_it_reaches_the_tail() {
        let mut thread = Thread::default();
        thread.refresh(vec![page(9951..=10000, 10000, 10)]);
        let mut window = page(4950..=5049, 10000, 10);
        window.has_newer = true;
        thread.refresh(vec![window]);
        assert_eq!(thread.items.len(), 100);
        assert_eq!(thread.newer, Some(Id(5049)));
        thread.apply(&event("MESSAGE_CREATE", 11, message(10001, "mới")));
        assert_eq!(thread.last, Id(10001));
        assert!(thread.find(Id(10101)).is_none());
        thread.older(page(4900..=4949, 10001, 11));
        thread.append_newer(page(5050..=5099, 10001, 11));
        assert_eq!(sequences(&thread), (4900..=5099).collect::<Vec<_>>());
        assert_eq!(thread.newer, Some(Id(5099)));
        let mut tail = page(9952..=10000, 10000, 11);
        tail.has_more = false;
        let mut window = page(9852..=9951, 10000, 11);
        window.has_newer = true;
        thread.refresh(vec![window]);
        thread.append_newer(tail);
        assert_eq!(thread.newer, Some(Id(10000)));
        let mut latest = page(10001..=10001, 10001, 11);
        latest.has_more = false;
        thread.append_newer(latest);
        assert_eq!(thread.newer, None);
        assert!(thread.find(Id(10101)).is_some());
    }

    #[test]
    fn changes_during_a_request_win_over_its_older_page() {
        let mut thread = Thread::default();
        thread.begin();
        thread.refresh(vec![page(4..=6, 6, 10)]);
        assert_eq!(sequences(&thread), [4, 5, 6]);
        thread.begin();
        thread.apply(&event("MESSAGE_UPDATE", 11, message(2, "mới")));
        thread.apply(&event("MESSAGE_DELETE", 12, json!({"message_id": "103"})));
        thread.apply(&event("MESSAGE_CREATE", 13, message(7, "mới")));
        thread.older(page(1..=3, 6, 10));
        assert_eq!(sequences(&thread), [1, 2, 4, 5, 6, 7]);
        assert_eq!(thread.items[1].content, "mới");
        assert!(!thread.more);
        assert!(thread.leads(2));
        assert!(!thread.leads(3));
    }

    #[test]
    fn catching_up_drops_deleted_messages_and_keeps_later_ones() {
        let mut thread = Thread::default();
        thread.refresh(vec![page(1..=5, 5, 10)]);
        thread.confirm(serde_json::from_value(message(9, "vừa gửi")).unwrap());
        let mut newest = page(5..=8, 8, 20);
        newest.items.retain(|item| item.room_sequence != Id(6));
        thread.begin();
        thread.refresh(vec![newest, page(2..=4, 8, 20)]);
        assert_eq!(sequences(&thread), [2, 3, 4, 5, 7, 8, 9]);
        assert_eq!(thread.last, Id(9));
        assert!(thread.more);
    }

    #[test]
    fn a_repeated_or_late_answer_never_restores_a_message() {
        let mut thread = Thread::default();
        thread.refresh(vec![page(1..=2, 2, 5)]);
        let created = event("MESSAGE_CREATE", 6, message(3, "chào"));
        thread.apply(&created);
        thread.apply(&created);
        thread.confirm(serde_json::from_value(message(3, "chào")).unwrap());
        assert_eq!(sequences(&thread), [1, 2, 3]);
        thread.apply(&event("MESSAGE_DELETE", 7, json!({"message_id": "103"})));
        thread.confirm(serde_json::from_value(message(3, "chào")).unwrap());
        assert_eq!(sequences(&thread), [1, 2]);
    }

    #[test]
    fn read_marks_never_move_back() {
        let mut thread = Thread::default();
        for sequence in ["4", "9", "6"] {
            let revision = thread.revision.0 + 1;
            let data = json!({"user_id": "7", "last_read_sequence": sequence});
            thread.apply(&event("MESSAGE_READ_UPDATE", revision, data));
        }
        assert_eq!(thread.reads[&Id(7)], Id(9));
    }

    #[test]
    fn a_change_without_details_is_filled_by_a_later_read() {
        let mut thread = Thread::default();
        thread.refresh(vec![page(1..=2, 2, 5)]);
        let known = json!({"message_id": "102", "room_sequence": "2"});
        let update = event("MESSAGE_UPDATE", 6, known.clone());
        let reaction = event("MESSAGE_REACTION_UPDATE", 7, known);
        thread.apply(&update);
        thread.apply(&reaction);
        assert_eq!(thread.partial(&update), Some((Id(102), Id(2))));
        assert_eq!(thread.partial(&reaction), Some((Id(102), Id(2))));
        assert_eq!(thread.items[1].content, "cũ");
        let read = |text: &str, revision: u64| Page {
            items: vec![serde_json::from_value(message(2, text)).unwrap()],
            ..page(2..=2, 2, revision)
        };
        thread.renew(read("mới", 7));
        thread.renew(read("cũ hơn", 6));
        assert_eq!(thread.items[1].content, "mới");
        thread.refresh(vec![page(1..=2, 2, 6)]);
        assert_eq!(thread.items[1].content, "mới");
        thread.refresh(vec![page(1..=2, 2, 8)]);
        assert_eq!(thread.items[1].content, "cũ");
    }

    #[test]
    fn reactions_replace_only_the_matching_message() {
        let mut thread = Thread::default();
        thread.refresh(vec![page(1..=2, 2, 5)]);
        let data = json!({"message_id": "102", "reaction_counts": {"👍": 2}, "my_reaction": "👍"});
        thread.apply(&event("MESSAGE_REACTION_UPDATE", 6, data));
        assert!(thread.items[0].reaction_counts.is_empty());
        assert_eq!(thread.items[1].reaction_counts["👍"], 2);
        assert_eq!(thread.items[1].my_reaction.as_deref(), Some("👍"));
        assert_eq!(thread.items[1].content, "cũ");
    }
}
