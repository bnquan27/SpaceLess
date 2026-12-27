mod about;
mod composer;
pub(super) mod forward;
mod link;
pub(super) mod outbox;
mod plan;
mod player;
mod reactions;
mod row;

use std::{
    cell::RefCell,
    collections::{HashMap, HashSet},
    path::PathBuf,
    rc::Rc,
    sync::Arc,
};

use axum::http::Method;
use futures_util::future::join_all;
use gpui::{
    Bounds, Context, Entity, ExternalPaths, FocusHandle, Focusable, FollowMode, KeyDownEvent,
    ListAlignment, ListState, PathPromptOptions, Pixels, Render, WeakEntity, Window, div, list,
    prelude::*, px,
};
use gpui_base::actions::SelectDown;
use gpui_component::{
    Sizable, WindowExt,
    button::{Button, ButtonVariants},
    input::{InputEvent, TextareaState},
    live_region::LiveRegion,
    menu::ShowContextMenu,
    scroll::ScrollableElement,
    spinner::Spinner,
};
use gpui_kit_assets::IconName;
use serde_json::{Value, json};

use super::{Workspace, parts::*};
use crate::{
    clock,
    design::*,
    markup,
    model::{Event, Id, Person, Room, Snapshot},
    net::{
        self,
        auth::Auth,
        files::{self, Attached, Destination},
        workspace::Fault,
    },
    thread::{Attachment, Message, Page, Quote, Thread, day_name},
};
use link::Preview;
pub use outbox::{Outgoing, unsent};
use plan::{Key, Row, Source};

const NEAR_TOP: usize = 8;
const KEPT: usize = 50;

enum Stage {
    Loading,
    Ready,
    Failed(String),
}

enum Older {
    Idle,
    Loading,
    Failed,
}

enum Mode {
    Write,
    Reply(Quote),
    Edit { id: Id, before: String },
}

pub struct Chat {
    workspace: WeakEntity<Workspace>,
    auth: Auth,
    room: Id,
    data: Arc<Snapshot>,
    thread: Thread,
    stage: Stage,
    older: Older,
    asked: u64,
    requesting: bool,
    waiting: Vec<Outgoing>,
    delivering: bool,
    rows: Vec<Row>,
    list: ListState,
    drawn: Rc<RefCell<Vec<(usize, Bounds<Pixels>)>>>,
    visible: bool,
    mark: Option<Id>,
    unseen: bool,
    marking: Option<Id>,
    heard: String,
    draft: Entity<TextareaState>,
    emoji_open: bool,
    emoji_page: usize,
    emoji_focus: [FocusHandle; composer::EMOJI.len()],
    mode: Mode,
    search: Option<about::Search>,
    highlight: Option<(Id, std::time::Instant)>,
    history_focus: FocusHandle,
    files: Vec<Attached>,
    problem: Option<String>,
    deletion: Option<(String, gpui::Task<()>)>,
    saving: bool,
    storing: Option<Id>,
    reacting: HashSet<Id>,
    previews: HashMap<String, Option<Preview>>,
    hover: Option<Key>,
    cursor: Option<Key>,
    reading: FocusHandle,
    retry_focus: FocusHandle,
    goal: Option<(Goal, bool)>,
    pictures: HashMap<Id, super::Picture>,
    pending_movies: HashMap<(String, usize), Arc<gpui::Image>>,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Goal {
    After(Id),
    RestoreReader(Id),
    Message(Id),
    Start,
}

impl Goal {
    fn within(self, items: &[Message]) -> bool {
        match self {
            Self::After(mark) => {
                items.first().is_some_and(|item| item.room_sequence <= mark)
                    && items.last().is_some_and(|item| item.room_sequence > mark)
            }
            Self::RestoreReader(id) | Self::Message(id) => {
                items.iter().any(|item| item.message_id == id)
            }
            Self::Start => false,
        }
    }
}

fn history_path(room: Id, goal: Option<Goal>) -> String {
    let query = match goal {
        Some(Goal::Message(id) | Goal::RestoreReader(id)) => {
            format!("around_message_id={id}&limit=100")
        }
        Some(Goal::After(mark)) => format!("around_sequence={mark}&limit=100"),
        Some(Goal::Start) => "around_sequence=0&limit=100".into(),
        None => "limit=50".into(),
    };
    format!("rooms/{room}/messages?{query}")
}

#[test]
fn distant_messages_use_their_id_without_walking_the_tail() {
    assert_eq!(
        history_path(Id(3), Some(Goal::Message(Id(100023)))),
        "rooms/3/messages?around_message_id=100023&limit=100"
    );
    assert_eq!(history_path(Id(3), None), "rooms/3/messages?limit=50");
}

fn reaction_context(content: &str, sequence: Id) -> String {
    let text = content.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.is_empty() {
        return format!("Tin #{sequence}");
    }
    let mut chars = text.chars();
    let mut excerpt: String = chars.by_ref().take(32).collect();
    if chars.next().is_some() {
        excerpt.push('…');
    }
    format!("“{excerpt}”")
}

#[test]
fn inline_reactions_identify_the_message() {
    let rich = markup::Rich::parse("**Chào**\nAn");
    assert_eq!(reaction_context(&rich.text, Id(5)), "“Chào An”");
    assert_eq!(reaction_context("", Id(5)), "Tin #5");
    assert!(reaction_context(&"a".repeat(60), Id(1)).ends_with("…”"));
}

fn previous_excerpt(target: Id, previous: Id, text: &str) -> Option<String> {
    if previous.0.checked_add(1) != Some(target.0) {
        return None;
    }
    let visible = markup::visible(text);
    let mut chars = visible.trim().chars();
    let mut excerpt: String = chars.by_ref().take(60).collect();
    if chars.next().is_some() {
        excerpt.push('…');
    }
    (!excerpt.is_empty()).then(|| format!("Ngay trước đó · “{excerpt}”"))
}

#[test]
fn deletion_context_shows_only_an_adjacent_message() {
    assert_eq!(
        previous_excerpt(Id(7), Id(6), "bài 4"),
        Some("Ngay trước đó · “bài 4”".to_owned())
    );
    assert_eq!(previous_excerpt(Id(7), Id(5), "bài 3"), None);
    assert_eq!(previous_excerpt(Id(7), Id(6), ""), None);
}

impl Chat {
    pub fn restyle(&mut self, cx: &mut Context<Self>) {
        self.list.remeasure();
        self.draft.update(cx, |draft, cx| {
            draft.set_spell_checker(crate::spelling::checker(), cx)
        });
        cx.notify()
    }

