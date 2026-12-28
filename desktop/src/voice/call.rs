use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::Duration,
};

use axum::http::Method;
use futures_util::StreamExt;
use livekit::{
    RoomDataStreamOptions, SendTextOptions, StreamReader,
    options::{VideoCodec, VideoEncoding},
    participant::ParticipantState,
    prelude::*,
    webrtc::{
        audio_source::{AudioSourceOptions, RtcAudioSource, native::NativeAudioSource},
        audio_stream::native::NativeAudioStream,
        video_source::RtcVideoSource,
    },
};
use serde::Deserialize;
use tokio::{
    sync::{
        mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel},
        watch,
    },
    task::JoinSet,
    time::{interval, timeout},
};
use tokio_util::{
    sync::{CancellationToken, DropGuard},
    task::AbortOnDropHandle,
};

use super::{
    Kind,
    audio::{self, Broken, Change, Microphone, Player, Told},
    camera::{self, Camera},
    mix::{JOIN, LEAVE, Mixer, RATE, Source},
    screen::Screen,
    share::{self, Offer, Step},
    talk::{self, Heard, Say},
};
use crate::{
    model::Id,
    net::{self, auth::Auth, workspace::Fault},
};

const TICK: Duration = Duration::from_millis(80);
const CONNECT: Duration = Duration::from_secs(25);
const READ: Duration = Duration::from_secs(15);
const LOST: &str = "Phòng thoại đã ngắt kết nối. Vui lòng tham gia lại.";
const SLOW: &str =
    "Kết nối phòng thoại hết thời gian chờ. Hãy kiểm tra mạng hoặc VPN rồi thử tham gia lại.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Joining,
    Connected,
    Reconnecting,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Switch {
    #[default]
    Off,
    Starting,
    On,
}

#[derive(Clone, Debug, Default, PartialEq, serde::Serialize, Deserialize)]
#[serde(default)]
pub struct Wish {
    pub microphone: Option<String>,
    pub speaker: Option<String>,
    pub camera: Option<String>,
}

#[derive(Clone)]
pub struct Member {
    pub identity: String,
    pub local: bool,
    pub microphone: bool,
    pub speaking: bool,
    pub camera: Option<Arc<Screen>>,
}

impl PartialEq for Member {
    fn eq(&self, other: &Self) -> bool {
        let screen = |member: &Self| member.camera.as_ref().map(Arc::as_ptr);
        self.identity == other.identity
            && self.local == other.local
            && self.microphone == other.microphone
            && self.speaking == other.speaking
            && screen(self) == screen(other)
    }
}

#[derive(Clone)]
pub struct Shared {
    pub owner: String,
    pub from: String,
    pub local: bool,
    pub sound: bool,
    pub screen: Arc<Screen>,
}

impl Shared {
    pub fn volume_key(&self) -> Option<&str> {
        (self.sound && !self.local).then_some(&self.from)
    }

    pub fn film(&self) -> String {
        format!("{}/share", self.from)
    }
}

impl PartialEq for Shared {
    fn eq(&self, other: &Self) -> bool {
        self.from == other.from
            && self.sound == other.sound
            && Arc::ptr_eq(&self.screen, &other.screen)
    }
}

pub enum Order {
    Microphone(bool),
    Camera(bool),
    Share(Option<Offer>),
    Deaf(bool),
    Volume(Source, u32),
    Wish(Wish),
    Say(Say),
}

pub enum News {
    Session(Id),
    Phase(Phase),
    Members(Vec<Member>),
    Microphone(Switch),
    Camera(Switch),
    Share(Switch, Option<String>),
    Quiet,
    Shares(Vec<Shared>),
    Refused(Kind, Broken),
    Changed(Kind, Change),
    Talking(bool),
    Ready,
    Unsent,
    Heard(String, Heard),
    Ended(Option<String>),
}

#[derive(Clone)]
struct Target {
    ticket: u64,
    direct: Option<Id>,
    room: Id,
    microphone: bool,
    wish: Wish,
}

pub struct Line {
    ticket: u64,
    target: watch::Sender<Option<Target>>,
    orders: UnboundedSender<(u64, Order)>,
}

impl Line {
    pub fn ticket(&self) -> u64 {
        self.ticket
    }

    pub fn join(&mut self, room: Id, microphone: bool, wish: Wish, direct: Option<Id>) {
        self.ticket += 1;
        self.target.send_replace(Some(Target {
            ticket: self.ticket,
            direct,
            room,
            microphone,
            wish,
        }));
    }

    pub fn leave(&mut self) {
        self.ticket += 1;
        self.target.send_replace(None);
    }

    pub fn order(&self, order: Order) {
        let _ = self.orders.send((self.ticket, order));
    }
}

#[derive(Deserialize)]
struct Grant {
    voice_session_id: Id,
    livekit_url: String,
    livekit_token: String,
}

type Post = UnboundedSender<(u64, News)>;

struct Engine {
    auth: Auth,
    target: watch::Receiver<Option<Target>>,
    orders: UnboundedReceiver<(u64, Order)>,
    post: Post,
}

