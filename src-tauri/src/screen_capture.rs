use serde::Serialize;

#[derive(Serialize)]
pub struct CaptureSource {
    id: String,
    name: String,
    kind: &'static str,
}

#[cfg(windows)]
mod desktop {
    use super::CaptureSource;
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
            Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession},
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

    #[derive(Clone, Copy)]
    enum Source {
        Window(isize),
        Monitor(isize),
    }
    #[derive(Default)]
    struct Registry {
        active: Option<(u64, Capture)>,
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
        initial_frame: Option<Vec<u8>>,
        size: windows::Graphics::SizeInt32,
        staging: Option<ID3D11Texture2D>,
    }
    impl Drop for Capture {
        fn drop(&mut self) {
            let _ = self.session.Close();
            let _ = self.pool.Close();
        }
    }
    impl Capture {
        fn open(source: Source) -> Result<Self, String> {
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
            let mut device = None;
            let mut context = None;
            unsafe {
                D3D11CreateDevice(
                    None,
                    D3D_DRIVER_TYPE_HARDWARE,
                    Default::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT,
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
            let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
                &direct_device,
                DirectXPixelFormat::B8G8R8A8UIntNormalized,
                2,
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
                initial_frame: None,
                size,
                staging: None,
            })
        }

        fn frame(&mut self, max_width: u32, timeout: Duration) -> Result<Vec<u8>, String> {
            if let Source::Window(value) = self.source {
                let hwnd = HWND(value as *mut _);
                if unsafe { !IsWindow(Some(hwnd)).as_bool() || IsIconic(hwnd).as_bool() } {
                    return Err(
                        "Cửa sổ đã đóng hoặc thu nhỏ. Hãy mở lại cửa sổ rồi chia sẻ.".into(),
                    );
                }
            }
            let deadline = Instant::now() + timeout;
            let (frame, size) = loop {
                if self.closed.load(Ordering::Acquire) {
                    return Err("Nguồn chia sẻ đã đóng.".into());
                }
                if Instant::now() >= deadline {
                    return if self.delivered {
                        Ok(Vec::new())
                    } else {
                        Err("Nguồn chưa gửi hình ảnh. Hãy mở cửa sổ rồi thử lại.".into())
                    };
                }
                if let Ok(frame) = self.pool.TryGetNextFrame() {
                    let size = frame.ContentSize().map_err(err)?;
                    if size.Width > 0 && size.Height > 0 && size == self.size {
                        break (frame, size);
                    }
                    frame.Close().map_err(err)?;
                    if size.Width > 0 && size.Height > 0 {
                        self.pool
                            .Recreate(
                                &self.direct_device,
                                DirectXPixelFormat::B8G8R8A8UIntNormalized,
                                2,
                                size,
                            )
                            .map_err(err)?;
                        self.size = size;
                        self.staging = None;
                    }
                }
                std::thread::sleep(Duration::from_millis(8));
            };
            let access: IDirect3DDxgiInterfaceAccess =
                frame.Surface().map_err(err)?.cast().map_err(err)?;
            let texture: ID3D11Texture2D = unsafe { access.GetInterface().map_err(err)? };
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            unsafe {
                texture.GetDesc(&mut desc);
            }
            if self.staging.is_none() {
                desc.Usage = D3D11_USAGE_STAGING;
                desc.BindFlags = 0;
                desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                desc.MiscFlags = 0;
                unsafe {
                    self.device
                        .CreateTexture2D(&desc, None, Some(&mut self.staging))
                        .map_err(err)?;
                }
            }
            let staging = self.staging.as_ref().ok_or("Không đọc được hình ảnh.")?;
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            unsafe {
                self.context.CopyResource(staging, &texture);
                self.context
                    .Map(staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                    .map_err(err)?;
            }
            let width = (size.Width as u32).min(desc.Width);
            let height = (size.Height as u32).min(desc.Height);
            let output_width = width.min(max_width);
            let output_height =
                ((height as u64 * output_width as u64 / width as u64) as u32).max(1);
            let mut rgb = Vec::with_capacity((output_width * output_height * 3) as usize);
            for y in 0..output_height {
                let source_y = y as u64 * height as u64 / output_height as u64;
                let row = unsafe {
                    std::slice::from_raw_parts(
                        mapped
                            .pData
                            .cast::<u8>()
                            .add(source_y as usize * mapped.RowPitch as usize),
                        width as usize * 4,
                    )
                };
                for x in 0..output_width {
                    let offset = (x as u64 * width as u64 / output_width as u64) as usize * 4;
                    rgb.extend_from_slice(&[row[offset + 2], row[offset + 1], row[offset]]);
                }
            }
            unsafe {
                self.context.Unmap(staging, 0);
            }
            frame.Close().map_err(err)?;
            let mut jpeg = Vec::new();
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 85)
                .encode(
                    &rgb,
                    output_width,
                    output_height,
                    image::ExtendedColorType::Rgb8,
                )
                .map_err(err)?;
            self.delivered = true;
            Ok(jpeg)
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
        Capture::open(source(&id)?)?.frame(320, Duration::from_secs(2))
    }
    pub fn start(id: String) -> Result<u64, String> {
        let source = source(&id)?;
        with_capture(move |registry| {
            let mut capture = Capture::open(source)?;
            capture.initial_frame = Some(capture.frame(1280, Duration::from_secs(3))?);
            registry.serial += 1;
            let serial = registry.serial;
            registry.active = Some((serial, capture));
            Ok(serial)
        })
    }
    pub fn frame(id: u64) -> Result<Vec<u8>, String> {
        with_capture(move |registry| {
            let (serial, capture) = registry.active.as_mut().ok_or("Chia sẻ đã dừng.")?;
            if *serial != id {
                return Err("Nguồn chia sẻ đã thay đổi.".into());
            }
            if let Some(first) = capture.initial_frame.take() {
                return Ok(first);
            }
            capture.frame(1280, Duration::from_millis(100))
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
            assert!(start("window-invalid".into()).is_err());
        }
        #[test]
        fn stopping_an_old_session_is_harmless() {
            assert!(stop(u64::MAX).is_ok());
        }
        #[test]
        #[ignore = "requires an interactive Windows desktop and GPU"]
        fn native_monitor_produces_jpeg_and_stops() {
            let monitor = sources()
                .unwrap()
                .into_iter()
                .find(|source| source.kind == "monitor")
                .unwrap();
            let preview = thumbnail(monitor.id.clone()).unwrap();
            assert!(preview.starts_with(&[0xff, 0xd8]));
            let session = start(monitor.id).unwrap();
            assert!(frame(session).unwrap().starts_with(&[0xff, 0xd8]));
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
pub async fn screen_capture_start(source_id: String) -> Result<u64, String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || desktop::start(source_id))
            .await
            .map_err(|error| error.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = source_id;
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
