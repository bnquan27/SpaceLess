use std::sync::Arc;

use livekit::webrtc::audio_source::{AudioSourceOptions, native::NativeAudioSource};

pub(crate) mod audio;
mod call;
mod camera;
mod mix;
mod screen;
pub mod share;
pub mod sheet;
#[cfg(feature = "qa")]
mod staged;
pub mod talk;

pub use audio::{Broken, Change, Device, Microphone, Player};
pub use call::{Line, Member, News, Order, Phase, Shared, Switch, Wish, open};
pub use camera::Camera;
pub use mix::Source;
pub use screen::Screen;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Microphone,
    Speaker,
    Camera,
    Screen,
}

#[derive(Clone, Debug, Default)]
pub struct Found {
    pub microphones: Vec<Device>,
    pub speakers: Vec<Device>,
    pub cameras: Vec<Device>,
}

pub fn find() -> Found {
    #[cfg(feature = "qa")]
    if staged::on() {
        return staged::devices();
    }
    Found {
        microphones: audio::microphones(),
        speakers: audio::speakers(),
        cameras: camera::cameras(),
    }
}

pub async fn try_microphone(wanted: Option<String>) -> Result<Microphone, Broken> {
    let plain = AudioSourceOptions {
        echo_cancellation: false,
        noise_suppression: false,
        auto_gain_control: false,
    };
    let source = NativeAudioSource::new(plain, mix::RATE, 1, 0);
    Microphone::start(wanted, source, audio::echo(), Arc::new(|_| {})).await
}

pub async fn try_camera(
    wanted: Option<String>,
    screen: Arc<Screen>,
    lost: impl Fn() + Send + Sync + 'static,
) -> Result<Camera, Broken> {
    Camera::start(wanted, camera::source(), screen, lost).await
}

pub fn try_speaker(wanted: Option<String>) -> Player {
    let mixer = Arc::new(mix::Mixer::default());
    mixer.chime(mix::JOIN);
    Player::start(wanted, mixer, audio::echo(), Arc::new(|_| {}))
}
