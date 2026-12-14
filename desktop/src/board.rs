use gpui::{
    App, Bounds, Context, MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent, PathBuilder,
    Pixels, PlatformInput, Point, Window, WindowBounds, WindowOptions, canvas, div, point,
    prelude::*, px, rgb, size,
};
use livekit::{Room, RoomEvent, RoomOptions, SendTextOptions, StreamReader};
use serde_json::{Value, json};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering::Relaxed},
};
use std::time::Duration;
use tokio::time::{sleep, timeout};

const TOPIC: &str = "spaceless.voice.snapshot.v1";
type Stroke = Vec<[f32; 2]>;

fn snapshot(points: &Stroke) -> String {
    let [x, y] = points[0];
    let relative: Stroke = points.iter().map(|[a, b]| [a - x, b - y]).collect();
    let span = |i: usize| {
        points.iter().map(|p| p[i]).reduce(f32::max).unwrap()
            - points.iter().map(|p| p[i]).reduce(f32::min).unwrap()
    };
    json!({"scene":[{
        "id":"gpui-stroke","type":"freedraw","version":1,"versionNonce":173,"isDeleted":false,
        "x":x,"y":y,"width":span(0),"height":span(1),"points":relative,"pressures":[],
        "simulatePressure":true,"strokeColor":"#171717","backgroundColor":"transparent","strokeWidth":3,
        "strokeStyle":"solid","fillStyle":"solid","angle":0,"opacity":100,"roughness":0,"seed":37,
        "groupIds":[],"frameId":null,"roundness":null,"boundElements":null,"link":null,
        "locked":false,"lastCommittedPoint":null,"updated":1
    }]}).to_string()
}

#[derive(Debug, PartialEq, Eq, PartialOrd, Ord, Clone, Copy)]
struct Revision(i64, std::cmp::Reverse<i64>);

fn remote(text: &str) -> Option<(Revision, Stroke)> {
    let data: Value = serde_json::from_str(text).ok()?;
    let scene = data.get("scene")?.as_array()?;
    if scene.len() > 800 || serde_json::to_string(scene).ok()?.encode_utf16().count() > 650_000 {
        return None;
    }
    let e = scene.iter().find(|e| {
        e["type"] == "freedraw"
            && e["id"].as_str().is_some_and(|id| {
                id != "gpui-stroke" && !id.is_empty() && id.encode_utf16().count() <= 80
            })
            && e["isDeleted"] == false
    })?;
    for field in ["version", "versionNonce"] {
        if e[field].as_i64()?.unsigned_abs() > 9_007_199_254_740_991 {
            return None;
        }
    }
    for field in ["x", "y", "width", "height"] {
        if e[field].as_f64()?.abs() > 1_000_000. {
            return None;
        }
    }
    let mut points: Stroke = serde_json::from_value(e["points"].clone()).ok()?;
    for [x, y] in &mut points {
        *x += e["x"].as_f64()? as f32;
        *y += e["y"].as_f64()? as f32;
        if x.abs() > 1_000_000. || y.abs() > 1_000_000. {
            return None;
        }
    }
    let revision = Revision(
        e["version"].as_i64()?,
        std::cmp::Reverse(e["versionNonce"].as_i64()?),
    );
    (points.len() >= 2).then_some((revision, points))
}

#[derive(Default)]
struct Probe {
    received: Mutex<Option<Stroke>>,
    painted: AtomicBool,
    done: AtomicBool,
}

impl Probe {
    async fn exchange(
        &self,
        drawing: tokio::sync::oneshot::Receiver<Stroke>,
    ) -> Result<Value, &'static str> {
        let mut options = RoomOptions::default();
        options.data_stream = options.data_stream.with_max_payload_byte_length(2_000_000);
        let (room, mut events) = Room::connect(
            &std::env::var("SPACELESS_PROBE_URL").unwrap(),
            &std::env::var("SPACELESS_PROBE_TOKEN").unwrap(),
            options,
        )
        .await
        .map_err(|_| "connect")?;
        let local = drawing.await.map_err(|_| "drawing")?;
        room.local_participant()
            .send_text(
                &snapshot(&local),
                SendTextOptions::new_with_topic(TOPIC).with_compress(false),
            )
            .await
            .map_err(|_| "send")?;
        let mut latest = None;
        let mut count = 0;
        let mut updates = 0;
        loop {
            let event = tokio::select! {
                event = events.recv() => event.ok_or("disconnect")?,
                _ = sleep(Duration::from_millis(1200)), if latest.is_some() => break,
            };
            let RoomEvent::TextStreamOpened {
                reader,
                topic,
                participant_identity,
            } = event
            else {
                continue;
            };
            if topic != TOPIC || participant_identity.to_string() != "web" {
                continue;
            }
            let text = reader
                .take()
                .ok_or("reader")?
                .read_all()
                .await
                .map_err(|_| "read")?;
            if let Some((revision, points)) = remote(&text)
                && latest.is_none_or(|previous| revision > previous)
            {
                latest = Some(revision);
                count = points.len();
                updates += 1;
                let mut stroke = self.received.lock().unwrap();
                self.painted.store(false, Relaxed);
                *stroke = Some(points);
            }
        }
        if !self.painted.load(Relaxed) {
            return Err("paint");
        }
        room.close().await.map_err(|_| "close")?;
        Ok(
            json!({"error":null,"gpui_points":local.len(),"web_points_painted":count,"updates":updates}),
        )
    }
}

