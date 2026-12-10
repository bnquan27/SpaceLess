use webview2_com::{take_pwstr, Microsoft::Web::WebView2::Win32::*};
use windows::{
    core::{Interface, PCWSTR, PWSTR},
    Win32::{
        Foundation::{E_INVALIDARG, HANDLE},
        System::Memory::*,
    },
};

pub(super) struct FrameBuffer {
    address: usize,
    capacity: usize,
}

impl FrameBuffer {
    pub(super) async fn open(
        webview: tauri::Webview,
        key: String,
        capacity: usize,
    ) -> Option<Self> {
        let (reply, response) = tokio::sync::oneshot::channel();
        webview
            .with_webview(move |view| {
                let buffer = (|| -> windows::core::Result<Self> {
                    let webview = unsafe { view.controller().CoreWebView2()? };
                    let mut source = PWSTR::null();
                    unsafe { webview.Source(&mut source)? };
                    let origin = take_pwstr(source);
                    let trusted = url::Url::parse(&origin).is_ok_and(|url| {
                        matches!(url.scheme(), "http" | "https")
                            && (url.host_str() == Some("tauri.localhost") && url.port().is_none()
                                || cfg!(debug_assertions)
                                    && url.host_str() == Some("127.0.0.1")
                                    && url.port() == Some(1420))
                    });
                    if !trusted {
                        return Err(windows::core::Error::empty());
                    }
                    let environment: ICoreWebView2Environment12 = view.environment().cast()?;
                    let destination: ICoreWebView2_17 = webview.cast()?;
                    let shared = unsafe { environment.CreateSharedBuffer(capacity as u64)? };
                    let mut handle = HANDLE::default();
                    unsafe { shared.FileMappingHandle(&mut handle)? };
                    let mapping = unsafe { MapViewOfFile(handle, FILE_MAP_WRITE, 0, 0, capacity) };
                    if mapping.Value.is_null() {
                        return Err(windows::core::Error::from_thread());
                    }
                    let buffer = Self {
                        address: mapping.Value as usize,
                        capacity,
                    };
                    let data: Vec<u16> = serde_json::json!({"screenCapture": key})
                        .to_string()
                        .encode_utf16()
                        .chain(Some(0))
                        .collect();
                    unsafe {
                        destination.PostSharedBufferToScript(
                            &shared,
                            COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
                            PCWSTR(data.as_ptr()),
                        )?;
                        let _ = shared.Close();
                    }
                    Ok(buffer)
                })();
                let _ = reply.send(buffer.ok());
            })
            .ok()?;
        response.await.ok().flatten()
    }

    pub(super) fn write_packet(
        &mut self,
        length: usize,
        fill: impl FnOnce(&mut [u8]),
    ) -> windows::core::Result<Vec<u8>> {
        if length > self.capacity {
            return Err(E_INVALIDARG.into());
        }
        // The renderer reads after this command resolves and requests the next frame after copying.
        let packet = unsafe { std::slice::from_raw_parts_mut(self.address as *mut u8, length) };
        fill(packet);
        Ok((length as u32).to_le_bytes().to_vec())
    }
}

impl Drop for FrameBuffer {
    fn drop(&mut self) {
        unsafe {
            let _ = UnmapViewOfFile(MEMORY_MAPPED_VIEW_ADDRESS {
                Value: self.address as *mut _,
            });
        }
    }
}
