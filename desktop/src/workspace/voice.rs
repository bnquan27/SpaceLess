use std::{collections::HashMap, future::Future, sync::Arc, time::Duration};

use axum::http::Method;
use gpui::{
    Context, Entity, FocusHandle, KeystrokeEvent, RenderImage, ScrollHandle, Subscription, Task,
    Window, canvas, div, point, prelude::*, px, size,
};
use gpui_component::{
    Disableable, Sizable, WindowExt,
    button::{Button, ButtonVariants},
    input::{Input, InputEvent, InputState},
    live_region::LiveRegion,
    radio::{Radio, RadioGroup},
    slider::SliderState,
    spinner::Spinner,
};
use gpui_kit_assets::IconName;

use super::{Place, Workspace, act::form, board::Board, parts::*, talking};
use crate::{
    design::*,
    model::{Event, Id, Person, Room, RoomKind, Snapshot},
    net::{self, auth::Auth},
    password_form::alert,
    voice::{
        self, Broken, Camera, Change, Device, Found, Kind, Line, Member, Microphone, News, Order,
        Phase, Screen, Shared, Source, Switch,
        talk::{self, Heard, Talk},
    },
};

const LOST: &str = "Phòng thoại đã ngắt kết nối. Vui lòng tham gia lại.";
const SILENT: &str =
    "Bạn chỉ có thể đọc tin trong cuộc gọi này. Để nhắn ngay, hãy mở phòng chữ trong kênh.";
const TILE: f32 = 352.;

fn share_caption(state: Switch, source: Option<&(String, bool)>) -> Option<String> {
    let status = match state {
        Switch::Off => return None,
        Switch::Starting => "Đang bắt đầu chia sẻ",
        Switch::On => "Bạn đang chia sẻ",
    };
    let Some((name, sound)) = source else {
        return Some(status.to_owned());
    };
    let audio = if *sound {
        "Có âm thanh"
    } else {
        "Không âm thanh"
    };
    Some(format!("{status} · {name} · {audio}"))
}

#[derive(Clone, Debug, PartialEq)]
pub enum Call {
    Idle,
    In(Id, Phase),
    Failed(Id, String),
}

impl Call {
    fn listed(&self, room: Id, session: Id, members: &[Member]) -> bool {
        if !matches!(self, Self::In(active, Phase::Connected) if *active == room) {
            return true;
        }
        let identity = format!("voice-{session}");
        members.iter().any(|member| member.identity == identity)
    }
    pub fn room(&self) -> Option<Id> {
        match self {
            Self::Idle => None,
            Self::In(room, _) | Self::Failed(room, _) => Some(*room),
        }
    }

    pub fn is_in(&self, room: Id) -> bool {
        matches!(self, Self::In(other, _) if *other == room)
    }

    pub fn lost_access(&self, data: &Snapshot) -> bool {
        self.room().is_some_and(|id| {
            data.room(id)
                .is_none_or(|room| room.kind != RoomKind::Voice && !(room.kind == RoomKind::Dm && !room.is_read_only))
        })
    }

    fn asks(&self, room: Id, skip: bool) -> bool {
        let live = matches!(self, Self::In(other, Phase::Connected | Phase::Reconnecting) if *other != room);
        live && !skip
    }
}

pub struct Voice {
    auth: Auth,
    pub(super) line: Line,
    pub call: Call,
    session: Option<Id>,
    departed: Option<Id>,
    pub(super) members: Vec<Member>,
    pub(super) microphone: Switch,
    camera: Switch,
    pub(super) share: Switch,
    pub(super) shares: Vec<Shared>,
    pub(super) watching: Option<String>,
    pub(super) big: bool,
    pub(super) loudness: HashMap<String, Entity<SliderState>>,
    pub(super) last_audible: HashMap<String, u32>,
    pub(super) source: Option<(String, bool)>,
    pub(super) share_ended: Option<&'static str>,
    deaf: bool,
    pub(super) allowed: bool,
    unsent: bool,
    pub(super) talk: Talk,
    pub(super) panel: bool,
    unread: u32,
    pub(super) board: Option<Entity<Board>>,
    pub(super) board_open: bool,
    pub(super) board_focus: FocusHandle,
    panel_focus: FocusHandle,
    volumes: HashMap<String, u32>,
    pub(super) trouble: Option<(Kind, String, bool)>,
    pub(super) films: HashMap<String, Entity<Film>>,
    draft: Entity<InputState>,
    lines: ScrollHandle,
    _watch: [Subscription; 2],
}

pub fn owner(data: &Snapshot, identity: &str) -> Option<Id> {
    let session = Id(identity.strip_prefix("voice-")?.parse().ok()?);
    let mut states = data.voice_states.iter();
    states
        .find(|state| state.voice_session_id == session)
        .map(|state| state.user_id)
}

fn ended(event: &Event, session: Option<Id>) -> bool {
    let state = event.data["state"].as_str();
    let id = event.data["voice_session_id"].as_str();
    event.kind == "VOICE_STATE_UPDATE"
        && matches!(state, Some("ENDED" | "REVOKING"))
        && id.is_some_and(|id| Some(id) == session.map(|s| s.to_string()).as_deref())
}

fn noun(kind: Kind) -> &'static str {
    match kind {
        Kind::Microphone => "micro",
        Kind::Speaker => "loa",
        Kind::Camera => "camera",
        Kind::Screen => "màn hình",
    }
}

fn refusal(kind: Kind, broken: Broken) -> String {
    let label = noun(kind);
    match broken {
        Broken::Denied => format!("Quyền {label} bị từ chối. Hãy kiểm tra cài đặt quyền thiết bị."),
        Broken::Missing => format!("Không tìm thấy {label}. Hãy kiểm tra kết nối thiết bị."),
        Broken::Busy => {
            format!("Không thể mở {label}. Thiết bị có thể đang được ứng dụng khác sử dụng.")
        }
        Broken::Failed => format!("Không thể bật {label}. Vui lòng thử lại."),
    }
}

fn privacy(kind: Kind) -> &'static str {
    match kind {
        Kind::Camera => "ms-settings:privacy-webcam",
        _ => "ms-settings:privacy-microphone",
    }
}

impl Voice {
    pub fn roster<'a>(&'a self, data: &'a Snapshot, room: Id) -> impl Iterator<Item = &'a Person> {
        data.voice_states
            .iter()
            .filter(move |state| {
                Some(state.voice_session_id) != self.departed
                    && !(self.call.is_in(room) && state.user_id == data.profile.user_id)
            })
            .filter(move |state| {
                state.room_id == room
                    && state.state == "CONNECTED"
                    && self
                        .call
                        .listed(room, state.voice_session_id, &self.members)
            })
            .filter_map(|state| data.person(state.user_id))
            .chain(self.call.is_in(room).then_some(&data.profile))
    }
    pub fn new(auth: Auth, w: &mut Window, cx: &mut Context<Workspace>) -> Self {
        let (line, mut news) = voice::open(auth.clone());
        cx.spawn_in(w, async move |this, cx| {
            while let Some((ticket, news)) = news.recv().await {
                if this
                    .update_in(cx, |s, w, cx| s.hear(ticket, news, w, cx))
                    .is_err()
                {
                    return;
                }
            }
        })
        .detach();
        let draft = cx.new(|cx| {
            InputState::new(w, cx)
                .placeholder("Nhập tin nhắn…")
                .validate(|value, _| talk::units(value) <= talk::TEXT)
        });
        cx.subscribe_in(&draft, w, |s, _, e: &InputEvent, w, cx| match e {
            InputEvent::PressEnter { .. } => s.say(w, cx),
            InputEvent::Change => cx.notify(),
            _ => {}
        })
        .detach();
        let keys = cx.observe_keystrokes(|s, e, w, cx| s.hotkey(e, w, cx));
        let quit = cx.on_app_quit(|s, _| s.voice.quit());
        Self {
            auth,
            line,
            call: Call::Idle,
            session: None,
            departed: None,
            members: Vec::new(),
            microphone: Switch::Off,
            camera: Switch::Off,
            share: Switch::Off,
            shares: Vec::new(),
            watching: None,
            big: false,
            loudness: HashMap::new(),
            last_audible: HashMap::new(),
            source: None,
            share_ended: None,
            deaf: false,
            allowed: true,
            unsent: false,
            talk: Talk::default(),
            panel: false,
            unread: 0,
            board: None,
            board_open: false,
            board_focus: cx.focus_handle(),
            panel_focus: cx.focus_handle(),
            volumes: HashMap::new(),
            trouble: None,
            films: HashMap::new(),
            draft,
            lines: ScrollHandle::new(),
            _watch: [keys, quit],
        }
    }

    fn reset(&mut self, w: &mut Window, cx: &mut Context<Workspace>) {
        self.draft
            .update(cx, |draft, cx| draft.set_value("", w, cx));
        self.panel = false;
        self.unread = 0;
        self.board = None;
        self.board_open = false;
        self.lines = ScrollHandle::new();
        if let Some(session) = self.session.take() {
            self.departed = Some(session);
        }
        self.members.clear();
        self.films.clear();
        self.microphone = Switch::Off;
        self.camera = Switch::Off;
        self.share = Switch::Off;
        self.shares.clear();
        self.watching = None;
        self.loudness.clear();
        self.last_audible.clear();
        self.source = None;
        self.share_ended = None;
        if std::mem::take(&mut self.big) && w.is_fullscreen() {
            w.toggle_fullscreen()
        }
        self.deaf = false;
        self.allowed = true;
        self.unsent = false;
        self.talk = Talk::default();
        self.volumes.clear();
        self.trouble = None;
    }