    pub fn new(
        workspace: WeakEntity<Workspace>,
        auth: Auth,
        room: &Room,
        data: Arc<Snapshot>,
        text: String,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let end = text.len();
        let draft = cx.new(|cx| {
            let mut draft = TextareaState::new(w, cx)
                .auto_grow(1, 6)
                .submit_on_enter(true)
                .placeholder(Self::hint(room, &data))
                .default_value(text);
            draft.set_spell_checker(crate::spelling::checker(), cx);
            draft.set_selected_range(end..end, cx);
            draft
        });
        cx.subscribe_in(&draft, w, |s, _, e: &InputEvent, w, cx| {
            match e {
                InputEvent::PressEnter { shift: false, .. } => s.submit(w, cx),
                InputEvent::Change => s.keep_draft(cx),
                _ => {}
            }
            cx.notify()
        })
        .detach();
        cx.observe_window_activation(w, |s, w, cx| s.seen(w, cx))
            .detach();
        let list = ListState::new(0, ListAlignment::Bottom, px(400.));
        list.set_follow_mode(FollowMode::Tail);
        let this = cx.weak_entity();
        list.set_scroll_handler(move |_, w, cx| {
            let this = this.clone();
            w.defer(cx, move |w, cx| {
                this.update(cx, |s, cx| s.scrolled(w, cx)).ok();
            });
        });
        Self {
            workspace,
            auth,
            room: room.room_id,
            data,
            thread: Thread::default(),
            stage: Stage::Loading,
            older: Older::Idle,
            asked: 0,
            requesting: false,
            waiting: Vec::new(),
            delivering: false,
            rows: Vec::new(),
            list,
            drawn: Rc::default(),
            visible: false,
            mark: None,
            unseen: false,
            marking: None,
            heard: String::new(),
            draft,
            mode: Mode::Write,
            search: None,
            highlight: None,
            history_focus: cx.focus_handle().tab_stop(false),
            files: Vec::new(),
            problem: None,
            deletion: None,
            saving: false,
            storing: None,
            reacting: HashSet::new(),
            emoji_open: false,
            emoji_page: 0,
            emoji_focus: std::array::from_fn(|_| cx.focus_handle()),
            previews: HashMap::new(),
            hover: None,
            cursor: None,
            reading: cx.focus_handle(),
            retry_focus: cx.focus_handle(),
            goal: None,
            pictures: HashMap::new(),
            pending_movies: HashMap::new(),
        }
    }

    fn me(&self) -> Id {
        self.data.profile.user_id
    }

    fn conversation(&self) -> String {
        self.info()
            .map(|room| match self.data.dm_peer(room) {
                Some(person) => format!("cuộc trò chuyện với {}", person.full_name),
                None => room.room_name.clone(),
            })
            .unwrap_or_default()
    }

    fn info(&self) -> Option<&Room> {
        self.data.room(self.room)
    }

    pub fn writable(&self) -> bool {
        self.info().is_some_and(|room| !room.is_read_only)
    }

    pub fn mentionable(&self) -> bool {
        let shared = self.info().is_some_and(|room| room.channel_id.is_some());
        shared && self.writable()
    }

    fn moderates(&self) -> bool {
        self.info()
            .and_then(|room| self.data.channel(room.channel_id?))
            .is_some_and(|channel| channel.role.manages())
    }

    fn person(&self, id: Id) -> Person {
        self.data.person(id).cloned().unwrap_or_else(|| Person {
            full_name: "Thành viên cũ".into(),
            ..Person::stranger(id)
        })
    }

    fn closed(&self) -> &'static str {
        match self.info().and_then(|room| self.data.dm_peer(room)) {
            Some(person) if self.data.blocks.contains(&person.user_id) => {
                "Chỉ đọc. Bạn đang chặn người này."
            }
            Some(_) => "Chỉ đọc. Hai bạn cần kết bạn lại để nhắn tiếp.",
            None => "Bạn chỉ có quyền đọc phòng này.",
        }
    }

    fn show_person(&self, person: Person, w: &mut Window, cx: &mut Context<Self>) {
        self.workspace
            .update(cx, |s, cx| s.profile(person, w, cx))
            .ok();
    }

    fn sender(&mut self, id: Id, w: &mut Window, cx: &mut Context<Self>) {
        if let Some(item) = self.thread.find(id) {
            self.show_person(self.person(item.sender_id), w, cx)
        }
    }

    fn hint(room: &Room, data: &Snapshot) -> String {
        match data.dm_peer(room) {
            Some(person) => format!("Nhắn tin cho {}", person.full_name),
            None => format!("Nhắn tin trong phòng {}", room.room_name),
        }
    }

    fn tell(&self, run: impl FnOnce(&mut Workspace, &mut Context<Workspace>), cx: &mut gpui::App) {
        self.workspace
            .update(cx, |s, cx| {
                run(s, cx);
                cx.notify()
            })
            .ok();
    }

    fn report(&self, fault: &Fault, cx: &mut Context<Self>) {
        self.tell(|s, cx| s.report(fault, cx), cx)
    }

    fn write(&self, w: &mut Window, cx: &mut Context<Self>) {
        self.draft.update(cx, |draft, cx| draft.focus(w, cx))
    }

    pub fn show(&mut self, jumping: bool, w: &mut Window, cx: &mut Context<Self>) {
        if !self.visible {
            self.visible = true;
            self.mark = self
                .info()
                .filter(|room| room.unread_count > 0)
                .map(|room| room.last_read_sequence);
            self.arrange();
            if jumping {
                return;
            }
            if let Some(mark) = self.mark {
                self.list.pause_following_tail();
                self.seek(Goal::After(mark), w, cx)
            } else {
                self.end(w, cx);
                if self.asked == 0 {
                    self.load(w, cx)
                }
            }
        }
        match self.writable() {
            true => self.write(w, cx),
            false => w.focus(&self.reading, cx),
        }
    }

    pub fn hide(&mut self) {
        if self.visible {
            self.visible = false;
            self.emoji_open = false;
            self.mark = None;
            self.hover = None;
            self.goal = None;
            self.highlight = None;
            self.pictures.clear();
            self.pending_movies.clear();
            self.thread.trim(KEPT);
            self.arrange()
        }
    }

    pub fn update_data(&mut self, data: Arc<Snapshot>, w: &mut Window, cx: &mut Context<Self>) {
        self.data = data;
        if let Some(hint) = self.info().map(|room| Self::hint(room, &self.data)) {
            self.draft
                .update(cx, |draft, cx| draft.set_placeholder(hint, w, cx))
        }
        match self.stage {
            Stage::Failed(_) => self.load(w, cx),
            _ => self.catch_up(w, cx),
        }
        cx.notify()
    }

    fn catch_up(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let behind = self.data.revision(self.room) > self.thread.revision;
        if behind && !self.requesting && matches!(self.stage, Stage::Ready) {
            self.load(w, cx)
        }
    }

    pub fn seek(&mut self, goal: Goal, w: &mut Window, cx: &mut Context<Self>) {
        self.highlight = None;
        if matches!(goal, Goal::Message(_)) {
            self.cursor = None;
            if self.writable() {
                self.write(w, cx);
            } else {
                w.focus(&self.history_focus, cx);
            }
        }
        self.goal = Some((goal, false));
        self.aim(w, cx)
    }