struct Board {
    probe: Arc<Probe>,
    drawing: Option<tokio::sync::oneshot::Sender<Stroke>>,
    points: Stroke,
}

fn xy(p: Point<Pixels>) -> [f32; 2] {
    [p.x.into(), p.y.into()]
}

fn paint(points: &Stroke, color: u32, window: &mut Window) -> bool {
    if points.len() < 2 {
        return false;
    }
    let mut path = PathBuilder::stroke(px(3.));
    path.move_to(point(px(points[0][0]), px(points[0][1])));
    for [x, y] in &points[1..] {
        path.line_to(point(px(*x), px(*y)))
    }
    let Ok(path) = path.build() else { return false };
    window.paint_path(path, rgb(color));
    true
}

impl Render for Board {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if self.probe.done.load(Relaxed) {
            cx.quit()
        }
        window.request_animation_frame();
        let local = self.points.clone();
        let probe = self.probe.clone();
        div()
            .size_full()
            .bg(rgb(0xffffff))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|s, e: &MouseDownEvent, _, cx| {
                    if s.drawing.is_some() {
                        s.points = vec![xy(e.position)];
                        cx.notify()
                    }
                }),
            )
            .on_mouse_move(cx.listener(|s, e: &MouseMoveEvent, _, cx| {
                if e.dragging() && s.drawing.is_some() && !s.points.is_empty() {
                    s.points.push(xy(e.position));
                    cx.notify()
                }
            }))
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|s, e: &MouseUpEvent, _, cx| {
                    if !s.points.is_empty()
                        && let Some(tx) = s.drawing.take()
                    {
                        s.points.push(xy(e.position));
                        let _ = tx.send(s.points.clone());
                        cx.notify()
                    }
                }),
            )
            .child(
                canvas(
                    |_, _, _| (),
                    move |_, _, window, _| {
                        let drawn = paint(&local, 0x171717, window);
                        if let Some(points) = probe.received.lock().unwrap().as_ref()
                            && paint(points, 0x7052b6, window)
                            && drawn
                        {
                            probe.painted.store(true, Relaxed)
                        }
                    },
                )
                .size_full(),
            )
    }
}

fn replay(window: &mut Window, cx: &mut App) {
    let button = MouseButton::Left;
    let pos = |i: usize| {
        point(
            px(140. + i as f32 * 6.),
            px(165. + (i as f32 * 0.15).sin() * 43.),
        )
    };
    window.dispatch_event(
        PlatformInput::MouseDown(MouseDownEvent {
            position: pos(0),
            button,
            click_count: 1,
            ..Default::default()
        }),
        cx,
    );
    for i in 1..60 {
        window.dispatch_event(
            PlatformInput::MouseMove(MouseMoveEvent {
                position: pos(i),
                pressed_button: Some(button),
                ..Default::default()
            }),
            cx,
        );
    }
    window.dispatch_event(
        PlatformInput::MouseUp(MouseUpEvent {
            position: pos(60),
            button,
            click_count: 1,
            ..Default::default()
        }),
        cx,
    );
}

pub fn run() {
    let probe = Arc::new(Probe::default());
    let worker = probe.clone();
    let (tx, rx) = tokio::sync::oneshot::channel();
    let task = std::thread::spawn(move || {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let report = runtime
            .block_on(async {
                timeout(Duration::from_secs(35), worker.exchange(rx))
                    .await
                    .unwrap_or(Err("timeout"))
            })
            .unwrap_or_else(|error| json!({"error":error}));
        std::fs::write(
            std::env::var_os("SPACELESS_RESULT").unwrap(),
            report.to_string(),
        )
        .unwrap();
        worker.done.store(true, Relaxed);
    });
    gpui_platform::application().run(move |cx: &mut App| {
        cx.on_window_closed(|cx, _| cx.quit()).detach();
        let bounds = Bounds::centered(None, size(px(760.), px(520.)), cx);
        cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                ..Default::default()
            },
            move |window, cx| {
                window.set_window_title("SpaceLess · Nét đen từ GPUI, nét tím từ Excalidraw");
                if std::env::var_os("SPACELESS_REPLAY").is_some() {
                    window.on_next_frame(replay)
                }
                cx.new(|_| Board {
                    probe,
                    drawing: Some(tx),
                    points: vec![],
                })
            },
        )
        .detach_and_log_err(cx);
        cx.activate(true);
    });
    let _ = task.join();
}

#[test]
fn larger_version_then_smaller_nonce_wins() {
    use std::cmp::Reverse;
    assert!(Revision(2, Reverse(50)) > Revision(1, Reverse(1)));
    assert!(Revision(2, Reverse(30)) > Revision(2, Reverse(50)));
}

#[test]
fn decode_freehand_coordinates_and_ignore_own_echo() {
    let sample = vec![[20., 30.], [27., 11.], [18., 14.]];
    let text = snapshot(&sample);
    assert_eq!(remote(&text), None);
    let from_web = text.replace("gpui-stroke", "web-stroke");
    assert_eq!(remote(&from_web).unwrap().1, sample);
    assert_eq!(remote(&from_web.replace("false", "true")), None);
}