    fn quit(&mut self) -> impl Future<Output = ()> + use<> {
        let held = self.call.room().zip(self.session);
        self.line.leave();
        let auth = self.auth.clone();
        let task = held.map(|(room, session)| {
            net::spawn(async move {
                let path = format!("rooms/{room}/voice/leave?voice_session_id={session}");
                auth.call::<()>(Method::DELETE, &path, None).await
            })
        });
        async move {
            if let Some(task) = task {
                let _ = task.await;
            }
        }
    }

    fn seat(&mut self, members: Vec<Member>, cx: &mut Context<Workspace>) {
        self.members = members;
        self.reel(cx)
    }

    pub(super) fn reel(&mut self, cx: &mut Context<Workspace>) {
        let cameras = self.members.iter().filter_map(|member| {
            let screen = member.camera.clone()?;
            Some((member.identity.clone(), (screen, BOX)))
        });
        let shares = self.shares.iter();
        let shares = shares.map(|share| (share.film(), (share.screen.clone(), 0.)));
        let wanted: HashMap<_, _> = cameras.chain(shares).collect();
        self.films.retain(|key, film| {
            let screen = &film.read(cx).screen;
            wanted.get(key).is_some_and(|(s, _)| Arc::ptr_eq(s, screen))
        });
        for (key, (screen, corner)) in wanted {
            self.films
                .entry(key)
                .or_insert_with(|| cx.new(|cx| Film::new(screen, corner, cx)));
        }
    }

    pub fn heard(&self, data: &Snapshot, user: Id) -> Option<(String, u32)> {
        let member = self
            .members
            .iter()
            .find(|member| !member.local && owner(data, &member.identity) == Some(user))?;
        let level = self.volumes.get(&member.identity).copied().unwrap_or(100);
        Some((member.identity.clone(), level))
    }

    pub fn set_volume(&mut self, identity: String, level: u32) {
        self.volumes.insert(identity.clone(), level);
        let source = Source {
            identity,
            screen: false,
        };
        self.line.order(Order::Volume(source, level))
    }

    fn local_film(&self) -> Option<Entity<Film>> {
        let member = self.members.iter().find(|member| member.local)?;
        self.films.get(&member.identity).cloned()
    }
}

pub struct Film {
    screen: Arc<Screen>,
    frame: Option<Arc<RenderImage>>,
    corner: f32,
    _wait: Task<()>,
}

impl Film {
    fn new(screen: Arc<Screen>, corner: f32, cx: &mut Context<Self>) -> Self {
        let fresh = screen.clone();
        let wait = cx.spawn(async move |this, cx| {
            loop {
                fresh.fresh.notified().await;
                if this.update(cx, |_, cx| cx.notify()).is_err() {
                    return;
                }
            }
        });
        Self {
            screen,
            frame: None,
            corner,
            _wait: wait,
        }
    }
}

impl Render for Film {
    fn render(&mut self, w: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        if let Some(next) = self.screen.take()
            && let Some(old) = self.frame.replace(next)
        {
            let _ = w.drop_image(old);
        }
        let (screen, frame) = (self.screen.clone(), self.frame.clone());
        let corner = self.corner;
        div()
            .size_full()
            .relative()
            .when(frame.is_none(), |d| {
                d.child(row().size_full().justify_center().child(caption(
                    "Đang chờ hình…",
                    SMALL,
                    PAPER,
                )))
            })
            .child(
                div().absolute().inset_0().child(
                    canvas(
                        move |bounds, w, _| {
                            let scale = w.scale_factor();
                            let width = f32::from(bounds.size.width) * scale;
                            let height = f32::from(bounds.size.height) * scale;
                            screen.show_at(width as u32, height as u32)
                        },
                        move |bounds, _, w, _| {
                            let Some(frame) = frame else { return };
                            let real = frame.size(0);
                            let (width, height) = (real.width.0 as f32, real.height.0 as f32);
                            if width <= 0. || height <= 0. {
                                return;
                            }
                            let (bw, bh) =
                                (f32::from(bounds.size.width), f32::from(bounds.size.height));
                            let fit = (bw / width).min(bh / height);
                            let (fw, fh) = (width * fit, height * fit);
                            let origin =
                                bounds.origin + point(px((bw - fw) / 2.), px((bh - fh) / 2.));
                            let image = gpui::Bounds::new(origin, size(px(fw), px(fh)));
                            let corners = gpui::Corners::all(px(corner));
                            let _ = w.paint_image(image, image, corners, frame, 0, false);
                        },
                    )
                    .size_full(),
                ),
            )
    }
}

struct Move {
    workspace: Entity<Workspace>,
    room: Id,
    name: String,
    skip: bool,
    stay: FocusHandle,
}

impl Render for Move {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        col()
            .font_family(FONT)
            .gap(px(L))
            .child(text(
                format!(
                    "Chuyển sang phòng {}? Bạn sẽ rời cuộc gọi hiện tại và vào phòng mới với mic và camera đều tắt.",
                    self.name
                ),
                BODY,
                INK,
            ))
            .child(
                row()
                    .flex_wrap()
                    .justify_between()
                    .gap(px(M))
                    .child(tick("skip", "Bỏ qua xác nhận trên máy này").checked(self.skip).on_click(
                        cx.listener(|s, on: &bool, _, cx| {
                            s.skip = *on;
                            cx.notify()
                        }),
                    ))
                    .child(
                        row()
                            .gap(px(S))
                            .child(
                                Button::new("cancel")
                                    .large()
                                    .h(px(TARGET))
                                    .label("Ở lại")
                                    .track_focus(&self.stay)
                                    .on_click(|_, w, cx| w.close_dialog(cx)),
                            )
                            .child(
                                Button::new("confirm")
                                    .primary()
                                    .large()
                                    .h(px(TARGET))
                                    .label("Chuyển phòng")
                                    .on_click(cx.listener(|s, _, w, cx| {
                                        let (room, skip) = (s.room, s.skip);
                                        s.workspace.update(cx, |s, cx| {
                                            if skip {
                                                s.saved.skip_switch = true;
                                                s.keep()
                                            }
                                            w.close_dialog(cx);
                                            s.enter(room, w, cx)
                                        })
                                    })),
                            ),
                    ),
            )
    }
}

const BEAT: Duration = Duration::from_millis(80);
const CHIME: Duration = Duration::from_millis(1500);
const THUMB: f32 = 160.;

enum Trial<T> {
    Off,
    Opening,
    On(T),
    Failed(Broken),
}

pub struct Devices {
    ear: Trial<Microphone>,
    eye: Trial<(Camera, Entity<Film>)>,
    preview: Option<Task<()>>,
    chime: Option<Task<()>>,
    beat: Option<Task<()>>,
    workspace: Entity<Workspace>,
    found: Option<Found>,
    stay: FocusHandle,
    scroll: ScrollHandle,
    page: bool,
}

impl Devices {
    fn try_microphone(&mut self, cx: &mut Context<Self>) {
        if !matches!(self.ear, Trial::Off | Trial::Failed(_)) {
            self.ear = Trial::Off;
            self.beat = None;
            return cx.notify();
        }
        self.ear = Trial::Opening;
        let wanted = self.workspace.read(cx).saved.wish.microphone.clone();
        let task = net::spawn(voice::try_microphone(wanted));
        self.beat = Some(cx.spawn(async move |this, cx| {
            let opened = task.await.unwrap_or(Err(Broken::Failed));
            let mut alive = this.update(cx, |s, cx| {
                s.ear = opened.map_or_else(Trial::Failed, Trial::On);
                cx.notify()
            });
            while alive.is_ok() {
                cx.background_executor().timer(BEAT).await;
                alive = this.update(cx, |_, cx| cx.notify())
            }
        }));
        cx.notify()
    }

    fn try_camera(&mut self, cx: &mut Context<Self>) {
        if !matches!(self.eye, Trial::Off | Trial::Failed(_)) {
            self.stop("cameras");
            return cx.notify();
        }
        self.eye = Trial::Opening;
        let wanted = self.workspace.read(cx).saved.wish.camera.clone();
        let screen = Arc::new(Screen::default());
        let lost = tokio_util::sync::CancellationToken::new();
        let signal = lost.clone();
        let task = net::spawn(voice::try_camera(wanted, screen.clone(), move || {
            signal.cancel()
        }));
        self.preview = Some(cx.spawn(async move |this, cx| {
            let opened = task.await.unwrap_or(Err(Broken::Failed));
            let watching = this.update(cx, |s, cx| {
                s.eye = match opened {
                    Ok(camera) => Trial::On((camera, cx.new(|cx| Film::new(screen, RADIUS, cx)))),
                    Err(broken) => Trial::Failed(broken),
                };
                cx.notify();
                matches!(s.eye, Trial::On(_))
            });
            if let Ok(true) = watching {
                lost.cancelled().await;
                this.update(cx, |s, cx| {
                    s.eye = Trial::Failed(Broken::Missing);
                    cx.notify()
                })
                .ok();
            }
        }));
        cx.notify()
    }