enum End {
    Moved,
    Over(Option<String>),
}

fn over(message: &str) -> End {
    End::Over(Some(message.into()))
}

pub fn open(auth: Auth) -> (Line, UnboundedReceiver<(u64, News)>) {
    let (target, wanted) = watch::channel(None);
    let (orders, received) = unbounded_channel();
    let (post, news) = unbounded_channel();
    let engine = Engine {
        auth,
        target: wanted,
        orders: received,
        post,
    };
    net::spawn(engine.run());
    let line = Line {
        ticket: 0,
        target,
        orders,
    };
    (line, news)
}

fn explain(error: &RoomError) -> &'static str {
    let text = error.to_string();
    if text.contains("client error: 40") {
        "Quyền vào phòng đã hết hiệu lực. Hãy thử tham gia lại."
    } else if text.contains("imeout") || text.contains("timed out") {
        SLOW
    } else {
        "Không thể kết nối cuộc gọi. Hãy kiểm tra mạng, VPN hoặc tường lửa rồi thử tham gia lại."
    }
}

fn refused(fault: Fault) -> String {
    match fault.status {
        503 => "Dịch vụ hiện chưa thể xử lý yêu cầu tham gia phòng thoại. Vui lòng thử lại.".into(),
        _ => fault.message,
    }
}

impl Engine {
    async fn run(mut self) {
        let mut grant = None;
        while self.target.has_changed().is_ok() {
            let target = self.target.borrow_and_update().clone();
            if let Some(target) = target {
                let ticket = target.ticket;
                match self.call(target, &mut grant).await {
                    End::Moved => continue,
                    End::Over(message) => {
                        let _ = self.post.send((ticket, News::Ended(message)));
                    }
                }
            }
            self.release(grant.take()).await;
            let _ = self.target.changed().await;
        }
        self.release(grant).await
    }

    async fn release(&self, grant: Option<(Id, Id)>) {
        if let Some((room, session)) = grant {
            let path = format!("rooms/{room}/voice/leave?voice_session_id={session}");
            let retryable = |result: Result<(), Fault>| {
                matches!(
                    result,
                    Err(Fault {
                        status: 0 | 408 | 500..=599,
                        ..
                    })
                )
            };
            if retryable(self.auth.call::<()>(Method::DELETE, &path, None).await) {
                // Leave is scoped to this session. Don't delay a new join during backoff.
                let auth = self.auth.clone();
                tokio::spawn(async move {
                    for delay in [250, 750, 2000, 5000] {
                        tokio::time::sleep(Duration::from_millis(delay)).await;
                        if !retryable(auth.call::<()>(Method::DELETE, &path, None).await) {
                            break;
                        }
                    }
                });
            }
        }
    }

    fn moved(&self) -> bool {
        self.target.has_changed().unwrap_or(true)
    }

    async fn call(&mut self, target: Target, held: &mut Option<(Id, Id)>) -> End {
        let mut path = format!("rooms/{}/voice/join", target.room);
        if let Some(call) = target.direct {
            path.push_str(&format!("?call_id={call}"));
        }
        let grant: Grant = match self.auth.call(Method::POST, &path, None).await {
            Ok(grant) => grant,
            Err(fault) => return End::Over(Some(refused(fault))),
        };
        *held = Some((target.room, grant.voice_session_id));
        if self.moved() {
            return End::Moved;
        }
        let post = self.post.clone();
        let _ = post.send((target.ticket, News::Session(grant.voice_session_id)));
        #[cfg(feature = "qa")]
        if super::staged::on() && std::env::var_os("SPACELESS_QA_CALL").is_some() {
            return self.staged(target, grant.voice_session_id).await;
        }
        let mut options = RoomOptions::default();
        options.adaptive_stream = true;
        options.dynacast = true;
        options.data_stream =
            RoomDataStreamOptions::default().with_max_payload_byte_length(talk::SNAPSHOT);
        let (url, token) = (grant.livekit_url, grant.livekit_token);
        let mut joining = tokio::spawn(async move {
            let connect = Room::connect(&url, &token, options);
            timeout(CONNECT, connect).await
        });
        let joined = tokio::select! {
            joined = &mut joining => joined,
            _ = self.target.changed() => {
                // Stop SDK retries. A connection that won the race still needs closing.
                joining.abort();
                tokio::spawn(async move {
                    if let Ok(Ok(Ok((room, _)))) = joining.await {
                        let _ = room.close().await;
                    }
                });
                return End::Moved;
            }
        };
        let (room, events) = match joined {
            Ok(Ok(Ok(joined))) => joined,
            Ok(Ok(Err(error))) => return over(explain(&error)),
            _ => return over(SLOW),
        };
        let room = Arc::new(room);
        #[cfg(feature = "qa")]
        eprintln!("QA-LK joined");
        let path = format!(
            "rooms/{}/voice/screen?voice_session_id={}",
            target.room, grant.voice_session_id
        );
        let mut live = Live::start(room.clone(), target, post, (self.auth.clone(), path));
        #[cfg(feature = "qa")]
        static PROBED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        #[cfg(feature = "qa")]
        let probe = (super::staged::on()
            && std::env::var_os("SPACELESS_QA_RECONNECT").is_some()
            && !PROBED.swap(true, std::sync::atomic::Ordering::Relaxed))
        .then(|| {
            let room = room.clone();
            tokio::spawn(async move {
                use livekit::SimulateScenario;
                for scenario in [
                    SimulateScenario::SignalReconnect,
                    SimulateScenario::FullReconnect,
                ] {
                    tokio::time::sleep(std::time::Duration::from_secs(10)).await;
                    eprintln!("QA-LK injecting");
                    if room.simulate_scenario(scenario).await.is_err() {
                        break;
                    }
                }
            })
        });
        #[cfg(feature = "qa")]
        let _wire = std::env::var("SPACELESS_QA_WIRE")
            .ok()
            .filter(|_| super::staged::on())
            .map(|role| {
                AbortOnDropHandle::new(tokio::spawn(super::staged::boundaries(
                    room.clone(),
                    role == "send",
                )))
            });
        let end = live.serve(events, &mut self.orders, &mut self.target).await;
        #[cfg(feature = "qa")]
        if let Some(probe) = probe {
            probe.abort();
        }
        if self.target.borrow().is_none() || matches!(end, End::Over(_)) {
            live.mixer.leave();
            let player = live.player.take();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(1100)).await;
                drop(player);
            });
        }
        drop(live);
        tokio::spawn(async move { room.close().await });
        end
    }
}

