use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};
use serde_json::{json, Value};

#[derive(Default)]
pub struct PendingReset(Mutex<Option<String>>);

fn reset_token(value: &str) -> Option<&str> {
    let token = value.strip_prefix("spacelessapp://reset-password/").or_else(||value.strip_prefix("spacelessmembers://reset-password/"))?;
    (token.len()==64 && token.bytes().all(|byte| byte.is_ascii_hexdigit())).then_some(token)
}
pub fn receive(app: &AppHandle, value: &str) -> bool {
    let Some(token) = reset_token(value) else { return false; };
    let state = app.state::<PendingReset>();
    let Ok(mut pending) = state.0.lock() else { return false; };
    *pending=Some(token.to_owned()); drop(pending);
    crate::oauth_return::focus_main_window(app);
    let _=app.emit("password-reset",());
    true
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reset_links_accept_only_a_fixed_route_and_hex_token() {
        assert!(reset_token(&format!("spacelessapp://reset-password/{}","a".repeat(64))).is_some());
        assert!(reset_token(&format!("spacelessmembers://reset-password/{}","a".repeat(64))).is_some());
        for value in ["https://reset-password/abc", "spacelessapp://reset-password/", &format!("spacelessapp://reset-password/{}?x=1","a".repeat(64)), &format!("spacelessapp://reset-password/{}","g".repeat(64))] { assert!(reset_token(value).is_none()); }
    }
}

// Commands live beside auth so config and session tokens never cross into JavaScript.
pub(crate) fn forgot_body(email: String) -> Value { json!({"email":email}) }
