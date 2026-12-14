use axum::{extract::State as Shared, http::{StatusCode, Uri}, response::Response, routing::get, Router};
use serde::Serialize;
use serde_json::{json, Value};
use std::{net::Ipv4Addr, sync::{Arc, Mutex}, time::Duration};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::{net::TcpListener, sync::Notify};
use tokio_util::sync::CancellationToken;

// Matches the server-side token lifetime; each new request restarts the window.
const RETURN_WINDOW: Duration = Duration::from_secs(15 * 60);

#[derive(Default)]
pub struct PendingReset(Mutex<Option<String>>);

fn valid_token(token: &str) -> bool { token.len()==64 && token.bytes().all(|byte| byte.is_ascii_hexdigit()) }
fn reset_token(value: &str) -> Option<&str> {
    let token = value.strip_prefix("spacelessapp://reset-password/").or_else(||value.strip_prefix("spacelessmembers://reset-password/"))?;
    valid_token(token).then_some(token)
}
fn store(app: &AppHandle, token: &str) -> bool {
    let state = app.state::<PendingReset>();
    let Ok(mut pending) = state.0.lock() else { return false; };
    *pending=Some(token.to_owned()); drop(pending);
    crate::oauth_return::focus_main_window(app);
    let _=app.emit("password-reset",());
    true
}
pub fn receive(app: &AppHandle, value: &str) -> bool {
    reset_token(value).is_some_and(|token| store(app, token))
}
#[tauri::command]
pub fn pending_password_reset(state: State<'_,PendingReset>) -> Result<Option<String>,String> {
    state.0.lock().map(|token|token.clone()).map_err(|_|"Không đọc được liên kết khôi phục.".into())
}
#[tauri::command]
pub fn clear_password_reset(state: State<'_,PendingReset>, token: String) -> Result<(),String> {
    let mut pending=state.0.lock().map_err(|_|"Không cập nhật được liên kết khôi phục.".to_string())?;
    if pending.as_deref()==Some(&token) { *pending=None; }
    Ok(())
}

pub(crate) async fn response(response: reqwest::Response) -> Result<(),String> {
    let status=response.status();
    if status.is_success() { return Ok(()); }
    let body: Value=response.json().await.unwrap_or(Value::Null);
    Err(body["error"]["message"].as_str().filter(|value|value.len()<500).unwrap_or("Máy chủ chưa xử lý được yêu cầu. Hãy thử lại sau.").to_owned())
}

// Like the Google sign-in loopback: the emailed page returns the token to
// http://127.0.0.1:<port>/reset, so no browser has to launch spacelessapp://.
#[derive(Clone, Serialize)]
pub(crate) struct DesktopReturn { port: u16, state: String }

struct ActiveReturn { info: DesktopReturn, extend: Arc<Notify>, stop: CancellationToken }

#[derive(Default)]
pub struct ResetReturn(Mutex<Option<ActiveReturn>>);

struct ReturnState { app: AppHandle, expected: String, stop: CancellationToken }

fn return_token(uri: &Uri, expected: &str) -> Option<String> {
    let query = uri.query()?;
    if uri.path() != "/reset" || query.len() > 512 { return None; }
    let pairs: Vec<(String,String)> = url::form_urlencoded::parse(query.as_bytes()).into_owned().collect();
    let only = |key: &str| {
        let mut values = pairs.iter().filter(|(name,_)| name==key);
        let first = values.next()?;
        values.next().is_none().then(|| first.1.clone())
    };
    let (state, token) = (only("state")?, only("token")?);
    (pairs.len()==2 && state==expected && valid_token(&token)).then_some(token)
}

