use crate::auth::{self, ApiError};
use chrono::{Duration, Utc};
use serde_json::{Value, json};
use tokio_postgres::Client;
use worker::{
    AbortSignal, Env, Fetch, Headers, Method, Request, RequestInit, RequestRedirect, Response,
    SecretStore, State, js_sys::Reflect, wasm_bindgen::JsValue, web_sys,
};

fn admit(starts: &mut Vec<i64>, now: i64) -> Result<(), u64> {
    starts.retain(|&time| time > now - 60);
    if starts.len() >= 10 {
        return Err((starts[0] + 60 - now) as u64);
    }
    starts.push(now);
    Ok(())
}

fn constraints(now: chrono::DateTime<Utc>) -> Value {
    json!({
        "uses": 1,
        "newSessionExpireTime": now + Duration::minutes(1),
        "expireTime": now + Duration::minutes(30),
        "fieldMask": "model,generationConfig.responseModalities",
        "bidiGenerateContentSetup": {
            "model": "models/gemini-4-live",
            "generationConfig": {"responseModalities": ["AUDIO"]}
        }
    })
}

fn unavailable(code: &'static str) -> ApiError {
    ApiError::new(503, code, "Mochi chưa thể kết nối Gemini.")
}

pub(crate) async fn browser(
    req: Request,
    client: &Client,
    secret: &[u8],
    env: &Env,
) -> Result<Response, ApiError> {
    let actor = auth::actor(&req, secret)?;
    auth::validate_session(client, &actor).await?;
    let input: Value = auth::json_body(req).await?;
    let body = input.to_string();
    if body.len() > 8192 || (input["action"] == "open"
        && !crate::link_preview::public_web_page(input["value"].as_str().unwrap_or_default()).await)
    {
        return Err(ApiError::new(400, "INVALID_BROWSER_ACTION", "Chỉ mở được trang HTTPS công khai."));
    }
    let request = Request::new_with_init(
        "https://browser.internal/action",
        RequestInit::new()
            .with_method(Method::Post)
            .with_body(Some(JsValue::from_str(&body))),
    )
    .map_err(|_| ApiError::internal())?;
    let response = env.durable_object("MOCHI_BROWSER")
        .and_then(|objects| objects.get_by_name(&actor.user_id.to_string()))
        .map_err(|_| ApiError::unavailable())?
        .fetch_with_request(request)
        .await
        .map_err(|_| ApiError::unavailable())?;
    let headers = response.headers().clone();
    Ok(response.with_headers(headers))
}

