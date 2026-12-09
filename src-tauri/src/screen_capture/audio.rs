use livekit::webrtc::{
    audio_frame::AudioFrame,
    audio_source::{native::NativeAudioSource, AudioSourceOptions},
};
use std::{
    borrow::Cow,
    ffi::c_void,
    ptr::{null_mut, NonNull},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;

const RATE: u32 = 48_000;
const CHANNELS: u32 = 2;
const FRAMES: usize = RATE as usize / 100;
const SAMPLES: usize = FRAMES * CHANNELS as usize;

pub(super) enum Target {
    Window(u32),
    SystemExceptWebView(u32),
}

unsafe extern "C" {
    fn spaceless_loopback_open(pid: u32, exclude: bool, out: *mut *mut c_void) -> i32;
    fn spaceless_loopback_read(
        handle: *mut c_void,
        samples: *mut i16,
        capacity: u32,
        frames: *mut u32,
        discontinuity: *mut bool,
    ) -> i32;
    fn spaceless_loopback_close(handle: *mut c_void);
}

struct Loopback(NonNull<c_void>);

impl Loopback {
    fn open(target: Target) -> Result<Self, String> {
        let (pid, exclude) = match target {
            Target::Window(pid) => (pid, false),
            Target::SystemExceptWebView(pid) => (pid, true),
        };
        let mut handle = null_mut();
        let result = unsafe { spaceless_loopback_open(pid, exclude, &mut handle) };
        NonNull::new(handle).map(Self).ok_or_else(|| {
            format!("Windows chưa mở được âm thanh nguồn (0x{:08X}). Bạn có thể thử lại hoặc bỏ chọn chia sẻ âm thanh.", result as u32)
        })
    }

    fn read(&self, packet: &mut [i16]) -> Result<(usize, bool), ()> {
        let mut frames = 0;
        let mut discontinuity = false;
        let status = unsafe {
            spaceless_loopback_read(
                self.0.as_ptr(),
                packet.as_mut_ptr(),
                (packet.len() / CHANNELS as usize) as u32,
                &mut frames,
                &mut discontinuity,
            )
        };
        if status < 0 {
            return Err(());
        }
        Ok((frames as usize * CHANNELS as usize, discontinuity))
    }
}

impl Drop for Loopback {
    fn drop(&mut self) {
        unsafe { spaceless_loopback_close(self.0.as_ptr()) };
    }
}

pub(super) struct ScreenAudio {
    pub source: NativeAudioSource,
    failed: Arc<AtomicBool>,
    cancel: CancellationToken,
    task: tauri::async_runtime::JoinHandle<()>,
}

impl ScreenAudio {
    pub async fn start(target: Target, parent: &CancellationToken) -> Result<Self, String> {
        let cancel = parent.child_token();
        let source = NativeAudioSource::new(
            AudioSourceOptions {
                echo_cancellation: false,
                noise_suppression: false,
                auto_gain_control: false,
            },
            RATE,
            CHANNELS,
            0,
        );
        let failed = Arc::new(AtomicBool::new(false));
        let (ready, waiting) = oneshot::channel();
        let (thread_cancel, thread_source, thread_failed) =
            (cancel.clone(), source.clone(), failed.clone());
        let task = tauri::async_runtime::spawn_blocking(move || {
            let capture = match Loopback::open(target) {
                Ok(value) => value,
                Err(error) => {
                    let _ = ready.send(Err(error));
                    return;
                }
            };
            if ready.send(Ok(())).is_err() {
                return;
            }
            if pump(capture, &thread_source, &thread_cancel).is_err() {
                thread_failed.store(true, Ordering::Release);
            }
        });
        waiting
            .await
            .map_err(|_| "Không khởi động được luồng âm thanh chia sẻ.".to_string())??;
        Ok(Self {
            source,
            failed,
            cancel,
            task,
        })
    }

    pub fn failed(&self) -> bool {
        self.failed.load(Ordering::Acquire)
    }

    pub async fn stop(self) {
        self.cancel.cancel();
        let _ = self.task.await;
    }
}

fn pump(
    capture: Loopback,
    source: &NativeAudioSource,
    cancel: &CancellationToken,
) -> Result<(), ()> {
    let mut packet = [0; SAMPLES * 4];
    let mut frame = [0; SAMPLES];
    let mut filled = 0;
    while !cancel.is_cancelled() {
        let (count, discontinuity) = capture.read(&mut packet)?;
        if discontinuity {
            filled = 0;
        }
        let mut remaining = &packet[..count];
        while !remaining.is_empty() && !cancel.is_cancelled() {
            let take = (SAMPLES - filled).min(remaining.len());
            frame[filled..filled + take].copy_from_slice(&remaining[..take]);
            remaining = &remaining[take..];
            filled += take;
            if filled == SAMPLES {
                let frame = AudioFrame {
                    data: Cow::Borrowed(&frame),
                    sample_rate: RATE,
                    num_channels: CHANNELS,
                    samples_per_channel: FRAMES as u32,
                };
                tauri::async_runtime::block_on(source.capture_frame(&frame)).map_err(|_| ())?;
                filled = 0;
            }
        }
    }
    Ok(())
}