#[cfg(feature = "qa")]
impl Engine {
    async fn staged(&mut self, target: Target, session: Id) -> End {
        let post = self.post.clone();
        let tell = move |news| {
            let _ = post.send((target.ticket, news));
        };
        let quiet = AudioSourceOptions {
            echo_cancellation: false,
            noise_suppression: false,
            auto_gain_control: false,
        };
        let source = NativeAudioSource::new(quiet, RATE, 1, 0);
        let echo = audio::echo();
        let mut microphone: Option<Microphone> = None;
        let mut filming: Option<(Camera, Arc<Screen>)> = None;
        let (mut others, mut shown, mut turn) = (Vec::new(), Vec::new(), 0u32);
        let mut shares: Vec<Shared> = Vec::new();
        let mut read = super::staged::heard_so_far(target.room);
        let mut tick = interval(TICK);
        let mode = std::env::var("SPACELESS_QA_CALL").unwrap_or_default();
        if mode == "slow" {
            tokio::select! {
                _ = self.target.changed() => return End::Moved,
                _ = tokio::time::sleep(Duration::from_secs(4)) => {}
            }
        }
        let sharing = mode == "share-volume";
        let volume = (mode == "volume" || sharing).then(Mixer::default);
        let quiet = mode == "quiet";
        tell(News::Phase(Phase::Connected));
        tell(News::Talking(!quiet));
        tell(News::Ready);
        loop {
            tokio::select! {
                _ = self.target.changed() => return End::Moved,
                order = self.orders.recv() => match order {
                    None => return End::Moved,
                    Some((ticket, Order::Microphone(on))) if ticket == target.ticket => {
                        microphone = None;
                        if on {
                            let told: Told = Arc::new(|_| {});
                            let opened = Microphone::start(None, source.clone(), echo.clone(), told);
                            microphone = opened.await.ok();
                        }
                        let on = microphone.is_some();
                        tell(News::Microphone(if on { Switch::On } else { Switch::Off }))
                    }
                    Some((ticket, Order::Camera(on))) if ticket == target.ticket => {
                        filming = None;
                        if on {
                            let screen = Arc::new(Screen::default());
                            let opened = Camera::start(None, camera::source(), screen.clone(), || {});
                            filming = opened.await.ok().map(|camera| (camera, screen));
                        }
                        let on = filming.is_some();
                        tell(News::Camera(if on { Switch::On } else { Switch::Off }))
                    }
                    Some((ticket, Order::Share(offer))) if ticket == target.ticket => {
                        match offer {
                            Some(offer) => {
                                tell(News::Share(Switch::Starting, None));
                                tokio::time::sleep(Duration::from_millis(900)).await;
                                match offer.origin {
                                    share::Origin::Window(3) => tell(News::Share(
                                        Switch::Off,
                                        Some("Cửa sổ đã đóng hoặc thu nhỏ. Hãy mở lại cửa sổ rồi chia sẻ.".into()),
                                    )),
                                    _ => {
                                        shares.push(Shared {
                                            owner: format!("voice-{session}"),
                                            from: format!("voice-{session}-screen"),
                                            local: true,
                                            sound: offer.sound,
                                            screen: Arc::new(Screen::default()),
                                        });
                                        tell(News::Share(Switch::On, None))
                                    }
                                }
                            }
                            None => {
                                shares.retain(|share| !share.local);
                                tell(News::Share(Switch::Off, None))
                            }
                        }
                        tell(News::Shares(shares.clone()))
                    }
                    Some((ticket, Order::Volume(source, percent))) if ticket == target.ticket => {
                        if let Some(mixer) = &volume {
                            mixer.set_volume(source, percent);
                            super::staged::measure_volume(mixer, &others, sharing);
                        }
                    }
                    Some((ticket, Order::Say(say))) if ticket == target.ticket => {
                        super::staged::say(target.room, session, &say)
                    }
                    Some(_) => {}
                },
                _ = tick.tick() => {}
            }
            turn += 1;
            for (from, heard) in super::staged::listen(target.room, session, &mut read) {
                tell(News::Heard(from, heard))
            }
            for (at, share) in shares.iter().enumerate() {
                if share.screen.shown() {
                    share.screen.draw(&camera::pattern(turn + at as u32 * 50))
                }
            }
            if (mode == "shares" || sharing)
                && shares.iter().filter(|share| !share.local).count() < others.len().min(2)
            {
                shares = others
                    .iter()
                    .take(2)
                    .map(|owner: &String| Shared {
                        owner: owner.clone(),
                        from: format!("{owner}-screen"),
                        local: false,
                        sound: true,
                        screen: Arc::new(Screen::default()),
                    })
                    .collect();
                tell(News::Shares(shares.clone()))
            }
            if turn % 25 == 1
                && let Ok(data) = self
                    .auth
                    .call::<serde_json::Value>(Method::GET, "bootstrap", None)
                    .await
            {
                let mut states = data["voice_states"].as_array().cloned().unwrap_or_default();
                if volume.is_some() {
                    states.sort_by(|a, b| a["user_id"].as_str().cmp(&b["user_id"].as_str()));
                }
                others = states
                    .iter()
                    .filter(|state| state["room_id"] == target.room.to_string())
                    .filter_map(|state| state["voice_session_id"].as_str())
                    .filter(|id| *id != session.to_string())
                    .map(|id| format!("voice-{id}"))
                    .collect();
                if let Some(mixer) = &volume {
                    super::staged::measure_volume(mixer, &others, sharing);
                }
                let before = shares.len();
                shares.retain(|share| share.local || others.contains(&share.owner));
                if shares.len() != before {
                    tell(News::Shares(shares.clone()))
                }
            }
            let mut members = vec![Member {
                identity: format!("voice-{session}"),
                local: true,
                microphone: microphone.is_some(),
                speaking: microphone
                    .as_ref()
                    .is_some_and(|open| open.meter.speaking()),
                camera: filming.as_ref().map(|(_, screen)| screen.clone()),
            }];
            members.extend(others.iter().map(|identity| Member {
                identity: identity.clone(),
                local: false,
                microphone: false,
                speaking: false,
                camera: None,
            }));
            if members != shown {
                shown = members.clone();
                tell(News::Members(members))
            }
        }
    }
}

