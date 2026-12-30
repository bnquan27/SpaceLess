use super::{HashSet, Id, RoomKind, Snapshot};
use crate::model::{Person, Role};
use std::sync::{Arc, Weak};

pub(super) struct Trial {
    pub words: Vec<String>,
    snapshot: Weak<Snapshot>,
    user: Id,
    channel: Option<Id>,
    role: Option<Role>,
    rooms: Vec<(Id, bool, bool)>,
    members: Vec<Id>,
}

impl Trial {
    #[cfg(feature = "qa")]
    pub fn start(data: &Arc<Snapshot>, channel: Option<Id>) -> Option<Self> {
        let account = match std::env::var("MOCHI_VOCABULARY_USER_ID") {
            Ok(account) => account,
            Err(std::env::VarError::NotPresent)
                if std::env::var("MOCHI_QA_CONTEXT").as_deref() == Ok("1") =>
            {
                data.profile.user_id.to_string()
            }
            _ => return None,
        };
        let trial = Self::select(data, channel, &account)?;
        eprintln!("Mochi QA vocabulary count: {}", trial.words.len());
        eprintln!(
            "Mochi QA vocabulary scope: {}",
            if channel.is_some() {
                "channel"
            } else {
                "global"
            }
        );
        Some(trial)
    }

    fn select(data: &Arc<Snapshot>, channel: Option<Id>, account: &str) -> Option<Self> {
        let user = data.profile.user_id;
        if user.to_string() != account {
            return None;
        }
        let visible =
            |person: &Person| person.user_id != user && !data.blocks.contains(&person.user_id);
        let mut global = Vec::new();
        for friend in &data.friends {
            if visible(friend) {
                add_names(&mut global, friend, 0);
            }
        }
        global.extend(
            data.channels
                .iter()
                .map(|group| (1, group.channel_name.as_str())),
        );
        global.extend([(2, "GitHub"), (2, "LiveKit")]);
        let mut local = Vec::new();
        let mut rooms = Vec::new();
        let mut members = Vec::new();
        let mut role = None;
        if let Some(id) = channel {
            let group = data.channel(id)?;
            role = Some(group.role);
            local.push((0, group.channel_name.as_str()));
            for room in &data.rooms {
                if room.channel_id == channel && room.kind != RoomKind::Dm {
                    rooms.push((room.room_id, room.is_private, room.is_read_only));
                    local.push((1, room.room_name.as_str()));
                }
            }
            for member in &group.members {
                if visible(&member.person) {
                    members.push(member.person.user_id);
                    add_names(&mut local, &member.person, 2);
                }
            }
        }
        rooms.sort_unstable();
        members.sort_unstable();
        Some(Self {
            words: merge(vocabulary(global), vocabulary(local)),
            snapshot: Arc::downgrade(data),
            user,
            channel,
            role,
            rooms,
            members,
        })
    }

    pub fn current(&mut self, data: Option<&Arc<Snapshot>>, channel: Option<Id>) -> bool {
        let Some(data) = data else { return false };
        if self.channel.is_some() && channel != self.channel {
            return false;
        }
        if self.snapshot.as_ptr() == Arc::as_ptr(data) {
            return true;
        }
        let Some(next) = Self::select(data, self.channel, &self.user.to_string()) else {
            return false;
        };
        self.snapshot = next.snapshot;
        self.role == next.role
            && self.rooms == next.rooms
            && self.members == next.members
            && self.words.iter().all(|word| next.words.contains(word))
    }
}

fn add_names<'a>(names: &mut Vec<(u8, &'a str)>, person: &'a Person, priority: u8) {
    names.push((priority, &person.full_name));
    if let Some(original) = &person.original {
        names.push((priority, original));
    }
}

const LIMIT: usize = 32;

fn merge(global: Vec<String>, local: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut global = global.into_iter();
    let mut local = local.into_iter();
    (0..LIMIT)
        .flat_map(|_| [local.next(), global.next()])
        .flatten()
        .filter(|word| seen.insert(word.to_lowercase()))
        .take(LIMIT)
        .collect()
}

fn vocabulary(candidates: Vec<(u8, &str)>) -> Vec<String> {
    let mut names = Vec::new();
    for (priority, raw) in candidates {
        if raw.chars().any(char::is_control) {
            continue;
        }
        let name = raw.split_whitespace().collect::<Vec<_>>().join(" ");
        if name.is_empty() || name.chars().count() > 48 || name.split_whitespace().count() > 6 {
            continue;
        }
        let key = name.to_lowercase();
        if key.split(|c: char| !c.is_alphanumeric()).any(|word| {
            matches!(
                word,
                "gửi" | "gởi" | "gui" | "goi" | "hủy" | "huỷ" | "send" | "cancel"
            )
        }) || matches!(
            key.trim_end_matches(['!', '.', '?']),
            "huy" | "huy di" | "huy bo"
        ) {
            continue;
        }
        names.push((priority, key, name));
    }
    names.sort_unstable();
    let mut seen = HashSet::new();
    names
        .into_iter()
        .filter_map(|(_, key, name)| seen.insert(key).then_some(name))
        .take(LIMIT)
        .collect()
}

#[test]
fn distinguishes_huy_from_cancellation_commands() {
    let words = vocabulary(vec![
        (2, "Nguyễn Quang Huy"),
        (2, "Huy Nguyễn"),
        (0, "Hủy đi!"),
        (0, "Huỷ"),
        (0, "huy di"),
    ]);
    assert_eq!(words, ["Huy Nguyễn", "Nguyễn Quang Huy"]);
}