fn return_page(received: bool) -> Response {
    if received {
        crate::auth::loopback_page(StatusCode::OK, "Đã chuyển sang SpaceLess",
            "Quay lại cửa sổ SpaceLess để đặt mật khẩu mới. Bạn có thể đóng thẻ này.",
            r#"<a class="return-link" href="spacelessapp://auth/return">Mở SpaceLess</a>"#)
    } else {
        crate::auth::loopback_page(StatusCode::BAD_REQUEST, "Liên kết không hợp lệ",
            "Liên kết này không dùng được trên máy này nữa. Hãy yêu cầu email khôi phục mới trong SpaceLess.", "")
    }
}

async fn receive_return(Shared(state): Shared<Arc<ReturnState>>, uri: Uri) -> Response {
    let received = return_token(&uri, &state.expected).is_some_and(|token| store(&state.app, &token));
    // One successful return closes the port; later clicks fall back to spacelessapp://.
    if received { state.stop.cancel(); }
    return_page(received)
}

/// Opens (or reuses) the loopback port that the next reset email links back to.
/// Returns None when no port can be opened; the email then keeps only the app link.
pub(crate) async fn listen(app: &AppHandle) -> Option<DesktopReturn> {
    let slot = app.state::<ResetReturn>();
    {
        let active = slot.0.lock().ok()?;
        if let Some(active) = active.as_ref().filter(|active| !active.stop.is_cancelled()) {
            active.extend.notify_one();
            return Some(active.info.clone());
        }
    }
    let expected = crate::auth::random_secret().ok()?;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.ok()?;
    let info = DesktopReturn { port: listener.local_addr().ok()?.port(), state: expected.clone() };
    let (stop, extend) = (CancellationToken::new(), Arc::new(Notify::new()));
    let router = Router::new()
        .route("/reset", get(receive_return))
        .fallback(|| async { return_page(false) })
        .with_state(Arc::new(ReturnState { app: app.clone(), expected, stop: stop.clone() }));
    let (timer_stop, timer_extend) = (stop.clone(), extend.clone());
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::select! {
                _ = timer_stop.cancelled() => break,
                _ = timer_extend.notified() => continue,
                _ = tokio::time::sleep(RETURN_WINDOW) => { timer_stop.cancel(); break; }
            }
        }
    });
    let serve_stop = stop.clone();
    tauri::async_runtime::spawn(async move {
        let _ = axum::serve(listener, router).with_graceful_shutdown(serve_stop.cancelled_owned()).await;
    });
    let replaced = slot.0.lock().ok()?.replace(ActiveReturn { info: info.clone(), extend, stop });
    if let Some(old) = replaced { old.stop.cancel(); }
    Some(info)
}

// Commands live beside auth so config and session tokens never cross into JavaScript.
pub(crate) fn forgot_body(email: String, desktop_return: Option<&DesktopReturn>) -> Value {
    match desktop_return {
        Some(desktop_return) => json!({"email":email,"desktop_return":desktop_return}),
        None => json!({"email":email}),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reset_links_accept_only_a_fixed_route_and_hex_token() {
        assert!(reset_token(&format!("spacelessapp://reset-password/{}","a".repeat(64))).is_some());
        assert!(reset_token(&format!("spacelessmembers://reset-password/{}","a".repeat(64))).is_some());
        for value in ["https://reset-password/abc", "spacelessapp://reset-password/", &format!("spacelessapp://reset-password/{}?x=1","a".repeat(64)), &format!("spacelessapp://reset-password/{}","g".repeat(64))] { assert!(reset_token(value).is_none()); }
    }

    #[test]
    fn loopback_return_requires_the_expected_state_and_one_hex_token() {
        let token = "ab".repeat(32);
        let uri = |query: &str| format!("/reset?{query}").parse::<Uri>().unwrap();
        assert_eq!(return_token(&uri(&format!("state=s3cret&token={token}")), "s3cret"), Some(token.clone()));
        assert_eq!(return_token(&uri(&format!("token={token}&state=s3cret")), "s3cret"), Some(token.clone()));
        for query in [
            format!("state=wrong&token={token}"),
            format!("state=s3cret&token={}", "g".repeat(64)),
            format!("state=s3cret&token={token}&token={token}"),
            format!("state=s3cret&state=s3cret&token={token}"),
            format!("state=s3cret&token={token}&extra=1"),
            "state=s3cret".into(),
        ] { assert_eq!(return_token(&uri(&query), "s3cret"), None, "{query}"); }
        assert_eq!(return_token(&format!("/other?state=s3cret&token={token}").parse().unwrap(), "s3cret"), None);
    }

    #[test]
    fn forgot_body_adds_the_desktop_return_only_when_listening() {
        assert_eq!(forgot_body("a@b.c".into(), None), json!({"email":"a@b.c"}));
        let desktop_return = DesktopReturn { port: 50123, state: "s".into() };
        assert_eq!(forgot_body("a@b.c".into(), Some(&desktop_return)), json!({"email":"a@b.c","desktop_return":{"port":50123,"state":"s"}}));
    }
}