    fn try_speaker(&mut self, cx: &mut Context<Self>) {
        let player = voice::try_speaker(self.workspace.read(cx).saved.wish.speaker.clone());
        self.chime = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(CHIME).await;
            drop(player);
            this.update(cx, |s, cx| {
                s.chime = None;
                cx.notify()
            })
            .ok();
        }));
        cx.notify()
    }

    fn stop(&mut self, id: &str) {
        match id {
            "microphones" => (self.ear, self.beat) = (Trial::Off, None),
            "cameras" => (self.eye, self.preview) = (Trial::Off, None),
            _ => self.chime = None,
        }
    }

    fn trial(
        &self,
        id: &'static str,
        blocked: bool,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let button = |label: &'static str, image: IconName| {
            Button::new((id, 99usize))
                .large()
                .h(px(TARGET))
                .icon(icon(image))
                .label(label)
                .off(blocked)
        };
        let fault = |kind: Kind, broken: &Broken| alert(refusal(kind, *broken));
        match id {
            "microphones" => row()
                .flex_wrap()
                .gap(px(M))
                .child(
                    button(
                        match self.ear {
                            Trial::Off | Trial::Failed(_) => "Thử micro",
                            _ => "Dừng thử",
                        },
                        IconName::Mic,
                    )
                    .on_click(cx.listener(|s, _, _, cx| s.try_microphone(cx))),
                )
                .map(|d| match &self.ear {
                    Trial::Off => d,
                    Trial::Opening => d.child(caption("Đang mở micro…", LABEL, DIM)),
                    Trial::Failed(broken) => d.child(fault(Kind::Microphone, broken)),
                    Trial::On(open) => d
                        .child(
                            div()
                                .w(px(THUMB))
                                .h(px(S))
                                .rounded_full()
                                .border_1()
                                .border_color(rgb(BORDER))
                                .child(
                                    div()
                                        .h_full()
                                        .w(gpui::relative(open.meter.level() as f32 / 100.))
                                        .rounded_full()
                                        .bg(rgb(INK)),
                                ),
                        )
                        .child(
                            LiveRegion::new(
                                "heard",
                                match open.meter.speaking() {
                                    true => "Micro nghe thấy bạn.",
                                    false => "Hãy nói thử vài từ.",
                                },
                            )
                            .text_size(px(LABEL)),
                        ),
                }),
            "cameras" => col()
                .items_start()
                .gap(px(S))
                .child(
                    button(
                        match self.eye {
                            Trial::Off | Trial::Failed(_) => "Xem thử camera",
                            _ => "Dừng xem thử",
                        },
                        IconName::Video,
                    )
                    .on_click(cx.listener(|s, _, _, cx| s.try_camera(cx))),
                )
                .map(|d| match &self.eye {
                    Trial::Off => d,
                    Trial::Opening => d.child(caption("Đang mở camera…", LABEL, DIM)),
                    Trial::Failed(broken) => d.child(fault(Kind::Camera, broken)),
                    Trial::On((_, film)) => d.child(
                        div()
                            .w(px(FORM - L))
                            .h(px((FORM - L) * 9. / 16.))
                            .rounded(px(RADIUS))
                            .bg(rgb(INK))
                            .child(film.clone()),
                    ),
                }),
            _ => row()
                .flex_wrap()
                .gap(px(M))
                .child(
                    button("Phát thử âm thanh", IconName::Volume2)
                        .off(self.chime.is_some())
                        .on_click(cx.listener(|s, _, _, cx| s.try_speaker(cx))),
                )
                .when(self.chime.is_some(), |d| {
                    d.child(
                        LiveRegion::new("chime", "Đang phát một tiếng chuông ngắn.")
                            .text_size(px(LABEL)),
                    )
                }),
        }
    }

    fn group(
        &self,
        id: &'static str,
        title: &'static str,
        list: &[Device],
        chosen: &Option<String>,
        pick: fn(&mut voice::Wish, Option<String>),
        blocked: Option<&'static str>,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let ids: Vec<_> = std::iter::once(None)
            .chain(list.iter().map(|device| Some(device.id.clone())))
            .collect();
        let at = ids.iter().position(|id| id == chosen).unwrap_or(0);
        let group = list.iter().enumerate().fold(
            RadioGroup::vertical(id)
                .gap(px(XS))
                .disabled(blocked.is_some())
                .selected_index(Some(at))
                .child(
                    Radio::new((id, 0usize))
                        .large()
                        .py(px(XS))
                        .label("Mặc định của Windows"),
                ),
            |group, (index, device)| {
                group.child(
                    Radio::new((id, index + 1))
                        .large()
                        .py(px(XS))
                        .label(device.name.clone()),
                )
            },
        );
        let trial = self.trial(id, blocked.is_some(), cx);
        let about = blocked.map(|about| text(about, LABEL, DIM));
        col()
            .gap(px(M))
            .child(heading(title, LABEL, 2))
            .children(about)
            .child(
                div()
                    .id(id)
                    .role(gpui::Role::Group)
                    .aria_label(title)
                    .child(group.on_click(cx.listener(move |s, at: &usize, _, cx| {
                        s.stop(id);
                        let id = ids.get(*at).cloned().flatten();
                        s.workspace.update(cx, |s, cx| {
                            pick(&mut s.saved.wish, id);
                            s.keep();
                            s.voice.line.order(Order::Wish(s.saved.wish.clone()));
                            cx.notify()
                        })
                    }))),
            )
            .child(trial)
    }
}

impl Render for Devices {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        #[cfg(feature = "qa")]
        if std::env::var("SPACELESS_QA_CALL").as_deref() == Ok("preview") {
            match &self.eye {
                Trial::Off => eprintln!("QA-PREVIEW off"),
                Trial::Opening => eprintln!("QA-PREVIEW opening"),
                Trial::On(_) => eprintln!("QA-PREVIEW on"),
                Trial::Failed(reason) => eprintln!("QA-PREVIEW {reason:?}"),
            }
        }
        let saved = self.workspace.read(cx).saved.clone();
        let sought_name = self.workspace.read(cx).sought_name();
        let found = self.found.clone();
        let allow = |id: &'static str, label: &'static str, kind: Kind, blocked: bool| {
            let both = col()
                .gap(px(S))
                .items_start()
                .child(tick(id, label).checked(!blocked).on_click(cx.listener(
                    move |s, on: &bool, w, cx| {
                        let on = *on;
                        s.stop(match kind {
                            Kind::Camera => "cameras",
                            _ => "microphones",
                        });
                        s.workspace.update(cx, |s, cx| s.allow(kind, on, w, cx))
                    },
                )))
                .child(
                    Button::new((id, 1usize))
                        .large()
                        .h(px(TARGET))
                        .icon(icon(IconName::ExternalLink))
                        .label(format!("Quyền {} trong Windows", noun(kind)))
                        .accessibility_label(format!(
                            "Mở quyền {} trong Cài đặt Windows",
                            noun(kind)
                        ))
                        .on_click(move |_, _, cx| cx.open_url(privacy(kind))),
                );
            let on = sought_name == Some("Quyền trong Windows");
            sought((id, 2usize), &self.scroll, on, both)
        };
        let body = col()
            .id("devices")
            .font_family(FONT)
            .gap(px(L))
            .child(text(
                "Muốn dùng micro hoặc camera, cần bật cả ở đây và trong Windows.",
                LABEL,
                DIM,
            ))
            .child(allow(
                "allow-microphone",
                "Cho phép SpaceLess dùng micro",
                Kind::Microphone,
                saved.no_microphone,
            ))
            .child(allow(
                "allow-camera",
                "Cho phép SpaceLess dùng camera",
                Kind::Camera,
                saved.no_camera,
            ))
            .child(match found {
                None => row()
                    .gap(px(S))
                    .child(Spinner::new())
                    .child(LiveRegion::new("finding", "Đang tìm thiết bị…"))
                    .into_any_element(),
                Some(found) => col()
                    .gap(px(L))
                    .child(sought(
                        "keep-microphones",
                        &self.scroll,
                        sought_name == Some("Micro"),
                        self.group(
                            "microphones",
                            "Micro",
                            &found.microphones,
                            &saved.wish.microphone,
                            |wish, id| wish.microphone = id,
                            saved
                                .no_microphone
                                .then_some("Micro đang tắt ở trên. Bạn bè sẽ không nghe thấy bạn."),
                            cx,
                        ),
                    ))
                    .child(sought(
                        "keep-speakers",
                        &self.scroll,
                        sought_name == Some("Loa hoặc tai nghe"),
                        self.group(
                            "speakers",
                            "Loa hoặc tai nghe",
                            &found.speakers,
                            &saved.wish.speaker,
                            |wish, id| wish.speaker = id,
                            None,
                            cx,
                        ),
                    ))
                    .child(sought(
                        "keep-cameras",
                        &self.scroll,
                        sought_name == Some("Camera"),
                        self.group(
                            "cameras",
                            "Camera",
                            &found.cameras,
                            &saved.wish.camera,
                            |wish, id| wish.camera = id,
                            saved
                                .no_camera
                                .then_some("Camera đang tắt ở trên. Bạn bè sẽ không thấy bạn."),
                            cx,
                        ),
                    ))
                    .into_any_element(),
            });
        if self.page {
            return div().child(body);
        }
        col()
            .font_family(FONT)
            .gap(px(L))
            .child(pane(&self.scroll, body.max_h(px(FORM + AIR)).pr(px(L))))
            .child(
                row().justify_end().child(
                    Button::new("close")
                        .large()
                        .h(px(TARGET))
                        .label("Đóng")
                        .track_focus(&self.stay)
                        .on_click(|_, w, cx| w.close_dialog(cx)),
                ),
            )
    }
}