type Filming = (Camera, LocalVideoTrack, Arc<Screen>);

enum Opened {
    Microphone(Result<Microphone, Broken>),
    Camera(Result<Filming, Broken>),
}

struct DeviceEvent<T>(CancellationToken, T);

impl<T> DeviceEvent<T> {
    fn current(self, discard: impl FnOnce(T)) -> Option<T> {
        if self.0.is_cancelled() {
            discard(self.1);
            None
        } else {
            Some(self.1)
        }
    }
}

fn replace_device(slot: &mut CancellationToken) -> CancellationToken {
    std::mem::take(slot).cancel();
    slot.clone()
}

struct Live {
    room: Arc<Room>,
    post: Post,
    ticket: u64,
    wish: Wish,
    mixer: Arc<Mixer>,
    echo: audio::Echo,
    player: Option<Player>,
    source: NativeAudioSource,
    voice: LocalAudioTrack,
    microphone: (Switch, Option<Microphone>),
    camera: (Switch, Option<Filming>),
    mic_choice: CancellationToken,
    camera_choice: CancellationToken,
    speaker_choice: CancellationToken,
    mic_open: Arc<tokio::sync::Mutex<()>>,
    opening: JoinSet<DeviceEvent<Opened>>,
    changes: UnboundedReceiver<DeviceEvent<(Kind, Change)>>,
    change: UnboundedSender<DeviceEvent<(Kind, Change)>>,
    sounds: HashMap<TrackSid, (Source, AbortOnDropHandle<()>)>,
    videos: HashMap<TrackSid, (Arc<Screen>, AbortOnDropHandle<()>)>,
    known: HashSet<String>,
    shown: Vec<Member>,
    ready: bool,
    allowed: bool,
    snapshots: UnboundedSender<(String, Option<String>)>,
    door: (Auth, String),
    sharing: Option<DropGuard>,
    steps: UnboundedReceiver<Step>,
    step: UnboundedSender<Step>,
    shares: Vec<Shared>,
}

fn screen_owner(identity: &str) -> Option<&str> {
    identity
        .strip_suffix("-screen")
        .filter(|owner| owner.starts_with("voice-"))
}

