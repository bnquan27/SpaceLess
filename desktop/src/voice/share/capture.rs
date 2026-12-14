use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering::*},
        mpsc,
    },
    time::{Duration, Instant},
};

use image::{Rgba, RgbaImage};
use windows::{
    Foundation::{TimeSpan, TypedEventHandler},
    Graphics::{
        Capture::{
            Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem,
            GraphicsCaptureSession,
        },
        DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
        SizeInt32,
    },
    Win32::{
        Foundation::{HWND, LPARAM, RECT},
        Graphics::{
            Direct3D::D3D_DRIVER_TYPE_HARDWARE,
            Direct3D11::*,
            Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute},
            Dxgi::IDXGIDevice,
            Gdi::{EnumDisplayMonitors, HDC, HMONITOR},
        },
        System::{
            Com::{COINIT_MULTITHREADED, CoInitializeEx},
            WinRT::{
                Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess},
                Graphics::Capture::IGraphicsCaptureItemInterop,
            },
        },
        UI::WindowsAndMessaging::*,
    },
    core::{BOOL, Interface, factory},
};

use super::{Choice, Origin, nv12::Converter};

const FORMAT: DirectXPixelFormat = DirectXPixelFormat::B8G8R8A8UIntNormalized;
const PREVIEW: u32 = 320;

type Result<T> = std::result::Result<T, String>;

fn broken(error: windows::core::Error) -> String {
    if error.code() == windows::Win32::Foundation::E_ACCESSDENIED {
        return super::DENIED.into();
    }
    format!(
        "Không chụp được nội dung đã chọn. Hãy chọn lại. ({})",
        error.code()
    )
}

struct Feed {
    origin: Origin,
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    direct: IDirect3DDevice,
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    _item: GraphicsCaptureItem,
    closed: Arc<AtomicBool>,
    arrived: mpsc::Receiver<()>,
    frames: i32,
    size: SizeInt32,
    delivered: bool,
}

impl Drop for Feed {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

impl Feed {
    fn open(origin: Origin, live: bool) -> Result<Self> {
        let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        if !GraphicsCaptureSession::IsSupported().is_ok_and(|yes| yes) {
            return Err("Bản Windows này chưa hỗ trợ chia sẻ màn hình.".into());
        }
        Self::start(origin, live).map_err(broken)
    }