impl Workspace {
    fn voice_room(&self, room: Id) -> bool {
        let data = self.data.as_ref();
        data.and_then(|data| data.room(room))
            .is_some_and(|room| room.kind == RoomKind::Voice)
    }

    pub fn dials(&self, room: Id) -> bool {
        self.voice_room(room) && !self.voice.call.is_in(room)
    }

    pub fn dial(&mut self, room: Id, w: &mut Window, cx: &mut Context<Self>) {
        if self.direct_call.busy || self.direct_call.active.is_some() || self.direct_call.local.is_some() {
            self.notice = Some("Hãy kết thúc cuộc gọi riêng trước khi vào phòng thoại.".into());
            cx.notify();
            return;
        }
        if !self.voice.call.asks(room, self.saved.skip_switch) {
            return self.enter(room, w, cx);
        }
        let name = self.data.as_ref().and_then(|data| data.room(room));
        let name = name.map_or(String::new(), |room| room.room_name.clone());
        let view = form(cx, |workspace, cx| Move {
            workspace,
            room,
            name,
            skip: false,
            stay: cx.focus_handle(),
        });
        let stay = view.read(cx).stay.clone();
        self.dialog("Chuyển phòng thoại?", view.into(), w, cx);
        w.focus(&stay, cx)
    }

    pub(super) fn enter(&mut self, room: Id, w: &mut Window, cx: &mut Context<Self>) {
        self.voice.reset(w, cx);
        let direct = self.direct_call.active.filter(|_| self.data.as_ref().and_then(|d| d.room(room)).is_some_and(|r| r.kind == RoomKind::Dm));
        self.voice.line.join(room, direct.is_some() && !self.saved.no_microphone, self.saved.wish.clone(), direct);
        self.voice.call = Call::In(room, Phase::Joining);
        self.voice.members.push(Member {
            identity: String::new(),
            local: true,
            microphone: false,
            speaking: false,
            camera: None,
        });
        self.open(Place::Room(room), w, cx)
    }

    pub fn hang_up(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some(room) = self.voice.call.room() else {
            return;
        };
        let direct = self.finish_direct(room, w, cx);
        let left = self
            .data
            .as_ref()
            .and_then(|data| data.room(room))
            .map(|r| format!("Đã rời phòng thoại {}.", r.room_name));
        self.voice.line.leave();
        self.voice.reset(w, cx);
        self.voice.call = Call::Idle;
        self.rooms.retain(|_, other| *other != room);
        if !direct && self.place == Place::Room(room) {
            let channel = self.channel_of(room);
            self.go(channel.map_or(Place::Home, Place::Channel), w, cx)
        }
        if !direct && left.is_some() {
            self.notice = left;
        }
        cx.notify()
    }

    pub fn voice_event(&mut self, event: &Event, w: &mut Window, cx: &mut Context<Self>) {
        if !ended(event, self.voice.session) {
            return;
        }
        if event.data["device_switched"].as_bool() == Some(true) {
            self.hang_up(w, cx);
            self.notice = Some("Bạn đã vào phòng thoại trên thiết bị khác.".into());
            return;
        }
        // Retire the SDK ticket before a late reconnect can revive the ended session.
        self.voice.line.leave();
        self.hear(self.voice.line.ticket(), News::Ended(None), w, cx);
    }

    fn hear(&mut self, ticket: u64, news: News, w: &mut Window, cx: &mut Context<Self>) {
        let voice = &mut self.voice;
        let Some(room) = voice.call.room().filter(|_| ticket == voice.line.ticket()) else {
            return;
        };
        match news {
            News::Session(id) => voice.session = Some(id),
            News::Phase(phase) => {
                voice.call = Call::In(room, phase);
                if phase == Phase::Connected
                    && self.direct_call.active.is_some()
                    && std::mem::take(&mut self.direct_call.camera)
                {
                    self.toggle_camera(cx);
                }
            }
            News::Members(members) => voice.seat(members, cx),
            News::Microphone(switch) => voice.microphone = switch,
            News::Camera(switch) => voice.camera = switch,
            News::Share(switch, message) => self.share_told(switch, message),
            News::Quiet => {
                if let Some((_, sound)) = &mut voice.source {
                    *sound = false
                }
                self.trouble(Kind::Screen, super::share::AUDIO_STOPPED.into(), false)
            }
            News::Shares(shares) => self.share_seats(shares, w, cx),
            News::Refused(kind, broken) => {
                self.trouble(kind, refusal(kind, broken), broken == Broken::Denied)
            }
            News::Changed(kind, Change::Gone) => {
                let message = format!("Đã mất kết nối với {}.", noun(kind));
                self.trouble(kind, message, false)
            }
            News::Changed(..) => {}
            News::Talking(allowed) => voice.allowed = allowed,
            News::Ready => {
                for say in voice.talk.ask() {
                    voice.line.order(Order::Say(say))
                }
            }
            News::Unsent => voice.unsent = true,
            News::Heard(from, heard) => {
                let name = self.voice_name(&from);
                let voice = &mut self.voice;
                let glance = matches!(heard, Heard::Point(_));
                let spoken = matches!(heard, Heard::Chat(_));
                let at_end = voice.lines.max_offset().y + voice.lines.offset().y <= px(1.);
                let (changed, answer) = voice.talk.hear(heard, &from, &name);
                if changed && spoken && !voice.panel {
                    voice.unread += 1
                }
                if changed && at_end {
                    voice.lines.scroll_to_bottom();
                }
                for say in answer {
                    voice.line.order(Order::Say(say))
                }
                if let Some(board) = &voice.board {
                    board.update(cx, |_, cx| cx.notify())
                }
                if glance {
                    return;
                }
            }
            News::Ended(message) => {
                let message = message.unwrap_or_else(|| LOST.into());
                voice.reset(w, cx);
                if self.finish_direct(room, w, cx) {
                    self.voice.call = Call::Idle;
                    self.notice = Some(message);
                    cx.notify();
                    return;
                }
                self.voice.call = Call::Failed(room, message.clone());
                if self.place != Place::Room(room) {
                    self.notice = Some(message)
                }
            }
        }
        cx.notify()
    }

    pub(super) fn trouble(&mut self, kind: Kind, message: String, settings: bool) {
        let shown = matches!(self.voice.call.room(), Some(room) if self.place == Place::Room(room));
        if !shown {
            self.notice = Some(message.clone())
        }
        self.voice.trouble = Some((kind, message, settings))
    }

    pub(super) fn voice_name(&self, identity: &str) -> String {
        let data = self.data.as_ref();
        let person = data.and_then(|data| data.person(owner(data, identity)?));
        person.map_or("Người tham gia".into(), |person| {
            person.full_name.clone()
        })
    }

    pub(super) fn dialog_status(&self) -> Option<gpui::AnyElement> {
        if !self.connected() {
            return None;
        }
        let room = self
            .data
            .as_ref()?
            .room(self.voice.call.room()?)?
            .room_name
            .clone();
        let mic = match self.voice.microphone {
            Switch::On => "Mic bật",
            Switch::Off => "Mic tắt",
            Switch::Starting => "Đang bật mic",
        };
        let camera = match self.voice.camera {
            Switch::On => "Camera bật",
            Switch::Off => "Camera tắt",
            Switch::Starting => "Đang bật camera",
        };
        Some(
            row()
                .gap(px(S))
                .pt(px(S))
                .border_t_1()
                .border_color(rgb(LINE))
                .child(clipped(format!("Đang gọi ở {room}"), SMALL, INK).flex_1())
                .child(caption(
                    match self.voice.share {
                        Switch::Off => format!("{mic} · {camera}"),
                        _ => format!("{mic} · {camera} · Đang chia sẻ"),
                    },
                    SMALL,
                    INK,
                ))
                .into_any_element(),
        )
    }

    pub(super) fn connected(&self) -> bool {
        matches!(
            self.voice.call,
            Call::In(_, Phase::Connected | Phase::Reconnecting)
        )
    }

    pub(super) fn toggle_microphone(&mut self, cx: &mut Context<Self>) {
        if !self.connected() {
            return;
        }
        let voice = &mut self.voice;
        match voice.microphone {
            Switch::Off if self.saved.no_microphone => {
                let message = "SpaceLess đang bị chặn dùng micro. Mở Thiết bị để cho phép.";
                self.trouble(Kind::Microphone, message.into(), false)
            }
            Switch::Off => {
                voice.trouble = None;
                voice.microphone = Switch::Starting;
                voice.line.order(Order::Microphone(true))
            }
            _ => voice.line.order(Order::Microphone(false)),
        }
        cx.notify()
    }

