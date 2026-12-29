use super::{ApiError, Result, json_body, username};
use crate::{gmail::Gmail, recovery};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use sha2::Sha256;
use tokio_postgres::{Client, Transaction, types::Type};
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;
use worker::{Env, Request, Response};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RequestOtp {
    username: String,
    email: String,
}

fn generate() -> String {
    loop {
        let n = Uuid::new_v4().as_fields().0;
        if n < u32::MAX - u32::MAX % 1_000_000 {
            return format!("{:06}", n % 1_000_000);
        }
    }
}

fn mac(secret: &[u8], fields: &[&[u8]]) -> Result<Hmac<Sha256>> {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret).map_err(|_| ApiError::internal())?;
    mac.update(b"spaceless-registration-v1");
    for field in fields {
        mac.update(&(field.len() as u32).to_be_bytes());
        mac.update(field);
    }
    Ok(mac)
}

fn proof(secret: &[u8], id: Uuid, email: &str, name: &str, code: &str) -> Result<Hmac<Sha256>> {
    mac(
        secret,
        &[
            id.as_bytes(),
            email.as_bytes(),
            name.as_bytes(),
            code.as_bytes(),
        ],
    )
}

fn cooldown() -> ApiError {
    ApiError::new(
        429,
        "OTP_COOLDOWN",
        "Vui lòng đợi 60 giây kể từ lần gửi trước.",
    )
    .with_retry_after(60)
}

pub(super) async fn request(
    req: Request,
    client: &mut Client,
    secret: &[u8],
    env: &Env,
) -> Result<Response> {
    let ip = req
        .headers()
        .get("CF-Connecting-IP")
        .ok()
        .flatten()
        .and_then(|value| value.parse::<std::net::IpAddr>().ok())
        .map(|ip| ip.to_string())
        .unwrap_or_else(|| "unknown".into());
    let input: RequestOtp = json_body(req).await?;
    let name = username(&input.username)?;
    let email: String = input.email.trim().nfc().collect();
    if email.chars().count() > 100
        || email
            .chars()
            .any(|c| c.is_control() || matches!(c, '<' | '>'))
        || !email_address::EmailAddress::is_valid(&email)
    {
        return Err(ApiError::bad_body());
    }
    let mail = Gmail::configured(env).map_err(|_| ApiError::unavailable())?;
    let row = client.query_typed_one(
        "SELECT identity_key($1), EXISTS(SELECT 1 FROM user_details WHERE identity_key(email)=identity_key($1))
          OR EXISTS(SELECT 1 FROM users WHERE identity_key(username)=identity_key($2))",
        &[(&email, Type::TEXT), (&name, Type::TEXT)]).await?;
    if row.get::<_, bool>(1) {
        return Err(ApiError::new(
            409,
            "ALREADY_EXISTS",
            "Tên đăng nhập hoặc email đã được sử dụng.",
        ));
    }
    let key = mac(secret, &[row.get::<_, String>(0).as_bytes()])?
        .finalize()
        .into_bytes()
        .to_vec();
    let recent = client.query_typed(
        "SELECT 1 FROM registration_otp WHERE email_key=$1 AND sent_at > clock_timestamp()-interval '60 seconds'",
        &[(&key, Type::BYTEA)]).await?;
    if !recent.is_empty() {
        return Err(cooldown());
    }
    recovery::quota(
        client,
        secret,
        &format!("signup:{email}"),
        &format!("signup:{ip}"),
    )
    .await?;
    let id = Uuid::new_v4();
    let code = generate();
    let digest = proof(secret, id, &email, &name, &code)?
        .finalize()
        .into_bytes()
        .to_vec();
    client
        .query_typed(
            "DELETE FROM registration_otp WHERE sent_at <= clock_timestamp()-interval '5 minutes'",
            &[],
        )
        .await?;
    let rows = client.query_typed(
        "INSERT INTO registration_otp AS o (email_key,challenge_id,code_mac) VALUES ($1,$2,$3)
         ON CONFLICT(email_key) DO UPDATE SET challenge_id=$2,code_mac=$3,attempts=0,sent_at=clock_timestamp()
         WHERE o.sent_at <= clock_timestamp()-interval '60 seconds' RETURNING challenge_id",
        &[(&key,Type::BYTEA),(&id,Type::UUID),(&digest,Type::BYTEA)]).await?;
    if rows.is_empty() {
        return Err(cooldown());
    }
    if mail.send_otp(&email, &code).await.is_err() {
        client
            .query_typed(
                "DELETE FROM registration_otp WHERE challenge_id=$1",
                &[(&id, Type::UUID)],
            )
            .await?;
        return Err(ApiError::new(
            503,
            "OTP_DELIVERY",
            "Không gửi được mã. Hãy kiểm tra email và thử lại.",
        ));
    }
    Response::from_json(&serde_json::json!({"challenge_id":id})).map_err(|_| ApiError::internal())
}

