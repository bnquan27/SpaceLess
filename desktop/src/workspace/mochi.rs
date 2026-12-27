use super::{
    Place, Workspace,
    chat::{
        forward::{self, Target},
        outbox::client_id,
    },
    voice::Call,
};
use crate::{
    assistant::{Command, Event, Memory, Session},
    markup,
    model::{Id, RoomKind, Snapshot, plain},
    net,
    thread::Page,
    voice::{Phase, Switch},
};
use gpui::{Context, Window};
use gpui_component::WindowExt;
use serde_json::{Value, json};
use std::{
    collections::{HashSet, VecDeque},
    time::{Duration, Instant},
};

pub enum Action {
    Start,
    Forget,
    Stop,
    Mic,
    Choose(usize),
    Cancel,
    Voice(String),
    Speed(f32),
    Share,
}

struct Request {
    id: String,
    name: String,
    args: Value,
}
enum Step {
    Idle,
    Joining(Id),
    Fetching(Id),
    Microphone(Id, bool),
    Choosing,
    Sending,
}

pub struct Mochi {
    pub active: bool,
    pub hidden: bool,
    pub muted: bool,
    pub status: String,
    pub level: f32,
    pub name: String,
    pub voice: String,
    switching: bool,
    change_pending: bool,
    pub speed: f32,
    pub messages: Vec<(bool, String)>,
    pub choices: Vec<String>,
    pub share: bool,
    pub settings: bool,
    pub mini: bool,
    session: Option<Session>,
    pending: VecDeque<Request>,
    seen: HashSet<String>,
    current: Option<Request>,
    step: Step,
    deadline: Instant,
    tag: u64,
    people: Vec<Id>,
    share_room: Option<Id>,
    turn: bool,
    epoch: u64,
    failed: bool,
}
impl Default for Mochi {
    fn default() -> Self {
        Self {
            active: false,
            hidden: false,
            muted: false,
            status: String::new(),
            level: 0.,
            name: "Mochi".into(),
            voice: "Kore".into(),
            switching: false,
            change_pending: false,
            speed: 1.,
            messages: vec![],
            choices: vec![],
            share: false,
            settings: false,
            mini: true,
            session: None,
            pending: VecDeque::new(),
            seen: HashSet::new(),
            current: None,
            step: Step::Idle,
            deadline: Instant::now(),
            tag: 0,
            people: vec![],
            share_room: None,
            turn: false,
            epoch: 0,
            failed: false,
        }
    }
}
const DM: &str = "sendMessageToUser";
fn key(s: &str) -> String {
    plain(&s.split_whitespace().collect::<Vec<_>>().join(" "))
}
fn unique<'a>(name: &str, items: impl Iterator<Item = (Id, &'a str)>) -> Result<Id, &'static str> {
    let name = key(name);
    let mut found = items.filter(|(_, s)| !name.is_empty() && key(s) == name);
    let first = found.next().ok_or("not_found")?;
    if found.next().is_some() {
        Err("ambiguous")
    } else {
        Ok(first.0)
    }
}
fn recipients(data: &Snapshot, name: &str) -> Vec<(Id, String)> {
    let name = key(name.trim_start_matches('@'));
    let mut seen = HashSet::new();
    data.friends
        .iter()
        .chain(
            data.channels
                .iter()
                .flat_map(|c| c.members.iter().map(|m| &m.person)),
        )
        .filter(|p| {
            p.user_id != data.profile.user_id
                && !name.is_empty()
                && [&p.username, &p.full_name]
                    .into_iter()
                    .chain(p.original.iter())
                    .any(|s| key(s) == name)
                && seen.insert(p.user_id)
        })
        .map(|p| (p.user_id, format!("{} @{}", p.full_name, p.username)))
        .collect()
}
fn allowed(data: &Snapshot, target: Target) -> bool {
    match target {
        Target::Friend(id) => {
            !data.blocks.contains(&id)
                && data.friends.iter().any(|p| p.user_id == id)
                && data.dm_with(id).is_none_or(|r| !r.is_read_only)
        }
        Target::Room(id) => data.room(id).is_some_and(|r| {
            !r.is_read_only
                && (r.kind != RoomKind::Dm
                    || data
                        .dm_peer(r)
                        .is_some_and(|p| allowed(data, Target::Friend(p.user_id))))
        }),
    }
}
fn text_room(
    data: &Snapshot,
    channel: Option<Id>,
    place: Place,
    args: &Value,
) -> Result<Id, &'static str> {
    let named = |field: &str| {
        args.get(field)
            .map(|v| {
                v.as_str()
                    .filter(|s| !s.trim().is_empty())
                    .ok_or("not_found")
            })
            .transpose()
    };
    let requested = named("channel")?;
    let room = named("room")?;
    if requested.is_none() && room.is_none() {
        if let Place::Room(id) = place
            && data.room(id).is_some_and(|r| r.kind == RoomKind::Text)
        {
            return Ok(id);
        }
        return Err("not_found");
    }
    let parent = match requested {
        Some(name) => Some(unique(
            name,
            data.channels
                .iter()
                .map(|c| (c.channel_id, c.channel_name.as_str())),
        )?),
        None => channel,
    };
    let mut rooms = data
        .rooms
        .iter()
        .filter(|r| r.kind == RoomKind::Text && parent.is_none_or(|id| r.channel_id == Some(id)));
    if let Some(name) = room {
        return unique(name, rooms.map(|r| (r.room_id, r.room_name.as_str())));
    }
    let first = rooms.next().ok_or("not_found")?;
    if rooms.next().is_some() {
        return Err("ambiguous");
    }
    Ok(first.room_id)
}
fn draft(args: &Value) -> Result<&str, &'static str> {
    let text = args["draft"]
        .as_str()
        .filter(|s| !markup::blank(s))
        .ok_or("missing_draft")?;
    if text.chars().count() > markup::LIMIT {
        return Err("too_long");
    }
    Ok(text)
}