    fn aim(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some((goal, asked)) = self.goal else {
            return;
        };
        if self.asked == 0 {
            return self.load(w, cx);
        }
        if self.requesting || !matches!(self.stage, Stage::Ready) {
            return;
        }
        let items = &self.thread.items;
        if !asked && (self.thread.more || self.thread.newer.is_some()) && !goal.within(items) {
            return self.load(w, cx);
        }
        self.goal = None;
        let found = match goal {
            Goal::After(mark) => items.iter().position(|item| item.room_sequence > mark),
            Goal::RestoreReader(id) | Goal::Message(id) => {
                items.iter().position(|item| item.message_id == id)
            }
            Goal::Start => (!items.is_empty()).then_some(0),
        };
        let Some(at) = found else {
            if matches!(goal, Goal::After(_)) {
                self.end(w, cx)
            }
            if matches!(goal, Goal::RestoreReader(_) | Goal::Message(_)) {
                self.tell(
                    |s, _| s.notice = Some("Không tìm thấy tin nhắn này trong phòng.".into()),
                    cx,
                )
            }
            return;
        };
        let read =
            !matches!(goal, Goal::Message(_)) && goal != Goal::After(self.mark.unwrap_or_default());
        self.list.pause_following_tail();
        self.list.scroll_to(gpui::ListOffset {
            item_ix: at.saturating_sub(read as usize),
            offset_in_item: px(0.),
        });
        if let Goal::Message(id) = goal {
            self.highlight = Some((id, std::time::Instant::now()));
        } else if read {
            self.cursor = self.rows.get(at).map(|row| row.key.clone());
            w.focus(&self.reading, cx)
        }
        let this = cx.weak_entity();
        w.on_next_frame(move |w, _| {
            w.on_next_frame(move |w, cx| {
                this.update(cx, |s, cx| {
                    if s.at_end() {
                        s.list.set_follow_mode(FollowMode::Tail);
                        s.seen(w, cx);
                        cx.notify()
                    }
                })
                .ok();
            })
        });
        cx.notify()
    }

    fn load(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.asked += 1;
        self.requesting = true;
        self.older = Older::Idle;
        self.thread.begin();
        let asked = self.asked;
        let first = !matches!(self.stage, Stage::Ready);
        if first {
            self.stage = Stage::Loading
        }
        let offset = self.list.logical_scroll_top();
        let place = (!first && self.goal.is_none() && !self.list.is_following_tail())
            .then(|| self.thread.items.get(offset.item_ix))
            .flatten()
            .map(|item| item.room_sequence);
        let goal = self.goal.map(|(goal, _)| goal).or(place.map(Goal::After));
        if let Some((_, asked)) = &mut self.goal {
            *asked = true;
        }
        let path = history_path(self.room, goal);
        let auth = self.auth.clone();
        let task = net::spawn(async move { auth.call::<Page>(Method::GET, &path, None).await });
        cx.notify();
        cx.spawn_in(w, async move |this, cx| {
            let result = task.await.unwrap_or_else(|_| Err(Fault::network()));
            this.update_in(cx, |s, w, cx| {
                if s.asked != asked {
                    return;
                }
                s.requesting = false;
                match result {
                    Ok(page) => {
                        let before = s.thread.last;
                        s.thread.refresh(vec![page]);
                        if s.thread.newer.is_some() {
                            s.list.set_follow_mode(FollowMode::Normal);
                        }
                        s.stage = Stage::Ready;
                        if !first {
                            s.mark_new(before, w)
                        }
                        s.forget_sent();
                        s.arrange();
                        if let Some(sequence) = place
                            && s.goal.is_none()
                            && !s.list.is_following_tail()
                        {
                            let item_ix = s
                                .thread
                                .items
                                .partition_point(|item| item.room_sequence < sequence);
                            s.list.scroll_to(gpui::ListOffset { item_ix, ..offset });
                        }
                        s.aim(w, cx);
                        s.seen(w, cx);
                        s.catch_up(w, cx)
                    }
                    Err(fault) => {
                        if first {
                            s.stage = Stage::Failed(fault.message.clone())
                        }
                        s.report(&fault, cx)
                    }
                }
                cx.notify()
            })
            .ok();
        })
        .detach();
    }

    fn load_older(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if self.thread.more
            && let Some(oldest) = self.thread.items.first()
        {
            self.extend_history(oldest.room_sequence, false, w, cx);
        }
    }

    fn extend_history(
        &mut self,
        cursor: Id,
        forward: bool,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.requesting || !matches!(self.stage, Stage::Ready) {
            return;
        }
        self.asked += 1;
        self.requesting = true;
        if !forward {
            self.older = Older::Loading;
        }
        self.thread.begin();
        let asked = self.asked;
        let auth = self.auth.clone();
        let direction = if forward { "after" } else { "before" };
        let path = format!(
            "rooms/{}/messages?{direction}_sequence={cursor}&limit=50",
            self.room
        );
        let task = net::spawn(async move { auth.call::<Page>(Method::GET, &path, None).await });
        cx.notify();
        cx.spawn_in(w, async move |this, cx| {
            let result = task.await.unwrap_or_else(|_| Err(Fault::network()));
            this.update_in(cx, |s, w, cx| {
                if s.asked != asked {
                    return;
                }
                s.requesting = false;
                match result {
                    Ok(page) => {
                        s.older = Older::Idle;
                        if forward {
                            s.thread.append_newer(page);
                        } else {
                            s.thread.older(page);
                        }
                        s.arrange();
                        s.aim(w, cx)
                    }
                    Err(fault) => {
                        if !forward {
                            s.older = Older::Failed;
                        }
                        s.report(&fault, cx)
                    }
                }
                s.catch_up(w, cx);
                cx.notify()
            })
            .ok();
        })
        .detach();
    }

    pub fn event(&mut self, event: &Event, w: &mut Window, cx: &mut Context<Self>) {
        if event.stream != format!("room:{}", self.room) {
            return;
        }
        let before = self.thread.last;
        self.thread.apply(event);
        if let Some((_, sequence)) = self.thread.partial(event) {
            self.renew(sequence, cx)
        }
        if self.thread.last > before && self.thread.newer.is_some() {
            self.unseen = true;
        } else if self.thread.last > before {
            self.mark_new(before, w);
            if let Some(item) = self.thread.items.last().filter(|_| self.visible)
                && item.sender_id != self.me()
            {
                let name = self.person(item.sender_id).full_name;
                self.heard = match item.content.is_empty() {
                    true => format!("{name} đã gửi một tin không có chữ"),
                    false => format!("{name}: {}", markup::visible(&item.content)),
                };
            }
        }
        self.forget_sent();
        self.arrange();
        self.seen(w, cx);
        cx.notify()
    }