pub(super) async fn consume(
    tx: &Transaction<'_>,
    secret: &[u8],
    id: Uuid,
    email: &str,
    name: &str,
    code: &str,
) -> Result<Option<ApiError>> {
    if code.len() != 6 || !code.bytes().all(|c| c.is_ascii_digit()) {
        return Err(ApiError::bad_body());
    }
    let rows = tx
        .query_typed(
            "SELECT code_mac, attempts FROM registration_otp WHERE challenge_id=$1
         AND sent_at > clock_timestamp()-interval '5 minutes' FOR UPDATE",
            &[(&id, Type::UUID)],
        )
        .await?;
    let Some(row) = rows.first() else {
        return Ok(Some(ApiError::new(
            410,
            "OTP_EXPIRED",
            "Mã đã hết hạn hoặc đã được thay thế. Hãy yêu cầu mã mới.",
        )));
    };
    let attempts: i16 = row.get(1);
    let locked = || {
        ApiError::new(
            429,
            "OTP_LOCKED",
            "Bạn đã nhập sai 5 lần. Hãy yêu cầu mã mới.",
        )
    };
    if attempts >= 5 {
        return Ok(Some(locked()));
    }
    if proof(secret, id, email, name, code)?
        .verify_slice(row.get::<_, &[u8]>(0))
        .is_err()
    {
        tx.query_typed(
            "UPDATE registration_otp SET attempts=attempts+1 WHERE challenge_id=$1",
            &[(&id, Type::UUID)],
        )
        .await?;
        return Ok(Some(if attempts == 4 {
            locked()
        } else {
            ApiError::new(
                400,
                "OTP_INVALID",
                "Mã xác thực không đúng. Vui lòng kiểm tra lại.",
            )
        }));
    }
    tx.query_typed(
        "DELETE FROM registration_otp WHERE challenge_id=$1",
        &[(&id, Type::UUID)],
    )
    .await?;
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_is_bound_to_one_request_and_identity() {
        let id = Uuid::new_v4();
        let secret = Uuid::new_v4();
        let code = generate();
        assert_eq!(code.len(), 6);
        assert!(code.bytes().all(|c| c.is_ascii_digit()));
        let sign = |id, email, name, code| proof(secret.as_bytes(), id, email, name, code).unwrap();
        let tag = sign(id, "a@example.test", "alice", &code)
            .finalize()
            .into_bytes();
        assert!(
            sign(id, "a@example.test", "alice", &code)
                .verify_slice(&tag)
                .is_ok()
        );
        assert!(
            sign(id, "b@example.test", "alice", &code)
                .verify_slice(&tag)
                .is_err()
        );
        assert!(
            sign(id, "a@example.test", "bob", &code)
                .verify_slice(&tag)
                .is_err()
        );
        assert!(
            sign(Uuid::new_v4(), "a@example.test", "alice", &code)
                .verify_slice(&tag)
                .is_err()
        );
    }
}
