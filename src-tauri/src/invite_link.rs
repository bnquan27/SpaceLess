use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Default)]
pub struct PendingInvite(Mutex<Option<String>>);

fn invite_code(value: &str) -> Option<&str> {
    let code = value.strip_prefix("spacelessapp://invite/")?;
    (!code.is_empty()
        && code.len() <= 256
        && code.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-')))
    .then_some(code)
}

pub fn receive(app: &AppHandle, value: &str) -> bool {
    let Some(code) = invite_code(value) else { return false; };
    let state = app.state::<PendingInvite>();
    let Ok(mut pending) = state.0.lock() else { return false; };
    *pending = Some(code.to_owned());
    drop(pending);
    crate::oauth_return::focus_main_window(app);
    let _ = app.emit("channel-invite", ());
    true
}

#[tauri::command]
pub fn pending_channel_invite(state: State<'_, PendingInvite>) -> Result<Option<String>, String> {
    state.0.lock().map(|pending| pending.clone()).map_err(|_| "Không đọc được lời mời.".into())
}

#[tauri::command]
pub fn clear_channel_invite(state: State<'_, PendingInvite>, code: String) -> Result<(), String> {
    let mut pending = state.0.lock().map_err(|_| "Không cập nhật được lời mời.".to_string())?;
    if pending.as_deref() == Some(&code) { *pending = None; }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invitation_links_only_carry_a_join_code() {
        assert_eq!(invite_code("spacelessapp://invite/abc_123-XYZ"), Some("abc_123-XYZ"));
        for value in [
            "spacelessapp://invite/", "spacelessapp://invite/abc/extra",
            "spacelessapp://invite/abc?join=true", "spacelessapp://invite/abc#fragment",
            "spacelessapp://user@invite/abc", "https://invite/abc",
            "spacelessapp://auth/return", "spacelessapp://invite/%61bc",
        ] { assert_eq!(invite_code(value), None, "{value}"); }
        assert_eq!(invite_code(&format!("spacelessapp://invite/{}", "a".repeat(257))), None);
    }
}