    fn renew(&mut self, sequence: Id, cx: &mut Context<Self>) {
        let auth = self.auth.clone();
        let after = Id(sequence.0 - 1);
        let path = format!(
            "rooms/{}/messages?after_sequence={after}&limit=1",
            self.room
        );
        let task = net::spawn(async move { auth.call::<Page>(Method::GET, &path, None).await });
        cx.spawn(async move |this, cx| {
            let result = task.await.unwrap_or_else(|_| Err(Fault::network()));
            this.update(cx, |s, cx| {
                match result {
                    Ok(page) => {
                        s.thread.renew(page);
                        s.arrange()
                    }
                    Err(fault) => s.report(&fault, cx),
                }
                cx.notify()
            })
            .ok();
        })
        .detach();
    }

    fn mark_new(&mut self, before: Id, w: &Window) {
        let me = self.me();
        let incoming = |item: &Message| item.room_sequence > before && item.sender_id != me;
        if !self.visible || !self.thread.items.iter().any(incoming) {
            return;
        }
        let following = self.list.is_following_tail();
        self.unseen |= !following;
        if self.mark.is_none() && !(following && w.is_window_active()) {
            self.mark = Some(before)
        }
    }

    fn scrolled(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let top = self.list.logical_scroll_top().item_ix;
        if let Some(cursor) = self.thread.newer
            && self
                .drawn
                .borrow()
                .iter()
                .any(|(ix, _)| *ix + NEAR_TOP >= self.thread.items.len())
        {
            self.extend_history(cursor, true, w, cx);
        } else if top < NEAR_TOP && !matches!(self.older, Older::Failed) {
            self.load_older(w, cx)
        }
        if self.reading.is_focused(w)
            && self
                .position()
                .is_some_and(|at| self.list.bounds_for_item(at).is_none())
        {
            self.cursor = self.rows.get(top).map(|row| row.key.clone());
        }
        if !self.list.is_following_tail() && self.at_end() && !self.rows.is_empty() {
            self.list.set_follow_mode(FollowMode::Tail);
        }
        self.seen(w, cx);
        cx.notify()
    }