    fn start(origin: Origin, live: bool) -> windows::core::Result<Self> {
        let interop = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
        let item: GraphicsCaptureItem = unsafe {
            match origin {
                Origin::Window(value) => interop.CreateForWindow(HWND(value as _))?,
                Origin::Monitor(value) => interop.CreateForMonitor(HMONITOR(value as _))?,
            }
        };
        let size = item.Size()?;
        let flags = match live {
            true => D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
            false => D3D11_CREATE_DEVICE_BGRA_SUPPORT,
        };
        let (mut device, mut context) = (None, None);
        use windows::Win32::Graphics::{Direct3D::D3D_DRIVER_TYPE_UNKNOWN, Dxgi::IDXGIAdapter};
        let adapter: Option<IDXGIAdapter> = None;
        #[cfg(test)]
        let adapter = if let Ok(id) = std::env::var("QA_DXGI_VENDOR") {
            use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1};
            let vendor = u32::from_str_radix(&id, 16).expect("hexadecimal vendor");
            let factory: IDXGIFactory1 = unsafe { CreateDXGIFactory1()? };
            let mut index = 0;
            loop {
                let gpu = unsafe { factory.EnumAdapters(index)? };
                if unsafe { gpu.GetDesc()? }.VendorId == vendor {
                    break Some(gpu);
                }
                index += 1;
            }
        } else {
            adapter
        };
        unsafe {
            D3D11CreateDevice(
                adapter.as_ref(),
                if adapter.is_some() {
                    D3D_DRIVER_TYPE_UNKNOWN
                } else {
                    D3D_DRIVER_TYPE_HARDWARE
                },
                Default::default(),
                flags,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )?
        };
        let device = device.ok_or_else(windows::core::Error::empty)?;
        let context = context.ok_or_else(windows::core::Error::empty)?;
        let dxgi: IDXGIDevice = device.cast()?;
        let direct: IDirect3DDevice =
            unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi)? }.cast()?;
        let frames = if live { 3 } else { 2 };
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&direct, FORMAT, frames, size)?;
        let session = pool.CreateCaptureSession(&item)?;
        let closed = Arc::new(AtomicBool::new(false));
        let gone = closed.clone();
        item.Closed(&TypedEventHandler::new(move |_, _| {
            gone.store(true, Release);
            Ok(())
        }))?;
        let (ready, arrived) = mpsc::sync_channel(1);
        pool.FrameArrived(&TypedEventHandler::new(move |_, _| {
            let _ = ready.try_send(());
            Ok(())
        }))?;
        if live {
            let _ = session.SetMinUpdateInterval(TimeSpan { Duration: 110_000 });
        }
        session.StartCapture()?;
        Ok(Self {
            origin,
            device,
            context,
            direct,
            pool,
            session,
            _item: item,
            closed,
            arrived,
            frames,
            size,
            delivered: false,
        })
    }

    fn next(&mut self, wait: Duration) -> Result<Option<Direct3D11CaptureFrame>> {
        if let Origin::Window(value) = self.origin {
            let window = HWND(value as _);
            if unsafe { !IsWindow(Some(window)).as_bool() || IsIconic(window).as_bool() } {
                return Err("Cửa sổ đã đóng hoặc thu nhỏ. Hãy mở lại cửa sổ rồi chia sẻ.".into());
            }
        }
        let end = Instant::now() + wait;
        loop {
            if self.closed.load(Acquire) {
                return Err("Nội dung đang chia sẻ đã đóng.".into());
            }
            if let Ok(mut frame) = self.pool.TryGetNextFrame() {
                if let Ok(newer) = self.pool.TryGetNextFrame() {
                    let _ = frame.Close();
                    frame = newer
                }
                let size = frame.ContentSize().map_err(broken)?;
                let real = size.Width > 0 && size.Height > 0;
                if real && size == self.size {
                    return Ok(Some(frame));
                }
                let _ = frame.Close();
                if real {
                    self.pool
                        .Recreate(&self.direct, FORMAT, self.frames, size)
                        .map_err(broken)?;
                    self.size = size
                }
            }
            let left = end.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return match self.delivered {
                    true => Ok(None),
                    false => Err("Chưa có hình từ nguồn này. Hãy mở cửa sổ rồi thử lại.".into()),
                };
            }
            let _ = self
                .arrived
                .recv_timeout(left.min(Duration::from_millis(25)));
        }
    }

    fn texture(frame: &Direct3D11CaptureFrame) -> windows::core::Result<ID3D11Texture2D> {
        let access: IDirect3DDxgiInterfaceAccess = frame.Surface()?.cast()?;
        unsafe { access.GetInterface() }
    }

    fn picture(&self, frame: &Direct3D11CaptureFrame) -> windows::core::Result<RgbaImage> {
        let texture = Self::texture(frame)?;
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { texture.GetDesc(&mut desc) };
        let width = (self.size.Width as u32).min(desc.Width);
        let height = (self.size.Height as u32).min(desc.Height);
        desc.Usage = D3D11_USAGE_STAGING;
        desc.BindFlags = 0;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
        desc.MiscFlags = 0;
        let mut copy = None;
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        unsafe {
            self.device.CreateTexture2D(&desc, None, Some(&mut copy))?;
            let copy = copy.ok_or_else(windows::core::Error::empty)?;
            self.context.CopyResource(&copy, &texture);
            self.context
                .Map(&copy, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
            let pitch = mapped.RowPitch as usize;
            let bytes =
                std::slice::from_raw_parts(mapped.pData.cast::<u8>(), pitch * height as usize);
            let picture = shrink(bytes, pitch, (width, height));
            self.context.Unmap(&copy, 0);
            Ok(picture)
        }
    }
}

fn shrink(bytes: &[u8], pitch: usize, (width, height): (u32, u32)) -> RgbaImage {
    let wide = width.min(PREVIEW);
    let high = ((height as u64 * wide as u64 / width as u64) as u32).max(1);
    let spread = |at: u32, out: u32, full: u32| {
        let edge = |at: u32| (at as u64 * full as u64 / out as u64) as usize;
        edge(at)..edge(at + 1).max(edge(at) + 1)
    };
    RgbaImage::from_fn(wide, high, |x, y| {
        let mut sum = [0u32; 3];
        let mut count = 0;
        for row in spread(y, high, height) {
            for column in spread(x, wide, width) {
                let at = row * pitch + column * 4;
                for (slot, value) in sum.iter_mut().zip(&bytes[at..at + 3]) {
                    *slot += *value as u32
                }
                count += 1
            }
        }
        let [a, b, c] = sum.map(|value| (value / count) as u8);
        Rgba([a, b, c, 255])
    })
}

pub struct Capture {
    feed: Feed,
    converter: Converter,
}

impl Capture {
    pub fn open(origin: Origin, limit: (u32, u32), fps: u32) -> Result<Self> {
        let feed = Feed::open(origin, true)?;
        let size = (
            feed.size.Width.max(2) as u32,
            feed.size.Height.max(2) as u32,
        );
        let converter = Converter::new(&feed.device, &feed.context, size, limit, fps);
        Ok(Self {
            converter: converter.map_err(broken)?,
            feed,
        })
    }

    pub fn device(&self) -> &ID3D11Device {
        &self.feed.device
    }

    pub fn texture(&self) -> &ID3D11Texture2D {
        self.converter.texture()
    }

    pub fn size(&self) -> (u32, u32) {
        self.converter.output_size()
    }