    fn toggle_camera(&mut self, cx: &mut Context<Self>) {
        let voice = &mut self.voice;
        match voice.camera {
            Switch::Off if self.saved.no_camera => {
                let message = "SpaceLess đang bị chặn dùng camera. Mở Thiết bị để cho phép.";
                self.trouble(Kind::Camera, message.into(), false)
            }
            Switch::Off => {
                voice.trouble = None;
                voice.camera = Switch::Starting;
                voice.line.order(Order::Camera(true))
            }
            _ => voice.line.order(Order::Camera(false)),
        }
        cx.notify()
    }

    fn toggle_deaf(&mut self, cx: &mut Context<Self>) {
        let voice = &mut self.voice;
        voice.deaf = !voice.deaf;
        voice.line.order(Order::Deaf(voice.deaf));
        cx.notify()
    }

    fn allow(&mut self, kind: Kind, on: bool, _: &mut Window, cx: &mut Context<Self>) {
        let order = match kind {
            Kind::Camera => {
                self.saved.no_camera = !on;
                Order::Camera(false)
            }
            _ => {
                self.saved.no_microphone = !on;
                Order::Microphone(false)
            }
        };
        self.keep();
        let running = match kind {
            Kind::Camera => self.voice.camera,
            _ => self.voice.microphone,
        };
        if !on && running != Switch::Off {
            self.voice.line.order(order)
        }
        cx.notify()
    }

    pub fn device_form(&self, page: bool, cx: &mut Context<Self>) -> Entity<Devices> {
        let scroll = match page {
            true => self.page_scroll.clone(),
            false => ScrollHandle::new(),
        };
        let view = form(cx, |workspace, cx| Devices {
            ear: Trial::Off,
            eye: Trial::Off,
            preview: None,
            chime: None,
            beat: None,
            workspace,
            found: None,
            stay: cx.focus_handle(),
            scroll,
            page,
        });
        let task = net::spawn(async { tokio::task::spawn_blocking(voice::find).await });
        let found = view.downgrade();
        cx.spawn(async move |_, cx| {
            let devices = task.await.ok().and_then(Result::ok).unwrap_or_default();
            found
                .update(cx, |s, cx| {
                    s.found = Some(devices);
                    cx.notify()
                })
                .ok();
        })
        .detach();
        view
    }

    fn devices(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let view = self.device_form(false, cx);
        let stay = view.read(cx).stay.clone();
        self.dialog("Thiết bị", view.into(), w, cx);
        w.focus(&stay, cx)
    }

    fn say(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if !self.voice.allowed || !self.connected() {
            return;
        }
        let text = self.voice.draft.read(cx).value().to_string();
        let name = self
            .data
            .as_ref()
            .map(|data| data.profile.full_name.clone());
        let voice = &mut self.voice;
        let Some(say) = voice.talk.say(&text, &name.unwrap_or_default()) else {
            return;
        };
        voice.unsent = false;
        voice.line.order(Order::Say(say));
        voice
            .draft
            .update(cx, |draft, cx| draft.set_value("", w, cx));
        voice.lines.scroll_to_bottom();
        cx.notify()
    }

    fn hotkey(&mut self, e: &KeystrokeEvent, w: &mut Window, cx: &mut Context<Self>) {
        let mods = e.keystroke.modifiers;
        if !(mods.control && mods.shift) || mods.alt || mods.platform {
            return;
        }
        match e.keystroke.key.as_str() {
            "m" if !(w.has_active_dialog(cx)
                && !self.dialog_call
                && self.voice.microphone == Switch::Off) =>
            {
                self.toggle_microphone(cx)
            }
            "l" => self.hang_up(w, cx),
            #[cfg(feature = "qa")]
            key if std::env::var_os("SPACELESS_QA_CONFLICT").is_some() && self.connected() => {
                if let Some(say) = self.voice.talk.sheet.conflict_fixture(key) {
                    self.voice.line.order(Order::Say(say));
                    if let Some(board) = &self.voice.board {
                        board.update(cx, |_, cx| cx.notify());
                    }
                }
            }
            _ => {}
        }
    }

    pub fn hide_films(&self, cx: &mut Context<Self>) {
        let shown = matches!(self.voice.call.room(), Some(room) if self.place == Place::Room(room));
        if shown {
            return;
        }
        for (identity, film) in &self.voice.films {
            let local = self
                .voice
                .members
                .iter()
                .any(|m| m.local && &m.identity == identity);
            if !local {
                film.read(cx).screen.show_at(0, 0)
            }
        }
    }

    pub(super) fn person_in_call(&self, data: &Snapshot, member: &Member) -> Option<Person> {
        if member.local {
            return Some(data.profile.clone());
        }
        data.person(owner(data, &member.identity)?).cloned()
    }

    fn tile(
        &self,
        data: &Snapshot,
        at: usize,
        member: &Member,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let person = self.person_in_call(data, member);
        let mut name = person
            .as_ref()
            .map_or("Người tham gia".into(), |p| p.full_name.clone());
        if member.local {
            name = format!("Bạn · {name}");
        }
        let state = match (member.microphone, member.speaking) {
            (false, _) => "Đã tắt mic",
            (true, true) => "Đang nói",
            (true, false) => "Mic đang bật",
        };
        let film = self.voice.films.get(&member.identity).cloned();
        let video = film.is_some();
        let tile = if self.wide { TILE } else { 320. };
        div()
            .id(("tile", at))
            .role(gpui::Role::ListItem)
            .aria_label(format!("{name}, {}", state.to_lowercase()))
            .relative()
            .w_full()
            .max_w(px(tile))
            .h(px(tile * 9. / 16.))
            .mb(px(GUTTER))
            .rounded(px(BOX))
            .bg(rgb(if video { INK } else { PANEL }))
            .border_1()
            .border_color(rgb(LINE))
            .when(member.speaking, |d| d.border_3().border_color(rgb(INK)))
            .when_some(person.clone().filter(|_| !member.local), |d, person| {
                d.cursor_pointer()
                    .on_click(cx.listener(move |s, _, w, cx| s.profile(person.clone(), w, cx)))
            })
            .child(match (film, &person) {
                (Some(film), _) => div().absolute().inset_0().child(film).into_any_element(),
                (None, Some(person)) => row()
                    .size_full()
                    .justify_center()
                    .child(self.portrait(
                        person,
                        if self.voice.panel && !self.wide {
                            TARGET
                        } else {
                            ENTRY + L
                        },
                        false,
                    ))
                    .into_any_element(),
                (None, None) => div().into_any_element(),
            })
            .child(
                row()
                    .absolute()
                    .left_0()
                    .bottom(px(-GUTTER))
                    .right_0()
                    .gap(px(XS))
                    .px(px(S))
                    .py(px(XS))
                    .rounded(px(RADIUS))
                    .bg(rgb(PAPER))
                    .child(
                        clipped(name, SMALL, INK)
                            .flex_1()
                            .min_w_0()
                            .font_weight(gpui::FontWeight::SEMIBOLD),
                    )
                    .when(!member.microphone, |d| {
                        d.child(icon(IconName::MicOff).size(px(L)))
                    })
                    .child(caption(
                        if member.microphone {
                            "Mic bật"
                        } else {
                            "Mic tắt"
                        },
                        SMALL,
                        DIM,
                    ))
                    .when(member.local, |d| {
                        d.child(caption(
                            match self.voice.camera {
                                Switch::On => "· Camera bật",
                                Switch::Off => "· Camera tắt",
                                Switch::Starting => "· Đang bật hình",
                            },
                            SMALL,
                            DIM,
                        ))
                    }),
            )
            .when(member.speaking, |d| {
                d.child(
                    row()
                        .absolute()
                        .top(px(S))
                        .right(px(S))
                        .gap(px(XS))
                        .px(px(S))
                        .py(px(XS))
                        .rounded(px(RADIUS))
                        .bg(rgb(INK))
                        .text_color(rgb(PAPER))
                        .child(icon(IconName::AudioLines).size(px(L)))
                        .child(caption("Đang nói", TIME, PAPER)),
                )
            })
    }

    fn company(&self, data: &Snapshot) -> impl IntoElement {
        let seats: Vec<_> = self
            .voice
            .members
            .iter()
            .enumerate()
            .map(|(at, member)| {
                let person = self.person_in_call(data, member);
                let name = match (&person, member.local) {
                    (_, true) => "Bạn".to_owned(),
                    (Some(person), _) => person.full_name.clone(),
                    _ => "Người tham gia".into(),
                };
                let (image, state) = match (member.speaking, member.microphone) {
                    (true, _) => (IconName::AudioLines, "đang nói"),
                    (_, true) => (IconName::Mic, "mic bật"),
                    _ => (IconName::MicOff, "mic tắt"),
                };
                row()
                    .id(("company", at))
                    .role(gpui::Role::ListItem)
                    .aria_label(format!("{name}, {state}"))
                    .flex_shrink_0()
                    .gap(px(XS))
                    .pl(px(XS))
                    .pr(px(S))
                    .h(px(MARK))
                    .rounded(px(RADIUS))
                    .border_2()
                    .border_color(rgb(if member.speaking { INK } else { PAPER }))
                    .when_some(person, |d, person| {
                        d.child(self.portrait(&person, PAD, false))
                    })
                    .child(clipped(name, SMALL, INK).max_w(px(SIDE / 2.)))
                    .child(icon(image).size(px(L)))
            })
            .collect();
        row()
            .id("company")
            .role(gpui::Role::List)
            .aria_label("Người trong cuộc gọi")
            .flex_shrink_0()
            .w_full()
            .overflow_x_scroll()
            .gap(px(XS))
            .px(px(M))
            .pt(px(XS))
            .children(seats)
    }

