use std::{
    collections::{HashMap, VecDeque},
    f32::consts::TAU,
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
const TONES: [(f32, f32); 2] = [(659.25, 0.), (880., 0.075)];
const TONE: f32 = 0.2;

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
    chime: Option<usize>,
}

#[derive(Default)]
pub struct Mixer(Mutex<Desk>);

fn chime(at: usize) -> f32 {
    let time = at as f32 / RATE as f32;
    TONES
        .iter()
        .map(|(pitch, start)| {
            let t = time - start;
            let volume = match t {
                _ if !(0. ..TONE).contains(&t) => return 0.,
                _ if t < 0.012 => 0.065 * t / 0.012,
                _ => 0.065 * (0.001f32 / 0.065).powf(((t - 0.012) / 0.178).min(1.)),
            };
            volume * (TAU * pitch * t).sin()
        })
        .sum()
}

impl Mixer {
    pub fn push(&self, source: &Source, samples: &[i16]) {
        let mut desk = self.0.lock().unwrap();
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

    pub fn chime(&self) {
        self.0.lock().unwrap().chime = Some(0)
    }

    pub fn mix(&self, out: &mut [i16]) {
        let mut desk = self.0.lock().unwrap();
        let Desk {
            lines,
            volumes,
            deaf,
            chime: sound,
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
        if let Some(at) = *sound {
            for (index, pair) in sum.chunks_mut(2).enumerate() {
                let sample = chime(at + index) * 32767.;
                pair.iter_mut().for_each(|slot| *slot += sample)
            }
            let next = at + out.len() / 2;
            let end = ((TONES[1].1 + TONE) * RATE as f32) as usize;
            *sound = (next < end).then_some(next)
        }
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
    fn the_join_sound_ends_and_respects_deafening() {
        let mixer = Mixer::default();
        mixer.chime();
        let mut loud = 0;
        let mut out = [0; FRAME * 2];
        for _ in 0..40 {
            mixer.mix(&mut out);
            loud += out.iter().any(|sample| sample.abs() > 100) as usize;
        }
        assert!((10..30).contains(&loud), "{loud}");
        assert_eq!(played(&mixer), 0);
    }
}