impl Mochi {
    fn context(&self) -> Vec<(bool, String)> {
        let mut history = self.messages.clone();
        if self.name != "Mochi" {
            history.push((false, json!({"assistantName":self.name}).to_string()));
        }
        history
    }
    fn live(&self) -> &Session {
        self.session.as_ref().unwrap()
    }
    fn apply_voice(&mut self) {
        if self.change_pending && self.current.is_none() && self.pending.is_empty() {
            self.change_pending = false;
            self.switching = true;
            self.turn = true;
            self.status = format!("Đang đổi giọng sang {}…", self.voice);
            self.live()
                .change_voice(self.voice.clone(), &self.context());
        }
    }
    fn reply_status(&self, request: Request, status: &'static str) {
        self.live().command(Command::Result {
            id: request.id,
            name: request.name,
            status,
            message: None,
        });
    }
    fn finish(&mut self, status: &'static str) {
        let success = matches!(status, "ok" | "sent" | "ready");
        if let Some(request) = self.current.take() {
            self.reply_status(request, status)
        }
        if !success {
            self.failed = true;
            while let Some(other) = self.pending.pop_front() {
                self.reply_status(other, "cancelled")
            }
        }
        self.tag += 1;
        self.people.clear();
        self.choices.clear();
        self.step = Step::Idle;
        self.status = match status {
            "confirmation_required" => "Kiểm tra tin rồi chọn Xóa với mọi người.",
            "not_found" => "Không tìm thấy. Bạn nói lại tên nhé.",
            "ambiguous" => "Trùng tên. Bạn nói rõ hơn nhé.",
            "not_allowed" => "Không có quyền thực hiện.",
            "cancelled" => "Đã hủy.",
            "sent" => "Đã gửi.",
            "ready" => "Bấm Chia sẻ màn hình để chọn nguồn.",
            "ok" => "Đang nghe…",
            "missing_draft" => "Bạn muốn nhắn gì?",
            "too_long" => "Tin nhắn quá dài.",
            "empty" => "Chưa có tin nhắn văn bản.",
            "failed" => "Không xác nhận được kết quả. Hãy kiểm tra cuộc trò chuyện.",
            _ => "Không thể hoàn tất thao tác.",
        }
        .into();
    }
    fn send(
        &mut self,
        auth: crate::net::auth::Auth,
        data: &Snapshot,
        target: Target,
        reply: Option<Id>,
    ) -> Result<(), &'static str> {
        if !allowed(data, target) {
            return Err("not_allowed");
        }
        let text = draft(&self.current.as_ref().unwrap().args)?;
        let mut body = json!({"content":text,"upload_ids":[]});
        if let Some(id) = reply {
            body["reply_to"] = json!(id)
        }
        self.choices.clear();
        self.people.clear();
        self.step = Step::Sending;
        self.tag += 1;
        let tag = self.tag;
        let bus = self.live().events.clone();
        self.status = "Đang gửi…".into();
        net::spawn(async move {
            let status = match forward::send(auth, target, body, client_id()).await {
                Ok(()) => "sent",
                Err(e) if matches!(e.status, 401 | 403 | 404) => "not_allowed",
                Err(_) => "failed",
            };
            let _ = bus.send(Event::Sent(tag, status));
        });
        Ok(())
    }
}

