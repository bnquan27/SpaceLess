use super::{AuthState, Session, STAGING_HEADER};
use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::{SinkExt, StreamExt};
use reqwest::{Method, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tauri::{ipc::Channel, State};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{client::IntoClientRequest, Message},
};

const MAX_FILE: usize = 25_000_000;
const MAX_CHANNEL_ICON: usize = 2_000_000;

#[derive(Serialize)]
pub struct WorkspaceError {
    status: u16,
    code: String,
    message: String,
}

impl WorkspaceError {
    fn new(status: u16, code: &str, message: &str) -> Self {
        Self {
            status,
            code: code.into(),
            message: message.into(),
        }
    }
    fn invalid() -> Self {
        Self::new(400, "INVALID_REQUEST", "Yêu cầu không hợp lệ.")
    }
    fn network() -> Self {
        Self::new(
            0,
            "NETWORK_ERROR",
            "Không kết nối được máy chủ. Vui lòng thử lại.",
        )
    }
    fn expired() -> Self {
        Self::new(
            401,
            "UNAUTHORIZED",
            "Phiên đã kết thúc. Vui lòng đăng nhập lại.",
        )
    }
}

type Result<T> = std::result::Result<T, WorkspaceError>;

fn session(state: &AuthState) -> Result<Session> {
    state
        .0
        .lock()
        .unwrap()
        .session
        .clone()
        .ok_or_else(WorkspaceError::expired)
}

// IPC is not an open proxy. Keep all authenticated traffic inside the configured API.
fn endpoint(path: &str) -> Result<&str> {
    let Some(relative) = path.strip_prefix('/') else {
        return Err(WorkspaceError::invalid());
    };
    let route = relative.split('?').next().unwrap_or_default();
    if route.is_empty()
        || relative.contains('#')
        || relative.chars().any(char::is_control)
        || route.split('/').any(|part| {
            part.is_empty()
                || matches!(part, "." | "..")
                || !part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
        })
        || !matches!(
            route.split('/').next(),
            Some(
                "bootstrap"
                    | "users"
                    | "channels"
                    | "channel-links"
                    | "rooms"
                    | "friends"
                    | "blocks"
                    | "dms"
                    | "invitations"
                    | "attachments"
                    | "images"
                    | "notifications"
                    | "link-previews"
            )
        )
    {
        return Err(WorkspaceError::invalid());
    }
    Ok(relative)
}

async fn checked(response: reqwest::Response) -> Result<reqwest::Response> {
    if response.status().is_success() {
        return Ok(response);
    }
    let status = response.status().as_u16();
    let body: Value = response.json().await.unwrap_or(Value::Null);
    Err(WorkspaceError::new(
        status,
        body["error"]["code"].as_str().unwrap_or("API_ERROR"),
        body["error"]["message"]
            .as_str()
            .unwrap_or("Máy chủ chưa xử lý được yêu cầu."),
    ))
}

async fn json_response(response: reqwest::Response) -> Result<Value> {
    let response = checked(response).await?;
    if response.status() == StatusCode::NO_CONTENT {
        return Ok(Value::Null);
    }
    response
        .json()
        .await
        .map_err(|_| WorkspaceError::new(502, "INVALID_RESPONSE", "Phản hồi máy chủ không hợp lệ."))
}

#[tauri::command]
pub async fn workspace_request(
    state: State<'_, AuthState>,
    path: String,
    method: String,
    body: Option<Value>,
) -> Result<Value> {
    let method = Method::from_bytes(method.as_bytes()).map_err(|_| WorkspaceError::invalid())?;
    if !matches!(
        method,
        Method::GET | Method::POST | Method::PUT | Method::PATCH | Method::DELETE
    ) {
        return Err(WorkspaceError::invalid());
    }
    let route = endpoint(&path)?;
    let session = session(&state)?;
    let mut request = session
        .api
        .request(method, route)
        .bearer_auth(&session.token);
    if let Some(body) = body {
        request = request.json(&body);
    }
    tokio::select! {
        _ = session.cancel.cancelled() => Err(WorkspaceError::expired()),
        result = async { json_response(request.send().await.map_err(|_| WorkspaceError::network())?).await } => result,
    }
}