async fn send_snapshots(
    local: LocalParticipant,
    mut waiting: UnboundedReceiver<(String, Option<String>)>,
    post: Post,
    ticket: u64,
) {
    while let Some((text, to)) = waiting.recv().await {
        let everyone = to.is_none();
        let mut options = SendTextOptions::new_with_topic(talk::SNAPSHOTS);
        options.compress = Some(false);
        options.destination_identities = to.into_iter().map(ParticipantIdentity::from).collect();
        if local.send_text(&text, options).await.is_err() && everyone {
            let _ = post.send((ticket, News::Unsent));
        }
    }
}

impl Live {
    fn start(room: Arc<Room>, target: Target, post: Post, door: (Auth, String)) -> Self {
        let quiet = AudioSourceOptions {
            echo_cancellation: false,
            noise_suppression: false,
            auto_gain_control: false,
        };
        let source = NativeAudioSource::new(quiet, RATE, 1, 0);
        let voice = LocalAudioTrack::create_audio_track(
            "microphone",
            RtcAudioSource::Native(source.clone()),
        );
        let (change, changes) = unbounded_channel();
        let (snapshots, waiting) = unbounded_channel();
        let (step, steps) = unbounded_channel();
        let local = room.local_participant();
        tokio::spawn(send_snapshots(local, waiting, post.clone(), target.ticket));
        let mut live = Self {
            room,
            post,
            ticket: target.ticket,
            wish: target.wish,
            mixer: Arc::new(Mixer::default()),
            echo: audio::echo(),
            player: None,
            source,
            voice,
            microphone: Default::default(),
            camera: Default::default(),
            mic_choice: CancellationToken::new(),
            camera_choice: CancellationToken::new(),
            speaker_choice: CancellationToken::new(),
            mic_open: Default::default(),
            opening: JoinSet::new(),
            changes,
            change,
            sounds: HashMap::new(),
            videos: HashMap::new(),
            known: HashSet::new(),
            shown: Vec::new(),
            ready: false,
            allowed: true,
            snapshots,
            door,
            sharing: None,
            steps,
            step,
            shares: Vec::new(),
        };
        live.play();
        live.remember();
        live.tell(News::Phase(Phase::Connected));
        if target.microphone {
            live.switch_microphone(true);
        }
        live.refresh();
        live.mixer.chime(JOIN);
        live
    }

    fn tell(&self, news: News) {
        let _ = self.post.send((self.ticket, news));
    }

    fn told(&self, kind: Kind, choice: CancellationToken) -> Told {
        let change = self.change.clone();
        Arc::new(move |what| {
            let _ = change.send(DeviceEvent(choice.clone(), (kind, what)));
        })
    }

    fn play(&mut self) {
        let choice = replace_device(&mut self.speaker_choice);
        self.player = None;
        self.player = Some(Player::start(
            self.wish.speaker.clone(),
            self.mixer.clone(),
            self.echo.clone(),
            self.told(Kind::Speaker, choice),
        ))
    }

    fn remember(&mut self) {
        let people = self.room.remote_participants();
        self.known = people.keys().map(|identity| identity.to_string()).collect();
    }

    fn switch_microphone(&mut self, on: bool) {
        let choice = replace_device(&mut self.mic_choice);
        self.voice.mute();
        self.microphone = match on {
            true => (Switch::Starting, None),
            false => (Switch::Off, None),
        };
        self.tell(News::Microphone(self.microphone.0));
        if !on {
            return;
        }
        let local = self.room.local_participant();
        let (voice, source) = (self.voice.clone(), self.source.clone());
        let (wish, echo) = (self.wish.microphone.clone(), self.echo.clone());
        let told = self.told(Kind::Microphone, choice.clone());
        let gate = self.mic_open.clone();
        self.opening.spawn(async move {
            let _guard = gate.lock().await;
            let opened = async {
                let start = Microphone::start(wish, source, echo, told);
                let microphone = choice
                    .run_until_cancelled(start)
                    .await
                    .ok_or(Broken::Failed)??;
                let published = local
                    .track_publications()
                    .values()
                    .any(|known| known.source() == TrackSource::Microphone);
                if !published {
                    let options = TrackPublishOptions {
                        source: TrackSource::Microphone,
                        ..Default::default()
                    };
                    local
                        .publish_track(LocalTrack::Audio(voice), options)
                        .await
                        .map_err(|_| Broken::Failed)?;
                }
                Ok(microphone)
            };
            let result = opened.await;
            DeviceEvent(choice, Opened::Microphone(result))
        });
    }

    fn retire_camera(&self, (camera, track, _): Filming) {
        drop(camera);
        let local = self.room.local_participant();
        tokio::spawn(async move { local.unpublish_track(&track.sid()).await });
    }

