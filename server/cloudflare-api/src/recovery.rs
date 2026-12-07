use worker::{Env, Fetch, Headers, Method, Request, RequestInit, RequestRedirect, Response};
use futures_util::StreamExt;

pub fn matches(method: &Method, path: &str) -> bool {
    *method == Method::Post && matches!(path, "/api/v1/auth/forgot-password" | "/api/v1/auth/reset-password")
}

// The SMTP backend must use the SAME database as this Worker. No user-supplied target.
pub async fn handle(mut req: Request, env: &Env) -> worker::Result<Response> {
    let unavailable = || Response::from_json(&serde_json::json!({"error":{"code":"UNAVAILABLE","message":"Dịch vụ khôi phục chưa được cấu hình."}})).map(|r| r.with_status(503));
    let (Ok(origin), Ok(secret)) = (env.var("RECOVERY_BACKEND_ORIGIN"), env.secret("RECOVERY_PROXY_SECRET")) else { return unavailable(); };
    let Ok(mut target) = worker::Url::parse(&origin.to_string()) else { return unavailable(); };
    if target.scheme() != "https" || target.host_str().is_none() || !target.username().is_empty() || target.password().is_some() || target.query().is_some() || target.fragment().is_some() || target.path() != "/" || secret.to_string().len() < 32 { return unavailable(); }
    target.set_path(&req.path());
    let headers = Headers::new();
    headers.set("Content-Type", "application/json")?;
    headers.set("X-SpaceLess-Recovery-Secret", &secret.to_string())?;
    if let Some(ip) = req.headers().get("CF-Connecting-IP")? {
        if ip.parse::<std::net::IpAddr>().is_ok() { headers.set("X-SpaceLess-Recovery-IP", &ip)?; }
    }
    let mut stream = req.stream()?;
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        if chunk.len() > 8192 - bytes.len() { return Response::error("Yêu cầu quá lớn", 413); }
        bytes.extend_from_slice(&chunk);
    }
    let body = match String::from_utf8(bytes) { Ok(body) => body, Err(_) => return Response::error("JSON không hợp lệ", 400) };
    let upstream = Request::new_with_init(target.as_str(), RequestInit::new().with_method(Method::Post).with_headers(headers).with_redirect(RequestRedirect::Manual).with_body(Some(body.into())))?;
    let timeout = worker::AbortSignal::from(web_sys::AbortSignal::timeout_with_u32(10_000));
    let mut response = match Fetch::Request(upstream).send_with_signal(&timeout).await { Ok(response) => response, Err(_) => return unavailable() };
    if response.status_code() != 204 && !response.headers().get("Content-Type")?.unwrap_or_default().contains("application/json") { return unavailable(); }
    let status = response.status_code();
    let retry = response.headers().get("Retry-After")?;
    if status == 204 { return Response::empty().map(|response| response.with_status(204)); }
    let mut stream = response.stream()?;
    let mut body = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        if chunk.len() > 65536 - body.len() { return unavailable(); }
        body.extend_from_slice(&chunk);
    }
    let mut result = Response::from_bytes(body)?.with_status(status);
    result.headers_mut().set("Content-Type", "application/json")?;
    result.headers_mut().set("Cache-Control", "no-store")?;
    if let Some(retry) = retry { result.headers_mut().set("Retry-After", &retry)?; }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn routes_only_recovery_posts() {
        for path in ["/api/v1/auth/forgot-password", "/api/v1/auth/reset-password"] { assert!(matches(&Method::Post,path)); assert!(!matches(&Method::Get,path)); }
        assert!(!matches(&Method::Post,"/api/v1/auth/login"));
    }
}
