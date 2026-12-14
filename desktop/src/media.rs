use futures_util::StreamExt;
use gpui::{
    App, Bounds, Context, RenderImage, Window, WindowBounds, WindowOptions, canvas, div,
    prelude::*, px, rgb, size,
};
use image::{Frame, RgbaImage};
use livekit::{
    prelude::*,
    webrtc::{
        audio_frame::AudioFrame,
        audio_source::{AudioSourceOptions, RtcAudioSource, native::NativeAudioSource},
        audio_stream::native::NativeAudioStream,
        video_frame::VideoFormatType,
        video_stream::native::NativeVideoStream,
    },
};
use serde_json::json;
use std::{
    borrow::Cow,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering::Relaxed},
    },
    time::{Duration, Instant},
};
use tokio::time::{interval, timeout};

#[derive(Default)]
struct Stream {
    next: Mutex<Option<Arc<RenderImage>>>,
    paints: Mutex<Vec<Instant>>,
    decoded: AtomicUsize,
    audio: AtomicUsize,
    sent: AtomicUsize,
    done: AtomicBool,
}

impl Stream {
    async fn receive(self: Arc<Self>, track: RemoteTrack) {
        match track {
            RemoteTrack::Audio(track) => {
                let mut frames = NativeAudioStream::new(track.rtc_track(), 48000, 1);
                while let Some(frame) = frames.next().await {
                    if frame.data.iter().any(|s| s.unsigned_abs() > 200) {
                        self.audio.fetch_add(1, Relaxed);
                    }
                }
            }
            RemoteTrack::Video(track) => {
                let mut frames = NativeVideoStream::new(track.rtc_track());
                while let Some(frame) = frames.next().await {
                    let (w, h) = (frame.buffer.width(), frame.buffer.height());
                    if w == 0 || h == 0 || w > 1920 || h > 1080 {
                        continue;
                    }
                    let mut pixels = RgbaImage::new(w, h);
                    frame.buffer.to_argb(
                        VideoFormatType::ARGB,
                        pixels.as_mut(),
                        w * 4,
                        w as i32,
                        h as i32,
                    );
                    let image = RenderImage::new([Frame::new(pixels)]);
                    self.next.lock().unwrap().replace(Arc::new(image));
                    self.decoded.fetch_add(1, Relaxed);
                }
            }
        }
    }

    async fn connect(self: &Arc<Self>) -> Result<(), &'static str> {
        let url = std::env::var("SPACELESS_PROBE_URL").map_err(|_| "url")?;
        let token = std::env::var("SPACELESS_PROBE_TOKEN").map_err(|_| "token")?;
        let (room, mut events) = Room::connect(&url, &token, RoomOptions::default())
            .await
            .map_err(|_| "connect")?;
        let source = NativeAudioSource::new(AudioSourceOptions::default(), 48000, 1, 100);
        let audio =
            LocalAudioTrack::create_audio_track("tone", RtcAudioSource::Native(source.clone()));
        room.local_participant()
            .publish_track(
                LocalTrack::Audio(audio),
                TrackPublishOptions {
                    source: TrackSource::Microphone,
                    ..Default::default()
                },
            )
            .await
            .map_err(|_| "publish")?;
        let tone = (0..480)
            .map(|i| ((i as f32 * std::f32::consts::TAU / 80.).sin() * 4200.) as i16)
            .collect::<Vec<_>>();
        let frame = AudioFrame {
            data: Cow::Borrowed(&tone),
            sample_rate: 48000,
            num_channels: 1,
            samples_per_channel: 480,
        };
        let mut tick = interval(Duration::from_millis(10));
        let start = Instant::now();
        let mut measuring = None;
        while start.elapsed() < Duration::from_secs(28) {
            tokio::select! {
                event = events.recv() => match event {
                    Some(RoomEvent::TrackSubscribed{track,..}) => { tokio::spawn(self.clone().receive(track)); }
                    Some(RoomEvent::Disconnected{..}) | None => return Err("disconnected"),
                    _ => {}
                },
                _ = tick.tick() => {
                    source.capture_frame(&frame).await.map_err(|_|"audio")?;
                    self.sent.fetch_add(1, Relaxed);
                    if self.decoded.load(Relaxed)>0 && self.audio.load(Relaxed)>0 &&
                        measuring.get_or_insert_with(Instant::now).elapsed() >= Duration::from_secs(10) {break}
                }
            }
        }
        room.close().await.map_err(|_| "close")?;
        Ok(())
    }

    fn report(&self, error: Option<&str>) -> serde_json::Value {
        let paints = self.paints.lock().unwrap();
        let mut intervals = paints
            .windows(2)
            .map(|w| (w[1] - w[0]).as_secs_f64() * 1000.)
            .collect::<Vec<_>>();
        intervals.sort_by(f64::total_cmp);
        let elapsed = intervals.iter().sum::<f64>();
        let fps = if elapsed > 0. {
            1000. * intervals.len() as f64 / elapsed
        } else {
            0.
        };
        json!({"error":error, "audio_sent":self.sent.load(Relaxed), "audio_received":self.audio.load(Relaxed),
            "video_decoded":self.decoded.load(Relaxed), "video_painted":paints.len(), "elapsed_ms":elapsed,
            "fps":fps, "p95_ms":intervals.get(intervals.len()*95/100), "max_ms":intervals.last()})
    }
}

