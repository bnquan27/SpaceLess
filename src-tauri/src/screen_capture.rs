use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CaptureQuality {
    Sd,
    Hd,
}

pub mod native_screen;
#[cfg(all(windows, feature = "native-screen-share"))]
mod send_stats;
#[cfg(all(windows, feature = "native-screen-share"))]
mod audio;
#[cfg(windows)]
mod nv12;
#[cfg(windows)]
mod shared_buffer;

#[cfg(windows)]
impl CaptureQuality {
    fn mode(self) -> ((u32, u32), u32) {
        match self {
            Self::Sd => ((1280, 720), 30),
            Self::Hd => ((1920, 1080), 60),
        }
    }
}

#[derive(Serialize)]
pub struct CaptureSource {
    id: String,
    name: String,
    kind: &'static str,
}

#[cfg(windows)]
mod desktop {
    use super::{nv12::Nv12Capture, shared_buffer::FrameBuffer, CaptureQuality, CaptureSource};
    use std::{
        collections::HashMap,
        sync::{
            atomic::{AtomicBool, Ordering},
            mpsc, Arc, Mutex, OnceLock,
        },
        time::{Duration, Instant},
    };
    use windows::{
        core::{factory, Interface, BOOL},
        Graphics::{
            Capture::{
                Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem,
                GraphicsCaptureSession,
            },
            DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
        },
        Win32::{
            Foundation::{HWND, LPARAM, RECT},
            Graphics::{
                Direct3D::D3D_DRIVER_TYPE_HARDWARE, Direct3D11::*, Dxgi::IDXGIDevice, Gdi::*,
            },
            System::WinRT::{
                Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess},
                Graphics::Capture::IGraphicsCaptureItemInterop,
                RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED,
            },
            UI::WindowsAndMessaging::*,
        },
    };

    struct ActiveCapture {
        capture: Capture,
        quality: CaptureQuality,
        first: Option<Vec<u8>>,
        buffer: Option<FrameBuffer>,
    }

    #[derive(Clone, Copy)]
    enum Source {
        Window(isize),
        Monitor(isize),
    }
    #[derive(Default)]
    struct Registry {
        active: Option<(u64, ActiveCapture)>,
        serial: u64,
    }
    fn available_sources() -> &'static Mutex<HashMap<String, Source>> {
        static SOURCES: OnceLock<Mutex<HashMap<String, Source>>> = OnceLock::new();
        SOURCES.get_or_init(Mutex::default)
    }
    type Job = Box<dyn FnOnce(&mut Registry, Option<&str>) + Send>;
    fn with_capture<R: Send + 'static>(
        operation: impl FnOnce(&mut Registry) -> Result<R, String> + Send + 'static,
    ) -> Result<R, String> {
        static WORKER: OnceLock<Result<mpsc::Sender<Job>, String>> = OnceLock::new();
        let sender = WORKER
            .get_or_init(|| {
                let (sender, receiver) = mpsc::channel::<Job>();
                std::thread::Builder::new()
                    .name("screen-capture".into())
                    .spawn(move || {
                        let apartment = Apartment::initialize();
                        let failure = apartment.as_ref().err().map(String::as_str);
                        let mut registry = Registry::default();
                        for job in receiver {
                            job(&mut registry, failure);
                        }
                    })
                    .map_err(err)?;
                Ok(sender)
            })
            .as_ref()
            .map_err(Clone::clone)?;
        let (reply, response) = mpsc::channel();
        sender
            .send(Box::new(move |registry, failure| {
                let result = match failure {
                    Some(error) => Err(error.to_owned()),
                    None => operation(registry),
                };
                let _ = reply.send(result);
            }))
            .map_err(err)?;
        response.recv().map_err(err)?
    }
    fn err(error: impl std::fmt::Display) -> String {
        format!("Không thể chụp nguồn chia sẻ: {error}")
    }
    struct Apartment;
    impl Apartment {
        fn initialize() -> Result<Self, String> {
            unsafe {
                RoInitialize(RO_INIT_MULTITHREADED).map_err(err)?;
            }
            Ok(Self)
        }
    }
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe {
                RoUninitialize();
            }
        }
    }

    struct Capture {
        source: Source,
        device: ID3D11Device,
        context: ID3D11DeviceContext,
        direct_device: IDirect3DDevice,
        pool: Direct3D11CaptureFramePool,
        session: GraphicsCaptureSession,
        _item: GraphicsCaptureItem,
        closed: Arc<AtomicBool>,
        delivered: bool,
        frame_arrived: mpsc::Receiver<()>,
        pool_size: i32,
        size: windows::Graphics::SizeInt32,
        nv12: Option<Nv12Capture>,
    }
    impl Drop for Capture {
        fn drop(&mut self) {
            let _ = self.session.Close();
            let _ = self.pool.Close();
        }
    }
    impl Capture {
        fn open(source: Source, live_fps: Option<u32>) -> Result<Self, String> {
            if !GraphicsCaptureSession::IsSupported().map_err(err)? {
                return Err("Windows hiện tại không hỗ trợ chia sẻ trong ứng dụng.".into());
            }
            let interop =
                factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>().map_err(err)?;
            let item: GraphicsCaptureItem = unsafe {
                match source {
                    Source::Window(value) => interop.CreateForWindow(HWND(value as *mut _)),
                    Source::Monitor(value) => interop.CreateForMonitor(HMONITOR(value as *mut _)),
                }
            }
            .map_err(err)?;
            let size = item.Size().map_err(err)?;
            let device_flags = if live_fps.is_some() {
                D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT
            } else {
                D3D11_CREATE_DEVICE_BGRA_SUPPORT
            };
            let mut device = None;
            let mut context = None;
            unsafe {
                D3D11CreateDevice(
                    None,
                    D3D_DRIVER_TYPE_HARDWARE,
                    Default::default(),
                    device_flags,
                    None,
                    D3D11_SDK_VERSION,
                    Some(&mut device),
                    None,
                    Some(&mut context),
                )
                .map_err(err)?;
            }
            let device = device.ok_or("Không khởi tạo được thiết bị chụp màn hình.")?;
            let context = context.ok_or("Không khởi tạo được luồng chụp màn hình.")?;
            let dxgi: IDXGIDevice = device.cast().map_err(err)?;
            let direct_device: IDirect3DDevice =
                unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi).map_err(err)? }
                    .cast()
                    .map_err(err)?;
            let pool_size = if live_fps.is_some() { 3 } else { 2 };
            let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
                &direct_device,
                DirectXPixelFormat::B8G8R8A8UIntNormalized,
                pool_size,
                size,
            )
            .map_err(err)?;
            let session = pool.CreateCaptureSession(&item).map_err(err)?;
            let closed = Arc::new(AtomicBool::new(false));
            let on_closed = closed.clone();
            item.Closed(&windows::Foundation::TypedEventHandler::new(move |_, _| {
                on_closed.store(true, Ordering::Release);
                Ok(())
            }))
            .map_err(err)?;
            let (frame_ready, frame_arrived) = mpsc::sync_channel(1);
            pool.FrameArrived(&windows::Foundation::TypedEventHandler::new(move |_, _| {
                let _ = frame_ready.try_send(());
                Ok(())
            }))
            .map_err(err)?;
            if let Some(fps) = live_fps {
                // A strict 16.7 ms interval skips an extra compositor frame on 144/165 Hz displays.
                // The RTP encodings enforce 60 and 30 fps independently of the capture cadence.
                let _ = session.SetMinUpdateInterval(windows::Foundation::TimeSpan {
                    Duration: if fps == 60 { 110_000 } else { 290_000 },
                });
            }
            session.StartCapture().map_err(err)?;
            Ok(Self {
                source,
                device,
                context,
                direct_device,
                pool,
                session,
                _item: item,
                closed,
                delivered: false,
                frame_arrived,
                pool_size,
                size,
                nv12: None,
            })
        }

        fn next_frame(
            &mut self,
            timeout: Duration,
        ) -> Result<Option<Direct3D11CaptureFrame>, String> {
            if let Source::Window(value) = self.source {
                let hwnd = HWND(value as *mut _);
                if unsafe { !IsWindow(Some(hwnd)).as_bool() || IsIconic(hwnd).as_bool() } {
                    return Err(
                        "Cửa sổ đã đóng hoặc thu nhỏ. Hãy mở lại cửa sổ rồi chia sẻ.".into(),
                    );
                }
            }
            let deadline = Instant::now() + timeout;
            loop {
                if self.closed.load(Ordering::Acquire) {
                    return Err("Nguồn chia sẻ đã đóng.".into());
                }
                if let Ok(mut frame) = self.pool.TryGetNextFrame() {
                    if let Ok(newer) = self.pool.TryGetNextFrame() {
                        frame.Close().map_err(err)?;
                        frame = newer;
                    }
                    let size = frame.ContentSize().map_err(err)?;
                    if size.Width > 0 && size.Height > 0 && size == self.size {
                        return Ok(Some(frame));
                    }
                    frame.Close().map_err(err)?;
                    if size.Width > 0 && size.Height > 0 {
                        self.pool
                            .Recreate(
                                &self.direct_device,
                                DirectXPixelFormat::B8G8R8A8UIntNormalized,
                                self.pool_size,
                                size,
                            )
                            .map_err(err)?;
                        self.size = size;
                        self.nv12 = None;
                    }
                }
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    return if self.delivered {
                        Ok(None)
                    } else {
                        Err("Nguồn chưa gửi hình ảnh. Hãy mở cửa sổ rồi thử lại.".into())
                    };
                }
                let _ = self
                    .frame_arrived
                    .recv_timeout(remaining.min(Duration::from_millis(25)));
            }
        }

        fn texture(
            frame: &Direct3D11CaptureFrame,
        ) -> Result<(ID3D11Texture2D, D3D11_TEXTURE2D_DESC), String> {
            let access: IDirect3DDxgiInterfaceAccess =
                frame.Surface().map_err(err)?.cast().map_err(err)?;
            let texture: ID3D11Texture2D = unsafe { access.GetInterface().map_err(err)? };
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            unsafe { texture.GetDesc(&mut desc) };
            Ok((texture, desc))
        }

        fn raw_frame(
            &mut self,
            quality: CaptureQuality,
            timeout: Duration,
            buffer: Option<&mut FrameBuffer>,
        ) -> Result<Vec<u8>, String> {
            let Some(frame) = self.next_frame(timeout)? else {
                return Ok(Vec::new());
            };
            let result = (|| {
                let (texture, desc) = Self::texture(&frame)?;
                let width = (self.size.Width as u32).min(desc.Width);
                let height = (self.size.Height as u32).min(desc.Height);
                let input = (width, height);
                let (limit, fps) = quality.mode();
                if !self
                    .nv12
                    .as_ref()
                    .is_some_and(|scaler| scaler.input_size() == input)
                {
                    self.nv12 = Some(
                        Nv12Capture::new(&self.device, &self.context, input, limit, fps)
                            .map_err(err)?,
                    );
                }
                let timestamp_us = frame.SystemRelativeTime().map_err(err)?.Duration / 10;
                self.nv12
                    .as_ref()
                    .ok_or("Không đọc được hình ảnh.")?
                    .packet(&self.context, &texture, timestamp_us, buffer)
                    .map_err(err)
            })();
            let _ = frame.Close();
            self.delivered |= result.as_ref().is_ok_and(|packet| !packet.is_empty());
            result
        }

        fn preview(&mut self) -> Result<Vec<u8>, String> {
            let frame = self
                .next_frame(Duration::from_secs(2))?
                .ok_or("Nguồn chưa gửi ảnh xem trước.")?;
            let result = (|| {
                let (texture, mut desc) = Self::texture(&frame)?;
                let width = (self.size.Width as u32).min(desc.Width);
                let height = (self.size.Height as u32).min(desc.Height);
                let out_width = width.min(320);
                let out_height = ((height as u64 * out_width as u64 / width as u64) as u32).max(1);

                desc.Usage = D3D11_USAGE_STAGING;
                desc.BindFlags = 0;
                desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                desc.MiscFlags = 0;
                let mut staging = None;
                let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
                unsafe {
                    self.device
                        .CreateTexture2D(&desc, None, Some(&mut staging))
                        .map_err(err)?;
                }
                let staging = staging.ok_or("Không đọc được ảnh xem trước.")?;
                unsafe {
                    self.context.CopyResource(&staging, &texture);
                    self.context
                        .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                        .map_err(err)?;
                }
                let mut rgb = Vec::with_capacity((out_width * out_height * 3) as usize);
                for y in 0..out_height {
                    let source_y = (y as u64 * height as u64 / out_height as u64) as usize;
                    let row = unsafe {
                        std::slice::from_raw_parts(
                            mapped
                                .pData
                                .cast::<[u8; 4]>()
                                .add(source_y * mapped.RowPitch as usize / 4),
                            width as usize,
                        )
                    };
                    for x in 0..out_width {
                        let source_x = (x as u64 * width as u64 / out_width as u64) as usize;
                        let pixel = row[source_x];
                        rgb.extend_from_slice(&[pixel[2], pixel[1], pixel[0]]);
                    }
                }
                unsafe { self.context.Unmap(&staging, 0) };
                let mut jpeg = Vec::new();
                image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 85)
                    .encode(&rgb, out_width, out_height, image::ExtendedColorType::Rgb8)
                    .map_err(err)?;
                Ok(jpeg)
            })();
            let _ = frame.Close();
            result
        }
    }

    #[cfg(feature = "native-screen-share")]
    pub(super) struct GpuCapture {
        capture: Capture,
        converter: Nv12Capture,
        _apartment: Apartment,
    }

    #[cfg(feature = "native-screen-share")]
    impl GpuCapture {
        pub(super) fn open(id: &str, quality: CaptureQuality) -> Result<Self, String> {
            let apartment = Apartment::initialize()?;
            let capture = Capture::open(source(id)?, Some(60))?;
            let size = (
                capture.size.Width.max(2) as u32,
                capture.size.Height.max(2) as u32,
            );
            let converter = Nv12Capture::new(
                &capture.device,
                &capture.context,
                size,
                quality.mode().0,
                30,
            )
            .map_err(err)?;
            Ok(Self {
                capture,
                converter,
                _apartment: apartment,
            })
        }

        pub(super) fn size(&self) -> (u32, u32) {
            self.converter.output_size()
        }

        pub(super) fn read(
            &self,
            luma: (&mut [u8], usize),
            chroma: (&mut [u8], usize),
        ) -> Result<(), String> {
            self.converter
                .read_planes(&self.capture.context, luma, chroma)
                .map_err(err)
        }

        pub(super) fn audio_target(&self, webview_pid: Option<u32>) -> Result<super::audio::Target, String> {
            match self.capture.source {
                Source::Window(value) => {
                    let mut pid = 0;
                    let hwnd = HWND(value as *mut _);
                    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
                    if pid == 0 || pid == std::process::id() {
                        return Err("Không xác định được ứng dụng của cửa sổ đã chọn.".into());
                    }
                    Ok(super::audio::Target::Window(pid))
                }
                Source::Monitor(_) => webview_pid.filter(|pid| *pid != 0)
                    .map(super::audio::Target::SystemExceptWebView)
                    .ok_or_else(|| "Không tìm thấy tiến trình phát âm thanh của SpaceLess.".into()),
            }
        }

        pub(super) fn update(&mut self) -> Result<bool, String> {
            let Some(frame) = self.capture.next_frame(Duration::from_millis(250))? else {
                return Ok(false);
            };
            let size = (
                self.capture.size.Width as u32,
                self.capture.size.Height as u32,
            );
            let result = if size == self.converter.input_size() {
                Capture::texture(&frame)
                    .and_then(|(texture, _)| self.converter.convert(&texture).map_err(err))
            } else {
                Err("Kích thước nguồn đã đổi. Hãy chọn lại nguồn để tiếp tục chia sẻ.".into())
            };
            let _ = frame.Close();
            result?;
            self.capture.delivered = true;
            Ok(true)
        }
    }

    pub fn sources() -> Result<Vec<CaptureSource>, String> {
        let mut items: Vec<(CaptureSource, Source)> = Vec::new();
        unsafe extern "system" fn window(hwnd: HWND, data: LPARAM) -> BOOL {
            if !IsWindowVisible(hwnd).as_bool()
                || IsIconic(hwnd).as_bool()
                || GetWindowTextLengthW(hwnd) == 0
            {
                return true.into();
            }
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == std::process::id() {
                return true.into();
            }
            let mut rect = RECT::default();
            if GetWindowRect(hwnd, &mut rect).is_err()
                || rect.right <= rect.left
                || rect.bottom <= rect.top
            {
                return true.into();
            }
            let mut title = vec![0u16; 512];
            let count = GetWindowTextW(hwnd, &mut title);
            if count <= 0 {
                return true.into();
            }
            let items = &mut *(data.0 as *mut Vec<(CaptureSource, Source)>);
            items.push((
                CaptureSource {
                    id: format!("window-{:x}", hwnd.0 as usize),
                    name: String::from_utf16_lossy(&title[..count as usize]),
                    kind: "window",
                },
                Source::Window(hwnd.0 as isize),
            ));
            true.into()
        }
        unsafe extern "system" fn monitor(
            handle: HMONITOR,
            _: HDC,
            _: *mut RECT,
            data: LPARAM,
        ) -> BOOL {
            let items = &mut *(data.0 as *mut Vec<(CaptureSource, Source)>);
            let number = items
                .iter()
                .filter(|(_, source)| matches!(source, Source::Monitor(_)))
                .count()
                + 1;
            items.push((
                CaptureSource {
                    id: format!("monitor-{:x}", handle.0 as usize),
                    name: format!("Màn hình {number}"),
                    kind: "monitor",
                },
                Source::Monitor(handle.0 as isize),
            ));
            true.into()
        }
        unsafe {
            EnumWindows(Some(window), LPARAM(&mut items as *mut _ as isize)).map_err(err)?;
            EnumDisplayMonitors(
                None,
                None,
                Some(monitor),
                LPARAM(&mut items as *mut _ as isize),
            )
            .ok()
            .map_err(err)?;
        }
        *available_sources().lock().map_err(err)? = items
            .iter()
            .map(|(item, source)| (item.id.clone(), *source))
            .collect();
        Ok(items.into_iter().map(|(item, _)| item).collect())
    }
    fn source(id: &str) -> Result<Source, String> {
        available_sources()
            .lock()
            .map_err(err)?
            .get(id)
            .copied()
            .ok_or_else(|| "Nguồn đã thay đổi. Hãy tải lại danh sách.".into())
    }
    pub fn thumbnail(id: String) -> Result<Vec<u8>, String> {
        let _apartment = Apartment::initialize()?;
        Capture::open(source(&id)?, None)?.preview()
    }
    pub fn start(
        id: String,
        quality: CaptureQuality,
        mut buffer: Option<FrameBuffer>,
    ) -> Result<u64, String> {
        let source = source(&id)?;
        with_capture(move |registry| {
            let mut capture = Capture::open(source, Some(quality.mode().1))?;
            let first = capture.raw_frame(quality, Duration::from_secs(3), buffer.as_mut())?;
            registry.serial += 1;
            let serial = registry.serial;
            registry.active = Some((
                serial,
                ActiveCapture {
                    capture,
                    quality,
                    first: Some(first),
                    buffer,
                },
            ));
            Ok(serial)
        })
    }
    pub fn frame(id: u64) -> Result<Vec<u8>, String> {
        with_capture(move |registry| {
            let (serial, capture) = registry.active.as_mut().ok_or("Chia sẻ đã dừng.")?;
            if *serial != id {
                return Err("Nguồn chia sẻ đã thay đổi.".into());
            }
            if let Some(first) = capture.first.take() {
                return Ok(first);
            }
            capture.capture.raw_frame(
                capture.quality,
                Duration::from_millis(80),
                capture.buffer.as_mut(),
            )
        })
    }
    pub fn stop(id: u64) -> Result<(), String> {
        with_capture(move |registry| {
            if registry
                .active
                .as_ref()
                .is_some_and(|(serial, _)| *serial == id)
            {
                registry.active = None;
            }
            Ok(())
        })
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]
        fn cannot_capture_an_unlisted_source() {
            assert!(start("window-invalid".into(), CaptureQuality::Sd, None).is_err());
        }
        #[test]
        fn stopping_an_old_session_is_harmless() {
            assert!(stop(u64::MAX).is_ok());
        }
        #[test]
        #[ignore = "requires an interactive Windows desktop and GPU"]
        fn native_monitor_produces_nv12_and_stops() {
            let monitor = sources()
                .unwrap()
                .into_iter()
                .find(|source| source.kind == "monitor")
                .unwrap();
            let preview = thumbnail(monitor.id.clone()).unwrap();
            assert!(preview.starts_with(&[0xff, 0xd8]));
            let session = start(monitor.id, CaptureQuality::Sd, None).unwrap();
            let packet = frame(session).unwrap();
            let width = u32::from_le_bytes(packet[..4].try_into().unwrap()) as usize;
            let height = u32::from_le_bytes(packet[4..8].try_into().unwrap()) as usize;
            assert!(width <= 1280 && height <= 720);
            assert_eq!(packet.len(), 16 + width * height * 3 / 2);
            stop(session).unwrap();
            assert!(frame(session).is_err());
        }
    }
}

