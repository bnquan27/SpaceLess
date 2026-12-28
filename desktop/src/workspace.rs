mod act;
mod board;
mod channel;
mod chat;
mod contacts;
mod find;
mod home;
mod discover;
mod direct;
mod join;
mod manage;
mod mochi;
mod mochi_ui;
mod notices;
mod parts;
mod people;
mod person;
mod personal;
mod rail;
mod rooms;
mod share;
mod voice;

use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::Duration,
};

use gpui::{
    ClipboardItem, Context, Div, Entity, EventEmitter, FocusHandle, Image, ImageFormat, Render,
    ScrollHandle, Task, Window, div, prelude::*, px,
};
use gpui_component::{
    Sizable, WindowExt,
    button::{Button, ButtonVariants},
    input::InputState,
    live_region::LiveRegion,
    spinner::Spinner,
};
use tokio::sync::mpsc::UnboundedSender;

use crate::{
    design::*,
    model::{Channel, FriendRequest, Id, Person, Role, Room, RoomKind, Snapshot, duplicate_codes},
    net::{self, Issue, auth::Auth, workspace::Fault},
    saved::{self, Saved},
    sync::{self, Command, Link, Update},
};

pub enum Event {
    SignOut,
    ChangePassword,
    Expired,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Section {
    General,
    Rooms,
    Members,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Place {
    Discover,
    Home,
    Channel(Id),
    Manage(Id, Section),
    Room(Id),
}

use chat::{Chat, Goal};
pub use chat::{Outgoing, unsent};

const FADE: Duration = Duration::from_secs(8);

type Waiting = Box<dyn FnOnce(&mut Workspace, &mut Window, &mut Context<Workspace>)>;

enum Picture {
    Loading(Arc<()>),
    Ready(Option<Arc<Image>>),
}

impl Picture {
    fn image(&self) -> Option<Arc<Image>> {
        match self {
            Self::Ready(image) => image.clone(),
            Self::Loading(_) => None,
        }
    }

    fn finish(slot: Option<&mut Self>, request: &Arc<()>, image: Option<Arc<Image>>) -> bool {
        let Some(slot) = slot else { return false };
        if !matches!(slot, Self::Loading(current) if Arc::ptr_eq(current, request)) {
            return false;
        }
        *slot = Self::Ready(image);
        true
    }
}

pub struct Workspace {
    mochi: mochi::Mochi,
    mochi_speed: Option<Entity<gpui_component::slider::SliderState>>,
    mochi_scroll: ScrollHandle,
    mochi_lines: usize,
    discovery: discover::Discovery,
    direct_call: direct::State,
    auth: Auth,
    commands: UnboundedSender<Command>,
    data: Option<Arc<Snapshot>>,
    codes: HashMap<Id, String>,
    failed: Option<String>,
    link: Link,
    ping: Option<u64>,
    place: Place,
    rooms: HashMap<Id, Id>,
    saved: Saved,
    saver: Option<UnboundedSender<Saved>>,
    images: HashMap<String, Picture>,
    chats: HashMap<Id, Entity<Chat>>,
    results: Option<Entity<chat::About>>,
    dialog_call: bool,
    notices: notices::Notices,
    contacts: contacts::Contacts,
    filter: Entity<InputState>,
    resolving: HashMap<Id, contacts::Decision>,
    answered: Vec<(FriendRequest, contacts::Decision)>,
    answer_focus: FocusHandle,
    blocked_focus: FocusHandle,
    opening: Option<Id>,
    members: bool,
    notice: Option<String>,
    room_notice: Option<(String, Id)>,
    wide: bool,
    viewport_height: f32,
    sought: Option<(&'static str, Task<()>)>,
    fading: Option<(String, Task<()>)>,
    problem: Option<String>,
    working: bool,
    invite: Option<String>,
    settings: HashMap<Id, Entity<manage::Settings>>,
    personal: Option<Entity<personal::Personal>>,
    personal_page: Option<personal::Page>,
    personal_focus: FocusHandle,
    personal_scroll: ScrollHandle,
    ticket: u64,
    waiting: Vec<(u64, Waiting)>,
    main: FocusHandle,
    members_focus: FocusHandle,
    rail_scroll: ScrollHandle,
    side_scroll: ScrollHandle,
    page_scroll: ScrollHandle,
    people_scroll: ScrollHandle,
    voice: voice::Voice,
}

impl EventEmitter<Event> for Workspace {}

fn image_format(bytes: &[u8]) -> Option<ImageFormat> {
    match bytes {
        [0x89, b'P', b'N', b'G', ..] => Some(ImageFormat::Png),
        [0xff, 0xd8, 0xff, ..] => Some(ImageFormat::Jpeg),
        [
            b'R',
            b'I',
            b'F',
            b'F',
            _,
            _,
            _,
            _,
            b'W',
            b'E',
            b'B',
            b'P',
            ..,
        ] => Some(ImageFormat::Webp),
        [b'G', b'I', b'F', b'8', ..] => Some(ImageFormat::Gif),
        _ => None,
    }
}

impl Workspace {
    pub fn new(auth: Auth, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let this = cx.weak_entity();
        window.on_window_should_close(cx, move |w, cx| {
            this.update(cx, |s, cx| s.may_close(w, cx)).unwrap_or(true)
        });
        let (commands, mut updates) = sync::start(auth.clone());
        cx.spawn_in(window, async move |this, cx| {
            while let Some(update) = updates.recv().await {
                if this
                    .update_in(cx, |s, w, cx| s.receive(update, w, cx))
                    .is_err()
                {
                    return;
                }
            }
        })
        .detach();
        cx.on_focus_lost(window, |s, w, cx| {
            if !w.has_active_dialog(cx) && w.focused(cx).is_none() {
                s.focus(w, cx)
            }
        })
        .detach();
        let filter = cx.new(|cx| InputState::new(window, cx).placeholder("Lọc theo tên"));
        cx.observe(&filter, |_, _, cx| cx.notify()).detach();
        let voice = voice::Voice::new(auth.clone(), window, cx);
        Self {
            direct_call: Default::default(),
            mochi: Default::default(),
            mochi_speed: None,
            mochi_scroll: ScrollHandle::new(),
            mochi_lines: 0,
            auth,
            commands,
            data: None,
            codes: HashMap::new(),
            failed: None,
            link: Link::Ready,
            ping: None,
            discovery: Default::default(),
            place: Place::Home,
            rooms: HashMap::new(),
            saved: Saved::default(),
            saver: None,
            images: HashMap::new(),
            chats: HashMap::new(),
            results: None,
            dialog_call: false,
            notices: Default::default(),
            contacts: Default::default(),
            filter,
            resolving: HashMap::new(),
            answered: Vec::new(),
            answer_focus: cx.focus_handle().tab_stop(false),
            blocked_focus: cx.focus_handle().tab_stop(false),
            opening: None,
            members: false,
            notice: None,
            sought: None,
            room_notice: None,
            wide: true,
            viewport_height: 0.,
            fading: None,
            problem: None,
            working: false,
            invite: None,
            settings: HashMap::new(),
            personal: None,
            personal_page: None,
            personal_focus: cx.focus_handle().tab_stop(false),
            personal_scroll: ScrollHandle::new(),
            ticket: 0,
            waiting: Vec::new(),
            main: cx.focus_handle().tab_stop(false),
            members_focus: cx.focus_handle(),
            rail_scroll: ScrollHandle::new(),
            side_scroll: ScrollHandle::new(),
            page_scroll: ScrollHandle::new(),
            people_scroll: ScrollHandle::new(),
            voice,
        }
    }

    pub fn focus(&self, w: &mut Window, cx: &mut Context<Self>) {
        w.focus(
            if self.personal_page.is_some() {
                &self.personal_focus
            } else {
                &self.main
            },
            cx,
        )
    }

    fn rest(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if self.personal_page.is_none() {
            self.focus(w, cx);
            self.open_chat(w, cx);
        }
        cx.notify()
    }

    fn receive(&mut self, update: Update, w: &mut Window, cx: &mut Context<Self>) {
        match update {
            Update::Snapshot(data) => {
                self.load(data, w, cx);
                self.sync_direct(w, cx);
            }
            Update::Settled(ticket) => {
                let waiting = std::mem::take(&mut self.waiting);
                for (asked, then) in waiting {
                    if asked <= ticket {
                        then(self, w, cx)
                    } else {
                        self.waiting.push((asked, then))
                    }
                }
            }
            Update::Event(event) => {
                self.noticed(&event, cx);
                self.voice_event(&event, w, cx);
                for chat in self.chats.values().cloned().collect::<Vec<_>>() {
                    chat.update(cx, |chat, cx| chat.event(&event, w, cx))
                }
            }
            Update::Link(link) => {
                if link == Link::Ready {
                    self.load_notices(cx)
                }
                if link == Link::Ready && self.personal_page.is_some() {
                    self.retry_profile(w, cx);
                    self.problem = None
                }
                self.link = link
            }
            Update::Latency(ping) => self.ping = ping,
            Update::Failed(message) => self.failed = Some(message),
            Update::Expired => cx.emit(Event::Expired),
        }
        cx.notify()
    }

    fn load(&mut self, mut data: Arc<Snapshot>, w: &mut Window, cx: &mut Context<Self>) {
        if self.data.is_none() {
            self.interests(true, w, cx);
            self.load_notices(cx);
            let user = data.profile.user_id;
            let task = net::spawn(saved::read(user));
            cx.spawn_in(w, async move |this, cx| {
                let saved = task.await.unwrap_or_default();
                this.update_in(cx, |s, w, cx| {
                    let visited = std::mem::replace(&mut s.saved, saved).recent;
                    for id in visited.into_iter().rev() {
                        saved::visit(&mut s.saved.recent, id);
                    }
                    s.saver = Some(saved::writer(user));
                    s.name_people(w, cx);
                    cx.notify()
                })
                .ok();
            })
            .detach();
        }
        let before = self
            .data
            .as_ref()
            .zip(self.current())
            .and_then(|(old, id)| old.channel(id))
            .map(|channel| (channel.channel_id, channel.channel_name.clone()));
        let roles = self.data.iter().flat_map(|old| &old.channels);
        for old in roles.cloned().collect::<Vec<_>>() {
            if let Some(new) = data.channel(old.channel_id).filter(|c| c.role != old.role) {
                self.notice = Some(match new.role {
                    Role::Creator => format!("Bạn hiện là chủ kênh {}.", new.channel_name),
                    Role::Moderator => {
                        format!("Bạn hiện là điều hành viên của kênh {}.", new.channel_name)
                    }
                    Role::Member => {
                        format!("Bạn hiện là thành viên của kênh {}.", new.channel_name)
                    }
                })
            }
        }
        self.failed = None;
        self.codes = duplicate_codes(&data.channels);
        if Arc::make_mut(&mut data).name_people(&mut self.saved) {
            self.keep()
        }
        let previous = self.data.replace(data.clone());
        let lost = match self.place {
            Place::Discover | Place::Home => false,
            Place::Channel(id) => data.channel(id).is_none(),
            Place::Manage(id, _) => !data.channel(id).is_some_and(|data| data.role.manages()),
            Place::Room(id) => data.room(id).is_none(),
        };
        if lost {
            let parent = self
                .rooms
                .iter()
                .find(|(_, room)| self.place == Place::Room(**room))
                .map(|(channel, _)| *channel)
                .or(self.current())
                .filter(|channel| data.channel(*channel).is_some());
            self.notice = Some(match before {
                Some((id, name)) if data.channel(id).is_none() => {
                    format!("Bạn không còn truy cập được kênh {name}.")
                }
                _ if matches!(self.place, Place::Manage(..)) => {
                    "Bạn không còn quyền mở cài đặt kênh.".into()
                }
                _ => "Bạn không còn truy cập được phòng này.".into(),
            });
            self.go(parent.map_or(Place::Home, Place::Channel), w, cx);
        }
        if self.voice.call.lost_access(&data) {
            let old = self
                .voice
                .call
                .room()
                .and_then(|id| previous.as_ref()?.room(id));
            let name = old.map_or("", |room| room.room_name.as_str());
            let channel = old
                .and_then(|r| r.channel_id)
                .and_then(|id| data.channel(id));
            self.hang_up(w, cx);
            if !lost {
                let notice = format!(
                    "Đã ngắt cuộc gọi ở {name}. Không thể vào lại. Hãy hỏi chủ kênh về quyền truy cập."
                );
                self.room_notice = channel.map(|c| (notice.clone(), c.channel_id));
                self.notice = Some(notice);
            }
        }
        self.load_images(&data, cx);
        self.chats.retain(|room, _| data.room(*room).is_some());
        for chat in self.chats.values().cloned().collect::<Vec<_>>() {
            chat.update(cx, |chat, cx| chat.update_data(data.clone(), w, cx))
        }
        if let Some(code) = self.invite.take() {
            self.invited(code, w, cx)
        }
    }

    fn name_people(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some(data) = &mut self.data else { return };
        let met = Arc::make_mut(data).name_people(&mut self.saved);
        let data = data.clone();
        if met {
            self.keep()
        }
        for chat in self.chats.values().cloned().collect::<Vec<_>>() {
            chat.update(cx, |chat, cx| chat.update_data(data.clone(), w, cx))
        }
    }

    fn keep(&self) {
        if let Some(saver) = &self.saver {
            let _ = saver.send(self.saved.clone());
        }
    }

    fn load_images(&mut self, data: &Snapshot, cx: &mut Context<Self>) {
        let people = data
            .friends
            .iter()
            .chain([&data.profile])
            .chain(data.friend_requests.iter().map(|request| &request.user))
            .chain(
                data.channels
                    .iter()
                    .flat_map(|channel| channel.members.iter().map(|member| &member.person)),
            )
            .filter_map(|person| person.avatar_url.clone());
        let wanted: HashSet<String> = data
            .channels
            .iter()
            .filter_map(|channel| channel.icon_url.clone())
            .chain(people)
            .collect();
        let mut wanted = wanted;
        if self.place == Place::Discover {
            wanted.extend(self.discovery.images());
        }
        self.images.retain(|url, _| wanted.contains(url));
        for url in wanted {
            if self.images.contains_key(&url) {
                continue;
            }
            let request = Arc::new(());
            self.images
                .insert(url.clone(), Picture::Loading(request.clone()));
            let auth = self.auth.clone();
            let path = url.clone();
            let task = net::spawn(async move { auth.image(&path).await });
            cx.spawn(async move |this, cx| {
                let image = task.await.ok().and_then(Result::ok).and_then(|bytes| {
                    let format = image_format(&bytes)?;
                    Some(Arc::new(Image::from_bytes(format, bytes)))
                });
                this.update(cx, |s, cx| {
                    let failed = image.is_none();
                    if !Picture::finish(s.images.get_mut(&url), &request, image) {
                        return;
                    }
                    if failed {
                        s.images.remove(&url);
                    }
                    cx.notify()
                })
                .ok();
            })
            .detach();
        }
    }

    pub fn refresh(
        &mut self,
        then: impl FnOnce(&mut Self, &mut Window, &mut Context<Self>) + 'static,
    ) {
        self.ticket += 1;
        self.waiting.push((self.ticket, Box::new(then)));
        let _ = self.commands.send(Command::Refresh(self.ticket));
    }

    fn report(&mut self, fault: &Fault, cx: &mut Context<Self>) {
        if fault.status == 401 {
            cx.emit(Event::Expired)
        }
    }

    fn go(&mut self, place: Place, w: &mut Window, cx: &mut Context<Self>) {
        if self.place != place {
            self.results = None;
            self.page_scroll.set_offset(Default::default());
            self.answered.clear();
            self.filter
                .update(cx, |filter, cx| filter.set_value("", w, cx));
        }
        self.place = place;
        if !matches!(place, Place::Manage(..)) {
            self.forget_settings(cx)
        }
        if let Place::Room(room) = place
            && let Some(channel) = self.channel_of(room)
        {
            self.rooms.insert(channel, room);
        }
        if let Some(channel) = self.current() {
            let before = self.saved.recent.first() == Some(&channel);
            saved::visit(&mut self.saved.recent, channel);
            if !before {
                self.keep()
            }
        } else {
            self.members = false;
        }
        self.rest(w, cx)
    }

    fn open_chat(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let room = match (self.place, &self.data) {
            (Place::Room(id), Some(data)) => {
                data.room(id).filter(|room| room.kind != RoomKind::Voice)
            }
            _ => None,
        };
        let shown = room.map(|room| room.room_id);
        for (id, chat) in &self.chats {
            if Some(*id) != shown {
                chat.update(cx, |chat, _| chat.hide())
            }
        }
        let (Some(room), Some(data)) = (room, &self.data) else {
            return;
        };
        let chat = match self.chats.get(&room.room_id) {
            Some(chat) => chat.clone(),
            None => {
                let this = cx.weak_entity();
                let text = self.saved.drafts.get(&room.room_id).cloned();
                let chat = cx.new(|cx| {
                    let (auth, text) = (self.auth.clone(), text.unwrap_or_default());
                    let mut chat = Chat::new(this, auth, room, data.clone(), text, w, cx);
                    let waiting = self.saved.outbox.get(&room.room_id);
                    chat.restore(waiting.cloned().unwrap_or_default());
                    chat
                });
                self.chats.insert(room.room_id, chat.clone());
                chat
            }
        };
        chat.update(cx, |chat, cx| chat.show(self.notices.jumping, w, cx))
    }

    fn open(&mut self, place: Place, w: &mut Window, cx: &mut Context<Self>) {
        if let Place::Room(room) = place
            && self.dials(room)
        {
            return self.dial(room, w, cx);
        }
        self.opening = None;
        self.notice = match (self.place, place) {
            (Place::Manage(..), Place::Manage(..)) => None,
            (Place::Manage(id, _), _) if self.unsaved(id, cx) => {
                Some("Cài đặt kênh còn thay đổi chưa lưu. Mở lại cài đặt để lưu hoặc bỏ.".into())
            }
            _ => None,
        };
        self.go(place, w, cx)
    }

    fn channel_of(&self, room: Id) -> Option<Id> {
        self.data.as_ref()?.room(room)?.channel_id
    }

    fn current(&self) -> Option<Id> {
        match self.place {
            Place::Discover | Place::Home => None,
            Place::Channel(id) | Place::Manage(id, _) => Some(id),
            Place::Room(id) => self.channel_of(id),
        }
    }

    fn copy(&mut self, text: String, notice: &str, cx: &mut Context<Self>) {
        // GPUI's Windows clipboard write returns no status, even when another app holds it.
        cx.write_to_clipboard(ClipboardItem::new_string(text.clone()));
        let copied = cx.read_from_clipboard().and_then(|item| item.text());
        self.notice = Some(if copied.as_deref() == Some(text.as_str()) {
            notice.into()
        } else {
            "Chưa sao chép được. Hãy thử lại.".into()
        });
        cx.notify()
    }

    fn toggle_members(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if !self.wide && self.showing_talk() {
            self.toggle_talk(w, cx);
        }
        self.results = None;
        self.members = !self.members;
        if self.members && self.showing_board() {
            self.voice.panel = false
        }
        w.focus(&self.members_focus, cx);
        cx.notify()
    }

    fn key_down(&mut self, e: &gpui::KeyDownEvent, w: &mut Window, cx: &mut Context<Self>) {
        if self.personal_page.is_some() {
            return;
        }
        let mods = e.keystroke.modifiers;
        let plain = !(mods.control || mods.alt || mods.shift || mods.platform);
        match e.keystroke.key.as_str() {
            "k" if mods.control && !mods.alt && !mods.shift => self.find(w, cx),
            "f" if mods.control
                && !mods.alt
                && !mods.shift
                && let Place::Room(room) = self.place
                && self.chats.contains_key(&room) =>
            {
                self.about(room, w, cx)
            }
            "f1" if plain => self.help(w, cx),
            "f6" if plain => self.rest(w, cx),
            "escape" if plain && self.notice.is_some() => {
                self.notice = None;
                cx.notify()
            }
            "escape" if plain && self.magnified() => self.shrink(w, cx),
            "escape" if plain && self.showing_talk() => self.toggle_talk(w, cx),
            "escape" if plain && self.results.is_some() && !w.has_active_dialog(cx) => {
                self.results = None;
                self.rest(w, cx)
            }
            "escape" if plain && self.members => self.toggle_members(w, cx),
            "escape" if plain && let Place::Manage(channel, _) = self.place => {
                self.open(Place::Channel(channel), w, cx)
            }
            _ => return,
        }
        cx.stop_propagation()
    }

    fn banner(&self, cx: &mut Context<Self>) -> Option<impl IntoElement> {
        let message = match self.link {
            Link::Ready => return None,
            Link::Reconnecting => "Mất kết nối. Đang kết nối lại…",
            Link::Down(Issue::Offline) => "Máy đang mất mạng. Ứng dụng tự kết nối lại khi có mạng.",
            Link::Down(Issue::Unreachable) => "Không liên lạc được máy chủ. Đang thử lại…",
            Link::Down(Issue::Unavailable) => "Máy chủ đang gặp sự cố. Đang thử lại…",
            Link::Down(Issue::Maintenance) => "Máy chủ đang bảo trì. Ứng dụng sẽ tự kết nối lại.",
            Link::Down(Issue::Configuration) => "Ứng dụng chưa được cấu hình đúng máy chủ.",
        };
        Some(
            row()
                .occlude()
                .absolute()
                .map(|d| match self.place {
                    Place::Home | Place::Discover => d.top(px(M)).right(px(HEADER + L)),
                    _ => d.top(px(HEADER + S)).right(px(L)),
                })
                .max_w(px(DIALOG))
                .rounded(px(BOX))
                .shadow_md()
                .justify_center()
                .gap(px(M))
                .px(px(L))
                .py(px(XS))
                .bg(rgb(INK))
                .text_color(rgb(PAPER))
                .child(
                    LiveRegion::new("link", message)
                        .assertive()
                        .text_size(px(LABEL)),
                )
                .child(
                    Button::new("reconnect")
                        .label("Thử ngay")
                        .h(px(MARK))
                        .on_click(cx.listener(|s, _, w, cx| {
                            let _ = s.commands.send(Command::Retry);
                            s.rest(w, cx)
                        })),
                ),
        )
    }

    fn loading(&self, cx: &mut Context<Self>) -> gpui::AnyElement {
        let page = col().size_full().items_center().justify_center().gap(px(M));
        match &self.failed {
            None => page
                .child(Spinner::new())
                .child(LiveRegion::new("loading", "Đang tải không gian của bạn…")),
            Some(message) => page
                .child(heading("Chưa tải được không gian của bạn", TITLE, 1))
                .child(
                    LiveRegion::new("failed", message.clone())
                        .assertive()
                        .text_color(rgb(DIM)),
                )
                .child(
                    row()
                        .gap(px(S))
                        .child(
                            Button::new("retry")
                                .primary()
                                .large()
                                .h(px(TARGET))
                                .label("Thử lại")
                                .on_click(cx.listener(|s, _, _, cx| {
                                    s.failed = None;
                                    let _ = s.commands.send(Command::Retry);
                                    cx.notify()
                                })),
                        )
                        .child(
                            Button::new("sign-out")
                                .large()
                                .h(px(TARGET))
                                .label("Đăng xuất")
                                .on_click(cx.listener(|_, _, _, cx| cx.emit(Event::SignOut))),
                        ),
                ),
        }
        .into_any_element()
    }

    fn toast(&mut self, cx: &mut Context<Self>) -> Option<Div> {
        let contact = self
            .room_notice
            .as_ref()
            .filter(|(text, _)| self.notice.as_ref() == Some(text))
            .and_then(|(_, id)| self.data.as_ref()?.channel(*id))
            .and_then(|channel| channel.members.iter().find(|m| m.role == Role::Creator))
            .map(|m| m.person.clone());
        let draft = self.notice.as_deref() == Some(DRAFT);
        let Some(notice) = self.notice.clone() else {
            self.fading = None;
            return None;
        };
        if self
            .fading
            .as_ref()
            .is_none_or(|(shown, _)| *shown != notice)
        {
            let fade = cx.spawn(async move |this, cx| {
                cx.background_executor().timer(FADE).await;
                this.update(cx, |s, cx| {
                    s.notice = None;
                    cx.notify()
                })
                .ok();
            });
            self.fading = Some((notice.clone(), fade));
        }
        Some(
            row()
                .flex_shrink_0()
                .py(px(XS))
                .px(px(M))
                .justify_center()
                .child(
                    row()
                        .w_full()
                        .max_w(px(DIALOG))
                        .occlude()
                        .gap(px(M))
                        .pl(px(L))
                        .pr(px(S))
                        .py(px(S))
                        .rounded(px(BOX))
                        .bg(rgb(INK))
                        .text_color(rgb(PAPER))
                        .child(
                            LiveRegion::new("notice", notice)
                                .flex_1()
                                .min_w_0()
                                .text_size(px(LABEL)),
                        )
                        .when_some(contact, |d, person| {
                            d.child(
                                Button::new("show-owner")
                                    .label("Xem chủ kênh")
                                    .tooltip(format!("Xem hồ sơ {}", person.full_name))
                                    .h(px(MARK))
                                    .on_click(cx.listener(move |s, _, w, cx| {
                                        s.notice = None;
                                        s.profile(person.clone(), w, cx)
                                    })),
                            )
                        })
                        .when(draft, |d| {
                            d.child(
                                Button::new("reopen-settings")
                                    .label("Mở lại")
                                    .accessibility_label("Mở lại hồ sơ để lưu hoặc bỏ thay đổi")
                                    .h(px(MARK))
                                    .on_click(cx.listener(|s, _, w, cx| {
                                        s.personalize(personal::Page::Profile, w, cx)
                                    })),
                            )
                        })
                        .child(
                            Button::new("close-notice")
                                .size(px(AIR))
                                .p_0()
                                .tooltip("Đóng thông báo")
                                .accessibility_label("Đóng thông báo")
                                .child(parts::icon(gpui_kit_assets::IconName::X))
                                .on_click(cx.listener(|s, _, w, cx| {
                                    s.notice = None;
                                    s.rest(w, cx)
                                })),
                        ),
                ),
        )
    }
}

const DRAFT: &str = "Hồ sơ còn thay đổi chưa lưu.";

impl Workspace {
    fn pending(&self, room: Id) -> Option<&'static str> {
        let held = self.saved.outbox.get(&room);
        if held.is_some_and(|items| items.iter().any(unsent)) {
            return Some("Chưa gửi");
        }
        let draft = self.saved.drafts.contains_key(&room);
        (draft && self.place != Place::Room(room)).then_some("Nháp")
    }
}

fn unread(data: &Snapshot, channel: Id) -> u32 {
    data.rooms
        .iter()
        .filter(|room| room.channel_id == Some(channel))
        .map(|room| room.unread_count)
        .sum()
}

fn count(unread: u32) -> String {
    if unread > 99 {
        "99+".into()
    } else {
        unread.to_string()
    }
}

fn rooms_in(data: &Snapshot, channel: Id, kind: RoomKind) -> impl Iterator<Item = &Room> {
    data.rooms
        .iter()
        .filter(move |room| room.channel_id == Some(channel) && room.kind == kind)
}

fn talking(data: &Snapshot, room: Id) -> impl Iterator<Item = &Person> {
    data.voice_states
        .iter()
        .filter(move |state| state.room_id == room && state.state == "CONNECTED")
        .filter_map(|state| data.person(state.user_id))
}

impl Render for Workspace {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let wide = window.viewport_size().width >= px(WIDE);
        self.wide = wide;
        self.viewport_height = window.viewport_size().height.into();
        let mut toast = self.toast(cx);
        let settings = self
            .personal_page
            .map(|page| self.settings_dialog(page, toast.take(), window, cx));
        let controls = if settings.is_none() {
            self.controls(window.has_active_dialog(cx) && self.dialog_call, cx)
        } else {
            None
        };
        let call_notice = if self
            .room_notice
            .as_ref()
            .is_some_and(|(message, _)| self.notice.as_ref() == Some(message))
        {
            toast.take()
        } else {
            None
        };
        let room_toast = match self.place {
            Place::Room(id)
                if self
                    .data
                    .as_ref()
                    .and_then(|data| data.room(id))
                    .is_some_and(|r| r.kind != RoomKind::Voice) =>
            {
                toast.take()
            }
            _ => None,
        };
        self.hide_films(cx);
        let results = self
            .results
            .clone()
            .filter(|view| view.read(cx).visible(self.place, cx));
        let (results, suggestions) = match results {
            Some(view) if !view.read(cx).docked() => (None, Some(chat::About::suggestions(view, window, cx))),
            other => (other, None),
        };
        let navigation = wide || results.is_none();
        let members = results.is_none() && self.members && !matches!(self.place, Place::Manage(..));
        let body = match self.data.clone() {
            None => self.loading(cx),
            Some(_) if self.magnified() => col()
                .size_full()
                .track_focus(&self.main)
                .children(self.watched_share(cx))
                .children(self.trouble_line(cx))
                .children(controls)
                .into_any_element(),
            Some(data) => {
                let channel = self.current().and_then(|id| data.channel(id));
                row()
                    .size_full()
                    .items_stretch()
                    .child(self.rail(&data, window, cx))
                    .child(
                        col()
                            .flex_1()
                            .min_w_0()
                            .h_full()
                            .child(
                                row()
                                    .flex_1()
                                    .min_h_0()
                                    .w_full()
                                    .items_stretch()
                                    .when(navigation && self.direct(&data), |d| {
                                        d.child(self.contacts_bar(&data, cx))
                                    })
                                    .when_some(
                                        channel.filter(|_| {
                                            navigation && (wide || members
                                                || !(self.showing_talk() || self.showing_board()))
                                        }),
                                        |d, channel| {
                                            d.child(if members && !wide {
                                                self.people(&data, channel, true, cx)
                                                    .into_any_element()
                                            } else {
                                                self.sidebar(&data, channel, cx).into_any_element()
                                            })
                                        },
                                    )
                                    .child(
                                        col()
                                            .flex_1()
                                            .min_w_0()
                                            .h_full()
                                            .relative()
                                            .track_focus(&self.main)
                                            .flex()
                                            .flex_col()
                                            .child(
                                                div().flex_1().min_h_0().child(
                                                    self.page(&data, channel, room_toast, window, cx),
                                                ),
                                            )
                                            .children(call_notice)
                                            .when(
                                                !(window.has_active_dialog(cx) && self.dialog_call),
                                                |d| d.children(self.call_bar(&data, cx)),
                                            )
                                            .children(toast.map(|toast| {
                                                let low = self.link != Link::Ready
                                                    || matches!(
                                                        self.place,
                                                        Place::Home | Place::Discover | Place::Channel(_)
                                                    );
                                                toast.absolute().left_0().w_full().map(
                                                    |d| match low {
                                                        true => d.bottom(px(S)),
                                                        false => d.top(px(HEADER)),
                                                    },
                                                )
                                            })),
                                    )
                                    .when_some(
                                        channel.filter(|_| members && wide),
                                        |d, channel| {
                                            d.child(self.people(&data, channel, false, cx))
                                        },
                                    ),
                            )
                            .children(self.board_invite(cx))
                            .children(controls),
                    )
                    .into_any_element()
            }
        };
        let overlays = col()
            .size_full()
            .children(self.banner(cx))
            .children(self.direct_banner(cx))
            .when(self.data.is_some() && settings.is_none(), |d| {
                d.children(self.mochi_overlay(window, cx))
            })
            .children(suggestions)
            .children(settings);
        div()
            .id("workspace")
            .on_key_down(cx.listener(Self::key_down))
            .relative()
            .size_full()
            .font_family(FONT)
            .bg(rgb(PAPER))
            .text_color(rgb(INK))
            .text_size(px(BODY))
            .child(div().absolute().inset_0().child(body))
            .child(div().absolute().inset_0().child(overlays))
    }
}

impl Workspace {
    fn page(
        &self,
        data: &Arc<Snapshot>,
        channel: Option<&Channel>,
        toast: Option<Div>,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> gpui::AnyElement {
        match (self.place, channel) {
            (Place::Discover, _) => self.discovery_page(window, cx).into_any_element(),
            (Place::Channel(_), Some(channel)) => {
                self.overview(data, channel, cx).into_any_element()
            }
            (Place::Manage(_, section), Some(channel)) => self
                .manage_page(data, channel, section, cx)
                .into_any_element(),
            (Place::Room(id), _) if data.room(id).is_some() => self
                .room(data, data.room(id).unwrap(), toast, cx)
                .into_any_element(),
            _ => self.home(data, cx).into_any_element(),
        }
    }
}

#[test]
fn revoked_image_cannot_replace_a_new_grant() {
    let old = Arc::new(());
    let new = Arc::new(());
    let image = Arc::new(Image::from_bytes(ImageFormat::Png, vec![1]));
    let mut slots = HashMap::from([("avatar", Picture::Loading(old.clone()))]);
    slots.clear();
    assert!(!Picture::finish(
        slots.get_mut("avatar"),
        &old,
        Some(image.clone())
    ));
    assert!(slots.is_empty());
    slots.insert("avatar", Picture::Loading(new.clone()));
    assert!(!Picture::finish(
        slots.get_mut("avatar"),
        &old,
        Some(image.clone())
    ));
    assert!(slots["avatar"].image().is_none());
    assert!(Picture::finish(
        slots.get_mut("avatar"),
        &new,
        Some(image.clone())
    ));
    assert!(!Picture::finish(slots.get_mut("avatar"), &old, None));
    assert!(Arc::ptr_eq(&slots["avatar"].image().unwrap(), &image));
}

#[test]
fn images_are_recognised_by_their_bytes() {
    assert_eq!(image_format(b"\x89PNG\r\n"), Some(ImageFormat::Png));
    assert_eq!(image_format(b"RIFF0000WEBPVP8 "), Some(ImageFormat::Webp));
    assert_eq!(image_format(b"<svg>"), None);
    assert_eq!(count(99), "99");
    assert_eq!(count(120), "99+");
}

#[cfg(all(test, feature = "qa"))]
thread_local! {
    static ROWS_DRAWN: std::cell::RefCell<Vec<usize>> = const { std::cell::RefCell::new(Vec::new()) };
}
