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
        fps: u32,
        bitrate: u32,
        feedback: u32,
        frames: u64,
        max_frame_bytes: usize,
        max_sent_frame_bytes: usize,
        dropped_oversize: u64,
        audio_failed: bool,
        #[cfg(all(windows, feature = "native-screen-share"))]
        transport: super::send_stats::Report,
    },
    Stopped {
        error: Option<String>,
    },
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
        Err("Máy này chưa hỗ trợ chia sẻ bằng bộ mã hóa GPU.".into())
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
    use super::{StartRequest, Status};
    use crate::screen_capture::{
        audio::ScreenAudio, desktop::GpuCapture, send_stats, CaptureQuality,
    };
    use livekit::{
        options::{
            AudioEncoding, TrackPublishOptions, VideoCodec, VideoEncoderBackend, VideoEncoding,
        },
        prelude::*,
        webrtc::{
            audio_source::RtcAudioSource,
            video_frame::{EncodedFrameType, EncodedVideoCodec, EncodedVideoFrame},
            video_source::{native::NativeVideoSource, RtcVideoSource, VideoResolution},
        },
    };
    use std::{
        ffi::c_void,
        ptr::{null, null_mut, NonNull},
        sync::{Arc, Mutex, MutexGuard},
        thread::sleep,
        time::{Duration, Instant},
    };
    use tokio::sync::{oneshot, watch};
    use tokio_util::sync::CancellationToken;
    use windows::core::Interface;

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
            return Err("Yêu cầu chia sẻ GPU không hợp lệ.".into());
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
                return Err("Đang chạy một phiên chia sẻ GPU.".into());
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
                let _ = ready.send(Err(error.unwrap_or_else(|| "Đã dừng chia sẻ GPU.".into())));
            }
        });
        started
            .await
            .map_err(|_| "Không khởi động được bộ mã hóa GPU.".to_owned())?
    }

    struct Encoder(NonNull<c_void>);

    pub(super) fn available() -> bool {
        unsafe { spaceless_nvenc_available() }
    }

    unsafe extern "C" {
        fn spaceless_nvenc_available() -> bool;
        fn spaceless_nvenc_open(
            device: *mut c_void,
            texture: *mut c_void,
            width: u32,
            height: u32,
            fps: u32,
            bitrate: u32,
            result: *mut *mut c_void,
        ) -> i32;
        fn spaceless_nvenc_rate(handle: *mut c_void, fps: u32, bitrate: u32) -> i32;
        fn spaceless_nvenc_encode(
            handle: *mut c_void,
            timestamp: u64,
            keyframe: bool,
            data: *mut *const u8,
            length: *mut u32,
            is_keyframe: *mut bool,
        ) -> i32;
        fn spaceless_nvenc_release(handle: *mut c_void);
        fn spaceless_nvenc_close(handle: *mut c_void);
    }

    fn nvenc_result(code: i32) -> Result<(), String> {
        match code {
            0 => Ok(()),
            1 | 2 | 3 | 4 => Err("Không mở được NVENC trên GPU đang ghi màn hình. Hãy kiểm tra GPU NVIDIA và driver.".into()),
            _ => Err(format!("NVENC không thể mã hóa màn hình (mã {code}).")),
        }
    }

    impl Encoder {
        fn new(capture: &GpuCapture, bitrate: u32) -> Result<Self, String> {
            let (texture, (width, height)) = capture.output();
            let mut result = null_mut();
            nvenc_result(unsafe {
                spaceless_nvenc_open(
                    capture.device().as_raw(),
                    texture.as_raw(),
                    width,
                    height,
                    30,
                    bitrate,
                    &mut result,
                )
            })?;
            NonNull::new(result)
                .map(Self)
                .ok_or_else(|| "NVENC không tạo được phiên mã hóa.".into())
        }

        fn set_rate(&mut self, bitrate: u32, fps: u32) -> Result<(), String> {
            nvenc_result(unsafe { spaceless_nvenc_rate(self.0.as_ptr(), fps, bitrate) })
        }

        fn encode(&mut self, timestamp: i64, keyframe: bool) -> Result<(Vec<u8>, bool), String> {
            let (mut data, mut length, mut key) = (null(), 0, false);
            nvenc_result(unsafe {
                spaceless_nvenc_encode(
                    self.0.as_ptr(),
                    timestamp as u64,
                    keyframe,
                    &mut data,
                    &mut length,
                    &mut key,
                )
            })?;
            let bytes = if length > 0 && !data.is_null() {
                unsafe { std::slice::from_raw_parts(data, length as usize) }.to_vec()
            } else {
                Vec::new()
            };
            unsafe { spaceless_nvenc_release(self.0.as_ptr()) };
            if bytes.is_empty() {
                return Err("NVENC không trả về khung H.264.".into());
            }
            Ok((bytes, key))
        }
    }

    impl Drop for Encoder {
        fn drop(&mut self) {
            unsafe { spaceless_nvenc_close(self.0.as_ptr()) };
        }
    }

    fn run(
        request: StartRequest,
        webview_pid: Option<u32>,
        cancel: &CancellationToken,
        status: &watch::Sender<Status>,
        ready: &mut Option<oneshot::Sender<Result<(), String>>>,
    ) -> Result<(), String> {
        let (initial, max_bitrate, keyframe_limit): (u32, u32, usize) = match request.quality {
            CaptureQuality::Sd => (1_400_000, 3_500_000, 96_000),
            // The SFU can forward more than a weak receiver can sustain even when uplink is healthy.
            CaptureQuality::Hd => (1_800_000, 2_950_000, 144_000),
        };
        let mut capture = GpuCapture::open(&request.source_id, request.quality)?;
        let mut encoder = Encoder::new(&capture, initial)?;
        let (_, (width, height)) = capture.output();
        let resolution = VideoResolution { width, height };
        let source = NativeVideoSource::new_encoded(resolution.clone());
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
        .map_err(|_| "Không kết nối được phòng LiveKit cho phiên GPU.".to_owned())?;
        let room = Arc::new(room);
        let stats_cancel = cancel.child_token();
        let mut transport = send_stats::observe(room.clone(), stats_cancel.clone());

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
                            video_codec: VideoCodec::H264,
                            video_encoder: VideoEncoderBackend::PreEncoded,
                            simulcast: false,
                            video_encoding: Some(VideoEncoding {
                                max_bitrate: max_bitrate as u64,
                                max_framerate: 30.0,
                            }),
                            ..Default::default()
                        },
                    ),
                )
                .await
            })
            .map_err(|_| "Quá thời gian bắt đầu phát GPU.".to_owned())?
            .map_err(|_| "LiveKit từ chối luồng H.264 GPU.".to_owned())?;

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
            let mut last_frame = epoch;
            let mut last_keyframe = None;
            let mut next_frame = epoch;
            let mut last_rate = epoch;
            let mut last_status = epoch;
            let mut last_applied_bitrate = initial;
            let mut encoder_target = initial;
            let mut bitrate_limit = max_bitrate;
            let mut recover_bitrate_after = epoch;
            let mut uplink_limit = max_bitrate;
            let mut target_fps = 30;
            let mut fps = 30;
            let mut feedback = 0u32;
            let mut frames = 0u64;
            let mut max_frame_bytes = 0;
            let mut max_sent_frame_bytes = 0;
            let mut dropped_oversize = 0u64;
            let mut keyframe_pending = true;
            let mut has_image = false;

            while !cancel.is_cancelled() {
                if frames == 0 && epoch.elapsed() > Duration::from_secs(5) {
                    return Err(format!(
                        "Chưa gửi được khung H.264 GPU đầu tiên ({max_frame_bytes} byte, bỏ {dropped_oversize} khung)."
                    ));
                }
                while let Ok(event) = events.try_recv() {
                    if matches!(event, RoomEvent::Disconnected { .. }) {
                        return Err("Đã mất kết nối với phòng LiveKit.".into());
                    }
                }

                if let Some(rate) = source.take_rate_control_request() {
                    feedback = feedback.saturating_add(1);
                    encoder_target = (rate.target_bitrate_bps.saturating_mul(82) / 100)
                        .clamp(120_000, u64::from(max_bitrate))
                        as u32;
                    target_fps = if rate.framerate_fps >= 26.0 && encoder_target >= 400_000 {
                        30
                    } else if rate.framerate_fps >= 18.0 && encoder_target >= 250_000 {
                        24
                    } else {
                        15
                    };
                }
                keyframe_pending |= source.take_keyframe_request();
                let now = Instant::now();
                if transport.has_changed().unwrap_or(false) {
                    let path = transport.borrow_and_update();
                    if path.available_bps > 0 {
                        uplink_limit = (path.available_bps as u64 * 76 / 100)
                            .saturating_sub(160_000)
                            .clamp(120_000, u64::from(max_bitrate))
                            as u32;
                    }
                    if path.packet_wait_ms >= 90.0 || path.fraction_lost >= 0.05 {
                        bitrate_limit =
                            bitrate_limit.min((last_applied_bitrate * 4 / 5).max(120_000));
                        recover_bitrate_after = now + Duration::from_secs(3);
                    }
                }
                if now >= recover_bitrate_after && bitrate_limit < max_bitrate {
                    bitrate_limit =
                        (bitrate_limit + (bitrate_limit / 8).max(40_000)).min(max_bitrate);
                    recover_bitrate_after = now + Duration::from_secs(1);
                }
                let target_bitrate = encoder_target.min(bitrate_limit).min(uplink_limit);
                if (target_bitrate.abs_diff(last_applied_bitrate)
                    >= (last_applied_bitrate / 10).max(20_000)
                    || fps != target_fps)
                    && (target_bitrate < last_applied_bitrate
                        || now.duration_since(last_rate) >= Duration::from_millis(350))
                {
                    encoder.set_rate(target_bitrate, target_fps)?;
                    last_applied_bitrate = target_bitrate;
                    fps = target_fps;
                    last_rate = now;
                }
                if now < next_frame {
                    sleep(next_frame.duration_since(now));
                }
                let changed = capture.update()?;
                let now = Instant::now();
                has_image |= changed;
                let force_keyframe = keyframe_pending
                    && last_keyframe.is_none_or(|time: Instant| {
                        now.duration_since(time) >= Duration::from_millis(550)
                    });
                if !has_image
                    || (!changed
                        && !force_keyframe
                        && now.duration_since(last_frame) < Duration::from_millis(600))
                {
                    continue;
                }
                let timestamp = now.duration_since(epoch).as_micros() as i64 + 1;
                // Preserve even cadence without trying to catch up on old desktop frames.
                let interval = Duration::from_secs_f64(1.0 / f64::from(fps));
                next_frame = (next_frame + interval).max(now);
                let (payload, keyframe) = encoder.encode(timestamp, force_keyframe)?;
                max_frame_bytes = max_frame_bytes.max(payload.len());
                // If VBV still overruns, skip this access unit and restart the reference chain at an IDR.
                let burst_budget = if keyframe {
                    // A recovery picture must refresh the whole screen. Dropping all of
                    // them would prevent playback even when the connection can send deltas.
                    keyframe_limit
                } else {
                    (last_applied_bitrate as usize / 8 / fps as usize * 5).clamp(6000, 56_000)
                };
                if payload.len() > burst_budget {
                    dropped_oversize += 1;
                    keyframe_pending = true;
                    // A discarded picture can be a reference for the next P frame.
                    last_keyframe = None;
                    bitrate_limit = bitrate_limit.min(last_applied_bitrate * 3 / 4).max(120_000);
                    recover_bitrate_after = now + Duration::from_secs(3);
                    continue;
                }
                // While recovering from a discarded reference, publish only after generating an IDR.
                if last_keyframe.is_none() && !keyframe {
                    continue;
                }
                if keyframe {
                    last_keyframe = Some(now);
                    keyframe_pending = false;
                }
                let accepted = source.capture_encoded_frame(&EncodedVideoFrame {
                    codec: EncodedVideoCodec::H264,
                    payload: &payload,
                    timestamp_us: timestamp,
                    frame_type: if keyframe {
                        EncodedFrameType::Key
                    } else {
                        EncodedFrameType::Delta
                    },
                    resolution: resolution.clone(),
                    frame_metadata: None,
                });
                if accepted {
                    frames += 1;
                    max_sent_frame_bytes = max_sent_frame_bytes.max(payload.len());
                    last_frame = now;
                    if ready.is_some()
                        || now.duration_since(last_status) >= Duration::from_millis(500)
                    {
                        status.send_replace(Status::Sharing {
                            width,
                            height,
                            fps,
                            bitrate: last_applied_bitrate,
                            feedback,
                            frames,
                            max_frame_bytes,
                            max_sent_frame_bytes,
                            dropped_oversize,
                            audio_failed: audio.as_ref().is_some_and(ScreenAudio::failed),
                            transport: transport.borrow().clone(),
                        });
                        last_status = now;
                        if let Some(ready) = ready.take() {
                            if ready.send(Ok(())).is_err() {
                                return Ok(());
                            }
                        }
                    }
                } else {
                    keyframe_pending = true;
                    last_keyframe = None;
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