#[tauri::command]
pub fn workspace_expiry(state: State<'_, AuthState>) -> Result<String> {
    Ok(session(&state)?.expires_at)
}

#[tauri::command]
pub async fn workspace_refresh(state: State<'_, AuthState>) -> Result<String> {
    let _guard = state.1.lock().await;
    let session = session(&state)?;
    let response = session
        .api
        .request(Method::POST, "auth/refresh")
        .bearer_auth(&session.token)
        .send()
        .await
        .map_err(|_| WorkspaceError::network())?;
    let token = super::token(checked(response).await?)
        .await
        .map_err(|_| WorkspaceError::network())?;
    let mut inner = state.0.lock().unwrap();
    let active = inner.session.as_mut().ok_or_else(WorkspaceError::expired)?;
    active.token = token.access_token;
    active.expires_at = token.expires_at;
    Ok(active.expires_at.clone())
}

#[tauri::command]
pub fn workspace_socket_open(
    state: State<'_, AuthState>,
    id: String,
    events: Channel<Value>,
) -> Result<()> {
    let mut inner = state.0.lock().unwrap();
    let session = inner.session.as_mut().ok_or_else(WorkspaceError::expired)?;
    let mut url = session
        .api
        .base
        .join("ws")
        .map_err(|_| WorkspaceError::invalid())?;
    let scheme = if url.scheme() == "https" { "wss" } else { "ws" };
    url.set_scheme(scheme)
        .map_err(|_| WorkspaceError::invalid())?;
    let mut request = url
        .as_str()
        .into_client_request()
        .map_err(|_| WorkspaceError::invalid())?;
    let mut authorization = format!("Bearer {}", session.token)
        .parse::<reqwest::header::HeaderValue>()
        .map_err(|_| WorkspaceError::invalid())?;
    authorization.set_sensitive(true);
    request.headers_mut().insert("authorization", authorization);
    if let Some(gate) = &session.api.staging_gate {
        request.headers_mut().insert(STAGING_HEADER, gate.clone());
    }
    let cancel = session.cancel.child_token();
    if let Some((_, previous)) = session.socket.replace((id, cancel.clone())) {
        previous.cancel();
    }
    tauri::async_runtime::spawn(async move {
        let run = async {
            let (mut socket, _) =
                match tokio::time::timeout(Duration::from_secs(12), connect_async(request)).await {
                    Ok(Ok(connection)) => connection,
                    result => {
                        let (reason, status) = match result {
                            Ok(Err(tokio_tungstenite::tungstenite::Error::Http(response))) => {
                                ("handshake", Some(response.status().as_u16()))
                            }
                            Err(_) => ("timeout", None),
                            _ => ("transport", None),
                        };
                        let _ =
                            events.send(json!({"kind":"closed", "reason":reason, "status":status}));
                        return None;
                    }
                };
            events.send(json!({"kind":"open"})).ok()?;
            let mut tick = tokio::time::interval(Duration::from_secs(5));
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            let mut counter = 0u64;
            let mut pending: Option<([u8; 8], Instant)> = None;
            loop {
                let frame = tokio::select! {
                    _ = tick.tick() => {
                        if let Some((_, sent)) = pending {
                            events.send(json!({"kind":"latency", "ms":null})).ok()?;
                            if sent.elapsed() >= Duration::from_secs(10) {
                                let _ = events.send(json!({"kind":"closed", "reason":"timeout"}));
                                return None;
                            }
                            continue;
                        }
                        counter = counter.wrapping_add(1);
                        let payload = counter.to_be_bytes();
                        pending = Some((payload, Instant::now()));
                        if !matches!(tokio::time::timeout(Duration::from_secs(5), socket.send(Message::Ping(payload.to_vec().into()))).await, Ok(Ok(()))) { break; }
                        continue;
                    }
                    frame = socket.next() => match frame { Some(Ok(frame)) => frame, _ => break },
                };
                match frame {
                    Message::Text(text) => {
                        if let Ok(data) = serde_json::from_str::<Value>(&text) {
                            if data["type"] == "PRESENCE_UPDATE" {
                                events
                                    .send(json!({"kind":"presence", "data":data["data"]}))
                                    .ok()?;
                            } else {
                                events.send(json!({"kind":"event", "data":data})).ok()?;
                            }
                        }
                    }
                    Message::Ping(_) => {
                        if socket.flush().await.is_err() {
                            break;
                        }
                    }
                    Message::Pong(payload) => {
                        if let Some((_, sent)) =
                            pending.filter(|(expected, _)| payload.as_ref() == expected)
                        {
                            pending = None;
                            events.send(json!({"kind":"latency", "ms":sent.elapsed().as_millis() as u64})).ok()?;
                        }
                    }
                    Message::Close(_) => break,
                    _ => {}
                }
            }
            Some(())
        };
        tokio::select! {
            _ = cancel.cancelled() => {},
            result = run => if result.is_some() { let _ = events.send(json!({"kind":"closed", "reason":"transport"})); }
        }
    });
    Ok(())
}