#[tauri::command]
pub async fn screen_capture_sources() -> Result<Vec<CaptureSource>, String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(desktop::sources)
            .await
            .map_err(|error| error.to_string())?
    }
    #[cfg(not(windows))]
    {
        Err("Chọn nguồn trong ứng dụng hiện chỉ hỗ trợ Windows.".into())
    }
}

#[tauri::command]
pub async fn screen_capture_thumbnail(source_id: String) -> Result<tauri::ipc::Response, String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || desktop::thumbnail(source_id))
            .await
            .map_err(|error| error.to_string())?
            .map(tauri::ipc::Response::new)
    }
    #[cfg(not(windows))]
    {
        let _ = source_id;
        Err("Chọn nguồn trong ứng dụng hiện chỉ hỗ trợ Windows.".into())
    }
}

#[tauri::command]
pub async fn screen_capture_start(
    source_id: String,
    quality: CaptureQuality,
    buffer_key: Option<String>,
    webview: tauri::Webview,
) -> Result<u64, String> {
    #[cfg(windows)]
    {
        let buffer = match buffer_key {
            Some(key) if key.len() == 36 => {
                let ((width, height), _) = quality.mode();
                shared_buffer::FrameBuffer::open(
                    webview,
                    key,
                    16 + (width * height * 3 / 2) as usize,
                )
                .await
            }
            _ => None,
        };
        tauri::async_runtime::spawn_blocking(move || desktop::start(source_id, quality, buffer))
            .await
            .map_err(|error| error.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = (source_id, quality, buffer_key, webview);
        Err("Chọn nguồn trong ứng dụng hiện chỉ hỗ trợ Windows.".into())
    }
}

#[tauri::command]
pub async fn screen_capture_frame(session_id: u64) -> Result<tauri::ipc::Response, String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || desktop::frame(session_id))
            .await
            .map_err(|error| error.to_string())?
            .map(tauri::ipc::Response::new)
    }
    #[cfg(not(windows))]
    {
        let _ = session_id;
        Err("Chọn nguồn trong ứng dụng hiện chỉ hỗ trợ Windows.".into())
    }
}

#[tauri::command]
pub async fn screen_capture_stop(session_id: u64) -> Result<(), String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || desktop::stop(session_id))
            .await
            .map_err(|error| error.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = session_id;
        Ok(())
    }
}
