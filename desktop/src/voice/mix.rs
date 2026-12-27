use std::{
    collections::{HashMap, VecDeque},
    sync::Mutex,
    sync::atomic::{AtomicU32, Ordering::Relaxed},
    time::{Duration, Instant},
};

pub const RATE: u32 = 48_000;
pub const FRAME: usize = RATE as usize / 100;
const START: usize = FRAME * 2 * 4;
const LONGEST: usize = FRAME * 2 * 16;
const QUIET: f32 = 0.015;
const HOLD: Duration = Duration::from_millis(180);
pub const JOIN: &[u8] = include_bytes!("join.pcm");
pub const LEAVE: &[u8] = include_bytes!("leave.pcm");

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Source {
    pub identity: String,
    pub screen: bool,
}

#[derive(Default)]
pub struct Meter(Mutex<Option<Instant>>, AtomicU32);

impl Meter {
    pub fn hear(&self, samples: &[i16]) {
        let power: f32 = samples
            .iter()
            .map(|sample| (*sample as f32 / 32768.).powi(2))
            .sum();
        let level = (power / samples.len().max(1) as f32).sqrt();
        self.1.store((level.sqrt() * 200.) as u32, Relaxed);
        if level >= QUIET {
            *self.0.lock().unwrap() = Some(Instant::now())
        }
    }

    pub fn level(&self) -> u32 {
        self.1.load(Relaxed).min(100)
    }

    pub fn speaking(&self) -> bool {
        let heard = *self.0.lock().unwrap();
        heard.is_some_and(|at| at.elapsed() < HOLD)
    }
}

#[derive(Default)]
struct Line {
    samples: VecDeque<i16>,
    playing: bool,
    meter: Meter,
}

#[derive(Default)]
struct Desk {
    lines: HashMap<Source, Line>,
    volumes: HashMap<Source, u32>,
    deaf: bool,
    chime: &'static [u8],
    leaving: bool,
}

#[derive(Default)]
pub struct Mixer(Mutex<Desk>);

impl Mixer {
    pub fn push(&self, source: &Source, samples: &[i16]) {
        let mut desk = self.0.lock().unwrap();
        if desk.leaving {
            return;
        }
        let line = desk.lines.entry(source.clone()).or_default();
        line.meter.hear(samples);
        line.samples.extend(samples);
        if line.samples.len() > LONGEST {
            let extra = line.samples.len() - START;
            line.samples.drain(..extra);
        }
    }

    pub fn remove(&self, source: &Source) {
        self.0.lock().unwrap().lines.remove(source);
    }

    pub fn speaking(&self, source: &Source) -> bool {
        let desk = self.0.lock().unwrap();
        desk.lines
            .get(source)
            .is_some_and(|line| line.meter.speaking())
    }

    pub fn set_volume(&self, source: Source, percent: u32) {
        let mut desk = self.0.lock().unwrap();
        desk.volumes.insert(source, percent.min(200));
    }

    pub fn set_deaf(&self, deaf: bool) {
        self.0.lock().unwrap().deaf = deaf
    }

    pub fn chime(&self, sound: &'static [u8]) {
        self.0.lock().unwrap().chime = sound;
    }

    pub fn leave(&self) {
        let mut desk = self.0.lock().unwrap();
        desk.leaving = true;
        desk.lines.clear();
        desk.chime = LEAVE;
    }

