mod capture;
mod encoder;
mod nv12;
mod sound;

use std::{
    sync::{Arc, atomic::Ordering::Acquire},
    time::{Duration, Instant},
};

use gpui::RenderImage;
use livekit::{
    options::{
        AudioEncoding, TrackPublishOptions, VideoCodec, VideoEncoderBackend, VideoEncoding,
        VideoPreset,
    },
    prelude::*,
    webrtc::{
        audio_source::RtcAudioSource,
        video_frame::{
            EncodedFrameType, EncodedVideoCodec, EncodedVideoFrame, NV12Buffer, VideoFrame,
            VideoRotation,
        },
        video_source::{RtcVideoSource, VideoResolution, native::NativeVideoSource},
    },
};
use serde::Deserialize;
use tokio::{runtime::Handle, time::timeout};
use tokio_util::sync::CancellationToken;

use capture::Capture;
use sound::Sound;

const RATE: f64 = 30.;
const REPEAT: Duration = Duration::from_millis(500);
const FIRST: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Origin {
    Window(isize),
    Monitor(isize),
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Quality {
    Sd,
    #[default]
    Hd,
    Qhd,
}

impl Quality {
    fn fps(self) -> u32 {
        match self {
            Self::Qhd => 60,
            Self::Sd | Self::Hd => 30,
        }
    }

    fn limit(self) -> (u32, u32) {
        match self {
            Self::Sd => (1280, 720),
            Self::Hd => (1920, 1080),
            Self::Qhd => (2560, 1440),
        }
    }

    fn rates(self) -> (u64, VideoPreset) {
        match self {
            Self::Qhd => (24_000_000, VideoPreset::new(1280, 720, 3_500_000, RATE)),
            Self::Sd => (3_500_000, VideoPreset::new(960, 540, 1_000_000, RATE)),
            Self::Hd => (6_000_000, VideoPreset::new(1280, 720, 2_000_000, RATE)),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Choice {
    pub origin: Origin,
    pub name: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Offer {
    pub origin: Origin,
    pub quality: Quality,
    pub sound: bool,
}

#[derive(Deserialize)]
pub struct Grant {
    livekit_url: String,
    livekit_token: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Step {
    Live,
    Silent,
    Over(Option<String>),
}

#[cfg(feature = "qa")]
fn fixture_window() -> Option<Result<Choice, String>> {
    let title = std::env::var_os("SPACELESS_QA_CAPTURE_WINDOW")?;
    let pid = std::env::var("SPACELESS_QA_CAPTURE_PID")
        .ok()
        .and_then(|v| v.parse::<u32>().ok());
    Some(capture::list().and_then(|choices| {
        choices
            .into_iter()
            .find(|choice| {
                let Origin::Window(handle) = choice.origin else {
                    return false;
                };
                let mut owner = 0;
                unsafe {
                    windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(
                        windows::Win32::Foundation::HWND(handle as _),
                        Some(&mut owner),
                    );
                }
                owner != 0
                    && Some(owner) == pid
                    && choice.name.starts_with("SpaceLess QA ")
                    && title == choice.name.as_str()
            })
            .ok_or_else(|| "Không tìm thấy cửa sổ thử.".to_string())
    }))
}

pub fn list() -> Result<Vec<Choice>, String> {
    #[cfg(feature = "qa")]
    if super::staged::on() {
        if let Some(choice) = fixture_window() {
            return choice.map(|item| vec![item]);
        }
        return Ok(super::staged::choices());
    }
    capture::list()
}

pub const DENIED: &str = "Không có quyền chụp. Kiểm tra quyền rồi tải lại.";

pub fn peek(origin: Origin) -> Result<Arc<RenderImage>, String> {
    #[cfg(feature = "qa")]
    if super::staged::on() {
        match fixture_window() {
            None => return super::staged::peek(origin),
            Some(Ok(choice)) if choice.origin == origin => {}
            _ => return Err("Nguồn thử không còn khả dụng.".into()),
        }
    }
    let picture = capture::peek(origin)?;
    Ok(Arc::new(RenderImage::new([image::Frame::new(picture)])))
}

pub fn run(offer: Offer, grant: Grant, cancel: CancellationToken, tell: impl Fn(Step)) {
    let result = share(offer, &grant, &cancel, &tell);
    tell(Step::Over(result.err().filter(|_| !cancel.is_cancelled())))
}

fn failed_audio(sound: &mut Option<(Sound, LocalAudioTrack)>) -> Option<LocalAudioTrack> {
    let (_, track) = sound.take_if(|(source, _)| source.failed.load(Acquire))?;
    track.mute();
    Some(track)
}

#[test]
fn a_failed_loopback_mutes_and_retires_only_its_audio_once() {
    crate::net::block_on(async {
        let source = Sound::new();
        let failed = source.failed.clone();
        let track = LocalAudioTrack::create_audio_track(
            "screen-audio",
            RtcAudioSource::Native(source.source.clone()),
        );
        let mut audio = Some((source, track.clone()));
        assert!(failed_audio(&mut audio).is_none());
        assert!(!track.is_muted());
        failed.store(true, std::sync::atomic::Ordering::Release);
        let retired = failed_audio(&mut audio).unwrap();
        assert!(track.is_muted());
        assert_eq!(retired.sid(), track.sid());
        assert!(failed_audio(&mut audio).is_none());
    });
}

#[derive(Default)]
struct CpuPace {
    previous: Option<(Instant, u64, u64)>,
    pressure: u8,
}

impl CpuPace {
    fn sample(&mut self, now: Instant) -> Option<u64> {
        use windows::Win32::{Foundation::FILETIME, System::Threading::GetSystemTimes};
        if self
            .previous
            .is_some_and(|(at, _, _)| now - at < Duration::from_secs(1))
        {
            return None;
        }
        let (mut idle, mut kernel, mut user) = (
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
        );
        unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.ok()?;
        let ticks = |v: FILETIME| u64::from(v.dwHighDateTime) << 32 | u64::from(v.dwLowDateTime);
        let idle = ticks(idle);
        let total = ticks(kernel) + ticks(user);
        let (_, old_idle, old_total) = self.previous.replace((now, idle, total))?;
        let idle_pct = idle
            .checked_sub(old_idle)?
            .saturating_mul(100)
            .checked_div(total.checked_sub(old_total)?)?;
        Some(self.adjust(idle_pct))
    }

    fn adjust(&mut self, idle_pct: u64) -> u64 {
        if idle_pct <= 10 {
            self.pressure = (self.pressure + 1).min(5);
        } else if idle_pct >= 25 {
            self.pressure = self.pressure.saturating_sub(1);
        }
        match self.pressure {
            0..=1 => 30,
            2..=3 => 24,
            _ => 15,
        }
    }
}

#[test]
fn software_pacing_recovers_with_headroom() {
    let mut cpu = CpuPace::default();
    assert_eq!(
        [5, 5, 8, 9, 16, 30, 35, 40].map(|idle| cpu.adjust(idle)),
        [30, 24, 24, 15, 15, 24, 24, 30]
    );
}

fn share(
    offer: Offer,
    grant: &Grant,
    cancel: &CancellationToken,
    tell: &impl Fn(Step),
) -> Result<(), String> {
    #[cfg(feature = "qa")]
    if super::staged::on()
        && (offer.sound
            || !matches!(fixture_window(), Some(Ok(choice)) if choice.origin==offer.origin))
    {
        return Err("Chỉ cho phép chia sẻ cửa sổ thử không âm thanh.".into());
    }
    let mut options = RoomOptions::default();
    options.auto_subscribe = false;
    let runtime = Handle::current();
    let joining = Room::connect(&grant.livekit_url, &grant.livekit_token, options);
    let joined = runtime.block_on(async {
        tokio::select! {
            _ = cancel.cancelled() => None,
            joined = timeout(Duration::from_secs(14), joining) => Some(joined),
        }
    });
    let Some(joined) = joined else {
        return Ok(());
    };
    let (room, mut events) = joined
        .map_err(|_| "Quá thời gian kết nối để chia sẻ màn hình. Hãy thử lại.")?
        .map_err(|_| "Không kết nối được phòng thoại để chia sẻ màn hình. Hãy thử lại.")?;
    let mut sound = None;
    let result = (|| {
        let mut software = false;
        let mut audio_started = false;
        let mut live = false;
        while !cancel.is_cancelled() {
            let quality = if software { Quality::Sd } else { offer.quality };
            let fps = quality.fps();
            let mut pace = Duration::from_nanos(1_000_000_000 / u64::from(fps));
            let (max_bitrate, low) = quality.rates();
            let mut capture = Capture::open(offer.origin, quality.limit(), fps)?;
            let (width, height) = capture.size();
            let resolution = VideoResolution { width, height };
            let mut encoder = if software {
                None
            } else {
                encoder::Encoder::new(&capture, fps, max_bitrate as u32)
            };
            if !software && encoder.is_none() {
                software = true;
                continue;
            }
            let direct = encoder.is_some();
            let source = if direct {
                NativeVideoSource::new_encoded(resolution.clone())
            } else {
                NativeVideoSource::new(resolution.clone(), false)
            };
            let video = LocalVideoTrack::create_video_track(
                "screen",
                RtcVideoSource::Native(source.clone()),
            );
            let options = TrackPublishOptions {
                source: TrackSource::Screenshare,
                video_codec: if direct {
                    VideoCodec::H264
                } else {
                    VideoCodec::VP8
                },
                video_encoder: if direct {
                    VideoEncoderBackend::PreEncoded
                } else {
                    VideoEncoderBackend::Software
                },
                simulcast: !direct,
                simulcast_layers: (!direct).then_some(vec![low]),
                video_encoding: Some(VideoEncoding {
                    max_bitrate,
                    max_framerate: f64::from(fps),
                }),
                ..Default::default()
            };
            let local = room.local_participant();
            let publish = local.publish_track(LocalTrack::Video(video), options);
            let publication = runtime
                .block_on(async { timeout(Duration::from_secs(12), publish).await })
                .map_err(|_| "Quá thời gian bắt đầu chia sẻ màn hình. Hãy thử lại.")?
                .map_err(|_| "Phòng thoại từ chối luồng chia sẻ màn hình.")?;
            let mut video_sid = publication.sid();
            if offer.sound && !audio_started && !cancel.is_cancelled() {
                audio_started = true;
                let opened = Sound::start(sound::target(offer.origin)?)?;
                let audio = LocalAudioTrack::create_audio_track(
                    "screen-audio",
                    RtcAudioSource::Native(opened.source.clone()),
                );
                sound = Some((opened, audio.clone()));
                let options = TrackPublishOptions {
                    source: TrackSource::ScreenshareAudio,
                    audio_encoding: Some(AudioEncoding {
                        max_bitrate: 96_000,
                    }),
                    dtx: false,
                    ..Default::default()
                };
                let publish = local.publish_track(LocalTrack::Audio(audio), options);
                runtime
                    .block_on(async { timeout(Duration::from_secs(8), publish).await })
                    .map_err(|_| "Quá thời gian bắt đầu phát âm thanh chia sẻ. Hãy thử lại.")?
                    .map_err(|_| "Phòng thoại từ chối âm thanh chia sẻ.")?;
            }
            let withdraw = |sid| {
                let sender = local.clone();
                runtime.spawn(async move {
                    let _ = sender.unpublish_track(&sid).await;
                });
            };
            let start = Instant::now();
            let (mut next, mut sent) = (start, None::<Instant>);
            let mut picture: Option<VideoFrame<NV12Buffer>> = None;
            let mut applied = max_bitrate as u32;
            let mut target = applied;
            let mut last_rate = start;
            let mut need_key = true;
            let mut last_key = None::<Instant>;
            let mut cpu = CpuPace::default();
            while !cancel.is_cancelled() {
                if sent.is_none() && start.elapsed() > FIRST {
                    return Err("Chưa gửi được hình đầu tiên. Hãy thử lại.".into());
                }
                while let Ok(event) = events.try_recv() {
                    match event {
                        RoomEvent::Disconnected { .. } => {
                            return Err("Mất kết nối nên đã dừng chia sẻ màn hình.".into());
                        }
                        RoomEvent::LocalTrackRepublished { publication, .. }
                            if publication.source() == TrackSource::Screenshare =>
                        {
                            video_sid = publication.sid()
                        }
                        RoomEvent::LocalTrackRepublished { publication, .. }
                            if sound.is_none()
                                && publication.source() == TrackSource::ScreenshareAudio =>
                        {
                            publication.mute();
                            withdraw(publication.sid())
                        }
                        _ => {}
                    }
                }
                if let Some(track) = failed_audio(&mut sound) {
                    withdraw(track.sid());
                    tell(Step::Silent)
                }
                std::thread::sleep(next.saturating_duration_since(Instant::now()));
                let changed = capture.update()?;
                let now = Instant::now();
                if let Some(enc) = encoder.as_mut() {
                    need_key |= source.take_keyframe_request();
                    let force =
                        need_key && last_key.is_none_or(|t| now - t >= Duration::from_millis(300));
                    if !changed && sent.is_none_or(|at| !force && now - at < REPEAT) {
                        continue;
                    }
                    if let Some(rate) = source.take_rate_control_request() {
                        if rate.target_bitrate_bps > 0 {
                            target = rate.target_bitrate_bps.clamp(150_000, max_bitrate) as u32;
                        }
                    }
                    if applied.abs_diff(target) >= applied / 12
                        && now - last_rate >= Duration::from_millis(250)
                    {
                        if enc.set_rate(target, fps).is_err() {
                            break;
                        }
                        applied = target;
                        last_rate = now;
                    }
                    let timestamp = (now - start).as_micros() as i64 + 1;
                    let Ok((payload, key)) = enc.encode(timestamp, force) else {
                        break;
                    };
                    if key {
                        last_key = Some(now);
                        need_key = false;
                    }
                    next = (next + pace).max(now);
                    if !source.capture_encoded_frame(&EncodedVideoFrame {
                        codec: EncodedVideoCodec::H264,
                        payload: &payload,
                        timestamp_us: timestamp,
                        frame_type: if key {
                            EncodedFrameType::Key
                        } else {
                            EncodedFrameType::Delta
                        },
                        resolution: resolution.clone(),
                        frame_metadata: None,
                    }) {
                        need_key = true;
                        continue;
                    }
                } else {
                    if let Some(rate) = cpu.sample(now) {
                        pace = Duration::from_nanos(1_000_000_000 / rate);
                    }
                    if changed {
                        let mut buffer = NV12Buffer::new(width, height);
                        let (luma, chroma) = buffer.strides();
                        let (y, uv) = buffer.data_mut();
                        capture.read((y, luma as usize), (uv, chroma as usize))?;
                        picture = Some(VideoFrame {
                            rotation: VideoRotation::VideoRotation0,
                            timestamp_us: 0,
                            frame_metadata: None,
                            buffer,
                        });
                        next = (next + pace).max(now)
                    } else if sent.is_some_and(|at| now - at < REPEAT) {
                        continue;
                    }
                    let Some(picture) = &picture else { continue };
                    source.capture_frame(picture);
                }
                sent = Some(now);
                if !live {
                    live = true;
                    tell(Step::Live)
                }
            }
            if cancel.is_cancelled() {
                break;
            }
            drop(encoder);
            runtime
                .block_on(async {
                    timeout(Duration::from_secs(5), local.unpublish_track(&video_sid)).await
                })
                .map_err(|_| "Quá thời gian chuyển sang mã hóa CPU.")?
                .map_err(|_| "Không gỡ được luồng video cũ.")?;
            software = true;
        }
        Ok(())
    })();
    drop(sound);
    let _ = runtime.block_on(async { timeout(Duration::from_secs(4), room.close()).await });
    result
}
#[test]
fn game_share_profiles() {
    assert_eq!(Quality::Qhd.limit(), (2560, 1440));
    assert_eq!(Quality::Qhd.fps(), 60);
    assert_eq!(Quality::Qhd.rates().0, 24_000_000);
    assert_eq!(Quality::Sd.fps(), 30);
    assert_eq!(Quality::Hd.fps(), 30);
}

#[test]
#[ignore = "Requires an explicit window, a private LiveKit grant and a receiver"]
fn cloud_window_benchmark() {
    let origin = Origin::Window(std::env::var("QA_WINDOW_HANDLE").unwrap().parse().unwrap());
    let title = std::env::var("QA_WINDOW_TITLE").unwrap();
    assert!(
        capture::list()
            .unwrap()
            .iter()
            .any(|c| c.origin == origin && c.name == title)
    );
    let seconds: u64 = std::env::var("QA_DURATION").unwrap().parse().unwrap();
    assert!((1..=1800).contains(&seconds));
    let grant = Grant {
        livekit_url: std::env::var("QA_LIVEKIT_URL").unwrap(),
        livekit_token: std::env::var("QA_PUBLISH_TOKEN").unwrap(),
    };
    let quality = match std::env::var("QA_QUALITY").as_deref() {
        Ok("sd") => Quality::Sd,
        Ok("qhd") => Quality::Qhd,
        _ => panic!("Expected sd or qhd"),
    };
    let runtime = crate::net::block_on(async { Handle::current() });
    let _guard = runtime.enter();
    let cancel = CancellationToken::new();
    let timer = cancel.clone();
    runtime.spawn(async move {
        tokio::time::sleep(Duration::from_secs(seconds)).await;
        timer.cancel();
    });
    let offer = Offer {
        origin,
        quality,
        sound: false,
    };
    share(offer, &grant, &cancel, &|step| eprintln!("{step:?}")).unwrap();
    assert!(cancel.is_cancelled());
}
