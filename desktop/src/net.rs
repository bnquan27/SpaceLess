pub mod auth;
pub mod files;
pub mod links;
pub mod page;
pub mod password;
pub mod recovery;
mod vault;
pub mod workspace;

use std::{future::Future, sync::OnceLock, time::Duration};

use axum::http::{Method, StatusCode};
use serde_json::Value;
use tokio::{runtime::Runtime, task::JoinHandle};
use url::Url;

pub const NETWORK_ERROR: &str = "Không thể kết nối máy chủ. Kiểm tra kết nối rồi thử lại.";
pub const INVALID_RESPONSE: &str = "Máy chủ trả về dữ liệu không hợp lệ. Vui lòng thử lại.";
const STAGING_API_URL: &str = "https://spaceless-staging-api.whgaming200.workers.dev/api/v1/";
const STAGING_HEADER: &str = "x-spaceless-staging-token";
const STAGING_ACCESS_ERROR: &str =
    "Máy chủ staging từ chối quyền truy cập. Hãy kiểm tra khóa staging và mở lại ứng dụng.";

fn runtime() -> &'static Runtime {
    static RUNTIME: OnceLock<Runtime> = OnceLock::new();
    RUNTIME.get_or_init(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .unwrap()
    })
}

pub fn spawn<F>(future: F) -> JoinHandle<F::Output>
where
    F: Future + Send + 'static,
    F::Output: Send + 'static,
{
    runtime().spawn(future)
}

pub fn block_on<F: Future>(future: F) -> F::Output {
    runtime().block_on(future)
}

fn api_url(value: &str) -> Result<Url, String> {
    let mut url = Url::parse(value).map_err(|_| "Địa chỉ API chưa hợp lệ.".to_string())?;
    let loopback = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    if !(url.scheme() == "https" || (url.scheme() == "http" && loopback))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path().trim_end_matches('/') != "/api/v1"
    {
        return Err("API cần dùng HTTPS hoặc địa chỉ loopback và đường dẫn /api/v1.".into());
    }
    url.set_path("/api/v1/");
    Ok(url)
}

fn client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
}

#[derive(Clone)]
pub struct Api {
    base: Url,
    client: reqwest::Client,
    staging_gate: Option<reqwest::header::HeaderValue>,
}

impl Api {
    fn new(base: Url, gate: Option<&str>) -> Result<Self, String> {
        let staging_gate = match gate.filter(|_| base.as_str() == STAGING_API_URL) {
            Some(token) => {
                let mut value = Some(token)
                    .filter(|token| (32..=512).contains(&token.len()))
                    .and_then(|token| reqwest::header::HeaderValue::from_str(token).ok())
                    .ok_or_else(|| STAGING_ACCESS_ERROR.to_string())?;
                value.set_sensitive(true);
                Some(value)
            }
            None => None,
        };
        Ok(Self {
            base,
            client: client_builder()
                .build()
                .map_err(|_| NETWORK_ERROR.to_string())?,
            staging_gate,
        })
    }

    pub fn configured() -> Result<Self, String> {
        if let Ok(local) = std::env::var("SPACELESS_DESKTOP_LOCAL_API") {
            let url = api_url(&local)?;
            if url.scheme() != "http" || url.host_str() != Some("127.0.0.1") {
                return Err(
                    "API thử nghiệm phải chạy trên 127.0.0.1 với đường dẫn /api/v1/.".into(),
                );
            }
            return Self::new(url, None);
        }
        let url = if staging_mode() {
            STAGING_API_URL
        } else {
            option_env!("SPACELESS_API_URL").unwrap_or(STAGING_API_URL)
        };
        let gate = std::env::var("SPACELESS_DESKTOP_STAGING_TOKEN").ok();
        Self::new(api_url(url)?, gate.as_deref())
    }

    pub fn request(&self, method: Method, endpoint: &str) -> reqwest::RequestBuilder {
        let request = self
            .client
            .request(method, self.base.join(endpoint).unwrap());
        match &self.staging_gate {
            Some(gate) => request.header(STAGING_HEADER, gate.clone()),
            None => request,
        }
    }

    async fn check_google_connection(&self) -> Result<(), String> {
        let response = self
            .request(Method::GET, "users/me")
            .send()
            .await
            .map_err(|_| NETWORK_ERROR.to_string())?;
        match response.status() {
            StatusCode::UNAUTHORIZED => Ok(()),
            StatusCode::FORBIDDEN if self.staging_gate.is_some() => {
                Err(STAGING_ACCESS_ERROR.into())
            }
            _ => Err("Máy chủ chưa sẵn sàng đăng nhập Google. Vui lòng thử lại sau.".into()),
        }
    }
}