#[tauri::command]
pub fn workspace_socket_close(state: State<'_, AuthState>, id: String) {
    if let Some(session) = state.0.lock().unwrap().session.as_mut() {
        if session
            .socket
            .as_ref()
            .is_some_and(|(active, _)| *active == id)
        {
            if let Some((_, cancel)) = session.socket.take() {
                cancel.cancel();
            }
        }
    }
}

fn file_url(url: &Url) -> bool {
    (url.scheme() == "https"
        || (url.scheme() == "http"
            && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))))
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Upload {
    room_id: String,
    #[serde(flatten)]
    file: UploadFile,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelIconUpload {
    channel_id: String,
    #[serde(flatten)]
    file: UploadFile,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UploadFile {
    file_name: String,
    mime_type: String,
    encoded: String,
}

#[tauri::command]
pub async fn workspace_upload(state: State<'_, AuthState>, input: Upload) -> Result<String> {
    let session = session(&state)?;
    if input.room_id.is_empty() || !input.room_id.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(WorkspaceError::invalid());
    }
    let path = format!("rooms/{}/uploads/presign", input.room_id);
    upload_file(session, &path, input.file, MAX_FILE, None).await
}

#[tauri::command]
pub async fn workspace_upload_channel_icon(
    state: State<'_, AuthState>,
    input: ChannelIconUpload,
) -> Result<String> {
    let session = session(&state)?;
    if input.channel_id.is_empty() || !input.channel_id.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(WorkspaceError::invalid());
    }
    let path = format!("channels/{}/images/uploads/presign", input.channel_id);
    upload_file(session, &path, input.file, MAX_CHANNEL_ICON, Some("ICON")).await
}

async fn upload_file(
    session: Session,
    path: &str,
    input: UploadFile,
    max_bytes: usize,
    purpose: Option<&str>,
) -> Result<String> {
    if input.encoded.len() > max_bytes.div_ceil(3) * 4 {
        return Err(WorkspaceError::invalid());
    }
    let bytes = STANDARD
        .decode(input.encoded)
        .map_err(|_| WorkspaceError::invalid())?;
    if bytes.is_empty() || bytes.len() > max_bytes {
        return Err(WorkspaceError::invalid());
    }
    let mut metadata = json!({
        "file_name": input.file_name,
        "mime_type": input.mime_type,
        "file_size_bytes": bytes.len(),
    });
    if let Some(purpose) = purpose {
        metadata["purpose"] = json!(purpose);
    }
    let run = async {
        let grant = json_response(session.api.request(Method::POST, path)
            .bearer_auth(&session.token).json(&metadata)
            .send().await.map_err(|_| WorkspaceError::network())?).await?;
        let url = Url::parse(grant["put_url"].as_str().unwrap_or_default())
            .map_err(|_| WorkspaceError::invalid())?;
        if !file_url(&url) {
            return Err(WorkspaceError::invalid());
        }
        let mut request = session
            .api
            .client
            .put(url)
            .timeout(Duration::from_secs(120));
        for (name, value) in grant["required_headers"]
            .as_object()
            .ok_or_else(WorkspaceError::invalid)?
        {
            if matches!(
                name.to_ascii_lowercase().as_str(),
                "authorization" | "cookie" | "x-spaceless-staging-token"
            ) {
                return Err(WorkspaceError::invalid());
            }
            request = request.header(
                name.as_str(),
                value.as_str().ok_or_else(WorkspaceError::invalid)?,
            );
        }
        let response = request
            .body(bytes)
            .send()
            .await
            .map_err(|_| WorkspaceError::network())?;
        if !response.status().is_success() {
            return Err(WorkspaceError::new(
                response.status().as_u16(),
                "UPLOAD_FAILED",
                "Chưa tải được tệp lên kho.",
            ));
        }
        Ok(grant["upload_id"]
            .as_str()
            .ok_or_else(WorkspaceError::invalid)?
            .to_owned())
    };
    tokio::select! { _ = session.cancel.cancelled() => Err(WorkspaceError::expired()), result = run => result }
}