impl Workspace {
    fn stop_mochi(&mut self) {
        self.mochi.session.take();
        let memory = Memory {
            name: std::mem::take(&mut self.mochi.name),
            messages: std::mem::take(&mut self.mochi.messages),
        };
        if memory.name == "Mochi" && memory.messages.is_empty() {
            self.saved.mochi_cache.clear();
            self.keep();
        } else if let Some(data) = &self.data {
            if let Some(cache) = memory.encode(data.profile.user_id) {
                self.saved.mochi_cache = cache;
                self.keep();
            } else {
                self.notice = Some("Không lưu được lịch sử Mochi.".into());
            }
        }
        self.mochi = Mochi {
            voice: self.mochi.voice.clone(),
            speed: self.mochi.speed,
            epoch: self.mochi.epoch + 1,
            ..Default::default()
        };
    }
    pub(super) fn mochi_action(&mut self, action: Action, w: &mut Window, cx: &mut Context<Self>) {
        let m = &mut self.mochi;
        match action {
            Action::Forget => {
                m.messages.clear();
                m.name = "Mochi".into();
                self.stop_mochi();
            }
            Action::Start if !m.active => {
                let Some(data) = &self.data else { return };
                if let Some(memory) = Memory::decode(data.profile.user_id, &self.saved.mochi_cache)
                {
                    m.name = memory.name;
                    m.messages = memory.messages;
                    m.turn = true;
                }
                m.active = true;
                m.status = "Đang kết nối…".into();
                m.session = Some(Session::start(
                    self.auth.clone(),
                    m.voice.clone(),
                    m.context(),
                    self.saved.wish.clone(),
                ));
                let epoch = m.epoch;
                cx.spawn_in(w, async move |this, cx| {
                    loop {
                        cx.background_executor()
                            .timer(Duration::from_millis(40))
                            .await;
                        if !this
                            .update_in(cx, |s, w, cx| {
                                if s.mochi.epoch != epoch || !s.mochi.active {
                                    return false;
                                }
                                s.poll_mochi(w, cx);
                                s.mochi.active
                            })
                            .unwrap_or(false)
                        {
                            break;
                        }
                    }
                })
                .detach();
            }
            Action::Stop => self.stop_mochi(),
            Action::Voice(v) => {
                if m.voice == v {
                    return;
                }
                m.voice = v;
                m.change_pending = m.active;
                m.apply_voice();
            }
            Action::Speed(v) => m.speed = v.clamp(0.5, 2.),
            _ if !m.active => return,
            Action::Mic => {
                m.muted = !m.muted;
                m.live().mute(m.muted);
            }
            Action::Share if m.share => {
                m.share = false;
                if matches!(self.voice.call,Call::In(id,Phase::Connected) if Some(id)==m.share_room)
                    && self.voice.share == Switch::Off
                {
                    self.pick_share(w, cx)
                }
            }
            Action::Cancel if matches!(m.step, Step::Choosing) => m.finish("cancelled"),
            Action::Choose(i) if matches!(m.step, Step::Choosing) => {
                let result = m
                    .people
                    .get(i)
                    .copied()
                    .zip(self.data.as_deref())
                    .ok_or("cancelled")
                    .and_then(|(id, d)| m.send(self.auth.clone(), d, Target::Friend(id), None));
                if let Err(status) = result {
                    m.finish(status)
                }
            }
            _ => {}
        }
        cx.notify()
    }

