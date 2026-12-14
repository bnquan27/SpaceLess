mod auth;
mod invite_link;
mod password_recovery;
mod oauth_return;
mod screen_capture;
#[cfg(windows)]
mod save_dialog;
#[cfg(all(windows, not(debug_assertions)))]
mod windows_webview;

#[tauri::command]
fn export_design_notes(window: tauri::WebviewWindow, direction: String, content: String) -> Result<(), String> {
    #[cfg(windows)]
    return save_dialog::export_design_notes(window, direction, content);
    #[cfg(not(windows))]
    {
        let _ = (window, direction, content);
        Err("Xuất ghi chú Desktop hiện chỉ hỗ trợ Windows.".into())
    }
}

#[tauri::command]
fn get_device_permissions(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(all(windows, not(debug_assertions)))]
    {
        use tauri::Manager;
        return Ok(serde_json::json!(app.state::<windows_webview::DevicePolicies>().get()));
    }
    #[cfg(not(all(windows, not(debug_assertions))))]
    { let _ = app; Ok(serde_json::Value::Null) }
}

#[tauri::command]
fn set_device_permission(app: tauri::AppHandle, device: String, allowed: bool) -> Result<serde_json::Value, String> {
    #[cfg(all(windows, not(debug_assertions)))]
    {
        use tauri::Manager;
        return app.state::<windows_webview::DevicePolicies>().set(&device, allowed).map(|policy| serde_json::json!(policy));
    }
    #[cfg(not(all(windows, not(debug_assertions))))]
    { let _ = (app, device, allowed); Err("Không hỗ trợ tùy chọn quyền trên bản này.".into()) }
}

#[tauri::command]
async fn prepare_media_permissions(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(all(windows, not(debug_assertions)))]
    {
        use tauri::Manager;
        if !app.state::<windows_webview::MediaPermissions>().ready().await {
            return Err("Không thể chuẩn bị quyền thiết bị trong WebView2. Hãy mở lại app hoặc cập nhật WebView2.".into());
        }
    }
    #[cfg(not(all(windows, not(debug_assertions))))]
    let _ = app;
    Ok(())
}

#[tauri::command]
fn open_media_settings(app: tauri::AppHandle, device: String) -> Result<(), String> {
    let uri = match device.as_str() {
        "microphone" => "ms-settings:privacy-microphone",
        "camera" => "ms-settings:privacy-webcam",
        _ => return Err("Thiết bị không hợp lệ.".into()),
    };
    app.opener().open_url(uri, None::<&str>)
        .map_err(|_| "Không mở được Cài đặt Windows.".into())
}

use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
fn open_message_link(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let url = url::Url::parse(&url).map_err(|_| "Liên kết không hợp lệ.".to_string())?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Liên kết không hợp lệ.".into());
    }
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| "Không mở được liên kết.".into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(all(windows, feature = "native-screen-share"))]
    let _ = rustls::crypto::ring::default_provider().install_default();

    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _| {
        if args.len() == 2 && oauth_return::is_return_url(&args[1]) {
            oauth_return::focus_main_window(app);
        } else if args.len() == 2 {
            if !password_recovery::receive(app, &args[1]) { invite_link::receive(app, &args[1]); }
        }
    }));
    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            #[cfg(all(windows, not(debug_assertions)))]
            windows_webview::configure(app)?;
            oauth_return::register_if_missing(app.handle());
            for argument in std::env::args().skip(1) {
                if !password_recovery::receive(app.handle(), &argument) { invite_link::receive(app.handle(), &argument); }
            }
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                let urls = event.urls();
                for url in &urls {
                    if !password_recovery::receive(&handle, url.as_str()) { invite_link::receive(&handle, url.as_str()); }
                }
                if urls
                    .iter()
                    .any(|url| oauth_return::is_return_url(url.as_str()))
                {
                    oauth_return::focus_main_window(&handle);
                }
            });
            Ok(())
        })
        .manage(auth::AuthState::default())
        .manage(invite_link::PendingInvite::default())
        .manage(password_recovery::PendingReset::default())
        .manage(password_recovery::ResetReturn::default())
        .invoke_handler(tauri::generate_handler![
            open_message_link,
            screen_capture::screen_capture_sources,
            screen_capture::screen_capture_thumbnail,
            screen_capture::screen_capture_start,
            screen_capture::screen_capture_frame,
            screen_capture::screen_capture_stop,
            screen_capture::native_screen::native_screen_available,
            screen_capture::native_screen::native_screen_start,
            screen_capture::native_screen::native_screen_status,
            screen_capture::native_screen::native_screen_stop,
            invite_link::pending_channel_invite,
            invite_link::clear_channel_invite,
            password_recovery::pending_password_reset,
            password_recovery::clear_password_reset,
            auth::auth_forgot_password,
            auth::auth_reset_password,
            auth::auth_change_password,
            prepare_media_permissions,
            get_device_permissions,
            set_device_permission,
            open_media_settings,
            export_design_notes,
            auth::auth_availability,
            auth::app_connection_status,
            auth::auth_password_login,
            auth::auth_register,
            auth::auth_google_login,
            auth::auth_cancel,
            auth::auth_logout,
            auth::workspace::workspace_request,
            auth::workspace::workspace_socket_open,
            auth::workspace::workspace_socket_close,
            auth::workspace::workspace_refresh,
            auth::workspace::workspace_expiry,
            auth::workspace::workspace_upload,
            auth::workspace::workspace_upload_channel_icon,
            auth::workspace::workspace_download,
            auth::workspace::workspace_save_attachment,
        ])
        .run(tauri::generate_context!())
        .expect("error while running SpaceLessApp");
}