fn download_request(session: &Session, path: &str) -> Result<reqwest::RequestBuilder> {
    let url = session
        .api
        .base
        .join(path)
        .map_err(|_| WorkspaceError::invalid())?;
    let same_api = url.origin() == session.api.base.origin();
    let gateway = option_env!("VITE_SPACELESS_FILE_URL").unwrap_or("http://127.0.0.1:8081");
    let same_gateway = session.api.staging_gate.is_none()
        && (session.api.base.scheme() == "http"
            || option_env!("VITE_SPACELESS_FILE_URL").is_some())
        && Url::parse(gateway).is_ok_and(|base| file_url(&base) && base.origin() == url.origin());
    if !file_url(&url) || !(same_api || same_gateway) || !url.path().starts_with("/files/") {
        return Err(WorkspaceError::new(
            400,
            "FILE_ORIGIN",
            "Địa chỉ tải tệp chưa được cấu hình.",
        ));
    }
    let mut request = session
        .api
        .client
        .get(url)
        .bearer_auth(&session.token)
        .timeout(Duration::from_secs(30));
    if same_api {
        if let Some(gate) = &session.api.staging_gate {
            request = request.header(STAGING_HEADER, gate.clone());
        }
    }
    Ok(request)
}

#[tauri::command]
pub async fn workspace_download(
    state: State<'_, AuthState>,
    path: String,
) -> Result<tauri::ipc::Response> {
    let session = session(&state)?;
    let request = download_request(&session, &path)?;
    let run = async {
        let mut response = checked(
            request
                .send()
                .await
                .map_err(|_| WorkspaceError::network())?,
        )
        .await?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| WorkspaceError::network())?
        {
            if bytes.len() + chunk.len() > MAX_FILE {
                return Err(WorkspaceError::invalid());
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(tauri::ipc::Response::new(bytes))
    };
    tokio::select! { _ = session.cancel.cancelled() => Err(WorkspaceError::expired()), result = run => result }
}

#[cfg(windows)]
fn suggested_filename(name: &str) -> String {
    let name: String = name
        .chars()
        .take(180)
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let name = name.trim().trim_end_matches(['.', ' ']);
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    if name.is_empty()
        || matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ["COM", "LPT"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|suffix| {
                matches!(suffix.as_bytes(), [b'0'..=b'9']) || matches!(suffix, "¹" | "²" | "³")
            })
        })
    {
        "tep-dinh-kem".into()
    } else {
        name.into()
    }
}

#[cfg(windows)]
fn save_io(error: std::io::Error) -> WorkspaceError {
    if error.kind() == std::io::ErrorKind::AlreadyExists {
        WorkspaceError::new(
            409,
            "SAVE_EXISTS",
            "Tệp đã tồn tại. Vui lòng chọn tên khác.",
        )
    } else {
        WorkspaceError::new(422, "SAVE_IO", "Không thể lưu tệp vào vị trí đã chọn.")
    }
}