    fn seen(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if !self.visible || self.thread.newer.is_some() || !self.list.is_following_tail() {
            return;
        }
        self.unseen = false;
        let (me, last) = (self.me(), self.thread.last);
        let read = self.thread.reads.get(&me).copied().unwrap_or_default();
        if !w.is_window_active()
            || !matches!(self.stage, Stage::Ready)
            || last <= read
            || self.marking.is_some_and(|marking| marking >= last)
        {
            return;
        }
        self.marking = Some(last);
        let auth = self.auth.clone();
        let path = format!("rooms/{}/read-state", self.room);
        let body = json!({ "last_read_sequence": last });
        let task =
            net::spawn(async move { auth.call::<Value>(Method::PUT, &path, Some(body)).await });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            this.update(cx, |s, cx| {
                if s.marking == Some(last) {
                    s.marking = None
                }
                match result {
                    Ok(Ok(_)) => s.thread.read(me, last),
                    Ok(Err(fault)) => s.report(&fault, cx),
                    Err(_) => {}
                }
            })
            .ok();
        })
        .detach();
    }

    fn end(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.list.set_follow_mode(FollowMode::Tail);
        self.cursor = None;
        let pending = self.goal.take().is_some();
        if self.thread.newer.is_some() || pending {
            self.load(w, cx);
            return;
        }
        self.seen(w, cx);
        cx.notify()
    }

    fn text(&self, cx: &gpui::App) -> String {
        self.draft.read(cx).value().to_string()
    }

    fn set_text(&self, text: &str, w: &mut Window, cx: &mut Context<Self>) {
        self.draft.update(cx, |draft, cx| {
            draft.set_value(text.to_owned(), w, cx);
            let end = text.len();
            draft.set_selected_range(end..end, cx);
            draft.focus(w, cx)
        })
    }

    fn keep_draft(&mut self, cx: &mut Context<Self>) {
        self.problem = None;
        if !matches!(self.mode, Mode::Edit { .. }) {
            let (room, text) = (self.room, self.text(cx));
            self.tell(|s, _| s.keep_draft(room, text), cx)
        }
    }

    fn submit(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let content = self.text(cx);
        if self.draft.read(cx).is_composing()
            || content.chars().count() > markup::LIMIT
            || !self.writable()
            || !matches!(self.stage, Stage::Ready)
        {
            return;
        }
        if let Mode::Edit { id, .. } = self.mode {
            return self.save_edit(id, content, w, cx);
        }
        let empty = markup::blank(&content);
        if empty && self.files.is_empty() {
            return;
        }
        let reply = match std::mem::replace(&mut self.mode, Mode::Write) {
            Mode::Reply(quote) => Some(quote),
            _ => None,
        };
        let files = std::mem::take(&mut self.files);
        let content = if empty { String::new() } else { content };
        let outgoing = Outgoing::new(content, files, reply);
        for (index, file) in outgoing
            .files
            .iter()
            .enumerate()
            .filter(|(_, f)| f.mime.starts_with("video/"))
        {
            let client = outgoing.client.clone();
            let path = file.path.clone();
            let mime = file.mime.clone();
            let size = file.size;
            let task = net::spawn(async move {
                let _permit = player::DECODERS.acquire().await.ok()?;
                tokio::task::spawn_blocking(move || {
                    use std::io::Read;
                    let mut bytes = Vec::new();
                    std::fs::File::open(path)
                        .ok()?
                        .take(size + 1)
                        .read_to_end(&mut bytes)
                        .ok()?;
                    if bytes.len() as u64 != size {
                        return None;
                    }
                    player::poster(&bytes, &mime)
                })
                .await
                .ok()
                .flatten()
            });
            cx.spawn(async move |this, cx| {
                if let Ok(Some(poster)) = task.await {
                    this.update(cx, |s, cx| {
                        if s.visible && s.waiting.iter().any(|item| item.client == client) {
                            s.pending_movies.insert((client, index), poster);
                            cx.notify();
                        }
                    })
                    .ok();
                }
            })
            .detach();
        }
        self.waiting.push(outgoing);
        self.mark = None;
        self.set_text("", w, cx);
        self.keep_draft(cx);
        self.arrange();
        self.end(w, cx);
        self.deliver(w, cx)
    }

    fn reply(&mut self, id: Id, w: &mut Window, cx: &mut Context<Self>) {
        let Some(item) = self.thread.find(id) else {
            return;
        };
        let quote = Quote {
            message_id: id,
            sender_name: self.person(item.sender_id).full_name,
            text: item.content.clone(),
            has_attachments: !item.attachments.is_empty(),
        };
        self.cancel(w, cx);
        self.mode = Mode::Reply(quote);
        cx.notify()
    }

    fn edit(&mut self, id: Id, w: &mut Window, cx: &mut Context<Self>) {
        let Some(content) = self.thread.find(id).map(|item| item.content.clone()) else {
            return;
        };
        self.cancel(w, cx);
        let before = self.text(cx);
        self.mode = Mode::Edit { id, before };
        self.set_text(&content, w, cx);
        cx.notify()
    }

    fn cancel(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.problem = None;
        match std::mem::replace(&mut self.mode, Mode::Write) {
            Mode::Edit { id, before } => {
                self.set_text(&before, w, cx);
                if self
                    .search
                    .as_ref()
                    .is_some_and(|s| s.id == id && s.index().is_some())
                    && self.visible
                {
                    self.seek(Goal::RestoreReader(id), w, cx)
                }
            }
            _ => self.write(w, cx),
        }
        cx.notify()
    }

    fn save_edit(&mut self, id: Id, content: String, w: &mut Window, cx: &mut Context<Self>) {
        let Some(item) = self.thread.find(id) else {
            return self.cancel(w, cx);
        };
        if item.content == content {
            return self.cancel(w, cx);
        }
        if self.saving || (markup::blank(&content) && item.attachments.is_empty()) {
            return;
        }
        self.saving = true;
        self.problem = None;
        let path = format!("rooms/{}/messages/{id}", self.room);
        let auth = self.auth.clone();
        let body = json!({ "content": content });
        let task =
            net::spawn(async move { auth.call::<Message>(Method::PATCH, &path, Some(body)).await });
        cx.notify();
        cx.spawn_in(w, async move |this, cx| {
            let result = task.await.unwrap_or_else(|_| Err(Fault::network()));
            this.update_in(cx, |s, w, cx| {
                s.saving = false;
                match result {
                    Ok(message) => {
                        s.thread.confirm(message);
                        s.arrange();
                        s.cancel(w, cx)
                    }
                    Err(fault) => {
                        s.report(&fault, cx);
                        s.problem = Some(fault.message)
                    }
                }
                cx.notify()
            })
            .ok();
        })
        .detach();
    }

    pub(super) fn recall_target(&self, number: Option<u64>) -> Result<Id, &'static str> {
        if !self.writable() || !self.visible {
            return Err("not_allowed");
        }
        if number.is_none() && self.thread.newer.is_some() {
            return Err("not_found");
        }
        self.thread
            .items
            .iter()
            .rev()
            .find(|item| {
                item.sender_id == self.me() && number.is_none_or(|n| item.room_sequence.0 == n)
            })
            .map(|item| item.message_id)
            .ok_or("not_found")
    }

    pub(super) fn delete(&mut self, id: Id, w: &mut Window, cx: &mut Context<Self>) {
        let Some(item) = self.thread.find(id) else {
            return;
        };
        let text: String = markup::visible(&item.content).chars().take(160).collect();
        let text = match text.trim() {
            "" if !item.attachments.is_empty() => "Tin có tệp đính kèm.".into(),
            "" => "Tin chuyển tiếp.".into(),
            text => format!("“{text}”"),
        };
        let room = self.room;
        let path = format!("rooms/{room}/messages/{id}");
        let deleted = format!(
            "Đã xóa tin #{} lúc {} với mọi người.",
            item.room_sequence,
            row::clock(item.time_created)
        );
        let run = move |s: &mut Workspace, w: &mut Window, cx: &mut Context<Workspace>| {
            let deleted = deleted.clone();
            let done = move |s: &mut Workspace, _, w: &mut Window, cx: &mut Context<Workspace>| {
                w.close_dialog(cx);
                if let Some(chat) = s.chats.get(&room).cloned() {
                    chat.update(cx, |chat, cx| {
                        let fade = cx.spawn(async move |this, cx| {
                            cx.background_executor()
                                .timer(std::time::Duration::from_secs(10))
                                .await;
                            this.update(cx, |s, cx| {
                                s.deletion = None;
                                cx.notify()
                            })
                            .ok();
                        });
                        chat.deletion = Some((deleted.clone(), fade));
                        chat.thread.remove(id);
                        chat.arrange();
                        if chat.visible && chat.writable() {
                            chat.cursor = None;
                            chat.write(w, cx);
                        }
                        cx.notify()
                    })
                }
            };
            s.call(Method::DELETE, path.clone(), None, w, cx, done)
        };
        let mut lines = vec![format!(
            "{} · {}",
            self.conversation(),
            row::clock(item.time_created)
        )];
        lines.push(format!("Tin cần xóa · {text}"));
        if self.thread.items.iter().any(|other| {
            other.message_id != id
                && markup::visible(&other.content)
                    .chars()
                    .take(160)
                    .eq(markup::visible(&item.content).chars().take(160))
        }) && let Some(context) = self
            .thread
            .items
            .iter()
            .rev()
            .find(|previous| previous.room_sequence < item.room_sequence)
            .and_then(|previous| {
                previous_excerpt(
                    item.room_sequence,
                    previous.room_sequence,
                    &previous.content,
                )
            })
        {
            lines.push(context);
        }
        lines.push("Tin sẽ bị xóa với mọi người và không thể khôi phục.".into());
        let key = self.rows.iter().find_map(|row| match row.source {
            Source::Sent(at) if self.thread.items[at].message_id == id => Some(row.key.clone()),
            _ => None,
        });
        if key.is_some() {
            self.cursor = key;
            w.focus(&self.reading, cx);
            cx.notify()
        }
        self.workspace
            .update(cx, |s, cx| {
                s.ask(
                    format!("Xóa tin #{}?", item.room_sequence),
                    lines,
                    "Xóa với mọi người",
                    run,
                    w,
                    cx,
                )
            })
            .ok();
    }

    fn react(&mut self, id: Id, emoji: String, cx: &mut Context<Self>) {
        let Some(item) = self.thread.find(id) else {
            return;
        };
        let mine = item.my_reaction.as_ref() == Some(&emoji);
        if !self.writable() || !self.reacting.insert(id) {
            return;
        }
        let path = format!("rooms/{}/messages/{id}/reactions/me", self.room);
        let auth = self.auth.clone();
        let task = net::spawn(async move {
            let (method, body) = match mine {
                true => (Method::DELETE, None),
                false => (Method::PUT, Some(json!({ "reaction_type": emoji }))),
            };
            auth.call::<Value>(method, &path, body).await
        });
        cx.spawn(async move |this, cx| {
            let result = task.await.unwrap_or_else(|_| Err(Fault::network()));
            this.update(cx, |s, cx| {
                s.reacting.remove(&id);
                if let Err(fault) = result {
                    s.report(&fault, cx);
                    s.tell(|s, _| s.notice = Some(fault.message), cx)
                }
                cx.notify()
            })
            .ok();
        })
        .detach();
    }

    fn choose_files(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let fixed = std::env::var_os("SPACELESS_QA_FILE").filter(|_| cfg!(feature = "qa"));
        if let Some(paths) = fixed {
            return self.attach(std::env::split_paths(&paths).collect(), w, cx);
        }
        let chosen = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: true,
            prompt: None,
        });
        cx.spawn_in(w, async move |this, cx| {
            if let Ok(Ok(Some(paths))) = chosen.await {
                this.update_in(cx, |s, w, cx| s.attach(paths, w, cx)).ok();
            }
        })
        .detach();
    }

    fn attach(&mut self, paths: Vec<PathBuf>, w: &mut Window, cx: &mut Context<Self>) {
        if !self.writable() || matches!(self.mode, Mode::Edit { .. }) {
            return;
        }
        let task = net::spawn(join_all(paths.into_iter().map(Attached::read)));
        cx.spawn_in(w, async move |this, cx| {
            let read = task.await.unwrap_or_default();
            this.update_in(cx, |s, w, cx| {
                let mut problems = Vec::new();
                let mut full = false;
                for file in read {
                    match file {
                        Ok(file) if s.files.iter().any(|known| known.path == file.path) => {}
                        Ok(_) if s.files.len() >= files::MOST => full = true,
                        Ok(file) => s.files.push(file),
                        Err(message) => problems.push(message),
                    }
                }
                if full {
                    problems.push("Mỗi tin gửi được tối đa 5 tệp.".into())
                }
                s.problem = (!problems.is_empty()).then(|| problems.join("\n"));
                s.write(w, cx);
                cx.notify()
            })
            .ok();
        })
        .detach();
    }

    fn save_file(
        &mut self,
        file: &Attachment,
        choose: bool,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.storing.is_some() {
            return;
        }
        let id = file.attachment_id;
        self.storing = Some(id);
        cx.notify();
        let name = files::safe_name(&file.file_name);
        let chosen = choose.then(|| {
            let folder = files::downloads().unwrap_or_default();
            cx.prompt_for_new_path(&folder, Some(&name))
        });
        let auth = self.auth.clone();
        cx.spawn_in(w, async move |this, cx| {
            let place = match chosen {
                None => Some(Destination::Downloads(name)),
                Some(chosen) => match chosen.await {
                    Ok(Ok(path)) => path.map(Destination::Chosen),
                    _ => None,
                },
            };
            let result = match place {
                None => None,
                Some(place) => Some(
                    net::spawn(async move { auth.save(id, place).await })
                        .await
                        .unwrap_or_else(|_| Err(Fault::network())),
                ),
            };
            this.update(cx, |s, cx| {
                s.storing = None;
                cx.notify();
                let notice = match result {
                    None => return,
                    Some(Ok(path)) => {
                        let name = path.file_name().unwrap_or_default().to_string_lossy();
                        match choose {
                            true => format!("Đã lưu {name}."),
                            false => format!("Đã lưu {name} vào Downloads."),
                        }
                    }
                    Some(Err(fault)) => {
                        s.report(&fault, cx);
                        format!("Chưa lưu được tệp. {}", fault.message)
                    }
                };
                s.tell(|s, _| s.notice = Some(notice), cx)
            })
            .ok();
        })
        .detach();
    }

    fn position(&self) -> Option<usize> {
        let last = self.rows.len().checked_sub(1)?;
        self.cursor
            .as_ref()
            .and_then(|key| self.rows.iter().position(|row| row.key == *key))
            .or(Some(last))
    }

    fn step(&mut self, to: usize, w: &mut Window, cx: &mut Context<Self>) {
        let Some(row) = self.rows.get(to) else { return };
        self.cursor = Some(row.key.clone());
        if to + 1 == self.rows.len() && self.thread.newer.is_none() {
            self.list.set_follow_mode(FollowMode::Tail)
        } else {
            self.list.pause_following_tail();
            self.list.scroll_to_reveal_item(to);
        }
        w.focus(&self.reading, cx);
        self.scrolled(w, cx)
    }

    fn turn(&mut self, down: bool, w: &mut Window, cx: &mut Context<Self>) {
        let view = self.list.viewport_bounds().size.height;
        let height = view - px(AIR);
        if !down && self.list.logical_scroll_top().item_ix >= self.rows.len() {
            self.list.scroll_by(-view);
        }
        self.list.scroll_by(if down { height } else { -height });
        let at = self.list.logical_scroll_top().item_ix;
        let at = at.min(self.rows.len().saturating_sub(1));
        self.cursor = self.rows.get(at).map(|row| row.key.clone());
        self.scrolled(w, cx)
    }

    fn key_down(&mut self, e: &KeyDownEvent, w: &mut Window, cx: &mut Context<Self>) {
        let mods = e.keystroke.modifiers;
        if e.keystroke.key == "f3"
            && !mods.control
            && !mods.alt
            && !mods.platform
            && self.search.is_some()
        {
            self.next_result(mods.shift, w, cx);
            cx.stop_propagation();
            return;
        }
        if mods.control || mods.alt || mods.shift || mods.platform {
            return;
        }
        let key = e.keystroke.key.as_str();
        if self.emoji_open
            && let Some(at) = self
                .emoji_focus
                .iter()
                .position(|handle| handle.is_focused(w))
            && let Some(next) = composer::emoji_target(at, key)
        {
            self.emoji_page = next / composer::PAGE;
            w.focus(&self.emoji_focus[next], cx);
            cx.notify();
            cx.stop_propagation();
            return;
        }
        let at = self.position();
        let last = self.rows.len().saturating_sub(1);
        match (key, at) {
            ("escape", _) if self.emoji_open => {
                self.emoji_open = false;
                self.write(w, cx);
                cx.notify()
            }
            ("up", Some(at)) if self.reading.is_focused(w) => {
                self.step(at.saturating_sub(1), w, cx)
            }
            ("down", Some(at)) if self.reading.is_focused(w) => {
                self.step((at + 1).min(last), w, cx)
            }
            ("home", Some(_)) if self.reading.is_focused(w) => self.seek(Goal::Start, w, cx),
            ("end", Some(_)) if self.reading.is_focused(w) => self.step(last, w, cx),
            ("pageup", Some(_)) if self.reading.is_focused(w) => self.turn(false, w, cx),
            ("pagedown", Some(_)) if self.reading.is_focused(w) => self.turn(true, w, cx),
            ("enter" | "space", Some(i))
                if self.reading.is_focused(w)
                    && matches!(self.rows[i].source,Source::Waiting(at) if matches!(self.waiting[at].state,outbox::Delivery::Failed(_))) =>
            {
                w.focus(&self.retry_focus, cx);
                cx.notify()
            }
            ("enter" | "space", Some(_)) if self.reading.is_focused(w) => {
                w.dispatch_action(Box::new(ShowContextMenu), cx);
                w.on_next_frame(|w, _| {
                    w.on_next_frame(|w, cx| w.dispatch_action(Box::new(SelectDown), cx))
                })
            }
            ("escape" | "f6", _) if self.reading.contains_focused(w, cx) && self.writable() => {
                self.cursor = None;
                self.write(w, cx);
                cx.notify()
            }
            ("f6", Some(at)) => self.step(at, w, cx),
            ("escape", _) if !matches!(self.mode, Mode::Write) => self.cancel(w, cx),
            _ => return,
        }
        cx.stop_propagation()
    }

    fn notice(&self, cx: &mut Context<Self>) -> Option<gpui::AnyElement> {
        let page = col()
            .size_full()
            .items_center()
            .justify_center()
            .gap(px(M))
            .px(px(GUTTER));
        Some(match &self.stage {
            Stage::Loading => page
                .child(Spinner::new())
                .child(LiveRegion::new("loading", "Đang tải tin nhắn…"))
                .into_any_element(),
            Stage::Failed(message) => page
                .child(heading("Chưa tải được tin nhắn", TITLE, 2))
                .child(LiveRegion::new("failed", message.clone()).assertive())
                .child(
                    Button::new("reload")
                        .primary()
                        .large()
                        .h(px(TARGET))
                        .label("Thử lại")
                        .on_click(cx.listener(|s, _, w, cx| s.load(w, cx))),
                )
                .into_any_element(),
            Stage::Ready if self.rows.is_empty() => page
                .child(heading("Chưa có tin nhắn", TITLE, 2))
                .child(text(
                    match self.writable() {
                        true => "Viết lời chào đầu tiên ở ô bên dưới.",
                        false => self.closed(),
                    },
                    LABEL,
                    DIM,
                ))
                .into_any_element(),
            Stage::Ready => return None,
        })
    }

    fn older_status(&self, cx: &mut Context<Self>) -> Option<impl IntoElement> {
        let body = match self.older {
            Older::Idle => return None,
            Older::Loading => row().gap(px(S)).child(Spinner::new()).child(caption(
                "Đang tải tin cũ hơn…",
                SMALL,
                INK,
            )),
            Older::Failed => row()
                .gap(px(M))
                .child(caption("Chưa tải được tin cũ hơn.", SMALL, INK))
                .child(
                    Button::new("again")
                        .h(px(MARK))
                        .label("Thử lại")
                        .on_click(cx.listener(|s, _, w, cx| s.load_older(w, cx))),
                ),
        };
        Some(
            row()
                .absolute()
                .top(px(S))
                .left_0()
                .right_0()
                .justify_center()
                .child(
                    body.px(px(M))
                        .py(px(S))
                        .rounded(px(BOX))
                        .border_1()
                        .border_color(rgb(BORDER))
                        .bg(rgb(PAPER)),
                ),
        )
    }

    fn clipped_top(&self) -> Option<(usize, gpui::Pixels)> {
        let edge = self.list.viewport_bounds().top();
        self.drawn
            .borrow()
            .iter()
            .find(|(_, b)| b.top() < edge && b.bottom() > edge)
            .map(|(i, b)| (*i, b.bottom() - edge))
    }

    fn strip(
        &self,
        position: Option<usize>,
        w: &Window,
        cx: &Context<Self>,
    ) -> (impl IntoElement + use<>, impl IntoElement + use<>) {
        let label = self.topmost();
        let cut = self.clipped_top();
        self.drawn.borrow_mut().clear();
        let (this, shown) = (cx.weak_entity(), label.clone());
        let check = move |_, w: &mut Window, cx: &mut gpui::App| {
            if this
                .read_with(cx, |s, _| s.topmost() != shown || s.clipped_top() != cut)
                .unwrap_or(false)
            {
                w.on_next_frame(|w, _| w.refresh())
            }
        };
        let rank = self.search.as_ref().and_then(|search| {
            if !self.reading.contains_focused(w, cx) {
                return None;
            }
            let Source::Sent(at) = self.rows.get(position?)?.source else {
                return None;
            };
            let item = &self.thread.items[at];
            if item.message_id != search.id {
                return None;
            }
            let (at, count) = search.index()?;
            Some((
                at,
                count,
                search.query.trim().to_owned(),
                format!(
                    "{} · {} · {}",
                    self.person(item.sender_id).full_name,
                    day_name(clock::day(item.time_created), crate::clock::today()),
                    row::clock(item.time_created)
                ),
            ))
        });
        let choose = rank.is_none();
        let strip = row()
            .flex_shrink_0()
            .w_full()
            .max_w(px(THREAD))
            .h(px(if choose { AIR - M } else { AIR + XS }))
            .px(px(GUTTER))
            .bg(rgb(PAPER))
            .gap(px(XS))
            .when(rank.is_none(), |d| {
                let (sender, stamp) = label.unwrap_or_default();
                d.child(
                    row()
                        .flex_1()
                        .min_w_0()
                        .gap(px(S))
                        .when_some(sender, |d, id| {
                            let person = self.person(id);
                            d.children(
                                self.workspace
                                    .upgrade()
                                    .map(|ws| ws.read(cx).face(&person, AIR - M - XS)),
                            )
                            .child(
                                clipped(person.full_name, LABEL, INK)
                                    .font_weight(gpui::FontWeight::SEMIBOLD),
                            )
                        })
                        .child(clipped(stamp, TIME, DIM)),
                )
            })
            .when_some(rank, |d, (at, total, query, author)| {
                d.child(
                    col()
                        .flex_1()
                        .min_w_0()
                        .child(
                            clipped(
                                if query.is_empty() {
                                    format!("Kết quả {}/{}", at + 1, total)
                                } else {
                                    format!("Kết quả {}/{} · “{query}”", at + 1, total)
                                },
                                SMALL,
                                INK,
                            )
                            .font_weight(gpui::FontWeight::SEMIBOLD),
                        )
                        .child(clipped(author, TIME, DIM)),
                )
                .child(
                    Button::new("list-results")
                        .h(px(AIR - M))
                        .px(px(S))
                        .label("Danh sách kết quả")
                        .tooltip("Danh sách kết quả (Ctrl+F)")
                        .on_click(cx.listener(|s, _, w, cx| {
                            let workspace = s.workspace.clone();
                            let room = s.room;
                            w.defer(cx, move |w, cx| {
                                workspace.update(cx, |s, cx| s.about(room, w, cx)).ok();
                            });
                        })),
                )
                .when(total > 1, |d| {
                    d.children(
                        [
                            ("Mới hơn", true, "Tin mới hơn (Shift+F3)"),
                            ("Cũ hơn", false, "Tin cũ hơn (F3)"),
                        ]
                        .map(|(name, back, tip)| {
                            Button::new(name)
                                .h(px(AIR - M))
                                .px(px(S))
                                .label(name)
                                .tooltip(tip)
                                .on_click(
                                    cx.listener(move |s, _, w, cx| s.next_result(back, w, cx)),
                                )
                        }),
                    )
                })
                .when(!self.writable(), |d| {
                    d.child(
                        Button::new("exit-search")
                            .h(px(AIR - M))
                            .px(px(S))
                            .icon(icon(IconName::X))
                            .label("Đóng tìm")
                            .tooltip("Đóng tìm kiếm và về ô soạn (Esc)")
                            .on_click(cx.listener(|s, _, w, cx| {
                                s.cursor = None;
                                if s.writable() {
                                    s.write(w, cx)
                                } else {
                                    s.search = None;
                                }
                                cx.notify()
                            })),
                    )
                })
            });
        (strip, gpui::canvas(check, |_, _, _, _| {}).size_0())
    }

    fn pinned(&self, at: usize, top: gpui::Pixels, edge: gpui::Pixels) -> bool {
        let Some(row) = self.rows.get(at) else {
            return false;
        };
        let pad = if at == 0 {
            L
        } else if row.day.is_none() && !row.fresh {
            S
        } else {
            0.
        };
        let dividers = (row.day.is_some() as u8 + row.fresh as u8) as f32;
        row.leads && top + px(pad + dividers * (GUTTER + M) + XS) < edge
    }

    fn topmost(&self) -> Option<(Option<Id>, String)> {
        let view = self.list.viewport_bounds();
        let count = self.rows.len();
        let (top, bounds) = self
            .drawn
            .borrow()
            .iter()
            .filter(|(at, bounds)| *at < count && bounds.bottom() >= view.top() + px(MARK))
            .min_by_key(|(at, _)| *at)
            .copied()?;
        let shown = &self.rows[top];
        let cut_day = shown.day.is_some() && bounds.top() < view.top();
        let hidden = bounds.top() < view.top();
        let hidden = hidden && (!shown.leads || self.pinned(top, bounds.top(), view.top()));
        let (time, sender) = match shown.source {
            Source::Sent(at) => {
                let item = &self.thread.items[at];
                (item.time_created, item.sender_id)
            }
            Source::Waiting(at) => (self.waiting[at].time, self.me()),
        };
        let date = day_name(clock::day(time), crate::clock::today());
        let begins = self.list.max_offset_for_scrollbar().y <= px(0.);
        if begins || (!hidden && shown.day.is_some() && !cut_day) {
            None
        } else if !hidden && shown.leads {
            Some((None, date))
        } else {
            Some((Some(sender), format!("{date} · {}", row::clock(time))))
        }
    }

    fn at_end(&self) -> bool {
        if self.thread.newer.is_some() {
            return false;
        }
        let Some(last) = self.rows.len().checked_sub(1) else {
            return true;
        };
        let bottom = self.list.viewport_bounds().bottom() + px(1.);
        self.list.is_following_tail()
            || self
                .list
                .bounds_for_item(last)
                .is_some_and(|item| item.bottom() <= bottom)
    }

    fn jump(&self, cx: &mut Context<Self>) -> impl IntoElement {
        row().absolute().bottom(px(M)).right(px(XL)).child(
            Button::new("latest")
                .large()
                .h(px(AIR))
                .when(self.unseen, |b| b.primary())
                .icon(icon(IconName::ArrowDown))
                .label(match self.unseen {
                    true => "Có tin mới",
                    false => "Về tin mới nhất",
                })
                .on_click(cx.listener(|s, _, w, cx| {
                    s.end(w, cx);
                    s.write(w, cx)
                })),
        )
    }
}