    fn switch_camera(&mut self, on: bool) {
        let choice = replace_device(&mut self.camera_choice);
        if let Some(opened) = self.camera.1.take() {
            self.retire_camera(opened);
        }
        self.camera.0 = if on { Switch::Starting } else { Switch::Off };
        self.tell(News::Camera(self.camera.0));
        if !on {
            return;
        }
        let local = self.room.local_participant();
        let wish = self.wish.camera.clone();
        let told = self.told(Kind::Camera, choice.clone());
        self.opening.spawn(async move {
            let opened = async {
                let screen = Arc::new(Screen::default());
                let source = camera::source();
                let (picture, view) = (source.clone(), screen.clone());
                let start = Camera::start(wish, picture, view, move || told(Change::Gone));
                let camera = choice
                    .run_until_cancelled(start)
                    .await
                    .ok_or(Broken::Failed)??;
                let track =
                    LocalVideoTrack::create_video_track("camera", RtcVideoSource::Native(source));
                track.mute();
                let options = TrackPublishOptions {
                    source: TrackSource::Camera,
                    video_codec: VideoCodec::VP8,
                    simulcast: true,
                    video_encoding: Some(VideoEncoding {
                        max_bitrate: 1_700_000,
                        max_framerate: camera::RATE,
                    }),
                    ..Default::default()
                };
                local
                    .publish_track(LocalTrack::Video(track.clone()), options)
                    .await
                    .map_err(|_| Broken::Failed)?;
                Ok((camera, track, screen))
            };
            let result = opened.await;
            DeviceEvent(choice, Opened::Camera(result))
        });
    }

    fn share(&mut self, offer: Option<Offer>) {
        let Some(offer) = offer else {
            if let Some(guard) = self.sharing.take() {
                let token = guard.disarm();
                token.cancel();
                self.sharing = Some(token.drop_guard());
            }
            return;
        };
        if self.sharing.is_some() {
            return;
        }
        let cancel = CancellationToken::new();
        self.sharing = Some(cancel.clone().drop_guard());
        self.tell(News::Share(Switch::Starting, None));
        let (auth, path) = self.door.clone();
        let step = self.step.clone();
        tokio::spawn(async move {
            let tell = move |what| {
                let _ = step.send(what);
            };
            let grant = tokio::select! {
                _ = cancel.cancelled() => return tell(Step::Over(None)),
                grant = auth.call(Method::POST, &path, None) => grant,
            };
            match grant {
                Err(fault) => tell(Step::Over(Some(fault.message))),
                Ok(grant) => {
                    tokio::task::spawn_blocking(move || share::run(offer, grant, cancel, tell));
                }
            }
        });
    }

    fn shared(&mut self, step: Step) {
        match step {
            Step::Live => self.tell(News::Share(Switch::On, None)),
            Step::Silent => self.tell(News::Quiet),
            Step::Over(message) => {
                self.sharing = None;
                self.tell(News::Share(Switch::Off, message))
            }
        }
    }

    fn opened(&mut self, event: DeviceEvent<Opened>) {
        let Some(opened) = event.current(|stale| {
            if let Opened::Camera(Ok(camera)) = stale {
                self.retire_camera(camera);
            }
        }) else {
            return;
        };
        match opened {
            Opened::Microphone(Ok(microphone)) => {
                self.voice.unmute();
                self.microphone = (Switch::On, Some(microphone));
                self.tell(News::Microphone(Switch::On))
            }
            Opened::Microphone(Err(broken)) => {
                self.switch_microphone(false);
                self.tell(News::Refused(Kind::Microphone, broken))
            }
            Opened::Camera(Ok(opened)) => {
                opened.1.unmute();
                self.camera = (Switch::On, Some(opened));
                self.tell(News::Camera(Switch::On))
            }
            Opened::Camera(Err(broken)) => {
                self.switch_camera(false);
                self.tell(News::Refused(Kind::Camera, broken))
            }
        }
        self.refresh()
    }

    fn changed(&mut self, kind: Kind, change: Change) {
        match (kind, change) {
            (Kind::Microphone, Change::Gone) => self.switch_microphone(false),
            (Kind::Camera, Change::Gone) => self.switch_camera(false),
            _ => {}
        }
        self.tell(News::Changed(kind, change));
        self.refresh()
    }

    async fn obey(&mut self, order: Order) {
        match order {
            Order::Microphone(on) => self.switch_microphone(on),
            Order::Camera(on) => self.switch_camera(on),
            Order::Share(offer) => self.share(offer),
            Order::Deaf(deaf) => self.mixer.set_deaf(deaf),
            Order::Volume(source, percent) => self.mixer.set_volume(source, percent),
            Order::Wish(wish) => {
                let old = std::mem::replace(&mut self.wish, wish);
                if old.speaker != self.wish.speaker {
                    self.play()
                }
                if old.microphone != self.wish.microphone && self.microphone.0 != Switch::Off {
                    self.switch_microphone(true)
                }
                if old.camera != self.wish.camera && self.camera.0 != Switch::Off {
                    self.switch_camera(true)
                }
            }
            Order::Say(Say::Glance(text)) => {
                let packet = DataPacket {
                    payload: text.into_bytes(),
                    topic: Some(talk::EVENTS.into()),
                    reliable: false,
                    ..Default::default()
                };
                let _ = self.room.local_participant().publish_data(packet).await;
            }
            Order::Say(Say::Event(text)) => {
                let packet = DataPacket {
                    payload: text.into_bytes(),
                    topic: Some(talk::EVENTS.into()),
                    reliable: true,
                    ..Default::default()
                };
                let local = self.room.local_participant();
                if local.publish_data(packet).await.is_err() {
                    self.tell(News::Unsent)
                }
            }
            Order::Say(Say::Snapshot { text, to }) => {
                let _ = self.snapshots.send((text, to));
            }
        }
        self.refresh()
    }