#[cfg(windows)]
#[tauri::command]
pub async fn workspace_save_attachment(
    window: tauri::WebviewWindow,
    state: State<'_, AuthState>,
    attachment_id: String,
    suggested_name: String,
    destination_mode: Option<String>,
) -> Result<&'static str> {
    use std::io::Write;
    if window.label() != "main"
        || attachment_id
            .parse::<u64>()
            .ok()
            .filter(|id| *id > 0)
            .is_none()
        || !attachment_id.bytes().all(|byte| byte.is_ascii_digit())
    {
        return Err(WorkspaceError::invalid());
    }
    let session = session(&state)?;
    let (send, receive) = tokio::sync::oneshot::channel();
    let dialog_error =
        || WorkspaceError::new(422, "SAVE_DIALOG", "Không thể mở hộp thoại lưu tệp.");
    let owner = window.clone();
    let suggested = suggested_filename(&suggested_name);
    let destination = match destination_mode.as_deref() {
    Some("downloads") => crate::save_dialog::downloads()
        .map_err(|_| WorkspaceError::new(422, "SAVE_IO", "Không tìm thấy thư mục Downloads."))?
        .join(&suggested),
    None | Some("choose") => {
    window
        .run_on_main_thread(move || {
            let result = owner.hwnd().map_err(|_| ()).and_then(|hwnd| {
                crate::save_dialog::choose(windows::Win32::Foundation::HWND(hwnd.0), &suggested)
                    .map_err(|_| ())
            });
            let _ = send.send(result);
        })
        .map_err(|_| dialog_error())?;
    let Some(destination) = receive
        .await
        .map_err(|_| dialog_error())?
        .map_err(|_| dialog_error())?
    else {
        return Ok("cancelled");
    };
    destination
    }
    _ => return Err(WorkspaceError::invalid()),
    };
    if session.cancel.is_cancelled() {
        return Err(WorkspaceError::expired());
    }
    let run = async {
        let folder = destination.parent().ok_or_else(WorkspaceError::invalid)?;
        if destination.symlink_metadata().is_ok() {
            return Err(save_io(std::io::ErrorKind::AlreadyExists.into()));
        }
        let grant = json_response(
            session
                .api
                .request(Method::GET, &format!("attachments/{attachment_id}/url"))
                .bearer_auth(&session.token)
                .send()
                .await
                .map_err(|_| WorkspaceError::network())?,
        )
        .await?;
        let path = grant["url"].as_str().ok_or_else(WorkspaceError::invalid)?;
        let mut response = checked(
            download_request(&session, path)?
                .send()
                .await
                .map_err(|_| WorkspaceError::network())?,
        )
        .await?;
        if response.status() != StatusCode::OK {
            return Err(WorkspaceError::invalid());
        }
        let expected = response.content_length();
        let mut temp = tempfile::NamedTempFile::new_in(folder).map_err(save_io)?;
        let mut size = 0;
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| WorkspaceError::network())?
        {
            size += chunk.len();
            if size > MAX_FILE {
                return Err(WorkspaceError::invalid());
            }
            temp.write_all(&chunk).map_err(save_io)?;
        }
        if size == 0 || expected.is_some_and(|length| length != size as u64) {
            return Err(WorkspaceError::invalid());
        }
        temp.as_file().sync_all().map_err(save_io)?;
        if session.cancel.is_cancelled() {
            return Err(WorkspaceError::expired());
        }
        temp.persist_noclobber(destination)
            .map_err(|error| save_io(error.error))?;
        Ok("saved")
    };
    tokio::select! { biased; _ = session.cancel.cancelled() => Err(WorkspaceError::expired()), result = run => result }
}

#[cfg(not(windows))]
#[tauri::command]
pub async fn workspace_save_attachment(
    _attachment_id: String,
    _suggested_name: String,
    _destination_mode: Option<String>,
) -> Result<&'static str> {
    Err(WorkspaceError::new(
        422,
        "SAVE_UNSUPPORTED",
        "Lưu tệp đính kèm hiện chỉ hỗ trợ Windows.",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_endpoints_are_relative_and_scoped() {
        assert!(endpoint("/users/search?q=Lan%20Anh").is_ok());
        assert!(endpoint("/rooms/1844674407370955/messages?limit=50").is_ok());
        for path in [
            "//example.com/rooms",
            "/rooms/../auth/logout",
            "/rooms/%2e%2e/auth/logout",
            "/rooms\\other",
            "/auth/refresh",
            "/rooms/1#x",
        ] {
            assert!(endpoint(path).is_err(), "Unexpectedly accepted {path}");
        }
    }
}
