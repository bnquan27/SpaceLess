use crate::{
    design::*,
    net::{
        self,
        auth::Auth,
        files::{self, Destination},
    },
    workspace::parts::*,
};
use gpui::{Context, ObjectFit, RenderImage, Window, img, prelude::*, px};
use gpui_component::{
    Disableable, WindowExt,
    button::{Button, ButtonVariants},
};
use gpui_kit_assets::IconName;
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering::Relaxed},
    },
    time::Duration,
};
use windows::{
    Foundation::{TimeSpan, TypedEventHandler},
    Graphics::{DirectX::DirectXPixelFormat, Imaging::BitmapPixelFormat},
    Media::{
        Core::MediaSource,
        Playback::{MediaPlaybackState, MediaPlayer, MediaPlayerFailedEventArgs},
        VideoFrame,
    },
    Storage::Streams::{Buffer, DataReader, DataWriter, InMemoryRandomAccessStream},
    core::{HSTRING, Result as WinResult},
};

use gpui_component::slider::{Slider, SliderEvent, SliderState};

pub(super) fn disc(playing: bool, size: f32) -> impl IntoElement {
    use gpui::{PathBuilder, canvas, div, point};
    let side = px(size * 0.5);
    div()
        .size(px(size))
        .flex_none()
        .rounded_full()
        .bg(rgb(0xffffff))
        .border_2()
        .border_color(rgb(0x111111))
        .flex()
        .items_center()
        .justify_center()
        .child(
            canvas(
                |_, _, _| (),
                move |bounds, _, w, _| {
                    let p = |x: f32, y: f32| bounds.origin + point(side * x, side * y);
                    let mut path = PathBuilder::fill();
                    if playing {
                        for x in [0.18, 0.60] {
                            path.add_polygon(
                                &[p(x, 0.04), p(x + 0.22, 0.04), p(x + 0.22, 0.96), p(x, 0.96)],
                                true,
                            );
                        }
                    } else {
                        path.add_polygon(&[p(0.2, 0.02), p(1., 0.50), p(0.2, 0.98)], true);
                    }
                    if let Ok(path) = path.build() {
                        w.paint_path(path, rgb(0x111111))
                    }
                },
            )
            .size(side),
        )
}

