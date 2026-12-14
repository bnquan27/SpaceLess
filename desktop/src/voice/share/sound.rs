use std::{
    borrow::Cow,
    mem::ManuallyDrop,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering::*},
        mpsc,
    },
    time::Duration,
};

use livekit::webrtc::{
    audio_frame::AudioFrame,
    audio_source::{AudioSourceOptions, native::NativeAudioSource},
};
use tokio::runtime::Handle;
use windows::{
    Win32::{
        Foundation::{CloseHandle, HANDLE, HWND},
        Media::Audio::*,
        System::{
            Com::{BLOB, COINIT_MULTITHREADED, CoInitializeEx, StructuredStorage::PROPVARIANT},
            Threading::{CreateEventW, WaitForSingleObject},
            Variant::VT_BLOB,
        },
        UI::WindowsAndMessaging::GetWindowThreadProcessId,
    },
    core::{Interface, PCWSTR, Ref, implement},
};

use super::Origin;
use crate::voice::mix::{FRAME, RATE};

const CHANNELS: u16 = 2;
const SAMPLES: usize = FRAME * CHANNELS as usize;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    Only(u32),
    AllBut(u32),
}

pub fn target(origin: Origin) -> Result<Target, String> {
    let Origin::Window(value) = origin else {
        return Ok(Target::AllBut(std::process::id()));
    };
    let mut owner = 0;
    unsafe { GetWindowThreadProcessId(HWND(value as _), Some(&mut owner)) };
    match owner {
        0 => Err("Không xác định được ứng dụng của cửa sổ đã chọn.".into()),
        owner => Ok(Target::Only(owner)),
    }
}

type Opened = windows::core::Result<IAudioClient>;

#[implement(IActivateAudioInterfaceCompletionHandler)]
struct Waiter(Mutex<Option<mpsc::Sender<Opened>>>);

impl IActivateAudioInterfaceCompletionHandler_Impl for Waiter_Impl {
    fn ActivateCompleted(
        &self,
        operation: Ref<IActivateAudioInterfaceAsyncOperation>,
    ) -> windows::core::Result<()> {
        let opened = (|| unsafe {
            let (mut status, mut made) = (Default::default(), None);
            operation.ok()?.GetActivateResult(&mut status, &mut made)?;
            status.ok()?;
            made.ok_or_else(windows::core::Error::empty)?.cast()
        })();
        if let Some(reply) = self.0.lock().unwrap().take() {
            let _ = reply.send(opened);
        }
        Ok(())
    }
}

struct Loopback {
    client: IAudioClient,
    packets: IAudioCaptureClient,
    ready: HANDLE,
}

impl Drop for Loopback {
    fn drop(&mut self) {
        unsafe {
            let _ = self.client.Stop();
            let _ = CloseHandle(self.ready);
        }
    }
}

fn activate(target: Target) -> Opened {
    let (process, mode) = match target {
        Target::Only(id) => (id, PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE),
        Target::AllBut(id) => (id, PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE),
    };
    let mut wish = AUDIOCLIENT_ACTIVATION_PARAMS {
        ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
        ..Default::default()
    };
    wish.Anonymous.ProcessLoopbackParams = AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
        TargetProcessId: process,
        ProcessLoopbackMode: mode,
    };
    let mut held = ManuallyDrop::new(PROPVARIANT::default());
    unsafe {
        let inner = &mut *held.Anonymous.Anonymous;
        inner.vt = VT_BLOB;
        inner.Anonymous.blob = BLOB {
            cbSize: size_of_val(&wish) as u32,
            pBlobData: (&raw mut wish).cast(),
        };
    }
    let (reply, opened) = mpsc::channel();
    let waiter: IActivateAudioInterfaceCompletionHandler = Waiter(Mutex::new(Some(reply))).into();
    let _operation = unsafe {
        ActivateAudioInterfaceAsync(
            VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
            &IAudioClient::IID,
            Some(&raw const *held),
            &waiter,
        )?
    };
    opened
        .recv_timeout(Duration::from_millis(2500))
        .unwrap_or_else(|_| Err(windows::core::Error::empty()))
}