fn staging_mode() -> bool {
    std::env::var("SPACELESS_DESKTOP_STAGING").as_deref() == Ok("1")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Issue {
    Offline,
    Unreachable,
    Unavailable,
    Maintenance,
    Configuration,
}

pub fn online() -> bool {
    windows::Networking::Connectivity::NetworkInformation::GetInternetConnectionProfile().is_ok()
}

pub fn watch_network() -> tokio::sync::watch::Receiver<()> {
    use windows::Networking::Connectivity::{NetworkInformation, NetworkStatusChangedEventHandler};
    let (sender, receiver) = tokio::sync::watch::channel(());
    let _ = NetworkInformation::NetworkStatusChanged(&NetworkStatusChangedEventHandler::new(
        move |_| {
            let _ = sender.send(());
            Ok(())
        },
    ));
    receiver
}

pub async fn check_connection() -> Result<(), Issue> {
    let api = Api::configured().map_err(|_| Issue::Configuration)?;
    let result = tokio::time::timeout(Duration::from_secs(10), probe(&api))
        .await
        .unwrap_or(Err(Issue::Unreachable));
    match result {
        Err(Issue::Unreachable) if !online() => Err(Issue::Offline),
        result => result,
    }
}

async fn probe(api: &Api) -> Result<(), Issue> {
    let send = |endpoint| async move {
        api.request(Method::GET, endpoint)
            .send()
            .await
            .map_err(|_| Issue::Unreachable)
    };
    let mut response = send("status").await?;
    let legacy = response.status() == StatusCode::NOT_FOUND;
    if legacy {
        response = send("users/me").await?;
    }
    let status = response.status();
    if status == StatusCode::FORBIDDEN && api.staging_gate.is_some() {
        return Err(Issue::Configuration);
    }
    let body: Value = response.json().await.unwrap_or_default();
    match (status, body["error"]["code"].as_str()) {
        (StatusCode::SERVICE_UNAVAILABLE, Some("MAINTENANCE")) => Err(Issue::Maintenance),
        (StatusCode::UNAUTHORIZED, Some("UNAUTHORIZED")) if legacy => Ok(()),
        (StatusCode::OK, _) if !legacy && body["status"] == "ready" => Ok(()),
        (status, _) if status.is_server_error() => Err(Issue::Unavailable),
        _ => Err(Issue::Unreachable),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Json, Router, routing::get};
    use serde_json::json;

    #[test]
    fn api_configuration_rejects_insecure_remote_and_ambiguous_urls() {
        for value in [
            "http://example.com/api/v1",
            "https://example.com",
            "https://user@example.com/api/v1",
            "https://example.com/api/v1?key=value",
        ] {
            assert!(api_url(value).is_err());
        }
        assert!(api_url("http://127.0.0.1:3000/api/v1").is_ok());
        assert!(api_url("https://example.com/api/v1/").is_ok());
    }

    #[test]
    fn the_staging_gate_is_sent_only_to_the_staging_api() {
        runtime();
        let gate = "synthetic-staging-token-for-tests";
        let staging = api_url(STAGING_API_URL).unwrap();
        assert!(Api::new(staging.clone(), Some("too-short")).is_err());
        let has_gate = |url: Url, gate| {
            Api::new(url, gate)
                .unwrap()
                .request(Method::POST, "auth/login")
                .build()
                .unwrap()
                .headers()
                .contains_key(STAGING_HEADER)
        };
        assert!(!has_gate(staging.clone(), None));
        assert!(has_gate(staging, Some(gate)));
        for url in [
            "http://127.0.0.1:8080/api/v1",
            "https://spaceless-staging-api.whgaming200.workers.dev:8443/api/v1",
            "https://example.com/api/v1",
        ] {
            assert!(!has_gate(api_url(url).unwrap(), Some(gate)));
        }
    }

    #[test]
    fn the_probe_separates_maintenance_from_failures() {
        block_on(async {
            for (status, body, expected) in [
                (200, json!({"status":"ready"}), Ok(())),
                (
                    503,
                    json!({"error":{"code":"MAINTENANCE"}}),
                    Err(Issue::Maintenance),
                ),
                (500, json!({}), Err(Issue::Unavailable)),
                (200, json!({"hello":1}), Err(Issue::Unreachable)),
            ] {
                let status = StatusCode::from_u16(status).unwrap();
                let router = Router::new().route(
                    "/api/v1/status",
                    get(move || async move { (status, Json(body)) }),
                );
                let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
                let base = format!("http://{}/api/v1", listener.local_addr().unwrap());
                let server = tokio::spawn(async move { axum::serve(listener, router).await });
                let api = Api::new(api_url(&base).unwrap(), None).unwrap();
                assert_eq!(probe(&api).await, expected);
                server.abort();
                let _ = server.await;
                assert_eq!(probe(&api).await, Err(Issue::Unreachable));
            }
        });
    }
}