    fn run_tool(&mut self, w: &mut Window, cx: &mut Context<Self>) -> Result<(), &'static str> {
        let data = self.data.as_deref().ok_or("not_allowed")?;
        let channel = self.current();
        let m = &mut self.mochi;
        let request = m.current.as_ref().unwrap();
        let args = &request.args;
        let name = args["name"].as_str().unwrap_or_default();
        m.deadline = Instant::now() + Duration::from_secs(30);
        match request.name.as_str() {
            "listChannels" | "listRooms" => {
                let items = if request.name == "listChannels" {
                    json!(
                        data.channels
                            .iter()
                            .map(|c| &c.channel_name)
                            .collect::<Vec<_>>()
                    )
                } else {
                    let id = match args.get("channel") {
                        Some(v) => unique(
                            v.as_str().ok_or("not_found")?,
                            data.channels
                                .iter()
                                .map(|c| (c.channel_id, c.channel_name.as_str())),
                        )?,
                        None => channel
                            .filter(|id| data.channel(*id).is_some())
                            .ok_or("not_found")?,
                    };
                    json!(data.rooms.iter().filter(|r|r.channel_id==Some(id) && r.kind!=RoomKind::Dm).map(|r|json!({"name":r.room_name,"type":if r.kind==RoomKind::Voice {"voice"} else {"text"}})).collect::<Vec<_>>())
                };
                let request = m.current.take().unwrap();
                m.live().command(Command::Directory {
                    id: request.id,
                    name: request.name,
                    items,
                });
                m.finish("ok");
            }
            "renameAssistant" => {
                let alias = super::person::nickname(name);
                if alias.is_empty() || alias.chars().count() > 50 {
                    return Err("not_allowed");
                }
                m.name = alias;
                m.finish("ok");
            }
            "setNickname" => {
                let people = recipients(data, args["recipient"].as_str().ok_or("not_found")?);
                let id = match people.as_slice() {
                    [] => return Err("not_found"),
                    [(id, _)] => *id,
                    _ => return Err("ambiguous"),
                };
                let nickname = args["nickname"].as_str().ok_or("not_allowed")?;
                if !nickname.is_empty() && super::person::nickname(nickname).is_empty() {
                    return Err("not_allowed");
                }
                let nickname = nickname.to_owned();
                if !self.save_nickname(id, &nickname, w, cx) {
                    return Err("not_allowed");
                }
                self.mochi.finish("ok");
            }
            "sendMessageToChannel" => {
                let room = text_room(data, channel, self.place, args)?;
                m.send(self.auth.clone(), data, Target::Room(room), None)?;
            }
            "recallMessage" => {
                let Place::Room(id) = self.place else {
                    return Err("not_found");
                };
                if w.has_active_dialog(cx) || !allowed(data, Target::Room(id)) {
                    return Err("not_allowed");
                }
                let number = args
                    .get("number")
                    .map(|v| v.as_u64().filter(|n| *n > 0).ok_or("not_found"))
                    .transpose()?;
                let chat = self.chats.get(&id).cloned().ok_or("not_found")?;
                let target = chat.read(cx).recall_target(number)?;
                w.defer(cx, move |w, cx| {
                    chat.update(cx, |chat, cx| {
                        if chat.recall_target(number) == Ok(target) {
                            chat.delete(target, w, cx)
                        }
                    })
                });
                m.finish("confirmation_required");
            }
            "setVoiceMic" => {
                let Call::In(room, Phase::Connected) = self.voice.call else {
                    return Err("not_allowed");
                };
                let on = args["enabled"].as_bool().ok_or("not_allowed")?;
                if on && self.saved.no_microphone {
                    return Err("not_allowed");
                }
                let desired = if on { Switch::On } else { Switch::Off };
                if self.voice.microphone == desired {
                    m.finish("ok");
                } else {
                    m.step = Step::Microphone(room, on);
                    m.status = "Đang chuyển mic phòng thoại…".into();
                    if !on || self.voice.microphone == Switch::Off {
                        self.toggle_microphone(cx)
                    }
                }
            }
            "openChannel" => {
                let id = unique(
                    name,
                    data.channels
                        .iter()
                        .map(|c| (c.channel_id, c.channel_name.as_str())),
                )?;
                self.open(Place::Channel(id), w, cx);
                self.mochi.finish("ok");
            }
            "joinChat" => {
                args["room"].as_str().ok_or("not_found")?;
                let id = text_room(data, channel, self.place, args)?;
                self.open(Place::Room(id), w, cx);
                self.mochi.finish("ok");
            }
            "joinVoice" => {
                let id = unique(
                    name,
                    data.rooms
                        .iter()
                        .filter(|r| {
                            r.kind == RoomKind::Voice
                                && channel.is_none_or(|c| r.channel_id == Some(c))
                        })
                        .map(|r| (r.room_id, r.room_name.as_str())),
                )?;
                m.step = Step::Joining(id);
                m.status = "Đang vào phòng…".into();
                self.open(Place::Room(id), w, cx);
            }
            "prepareScreenShare" => {
                let Call::In(room, Phase::Connected) = self.voice.call else {
                    return Err("not_allowed");
                };
                if self.voice.share != Switch::Off || data.room(room).is_none() {
                    return Err("not_allowed");
                }
                m.share_room = Some(room);
                m.mini = false;
                m.settings = false;
                m.share = true;
                m.finish("ready");
            }
            "readLatestMessage" | "replyByDictation" => {
                let Place::Room(room) = self.place else {
                    return Err("not_found");
                };
                data.room(room).ok_or("not_allowed")?;
                if request.name == "replyByDictation" {
                    draft(args)?;
                    if !allowed(data, Target::Room(room)) {
                        return Err("not_allowed");
                    }
                }
                m.step = Step::Fetching(room);
                m.tag += 1;
                let tag = m.tag;
                let bus = m.live().events.clone();
                let auth = self.auth.clone();
                net::spawn(async move {
                    let path = format!("rooms/{room}/messages?limit=1");
                    let item = auth
                        .call::<Page>(reqwest::Method::GET, &path, None)
                        .await
                        .ok()
                        .and_then(|page| page.items.into_iter().last())
                        .map(|msg| (msg.message_id, msg.content));
                    let _ = bus.send(Event::Latest(tag, item));
                });
            }
            DM => {
                let people = recipients(data, args["recipient"].as_str().unwrap_or_default());
                if people.is_empty() {
                    return Err("not_found");
                }
                draft(args)?;
                if people.len() == 1 {
                    m.send(self.auth.clone(), data, Target::Friend(people[0].0), None)?;
                } else {
                    (m.people, m.choices) = people.into_iter().unzip();
                    m.step = Step::Choosing;
                    m.mini = false;
                    m.settings = false;
                    m.status = "Trùng tên. Chọn người nhận để gửi.".into();
                }
            }
            _ => return Err("not_allowed"),
        }
        Ok(())
    }

    fn mochi_event(&mut self, event: Event) {
        let m = &mut self.mochi;
        match event {
            Event::Ready(voice) if voice == m.voice => {
                m.switching = false;
                m.live().ready();
                m.status = "Đang nghe…".into();
            }
            Event::DeviceLost | Event::Closed => {
                self.notice = Some(
                    if matches!(event, Event::DeviceLost) {
                        "Mochi không mở được mic hoặc loa."
                    } else {
                        "Mất kết nối với Mochi. Chọn Gọi Mochi để thử lại."
                    }
                    .into(),
                );
                self.stop_mochi()
            }
            _ if m.switching => return,
            Event::Audio(samples) => m.live().play(samples, m.speed),
            Event::Interrupted => m.live().clear(),
            Event::Text(user, text) => {
                if user {
                    m.failed = false;
                }
                if !m.turn
                    && let Some((previous, line)) = m.messages.last_mut()
                    && *previous == user
                {
                    line.push_str(&text);
                } else {
                    m.messages.push((user, text));
                    if m.messages.len() > 100 {
                        m.messages.remove(0);
                    }
                }
                m.turn = false;
            }
            Event::TurnEnd => m.turn = true,
            Event::Tool { id, name, .. }
                if name == "disconnectAssistant" && !m.seen.contains(&id) =>
            {
                self.stop_mochi()
            }
            Event::Tool { id, name, args } if m.seen.insert(id.clone()) => {
                let request = Request { id, name, args };
                if m.failed || matches!(m.step, Step::Choosing) {
                    m.reply_status(request, "cancelled")
                } else {
                    m.pending.push_back(request)
                }
            }
            Event::Cancel(id) => {
                if m.current.as_ref().is_some_and(|r| r.id == id)
                    && !matches!(m.step, Step::Sending)
                {
                    m.current = None;
                    m.finish("cancelled")
                } else {
                    m.pending.retain(|r| r.id != id);
                }
            }
            Event::Latest(tag, item) if tag == m.tag => {
                let Step::Fetching(room) = m.step else { return };
                let Some(data) = self
                    .data
                    .as_deref()
                    .filter(|d| self.place == Place::Room(room) && d.room(room).is_some())
                else {
                    return m.finish("cancelled");
                };
                let Some((id, text)) = item else {
                    return m.finish("empty");
                };
                if m.current
                    .as_ref()
                    .is_some_and(|r| r.name == "readLatestMessage")
                {
                    if text.trim().is_empty() {
                        return m.finish("empty");
                    }
                    let request = m.current.take().unwrap();
                    m.live().command(Command::Result {
                        id: request.id,
                        name: request.name,
                        status: "ok",
                        message: Some(text),
                    });
                    m.finish("ok");
                } else if let Err(status) =
                    m.send(self.auth.clone(), data, Target::Room(room), Some(id))
                {
                    m.finish(status);
                }
            }
            Event::Sent(tag, status) if tag == m.tag => {
                m.finish(status);
                self.refresh(|_, _, _| {});
            }
            _ => {}
        }
    }

    fn poll_mochi(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        for _ in 0..64 {
            let Ok(event) = self.mochi.session.as_mut().unwrap().inbox.try_recv() else {
                break;
            };
            self.mochi_event(event);
            if !self.mochi.active {
                cx.notify();
                return;
            }
        }
        let m = &mut self.mochi;
        m.level = m.live().level();
        if !matches!(self.voice.call,Call::In(id,Phase::Connected) if Some(id)==m.share_room)
            || self.voice.share != Switch::Off
        {
            m.share = false
        }
        if m.current.is_some() && !matches!(m.step, Step::Sending) && Instant::now() >= m.deadline {
            m.finish("cancelled");
        }
        match m.step {
            Step::Microphone(room, on) => {
                if !matches!(self.voice.call,Call::In(id, Phase::Connected) if room==id) {
                    m.finish("not_allowed")
                } else if (on && self.voice.microphone == Switch::On)
                    || (!on && self.voice.microphone == Switch::Off)
                {
                    m.finish("ok")
                } else if on && self.voice.microphone == Switch::Off {
                    m.finish("failed")
                }
            }
            Step::Joining(id) => match self.voice.call {
                Call::In(room, Phase::Connected) if room == id => m.finish("ok"),
                Call::In(room, _) if room == id => {}
                _ if w.has_active_dialog(cx) => {}
                _ => m.finish("not_allowed"),
            },
            _ => {}
        }
        if m.current.is_none()
            && let Some(request) = m.pending.pop_front()
        {
            m.current = Some(request);
            if let Err(status) = self.run_tool(w, cx) {
                self.mochi.finish(status)
            }
        }
        if self.mochi.active {
            self.mochi.apply_voice();
        }
        cx.notify()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(feature = "qa")]
    #[test]
    fn conversation_continues_during_join_and_sharing_waits_for_connected() {
        use gpui::AppContext;
        let mut app = gpui::TestAppContext::single();
        app.update(|cx| {
            gpui_component::init(cx);
            crate::design::apply(cx);
        });
        let mut view = None;
        let (_root, cx) = app.add_window_view(|w, cx| {
            let workspace = cx.new(|cx| Workspace::new(Default::default(), w, cx));
            view = Some(workspace.clone());
            gpui_component::Root::new(workspace, w, cx)
        });
        let view = view.unwrap();
        cx.update(|w,cx|view.update(cx,|s,cx|{
            let data:Snapshot=serde_json::from_value(json!({
                "profile":{"user_id":"1","username":"an","full_name":"An"},
                "channels":[{"channel_id":"2","channel_name":"A","role":"MEMBER","join_mode":"PRIVATE","members":[]}],
                "rooms":[{"room_id":"3","channel_id":"2","room_name":"B","type":"VOICE","is_private":false,"is_read_only":false,"last_message_sequence":"0","last_read_sequence":"0","unread_count":0},{"room_id":"5","channel_id":"2","room_name":"Tài liệu","type":"TEXT","is_private":false,"is_read_only":false,"last_message_sequence":"0","last_read_sequence":"0","unread_count":0}],
                "categories":[],"dms":[],"friends":[{"user_id":"4","username":"binh","full_name":"Thanh Bình"}],"friend_requests":[],"blocks":[],"invitations":[],"voice_states":[],"revisions":{}
            })).unwrap();
            s.data=Some(data.into());
            let (session,mut out)=Session::fixture();
            let events=session.events.clone();
            s.mochi.session=Some(session);
            s.mochi.active=true;
            let enqueue=|id:&str,name:&str,target:&str|{
                events.send(Event::Tool{id:id.into(),name:name.into(),args:json!({"name":target})}).ok().unwrap();
            };
            for (id,recipient,nickname,expected) in [("nick","Thanh Binh","Đậu","Đậu"),("clear","dau","","Thanh Bình")] {
                events.send(Event::Tool{id:id.into(),name:"setNickname".into(),args:json!({"recipient":recipient,"nickname":nickname})}).ok().unwrap();
                s.poll_mochi(w,cx);
                assert!(matches!(out.try_recv(),Ok(Command::Result{status:"ok",..})));
                assert_eq!(s.data.as_ref().unwrap().friends[0].full_name,expected);
            }
            assert!(!s.saved.nicknames.contains_key(&Id(4)));
            enqueue("channels","listChannels","");
            s.poll_mochi(w,cx);
            assert!(matches!(out.try_recv(),Ok(Command::Directory{items,..}) if items==json!(["A"])));
            events.send(Event::Tool{id:"rooms".into(),name:"listRooms".into(),args:json!({"channel":"A"})}).ok().unwrap();
            s.poll_mochi(w,cx);
            assert!(matches!(out.try_recv(),Ok(Command::Directory{items,..}) if items==json!([{"name":"B","type":"voice"},{"name":"Tài liệu","type":"text"}])));
            enqueue("rename","renameAssistant","Mây");
            s.poll_mochi(w,cx);
            assert_eq!(s.mochi.name,"Mây");
            assert!(matches!(out.try_recv(),Ok(Command::Result{status:"ok",..})));
            enqueue("a","openChannel","A");
            enqueue("b","joinVoice","B");
            enqueue("c","prepareScreenShare","");
            s.poll_mochi(w,cx);
            assert_eq!(s.place,Place::Channel(Id(2)));
            assert!(matches!(out.try_recv(),Ok(Command::Result{status:"ok",..})));
            s.poll_mochi(w,cx);
            assert!(matches!(s.voice.call,Call::In(Id(3),Phase::Joining)));
            events.send(Event::Text(false,"Đang vào phòng nhé".into())).ok().unwrap();
            s.poll_mochi(w,cx);
            assert_eq!(s.mochi.messages[0].1,"Đang vào phòng nhé");
            assert!(!s.mochi.share && out.try_recv().is_err());
            s.voice.call=Call::In(Id(3),Phase::Connected);
            s.poll_mochi(w,cx);
            assert!(matches!(out.try_recv(),Ok(Command::Result{status:"ok",..})));
            assert!(matches!(out.try_recv(),Ok(Command::Result{status:"ready",..})));
            assert!(s.mochi.share && s.voice.share==Switch::Off);
            events.send(Event::Tool{id:"off".into(),name:"setVoiceMic".into(),args:json!({"enabled":false})}).ok().unwrap();
            s.poll_mochi(w,cx);
            assert!(matches!(out.try_recv(),Ok(Command::Result{status:"ok",..})));
            assert!(!s.mochi.muted);
            s.saved.no_microphone=true;
            events.send(Event::Tool{id:"on".into(),name:"setVoiceMic".into(),args:json!({"enabled":true})}).ok().unwrap();
            s.poll_mochi(w,cx);
            assert!(matches!(out.try_recv(),Ok(Command::Result{status:"not_allowed",..})));
            events.send(Event::Text(true,"Tiếp tục".into())).ok().unwrap();
            s.mochi.share=false;
            enqueue("d","joinVoice","missing");
            enqueue("e","prepareScreenShare","");
            s.poll_mochi(w,cx);
            assert!(matches!(out.try_recv(),Ok(Command::Result{status:"not_found",..})));
            assert!(matches!(out.try_recv(),Ok(Command::Result{status:"cancelled",..})));
            assert!(!s.mochi.share);
            s.mochi_action(Action::Mic,w,cx);
            assert!(matches!(out.try_recv(),Ok(Command::Mute(true))));
            s.mochi_action(Action::Voice("Puck".into()),w,cx);
            assert!(matches!(out.try_recv(),Ok(Command::Voice(v,history)) if v=="Puck" && history==s.mochi.context()));
            s.mochi_event(Event::Ready("Kore".into()));
            assert!(s.mochi.switching);
            s.mochi_event(Event::Ready("Puck".into()));
            assert!(!s.mochi.switching && s.mochi.active && s.mochi.muted);
            assert_eq!(s.mochi.messages[0].1,"Đang vào phòng nhé");
            s.mochi_action(Action::Voice("Puck".into()),w,cx);
            assert!(out.try_recv().is_err());
            assert_eq!(s.mochi.name,"Mây");
            s.saved.no_microphone=false;
            events.send(Event::Text(true,"Bật mic".into())).ok().unwrap();
            events.send(Event::Tool{id:"on2".into(),name:"setVoiceMic".into(),args:json!({"enabled":true})}).ok().unwrap();
            s.poll_mochi(w,cx);
            assert!(s.mochi.active && s.voice.microphone==Switch::Starting);
            s.voice.microphone=Switch::On;
            s.poll_mochi(w,cx);
            assert!(matches!(out.try_recv(),Ok(Command::Result{status:"ok",..})));
            assert!(s.mochi.active && s.mochi.muted && s.mochi.name=="Mây");
            s.mochi_action(Action::Mic,w,cx);
            assert!(matches!(out.try_recv(),Ok(Command::Mute(false))));
            events.send(Event::Tool{id:"on3".into(),name:"setVoiceMic".into(),args:json!({"enabled":true})}).ok().unwrap();
            events.send(Event::Tool{id:"chat".into(),name:"joinChat".into(),args:json!({"channel":"A","room":"tai lieu"})}).ok().unwrap();
            s.poll_mochi(w,cx);
            assert!(matches!(out.try_recv(),Ok(Command::Result{status:"ok",..})));
            s.poll_mochi(w,cx);
            assert!(matches!(out.try_recv(),Ok(Command::Result{status:"ok",..})));
            assert_eq!(s.place,Place::Room(Id(5)));
            assert!(s.chats.contains_key(&Id(5)));
            assert!(s.mochi.active && !s.mochi.muted && s.voice.microphone==Switch::On);
            assert!(matches!(s.voice.call,Call::In(Id(3),Phase::Connected)));
            s.mochi_event(Event::Tool{id:"bye".into(),name:"disconnectAssistant".into(),args:json!({})});
            assert!(!s.mochi.active && s.voice.microphone==Switch::On);
            assert_eq!(Memory::decode(Id(1),&s.saved.mochi_cache).unwrap().name,"Mây");
            s.mochi_action(Action::Forget,w,cx);
            assert!(s.saved.mochi_cache.is_empty());
        }));
    }
    #[test]
    fn channel_send_never_guesses_or_uses_voice_and_read_only_rooms() {
        let mut data:Snapshot=serde_json::from_value(json!({
            "profile":{"user_id":"1","username":"an","full_name":"An"},
            "channels":[{"channel_id":"2","channel_name":"Nhóm","role":"MEMBER","join_mode":"PRIVATE","members":[]}],
            "rooms":[{"room_id":"3","channel_id":"2","room_name":"Chung","type":"TEXT","is_private":false,"is_read_only":false,"last_message_sequence":"0","last_read_sequence":"0","unread_count":0}],
            "categories":[],"dms":[],"friends":[],"friend_requests":[],"blocks":[],"invitations":[],"voice_states":[],"revisions":{}
        })).unwrap();
        let resolve = |d: &Snapshot, args: Value| text_room(d, None, Place::Room(Id(3)), &args);
        assert_eq!(resolve(&data, json!({"channel":"nhom"})), Ok(Id(3)));
        assert_eq!(resolve(&data, json!({"channel":"khác"})), Err("not_found"));
        let mut other = data.rooms[0].clone();
        other.room_id = Id(4);
        other.room_name = "Tin".into();
        other.is_read_only = true;
        data.rooms.push(other);
        assert_eq!(resolve(&data, json!({"channel":"Nhóm"})), Err("ambiguous"));
        assert_eq!(resolve(&data, json!({"room":"Tin"})), Ok(Id(4)));
        assert!(!allowed(&data, Target::Room(Id(4))));
        data.rooms[1].room_name = "Chung".into();
        assert_eq!(resolve(&data, json!({"room":"chung"})), Err("ambiguous"));
        let mut second = data.channels[0].clone();
        second.channel_id = Id(9);
        second.channel_name = "Studio".into();
        data.channels.push(second);
        data.rooms[1].channel_id = Some(Id(9));
        assert_eq!(
            text_room(
                &data,
                Some(Id(2)),
                Place::Channel(Id(2)),
                &json!({"channel":"Studio","room":"chung"})
            ),
            Ok(Id(4))
        );
        assert_eq!(
            resolve(&data, json!({"room":"chung","channel":"Nhóm"})),
            Ok(Id(3))
        );
        data.rooms[1].room_name = "Tin".into();
        data.rooms[1].kind = RoomKind::Voice;
        assert_eq!(resolve(&data, json!({"room":"Tin"})), Err("not_found"));
        assert_eq!(resolve(&data, json!({})), Ok(Id(3)));
    }
    #[test]
    fn never_guess_a_room() {
        let rooms = [(Id(1), "Họp"), (Id(2), "Hợp")];
        assert_eq!(unique("hop", rooms.into_iter()), Err("ambiguous"));
        assert_eq!(unique("H", rooms.into_iter()), Err("not_found"));
        assert_eq!(unique("hop", rooms.into_iter().take(1)), Ok(Id(1)));
    }
    #[test]
    fn only_send_complete_drafts() {
        assert_eq!(draft(&json!({})), Err("missing_draft"));
        assert_eq!(draft(&json!({"draft":"  "})), Err("missing_draft"));
        assert_eq!(
            draft(&json!({"draft":"Đợi mình 5 phút nhé!"})),
            Ok("Đợi mình 5 phút nhé!")
        );
        assert_eq!(
            draft(&json!({"draft":"x".repeat(markup::LIMIT+1)})),
            Err("too_long")
        );
    }
    #[test]
    fn recheck_friendship_block_and_write_access() {
        let mut data: Snapshot = serde_json::from_value(json!({
            "profile":{"user_id":"1","username":"a","full_name":"An"},
            "channels":[],"categories":[],"rooms":[],"dms":[],
            "friends":[{"user_id":"2","username":"binh2","full_name":"Đậu"}],
            "friend_requests":[],"blocks":[],"invitations":[],"voice_states":[],"revisions":{}
        }))
        .unwrap();
        data.friends[0].original = Some("Nguyễn Bình".into());
        for name in ["dau", "@binh2", "nguyen binh"] {
            assert_eq!(recipients(&data, name)[0].0, Id(2))
        }
        let target = Target::Friend(Id(2));
        assert!(allowed(&data, target));
        data.blocks.push(Id(2));
        assert!(!allowed(&data, target));
        data.blocks.clear();
        data.friends.clear();
        assert!(!allowed(&data, target));
        assert!(!allowed(&data, Target::Room(Id(99))));
    }
}