pub(crate) async fn handle(
    req: Request,
    client: &Client,
    secret: &[u8],
    env: &Env,
    state: &State,
) -> Result<Response, ApiError> {
    let actor = auth::actor(&req, secret)?;
    auth::validate_session(client, &actor).await?;
    let binding = Reflect::get(env, &"GEMINI_API_KEY".into())
        .map_err(|_| unavailable("ASSISTANT_BINDING"))?;
    if !Reflect::get(&binding, &"get".into()).is_ok_and(|get| get.is_function()) {
        return Err(unavailable("ASSISTANT_BINDING"));
    }
    let key = SecretStore::from(binding)
        .get()
        .await
        .map_err(|_| unavailable("ASSISTANT_SECRET_READ"))?
        .filter(|key| !key.trim().is_empty())
        .ok_or_else(|| unavailable("ASSISTANT_SECRET_MISSING"))?;
    let storage = state.storage();
    let bucket = format!("assistant:{}", actor.user_id);
    let mut starts = storage
        .get::<Vec<i64>>(&bucket)
        .await
        .map_err(|_| ApiError::unavailable())?
        .unwrap_or_default();
    admit(&mut starts, Utc::now().timestamp()).map_err(|seconds| {
        ApiError::new(
            429,
            "RATE_LIMITED",
            "Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau.",
        )
        .with_retry_after(seconds)
    })?;
    storage
        .put(&bucket, starts)
        .await
        .map_err(|_| ApiError::unavailable())?;
    let headers = Headers::new();
    headers
        .set("Content-Type", "application/json")
        .and_then(|_| headers.set("x-goog-api-key", key.trim()))
        .map_err(|_| ApiError::unavailable())?;
    let request = Request::new_with_init(
        "https://generativelanguage.googleapis.com/v1beta/auth_tokens",
        RequestInit::new()
            .with_method(Method::Post)
            .with_headers(headers)
            .with_redirect(RequestRedirect::Manual)
            .with_body(Some(JsValue::from_str(
                &constraints(Utc::now()).to_string(),
            ))),
    )
    .map_err(|_| ApiError::unavailable())?;
    let signal = AbortSignal::from(web_sys::AbortSignal::timeout_with_u32(10_000));
    let mut response = Fetch::Request(request)
        .send_with_signal(&signal)
        .await
        .map_err(|_| unavailable("GEMINI_CONNECTION"))?;
    if response.status_code() != 200 {
        let status = response.status_code();
        let error = response.json::<Value>().await.unwrap_or_default();
        let reason = error
            .pointer("/error/details/0/reason")
            .and_then(Value::as_str);
        let message = error
            .pointer("/error/message")
            .and_then(Value::as_str)
            .unwrap_or_default();
        return Err(unavailable(match (status, reason) {
            (_, Some("API_KEY_INVALID")) => "GEMINI_KEY_INVALID",
            (_, Some("SERVICE_DISABLED")) => "GEMINI_SERVICE_DISABLED",
            (_, Some("API_KEY_SERVICE_BLOCKED")) => "GEMINI_SERVICE_BLOCKED",
            (_, Some("API_KEY_HTTP_REFERRER_BLOCKED" | "API_KEY_IP_ADDRESS_BLOCKED")) => {
                "GEMINI_KEY_RESTRICTED"
            }
            (400, _) if message.contains("location") => "GEMINI_REGION",
            (400, _) => "GEMINI_INVALID_REQUEST",
            (401 | 403, _) => "GEMINI_DENIED",
            (404, _) => "GEMINI_NOT_FOUND",
            (429, _) => "GEMINI_QUOTA",
            _ => "GEMINI_UPSTREAM",
        }));
    }
    let token: Value = response
        .json()
        .await
        .map_err(|_| unavailable("GEMINI_RESPONSE"))?;
    let name = token["name"]
        .as_str()
        .filter(|s| s.starts_with("auth_tokens/"))
        .ok_or_else(|| unavailable("GEMINI_TOKEN_FORMAT"))?;
    Response::from_json(&json!({"name": name})).map_err(|_| ApiError::internal())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rolling_window_reopens_as_each_request_expires() {
        let mut starts = Vec::new();
        for time in [0, 2, 5, 10, 15, 20, 25, 30, 40, 59] {
            assert_eq!(admit(&mut starts, time), Ok(()));
        }
        assert_eq!(admit(&mut starts, 59), Err(1));
        assert_eq!(admit(&mut starts, 60), Ok(()));
        assert_eq!(admit(&mut starts, 60), Err(2));
        assert_eq!(admit(&mut starts, 62), Ok(()));
    }

    #[test]
    fn token_allows_one_audio_session_with_a_one_minute_start_window() {
        let now = chrono::DateTime::UNIX_EPOCH;
        let request = constraints(now);
        assert_eq!(request["uses"], 1);
        assert_eq!(request["newSessionExpireTime"], "1970-01-01T00:01:00Z");
        assert_eq!(request["expireTime"], "1970-01-01T00:30:00Z");
        let setup = &request["bidiGenerateContentSetup"];
        assert_eq!(setup["model"], "models/gemini-4-live");
        assert_eq!(
            setup["generationConfig"]["responseModalities"],
            json!(["AUDIO"])
        );
    }
}