impl Loopback {
    fn open(target: Target) -> windows::core::Result<Self> {
        let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        let client = activate(target)?;
        let format = WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_PCM as u16,
            nChannels: CHANNELS,
            nSamplesPerSec: RATE,
            nAvgBytesPerSec: RATE * CHANNELS as u32 * 2,
            nBlockAlign: CHANNELS * 2,
            wBitsPerSample: 16,
            cbSize: 0,
        };
        unsafe {
            client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK
                    | AUDCLNT_STREAMFLAGS_EVENTCALLBACK
                    | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                    | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                0,
                0,
                &format,
                None,
            )?;
            let opened = Self {
                packets: client.GetService()?,
                ready: CreateEventW(None, false, false, PCWSTR::null())?,
                client,
            };
            opened.client.SetEventHandle(opened.ready)?;
            opened.client.Start()?;
            Ok(opened)
        }
    }

    fn read(&self, samples: &mut Vec<i16>) -> windows::core::Result<()> {
        unsafe {
            if self.packets.GetNextPacketSize()? == 0 {
                WaitForSingleObject(self.ready, 10);
                if self.packets.GetNextPacketSize()? == 0 {
                    return Ok(());
                }
            }
            let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0, 0);
            self.packets
                .GetBuffer(&mut data, &mut frames, &mut flags, None, None)?;
            if flags & AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY.0 as u32 != 0 {
                samples.clear()
            }
            let count = frames as usize * CHANNELS as usize;
            if data.is_null() || flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 {
                samples.resize(samples.len() + count, 0)
            } else {
                samples.extend_from_slice(std::slice::from_raw_parts(data.cast(), count))
            }
            self.packets.ReleaseBuffer(frames)
        }
    }
}

pub struct Sound {
    pub source: NativeAudioSource,
    pub failed: Arc<AtomicBool>,
    stop: Arc<AtomicBool>,
}

impl Drop for Sound {
    fn drop(&mut self) {
        self.stop.store(true, Release)
    }
}

impl Sound {
    pub(super) fn new() -> Self {
        let plain = AudioSourceOptions {
            echo_cancellation: false,
            noise_suppression: false,
            auto_gain_control: false,
        };
        Self {
            source: NativeAudioSource::new(plain, RATE, CHANNELS as u32, 0),
            failed: Default::default(),
            stop: Default::default(),
        }
    }

    pub fn start(target: Target) -> Result<Self, String> {
        let sound = Self::new();
        let (source, failed, stop) = (
            sound.source.clone(),
            sound.failed.clone(),
            sound.stop.clone(),
        );
        let runtime = Handle::current();
        let (ready, opened) = mpsc::channel();
        std::thread::spawn(move || {
            let loopback = match Loopback::open(target) {
                Ok(loopback) => loopback,
                Err(error) => {
                    let _ = ready.send(Err(error.code()));
                    return;
                }
            };
            let _ = ready.send(Ok(()));
            let mut samples = Vec::new();
            while !stop.load(Acquire) {
                if loopback.read(&mut samples).is_err() {
                    return failed.store(true, Release);
                }
                while samples.len() >= SAMPLES {
                    let frame = AudioFrame {
                        data: Cow::Borrowed(&samples[..SAMPLES]),
                        sample_rate: RATE,
                        num_channels: CHANNELS as u32,
                        samples_per_channel: FRAME as u32,
                    };
                    if runtime.block_on(source.capture_frame(&frame)).is_err() {
                        return failed.store(true, Release);
                    }
                    samples.drain(..SAMPLES);
                }
            }
        });
        match opened.recv() {
            Ok(Ok(())) => Ok(sound),
            Ok(Err(code)) => Err(format!(
                "Windows chưa mở được âm thanh của nguồn này ({code}). Hãy thử lại hoặc bỏ chọn chia sẻ âm thanh."
            )),
            Err(_) => Err("Không mở được âm thanh chia sẻ. Hãy thử lại.".into()),
        }
    }
}

#[test]
#[ignore = "cần thiết bị âm thanh Windows"]
fn windows_gives_the_sound_of_everything_else() {
    let loopback = Loopback::open(Target::AllBut(std::process::id())).unwrap();
    loopback.read(&mut Vec::new()).unwrap();
}
