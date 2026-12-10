use super::CaptureQuality;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartRequest {
    id: String,
    source_id: String,
    quality: CaptureQuality,
    #[serde(default)]
    share_audio: bool,
    url: String,
    token: String,
}

#[derive(Clone, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Status {
    Starting,
    Sharing {
        width: u32,
        height: u32,
        frames: u64,
        audio_failed: bool,
        #[cfg(all(windows, feature = "native-screen-share"))]
        capture: CaptureReport,
        #[cfg(all(windows, feature = "native-screen-share"))]
        transport: super::send_stats::Report,
    },
    Stopped {
        error: Option<String>,
    },
}

/// Capture-loop rates since the previous status, to tell slow capture apart from encoder drops.
#[cfg(all(windows, feature = "native-screen-share"))]
#[derive(Clone, Default, Serialize)]
pub struct CaptureReport {
    /// New desktop pictures read from Windows Graphics Capture per second.
    new_fps: f64,
    /// Frames handed to WebRTC per second, including repeats of a static picture.
    sent_fps: f64,
    /// Average time to read a picture back from the GPU.
    read_ms: f64,
    /// Longest wait for Windows Graphics Capture to deliver a picture.
    max_wait_ms: f64,
    /// Longest gap between two frames handed to WebRTC.
    max_gap_ms: f64,
}

#[tauri::command]
pub fn native_screen_available() -> bool {
    #[cfg(all(windows, feature = "native-screen-share"))]
    return native::available();
    #[cfg(not(all(windows, feature = "native-screen-share")))]
    false
}

#[tauri::command]
pub async fn native_screen_start(
    webview: tauri::Webview,
    request: StartRequest,
) -> Result<(), String> {
    #[cfg(all(windows, feature = "native-screen-share"))]
    return native::start(webview, request).await;
    #[cfg(not(all(windows, feature = "native-screen-share")))]
    {
        let _ = (
            webview,
            request.id,
            request.source_id,
            request.quality,
            request.share_audio,
            request.url,
            request.token,
        );
        Err("Máy này chưa hỗ trợ chia sẻ màn hình trong ứng dụng.".into())
    }
}

#[tauri::command]
pub fn native_screen_status(id: String) -> Status {
    #[cfg(all(windows, feature = "native-screen-share"))]
    return native::status(&id);
    #[cfg(not(all(windows, feature = "native-screen-share")))]
    {
        let _ = id;
        Status::Stopped { error: None }
    }
}

#[tauri::command]
pub async fn native_screen_stop(id: String) {
    #[cfg(all(windows, feature = "native-screen-share"))]
    native::stop(&id).await;
    #[cfg(not(all(windows, feature = "native-screen-share")))]
    let _ = id;
}

#[cfg(all(windows, feature = "native-screen-share"))]
mod native {
    use super::CaptureReport;
    use super::{StartRequest, Status};
    use crate::screen_capture::{
        audio::ScreenAudio, desktop::GpuCapture, send_stats, CaptureQuality,
    };
    use livekit::{
        options::{
            AudioEncoding, TrackPublishOptions, VideoCodec, VideoEncoderBackend, VideoEncoding,
            VideoPreset,
        },
        prelude::*,
        webrtc::{
            audio_source::RtcAudioSource,
            video_frame::{NV12Buffer, VideoFrame, VideoRotation},
            video_source::{native::NativeVideoSource, RtcVideoSource, VideoResolution},
        },
    };
    use std::{
        fs::{File, OpenOptions},
        io::Write,
        sync::{Arc, Mutex, MutexGuard},
        thread::sleep,
        time::{Duration, Instant, SystemTime, UNIX_EPOCH},
    };
    use tokio::sync::{oneshot, watch};
    use tokio_util::sync::CancellationToken;

    struct Session {
        id: String,
        cancel: CancellationToken,
        status: watch::Receiver<Status>,
    }
    static ACTIVE: Mutex<Option<Session>> = Mutex::new(None);