struct Viewer {
    stream: Arc<Stream>,
    frame: Option<Arc<RenderImage>>,
}

impl Render for Viewer {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if self.stream.done.load(Relaxed) {
            cx.quit();
        }
        window.request_animation_frame();
        let next = self.stream.next.lock().unwrap().take();
        let changed = next.is_some();
        if let Some(frame) = next
            && let Some(previous) = self.frame.replace(frame)
        {
            let _ = window.drop_image(previous);
        }
        let stream = self.stream.clone();
        let frame = self.frame.clone();
        div()
            .size_full()
            .flex()
            .flex_col()
            .bg(rgb(0xffffff))
            .text_color(rgb(0x171717))
            .p_5()
            .gap_3()
            .child("SpaceLess   /   Kiểm tra video LiveKit")
            .child(
                canvas(
                    |_, _, _| (),
                    move |bounds, _, window, _| {
                        if let Some(frame) = frame
                            && window
                                .paint_image(bounds, bounds, Default::default(), frame, 0, false)
                                .is_ok()
                            && changed
                        {
                            stream.paints.lock().unwrap().push(Instant::now());
                        }
                    },
                )
                .w(px(640.))
                .h(px(360.)),
            )
            .child(format!(
                "Đã giải mã {} khung hình   ·   Nhận {} gói âm thanh",
                self.stream.decoded.load(Relaxed),
                self.stream.audio.load(Relaxed)
            ))
    }
}

pub fn run() {
    let stream = Arc::new(Stream::default());
    let worker = stream.clone();
    let task = std::thread::spawn(move || {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let result = runtime.block_on(async {
            timeout(Duration::from_secs(50), worker.connect())
                .await
                .unwrap_or(Err("timeout"))
        });
        let report = worker.report(result.err());
        std::fs::write(
            std::env::var_os("SPACELESS_RESULT").unwrap(),
            report.to_string(),
        )
        .unwrap();
        worker.done.store(true, Relaxed);
    });
    gpui_platform::application().run(move |cx: &mut App| {
        cx.on_window_closed(|cx, _| cx.quit()).detach();
        let bounds = Bounds::centered(None, size(px(700.), px(500.)), cx);
        cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                ..Default::default()
            },
            move |window, cx| {
                window.set_window_title("SpaceLess · LiveKit");
                cx.new(|_| Viewer {
                    stream,
                    frame: None,
                })
            },
        )
        .detach_and_log_err(cx);
        cx.activate(true);
    });
    let _ = task.join();
}
