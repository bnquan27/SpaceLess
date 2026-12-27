use chrono::NaiveDate;

use super::Kind;
use crate::{
    clock,
    markup::Rich,
    model::{Person, matches},
    thread::{Attachment, Message},
};

mod controls;
#[cfg(test)]
mod tests;

#[derive(Clone, Copy, PartialEq)]
enum Data {
    Image,
    Video,
    Link,
    File,
}

impl Data {
    fn of(file: &Attachment) -> Self {
        match file.mime_type.split('/').next() {
            Some("image") => Self::Image,
            Some("video") => Self::Video,
            _ => Self::File,
        }
    }
}

#[derive(Clone, Default)]
pub(super) struct Filters {
    sender: Option<Person>,
    mention: Option<Person>,
    has: Vec<Data>,
    day: Option<NaiveDate>,
}

fn mentions(rich: &Rich, username: &str) -> bool {
    if username.is_empty() {
        return false;
    }
    let name_char = |c: char| c.is_alphanumeric() || matches!(c, '_' | '-' | '.');
    rich.text.match_indices('@').any(|(at, _)| {
        if rich.text[..at].ends_with(name_char)
            || rich.links.iter().any(|(range, _)| range.contains(&at))
        {
            return false;
        }
        let token = rich.text[at + 1..]
            .split(|c| !name_char(c))
            .next()
            .unwrap_or_default();
        let token = token.to_lowercase();
        let username = username.to_lowercase();
        token == username || token.trim_end_matches('.') == username
    })
}

impl Filters {
    pub(super) fn active(&self) -> bool {
        self.sender.is_some()
            || self.mention.is_some()
            || !self.has.is_empty()
            || self.day.is_some()
    }

    fn accepts(&self, item: &Message) -> bool {
        self.sender
            .as_ref()
            .is_none_or(|p| p.user_id == item.sender_id)
            && self
                .day
                .is_none_or(|day| clock::day(item.time_created) == day)
    }

    fn content(&self, item: &Message) -> Option<Rich> {
        if !self.accepts(item) {
            return None;
        }
        let rich = Rich::parse(&item.content);
        self.mention
            .as_ref()
            .is_none_or(|p| mentions(&rich, &p.username))
            .then_some(rich)
    }

    fn linked(&self, rich: &Rich) -> bool {
        self.has.contains(&Data::Link) && !rich.links.is_empty()
    }

    pub(super) fn line(&self, item: &Message, query: &str) -> Option<String> {
        let rich = self.content(item)?;
        let mut files = item
            .attachments
            .iter()
            .filter(|file| self.has.is_empty() || self.has.contains(&Data::of(file)));
        if !self.has.is_empty() && !self.linked(&rich) && files.clone().next().is_none() {
            return None;
        }
        if !rich.text.is_empty() && matches(query, &rich.text) {
            return Some(rich.text);
        }
        files
            .find(|file| matches(query, &file.file_name))
            .map(|file| file.file_name.clone())
    }

    pub(super) fn files<'a>(
        &'a self,
        item: &'a Message,
        kind: Kind,
        query: &'a str,
    ) -> impl Iterator<Item = &'a Attachment> {
        let content = (!item.attachments.is_empty())
            .then(|| self.content(item))
            .flatten();
        let all = self.has.is_empty() || content.as_ref().is_some_and(|rich| self.linked(rich));
        item.attachments.iter().filter(move |file| {
            content.is_some()
                && (Data::of(file) == Data::Image) == (kind == Kind::Media)
                && (all || self.has.contains(&Data::of(file)))
                && matches(query, &file.file_name)
        })
    }
}