pub(super) static DECODERS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
pub(super) fn poster(bytes: &[u8], mime: &str) -> Option<Arc<gpui::Image>> {
    let engine = Engine::new(bytes, mime, true).ok()?;
    let player = &engine.player;
    player.Play().ok()?;
    for _ in 0..100 {
        if engine.failed.load(Relaxed) {
            return None;
        }
        if engine.fresh.swap(false, Relaxed) {
            let frames = Frames::new(player, 480., 270.).ok()?;
            let mut pixels = frames.pixels(player).ok()?;
            for pixel in pixels.pixels_mut() {
                pixel.0.swap(0, 2);
                pixel.0[3] = 255;
            }
            let mut encoded = std::io::Cursor::new(Vec::new());
            pixels
                .write_to(&mut encoded, image::ImageFormat::Png)
                .ok()?;
            return Some(Arc::new(gpui::Image::from_bytes(
                gpui::ImageFormat::Png,
                encoded.into_inner(),
            )));
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    None
}

struct Engine {
    player: MediaPlayer,
    failed: Arc<AtomicBool>,
    fresh: Arc<AtomicBool>,
}

impl Drop for Engine {
    fn drop(&mut self) {
        let _ = self.player.Close();
    }
}

impl Engine {
    fn new(bytes: &[u8], mime: &str, thumbnail: bool) -> WinResult<Self> {
        let audio = mime == "audio/mpeg";
        let stream = InMemoryRandomAccessStream::new()?;
        let writer = DataWriter::CreateDataWriter(&stream.GetOutputStreamAt(0)?)?;
        writer.WriteBytes(bytes)?;
        writer.StoreAsync()?.join()?;
        writer.DetachStream()?;
        stream.Seek(0)?;
        let source = MediaSource::CreateFromStream(&stream, &HSTRING::from(mime))?;
        let player = MediaPlayer::new()?;
        let failed = Arc::new(AtomicBool::new(false));
        let flag = failed.clone();
        player.MediaFailed(
            &TypedEventHandler::<MediaPlayer, MediaPlayerFailedEventArgs>::new(move |_, _| {
                flag.store(true, Relaxed);
                Ok(())
            }),
        )?;
        let fresh = Arc::new(AtomicBool::new(false));
        if !audio {
            player.SetIsVideoFrameServerEnabled(true)?;
            let wake = fresh.clone();
            player.VideoFrameAvailable(&TypedEventHandler::<
                MediaPlayer,
                windows::core::IInspectable,
            >::new(move |_, _| {
                wake.store(true, Relaxed);
                Ok(())
            }))?;
        }
        player.SetIsMuted(thumbnail || cfg!(feature = "qa"))?;
        if thumbnail {
            player.CommandManager()?.SetIsEnabled(false)?;
        }
        player.SetSource(&source)?;
        Ok(Self {
            player,
            failed,
            fresh,
        })
    }
}

struct Frames {
    gpu: VideoFrame,
    cpu: VideoFrame,
    buffer: Buffer,
    width: u32,
    height: u32,
}
impl Frames {
    fn new(p: &MediaPlayer, max_w: f64, max_h: f64) -> WinResult<Self> {
        let s = p.PlaybackSession()?;
        let (w, h) = (
            s.NaturalVideoWidth()?.max(1),
            s.NaturalVideoHeight()?.max(1),
        );
        let scale = (max_w / w as f64).min(max_h / h as f64).min(1.);
        let (width, height) = (
            ((w as f64 * scale) as u32).max(1),
            ((h as f64 * scale) as u32).max(1),
        );
        let gpu = VideoFrame::CreateAsDirect3D11SurfaceBacked(
            DirectXPixelFormat::B8G8R8A8UIntNormalized,
            width as i32,
            height as i32,
        )?;
        let cpu = VideoFrame::Create(BitmapPixelFormat::Bgra8, width as i32, height as i32)?;
        Ok(Self {
            gpu,
            cpu,
            buffer: Buffer::Create(width * height * 4)?,
            width,
            height,
        })
    }
    fn pixels(&self, p: &MediaPlayer) -> WinResult<image::RgbaImage> {
        p.CopyFrameToVideoSurface(&self.gpu.Direct3DSurface()?)?;
        self.gpu.CopyToAsync(&self.cpu)?.join()?;
        self.cpu.SoftwareBitmap()?.CopyToBuffer(&self.buffer)?;
        let mut pixels = image::RgbaImage::new(self.width, self.height);
        DataReader::FromBuffer(&self.buffer)?.ReadBytes(pixels.as_mut())?;
        Ok(pixels)
    }
    fn copy(&self, p: &MediaPlayer) -> WinResult<Arc<RenderImage>> {
        let pixels = self.pixels(p)?;
        Ok(Arc::new(RenderImage::new([image::Frame::new(pixels)])))
    }
}

struct Viewer {
    retry: Option<(Auth, String, bool, &'static str)>,
    last_move: std::time::Instant,
    hidden: bool,
    pending: Option<gpui::Task<()>>,
    volume: gpui::Entity<SliderState>,
    full: bool,
    entered_fullscreen: bool,
    seek: gpui::Entity<SliderState>,
    scrub: Option<f32>,
    engine: Option<Engine>,
    frame: Option<Arc<RenderImage>>,
    bytes: Option<Arc<Vec<u8>>>,
    name: String,
    audio: bool,
    status: String,
    saving: bool,
}

pub fn open(
    auth: Auth,
    path: String,
    name: String,
    mime: &'static str,
    external: bool,
    w: &mut Window,
    cx: &mut gpui::App,
) {
    let audio = mime == "audio/mpeg";
    let title = name.clone();
    let view = cx.new(|cx: &mut Context<Viewer>| {
        let volume = cx.new(|_| {
            SliderState::new()
                .min(0.)
                .max(100.)
                .step(1.)
                .default_value(100.)
        });
        cx.subscribe(&volume, |v, _, event: &SliderEvent, cx| {
            if let SliderEvent::Change(value) = event
                && let Some(e) = &v.engine
            {
                let level = f64::from(value.start()) / 100.;
                let _ = e.player.SetVolume(level);
                let _ = e.player.SetIsMuted(level == 0.);
                cx.notify();
            }
        })
        .detach();
        let seek = cx.new(|_| {
            SliderState::new()
                .min(0.)
                .max(1000.)
                .step(1.)
                .default_value(0.)
        });
        cx.subscribe(&seek, |v, _, event: &SliderEvent, cx| {
            match event {
                SliderEvent::Change(value) => v.scrub = Some(value.start()),
                SliderEvent::Release(value) => {
                    v.scrub = None;
                    if let Some(e) = &v.engine
                        && let Ok(s) = e.player.PlaybackSession()
                        && let Ok(duration) = s.NaturalDuration()
                    {
                        let ticks =
                            (duration.Duration as f64 * f64::from(value.start()) / 1000.) as i64;
                        let _ = s.SetPosition(TimeSpan { Duration: ticks });
                    }
                }
            }
            cx.notify();
        })
        .detach();
        cx.on_release_in(w, |v, w, _| {
            if v.entered_fullscreen && w.is_fullscreen() {
                w.toggle_fullscreen()
            }
            if let Some(frame) = v.frame.take() {
                let _ = w.drop_image(frame);
            }
        })
        .detach();
        let retry = (auth.clone(), path.clone(), external, mime);
        let load = net::spawn(async move {
            if external {
                auth.link_media(path).await
            } else {
                auth.image(&path).await.map(|bytes| (bytes, mime))
            }
        });
        cx.spawn_in(w, async move |this, cx| {
            let Ok(Ok((bytes, mime))) = load.await else {
                this.update(cx, |v, cx| {
                    v.retry = Some(retry);
                    v.status = if external {
                        "Không tải được. Cần liên kết trực tiếp tới video hoặc MP3, tối đa 25 MB."
                    } else {
                        "Chưa tải được tệp. Kiểm tra kết nối rồi thử lại."
                    }
                    .into();
                    cx.notify()
                })
                .ok();
                return;
            };
            let audio = mime == "audio/mpeg";
            let bytes = Arc::new(bytes);
            let input = bytes.clone();
            let engine = cx
                .background_executor()
                .spawn(async move { Engine::new(&input, mime, false) })
                .await;
            if this
                .update(cx, |v, cx| {
                    v.bytes = Some(bytes);
                    v.audio = audio;
                    if external {
                        v.name = if audio {
                            "audio.mp3".into()
                        } else {
                            format!("video.{}", files::media(mime).unwrap().0)
                        }
                    }
                    v.engine = engine.ok();
                    v.status = match &v.engine {
                        Some(e) if e.player.Play().is_ok() => String::new(),
                        _ => "Windows không phát được định dạng này.".into(),
                    };
                    cx.notify()
                })
                .is_err()
            {
                return;
            }
            let mut frames = None;
            let mut refreshed = std::time::Instant::now();
            loop {
                cx.background_executor()
                    .timer(Duration::from_millis(if audio { 200 } else { 33 }))
                    .await;
                let Ok(next) = this.update_in(cx, |v, w, cx| {
                    if v.full
                        && !v.hidden
                        && v.scrub.is_none()
                        && v.last_move.elapsed() >= Duration::from_secs(3)
                    {
                        v.hidden = true;
                        cx.notify();
                    }
                    let e = v.engine.as_ref()?;
                    if e.failed.load(Relaxed) {
                        v.status =
                            "Không phát được tệp. Hãy kiểm tra codec hoặc tải tệp về.".into();
                        cx.notify();
                        return None;
                    }
                    if v.scrub.is_none()
                        && let Ok(s) = e.player.PlaybackSession()
                        && let (Ok(pos), Ok(total)) = (s.Position(), s.NaturalDuration())
                        && total.Duration > 0
                    {
                        let value =
                            (1000. * pos.Duration as f64 / total.Duration as f64).round() as f32;
                        if v.seek.read(cx).value().start() != value {
                            v.seek.update(cx, |s, cx| s.set_value(value, w, cx));
                        }
                    }
                    let fresh = e.fresh.swap(false, Relaxed);
                    if !fresh && refreshed.elapsed() >= Duration::from_millis(250) {
                        refreshed = std::time::Instant::now();
                        cx.notify();
                    }
                    Some(fresh.then(|| e.player.clone()))
                }) else {
                    break;
                };
                let Some(next) = next else { break };
                let Some(player) = next else { continue };
                let (cache, frame) = cx
                    .background_executor()
                    .spawn(async move {
                        let cache = frames.or_else(|| Frames::new(&player, 960., 540.).ok());
                        let frame = cache.as_ref().and_then(|c| c.copy(&player).ok());
                        (cache, frame)
                    })
                    .await;
                frames = cache;
                if this
                    .update_in(cx, |v, w, cx| {
                        if let Some(frame) = frame {
                            if let Some(old) = v.frame.replace(frame) {
                                let _ = w.drop_image(old);
                            }
                        } else {
                            v.status = "Không hiển thị được khung hình.".into();
                        }
                        cx.notify();
                    })
                    .is_err()
                {
                    break;
                }
            }
        })
        .detach();
        Viewer {
            retry: None,
            last_move: std::time::Instant::now(),
            hidden: false,
            pending: None,
            volume,
            full: false,
            entered_fullscreen: false,
            seek,
            scrub: None,
            engine: None,
            frame: None,
            bytes: None,
            name,
            audio,
            status: "Đang tải…".into(),
            saving: false,
        }
    });
    w.open_dialog(cx, move |d, w, _| {
        let player = view.clone();
        d.on_cancel(move |_, w, cx| {
            player.update(cx, |v, cx| {
                if v.full {
                    v.toggle_full(w, cx);
                    false
                } else {
                    true
                }
            })
        })
        .title(clipped(title.clone(), LABEL, INK))
        .w((w.viewport_size().width * 0.9).min(px(if audio { 540. } else { 1024. })))
        .child(view.clone())
    });
}

fn clock(t: i64) -> String {
    let sec = t.max(0) / 10_000_000;
    format!("{}:{:02}", sec / 60, sec % 60)
}
impl Viewer {
    fn wake(&mut self, cx: &mut Context<Self>) {
        self.last_move = std::time::Instant::now();
        if std::mem::take(&mut self.hidden) {
            cx.notify()
        }
    }
    fn toggle_play(&mut self, cx: &mut Context<Self>) {
        self.wake(cx);
        if let Some(e) = &self.engine
            && let Ok(s) = e.player.PlaybackSession()
        {
            if s.PlaybackState().ok() == Some(MediaPlaybackState::Playing) {
                let _ = e.player.Pause();
            } else {
                if let (Ok(total), Ok(pos)) = (s.NaturalDuration(), s.Position())
                    && total.Duration > 0
                    && pos.Duration >= total.Duration - 100_000
                {
                    let _ = s.SetPosition(TimeSpan { Duration: 0 });
                }
                let _ = e.player.Play();
            }
            cx.notify()
        }
    }
    fn surface_click(&mut self, e: &gpui::ClickEvent, w: &mut Window, cx: &mut Context<Self>) {
        self.pending = None;
        if e.click_count() == 2 {
            self.toggle_full(w, cx);
            return;
        }
        if e.click_count() > 2 {
            return;
        }
        let delay = Duration::from_millis(unsafe {
            windows::Win32::UI::Input::KeyboardAndMouse::GetDoubleClickTime()
        } as u64);
        self.pending = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(delay).await;
            this.update(cx, |v, cx| v.toggle_play(cx)).ok();
        }));
    }

    fn toggle_full(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if self.audio {
            return;
        }
        self.pending = None;
        self.wake(cx);
        self.full = !self.full;
        if self.full {
            self.entered_fullscreen = !w.is_fullscreen();
            if self.entered_fullscreen {
                w.toggle_fullscreen();
            }
        } else if std::mem::take(&mut self.entered_fullscreen) && w.is_fullscreen() {
            w.toggle_fullscreen();
        }
        cx.notify();
        w.refresh();
    }
}
impl Render for Viewer {
    fn render(&mut self, w: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let muted = self
            .engine
            .as_ref()
            .and_then(|e| e.player.IsMuted().ok())
            .unwrap_or(false);
        let session = self
            .engine
            .as_ref()
            .and_then(|e| e.player.PlaybackSession().ok());
        let playing = session
            .as_ref()
            .is_some_and(|s| s.PlaybackState().ok() == Some(MediaPlaybackState::Playing));
        let duration = session
            .as_ref()
            .and_then(|s| s.NaturalDuration().ok())
            .map_or(0, |t| t.Duration);
        let pos = session
            .as_ref()
            .and_then(|s| s.Position().ok())
            .map_or(0, |t| t.Duration);
        let pos = self
            .scrub
            .map_or(pos, |x| (duration as f64 * f64::from(x) / 1000.) as i64);
        let ended = !playing && duration > 0 && pos >= duration - 100_000;
        let play_label = if playing {
            "Tạm dừng"
        } else if ended {
            "Phát lại"
        } else {
            "Phát"
        };
        let mute_label = if muted {
            "Bật tiếng"
        } else {
            "Tắt tiếng"
        };
        let full_label = if self.full {
            "Thoát toàn màn hình"
        } else {
            "Toàn màn hình"
        };
        if let Some((auth, path, external, mime)) = self.retry.clone() {
            let name = self.name.clone();

            return col()
                .p(px(M))
                .gap(px(M))
                .items_start()
                .child(caption(self.status.clone(), LABEL, INK))
                .child(
                    row()
                        .gap(px(S))
                        .child(
                            Button::new("retry-media")
                                .primary()
                                .label("Thử lại")
                                .on_click(move |_, w, cx| {
                                    w.close_dialog(cx);
                                    super::player::open(
                                        auth.clone(),
                                        path.clone(),
                                        name.clone(),
                                        mime,
                                        external,
                                        w,
                                        cx,
                                    );
                                }),
                        )
                        .child(
                            Button::new("close-media")
                                .label("Đóng")
                                .on_click(|_, w, cx| w.close_dialog(cx)),
                        ),
                )
                .into_any_element();
        }
        let content = col()
            .w_full()
            .gap(px(M))
            .when(self.full, |d| {
                d.h_full()
                    .bg(rgb(0x101010))
                    .relative()
                    .occlude()
                    .on_mouse_move(cx.listener(|v, _, _, cx| v.wake(cx)))
            })
            .when(!self.audio, |d| {
                d.child(
                    col()
                        .w_full()
                        .id("video-surface")
                        .relative()
                        .on_mouse_down(
                            gpui::MouseButton::Left,
                            cx.listener(|v, e: &gpui::MouseDownEvent, _, _| {
                                if e.click_count == 2 {
                                    v.pending = None
                                }
                            }),
                        )
                        .on_click(cx.listener(Self::surface_click))
                        .map(|d| {
                            if self.full {
                                d.flex_1().min_h_0()
                            } else {
                                d.h((w.viewport_size().height * 0.6).min(px(540.)))
                            }
                        })
                        .bg(rgb(0x101010))
                        .justify_center()
                        .items_center()
                        .when(!self.full, |d| d.rounded(px(S)))
                        .when_some(self.frame.clone(), |d, f| {
                            d.child(img(f).size_full().object_fit(ObjectFit::Contain))
                        })
                        .when(self.hidden && !playing, |d| {
                            d.child(
                                gpui::div()
                                    .absolute()
                                    .inset_0()
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .child(if ended {
                                        gpui::div()
                                            .rounded_full()
                                            .bg(rgb(PAPER))
                                            .p(px(M))
                                            .child(icon(IconName::RotateCcw))
                                            .into_any_element()
                                    } else {
                                        disc(false, 52.).into_any_element()
                                    }),
                            )
                        })
                        .when(self.frame.is_none(), |d| {
                            d.child(caption("Video", LABEL, PAPER))
                        }),
                )
            })
            .when(!self.hidden, |outer| {
                outer.child(
                    col()
                        .w_full()
                        .gap(px(M))
                        .when(self.full, |d| {
                            d.absolute()
                                .left_0()
                                .bottom_0()
                                .py(px(S))
                                .bg(rgb(PAPER))
                                .occlude()
                        })
                        .child(
                            gpui::div()
                                .w_full()
                                .flex_shrink_0()
                                .when(self.full, |d| d.px(px(M)))
                                .child(track(
                                    Slider::new(&self.seek)
                                        .accessibility_label("Tua đến vị trí phát")
                                        .disabled(duration <= 0),
                                )),
                        )
                        .child(
                            row()
                                .w_full()
                                .flex_wrap()
                                .when(self.full, |d| d.px(px(M)))
                                .gap(px(S))
                                .child(
                                    Button::new("play")
                                        .ghost()
                                        .size(px(44.))
                                        .p_0()
                                        .rounded_full()
                                        .accessibility_label(play_label)
                                        .tooltip(play_label)
                                        .when(ended, |d| d.icon(icon(IconName::RotateCcw)))
                                        .when(!ended, |d| d.child(disc(playing, 38.)))
                                        .disabled(self.engine.is_none())
                                        .on_click(cx.listener(|v, _, _, cx| v.toggle_play(cx))),
                                )
                                .child(caption(
                                    format!("{} / {}", clock(pos), clock(duration)),
                                    SMALL,
                                    INK,
                                ))
                                .children(
                                    [(-10, "Lùi 10 giây"), (10, "Tiến 10 giây")]
                                        .into_iter()
                                        .map(|(seconds, label)| {
                                            Button::new(label)
                                                .ghost()
                                                .child(
                                                    row()
                                                        .gap(px(2.))
                                                        .child(icon(if seconds < 0 {
                                                            IconName::RotateCcw
                                                        } else {
                                                            IconName::RotateCw
                                                        }))
                                                        .child(strong("10", TIME)),
                                                )
                                                .tooltip(label)
                                                .accessibility_label(label)
                                                .disabled(duration <= 0)
                                                .on_click(cx.listener(move |v, _, _, cx| {
                                                    if let Some(e) = &v.engine
                                                        && let Ok(s) = e.player.PlaybackSession()
                                                    {
                                                        let target = (pos + seconds * 10_000_000)
                                                            .clamp(0, duration.max(0));
                                                        let _ = s.SetPosition(TimeSpan {
                                                            Duration: target,
                                                        });
                                                        cx.notify();
                                                    }
                                                }))
                                        }),
                                )
                                .child(gpui::div().flex_1())
                                .child(
                                    Button::new("volume")
                                        .ghost()
                                        .icon(icon(if muted {
                                            IconName::VolumeX
                                        } else {
                                            IconName::Volume2
                                        }))
                                        .tooltip(mute_label)
                                        .accessibility_label(mute_label)
                                        .disabled(self.engine.is_none())
                                        .on_click(cx.listener(move |v, _, w, cx| {
                                            if let Some(e) = &v.engine {
                                                if muted && v.volume.read(cx).value().start() == 0.
                                                {
                                                    let _ = e.player.SetVolume(1.);
                                                    v.volume.update(cx, |s, cx| {
                                                        s.set_value(100., w, cx)
                                                    });
                                                }
                                                let _ = e.player.SetIsMuted(!muted);
                                                cx.notify()
                                            }
                                        })),
                                )
                                .child(
                                    gpui::div()
                                        .w(px(if self.audio { 80. } else { 112. }))
                                        .child(track(
                                            Slider::new(&self.volume)
                                                .accessibility_label("Âm lượng")
                                                .disabled(self.engine.is_none()),
                                        )),
                                )
                                .when(!self.audio, |d| {
                                    d.child(
                                        Button::new("fullscreen-video")
                                            .ghost()
                                            .icon(icon(if self.full {
                                                IconName::Minimize
                                            } else {
                                                IconName::Maximize
                                            }))
                                            .tooltip(full_label)
                                            .accessibility_label(full_label)
                                            .on_click(
                                                cx.listener(|v, _, w, cx| v.toggle_full(w, cx)),
                                            ),
                                    )
                                })
                                .child(
                                    Button::new("download-media")
                                        .icon(icon(IconName::Download))
                                        .label(if self.audio {
                                            "Tải MP3"
                                        } else {
                                            "Tải video"
                                        })
                                        .disabled(self.bytes.is_none() || self.saving)
                                        .on_click(cx.listener(|v, _, _, cx| {
                                            let Some(bytes) = v.bytes.clone() else { return };
                                            if v.saving {
                                                return;
                                            }
                                            v.saving = true;
                                            v.status = "Đang lưu…".into();
                                            cx.notify();
                                            let dest =
                                                Destination::Downloads(files::safe_name(&v.name));
                                            let task = net::spawn(async move {
                                                files::store(dest, (*bytes).clone()).await
                                            });
                                            cx.spawn(async move |this, cx| {
                                                let saved = task.await;
                                                this.update(cx, |v, cx| {
                                                    v.saving = false;
                                                    v.status = match saved {
                                                        Ok(Ok(path)) => format!(
                                                            "Đã lưu {} vào Downloads.",
                                                            path.file_name()
                                                                .unwrap_or_default()
                                                                .to_string_lossy()
                                                        ),
                                                        _ => "Không lưu được tệp.".into(),
                                                    };
                                                    cx.notify()
                                                })
                                                .ok();
                                            })
                                            .detach()
                                        })),
                                ),
                        )
                        .when(!self.status.is_empty(), |d| {
                            d.child(caption(self.status.clone(), SMALL, DIM))
                        }),
                )
            });
        if self.full {
            let size = w.viewport_size();
            gpui::deferred(
                gpui::anchored()
                    .position(gpui::point(px(0.), px(0.)))
                    .child(gpui::div().w(size.width).h(size.height).child(content)),
            )
            .with_priority(30)
            .into_any_element()
        } else {
            content.into_any_element()
        }
    }
}

#[test]
#[ignore = "Requires Windows media codecs and a GPU"]
fn video_preview_probe() {
    unsafe {
        let _ = windows::Win32::System::Com::CoInitializeEx(
            None,
            windows::Win32::System::Com::COINIT_MULTITHREADED,
        );
    }
    for ext in ["mp4", "mov", "webm", "mkv", "avi", "m4v"] {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(format!(
            "../server/cloudflare-api/fixtures/video/test.{ext}"
        ));
        let attachment = crate::net::block_on(files::Attached::read(path.clone())).unwrap();
        let data = std::fs::read(path).unwrap();
        let rendered = poster(&data, &attachment.mime).is_some();
        assert!(rendered, "No thumbnail for {ext}");
    }
}
