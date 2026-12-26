use std::{
    collections::HashMap,
    hash::{DefaultHasher, Hash, Hasher},
    rc::Rc,
};

use chrono::NaiveDate;

use super::{Chat, link};
use crate::{
    clock,
    markup::Rich,
    model::{Id, RoomKind},
    thread::same_run,
};

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Key {
    Sent(Id),
    Own(String),
}

#[derive(Clone, Copy)]
pub enum Source {
    Sent(usize),
    Waiting(usize),
}

#[derive(Clone)]
pub struct Row {
    pub key: Key,
    pub source: Source,
    pub leads: bool,
    pub day: Option<NaiveDate>,
    pub fresh: bool,
    pub status: Option<&'static str>,
    pub stamp: u64,
    pub content: Rc<Content>,
}

pub struct Content {
    source: String,
    pub rich: Rich,
}

impl Content {
    fn parse<'a>(cache: &mut HashMap<&'a str, Rc<Self>>, source: &'a str) -> Rc<Self> {
        Rc::clone(cache.entry(source).or_insert_with(|| {
            Rc::new(Self {
                source: source.to_owned(),
                rich: Rich::parse(source),
            })
        }))
    }

    pub fn is_empty(&self) -> bool {
        self.source.is_empty()
    }
}

fn stamp(value: impl Hash) -> u64 {
    let mut hash = DefaultHasher::new();
    value.hash(&mut hash);
    hash.finish()
}

fn changed<T: PartialEq>(old: &[T], new: &[T]) -> (usize, usize) {
    let head = old.iter().zip(new).take_while(|(a, b)| a == b).count();
    let tail = old[head..]
        .iter()
        .rev()
        .zip(new[head..].iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    (head, tail)
}

impl Chat {
    pub fn arrange(&mut self) {
        self.pending_movies
            .retain(|(key, _), _| self.waiting.iter().any(|item| item.client == *key));
        let rows = self.plan();
        let keys = |rows: &[Row]| rows.iter().map(|row| row.key.clone()).collect::<Vec<_>>();
        let (head, tail) = changed(&keys(&self.rows), &keys(&rows));
        let (old, new) = (self.rows.len() - tail, rows.len() - tail);
        if old > head || new > head {
            self.list.splice(head..old, new - head);
        }
        let before = |at: usize| match at {
            at if at < head => Some(&self.rows[at]),
            at if at >= new => Some(&self.rows[at - new + old]),
            _ => None,
        };
        let mut changed_rows = head < old || head < new;
        for (at, row) in rows.iter().enumerate() {
            if before(at).is_some_and(|before| before.stamp != row.stamp) {
                changed_rows = true;
                self.list.remeasure_items(at..at + 1)
            }
        }
        if let Some(search) = &mut self.search
            && changed_rows
        {
            search.refresh(&self.thread.items);
        }
        self.rows = rows;
    }

    fn plan(&self) -> Vec<Row> {
        let me = self.me();
        let items = &self.thread.items;
        let direct = self.info().is_some_and(|room| room.kind == RoomKind::Dm);
        let last_own = match self.waiting.is_empty() {
            true => items.iter().rposition(|item| item.sender_id == me),
            false => None,
        };
        let mut parsed: HashMap<_, _> = self
            .rows
            .iter()
            .map(|row| (row.content.source.as_str(), Rc::clone(&row.content)))
            .collect();
        let sent = items.iter().enumerate().map(|(at, item)| {
            let date = clock::day(item.time_created);
            let before = at.checked_sub(1).map(|at| &items[at]);
            let known = before.is_some() || !self.thread.more;
            let fresh = known
                && self.mark.is_some_and(|mark| {
                    item.room_sequence > mark
                        && before.is_none_or(|before| before.room_sequence <= mark)
                });
            let day = match before {
                Some(before) => clock::day(before.time_created) != date,
                None => !self.thread.more,
            }
            .then_some(date);
            let leads = fresh || day.is_some() || self.thread.leads(at);
            let seen = direct
                && self
                    .thread
                    .reads
                    .iter()
                    .any(|(user, sequence)| *user != me && *sequence >= item.room_sequence);
            let status =
                (last_own == Some(at)).then_some(if seen { "Đã xem" } else { "Đã gửi" });
            let files = item.attachments.iter();
            let pictures = files
                .filter(|file| {
                    matches!(
                        self.pictures.get(&file.attachment_id),
                        Some(crate::workspace::Picture::Ready(Some(_)))
                    )
                })
                .count();
            let content = Content::parse(&mut parsed, &item.content);
            let preview = content
                .rich
                .links
                .first()
                .and_then(|(_, url)| self.previews.get(url.as_str()))
                .map(|preview| preview.as_ref().map(link::Preview::shape));
            Row {
                key: match item.sender_id == me {
                    true => Key::Own(item.client_id.clone()),
                    false => Key::Sent(item.message_id),
                },
                source: Source::Sent(at),
                leads,
                day,
                fresh,
                status,
                stamp: stamp((
                    (&item.content, item.time_edited, &item.reaction_counts),
                    (leads, day, fresh, status, preview, pictures),
                )),
                content,
            }
        });
        let mut rows = Vec::with_capacity(items.len() + self.waiting.len());
        rows.extend(sent);
        let mut before = items.last().map(|item| (item.sender_id, item.time_created));
        let waiting = self.waiting.iter().enumerate().map(|(at, item)| {
            let next = (me, item.time);
            let date = clock::day(item.time);
            let date = before
                .is_none_or(|before| clock::day(before.1) != date)
                .then_some(date);
            let leads = !before.is_some_and(|before| same_run(before, next));
            before = Some(next);
            Row {
                key: Key::Own(item.client.clone()),
                source: Source::Waiting(at),
                leads,
                day: date,
                fresh: false,
                status: None,
                stamp: stamp((leads, date, &item.state)),
                content: Content::parse(&mut parsed, &item.content),
            }
        });
        rows.extend(waiting);
        rows
    }
}

#[test]
fn markup_is_reused_until_the_source_changes() {
    let before = "[liên kết](https://example.com/old)";
    let after = "[liên kết](https://example.com/new)";
    let mut cache = HashMap::new();
    let original = Content::parse(&mut cache, before);
    let mut replanned = HashMap::from([(original.source.as_str(), Rc::clone(&original))]);
    assert!(Rc::ptr_eq(
        &original,
        &Content::parse(&mut replanned, before)
    ));

    let edited = Content::parse(&mut replanned, after);
    assert_eq!(original.rich.text, edited.rich.text);
    assert_eq!(edited.rich.links[0].1.path(), "/new");
}

#[test]
fn only_the_changed_rows_are_replaced() {
    assert_eq!(changed(&[1, 2, 3], &[1, 2, 3, 4]), (3, 0));
    assert_eq!(changed(&[3, 4], &[1, 2, 3, 4]), (0, 2));
    assert_eq!(changed(&[1, 2, 3], &[1, 3]), (1, 1));
    assert_eq!(changed(&[1, 1], &[1, 1, 1]), (2, 0));
    assert_eq!(changed::<u8>(&[], &[]), (0, 0));
}
