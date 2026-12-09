use std::{io::Write, path::PathBuf, sync::{Arc, Mutex}};
use tauri::Manager;
use tokio::sync::watch;
use webview2_com::{
    take_pwstr, Microsoft::Web::WebView2::Win32::*, NewWindowRequestedEventHandler,
    PermissionRequestedEventHandler, SetPermissionStateCompletedHandler,
};
use windows_core::{w, Interface, BOOL, PWSTR};

const ORIGIN: &str = "http://tauri.localhost";
const DEVICES: [COREWEBVIEW2_PERMISSION_KIND; 2] = [
    COREWEBVIEW2_PERMISSION_KIND_MICROPHONE,
    COREWEBVIEW2_PERMISSION_KIND_CAMERA,
];

pub struct MediaPermissions(watch::Receiver<Option<Result<(), ()>>>);

#[derive(Clone, Copy, serde::Serialize, serde::Deserialize)]
pub struct DevicePolicy {
    pub microphone: bool,
    pub camera: bool,
}

pub struct DevicePolicies {
    path: PathBuf,
    value: Arc<Mutex<DevicePolicy>>,
}

impl DevicePolicies {
    pub fn get(&self) -> DevicePolicy {
        *self.value.lock().unwrap()
    }

    pub fn set(&self, device: &str, allowed: bool) -> Result<DevicePolicy, String> {
        let mut current = self.value.lock().unwrap();
        let mut next = *current;
        match device {
            "microphone" => next.microphone = allowed,
            "camera" => next.camera = allowed,
            _ => return Err("Thiết bị không hợp lệ.".into()),
        }
        let save = || -> std::io::Result<()> {
            let dir = self.path.parent().unwrap();
            std::fs::create_dir_all(dir)?;
            let mut temp = tempfile::NamedTempFile::new_in(dir)?;
            serde_json::to_writer(&mut temp, &next)?;
            temp.flush()?;
            temp.persist(&self.path)?;
            Ok(())
        };
        save().map_err(|_| "Không thể lưu quyền thiết bị.".to_string())?;
        *current = next;
        Ok(next)
    }
}

impl MediaPermissions {
    pub async fn ready(&self) -> bool {
        let mut status = self.0.clone();
        matches!(
            tokio::time::timeout(std::time::Duration::from_secs(5), async {
                status.wait_for(Option::is_some).await.is_ok()
                    && *status.borrow() == Some(Ok(()))
            })
            .await,
            Ok(true)
        )
    }
}

fn trusted(uri: &str) -> bool {
    url::Url::parse(uri).is_ok_and(|url| url.origin().ascii_serialization() == ORIGIN)
}

pub fn configure(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let main = app
        .get_webview_window("main")
        .ok_or("Không tìm thấy cửa sổ SpaceLessApp.")?;
    let (status, receiver) = watch::channel(None);
    app.manage(MediaPermissions(receiver));
    let path = app.path().app_config_dir()?.join("device-permissions.json");
    let policy = match std::fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or(DevicePolicy { microphone: false, camera: false }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => DevicePolicy { microphone: true, camera: true },
        Err(_) => DevicePolicy { microphone: false, camera: false },
    };
    let policy = Arc::new(Mutex::new(policy));
    app.manage(DevicePolicies { path, value: policy.clone() });
    main.with_webview(move |view| {
        // Tauri invokes this callback on the WebView's UI thread.
        let result = unsafe {
            (|| -> windows_core::Result<()> {
                let webview = view.controller().CoreWebView2()?;
                let settings = webview.Settings()?;
                settings.SetAreDefaultContextMenusEnabled(false)?;
                settings
                    .cast::<ICoreWebView2Settings3>()?
                    .SetAreBrowserAcceleratorKeysEnabled(false)?;
                webview.add_NewWindowRequested(
                    &NewWindowRequestedEventHandler::create(Box::new(|_, args| {
                        if let Some(args) = args {
                            args.SetHandled(true)?;
                        }
                        Ok(())
                    })),
                    &mut 0,
                )?;
                settings.SetAreDefaultScriptDialogsEnabled(false)?;
                // Custom Paste replaces Edge's menu; do not persist clipboard access.
                webview.add_PermissionRequested(
                    &PermissionRequestedEventHandler::create(Box::new(move |_, args| {
                        let Some(args) = args else { return Ok(()) };
                        let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                        args.PermissionKind(&mut kind)?;
                        let media = DEVICES.contains(&kind);
                        if !media && kind != COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ {
                            return Ok(());
                        }
                        let mut initiated = BOOL::default();
                        args.IsUserInitiated(&mut initiated)?;
                        let mut origin = PWSTR::null();
                        args.Uri(&mut origin)?;
                        let args3 = args.cast::<ICoreWebView2PermissionRequestedEventArgs3>()?;
                        args3.SetSavesInProfile(false)?;
                        let permitted = match kind {
                            COREWEBVIEW2_PERMISSION_KIND_MICROPHONE => policy.lock().unwrap().microphone,
                            COREWEBVIEW2_PERMISSION_KIND_CAMERA => policy.lock().unwrap().camera,
                            _ => initiated.as_bool(),
                        };
                        args.SetState(if trusted(&take_pwstr(origin)) && permitted {
                            COREWEBVIEW2_PERMISSION_STATE_ALLOW
                        } else {
                            COREWEBVIEW2_PERMISSION_STATE_DENY
                        })
                    })),
                    &mut 0,
                )?;

                let profile = webview.cast::<ICoreWebView2_13>()?.Profile()?.cast::<ICoreWebView2Profile4>()?;
                let completed = std::rc::Rc::new(std::cell::Cell::new(0));
                for kind in DEVICES {
                    let status = status.clone();
                    let completed = completed.clone();
                    profile.SetPermissionState(
                        kind,
                        w!("http://tauri.localhost"),
                        COREWEBVIEW2_PERMISSION_STATE_DEFAULT,
                        &SetPermissionStateCompletedHandler::create(Box::new(move |result| {
                            if result.is_err() {
                                status.send_replace(Some(Err(())));
                            } else {
                                completed.set(completed.get() + 1);
                                if completed.get() == DEVICES.len() {
                                    status.send_replace(Some(Ok(())));
                                }
                            }
                            Ok(())
                        })),
                    )?;
                }
                Ok(())
            })()
        };
        if let Err(error) = result {
            status.send_replace(Some(Err(())));
            eprintln!("Không thể cấu hình hành vi WebView2: {error}");
        }
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::trusted;

    #[test]
    fn only_trusts_packaged_http_origin() {
        assert!(trusted("http://tauri.localhost:80/voice"));
        for uri in ["https://tauri.localhost", "http://tauri.localhost:1420", "http://tauri.localhost.example.test", "http://127.0.0.1"] {
            assert!(!trusted(uri));
        }
    }
}