    fn subscribed(&mut self, track: RemoteTrack, from: RemoteTrackPublication, identity: String) {
        let sid = from.sid();
        match track {
            RemoteTrack::Audio(track) => {
                let own = self.room.local_participant().identity().to_string();
                if screen_owner(&identity) == Some(&own) {
                    return;
                }
                let source = Source {
                    screen: from.source() == TrackSource::ScreenshareAudio,
                    identity,
                };
                let (mixer, name) = (self.mixer.clone(), source.clone());
                let mut frames = NativeAudioStream::new(track.rtc_track(), RATE as i32, 2);
                let task = tokio::spawn(async move {
                    while let Some(frame) = frames.next().await {
                        mixer.push(&name, &frame.data)
                    }
                });
                self.sounds
                    .insert(sid, (source, AbortOnDropHandle::new(task)));
            }
            RemoteTrack::Video(track) => {
                let screen = Arc::new(Screen::default());
                let task = tokio::spawn(screen.clone().receive(track, from));
                self.videos
                    .insert(sid, (screen, AbortOnDropHandle::new(task)));
            }
        }
    }

    fn unsubscribed(&mut self, sid: &TrackSid) {
        self.videos.remove(sid);
        if let Some((source, _)) = self.sounds.remove(sid) {
            self.mixer.remove(&source)
        }
    }

    fn members(&self) -> Vec<Member> {
        let local = self.room.local_participant();
        let meter = self.microphone.1.as_ref().map(|open| &open.meter);
        let mut members = vec![Member {
            identity: local.identity().to_string(),
            local: true,
            microphone: self.microphone.0 == Switch::On,
            speaking: meter.is_some_and(|meter| meter.speaking()),
            camera: self.camera.1.as_ref().map(|(_, _, screen)| screen.clone()),
        }];
        let mut others: Vec<_> = self.room.remote_participants().into_values().collect();
        others.sort_by_key(|person| (person.joined_at(), person.identity().to_string()));
        for person in others {
            let identity = person.identity().to_string();
            if screen_owner(&identity).is_some() {
                continue;
            }
            let tracks = person.track_publications();
            let active = |source| {
                tracks
                    .values()
                    .find(|track| track.source() == source && !track.is_muted())
            };
            let microphone = active(TrackSource::Microphone).is_some();
            let source = Source {
                identity: identity.clone(),
                screen: false,
            };
            members.push(Member {
                identity,
                local: false,
                microphone,
                speaking: microphone && self.mixer.speaking(&source),
                camera: active(TrackSource::Camera)
                    .and_then(|track| self.videos.get(&track.sid()))
                    .map(|(screen, _)| screen.clone()),
            })
        }
        members
    }

    fn showing(&self, members: &[Member]) -> Vec<Shared> {
        let mut shares = Vec::new();
        for person in self.room.remote_participants().into_values() {
            let from = person.identity().to_string();
            let owner = screen_owner(&from).unwrap_or(&from).to_owned();
            let Some(member) = members.iter().find(|member| member.identity == owner) else {
                continue;
            };
            let tracks = person.track_publications();
            let find = |source| tracks.values().find(|track| track.source() == source);
            let Some((screen, _)) = find(TrackSource::Screenshare)
                .filter(|track| !track.is_muted())
                .and_then(|track| self.videos.get(&track.sid()))
            else {
                continue;
            };
            shares.push(Shared {
                local: member.local,
                sound: !member.local
                    && find(TrackSource::ScreenshareAudio).is_some_and(|track| {
                        !track.is_muted() && self.sounds.contains_key(&track.sid())
                    }),
                screen: screen.clone(),
                owner,
                from,
            })
        }
        let place = |share: &Shared| members.iter().position(|m| m.identity == share.owner);
        shares.sort_by_key(place);
        shares
    }

    fn refresh(&mut self) {
        let members = self.members();
        let shares = self.showing(&members);
        if shares != self.shares {
            self.shares = shares.clone();
            self.tell(News::Shares(shares))
        }
        if members != self.shown {
            self.shown = members.clone();
            self.tell(News::Members(members))
        }
        let local = self.room.local_participant();
        let allowed = local
            .permission()
            .is_none_or(|permission| permission.can_publish_data);
        if allowed != self.allowed {
            self.allowed = allowed;
            self.tell(News::Talking(allowed))
        }
        if !self.ready && local.state() == ParticipantState::Active {
            self.ready = true;
            self.tell(News::Ready)
        }
    }

