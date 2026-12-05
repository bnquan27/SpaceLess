use tauri::Manager;
use webview2_com::{
    take_pwstr, Microsoft::Web::WebView2::Win32::*, PermissionRequestedEventHandler,
};
use windows_core::{Interface, BOOL, PWSTR};

pub fn configure(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let main = app
        .get_webview_window("main")
        .ok_or("Không tìm thấy cửa sổ SpaceLessApp.")?;
    main.with_webview(|view| {
        // Tauri invokes this callback on the WebView's UI thread.
        let result = unsafe {
            (|| -> windows_core::Result<()> {
                let webview = view.controller().CoreWebView2()?;
                let settings = webview.Settings()?;
                settings.SetAreDefaultContextMenusEnabled(false)?;
                settings
                    .cast::<ICoreWebView2Settings3>()?
                    .SetAreBrowserAcceleratorKeysEnabled(false)?;
                // Custom Paste replaces Edge's menu; do not persist clipboard access.
                webview.add_PermissionRequested(
                    &PermissionRequestedEventHandler::create(Box::new(|_, args| {
                        let Some(args) = args else { return Ok(()) };
                        let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                        args.PermissionKind(&mut kind)?;
                        if kind != COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ {
                            return Ok(());
                        }
                        let mut initiated = BOOL::default();
                        args.IsUserInitiated(&mut initiated)?;
                        let mut origin = PWSTR::null();
                        args.Uri(&mut origin)?;
                        let trusted = url::Url::parse(&take_pwstr(origin)).is_ok_and(|url| {
                            matches!(url.scheme(), "http" | "https")
                                && url.host_str() == Some("tauri.localhost")
                                && url.port().is_none()
                        });
                        let args3 = args.cast::<ICoreWebView2PermissionRequestedEventArgs3>()?;
                        args3.SetSavesInProfile(false)?;
                        args.SetState(if trusted && initiated.as_bool() {
                            COREWEBVIEW2_PERMISSION_STATE_ALLOW
                        } else {
                            COREWEBVIEW2_PERMISSION_STATE_DENY
                        })
                    })),
                    &mut 0,
                )
            })()
        };
        if let Err(error) = result {
            eprintln!("Không thể cấu hình hành vi WebView2: {error}");
        }
    })?;
    Ok(())
}
