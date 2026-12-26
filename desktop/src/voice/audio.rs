use std::{
    borrow::Cow,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering::Relaxed},
    },
    thread::JoinHandle,
    time::Duration,
};

use livekit::webrtc::{
    audio_frame::AudioFrame, audio_source::native::NativeAudioSource,
    native::apm::AudioProcessingModule,
};
use tokio::{runtime::Handle, sync::oneshot};
use windows::{
    Win32::{
        Devices::FunctionDiscovery::PKEY_Device_FriendlyName,
        Foundation::{CloseHandle, E_ACCESSDENIED, HANDLE},
        Media::Audio::{
            AUDCLNT_E_DEVICE_IN_USE, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
            AUDCLNT_STREAMFLAGS_EVENTCALLBACK, AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
            DEVICE_STATE_ACTIVE, EDataFlow, IAudioCaptureClient, IAudioClient, IAudioRenderClient,
            IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator, WAVE_FORMAT_PCM, WAVEFORMATEX,
            eCapture, eConsole, eRender,
        },
        System::{
            Com::{
                CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree,
                STGM_READ,
            },
            Threading::{CreateEventW, WaitForSingleObject},
        },
    },
    core::{HSTRING, PCWSTR, PWSTR},
};

use super::mix::{FRAME, Meter, Mixer, RATE};

const BUFFER: i64 = 400_000;
const WAIT: u32 = 200;
const RETRY: Duration = Duration::from_secs(1);
const CHECK: usize = 100;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Device {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Broken {
    Denied,
    Missing,
    Busy,
    Failed,
}

impl From<windows::core::Error> for Broken {
    fn from(error: windows::core::Error) -> Self {
        const MISSING: [u32; 4] = [0x8007_0490, 0x8889_0004, 0x8007_0002, 0xC00D_3E85];
        const BUSY: [u32; 2] = [0xC00D_3704, 0xC00D_4004];
        match error.code() {
            E_ACCESSDENIED => Self::Denied,
            AUDCLNT_E_DEVICE_IN_USE => Self::Busy,
            code if BUSY.contains(&(code.0 as u32)) => Self::Busy,
            code if MISSING.contains(&(code.0 as u32)) => Self::Missing,
            _ => Self::Failed,
        }
    }
}

type Result<T> = std::result::Result<T, Broken>;
pub type Echo = Arc<Mutex<AudioProcessingModule>>;
pub type Told = Arc<dyn Fn(Change) + Send + Sync>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Change {
    Replaced,
    Gone,
}

pub fn echo() -> Echo {
    Arc::new(Mutex::new(AudioProcessingModule::new(
        true, true, true, true,
    )))
}

fn com() {
    let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
}

fn taken(text: PWSTR) -> String {
    let value = unsafe { text.to_string() }.unwrap_or_default();
    unsafe { CoTaskMemFree(Some(text.0 as _)) };
    value
}

fn enumerator() -> Result<IMMDeviceEnumerator> {
    Ok(unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }?)
}

fn listed(flow: EDataFlow) -> Result<Vec<Device>> {
    com();
    unsafe {
        let found = enumerator()?.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE)?;
        (0..found.GetCount()?)
            .map(|index| {
                let device = found.Item(index)?;
                let name = device
                    .OpenPropertyStore(STGM_READ)?
                    .GetValue(&PKEY_Device_FriendlyName)?;
                Ok(Device {
                    id: taken(device.GetId()?),
                    name: name.to_string(),
                })
            })
            .collect()
    }
}

pub fn microphones() -> Vec<Device> {
    listed(eCapture).unwrap_or_default()
}

pub fn speakers() -> Vec<Device> {
    listed(eRender).unwrap_or_default()
}

struct Stream {
    client: IAudioClient,
    event: HANDLE,
    id: String,
    chosen: bool,
}