    fn hear(&mut self, event: RoomEvent) -> Option<End> {
        match event {
            RoomEvent::TrackSubscribed {
                track,
                publication,
                participant,
            } => self.subscribed(track, publication, participant.identity().to_string()),
            RoomEvent::TrackUnsubscribed { publication, .. } => {
                self.unsubscribed(&publication.sid())
            }
            RoomEvent::ParticipantConnected(person) => {
                let identity = person.identity().to_string();
                if screen_owner(&identity).is_none() && self.known.insert(identity) {
                    self.mixer.chime(JOIN)
                }
            }
            RoomEvent::ParticipantDisconnected(person) => {
                let identity = person.identity().to_string();
                if self.known.remove(&identity) && screen_owner(&identity).is_none() {
                    self.mixer.chime(LEAVE)
                }
            }
            RoomEvent::DataReceived {
                payload,
                topic: Some(topic),
                participant: Some(person),
                ..
            } if topic == talk::EVENTS => {
                if let Some(heard) = talk::event(&payload) {
                    self.tell(News::Heard(person.identity().to_string(), heard))
                }
            }
            RoomEvent::TextStreamOpened {
                reader,
                topic,
                participant_identity,
            } if topic == talk::SNAPSHOTS => {
                let (post, ticket) = (self.post.clone(), self.ticket);
                if let Some(reader) = reader.take() {
                    tokio::spawn(async move {
                        let read = timeout(READ, reader.read_all()).await;
                        if let Ok(Ok(text)) = read
                            && let Some(heard) = talk::snapshot(&text)
                        {
                            let from = participant_identity.to_string();
                            let _ = post.send((ticket, News::Heard(from, heard)));
                        }
                    });
                }
            }
            RoomEvent::Reconnecting => {
                #[cfg(feature = "qa")]
                eprintln!("QA-LK reconnecting");
                self.tell(News::Phase(Phase::Reconnecting))
            }
            RoomEvent::Reconnected => {
                #[cfg(feature = "qa")]
                eprintln!("QA-LK reconnected");
                self.remember();
                self.ready = false;
                self.tell(News::Phase(Phase::Connected))
            }
            RoomEvent::Disconnected { reason: _reason } => {
                #[cfg(feature = "qa")]
                eprintln!("QA-LK disconnected {_reason:?}");
                return Some(over(LOST));
            }
            _ => {}
        }
        self.refresh();
        None
    }

    async fn serve(
        &mut self,
        mut events: UnboundedReceiver<RoomEvent>,
        orders: &mut UnboundedReceiver<(u64, Order)>,
        target: &mut watch::Receiver<Option<Target>>,
    ) -> End {
        let mut tick = interval(TICK);
        loop {
            tokio::select! {
                _ = target.changed() => return End::Moved,
                event = events.recv() => {
                    let Some(event) = event else { return over(LOST) };
                    if let Some(end) = self.hear(event) {
                        return end;
                    }
                }
                order = orders.recv() => match order {
                    Some((ticket, order)) if ticket == self.ticket => self.obey(order).await,
                    Some(_) => {}
                    None => return End::Moved,
                },
                Some(step) = self.steps.recv() => self.shared(step),
                Some(event) = self.changes.recv() => {
                    if let Some((kind, change)) = event.current(drop) {
                        self.changed(kind, change)
                    }
                }
                Some(opened) = self.opening.join_next() => {
                    if let Ok(opened) = opened {
                        self.opened(opened)
                    }
                }
                _ = tick.tick() => self.refresh(),
            }
        }
    }
}

#[test]
fn switching_devices_retires_late_opens_without_disabling_the_new_device() {
    for newest_first in [false, true] {
        let mut camera = CancellationToken::new();
        let mut mic = CancellationToken::new();
        let independent = replace_device(&mut mic);
        let old = replace_device(&mut camera);
        let lost = DeviceEvent(old.clone(), (Kind::Camera, Change::Gone));
        let failure = DeviceEvent(old.clone(), Err::<(), _>(Broken::Busy));
        let new = replace_device(&mut camera);
        let mut opens = [DeviceEvent(old, "old"), DeviceEvent(new.clone(), "new")];
        if newest_first {
            opens.reverse();
        }
        let mut retired = Vec::new();
        let live: Vec<_> = opens
            .into_iter()
            .filter_map(|event| event.current(|track| retired.push(track)))
            .collect();
        assert_eq!(live, ["new"]);
        assert_eq!(retired, ["old"]);
        assert_eq!(lost.current(drop), None);
        assert_eq!(failure.current(drop), None);
        assert!(!independent.is_cancelled());
        let late = DeviceEvent(new, "new");
        replace_device(&mut camera);
        assert_eq!(late.current(drop), None);
    }
}

#[test]
fn only_a_remote_share_with_audio_exposes_its_volume() {
    let mut share = Shared {
        owner: "voice-12".into(),
        from: "voice-12-screen".into(),
        local: false,
        sound: true,
        screen: Arc::default(),
    };
    assert_eq!(share.volume_key(), Some("voice-12-screen"));
    share.sound = false;
    assert_eq!(share.volume_key(), None);
    share.sound = true;
    assert_eq!(share.volume_key(), Some("voice-12-screen"));
    share.local = true;
    assert_eq!(share.volume_key(), None);
}

#[test]
fn only_the_native_screen_identity_has_an_owner() {
    assert_eq!(screen_owner("voice-12-screen"), Some("voice-12"));
    assert_eq!(screen_owner("voice-12"), None);
    assert_eq!(screen_owner("screen"), None);
}
