use crate::model::Id;
use std::{
    io::{Read, Seek, SeekFrom, Write},
    sync::atomic::{AtomicBool, Ordering::Relaxed},
    time::{Duration, Instant},
};

use super::{
    mix::{FRAME, Mixer, RATE},
    screen::Screen,
    share::{Choice, Origin},
    talk::{self, Heard, Say},
};

pub fn on() -> bool {
    std::env::var_os("SPACELESS_QA_DEVICES").is_some()
}

fn pace(stop: &AtomicBool, every: Duration, mut step: impl FnMut(u32)) {
    let start = Instant::now();
    for turn in 0.. {
        if stop.load(Relaxed) {
            return;
        }
        step(turn);
        let due = start + every * (turn + 1);
        std::thread::sleep(due.saturating_duration_since(Instant::now()))
    }
}

pub fn speak(send: impl Fn(&[i16]), stop: &AtomicBool) {
    let pitch: f32 = std::env::var("SPACELESS_QA_DEVICES")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(440.);
    pace(stop, Duration::from_millis(10), |turn| {
        let loud = turn / 200 % 2 == 0;
        let frame: Vec<i16> = (0..FRAME)
            .map(|i| {
                let t = (turn as usize * FRAME + i) as f32 / RATE as f32;
                let wave = (std::f32::consts::TAU * pitch * t).sin();
                if loud { (wave * 6000.) as i16 } else { 0 }
            })
            .collect();
        send(&frame)
    })
}

pub fn measure_volume(mixer: &Mixer, peers: &[String], sharing: bool) {
    if peers.len() != 2 {
        return;
    }
    for screen in [false, true] {
        if screen && !sharing {
            break;
        }
        let mut out = [0i16; FRAME * 8];
        for (side, identity) in peers.iter().enumerate() {
            let source = super::Source {
                identity: if screen {
                    format!("{identity}-screen")
                } else {
                    identity.clone()
                },
                screen,
            };
            let pitch = [500., 750.][side];
            let mut tone = [0i16; FRAME * 8];
            for (i, pair) in tone.chunks_exact_mut(2).enumerate() {
                let t = i as f32 / RATE as f32;
                pair[side] = ((std::f32::consts::TAU * pitch * t).sin() * 4000.) as i16;
            }
            mixer.push(&source, &tone);
        }
        mixer.mix(&mut out);
        let peak = |side: usize| out.iter().skip(side).step_by(2).max().unwrap();
        let kind = if screen { "QA-SHARE" } else { "QA-VOLUME" };
        eprintln!("{kind} {} {}", peak(0), peak(1));
    }
}

pub fn play(mixer: &Mixer, stop: &AtomicBool) {
    let mut file = std::env::var_os("SPACELESS_QA_SOUND").and_then(|path| {
        std::fs::OpenOptions::new()
            .append(true)
            .create(true)
            .open(path)
            .ok()
    });
    pace(stop, Duration::from_millis(10), |_| {
        let mut frame = [0i16; FRAME * 2];
        mixer.mix(&mut frame);
        if let Some(file) = &mut file {
            let bytes: Vec<u8> = frame.iter().flat_map(|s| s.to_le_bytes()).collect();
            let _ = file.write_all(&bytes);
        }
    })
}

pub fn film(mut sink: super::camera::Sink, stop: std::sync::mpsc::Receiver<()>) {
    const PACE: Duration = Duration::from_millis(33);
    for turn in 0.. {
        sink.send(super::camera::pattern(turn));
        if stop.recv_timeout(PACE) != Err(std::sync::mpsc::RecvTimeoutError::Timeout) {
            return;
        }
    }
}

fn bus(room: Id) -> std::path::PathBuf {
    std::env::temp_dir().join(format!("spaceless-bus-{room}.jsonl"))
}

pub fn say(room: Id, session: Id, say: &Say) {
    let (event, text, to) = match say {
        Say::Event(text) | Say::Glance(text) => (true, text, None),
        Say::Snapshot { text, to } => (false, text, to.clone()),
    };
    let line = serde_json::json!([session.to_string(), event, text, to]);
    let file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(bus(room));
    if let Ok(mut file) = file {
        let _ = std::io::Write::write_all(&mut file, format!("{line}\n").as_bytes());
    }
}

pub fn heard_so_far(room: Id) -> u64 {
    std::fs::metadata(bus(room)).map_or(0, |meta| meta.len())
}

// Read only complete records. A peer may still be appending a multi-byte character.
fn records(mut file: impl Read + Seek, read: &mut u64) -> std::io::Result<Vec<u8>> {
    file.seek(SeekFrom::Start(*read))?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    bytes.truncate(bytes.iter().rposition(|b| *b == b'\n').map_or(0, |i| i + 1));
    *read += bytes.len() as u64;
    Ok(bytes)
}