    fn active() -> MutexGuard<'static, Option<Session>> {
        ACTIVE.lock().unwrap_or_else(|error| error.into_inner())
    }

    pub(super) fn status(id: &str) -> Status {
        active()
            .as_ref()
            .filter(|session| session.id == id)
            .map(|session| session.status.borrow().clone())
            .unwrap_or(Status::Stopped { error: None })
    }

    pub(super) async fn stop(id: &str) {
        let mut state = {
            let session = active();
            let Some(session) = session.as_ref().filter(|session| session.id == id) else {
                return;
            };
            session.cancel.cancel();
            session.status.clone()
        };
        let _ = state
            .wait_for(|value| matches!(value, Status::Stopped { .. }))
            .await;
    }

    pub(super) async fn start(
        webview: tauri::Webview,
        request: StartRequest,
    ) -> Result<(), String> {
        let valid_origin = webview.label() == "main"
            && webview.url().is_ok_and(|url| {
                matches!(url.scheme(), "http" | "https")
                    && (url.host_str() == Some("tauri.localhost")
                        || cfg!(debug_assertions)
                            && url.host_str() == Some("127.0.0.1")
                            && url.port() == Some(1420))
            });
        let valid_server = url::Url::parse(&request.url).is_ok_and(|url| {
            url.username().is_empty()
                && url.password().is_none()
                && url.fragment().is_none()
                && url.query().is_none()
                && match url.scheme() {
                    "wss" => url
                        .host_str()
                        .is_some_and(|host| host.ends_with(".livekit.cloud")),
                    "ws" => url.host_str() == Some("127.0.0.1"),
                    _ => false,
                }
        });
        if !valid_origin
            || !valid_server
            || request.id.len() != 36
            || request.token.is_empty()
            || request.token.len() > 8192
        {
            return Err("Yêu cầu chia sẻ màn hình không hợp lệ.".into());
        }
        let webview_pid = if request.share_audio && request.source_id.starts_with("monitor-") {
            let (send, receive) = oneshot::channel();
            webview
                .with_webview(move |view| {
                    let mut pid = 0;
                    let result = unsafe {
                        view.controller()
                            .CoreWebView2()
                            .and_then(|webview| webview.BrowserProcessId(&mut pid))
                    };
                    let _ = send.send(result.ok().map(|_| pid));
                })
                .map_err(|_| {
                    "Không tìm thấy tiến trình phát âm thanh của SpaceLess.".to_string()
                })?;
            tokio::time::timeout(Duration::from_secs(2), receive)
                .await
                .ok()
                .and_then(Result::ok)
                .flatten()
        } else {
            None
        };
        let (ready, started) = oneshot::channel();
        let (updates, status) = watch::channel(Status::Starting);
        let cancel = CancellationToken::new();
        {
            let mut current = active();
            if current
                .as_ref()
                .is_some_and(|session| !matches!(*session.status.borrow(), Status::Stopped { .. }))
            {
                return Err("Đang chạy một phiên chia sẻ màn hình.".into());
            }
            *current = Some(Session {
                id: request.id.clone(),
                cancel: cancel.clone(),
                status,
            });
        }
        tauri::async_runtime::spawn_blocking(move || {
            let mut ready = Some(ready);
            let result = run(request, webview_pid, &cancel, &updates, &mut ready);
            let error = result.err();
            updates.send_replace(Status::Stopped {
                error: error.clone(),
            });
            if let Some(ready) = ready {
                let _ = ready.send(Err(
                    error.unwrap_or_else(|| "Đã dừng chia sẻ màn hình.".into())
                ));
            }
        });
        started
            .await
            .map_err(|_| "Không khởi động được chia sẻ màn hình.".to_owned())?
    }

    pub(super) fn available() -> bool {
        true
    }

    const FRAME_INTERVAL: Duration = Duration::from_nanos(1_000_000_000 / 30);
    // Repeating a static picture lets late subscribers and keyframe requests get an image.
    const REFRESH_INTERVAL: Duration = Duration::from_millis(500);
    const STATUS_INTERVAL: Duration = Duration::from_millis(500);
    /// Appends every status as a JSON line to this file, for diagnosing a live share.
    const STATS_LOG_VARIABLE: &str = "SPACELESS_SCREEN_STATS";

    fn stats_log() -> Option<File> {
        let path = std::env::var_os(STATS_LOG_VARIABLE)?;
        OpenOptions::new().create(true).append(true).open(path).ok()
    }

    fn log_status(log: &mut Option<File>, status: &Status) {
        let Some(file) = log.as_mut() else {
            return;
        };
        let time = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |time| time.as_millis());
        let line = serde_json::json!({ "time_ms": time, "status": status });
        if writeln!(file, "{line}").is_err() {
            *log = None;
        }
    }

    fn run(
        request: StartRequest,
        webview_pid: Option<u32>,
        cancel: &CancellationToken,
        status: &watch::Sender<Status>,
        ready: &mut Option<oneshot::Sender<Result<(), String>>>,
    ) -> Result<(), String> {
        // libvpx in screencast mode keeps text sharp at these rates; the low layer lets the SFU
        // serve weak receivers without forcing the sender to shrink the full-quality stream.
        // Adaptive stream also picks the low layer for any tile smaller than it, so it keeps
        // the full frame rate.
        let (max_bitrate, low_layer) = match request.quality {
            CaptureQuality::Sd => (2_500_000, VideoPreset::new(960, 540, 1_000_000, 30.0)),
            CaptureQuality::Hd => (5_000_000, VideoPreset::new(1280, 720, 2_000_000, 30.0)),
        };
        let mut capture = GpuCapture::open(&request.source_id, request.quality)?;
        let (width, height) = capture.size();
        let source = NativeVideoSource::new(VideoResolution { width, height }, true);
        if cancel.is_cancelled() {
            return Ok(());
        }
        let mut room_options = RoomOptions::default();
        room_options.auto_subscribe = false;
        let (room, mut events) = tauri::async_runtime::block_on(async {
            tokio::time::timeout(
                Duration::from_secs(14),
                Room::connect(&request.url, &request.token, room_options),
            )
            .await
        })
        .map_err(|_| "Quá thời gian kết nối phòng LiveKit.".to_owned())?
        .map_err(|_| "Không kết nối được phòng LiveKit để chia sẻ màn hình.".to_owned())?;
        let room = Arc::new(room);
        let stats_cancel = cancel.child_token();
        let transport = send_stats::observe(room.clone(), stats_cancel.clone());

        let mut audio = None;
        let result = (|| {
            if cancel.is_cancelled() {
                return Ok(());
            }
            let track = LocalVideoTrack::create_video_track(
                "screen",
                RtcVideoSource::Native(source.clone()),
            );
            tauri::async_runtime::block_on(async {
                tokio::time::timeout(
                    Duration::from_secs(12),
                    room.local_participant().publish_track(
                        LocalTrack::Video(track),
                        TrackPublishOptions {
                            source: TrackSource::Screenshare,
                            stream: request.id.clone(),
                            // A software encoder behaves the same on every GPU vendor.
                            video_codec: VideoCodec::VP8,
                            video_encoder: VideoEncoderBackend::Software,
                            simulcast: true,
                            simulcast_layers: Some(vec![low_layer]),
                            video_encoding: Some(VideoEncoding {
                                max_bitrate,
                                max_framerate: 30.0,
                            }),
                            ..Default::default()
                        },
                    ),
                )
                .await
            })
            .map_err(|_| "Quá thời gian bắt đầu chia sẻ màn hình.".to_owned())?
            .map_err(|_| "LiveKit từ chối luồng chia sẻ màn hình.".to_owned())?;

            if request.share_audio && !cancel.is_cancelled() {
                let loopback = tauri::async_runtime::block_on(ScreenAudio::start(
                    capture.audio_target(webview_pid)?,
                    cancel,
                ))?;
                let track = LocalAudioTrack::create_audio_track(
                    "screen-audio",
                    RtcAudioSource::Native(loopback.source.clone()),
                );
                audio = Some(loopback);
                tauri::async_runtime::block_on(async {
                    tokio::time::timeout(
                        Duration::from_secs(8),
                        room.local_participant().publish_track(
                            LocalTrack::Audio(track),
                            TrackPublishOptions {
                                source: TrackSource::ScreenshareAudio,
                                stream: request.id.clone(),
                                audio_encoding: Some(AudioEncoding {
                                    max_bitrate: 96_000,
                                }),
                                dtx: false,
                                ..Default::default()
                            },
                        ),
                    )
                    .await
                })
                .map_err(|_| "Quá thời gian bắt đầu phát âm thanh chia sẻ.".to_owned())?
                .map_err(|_| "LiveKit từ chối âm thanh chia sẻ.".to_owned())?;
            }

            let epoch = Instant::now();
            let mut next_frame = epoch;
            let mut last_sent = epoch;
            let mut last_status: Option<Instant> = None;
            let mut frames = 0u64;
            let mut picture: Option<VideoFrame<NV12Buffer>> = None;
            let mut log = stats_log();
            let mut window = epoch;
            let (mut pictures, mut sent) = (0u32, 0u32);
            let (mut read_time, mut max_wait, mut max_gap) =
                (Duration::ZERO, Duration::ZERO, Duration::ZERO);

            while !cancel.is_cancelled() {
                if frames == 0 && epoch.elapsed() > Duration::from_secs(5) {
                    return Err("Chưa gửi được khung hình chia sẻ đầu tiên.".into());
                }
                while let Ok(event) = events.try_recv() {
                    if matches!(event, RoomEvent::Disconnected { .. }) {
                        return Err("Đã mất kết nối với phòng LiveKit.".into());
                    }
                }
                let now = Instant::now();
                if now < next_frame {
                    sleep(next_frame - now);
                }
                let waiting = Instant::now();
                let changed = capture.update()?;
                let now = Instant::now();
                max_wait = max_wait.max(now - waiting);
                if changed {
                    // The encoder may still hold the previous buffer, so every picture gets its own.
                    let mut buffer = NV12Buffer::new(width, height);
                    let (luma_stride, chroma_stride) = buffer.strides();
                    let (luma, chroma) = buffer.data_mut();
                    capture.read(
                        (luma, luma_stride as usize),
                        (chroma, chroma_stride as usize),
                    )?;
                    pictures += 1;
                    read_time += now.elapsed();
                    picture = Some(VideoFrame {
                        rotation: VideoRotation::VideoRotation0,
                        timestamp_us: 0,
                        frame_metadata: None,
                        buffer,
                    });
                    // Keep an even cadence without catching up on old desktop frames.
                    next_frame = (next_frame + FRAME_INTERVAL).max(now);
                } else if now.duration_since(last_sent) < REFRESH_INTERVAL {
                    continue;
                }
                let Some(picture) = picture.as_ref() else {
                    continue;
                };
                source.capture_frame(picture);
                frames += 1;
                sent += 1;
                if frames > 1 {
                    max_gap = max_gap.max(now.duration_since(last_sent));
                }
                last_sent = now;
                if last_status.is_none_or(|time| now.duration_since(time) >= STATUS_INTERVAL) {
                    let seconds = now.duration_since(window).as_secs_f64().max(0.001);
                    let sharing = Status::Sharing {
                        width,
                        height,
                        frames,
                        audio_failed: audio.as_ref().is_some_and(ScreenAudio::failed),
                        capture: CaptureReport {
                            new_fps: f64::from(pictures) / seconds,
                            sent_fps: f64::from(sent) / seconds,
                            read_ms: read_time.as_secs_f64() * 1000.0 / f64::from(pictures.max(1)),
                            max_wait_ms: max_wait.as_secs_f64() * 1000.0,
                            max_gap_ms: max_gap.as_secs_f64() * 1000.0,
                        },
                        transport: transport.borrow().clone(),
                    };
                    log_status(&mut log, &sharing);
                    status.send_replace(sharing);
                    window = now;
                    (pictures, sent) = (0, 0);
                    (read_time, max_wait, max_gap) =
                        (Duration::ZERO, Duration::ZERO, Duration::ZERO);
                    last_status = Some(now);
                    if let Some(ready) = ready.take() {
                        if ready.send(Ok(())).is_err() {
                            return Ok(());
                        }
                    }
                }
            }
            Ok(())
        })();
        stats_cancel.cancel();
        let _ = tauri::async_runtime::block_on(async {
            if let Some(audio) = audio {
                audio.stop().await;
            }
            tokio::time::timeout(Duration::from_secs(4), room.close()).await
        });
        result
    }
}