    fn control(
        id: &'static str,
        image: IconName,
        label: impl Into<gpui::SharedString>,
        tip: impl Into<gpui::SharedString>,
    ) -> Button {
        let label = label.into();
        Button::new(id)
            .ghost()
            .w(px(CHOICE))
            .px(px(XS))
            .h(px(ENTRY))
            .tooltip(tip.into())
            .accessibility_label(label.clone())
            .child(
                col()
                    .items_center()
                    .gap(px(XS))
                    .child(icon(image))
                    .child(caption(label, SMALL, INK))
                    .when(matches!(id, "mic" | "leave"), |d| {
                        d.child(caption(
                            if id == "mic" {
                                "Ctrl+Shift+M"
                            } else {
                                "Ctrl+Shift+L"
                            },
                            TIME,
                            DIM,
                        ))
                    }),
            )
    }

    pub(super) fn controls(
        &self,
        overlay: bool,
        cx: &mut Context<Self>,
    ) -> Option<gpui::AnyElement> {
        if !self.connected() {
            return None;
        }
        let sharing = share_caption(self.voice.share, self.voice.source.as_ref())
            .or_else(|| self.voice.share_ended.map(str::to_owned));
        let extra = if sharing.is_some() { MARK } else { 0. };
        let bar = col()
            .w_full()
            .bg(rgb(PAPER))
            .occlude()
            .when_some(sharing, |d, label| {
                d.child(
                    row()
                        .h(px(MARK))
                        .px(px(L))
                        .gap(px(S))
                        .justify_center()
                        .when(self.voice.share == Switch::Starting, |d| {
                            d.child(Spinner::new())
                        })
                        .child(
                            LiveRegion::new("sharing", label)
                                .flex_shrink(1.)
                                .min_w_0()
                                .truncate()
                                .text_size(px(LABEL)),
                        ),
                )
            })
            .child(self.call_controls(cx));
        Some(if overlay {
            div()
                .flex_shrink_0()
                .w_full()
                .h(px(ENTRY + L + 1. + extra))
                .child(gpui::deferred(bar).with_priority(20))
                .into_any_element()
        } else {
            bar.flex_shrink_0().into_any_element()
        })
    }

    fn call_controls(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let voice = &self.voice;
        let mic = match voice.microphone {
            Switch::On => (IconName::Mic, "Tắt mic"),
            Switch::Starting => (IconName::Mic, "Đang bật…"),
            Switch::Off => (IconName::MicOff, "Bật mic"),
        };
        let camera = match voice.camera {
            Switch::On => (IconName::Video, "Tắt camera"),
            Switch::Starting => (IconName::Video, "Đang bật…"),
            Switch::Off => (IconName::VideoOff, "Bật camera"),
        };
        let share = match voice.share {
            Switch::On => (
                IconName::MonitorOff,
                "Dừng chia sẻ",
                "Dừng chia sẻ màn hình",
            ),
            Switch::Starting => (IconName::MonitorUp, "Hủy chia sẻ", "Hủy khi đang bắt đầu"),
            Switch::Off => (IconName::MonitorUp, "Chia sẻ", "Chia sẻ màn hình"),
        };
        let deaf = match voice.deaf {
            true => (IconName::VolumeX, "Bật loa"),
            false => (IconName::Volume2, "Tắt loa"),
        };
        row()
            .id("controls")
            .role(gpui::Role::Toolbar)
            .aria_label("Điều khiển cuộc gọi")
            .flex_shrink_0()
            .flex_wrap()
            .justify_center()
            .gap(px(S))
            .pl(px(L))
            .pr(px(L))
            .py(px(S))
            .border_t_1()
            .border_color(rgb(LINE))
            .child(
                Self::control("mic", mic.0, mic.1, format!("{} (Ctrl+Shift+M)", mic.1))
                    .loading(voice.microphone == Switch::Starting)
                    .on_click(cx.listener(|s, _, _, cx| s.toggle_microphone(cx))),
            )
            .child(
                Self::control("camera", camera.0, camera.1, camera.1)
                    .loading(voice.camera == Switch::Starting)
                    .on_click(cx.listener(|s, _, _, cx| s.toggle_camera(cx))),
            )
            .child(
                Self::control("share", share.0, share.1, share.2)
                    .when(voice.share != Switch::Off, |b| {
                        b.border_2().border_color(rgb(INK))
                    })
                    .on_click(cx.listener(|s, _, w, cx| s.toggle_share(w, cx))),
            )
            .child(
                Self::control(
                    "deaf",
                    deaf.0,
                    deaf.1,
                    format!("{} cuộc gọi, giữ nguyên mic", deaf.1),
                )
                .on_click(cx.listener(|s, _, _, cx| s.toggle_deaf(cx))),
            )
            .child(
                Self::control(
                    "devices",
                    IconName::Settings2,
                    "Thiết bị",
                    "Chọn mic, loa và camera",
                )
                .on_click(cx.listener(|s, _, w, cx| s.devices(w, cx))),
            )
            .child(
                Self::control(
                    "leave",
                    IconName::PhoneOff,
                    "Rời phòng",
                    "Rời phòng thoại (Ctrl+Shift+L)",
                )
                .border_1()
                .border_color(rgb(DIM))
                .on_click(cx.listener(|s, _, w, cx| s.hang_up(w, cx))),
            )
    }

    pub(super) fn trouble_line(&self, cx: &mut Context<Self>) -> Option<gpui::AnyElement> {
        let (kind, message, settings) = self.voice.trouble.clone()?;
        let again = kind == Kind::Screen && self.voice.share == Switch::Off;
        Some(
            row()
                .flex_shrink_0()
                .justify_center()
                .gap(px(M))
                .px(px(L))
                .py(px(S))
                .border_t_1()
                .border_color(rgb(LINE))
                .child(icon(IconName::CircleAlert))
                .child(
                    LiveRegion::new("trouble", message)
                        .flex_shrink(1.)
                        .min_w_0()
                        .text_size(px(LABEL)),
                )
                .when(again, |d| {
                    d.child(
                        Button::new("share-again")
                            .h(px(MARK))
                            .label("Chọn lại")
                            .on_click(cx.listener(|s, _, w, cx| s.pick_share(w, cx))),
                    )
                })
                .when(settings, |d| {
                    d.child(
                        Button::new("privacy")
                            .h(px(MARK))
                            .label("Mở Cài đặt Windows")
                            .on_click(move |_, _, cx| cx.open_url(privacy(kind))),
                    )
                })
                .child(
                    tool("close-trouble", IconName::X, "Đóng thông báo").on_click(cx.listener(
                        |s, _, _, cx| {
                            s.voice.trouble = None;
                            cx.notify()
                        },
                    )),
                )
                .into_any_element(),
        )
    }

    pub fn showing_talk(&self) -> bool {
        self.voice.panel && matches!(self.place, Place::Room(id) if self.voice.call.is_in(id))
    }

    pub fn toggle_talk(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.voice.panel = !self.voice.panel;
        self.voice.unread = 0;
        if self.voice.panel && (!self.wide || self.voice.board_open) {
            self.members = false
        }
        if self.voice.panel && self.voice.allowed {
            self.voice.draft.update(cx, |input, cx| input.focus(w, cx));
        } else {
            w.focus(&self.voice.panel_focus, cx);
        }
        cx.notify()
    }