impl Stream {
    fn open(flow: EDataFlow, wanted: Option<&str>, channels: u16) -> Result<Self> {
        unsafe {
            let devices = enumerator()?;
            let chosen: Option<IMMDevice> = wanted
                .and_then(|id| devices.GetDevice(&HSTRING::from(id)).ok())
                .filter(|device| device.GetState().is_ok_and(|s| s == DEVICE_STATE_ACTIVE));
            let is_chosen = chosen.is_some();
            let device = match chosen {
                Some(device) => device,
                None => devices.GetDefaultAudioEndpoint(flow, eConsole)?,
            };
            let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
            let format = WAVEFORMATEX {
                wFormatTag: WAVE_FORMAT_PCM as u16,
                nChannels: channels,
                nSamplesPerSec: RATE,
                nAvgBytesPerSec: RATE * channels as u32 * 2,
                nBlockAlign: channels * 2,
                wBitsPerSample: 16,
                cbSize: 0,
            };
            client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_EVENTCALLBACK
                    | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                    | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                BUFFER,
                0,
                &format,
                None,
            )?;
            let stream = Self {
                client,
                event: CreateEventW(None, false, false, PCWSTR::null())?,
                id: taken(device.GetId()?),
                chosen: is_chosen,
            };
            stream.client.SetEventHandle(stream.event)?;
            Ok(stream)
        }
    }

    fn replaced(&self, flow: EDataFlow, wanted: Option<&str>) -> bool {
        if self.chosen {
            return false;
        }
        unsafe {
            let Ok(devices) = enumerator() else {
                return false;
            };
            let back = wanted.is_some_and(|id| {
                devices
                    .GetDevice(&HSTRING::from(id))
                    .and_then(|device| device.GetState())
                    .is_ok_and(|state| state == DEVICE_STATE_ACTIVE)
            });
            back || devices
                .GetDefaultAudioEndpoint(flow, eConsole)
                .and_then(|device| device.GetId())
                .is_ok_and(|id| taken(id) != self.id)
        }
    }
}

impl Drop for Stream {
    fn drop(&mut self) {
        unsafe {
            let _ = self.client.Stop();
            let _ = CloseHandle(self.event);
        }
    }
}

