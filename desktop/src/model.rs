use std::collections::{BTreeSet, HashMap, HashSet};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Deserializer, Serialize, Serializer, de::Error};
use serde_json::Value;

use crate::saved::Saved;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Id(pub u64);

impl std::fmt::Display for Id {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        self.0.fmt(f)
    }
}

impl<'de> Deserialize<'de> for Id {
    fn deserialize<D: Deserializer<'de>>(input: D) -> Result<Self, D::Error> {
        let text = String::deserialize(input)?;
        text.parse().map(Self).map_err(D::Error::custom)
    }
}

impl Serialize for Id {
    fn serialize<S: Serializer>(&self, output: S) -> Result<S::Ok, S::Error> {
        output.collect_str(self)
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct Person {
    pub user_id: Id,
    pub username: String,
    pub full_name: String,
    pub avatar_url: Option<String>,
    #[serde(skip)]
    pub original: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Deserialize, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Role {
    Creator,
    Moderator,
    Member,
}

impl Role {
    pub fn label(self) -> &'static str {
        match self {
            Self::Creator => "Chủ kênh",
            Self::Moderator => "Điều hành viên",
            Self::Member => "Thành viên",
        }
    }

    pub fn manages(self) -> bool {
        self != Self::Member
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct Member {
    #[serde(flatten)]
    pub person: Person,
    pub role: Role,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum JoinMode {
    PublicLink,
    Private,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Channel {
    pub channel_id: Id,
    pub channel_name: String,
    pub description: Option<String>,
    pub role: Role,
    pub join_mode: JoinMode,
    pub invite_code: Option<String>,
    pub icon_url: Option<String>,
    pub members: Vec<Member>,
}

impl Channel {
    pub fn can_invite(&self) -> bool {
        self.role.manages() || self.join_mode == JoinMode::PublicLink
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct Category {
    pub category_id: Id,
    pub channel_id: Id,
    pub category_name: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RoomKind {
    Text,
    Voice,
    Dm,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Preview {
    pub message_id: Id,
    pub sender_id: Id,
    pub time_created: DateTime<Utc>,
    #[serde(deserialize_with = "preview_content")]
    pub content: String,
    #[serde(default)]
    pub is_forwarded: bool,
    #[serde(default)]
    pub has_attachments: bool,
}

fn preview_content<'de, D: Deserializer<'de>>(input: D) -> Result<String, D::Error> {
    Ok(Option::<String>::deserialize(input)?.unwrap_or_default())
}

#[test]
fn direct_message_without_text_still_loads() {
    let mut preview = serde_json::json!({"message_id":"1","room_sequence":"2","sender_id":"3","time_created":"2026-12-14T00:00:00Z","content":null,"has_attachments":true});
    let message: Preview = serde_json::from_value(preview.clone()).unwrap();
    assert!(message.content.is_empty() && message.has_attachments);
    preview["content"] = serde_json::json!("hello");
    assert_eq!(
        serde_json::from_value::<Preview>(preview.clone())
            .unwrap()
            .content,
        "hello"
    );
    preview["content"] = serde_json::json!(42);
    assert!(serde_json::from_value::<Preview>(preview).is_err());
}

#[derive(Clone, Debug, Deserialize)]
pub struct Room {
    pub room_id: Id,
    pub channel_id: Option<Id>,
    pub category_id: Option<Id>,
    pub room_name: String,
    #[serde(rename = "type")]
    pub kind: RoomKind,
    pub is_private: bool,
    pub is_read_only: bool,
    pub member_ids: Option<Vec<Id>>,
    pub last_message_sequence: Id,
    pub last_read_sequence: Id,
    pub unread_count: u32,
    #[serde(default)]
    pub last_message: Option<Preview>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct FriendRequest {
    pub request_id: Id,
    pub requester_id: Id,
    pub user: Person,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Invitation {
    pub invitation_id: Id,
    pub channel_id: Id,
    pub channel_name: String,
    pub inviter_id: Id,
    pub invitee_id: Id,
}

#[derive(Clone, Debug, Deserialize)]
pub struct VoiceState {
    pub room_id: Id,
    pub user_id: Id,
    pub voice_session_id: Id,
    pub state: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
pub struct Presence {
    pub online: bool,
    pub version: Id,
}

#[derive(Clone, Debug, Deserialize)]
pub struct DirectCall {
    pub id: Id,
    pub room: Id,
    pub caller: Id,
    pub video: bool,
    pub accepted: bool,
    pub outcome: Option<String>,
    pub started: DateTime<Utc>,
    pub seconds: u64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Snapshot {
    pub profile: Person,
    pub channels: Vec<Channel>,
    pub categories: Vec<Category>,
    pub rooms: Vec<Room>,
    pub dms: Vec<Room>,
    pub friends: Vec<Person>,
    #[serde(rename = "friend_presence", default)]
    pub presence: HashMap<Id, Presence>,
    pub friend_requests: Vec<FriendRequest>,
    pub blocks: Vec<Id>,
    pub invitations: Vec<Invitation>,
    pub voice_states: Vec<VoiceState>,
    #[serde(default)]
    pub dm_calls: Vec<DirectCall>,
    revisions: HashMap<String, Id>,
    #[serde(skip)]
    strangers: Vec<Person>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Event {
    #[serde(rename = "type")]
    pub kind: String,
    pub stream: String,
    pub revision: Id,
    #[serde(default)]
    pub data: Value,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Applied {
    Stale,
    Gap,
    Fresh { reload: bool },
}

impl Person {
    pub fn stranger(user_id: Id) -> Self {
        Self {
            user_id,
            username: String::new(),
            full_name: format!("Thành viên {user_id}"),
            avatar_url: None,
            original: None,
        }
    }
}

impl Snapshot {
    pub fn channel(&self, id: Id) -> Option<&Channel> {
        self.channels
            .iter()
            .find(|channel| channel.channel_id == id)
    }

    pub fn room(&self, id: Id) -> Option<&Room> {
        self.rooms
            .iter()
            .chain(&self.dms)
            .find(|room| room.room_id == id)
    }

    fn peer(&self, room: &Room) -> Option<Id> {
        let mut members = room.member_ids.iter().flatten().copied();
        members.find(|id| room.kind == RoomKind::Dm && *id != self.profile.user_id)
    }

    pub fn dm_peer(&self, room: &Room) -> Option<&Person> {
        self.person(self.peer(room)?)
    }

    pub fn dm_with(&self, person: Id) -> Option<&Room> {
        self.dms.iter().find(|room| self.peer(room) == Some(person))
    }

    pub fn askers(&self) -> impl Iterator<Item = &FriendRequest> {
        let me = self.profile.user_id;
        let requests = self.friend_requests.iter();
        requests.filter(move |request| request.requester_id != me)
    }

    pub fn name_people(&mut self, saved: &mut Saved) -> bool {
        self.strangers.clear();
        let mut met = false;
        let peers = self.dms.iter().filter_map(|r| self.peer(r));
        let peers: BTreeSet<_> = peers.chain(self.blocks.iter().copied()).collect();
        for id in peers {
            match self.person(id) {
                Some(person) => {
                    let real = person.original.as_ref().unwrap_or(&person.full_name);
                    let names = (person.username.clone(), real.clone());
                    met |= saved.peers.insert(id, names.clone()) != Some(names)
                }
                None => self.strangers.push(match saved.peers.get(&id) {
                    Some((username, full_name)) => Person {
                        username: username.clone(),
                        full_name: full_name.clone(),
                        ..Person::stranger(id)
                    },
                    None => Person::stranger(id),
                }),
            }
        }
        let me = self.profile.user_id;
        let members = self.channels.iter_mut().flat_map(|c| &mut c.members);
        for person in members
            .map(|member| &mut member.person)
            .chain(&mut self.friends)
            .chain(self.friend_requests.iter_mut().map(|r| &mut r.user))
            .chain(&mut self.strangers)
            .filter(|person| person.user_id != me)
        {
            if let Some(original) = person.original.take() {
                person.full_name = original
            }
            if let Some(name) = saved.nicknames.get(&person.user_id) {
                person.original = Some(std::mem::replace(&mut person.full_name, name.clone()))
            }
        }
        met
    }

    pub fn person(&self, id: Id) -> Option<&Person> {
        std::iter::once(&self.profile)
            .chain(&self.friends)
            .chain(self.friend_requests.iter().map(|request| &request.user))
            .chain(&self.strangers)
            .chain(
                self.channels
                    .iter()
                    .flat_map(|channel| channel.members.iter().map(|member| &member.person)),
            )
            .find(|person| person.user_id == id)
    }

    pub fn online(&self, id: Id) -> Option<bool> {
        if id == self.profile.user_id {
            return Some(true);
        }
        self.presence.get(&id).map(|presence| presence.online)
    }

    pub fn see(&mut self, id: Id, next: Presence) -> bool {
        match self.presence.get_mut(&id) {
            Some(current) if next.version > current.version => {
                *current = next;
                true
            }
            _ => false,
        }
    }

    pub fn revision(&self, room: Id) -> Id {
        let stream = format!("room:{room}");
        self.revisions.get(&stream).copied().unwrap_or_default()
    }

    pub fn apply(&mut self, event: &Event) -> Applied {
        let current = self.revisions.get(&event.stream).map_or(0, |id| id.0);
        if event.revision.0 <= current {
            return Applied::Stale;
        }
        if event.revision.0 != current + 1 {
            return Applied::Gap;
        }
        self.revisions.insert(event.stream.clone(), event.revision);
        self.update_room(event);
        let light = event.kind != "MESSAGE_DELETE"
            && (event.kind.starts_with("MESSAGE_")
                || matches!(
                    event.kind.as_str(),
                    "READ_STATE_UPDATE" | "NOTIFICATIONS_CHANGED"
                ));
        Applied::Fresh { reload: !light }
    }

    fn update_room(&mut self, event: &Event) {
        let id = |key: &str| serde_json::from_value::<Id>(event.data[key].clone()).ok();
        let me = self.profile.user_id;
        let Some(room) = id("room_id").and_then(|target| {
            self.rooms
                .iter_mut()
                .chain(&mut self.dms)
                .find(|room| room.room_id == target)
        }) else {
            return;
        };
        let preview = || {
            let mut preview = serde_json::from_value::<Preview>(event.data.clone()).ok()?;
            preview.has_attachments = event.data["attachments"]
                .as_array()
                .is_some_and(|files| !files.is_empty());
            preview.is_forwarded = event.data["forward_context"].is_object();
            Some(preview)
        };
        match event.kind.as_str() {
            "MESSAGE_CREATE" => {
                let Some(sequence) = id("room_sequence") else {
                    return;
                };
                room.last_message_sequence = sequence;
                if id("sender_id") != Some(me) {
                    room.unread_count = (room.unread_count + 1).min(100);
                }
                if room.kind == RoomKind::Dm {
                    room.last_message = preview();
                }
            }
            "MESSAGE_UPDATE" => {
                if let Some(last) = &mut room.last_message
                    && id("message_id") == Some(last.message_id)
                    && let Some(next) = preview()
                {
                    *last = next;
                }
            }
            "MESSAGE_READ_UPDATE" if id("user_id") == Some(me) => {
                if let Some(read) = id("last_read_sequence") {
                    room.last_read_sequence = read;
                    if read >= room.last_message_sequence {
                        room.unread_count = 0;
                    }
                }
            }
            _ => {}
        }
    }
}

pub fn initials(name: &str) -> String {
    let mut words = name
        .split_whitespace()
        .filter_map(|word| word.chars().next());
    let first = words.next();
    first
        .into_iter()
        .chain(words.last())
        .flat_map(char::to_uppercase)
        .collect()
}

pub fn duplicate_codes(channels: &[Channel]) -> HashMap<Id, String> {
    fn tail(id: &str, length: usize) -> &str {
        &id[id.len().saturating_sub(length)..]
    }
    let mut groups: HashMap<String, Vec<(Id, String)>> = HashMap::new();
    for channel in channels {
        let id = channel.channel_id;
        groups
            .entry(channel.channel_name.trim().to_lowercase())
            .or_default()
            .push((id, id.to_string()));
    }
    let mut codes = HashMap::new();
    for ids in groups.into_values().filter(|ids| ids.len() > 1) {
        let distinct = |length: &usize| {
            let tails: HashSet<_> = ids.iter().map(|(_, id)| tail(id, *length)).collect();
            tails.len() == ids.len()
        };
        let length = (6..).find(distinct).unwrap();
        codes.extend(
            ids.iter()
                .map(|(id, text)| (*id, format!("#{}", tail(text, length)))),
        );
    }
    codes
}

pub fn plain(text: &str) -> String {
    const GROUPS: [(&str, char); 7] = [
        ("àáảãạăằắẳẵặâầấẩẫậ", 'a'),
        ("èéẻẽẹêềếểễệ", 'e'),
        ("ìíỉĩị", 'i'),
        ("òóỏõọôồốổỗộơờớởỡợ", 'o'),
        ("ùúủũụưừứửữự", 'u'),
        ("ỳýỷỹỵ", 'y'),
        ("đ", 'd'),
    ];
    text.to_lowercase()
        .chars()
        .filter(|c| !('\u{300}'..='\u{36f}').contains(c))
        .map(|c| {
            GROUPS
                .iter()
                .find(|(group, _)| group.contains(c))
                .map_or(c, |(_, base)| *base)
        })
        .collect()
}

pub fn spans(query: &str, text: &str) -> Vec<std::ops::Range<usize>> {
    let letters: Vec<_> = text
        .char_indices()
        .flat_map(|(at, c)| {
            plain(&c.to_string())
                .chars()
                .map(move |p| (p, at, at + c.len_utf8()))
                .collect::<Vec<_>>()
        })
        .collect();
    let mut found: Vec<std::ops::Range<usize>> = Vec::new();
    for term in plain(query).split_whitespace() {
        let term: Vec<char> = term.chars().collect();
        for window in letters.windows(term.len()) {
            if window
                .iter()
                .map(|letter| letter.0)
                .eq(term.iter().copied())
            {
                found.push(window[0].1..window[term.len() - 1].2)
            }
        }
    }
    found.sort_by_key(|range| range.start);
    let mut merged: Vec<std::ops::Range<usize>> = Vec::new();
    for range in found {
        match merged.last_mut() {
            Some(last) if range.start <= last.end => last.end = last.end.max(range.end),
            _ => merged.push(range),
        }
    }
    merged
}

pub fn matches(query: &str, text: &str) -> bool {
    let text = plain(text);
    plain(query)
        .split_whitespace()
        .all(|term| text.contains(term))
}

#[cfg(test)]
mod tests;
