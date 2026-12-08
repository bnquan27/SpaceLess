mod auth;
mod invite_link;
mod oauth_return;
mod screen_capture;
#[cfg(windows)]
mod save_dialog;
#[cfg(all(windows, not(debug_assertions)))]
mod windows_webview;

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
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _| {
        if args.len() == 2 && oauth_return::is_return_url(&args[1]) {
            oauth_return::focus_main_window(app);
        } else if args.len() == 2 {
            invite_link::receive(app, &args[1]);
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
                invite_link::receive(app.handle(), &argument);
            }
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                let urls = event.urls();
                for url in &urls {
                    invite_link::receive(&handle, url.as_str());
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
        .invoke_handler(tauri::generate_handler![
            open_message_link,
            screen_capture::screen_capture_sources,
            screen_capture::screen_capture_thumbnail,
            screen_capture::screen_capture_start,
            screen_capture::screen_capture_frame,
            screen_capture::screen_capture_stop,
            invite_link::pending_channel_invite,
            invite_link::clear_channel_invite,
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