struct Worker {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Worker {
    fn start(work: impl FnOnce(&AtomicBool) + Send + 'static) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let flag = stop.clone();
        let thread = std::thread::spawn(move || work(&flag));
        Self {
            stop,
            thread: Some(thread),
        }
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        self.stop.store(true, Relaxed);
        self.thread.take();
    }
}

pub struct Player(#[allow(dead_code)] Worker);

impl Player {
    pub fn start(wanted: Option<String>, mixer: Arc<Mixer>, echo: Echo, told: Told) -> Self {
        Self(Worker::start(move |stop| {
            #[cfg(feature = "qa")]
            if super::staged::on() {
                return super::staged::play(&mixer, stop);
            }
            com();
            let mut state = State::Fine;
            while !stop.load(Relaxed) {
                if play(
                    wanted.as_deref(),
                    |out| mixer.mix(out),
                    &echo,
                    &mut state,
                    &told,
                    stop,
                )
                .is_err()
                    && !state.broke(&told)
                {
                    std::thread::sleep(RETRY)
                }
            }
        }))
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum State {
    Fine,
    Reopening,
    Gone,
}

impl State {
    fn opened(&mut self, told: &Told) {
        if std::mem::replace(self, Self::Fine) != Self::Fine {
            told(Change::Replaced)
        }
    }

    fn broke(&mut self, told: &Told) -> bool {
        let retry = *self == Self::Fine;
        if *self == Self::Reopening {
            told(Change::Gone)
        }
        *self = if retry { Self::Reopening } else { Self::Gone };
        retry
    }
}

fn play(
    wanted: Option<&str>,
    mix: impl Fn(&mut [i16]),
    echo: &Echo,
    state: &mut State,
    told: &Told,
    stop: &AtomicBool,
) -> Result<()> {
    let stream = Stream::open(eRender, wanted, 2)?;
    unsafe {
        let space = stream.client.GetBufferSize()?;
        let output: IAudioRenderClient = stream.client.GetService()?;
        stream.client.Start()?;
        state.opened(told);
        let mut frame = [0; FRAME * 2];
        let mut turns = 0;
        while !stop.load(Relaxed) {
            WaitForSingleObject(stream.event, WAIT);
            turns += 1;
            if turns % CHECK == 0 && stream.replaced(eRender, wanted) {
                return Ok(());
            }
            while (space - stream.client.GetCurrentPadding()?) as usize >= FRAME {
                mix(&mut frame);
                let buffer = output.GetBuffer(FRAME as u32)?;
                std::ptr::copy_nonoverlapping(frame.as_ptr(), buffer as *mut i16, frame.len());
                output.ReleaseBuffer(FRAME as u32, 0)?;
                let _ = echo
                    .lock()
                    .unwrap()
                    .process_reverse_stream(&mut frame, RATE as i32, 2);
            }
        }
    }
    Ok(())
}

pub struct Microphone {
    #[allow(dead_code)]
    worker: Worker,
    pub meter: Arc<Meter>,
}

impl Microphone {
    pub async fn start(
        wanted: Option<String>,
        source: NativeAudioSource,
        echo: Echo,
        told: Told,
    ) -> Result<Self> {
        let (ready, opened) = oneshot::channel();
        let runtime = Handle::current();
        let meter = Arc::new(Meter::default());
        let level = meter.clone();
        let worker = Worker::start(move |stop| {
            let send = |frame: &[i16]| {
                level.hear(frame);
                let frame = AudioFrame {
                    data: Cow::Borrowed(frame),
                    sample_rate: RATE,
                    num_channels: 1,
                    samples_per_channel: FRAME as u32,
                };
                let _ = runtime.block_on(source.capture_frame(&frame));
            };
            #[cfg(feature = "qa")]
            if super::staged::on() {
                let _ = ready.send(Ok(()));
                return super::staged::speak(send, stop);
            }
            com();
            let mut ready = Some(ready);
            let mut state = State::Fine;
            while !stop.load(Relaxed) {
                let opened = |state: &mut State| {
                    if let Some(ready) = ready.take() {
                        let _ = ready.send(Ok(()));
                    }
                    state.opened(&told)
                };
                let result = listen(wanted.as_deref(), &echo, &send, &mut state, opened, stop);
                if let Err(broken) = result {
                    if let Some(ready) = ready.take() {
                        let _ = ready.send(Err(broken));
                        return;
                    }
                    if !state.broke(&told) {
                        return;
                    }
                }
            }
        });
        opened.await.unwrap_or(Err(Broken::Failed))?;
        Ok(Self { worker, meter })
    }
}

pub struct Duplex {
    _input: Worker,
    _output: Worker,
}

impl Duplex {
    pub fn start(
        wish: super::Wish,
        capture: impl Fn(&[i16]) + Send + 'static,
        render: impl Fn(&mut [i16]) + Send + 'static,
        failed: impl Fn() + Clone + Send + 'static,
    ) -> Self {
        let input_echo = echo();
        let output_echo = input_echo.clone();
        let lost = failed.clone();
        let input = Worker::start(move |stop| {
            com();
            while !stop.load(Relaxed) {
                if listen(
                    wish.microphone.as_deref(),
                    &input_echo,
                    &capture,
                    &mut State::Fine,
                    |_| {},
                    stop,
                )
                .is_err()
                {
                    return lost();
                }
            }
        });
        let output = Worker::start(move |stop| {
            com();
            let told: Told = Arc::new(|_| {});
            while !stop.load(Relaxed) {
                if play(
                    wish.speaker.as_deref(),
                    &render,
                    &output_echo,
                    &mut State::Fine,
                    &told,
                    stop,
                )
                .is_err()
                {
                    return failed();
                }
            }
        });
        Self {
            _input: input,
            _output: output,
        }
    }
}

fn listen(
    wanted: Option<&str>,
    echo: &Echo,
    send: &impl Fn(&[i16]),
    state: &mut State,
    opened: impl FnOnce(&mut State),
    stop: &AtomicBool,
) -> Result<()> {
    let stream = Stream::open(eCapture, wanted, 1)?;
    unsafe {
        let input: IAudioCaptureClient = stream.client.GetService()?;
        stream.client.Start()?;
        opened(state);
        let mut pending = Vec::with_capacity(FRAME * 8);
        let mut turns = 0;
        while !stop.load(Relaxed) {
            WaitForSingleObject(stream.event, WAIT);
            turns += 1;
            if turns % CHECK == 0 && stream.replaced(eCapture, wanted) {
                return Ok(());
            }
            while input.GetNextPacketSize()? > 0 {
                let (mut data, mut count, mut flags) = (std::ptr::null_mut(), 0, 0);
                input.GetBuffer(&mut data, &mut count, &mut flags, None, None)?;
                const SILENT: u32 = 2;
                if flags & SILENT != 0 {
                    pending.resize(pending.len() + count as usize, 0);
                } else {
                    let samples = std::slice::from_raw_parts(data as *const i16, count as usize);
                    pending.extend_from_slice(samples);
                }
                input.ReleaseBuffer(count)?;
            }
            while pending.len() >= FRAME {
                let mut frame: Vec<i16> = pending.drain(..FRAME).collect();
                {
                    let mut echo = echo.lock().unwrap();
                    let _ = echo.set_stream_delay_ms(40);
                    let _ = echo.process_stream(&mut frame, RATE as i32, 1);
                }
                send(&frame)
            }
        }
    }
    Ok(())
}