    pub fn update(&mut self) -> Result<bool> {
        let Some(frame) = self.feed.next(Duration::from_millis(250))? else {
            return Ok(false);
        };
        let size = (self.feed.size.Width as u32, self.feed.size.Height as u32);
        let result = match size == self.converter.input_size() {
            true => Feed::texture(&frame)
                .and_then(|texture| self.converter.convert(&texture))
                .map_err(broken),
            false => Err(
                "Kích thước cửa sổ đã đổi nên đã dừng chia sẻ. Hãy chọn lại để tiếp tục.".into(),
            ),
        };
        let _ = frame.Close();
        result?;
        self.feed.delivered = true;
        Ok(true)
    }

    pub fn read(&self, luma: (&mut [u8], usize), chroma: (&mut [u8], usize)) -> Result<()> {
        self.converter
            .read_planes(&self.feed.context, luma, chroma)
            .map_err(broken)
    }
}

pub fn peek(origin: Origin) -> Result<RgbaImage> {
    #[cfg(feature = "qa")]
    if std::env::var_os("SPACELESS_QA_CAPTURE_DENIED")
        .is_some_and(|p| std::path::Path::new(&p).exists())
    {
        return Err(broken(windows::core::Error::from_hresult(
            windows::Win32::Foundation::E_ACCESSDENIED,
        )));
    }
    let mut feed = Feed::open(origin, false)?;
    let frame = feed
        .next(Duration::from_secs(2))?
        .ok_or("Chưa có ảnh xem trước.")?;
    let picture = feed.picture(&frame).map_err(broken);
    let _ = frame.Close();
    picture
}

unsafe extern "system" fn window(window: HWND, data: LPARAM) -> BOOL {
    let choices = unsafe { &mut *(data.0 as *mut Vec<Choice>) };
    let mut cloaked = 0u32;
    let mut owner = 0;
    let mut place = RECT::default();
    let mut title = [0u16; 512];
    let length = unsafe {
        let _ = DwmGetWindowAttribute(window, DWMWA_CLOAKED, (&raw mut cloaked).cast(), 4);
        GetWindowThreadProcessId(window, Some(&mut owner));
        if !IsWindowVisible(window).as_bool()
            || IsIconic(window).as_bool()
            || cloaked != 0
            || owner == std::process::id()
            || GetWindowRect(window, &mut place).is_err()
        {
            return true.into();
        }
        GetWindowTextW(window, &mut title)
    };
    if length > 0 && place.right > place.left && place.bottom > place.top {
        choices.push(Choice {
            origin: Origin::Window(window.0 as isize),
            name: String::from_utf16_lossy(&title[..length as usize]),
        })
    }
    true.into()
}

unsafe extern "system" fn monitor(screen: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
    let choices = unsafe { &mut *(data.0 as *mut Vec<Choice>) };
    let before = choices
        .iter()
        .filter(|c| matches!(c.origin, Origin::Monitor(_)));
    let number = before.count() + 1;
    choices.push(Choice {
        origin: Origin::Monitor(screen.0 as isize),
        name: format!("Màn hình {number}"),
    });
    true.into()
}

pub fn list() -> Result<Vec<Choice>> {
    let mut choices: Vec<Choice> = Vec::new();
    let data = LPARAM(&raw mut choices as isize);
    unsafe {
        EnumWindows(Some(window), data).map_err(broken)?;
        EnumDisplayMonitors(None, None, Some(monitor), data)
            .ok()
            .map_err(broken)?
    }
    Ok(choices)
}

#[test]
fn previews_average_the_pixels_they_drop() {
    let mut bytes = vec![0u8; 640 * 4 * 2];
    for pixel in bytes.chunks_mut(8) {
        pixel.copy_from_slice(&[0, 0, 0, 0, 200, 100, 50, 0]);
    }
    let picture = shrink(&bytes, 640 * 4, (640, 2));
    assert_eq!(picture.dimensions(), (320, 1));
    assert_eq!(picture.get_pixel(0, 0).0, [100, 50, 25, 255]);
}

#[test]
#[ignore = "cần màn hình Windows và GPU"]
fn a_real_screen_gives_a_preview_and_a_picture() {
    let choices = list().unwrap();
    let screen = choices
        .iter()
        .find(|choice| matches!(choice.origin, Origin::Monitor(_)))
        .unwrap();
    assert_eq!(peek(screen.origin).unwrap().width(), PREVIEW);
    let mut capture = Capture::open(screen.origin, (1280, 720), 30).unwrap();
    assert!(capture.update().unwrap());
    let (width, height) = capture.size();
    assert!(width <= 1280 && height <= 720);
    let mut luma = vec![0; (width * height) as usize];
    let mut chroma = vec![0; luma.len() / 2];
    capture
        .read((&mut luma, width as usize), (&mut chroma, width as usize))
        .unwrap();
    assert!(luma.iter().any(|value| *value != luma[0]));
}