#[test]
fn bus_waits_for_a_complete_record_without_replaying_history() {
    let mut offset = 0;
    let bytes = "one\nhai 👋\n".as_bytes();
    let mut take = |end| records(std::io::Cursor::new(&bytes[..end]), &mut offset).unwrap();
    assert_eq!(take(9), b"one\n");
    assert!(take(bytes.len() - 1).is_empty());
    assert_eq!(take(bytes.len()), "hai 👋\n".as_bytes());
    assert!(take(bytes.len()).is_empty());
}

pub fn listen(room: Id, session: Id, read: &mut u64) -> Vec<(String, Heard)> {
    let bytes = std::fs::File::open(bus(room))
        .and_then(|file| records(file, read))
        .unwrap_or_default();
    let fresh = String::from_utf8_lossy(&bytes);
    let mine = format!("voice-{session}");
    fresh
        .lines()
        .filter_map(|line| serde_json::from_str(line).ok())
        .filter_map(
            |(from, event, text, to): (String, bool, String, Option<String>)| {
                let from = format!("voice-{from}");
                if from == mine || to.is_some_and(|to| to != mine) {
                    return None;
                }
                let heard = match event {
                    true => talk::event(text.as_bytes()),
                    false => talk::snapshot(&text),
                };
                heard.map(|heard| (from, heard))
            },
        )
        .collect()
}

pub fn choices() -> Vec<Choice> {
    if std::env::var("SPACELESS_QA_CALL").as_deref() == Ok("sources") {
        static REFRESH: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        match REFRESH.fetch_add(1, Relaxed) {
            0 => {}
            1 => return Vec::new(),
            _ => {
                return vec![
                    Choice {
                        origin: Origin::Window(7),
                        name: "Ghi chú mới".into(),
                    },
                    Choice {
                        origin: Origin::Monitor(8),
                        name: "Màn hình mới".into(),
                    },
                ];
            }
        }
    }
    let windows = [
        "Bài tập Toán.docx - Word",
        "Đề cương ôn tập - Trình duyệt",
        "Máy tính",
        "Cửa sổ không chụp được",
    ];
    let windows = windows.iter().enumerate().map(|(at, name)| Choice {
        origin: Origin::Window(at as isize),
        name: name.to_string(),
    });
    let screens = (0..2).map(|at| Choice {
        origin: Origin::Monitor(at),
        name: format!("Màn hình {}", at + 1),
    });
    windows.chain(screens).collect()
}

pub fn peek(origin: Origin) -> Result<std::sync::Arc<gpui::RenderImage>, String> {
    let turn = match origin {
        Origin::Window(3) => return Err("Chưa có hình từ nguồn này.".into()),
        Origin::Window(at) => at as u32 * 40,
        Origin::Monitor(at) => 20 + at as u32 * 60,
    };
    std::thread::sleep(Duration::from_millis(300));
    let screen = Screen::default();
    screen.draw(&super::camera::pattern(turn));
    screen.take().ok_or_else(String::new)
}

pub fn devices() -> super::Found {
    let device = |name: &str| super::Device {
        id: name.into(),
        name: name.into(),
    };
    super::Found {
        microphones: vec![device("Micro bàn (USB)"), device("Micro tai nghe")],
        speakers: vec![device("Loa (Realtek)"), device("Tai nghe")],
        cameras: vec![device("Camera trước")],
    }
}

// Send raw protocol fixtures so the receiver, not the local editor, enforces the limits.
pub async fn boundaries(room: std::sync::Arc<livekit::Room>, sender: bool) {
    use livekit::{DataPacket, SendTextOptions, SimulateScenario};
    use serde_json::json;
    use tokio::time::sleep;
    if !sender {
        sleep(Duration::from_secs(38)).await;
        if room
            .simulate_scenario(SimulateScenario::SignalReconnect)
            .await
            .is_err()
        {
            eprintln!("QA-WIRE failed");
        }
        return;
    }
    for _ in 0..80 {
        if !room.remote_participants().is_empty() {
            break;
        }
        sleep(Duration::from_millis(500)).await;
    }
    sleep(Duration::from_secs(6)).await;
    let local = room.local_participant();
    for (id, size) in [
        (1, talk::PACKET),
        (2, talk::PACKET + 1),
        (3, talk::SNAPSHOT),
        (4, talk::SNAPSHOT + 1),
        (5, 512),
    ] {
        let mut line = json!({"id":format!("wire-{id}"), "text":format!("wire-{id}"),"clock":id+1,"name":"QA"});
        let event = id < 3;
        let mut text = if event {
            line["kind"] = json!("chat");
            line.to_string()
        } else {
            json!({"messages":[line],"strokes":[]}).to_string()
        };
        text.push_str(&" ".repeat(size - text.len()));
        let sent = if event {
            local
                .publish_data(DataPacket {
                    payload: text.into_bytes(),
                    topic: Some(talk::EVENTS.into()),
                    reliable: true,
                    ..Default::default()
                })
                .await
                .is_ok()
        } else {
            let mut options = SendTextOptions::new_with_topic(talk::SNAPSHOTS);
            options.compress = Some(false);
            local.send_text(&text, options).await.is_ok()
        };
        eprintln!("QA-WIRE send {size} {sent}");
        sleep(Duration::from_secs(1)).await;
    }
}
