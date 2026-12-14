use std::{
    sync::{Arc, Mutex, mpsc},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use livekit::webrtc::{
    video_frame::{NV12Buffer, VideoFrame, VideoRotation},
    video_source::{VideoResolution, native::NativeVideoSource},
};
use windows::{
    Devices::Enumeration::{DeviceClass, DeviceInformation},
    Foundation::TypedEventHandler,
    Graphics::Imaging::{BitmapBufferAccessMode, BitmapPixelFormat, SoftwareBitmap},
    Media::{
        Capture::{
            Frames::{
                MediaFrameReader, MediaFrameReaderAcquisitionMode, MediaFrameReaderStartStatus,
                MediaFrameSource, MediaFrameSourceKind,
            },
            MediaCapture, MediaCaptureFailedEventHandler, MediaCaptureInitializationSettings,
            MediaCaptureMemoryPreference, StreamingCaptureMode,
        },
        MediaProperties::MediaEncodingSubtypes,
    },
    Win32::System::WinRT::IMemoryBufferByteAccess,
    core::{HSTRING, Interface},
};

use super::{
    audio::{Broken, Device},
    screen::Screen,
};

pub const WIDTH: u32 = 1280;
pub const HEIGHT: u32 = 720;
pub const RATE: f64 = 30.;
const PREVIEW: Duration = Duration::from_millis(33);

type Result<T> = std::result::Result<T, Broken>;

pub fn source() -> NativeVideoSource {
    let size = VideoResolution {
        width: WIDTH,
        height: HEIGHT,
    };
    NativeVideoSource::new(size, false)
}

pub fn cameras() -> Vec<Device> {
    let listed = || -> windows::core::Result<Vec<Device>> {
        DeviceInformation::FindAllAsyncDeviceClass(DeviceClass::VideoCapture)?
            .join()?
            .into_iter()
            .map(|device| {
                Ok(Device {
                    id: device.Id()?.to_string(),
                    name: device.Name()?.to_string(),
                })
            })
            .collect()
    };
    listed().unwrap_or_default()
}

pub struct Sink {
    source: NativeVideoSource,
    screen: Arc<Screen>,
    drawn: Option<Instant>,
}

impl Sink {
    pub fn send(&mut self, buffer: NV12Buffer) {
        let now = SystemTime::now().duration_since(UNIX_EPOCH);
        let frame = VideoFrame {
            rotation: VideoRotation::VideoRotation0,
            timestamp_us: now.unwrap_or_default().as_micros() as i64,
            frame_metadata: None,
            buffer,
        };
        self.source.capture_frame(&frame);
        if self.screen.shown() && self.drawn.is_none_or(|at| at.elapsed() >= PREVIEW) {
            self.drawn = Some(Instant::now());
            self.screen.draw(&frame.buffer)
        }
    }
}

pub struct Camera(#[allow(dead_code)] mpsc::Sender<()>);

fn copy(bitmap: &SoftwareBitmap) -> windows::core::Result<NV12Buffer> {
    let converted;
    let bitmap = match bitmap.BitmapPixelFormat()? {
        BitmapPixelFormat::Nv12 => bitmap,
        _ => {
            converted = SoftwareBitmap::Convert(bitmap, BitmapPixelFormat::Nv12)?;
            &converted
        }
    };
    let locked = bitmap.LockBuffer(BitmapBufferAccessMode::Read)?;
    let planes = [
        locked.GetPlaneDescription(0)?,
        locked.GetPlaneDescription(1)?,
    ];
    let reference = locked.CreateReference()?;
    let access: IMemoryBufferByteAccess = reference.cast()?;
    let (mut data, mut size) = (std::ptr::null_mut(), 0);
    unsafe { access.GetBuffer(&mut data, &mut size)? };
    let bytes = unsafe { std::slice::from_raw_parts(data, size as usize) };
    let (width, height) = (
        bitmap.PixelWidth()? as u32 & !1,
        bitmap.PixelHeight()? as u32 & !1,
    );
    let mut buffer = NV12Buffer::new(width, height);
    let strides = buffer.strides();
    let (y, uv) = buffer.data_mut();
    for ((out, stride), (plane, rows)) in [(y, strides.0), (uv, strides.1)]
        .into_iter()
        .zip(planes.into_iter().zip([height, height / 2]))
    {
        for row in 0..rows as usize {
            let from = plane.StartIndex as usize + row * plane.Stride as usize;
            let to = row * stride as usize;
            if let (Some(out), Some(line)) = (
                out.get_mut(to..to + width as usize),
                bytes.get(from..from + width as usize),
            ) {
                out.copy_from_slice(line)
            }
        }
    }
    drop(access);
    reference.Close()?;
    locked.Close()?;
    Ok(buffer)
}

fn configure(source: &MediaFrameSource) -> windows::core::Result<()> {
    let mut best = None;
    for format in source.SupportedFormats()? {
        let (video, rate) = (format.VideoFormat()?, format.FrameRate()?);
        let fps = rate.Numerator()? as f64 / rate.Denominator()?.max(1) as f64;
        let size = (video.Width()?, video.Height()?);
        let cost = size.0.abs_diff(WIDTH) + size.1.abs_diff(HEIGHT);
        let score = (fps < 24., cost, (fps - RATE).abs() as u32);
        if best.as_ref().is_none_or(|(other, _)| score < *other) {
            best = Some((score, format))
        }
    }
    if let Some((_, format)) = best {
        source.SetFormatAsync(&format)?.join()?
    }
    Ok(())
}

fn film(
    wanted: Option<String>,
    sink: Sink,
    lost: impl Fn() + Send + Sync + 'static,
) -> Result<(MediaCapture, MediaFrameReader)> {
    let known = cameras();
    if known.is_empty() {
        return Err(Broken::Missing);
    }
    let settings = MediaCaptureInitializationSettings::new()?;
    settings.SetStreamingCaptureMode(StreamingCaptureMode::Video)?;
    settings.SetMemoryPreference(MediaCaptureMemoryPreference::Cpu)?;
    if let Some(id) = wanted.filter(|id| known.iter().any(|device| device.id == *id)) {
        settings.SetVideoDeviceId(&HSTRING::from(id))?
    }
    let capture = MediaCapture::new()?;
    capture.InitializeWithSettingsAsync(&settings)?.join()?;
    let found = capture
        .FrameSources()?
        .into_iter()
        .filter_map(|entry| entry.Value().ok())
        .find(|source| {
            let kind = source.Info().and_then(|info| info.SourceKind());
            kind == Ok(MediaFrameSourceKind::Color)
        })
        .ok_or(Broken::Missing)?;
    configure(&found)?;
    let reader = capture
        .CreateFrameReaderWithSubtypeAsync(&found, &MediaEncodingSubtypes::Nv12()?)?
        .join()?;
    reader.SetAcquisitionMode(MediaFrameReaderAcquisitionMode::Realtime)?;
    let sink = Mutex::new(sink);
    reader.FrameArrived(&TypedEventHandler::new(
        move |reader: windows::core::Ref<'_, MediaFrameReader>, _| {
            let bitmap = reader
                .ok()?
                .TryAcquireLatestFrame()
                .and_then(|frame| frame.VideoMediaFrame())
                .and_then(|frame| frame.SoftwareBitmap());
            if let Ok(bitmap) = bitmap {
                let buffer = copy(&bitmap)?;
                sink.lock().unwrap().send(buffer)
            }
            Ok(())
        },
    ))?;
    capture.Failed(&MediaCaptureFailedEventHandler::new(move |_, _| {
        lost();
        Ok(())
    }))?;
    started(reader.StartAsync()?.join()?)?;
    Ok((capture, reader))
}

fn started(status: MediaFrameReaderStartStatus) -> Result<()> {
    match status {
        MediaFrameReaderStartStatus::Success => Ok(()),
        MediaFrameReaderStartStatus::DeviceNotAvailable => Err(Broken::Missing),
        MediaFrameReaderStartStatus::ExclusiveControlNotAvailable => Err(Broken::Busy),
        _ => Err(Broken::Failed),
    }
}

#[test]
fn windows_must_confirm_the_camera_is_streaming() {
    use MediaFrameReaderStartStatus as Status;
    assert_eq!(started(Status::Success), Ok(()));
    assert_eq!(started(Status::DeviceNotAvailable), Err(Broken::Missing));
    assert_eq!(
        started(Status::ExclusiveControlNotAvailable),
        Err(Broken::Busy)
    );
    assert_eq!(
        started(Status::OutputFormatNotSupported),
        Err(Broken::Failed)
    );
    assert_eq!(started(Status::UnknownFailure), Err(Broken::Failed));
}

impl Camera {
    pub async fn start(
        wanted: Option<String>,
        source: NativeVideoSource,
        screen: Arc<Screen>,
        lost: impl Fn() + Send + Sync + 'static,
    ) -> Result<Self> {
        let sink = Sink {
            source,
            screen,
            drawn: None,
        };
        let (ready, opened) = tokio::sync::oneshot::channel();
        let (held, stop) = mpsc::channel();
        std::thread::spawn(move || {
            #[cfg(feature = "qa")]
            if super::staged::on() {
                if std::env::var("SPACELESS_QA_CALL").as_deref() == Ok("preview") {
                    static OPENS: std::sync::atomic::AtomicUsize =
                        std::sync::atomic::AtomicUsize::new(0);
                    let first = OPENS.fetch_add(1, std::sync::atomic::Ordering::Relaxed) == 0;
                    std::thread::sleep(Duration::from_millis(1800));
                    if first {
                        let _ = ready.send(Err(Broken::Busy));
                        return;
                    }
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(2200));
                        lost();
                    });
                }
                let _ = ready.send(Ok(()));
                return super::staged::film(sink, stop);
            }
            match film(wanted, sink, lost) {
                Err(broken) => {
                    let _ = ready.send(Err(broken));
                }
                Ok((capture, reader)) => {
                    let _ = ready.send(Ok(()));
                    let _ = stop.recv();
                    let _ = reader.StopAsync().and_then(|stop| stop.join());
                    let _ = reader.Close();
                    let _ = capture.Close();
                }
            }
        });
        opened.await.unwrap_or(Err(Broken::Failed))?;
        Ok(Self(held))
    }
}

#[cfg(feature = "qa")]
pub fn pattern(turn: u32) -> NV12Buffer {
    let mut buffer = NV12Buffer::new(640, 360);
    let (stride, _) = buffer.strides();
    let (y, uv) = buffer.data_mut();
    for (at, value) in y.iter_mut().enumerate() {
        let (x, line) = (at as u32 % stride, at as u32 / stride);
        let bar = (x / 2 + turn * 2) % 320 < 40 && (120..240).contains(&line);
        *value = if bar { 235 } else { (40 + x / 5) as u8 };
    }
    uv.fill(128);
    buffer
}