impl Focusable for Chat {
    fn focus_handle(&self, cx: &gpui::App) -> FocusHandle {
        self.draft.focus_handle(cx)
    }
}

impl Render for Chat {
    fn render(&mut self, w: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let name = self.conversation();
        let notice = self.notice(cx);
        let reading = notice.is_none();
        let edge = self.list.viewport_bounds().top();
        let clipped_row = self
            .drawn
            .borrow()
            .iter()
            .find(|(_, b)| b.top() < edge && b.bottom() > edge && b.bottom() <= edge + px(AIR + S))
            .map(|(i, _)| *i);
        let cutoff = self
            .drawn
            .borrow()
            .iter()
            .find(|(_, b)| b.top() < edge && b.bottom() > edge)
            .map(|(i, b)| {
                (
                    *i,
                    (self.pinned(*i, b.top(), edge), b.bottom() - edge < px(MARK)),
                )
            });
        let position = self.position();
        let menu_offset = position
            .and_then(|at| {
                self.drawn
                    .borrow()
                    .iter()
                    .find(|(index, _)| *index == at)
                    .map(|(_, bounds)| {
                        let top = bounds.top();
                        let limit = (self.list.viewport_bounds().bottom() - px(368.)).max(px(M));
                        (top + px(MARK)).min(limit).max(edge) - top
                    })
            })
            .unwrap_or(px(MARK));
        let (strip, check) = reading.then(|| self.strip(position, w, cx)).unzip();
        let history = notice.unwrap_or_else(|| {
            let draw = cx.processor(move |s: &mut Self, at, w, cx| {
                #[cfg(all(test, feature = "qa"))]
                super::ROWS_DRAWN.with_borrow_mut(|rows| rows.push(at));
                s.row(
                    at,
                    position == Some(at),
                    menu_offset,
                    clipped_row == Some(at),
                    cutoff.filter(|(i, _)| *i == at).map(|(_, rest)| rest),
                    w,
                    cx,
                )
            });
            list(self.list.clone(), draw).size_full().into_any_element()
        });
        col()
            .id("chat")
            .max_w(px(THREAD))
            .mx_auto()
            .flex_1()
            .min_h_0()
            .w_full()
            .on_key_down(cx.listener(Self::key_down))
            .on_drop(cx.listener(|s, paths: &ExternalPaths, w, cx| {
                s.attach(paths.paths().to_vec(), w, cx)
            }))
            .drag_over::<ExternalPaths>(|style, _, _, _| style.bg(rgb(HOVER)))
            .children(strip)
            .child(
                div()
                    .id("history")
                    .track_focus(&self.history_focus)
                    .role(gpui::Role::List)
                    .aria_label(format!("Tin nhắn trong {name}"))
                    .relative()
                    .flex_1()
                    .min_h_0()
                    .child(history)
                    .children(check)
                    .when(reading, |d| d.vertical_scrollbar(&self.list))
                    .children(self.older_status(cx))
                    .when(reading && !self.at_end(), |d| d.child(self.jump(cx))),
            )
            .child(
                div()
                    .absolute()
                    .size(px(1.))
                    .overflow_hidden()
                    .child(LiveRegion::new("heard", self.heard.clone())),
            )
            .when_some(self.deletion.as_ref(), |d, (message, _)| {
                d.child(
                    row()
                        .w_full()
                        .max_w(px(THREAD))
                        .px(px(GUTTER))
                        .py(px(XS))
                        .gap(px(S))
                        .child(icon(IconName::Check))
                        .child(
                            LiveRegion::new("message-deleted", message.clone())
                                .text_size(px(LABEL))
                                .flex_1(),
                        )
                        .child(
                            Button::new("dismiss-deletion")
                                .ghost()
                                .label("Ẩn")
                                .accessibility_label("Ẩn xác nhận xóa tin")
                                .on_click(cx.listener(|s, _, _, cx| {
                                    s.deletion = None;
                                    cx.notify()
                                })),
                        ),
                )
            })
            .child(self.composer(&name, w, cx))
    }
}

#[cfg(all(test, feature = "qa"))]
mod perf;

#[cfg(all(test, feature = "qa"))]
mod mochi_tests;