    fn talk_panel(&self, data: &Snapshot, room: &Room, cx: &mut Context<Self>) -> impl IntoElement {
        let voice = &self.voice;
        let lines = voice.talk.lines().iter().enumerate().map(|(at, line)| {
            let name = match voice.talk.mine(line) {
                true => format!("{} (Bạn)", line.name),
                false => line.name.clone(),
            };
            col()
                .id(("said", at))
                .role(gpui::Role::ListItem)
                .aria_label(format!("{name}: {}", line.text))
                .gap(px(XS))
                .child(
                    row()
                        .gap(px(S))
                        .child(
                            clipped(name, SMALL, INK)
                                .min_w_0()
                                .font_weight(gpui::FontWeight::SEMIBOLD),
                        )
                        .child(
                            caption(
                                match voice.talk.local_time(line) {
                                    Some(time) if voice.talk.mine(line) => {
                                        format!("Gửi lúc {time}")
                                    }
                                    Some(time) => format!("Nhận lúc {time}"),
                                    None => line
                                        .sent_at
                                        .and_then(|at| chrono::DateTime::from_timestamp(at, 0))
                                        .map(|time| {
                                            format!(
                                                "Lịch sử · {} {}",
                                                crate::clock::short(crate::clock::day(time)),
                                                crate::clock::hour(time)
                                            )
                                        })
                                        .unwrap_or_else(|| "Từ lịch sử phòng".to_owned()),
                                },
                                TIME,
                                DIM,
                            )
                            .flex_shrink_0(),
                        ),
                )
                .child(text(line.text.clone(), LABEL, INK))
        });
        let empty = voice.talk.lines().is_empty();
        col()
            .w(px(SIDE + GUTTER * 2.))
            .max_w(gpui::relative(0.55))
            .flex_shrink_0()
            .h_full()
            .border_l_1()
            .border_color(rgb(LINE))
            .child(
                title_bar(L)
                    .child(
                        heading(
                            if voice.allowed {
                                "Chat với cả phòng"
                            } else {
                                "Chat chỉ đọc"
                            },
                            LABEL,
                            2,
                        )
                        .flex_1(),
                    )
                    .when(!self.wide, |d| {
                        d.child(
                            Button::new("room-list")
                                .ghost()
                                .tab_stop(false)
                                .icon(icon(IconName::ArrowLeft))
                                .label(match voice.board_open {
                                    true => "Về bảng",
                                    false => "Các phòng",
                                })
                                .tooltip(match voice.board_open {
                                    true => "Đóng chat và trở lại bảng (Esc)",
                                    false => "Đóng chat và xem danh sách phòng (Esc)",
                                })
                                .on_click(cx.listener(|s, _, w, cx| s.toggle_talk(w, cx))),
                        )
                    })
                    .when(self.wide, |d| d.child(caption("Esc để đóng", TIME, DIM))),
            )
            .when(empty, |d| {
                d.child(col().flex_1().p(px(L)).child(text(
                    if voice.allowed {
                        "Chưa có tin nhắn. Mọi người trong phòng sẽ thấy tin bạn gửi."
                    } else {
                        "Chưa có tin nhắn."
                    },
                    LABEL,
                    DIM,
                )))
            })
            .when(!empty, |d| {
                d.child(
                    pane(
                        &voice.lines,
                        col()
                            .id("talk")
                            .role(gpui::Role::List)
                            .aria_label("Tin nhắn trong phòng thoại")
                            .size_full()
                            .gap(px(M))
                            .p(px(L))
                            .children(lines),
                    )
                    .flex_1(),
                )
            })
            .child(
                col()
                    .flex_shrink_0()
                    .gap(px(S))
                    .p(px(L))
                    .border_t_1()
                    .border_color(rgb(LINE))
                    .when(!voice.allowed, |d| {
                        d.child(LiveRegion::new("silent", SILENT).text_size(px(LABEL)))
                            .when_some(
                                data.rooms.iter().find(|other| {
                                    other.channel_id == room.channel_id
                                        && other.kind == RoomKind::Text
                                        && !other.is_read_only
                                }),
                                |d, other| {
                                    let id = other.room_id;
                                    d.child(
                                        Button::new("open-text-room")
                                            .h(px(AIR))
                                            .child(clipped(
                                                format!("Mở #{}", other.room_name),
                                                LABEL,
                                                INK,
                                            ))
                                            .on_click(cx.listener(move |s, _, w, cx| {
                                                s.open(Place::Room(id), w, cx)
                                            })),
                                    )
                                },
                            )
                    })
                    .when(voice.unsent, |d| {
                        d.child(
                            LiveRegion::new("unsent", "Chưa gửi được tin nhắn. Hãy thử lại.")
                                .text_size(px(LABEL)),
                        )
                    })
                    .when(voice.allowed, |d| {
                        d.child(
                            row()
                                .gap(px(S))
                                .child(div().flex_1().min_w_0().child(crate::edit::field(
                                    &voice.draft,
                                    Input::new(&voice.draft).aria_label("Tin nhắn phòng thoại"),
                                )))
                                .child(
                                    Button::new("say")
                                        .primary()
                                        .h(px(AIR))
                                        .child(caption(
                                            "Gửi",
                                            SMALL,
                                            if voice.draft.read(cx).value().trim().is_empty() {
                                                DIM
                                            } else {
                                                PAPER
                                            },
                                        ))
                                        .tooltip("Gửi tin nhắn phòng thoại (Enter)")
                                        .accessibility_label("Gửi tin nhắn phòng thoại")
                                        .disabled(voice.draft.read(cx).value().trim().is_empty())
                                        .on_click(cx.listener(|s, _, w, cx| s.say(w, cx))),
                                ),
                        )
                        .child(text(
                            "Người vào sau có thể đọc 100 tin gần nhất.",
                            SMALL,
                            DIM,
                        ))
                        .child(caption("Enter để gửi", SMALL, DIM))
                    }),
            )
    }

    pub fn talk_toggle(&self, room: Id, cx: &mut Context<Self>) -> Option<Button> {
        (self.direct_call.active.is_none() && self.connected() && self.voice.call.is_in(room)).then(|| {
            let unread = self.voice.unread;
            let label = match self.voice.panel {
                true if self.voice.board_open && !self.wide => "Đóng chat để trở lại bảng".into(),
                true if !self.wide => "Đóng chat để xem danh sách phòng".into(),
                true => "Ẩn trò chuyện phòng thoại".into(),
                false if unread > 0 => format!("Trò chuyện phòng thoại, {unread} tin mới"),
                false => "Trò chuyện phòng thoại".to_owned(),
            };
            Button::new("talk-toggle")
                .ghost()
                .icon(icon(IconName::MessageSquare))
                .h(px(AIR))
                .when(self.wide && unread == 0, |b| b.w(px(106.)))
                .when(!self.wide, |b| b.px(px(S)))
                .label(match (self.voice.panel, self.wide) {
                    (true, true) => "Đóng chat",
                    (_, true) => "Chat phòng",
                    _ => "Chat",
                })
                .children(badge(unread))
                .accessibility_label(label.clone())
                .tooltip(label)
                .track_focus(&self.voice.panel_focus)
                .when(self.voice.panel, |b| {
                    b.border_2().border_color(rgb(INK)).bg(rgb(PICK))
                })
                .on_click(cx.listener(|s, _, w, cx| s.toggle_talk(w, cx)))
        })
    }

    pub fn stage(&self, data: &Snapshot, room: &Room, cx: &mut Context<Self>) -> impl IntoElement {
        let id = room.room_id;
        let centre = || {
            col()
                .flex_1()
                .items_center()
                .justify_center()
                .gap(px(M))
                .p(px(GUTTER))
        };
        match &self.voice.call {
            Call::In(other, phase) if *other == id => {
                let mut tiles = Vec::new();
                let watched = self.watched_share(cx);
                for (at, member) in self.voice.members.iter().enumerate() {
                    tiles.push(match watched {
                        Some(_) => self.seat_tile(data, at, member, cx),
                        None => self.tile(data, at, member, cx).into_any_element(),
                    })
                }
                col()
                    .flex_1()
                    .min_h_0()
                    .child(
                        row()
                            .flex_1()
                            .min_h_0()
                            .items_stretch()
                            .child(
                                match self.voice.board.clone().filter(|_| self.showing_board()) {
                                Some(board) => col().flex_1().min_w_0().h_full().child(self.company(data)).child(div().flex_1().min_h_0().child(board)).into_any_element(),
                                None => col()
                                    .id("stage")
                                    .flex_1()
                                    .min_w_0()
                                    .overflow_y_scroll()
                                    .p(px(if self.voice.panel { S } else { PAD }))
                                    .gap(px(L))
                                    .when(
                                        *phase == Phase::Connected && self.voice.members.len() == 1,
                                        |d| {
                                            let status = match (self.voice.microphone == Switch::On,self.voice.camera == Switch::On) {
_ if self.voice.share == Switch::On => "Bạn đang ở một mình. Người vào sau sẽ thấy màn hình bạn chia sẻ.",
(true,true)=>"Bạn đang ở một mình. Người vào sau sẽ nghe và thấy bạn.",
(true,false)=>"Bạn đang ở một mình. Người vào sau sẽ nghe bạn.",
(false,true)=>"Bạn đang ở một mình. Người vào sau sẽ thấy bạn.",
(false,false)=>"Chỉ có bạn trong phòng. Mic và camera đang tắt."
};
d.child(LiveRegion::new("alone",status).text_size(px(SMALL)).text_color(rgb(INK)))
},
)
                                    .when(*phase == Phase::Reconnecting, |d| {
                                        d.child(
                                            row()
                                                .justify_center()
                                                .gap(px(S))
                                                .child(Spinner::new())
                                                .child(LiveRegion::new(
                                                    "again",
                                                    "Đang kết nối lại…",
                                                )),
                                        )
                                    })
                                    .child(
                                        row()
                                            .id("members-in-call")
                                            .role(gpui::Role::List)
                                            .aria_label("Thành viên phòng thoại")
                                            .flex_shrink_0()
                                            .map(|d| match watched {
                                                Some(_) => d.overflow_x_scroll().child(
                                                    row().flex_shrink_0().mx_auto().gap(px(XS)).children(tiles),
                                                ),
                                                None => d
                                                    .flex_wrap()
                                                    .justify_center()
                                                    .gap(px(L))
                                                    .children(tiles),
                                            }),
                                    )
                                    .children(watched).into_any_element(),
                            })
                            .when(self.voice.panel, |d| {
                                d.child(self.talk_panel(data, room, cx))
                            }),
                    )
                    .children(self.trouble_line(cx))
                    .into_any_element()
            }
            Call::Failed(other, message) if *other == id => centre()
                .child(heading(
                    if message == LOST {
                        "Đã ngắt kết nối phòng thoại"
                    } else {
                        "Chưa vào được phòng thoại"
                    },
                    TITLE,
                    2,
                ))
                .child(
                    LiveRegion::new("failed", message.clone())
                        .assertive()
                        .text_color(rgb(DIM)),
                )
                .child(
                    Button::new("rejoin")
                        .primary()
                        .large()
                        .h(px(TARGET))
                        .icon(icon(IconName::RefreshCw))
                        .label("Tham gia lại")
                        .on_click(cx.listener(move |s, _, w, cx| s.enter(id, w, cx))),
                )
                .into_any_element(),
            _ => {
                let people: Vec<_> = talking(data, id).collect();
                centre()
                    .child(strong(
                        if people.is_empty() {
                            "Chưa có ai trong phòng"
                        } else {
                            "Đang có người trong phòng"
                        },
                        TITLE,
                    ))
                    .children(people.into_iter().map(|person| {
                        row()
                            .gap(px(S))
                            .child(self.face(person, MARK))
                            .child(caption(person.full_name.clone(), LABEL, INK))
                    }))
                    .child(
                        Button::new("join-voice")
                            .primary()
                            .large()
                            .h(px(TARGET))
                            .icon(icon(IconName::Volume2))
                            .label("Tham gia")
                            .on_click(cx.listener(move |s, _, w, cx| s.dial(id, w, cx))),
                    )
                    .into_any_element()
            }
        }
    }