    pub fn mix(&self, out: &mut [i16]) {
        let mut desk = self.0.lock().unwrap();
        let Desk {
            lines,
            volumes,
            deaf,
            chime,
            ..
        } = &mut *desk;
        let mut sum = vec![0f32; out.len()];
        for (source, line) in lines.iter_mut() {
            line.playing |= line.samples.len() >= START;
            if !line.playing {
                continue;
            }
            let gain = *volumes.get(source).unwrap_or(&100) as f32 / 100.;
            for slot in sum.iter_mut() {
                match line.samples.pop_front() {
                    Some(sample) => *slot += sample as f32 * gain,
                    None => {
                        line.playing = false;
                        break;
                    }
                }
            }
        }
        let (playing, rest) = chime.split_at(chime.len().min(out.len() * 2));
        for (slot, bytes) in sum.iter_mut().zip(playing.chunks_exact(2)) {
            *slot += i16::from_le_bytes([bytes[0], bytes[1]]) as f32;
        }
        *chime = rest;
        for (slot, sample) in out.iter_mut().zip(sum) {
            *slot = if *deaf {
                0
            } else {
                sample.clamp(-32768., 32767.) as i16
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn source(identity: &str) -> Source {
        Source {
            identity: identity.into(),
            screen: false,
        }
    }

    fn played(mixer: &Mixer) -> i16 {
        let mut out = [0; FRAME * 2];
        mixer.mix(&mut out);
        out[0]
    }

    #[test]
    fn each_person_has_their_own_volume() {
        let mixer = Mixer::default();
        mixer.push(&source("a"), &[1000; START * 2]);
        mixer.push(&source("b"), &[300; START * 2]);
        assert_eq!(played(&mixer), 1300);
        mixer.set_volume(source("a"), 200);
        assert_eq!(played(&mixer), 2300);
        mixer.set_volume(source("a"), 0);
        assert_eq!(played(&mixer), 300);
        mixer.set_deaf(true);
        assert_eq!(played(&mixer), 0);
    }

    #[test]
    fn restarting_a_share_keeps_its_mute_without_muting_the_speaker() {
        let mixer = Mixer::default();
        let voice = source("a");
        let screen = Source {
            identity: "a-screen".into(),
            screen: true,
        };
        mixer.push(&voice, &[300; START * 2]);
        mixer.push(&screen, &[1000; START]);
        mixer.set_volume(screen.clone(), 0);
        assert_eq!(played(&mixer), 300);
        mixer.remove(&screen);
        mixer.push(&screen, &[1000; START]);
        assert_eq!(played(&mixer), 300);
        mixer.set_volume(screen, 50);
        assert_eq!(played(&mixer), 800);
    }

    #[test]
    fn a_person_is_speaking_only_while_heard() {
        let mixer = Mixer::default();
        mixer.push(&source("a"), &[1000; 960]);
        mixer.push(&source("b"), &[40; 960]);
        assert!(mixer.speaking(&source("a")));
        assert!(!mixer.speaking(&source("b")));
        assert!(!mixer.speaking(&source("c")));
        std::thread::sleep(HOLD);
        assert!(!mixer.speaking(&source("a")));
    }

    #[test]
    fn late_audio_is_dropped_instead_of_piling_up() {
        let mixer = Mixer::default();
        for _ in 0..100 {
            mixer.push(&source("a"), &[500; FRAME * 2]);
        }
        let kept = mixer.0.lock().unwrap().lines[&source("a")].samples.len();
        assert!((START..=LONGEST).contains(&kept));
    }

    #[test]
    fn room_sounds_play_once_and_respect_deafening() {
        let mixer = Mixer::default();
        assert_ne!(JOIN, LEAVE);
        for sound in [JOIN, LEAVE] {
            mixer.chime(sound);
            let mut out = vec![0; RATE as usize * 2];
            for frame in out.chunks_mut(FRAME * 2) {
                mixer.mix(frame);
            }
            assert!(out.iter().any(|sample| *sample > 100));
            assert_eq!(
                out.iter().flat_map(|s| s.to_le_bytes()).collect::<Vec<_>>(),
                sound
            );
            assert_eq!(played(&mixer), 0);
            mixer.set_deaf(true);
            mixer.chime(sound);
            mixer.mix(&mut out);
            assert!(out.iter().all(|s| *s == 0));
            mixer.set_deaf(false);
        }
    }

    #[test]
    fn leaving_stops_buffered_and_late_voice_audio() {
        let mixer = Mixer::default();
        mixer.push(&source("a"), &[500; START]);
        mixer.leave();
        mixer.push(&source("a"), &[500; START]);
        let mut out = vec![0; RATE as usize * 2];
        mixer.mix(&mut out);
        assert_eq!(
            out.iter().flat_map(|s| s.to_le_bytes()).collect::<Vec<_>>(),
            LEAVE
        );
    }
}
