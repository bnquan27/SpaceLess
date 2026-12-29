use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use chrono::DateTime;
use hmac::{Hmac, Mac};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use tokio_postgres::{Client, Transaction, types::Type};
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;
use worker::{Env, Method, Request, Response, State};
use crate::{auth::{self, ApiError}, gmail::Gmail};

type Result<T> = std::result::Result<T, ApiError>;
#[derive(Clone, Copy)]
pub(crate) enum Route { Forgot, Reset, Change }

pub(crate) fn route(method: &Method, path: &str) -> Option<Route> {
    if *method != Method::Post { return None; }
    match path {
        "/api/v1/auth/forgot-password" => Some(Route::Forgot),
        "/api/v1/auth/reset-password" => Some(Route::Reset),
        "/api/v1/auth/change-password" => Some(Route::Change),
        _ => None,
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Forgot { email: String, #[serde(default)] desktop_return: Option<DesktopReturn> }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DesktopReturn { port: u16, state: String }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reset { token: String, new_password: String }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change { current_password: String, new_password: String }

fn invalid_token() -> ApiError { ApiError::new(400, "INVALID_RESET_TOKEN", "Liên kết đã hết hạn hoặc đã được sử dụng. Hãy yêu cầu email mới.") }
// The desktop app listens on 127.0.0.1:<port> like its Google sign-in loopback; the
// emailed page sends the token there so no browser has to launch spacelessapp://.
fn desktop_return_fragment(value: Option<DesktopReturn>) -> Result<Option<String>> {
    let Some(value) = value else { return Ok(None); };
    if value.port < 1024 || value.state.len() != 43 || !value.state.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
        return Err(ApiError::new(400, "INVALID_DESKTOP_RETURN", "Yêu cầu khôi phục từ ứng dụng không hợp lệ."));
    }
    Ok(Some(format!("&port={}&state={}", value.port, value.state)))
}
fn hex(bytes: &[u8]) -> String { bytes.iter().map(|byte| format!("{byte:02x}")).collect() }
fn token_hash(token: &str) -> Result<Vec<u8>> {
    if token.len() != 64 || !token.bytes().all(|c| c.is_ascii_hexdigit()) { return Err(invalid_token()); }
    let bytes = (0..64).step_by(2).map(|i| u8::from_str_radix(&token[i..i+2], 16).unwrap()).collect::<Vec<_>>();
    Ok(Sha256::digest(bytes).to_vec())
}
fn password_hash(password: &str) -> Result<String> {
    if !crate::password_policy::valid_new_password(password) { return Err(ApiError::new(400, "INVALID_PASSWORD", "Mật khẩu cần 8–128 ký tự, có chữ hoa, số và ký tự đặc biệt.")); }
    let salt = SaltString::encode_b64(Uuid::new_v4().as_bytes()).map_err(|_| ApiError::internal())?;
    Argon2::default().hash_password(password.as_bytes(), &salt).map(|hash| hash.to_string()).map_err(|_| ApiError::internal())
}
fn quota_key(secret: &[u8], kind: &str, value: &str) -> Result<String> {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret).map_err(|_| ApiError::internal())?;
    mac.update(b"spaceless-recovery-quota\0"); mac.update(kind.as_bytes()); mac.update(b"\0"); mac.update(value.as_bytes());
    Ok(hex(&mac.finalize().into_bytes()))
}

pub(crate) async fn quota(client: &mut Client, secret: &[u8], email: &str, ip: &str) -> Result<()> {
    let tx = client.transaction().await?;
    let row = tx.query_typed_one("SELECT identity_key($1), floor(extract(epoch FROM clock_timestamp()))::bigint", &[(&email, Type::TEXT)]).await?;
    let key = quota_key(secret, "EMAIL", &row.get::<_, String>(0))?;
    let ip_key = quota_key(secret, "IP", ip)?;
    let now: i64 = row.get(1);
    let start = DateTime::from_timestamp(now - now.rem_euclid(900), 0).ok_or_else(ApiError::internal)?;
    let rows = tx.query_typed("INSERT INTO recovery_rate_buckets AS b (key_kind,key_hash,window_start,admitted_count)
        VALUES ('EMAIL',$1,$3,1),('IP',$2,$3,1)
        ON CONFLICT(key_kind,key_hash,window_start) DO UPDATE SET admitted_count=b.admitted_count+1
        WHERE b.admitted_count < CASE b.key_kind WHEN 'EMAIL' THEN 3 ELSE 20 END RETURNING key_kind",
        &[(&key,Type::TEXT),(&ip_key,Type::TEXT),(&start,Type::TIMESTAMPTZ)]).await?;
    if rows.len() != 2 { return Err(ApiError::new(429, "RATE_LIMITED", "Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau.").with_retry_after((900-now.rem_euclid(900)) as u64)); }
    tx.commit().await?;
    Ok(())
}

pub(crate) async fn handle(route: Route, req: Request, client: &mut Client, secret: &[u8], env: &Env, state: &State) -> Result<Response> {
    match route {
        Route::Forgot => {
            let ip = req.headers().get("CF-Connecting-IP").ok().flatten().and_then(|value| value.parse::<std::net::IpAddr>().ok()).map(|ip| ip.to_string()).unwrap_or_else(|| "unknown".into());
            let input: Forgot = auth::json_body(req).await?;
            let email: String = input.email.trim().nfc().collect();
            if email.chars().count()>100 || email.chars().any(char::is_control) || !email_address::EmailAddress::is_valid(&email) { return Err(ApiError::new(400,"INVALID_EMAIL","Email chưa hợp lệ.")); }
            let desktop_return = desktop_return_fragment(input.desktop_return)?;
            quota(client, secret, &email, &ip).await?;
            let mail = Gmail::configured(env).map_err(|_| ApiError::unavailable())?;
            let tx = client.transaction().await?;
            let user = tx.query_typed_opt("SELECT u.id,u.username FROM users u JOIN user_details d ON d.user_id=u.id WHERE identity_key(d.email)=identity_key($1) AND u.is_available AND u.password_hash IS NOT NULL FOR UPDATE OF u", &[(&email,Type::TEXT)]).await?;
            let mut delivery = None;
            if let Some(user) = user {
                let user_id: i64 = user.get(0);
                let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
                let hash = token_hash(&token)?;
                let inserted = tx.execute_typed("INSERT INTO password_reset_tokens(token_hash,user_id,expires_at) SELECT $1,user_id,clock_timestamp()+interval '15 minutes' FROM user_details WHERE user_id=$2 AND identity_key(email)=identity_key($3)", &[(&hash,Type::BYTEA),(&user_id,Type::INT8),(&email,Type::TEXT)]).await?;
                if inserted == 1 { delivery = Some((user.get::<_,String>(1),token)); }
            }
            tx.commit().await?;
            if let Some((username,token)) = delivery { state.wait_until(mail.send_reset(email,username,token,desktop_return)); }
            Response::from_json(&json!({"message":"Đã tiếp nhận yêu cầu, bạn sẽ nhận được email nếu đã đăng ký"})).map_err(|_| ApiError::internal())
        }
        Route::Reset => {
            let input: Reset = auth::json_body(req).await?;
            let hash = token_hash(&input.token)?;
            let user = client.query_typed_opt("SELECT t.user_id FROM password_reset_tokens t JOIN users u ON u.id=t.user_id WHERE t.token_hash=$1 AND NOT t.is_used AND t.expires_at>clock_timestamp() AND u.is_available AND u.password_hash IS NOT NULL", &[(&hash,Type::BYTEA)]).await?.ok_or_else(invalid_token)?.get::<_,i64>(0);
            let new_hash = password_hash(&input.new_password)?;
            let tx = client.transaction().await?;
            tx.query_typed_one("SELECT id FROM users WHERE id=$1 FOR UPDATE", &[(&user,Type::INT8)]).await?;
            let changed = tx.execute_typed("UPDATE users u SET password_hash=$2,auth_version=auth_version+1 WHERE id=$1 AND is_available AND password_hash IS NOT NULL AND EXISTS(SELECT 1 FROM password_reset_tokens t WHERE t.token_hash=$3 AND t.user_id=u.id AND NOT t.is_used AND t.expires_at>clock_timestamp() FOR UPDATE)", &[(&user,Type::INT8),(&new_hash,Type::TEXT),(&hash,Type::BYTEA)]).await?;
            if changed != 1 { return Err(invalid_token()); }
            let sessions = revoke(&tx,user).await?;
            tx.commit().await?;
            after_commit(client,env,user,sessions).await;
            Response::empty().map(|r|r.with_status(204)).map_err(|_|ApiError::internal())
        }
        Route::Change => {
            let actor = auth::actor(&req,secret)?;
            let ip=req.headers().get("CF-Connecting-IP").ok().flatten().and_then(|value|value.parse::<std::net::IpAddr>().ok()).map(|value|value.to_string()).unwrap_or_else(||"unknown".into());
            quota(client,secret,&format!("change:{}",actor.user_id),&ip).await?;
            let input: Change = auth::json_body(req).await?;
            let tx = client.transaction().await?;
            let user = tx.query_typed_one("SELECT password_hash FROM users WHERE id=$1 FOR UPDATE", &[(&actor.user_id,Type::INT8)]).await?;
            auth::lock_session(&tx,&actor,false).await?;
            let old: Option<String> = user.get(0);
            let old = old.ok_or_else(||ApiError::new(400,"PASSWORD_LOGIN_UNAVAILABLE","Tài khoản này đăng nhập bằng Google. Hãy quản lý mật khẩu trong tài khoản Google."))?;
            if !(1..=128).contains(&input.current_password.chars().count()) || Argon2::default().verify_password(input.current_password.as_bytes(),&PasswordHash::new(&old).map_err(|_|ApiError::internal())?).is_err() {
                return Err(ApiError::new(400,"WRONG_PASSWORD","Mật khẩu hiện tại không đúng."));
            }
            if input.new_password==input.current_password { return Err(ApiError::new(400,"PASSWORD_UNCHANGED","Mật khẩu mới cần khác mật khẩu hiện tại.")); }
            let new_hash = password_hash(&input.new_password)?;
            tx.execute_typed("UPDATE users SET password_hash=$2,auth_version=auth_version+1 WHERE id=$1", &[(&actor.user_id,Type::INT8),(&new_hash,Type::TEXT)]).await?;
            let sessions = revoke(&tx,actor.user_id).await?;
            tx.commit().await?;
            after_commit(client,env,actor.user_id,sessions).await;
            Response::empty().map(|r|r.with_status(204)).map_err(|_|ApiError::internal())
        }
    }
}

async fn revoke(tx: &Transaction<'_>, user: i64) -> Result<Vec<Uuid>> {
    tx.execute_typed("UPDATE password_reset_tokens SET is_used=true WHERE user_id=$1 AND NOT is_used", &[(&user,Type::INT8)]).await?;
    let sessions = tx.query_typed("UPDATE auth_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL RETURNING session_id", &[(&user,Type::INT8)]).await?.iter().map(|row|row.get(0)).collect();
    crate::voice::revoke_invalid(tx).await?;
    Ok(sessions)
}
async fn after_commit(client: &mut Client, env: &Env, user: i64, sessions: Vec<Uuid>) {
    for session in sessions { let _ = crate::realtime::disconnect(env,user,crate::realtime::RevokedSocket::Session(session)).await; }
    if crate::voice::flush_after_commit(client,env).await.is_err() { worker::console_warn!("Committed media revocation will retry."); }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_malformed_tokens_and_preserves_unicode_passwords() {
        for token in ["", "not-a-token", &"z".repeat(64), &"é".repeat(32)] { assert!(token_hash(token).is_err()); }
        assert_eq!(token_hash(&"a".repeat(64)).unwrap().len(),32);
        let random=Uuid::new_v4().simple().to_string();
        assert!(password_hash(&random[..5]).is_err());
        let value=format!("A1!{random}{}","🪐".repeat(65)); let hash=password_hash(&value).unwrap();
        assert!(Argon2::default().verify_password(value.as_bytes(), &PasswordHash::new(&hash).unwrap()).is_ok());
        assert!(password_hash(&"x".repeat(129)).is_err());
    }

    #[test]
    fn desktop_return_accepts_only_a_user_port_and_loopback_state() {
        let state = "A".repeat(42) + "_";
        let ret = |port, state: &str| Some(DesktopReturn { port, state: state.into() });
        assert_eq!(desktop_return_fragment(None).ok(), Some(None));
        assert_eq!(desktop_return_fragment(ret(50123, &state)).ok(), Some(Some(format!("&port=50123&state={state}"))));
        for (port, bad) in [(80, state.clone()), (50123, "short".into()), (50123, "A".repeat(42) + "&"), (50123, "A".repeat(44))] {
            assert!(desktop_return_fragment(ret(port, &bad)).is_err());
        }
    }
}