#[test]
fn bounded_stable_and_accent_sensitive() {
    let mut candidates = vec![
        (0, " Hà "),
        (1, "hà"),
        (2, "Hạ"),
        (2, "Đỗ   Anh"),
        (0, "Gửi đi!"),
        (0, "Hủy"),
        (0, "a\nb"),
        (0, "  "),
        (0, "một hai ba bốn năm sáu bảy"),
    ];
    assert_eq!(vocabulary(candidates.clone()), ["Hà", "Hạ", "Đỗ Anh"]);
    let rooms: Vec<_> = (0..40).map(|id| format!("Room {id}")).collect();
    candidates.extend(rooms.iter().map(|name| (3, name.as_str())));
    let words = vocabulary(candidates.clone());
    assert_eq!(words.len(), 32);
    candidates.reverse();
    assert_eq!(vocabulary(candidates), words);
}

#[test]
fn overview_and_channel_share_friend_names_but_not_other_rooms_or_members() {
    let mut data: Snapshot = serde_json::from_value(serde_json::json!({
        "profile":{"user_id":"1","username":"me","full_name":"Me"},
        "friends":[
            {"user_id":"2","username":"friend","full_name":"Minh Thư"},
            {"user_id":"3","username":"blocked","full_name":"Bị chặn"}
        ],
        "channels":[
            {"channel_id":"10","channel_name":"Studio","role":"MEMBER","join_mode":"PRIVATE",
             "members":[{"user_id":"4","username":"four","full_name":"Quỳnh","role":"MEMBER"}]},
            {"channel_id":"11","channel_name":"Nhạc","role":"MEMBER","join_mode":"PRIVATE",
             "members":[{"user_id":"5","username":"five","full_name":"Lan","role":"MEMBER"}]}
        ],
        "rooms":[{"room_id":"20","channel_id":"10","room_name":"Bản nháp","type":"TEXT",
            "is_private":true,"is_read_only":false,"last_message_sequence":"0",
            "last_read_sequence":"0","unread_count":0}],
        "blocks":["3"],"categories":[],"dms":[],"friend_requests":[],
        "invitations":[],"voice_states":[],"revisions":{}
    }))
    .unwrap();
    let mut saved = crate::saved::Saved::default();
    saved.nicknames.insert(Id(2), "Mít".into());
    data.name_people(&mut saved);
    let mut data = Arc::new(data);
    assert!(Trial::select(&data, None, "2").is_none());
    let mut home = Trial::select(&data, None, "1").unwrap();
    assert_eq!(
        home.words,
        ["Minh Thư", "Mít", "Nhạc", "Studio", "GitHub", "LiveKit"]
    );
    let channel = Trial::select(&data, Some(Id(10)), "1").unwrap();
    assert_eq!(channel.words.len(), home.words.len() + 2);
    assert!(home.words.iter().all(|word| channel.words.contains(word)));
    assert!(channel.words.iter().any(|word| word == "Bản nháp"));
    assert!(channel.words.iter().any(|word| word == "Quỳnh"));
    assert!(home.current(Some(&data), Some(Id(10))));
    Arc::make_mut(&mut data).friends.clear();
    assert!(!home.current(Some(&data), None));
}

#[test]
fn full_layers_share_the_limit() {
    let words = merge(
        (0..32).map(|i| format!("Bạn {i}")).collect(),
        (0..32).map(|i| format!("Phòng {i}")).collect(),
    );
    assert_eq!(words.len(), LIMIT);
    assert_eq!(
        words.iter().filter(|word| word.starts_with("Bạn")).count(),
        16
    );
    assert_eq!(
        merge(vec!["hà".into(), "Hạ".into()], vec!["Hà".into()]),
        ["Hà", "Hạ"]
    );
}

#[test]
fn only_the_selected_accounts_visible_channel_is_used() {
    let mut data: Arc<Snapshot> = Arc::new(
        serde_json::from_value(serde_json::json!({
            "profile":{"user_id":"1","username":"me","full_name":"Me"},
            "channels":[{"channel_id":"10","channel_name":"Team","role":"MEMBER",
                "join_mode":"PRIVATE","members":[
                    {"user_id":"2","username":"a","full_name":"Hà","role":"MEMBER"},
                    {"user_id":"3","username":"b","full_name":"Hạ","role":"MEMBER"}
                ]}],
            "rooms":[{"room_id":"20","channel_id":"10","room_name":"Private","type":"TEXT",
                "is_private":true,"is_read_only":false,"last_message_sequence":"0",
                "last_read_sequence":"0","unread_count":0}],
            "blocks":["3"],"categories":[],"dms":[],"friends":[],"friend_requests":[],
            "invitations":[],"voice_states":[],"revisions":{}
        }))
        .unwrap(),
    );
    assert!(Trial::select(&data, Some(Id(10)), "2").is_none());
    assert!(Trial::select(&data, Some(Id(11)), "1").is_none());
    let mut trial = Trial::select(&data, Some(Id(10)), "1").unwrap();
    assert_eq!(trial.words, ["Team", "Private", "GitHub", "Hà", "LiveKit"]);
    assert!(trial.current(Some(&data), Some(Id(10))));
    assert!(!trial.current(Some(&data), Some(Id(11))));
    Arc::make_mut(&mut data).rooms.clear();
    assert!(!trial.current(Some(&data), Some(Id(10))));
    Arc::make_mut(&mut data).profile.user_id = Id(2);
    let other = Trial::select(&data, Some(Id(10)), "2").unwrap();
    assert!(!other.words.iter().any(|name| name == "Private"));
}