    pub fn call_bar(&self, data: &Snapshot, cx: &mut Context<Self>) -> Option<impl IntoElement> {
        let Call::In(room, phase) = self.voice.call.clone() else {
            return None;
        };
        if self.place == Place::Room(room) && phase != Phase::Joining {
            return None;
        }
        let name = data
            .room(room)
            .map_or(String::new(), |room| room.room_name.clone());
        let on = self.voice.microphone != Switch::Off;
        let status = match phase {
            Phase::Joining => "Đang kết nối…",
            Phase::Reconnecting => "Đang kết nối lại…",
            Phase::Connected if on => "Mic đang bật",
            Phase::Connected => "Mic đang tắt",
        };
        let joining = phase == Phase::Joining;
        let camera = self.voice.camera;
        let status = match camera {
            Switch::On => format!("{status} · Camera bật"),
            Switch::Off => format!("{status} · Camera tắt"),
            Switch::Starting => format!("{status} · Đang bật hình"),
        };
        let status = match self.voice.share {
            Switch::On => format!("{status} · Đang chia sẻ"),
            _ => status,
        };
        let preview = self.voice.local_film();
        Some(
            row()
                .id("call-bar")
                .role(gpui::Role::Region)
                .aria_label("Cuộc gọi đang diễn ra")
                .flex_shrink_0()
                .w_full()
                .flex_wrap()
                .justify_between()
                .gap(px(M))
                .px(px(L))
                .py(px(S))
                .border_t_1()
                .border_color(rgb(LINE))
                .bg(rgb(PANEL))
                .child(
                    row()
                        .min_w_0()
                        .gap(px(M))
                        .when(self.place != Place::Room(room), |d| {
                            d.child(
                                Button::new("return")
                                    .h(px(MARK))
                                    .px(px(S))
                                    .min_w_0()
                                    .tooltip(format!("Quay lại {name}"))
                                    .accessibility_label(format!("Quay lại {name}"))
                                    .child(
                                        row()
                                            .min_w_0()
                                            .gap(px(XS))
                                            .child(
                                                clipped(name, LABEL, INK)
                                                    .font_weight(gpui::FontWeight::SEMIBOLD),
                                            )
                                            .child(caption("· Về cuộc gọi", SMALL, INK)),
                                    )
                                    .on_click(cx.listener(move |s, _, w, cx| {
                                        s.open(Place::Room(room), w, cx)
                                    })),
                            )
                        })
                        .child(
                            LiveRegion::new(
                                "call-status",
                                if joining {
                                    "Đang kết nối…".to_owned()
                                } else {
                                    status
                                },
                            )
                            .w(px(match self.voice.share {
                                Switch::On => 250.,
                                _ => 150.,
                            }))
                            .flex_shrink_0()
                            .text_size(px(SMALL))
                            .text_color(rgb(DIM)),
                        )
                        .when_some(preview, |d, film| {
                            d.child(
                                div()
                                    .flex_shrink_0()
                                    .w(px(ENTRY + L))
                                    .h(px((ENTRY + L) * 9. / 16.))
                                    .rounded(px(RADIUS))
                                    .bg(rgb(INK))
                                    .child(film),
                            )
                        }),
                )
                .child(div().when(joining, |d| {
                    d.child(
                        Button::new("abort-call")
                            .label("Hủy kết nối")
                            .on_click(cx.listener(|s, _, w, cx| s.hang_up(w, cx))),
                    )
                })),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_source_is_explicit_even_while_viewing_someone_else() {
        let source = Some(("Bài giảng".to_string(), false));
        assert_eq!(share_caption(Switch::Off, source.as_ref()), None);
        assert_eq!(
            share_caption(Switch::Starting, source.as_ref()).as_deref(),
            Some("Đang bắt đầu chia sẻ · Bài giảng · Không âm thanh")
        );
        assert_eq!(
            share_caption(Switch::On, Some(&("Màn hình 2".into(), true))).as_deref(),
            Some("Bạn đang chia sẻ · Màn hình 2 · Có âm thanh")
        );
    }

    fn event(state: &str, session: &str) -> Event {
        serde_json::from_value(serde_json::json!({
            "type": "VOICE_STATE_UPDATE", "stream": "room:1", "revision": "1",
            "data": {"room_id": "1", "user_id": "2", "voice_session_id": session, "state": state}
        }))
        .unwrap()
    }

    #[test]
    fn only_the_current_session_ends_the_call() {
        assert!(ended(&event("ENDED", "9"), Some(Id(9))));
        assert!(ended(&event("REVOKING", "9"), Some(Id(9))));
        assert!(!ended(&event("ENDED", "8"), Some(Id(9))));
        assert!(!ended(&event("CONNECTED", "9"), Some(Id(9))));
        assert!(!ended(&event("ENDED", "9"), None));
    }

    #[test]
    fn switching_asks_only_when_connected_elsewhere() {
        let here = Call::In(Id(1), Phase::Connected);
        assert!(here.asks(Id(2), false));
        assert!(!here.asks(Id(2), true));
        assert!(!here.asks(Id(1), false));
        assert!(!Call::In(Id(1), Phase::Joining).asks(Id(2), false));
        assert!(Call::In(Id(1), Phase::Reconnecting).asks(Id(2), false));
        assert!(!Call::Failed(Id(1), String::new()).asks(Id(2), false));
        assert!(!Call::Idle.asks(Id(2), false));
    }

    #[test]
    fn missing_room_ends_even_a_background_or_connecting_call() {
        let mut data: Snapshot = serde_json::from_value(serde_json::json!({
            "profile": {"user_id": "1", "username": "an", "full_name": "An", "avatar_url": null},
            "channels": [], "categories": [], "rooms": [{"room_id":"5","channel_id":"2",
            "room_name":"Họp","type":"VOICE","is_private":true,"is_read_only":false,
            "last_message_sequence":"0","last_read_sequence":"0","unread_count":0}],
            "dms": [], "friends": [], "friend_requests": [], "blocks": [], "invitations": [],
            "revisions": {}, "voice_states": []
        }))
        .unwrap();
        let call = Call::In(Id(5), Phase::Connected);
        assert!(!call.lost_access(&data));
        data.rooms.clear();
        assert!(call.lost_access(&data));
        assert!(Call::In(Id(5), Phase::Joining).lost_access(&data));
        assert!(Call::In(Id(5), Phase::Reconnecting).lost_access(&data));
        assert!(!Call::Idle.lost_access(&data));
    }

    #[test]
    fn sidebar_follows_live_members_only_in_the_connected_room() {
        let members = [Member {
            identity: "voice-42".into(),
            local: false,
            microphone: false,
            speaking: false,
            camera: None,
        }];
        let call = Call::In(Id(5), Phase::Connected);
        assert!(call.listed(Id(5), Id(42), &members));
        assert!(!call.listed(Id(5), Id(43), &members));
        assert!(call.listed(Id(6), Id(43), &members));
        assert!(Call::In(Id(5), Phase::Reconnecting).listed(Id(5), Id(43), &members));
    }

    #[test]
    fn identities_belong_to_their_voice_session() {
        let data: Snapshot = serde_json::from_value(serde_json::json!({
            "profile": {"user_id": "1", "username": "an", "full_name": "An", "avatar_url": null},
            "channels": [], "categories": [], "rooms": [], "dms": [], "friends": [],
            "friend_requests": [], "blocks": [], "invitations": [], "revisions": {},
            "voice_states": [{"room_id": "5", "user_id": "7", "voice_session_id": "42", "state": "CONNECTED"}]
        }))
        .unwrap();
        assert_eq!(owner(&data, "voice-42"), Some(Id(7)));
        assert_eq!(owner(&data, "voice-43"), None);
        assert_eq!(owner(&data, "voice-42-screen"), None);
        assert_eq!(owner(&data, "42"), None);
    }
}
