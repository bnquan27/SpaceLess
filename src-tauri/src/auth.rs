use axum::{
    extract::State,
    http::{header, Method, StatusCode, Uri},
    response::{Html, IntoResponse, Response},
    routing::get,
    Router,
};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri_plugin_opener::OpenerExt;
use tokio::{net::TcpListener, sync::oneshot};
use tokio_util::sync::CancellationToken;
use url::Url;

const CANCELLED: &str = "Đã hủy đăng nhập. Bạn có thể thử lại.";
const NETWORK_ERROR: &str = "Không thể kết nối máy chủ. Kiểm tra kết nối rồi thử lại.";
const INVALID_RESPONSE: &str = "Máy chủ trả về dữ liệu không hợp lệ. Vui lòng thử lại.";
const CALLBACK_HTML: &str = include_str!("oauth-return.html");

#[tauri::command]
pub async fn auth_forgot_password(app: tauri::AppHandle, email: String) -> Result<(), String> {
    let api=config()?;
    let desktop_return=crate::password_recovery::listen(&app).await;
    let response=api.request(Method::POST,"auth/forgot-password").json(&crate::password_recovery::forgot_body(email,desktop_return.as_ref())).send().await.map_err(|_|NETWORK_ERROR.to_string())?;
    crate::password_recovery::response(response).await
}

#[tauri::command]
pub async fn auth_reset_password(token: String, new_password: String) -> Result<(), String> {
    let response=config()?.request(Method::POST,"auth/reset-password").json(&serde_json::json!({"token":token,"new_password":new_password})).send().await.map_err(|_|NETWORK_ERROR.to_string())?;
    crate::password_recovery::response(response).await
}

#[tauri::command]
pub async fn auth_change_password(state: tauri::State<'_,AuthState>, current_password: String, new_password: String) -> Result<(), String> {
    let session=state.0.lock().unwrap().session.clone().ok_or_else(||"Phiên đã kết thúc. Hãy đăng nhập lại.".to_string())?;
    let response=session.api.request(Method::POST,"auth/change-password").bearer_auth(&session.token).json(&serde_json::json!({"current_password":current_password,"new_password":new_password})).send().await.map_err(|_|NETWORK_ERROR.to_string())?;
    crate::password_recovery::response(response).await
}
const STAGING_API_URL: &str = "https://spaceless-staging-api.whgaming200.workers.dev/api/v1/";
const STAGING_HEADER: &str = "x-spaceless-staging-token";
const STAGING_ACCESS_ERROR: &str =
    "Máy chủ staging từ chối quyền truy cập. Hãy kiểm tra khóa staging và mở lại ứng dụng.";

#[derive(Default)]
pub struct AuthState(Mutex<AuthInner>, tokio::sync::Mutex<()>);

#[derive(Default)]
struct AuthInner {
    generation: u64,
    pending: Option<(u64, CancellationToken)>,
    session: Option<Session>,
}

#[derive(Clone)]
struct Session {
    token: String,
    expires_at: String,
    api: Api,
    cancel: CancellationToken,
    socket: Option<(String, CancellationToken)>,
}

struct Attempt<'a> {
    state: &'a AuthState,
    generation: u64,
    cancel: CancellationToken,
}

impl AuthState {
    fn begin(&self) -> Result<Attempt<'_>, String> {
        let mut inner = self.0.lock().unwrap();
        if inner.pending.is_some() || inner.session.is_some() {
            return Err("Một phiên đăng nhập đang hoạt động. Vui lòng chờ hoặc hủy.".into());
        }
        inner.generation += 1;
        let generation = inner.generation;
        let cancel = CancellationToken::new();
        inner.pending = Some((generation, cancel.clone()));
        Ok(Attempt {
            state: self,
            generation,
            cancel,
        })
    }
}

impl Attempt<'_> {
    fn commit(&self, session: Session) -> Result<(), String> {
        let mut inner = self.state.0.lock().unwrap();
        if self.cancel.is_cancelled() || inner.generation != self.generation {
            return Err(CANCELLED.into());
        }
        inner.session = Some(session);
        Ok(())
    }
}

impl Drop for Attempt<'_> {
    fn drop(&mut self) {
        let mut inner = self.state.0.lock().unwrap();
        if inner
            .pending
            .as_ref()
            .is_some_and(|(id, _)| *id == self.generation)
        {
            inner.pending = None;
        }
    }
}

#[derive(Serialize)]
pub struct Availability {
    password: bool,
    google: bool,
    message: String,
}

fn api_url(value: &str) -> Result<Url, String> {
    let mut url = Url::parse(value).map_err(|_| "Địa chỉ API chưa hợp lệ.".to_string())?;
    let loopback = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    if !(url.scheme() == "https" || (url.scheme() == "http" && loopback))
        || url.username() != ""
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

#[derive(Clone)]
struct Api {
    base: Url,
    client: reqwest::Client,
    staging_gate: Option<reqwest::header::HeaderValue>,
}

impl Api {
    fn new(base: Url, gate: Option<&str>) -> Result<Self, String> {
        let staging_gate = if base.as_str() == STAGING_API_URL && gate.is_some() {
            let mut value = gate
                .filter(|token| (32..=512).contains(&token.len()))
                .and_then(|token| reqwest::header::HeaderValue::from_str(token).ok())
                .ok_or_else(|| STAGING_ACCESS_ERROR.to_string())?;
            value.set_sensitive(true);
            Some(value)
        } else {
            None
        };
        Ok(Self {
            base,
            client: client_builder()
                .build()
                .map_err(|_| NETWORK_ERROR.to_string())?,
            staging_gate,
        })
    }

    fn request(&self, method: Method, endpoint: &str) -> reqwest::RequestBuilder {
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

fn config() -> Result<Api, String> {
    if let Ok(local)=std::env::var("SPACELESS_DESKTOP_LOCAL_API") {
        let url=api_url(&local)?;
        if url.scheme()!="http" || url.host_str()!=Some("127.0.0.1") || url.path()!="/api/v1/" {return Err("API thử nghiệm phải chạy trên 127.0.0.1 với đường dẫn /api/v1/.".into());}
        return Api::new(url,None);
    }
    let url = if staging_mode() {
        STAGING_API_URL
    } else {
        option_env!("VITE_SPACELESS_API_URL").unwrap_or(STAGING_API_URL)
    };
    let gate = std::env::var("SPACELESS_DESKTOP_STAGING_TOKEN").ok();
    Api::new(api_url(url)?, gate.as_deref())
}

fn google_client_id() -> Result<String, String> {
    let client_id = if staging_mode() {
        std::env::var("SPACELESS_DESKTOP_GOOGLE_CLIENT_ID").ok()
    } else {
        option_env!("VITE_GOOGLE_CLIENT_ID").map(str::to_owned)
    };
    client_id
        .filter(|value| {
            value.ends_with(".apps.googleusercontent.com") && !value.contains(char::is_whitespace)
        })
        .ok_or_else(|| "Chưa cấu hình Google Client ID cho ứng dụng desktop.".into())
}

#[tauri::command]
pub fn auth_availability() -> Availability {
    let api = config();
    let password = api.is_ok();
    let google = password && google_client_id().is_ok();
    Availability {
        password,
        google,
        message: match api {
            Err(error) if staging_mode() => error,
            Err(_) => "Hiện chưa thể đăng nhập. Vui lòng thử lại sau.".into(),
            Ok(_) if !google => "Đăng nhập bằng Google hiện không khả dụng.".into(),
            Ok(_) => "Google mở trong trình duyệt mặc định. Lần đầu đăng nhập sẽ tạo tài khoản SpaceLessApp."
                .into()
        },
    }
}

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionStatus {
    Ready,
    Unreachable,
    Unavailable,
    Maintenance,
    ConfigurationError,
}

#[tauri::command]
pub async fn app_connection_status() -> ConnectionStatus {
    use ConnectionStatus::*;
    let Ok(api) = config() else { return ConfigurationError };
    let probe = async {
        let Ok(mut response) = api.request(Method::GET, "status").send().await else { return Unreachable };
        let legacy = response.status() == StatusCode::NOT_FOUND;
        if legacy {
            let Ok(fallback) = api.request(Method::GET, "users/me").send().await else { return Unreachable };
            response = fallback;
        }
        let status = response.status();
        if status == StatusCode::FORBIDDEN && api.staging_gate.is_some() { return ConfigurationError; }
        let body: serde_json::Value = response.json().await.unwrap_or_default();
        match (status, body["error"]["code"].as_str()) {
            (StatusCode::SERVICE_UNAVAILABLE, Some("MAINTENANCE")) => Maintenance,
            (StatusCode::UNAUTHORIZED, Some("UNAUTHORIZED")) if legacy => Ready,
            (StatusCode::OK, _) if !legacy && body["status"] == "ready" => Ready,
            (status, _) if status.is_server_error() => Unavailable,
            _ => Unreachable,
        }
    };
    tokio::time::timeout(Duration::from_secs(4), probe).await.unwrap_or(Unreachable)
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_at: String,
}

#[derive(Serialize, Deserialize)]
pub struct Profile {
    username: String,
    full_name: String,
}

fn client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
}

async fn token(response: reqwest::Response) -> Result<TokenResponse, String> {
    match response.status().as_u16() {
        200..=299 => {
            let token: TokenResponse = response.json().await.map_err(|_| INVALID_RESPONSE.to_string())?;
            if token.access_token.is_empty() || token.access_token.len() > 16384 {
                return Err(INVALID_RESPONSE.into());
            }
            Ok(token)
        }
        401 => Err("Không thể xác thực tài khoản. Kiểm tra thông tin hoặc thử lại với Google.".into()),
        403 => Err("Không thể đăng nhập tài khoản này. Tài khoản có thể đã bị khóa hoặc cần dùng phương thức đăng nhập cũ.".into()),
        409 => Err("Email này đã gắn với một tài khoản. Hãy dùng phương thức đăng nhập trước đây.".into()),
        429 => Err("Bạn đã thử quá nhiều lần. Vui lòng đợi rồi thử lại.".into()),
        _ => Err("Máy chủ chưa thể hoàn tất đăng nhập. Vui lòng thử lại sau.".into()),
    }
}

async fn establish(
    api: Api,
    response: reqwest::Response,
    attempt: &Attempt<'_>,
) -> Result<Profile, String> {
    let token = token(response).await?;
    let result = async {
        if attempt.cancel.is_cancelled() {
            return Err(CANCELLED.into());
        }
        let response = api
            .request(Method::GET, "users/me")
            .bearer_auth(&token.access_token)
            .send()
            .await
            .map_err(|_| NETWORK_ERROR.to_string())?;
        if !response.status().is_success() {
            return Err("Không thể xác minh hồ sơ tài khoản. Vui lòng đăng nhập lại.".into());
        }
        let profile: Profile = response
            .json()
            .await
            .map_err(|_| INVALID_RESPONSE.to_string())?;
        if profile.username.trim().is_empty()
            || profile.username.chars().count() > 50
            || profile.full_name.trim().is_empty()
            || profile.full_name.chars().count() > 100
        {
            return Err(INVALID_RESPONSE.into());
        }
        attempt.commit(Session {
            token: token.access_token.clone(),
            expires_at: token.expires_at.clone(),
            api: api.clone(),
            cancel: CancellationToken::new(),
            socket: None,
        })?;
        Ok(profile)
    }
    .await;
    if result.is_err() {
        let _ = api
            .request(Method::POST, "auth/logout")
            .timeout(Duration::from_secs(5))
            .bearer_auth(&token.access_token)
            .send()
            .await;
    }
    result
}

#[derive(Serialize)]
struct PasswordLogin {
    username: String,
    password: String,
}

#[tauri::command]
pub async fn auth_password_login(
    state: tauri::State<'_, AuthState>,
    username: String,
    password: String,
) -> Result<Profile, String> {
    let api = config()?;
    let attempt = state.begin()?;
    let response = api
        .request(Method::POST, "auth/login")
        .json(&PasswordLogin { username, password })
        .send()
        .await
        .map_err(|_| NETWORK_ERROR.to_string())?;
    if response.status() == reqwest::StatusCode::UNAUTHORIZED {
        return Err("Tài khoản hoặc mật khẩu không khớp. Vui lòng kiểm tra lại".into());
    }
    establish(api, response, &attempt).await
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Registration {
    username: String,
    password: String,
    full_name: String,
    date_of_birth: String,
    email: String,
    phone: String,
}

#[tauri::command]
pub async fn auth_register(input: Registration) -> Result<Profile, String> {
    let api = config().map_err(|_| "Hiện chưa thể tạo tài khoản. Vui lòng thử lại sau.".to_string())?;
    let response = api.request(Method::POST, "auth/register").json(&input).send().await
        .map_err(|_| "Không thể tạo tài khoản. Kiểm tra kết nối rồi thử lại.".to_string())?;
    match response.status() {
        StatusCode::CREATED => response.json().await.map_err(|_| INVALID_RESPONSE.into()),
        StatusCode::CONFLICT => Err("Tên đăng nhập hoặc email đã được sử dụng.".into()),
        StatusCode::BAD_REQUEST | StatusCode::UNPROCESSABLE_ENTITY => Err("Thông tin đăng ký không hợp lệ. Vui lòng kiểm tra lại.".into()),
        _ => Err("Không thể tạo tài khoản. Vui lòng thử lại sau.".into()),
    }
}

struct OAuthRequest {
    state: String,
    verifier: String,
    nonce: String,
}

pub(crate) fn random_secret() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    OsRng
        .try_fill_bytes(&mut bytes)
        .map_err(|_| "Không thể tạo mã bảo vệ đăng nhập. Vui lòng thử lại.".to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

impl OAuthRequest {
    fn new() -> Result<Self, String> {
        Ok(Self {
            state: random_secret()?,
            verifier: random_secret()?,
            nonce: random_secret()?,
        })
    }

    fn authorization_url(&self, client_id: &str, port: u16) -> Url {
        let mut url = Url::parse("https://accounts.google.com/o/oauth2/v2/auth").unwrap();
        url.query_pairs_mut()
            .append_pair("client_id", client_id)
            .append_pair("redirect_uri", &format!("http://127.0.0.1:{port}"))
            .append_pair("response_type", "code")
            .append_pair("scope", "openid email profile")
            .append_pair("state", &self.state)
            .append_pair("nonce", &self.nonce)
            .append_pair(
                "code_challenge",
                &URL_SAFE_NO_PAD.encode(Sha256::digest(self.verifier.as_bytes())),
            )
            .append_pair("code_challenge_method", "S256");
        url
    }
}

fn callback_result(uri: &Uri, expected: &str) -> Option<Result<String, String>> {
    if uri.path() != "/" || uri.query().is_some_and(|query| query.len() > 16384) {
        return None;
    }
    let pairs: Vec<_> =
        url::form_urlencoded::parse(uri.query().unwrap_or_default().as_bytes()).collect();
    let values = |key: &str| {
        pairs
            .iter()
            .filter(|(name, _)| name == key)
            .map(|(_, value)| value.as_ref())
            .collect::<Vec<_>>()
    };
    let states = values("state");
    if states.len() != 1 || states[0] != expected {
        return None;
    }
    let errors = values("error");
    let codes = values("code");
    if errors.len() == 1 && codes.is_empty() {
        return Some(Err(
            "Google chưa cấp quyền đăng nhập. Bạn có thể thử lại.".into()
        ));
    }
    if !errors.is_empty() || codes.len() != 1 || codes[0].is_empty() {
        return None;
    }
    Some(Ok(codes[0].to_owned()))
}

struct CallbackState {
    expected: String,
    sender: Mutex<Option<oneshot::Sender<CallbackSubmission>>>,
}

struct CallbackSubmission {
    result: Result<String, String>,
    completion: oneshot::Sender<BrowserOutcome>,
}

#[derive(Clone, Copy)]
enum BrowserOutcome {
    Success,
    Failed,
    Cancelled,
    Expired,
}

fn callback_page(status: StatusCode, outcome: Option<BrowserOutcome>) -> Response {
    let (title, message) = match outcome {
        Some(BrowserOutcome::Success) => (
            "Đăng nhập thành công",
            "SpaceLessApp đã xác nhận tài khoản của bạn. Quay lại ứng dụng để tiếp tục.",
        ),
        Some(BrowserOutcome::Failed) => (
            "Chưa thể đăng nhập",
            "SpaceLessApp chưa thể xác nhận tài khoản. Quay lại ứng dụng để xem thông báo và thử lại.",
        ),
        Some(BrowserOutcome::Cancelled) => (
            "Đã hủy đăng nhập",
            "Lần đăng nhập này đã được hủy. Bạn có thể quay lại SpaceLessApp để thử lại.",
        ),
        Some(BrowserOutcome::Expired) => (
            "Đã hết thời gian đăng nhập",
            "SpaceLessApp chưa nhận được xác nhận kịp thời. Quay lại ứng dụng để thử lại.",
        ),
        None => (
            "Liên kết không hợp lệ",
            "Liên kết này không còn hợp lệ. Hãy quay lại SpaceLessApp và bắt đầu đăng nhập lại.",
        ),
    };
    let action = if outcome.is_some() {
        r#"<a class="return-link" href="spacelessapp://auth/return">Mở SpaceLessApp</a>"#
    } else {
        ""
    };
    loopback_page(status, title, message, action)
}

pub(crate) fn loopback_page(status: StatusCode, title: &str, message: &str, action: &str) -> Response {
    let page = CALLBACK_HTML
        .replace("{{TITLE}}", title)
        .replace("{{MESSAGE}}", message)
        .replace("{{ACTION}}", action)
        .replace(
            "{{ASTRONAUT}}",
            &STANDARD.encode(include_bytes!("../../public/assets/astronaut.png")),
        );
    (
        status,
        [
            (header::CACHE_CONTROL, "no-store"),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
            ),
            (header::REFERRER_POLICY, "no-referrer"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        Html(page),
    )
        .into_response()
}

async fn receive_callback(
    State(state): State<Arc<CallbackState>>,
    method: Method,
    uri: Uri,
) -> Response {
    if method != Method::GET {
        return callback_page(StatusCode::METHOD_NOT_ALLOWED, None);
    }
    if let Some(result) = callback_result(&uri, &state.expected) {
        let sender = state.sender.lock().unwrap().take();
        if let Some(sender) = sender {
            let (completion, outcome) = oneshot::channel();
            if sender
                .send(CallbackSubmission { result, completion })
                .is_ok()
            {
                let outcome = match tokio::time::timeout(Duration::from_secs(60), outcome).await {
                    Ok(Ok(outcome)) => outcome,
                    Ok(Err(_)) => BrowserOutcome::Failed,
                    Err(_) => BrowserOutcome::Expired,
                };
                let status = match outcome {
                    BrowserOutcome::Success => StatusCode::OK,
                    BrowserOutcome::Failed => StatusCode::BAD_GATEWAY,
                    BrowserOutcome::Cancelled => StatusCode::GONE,
                    BrowserOutcome::Expired => StatusCode::GATEWAY_TIMEOUT,
                };
                return callback_page(status, Some(outcome));
            }
        }
    }
    callback_page(StatusCode::BAD_REQUEST, None)
}

#[derive(Serialize)]
struct GoogleExchange {
    code: String,
    code_verifier: String,
    nonce: String,
    loopback_port: u16,
}

#[tauri::command]
pub async fn auth_google_login(
    app: tauri::AppHandle,
    state: tauri::State<'_, AuthState>,
) -> Result<Profile, String> {
    let api = config()?;
    let client_id = google_client_id()?;
    let attempt = state.begin()?;
    api.check_google_connection().await?;
    if attempt.cancel.is_cancelled() {
        return Err(CANCELLED.into());
    }
    let oauth = OAuthRequest::new()?;
    let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|_| "Không thể mở cổng đăng nhập cục bộ. Vui lòng thử lại.".to_string())?;
    let port = listener
        .local_addr()
        .map_err(|_| NETWORK_ERROR.to_string())?
        .port();
    let (sender, receiver) = oneshot::channel();
    let callback = Arc::new(CallbackState {
        expected: oauth.state.clone(),
        sender: Mutex::new(Some(sender)),
    });
    let router = Router::new()
        .route("/", get(receive_callback))
        .fallback(|| async { callback_page(StatusCode::NOT_FOUND, None) })
        .with_state(callback);
    let shutdown = CancellationToken::new();
    let stop = shutdown.clone();
    let mut server = tauri::async_runtime::spawn(async move {
        axum::serve(listener, router)
            .with_graceful_shutdown(stop.cancelled_owned())
            .await
    });
    let callback_result = async {
        app.opener()
            .open_url(
                oauth.authorization_url(&client_id, port).to_string(),
                None::<&str>,
            )
            .map_err(|_| {
                "Không thể mở trình duyệt mặc định. Kiểm tra cài đặt trình duyệt rồi thử lại."
                    .to_string()
            })?;
        tokio::select! {
            biased;
            result = receiver => result.map_err(|_| "Cổng đăng nhập đã đóng. Vui lòng thử lại.".to_string()),
            _ = attempt.cancel.cancelled() => Err(CANCELLED.to_string()),
            _ = tokio::time::sleep(Duration::from_secs(180)) => Err("Đã hết thời gian đăng nhập Google. Hãy thử lại và hoàn tất trong 3 phút.".into()),
        }
    }.await;
    let result = match callback_result {
        Ok(CallbackSubmission { result, completion }) => {
            let result = async {
                let code = result?;
                if attempt.cancel.is_cancelled() {
                    return Err(CANCELLED.into());
                }
                let response = api
                    .request(Method::POST, "auth/google/exchange")
                    .json(&GoogleExchange {
                        code,
                        code_verifier: oauth.verifier,
                        nonce: oauth.nonce,
                        loopback_port: port,
                    })
                    .send()
                    .await
                    .map_err(|_| NETWORK_ERROR.to_string())?;
                establish(api, response, &attempt).await
            }
            .await;
            let outcome = if result.is_ok() {
                crate::oauth_return::focus_main_window(&app);
                BrowserOutcome::Success
            } else if attempt.cancel.is_cancelled() {
                BrowserOutcome::Cancelled
            } else {
                BrowserOutcome::Failed
            };
            let _ = completion.send(outcome);
            result
        }
        Err(error) => Err(error),
    };
    shutdown.cancel();
    if tokio::time::timeout(Duration::from_secs(1), &mut server)
        .await
        .is_err()
    {
        server.abort();
        let _ = server.await;
    }
    result
}

#[tauri::command]
pub fn auth_cancel(state: tauri::State<'_, AuthState>) {
    if let Some((_, cancel)) = &state.0.lock().unwrap().pending {
        cancel.cancel();
    }
}

#[tauri::command]
pub async fn auth_logout(state: tauri::State<'_, AuthState>) -> Result<(), String> {
    let _guard = state.1.lock().await;
    let session = state.0.lock().unwrap().session.take();
    if let Some(session) = session {
        session.cancel.cancel();
        let response = session
            .api
            .request(Method::POST, "auth/logout")
            .bearer_auth(session.token)
            .send()
            .await
            .map_err(|_| {
                "Đã xóa phiên trên thiết bị. Chưa thể thu hồi phiên ở máy chủ do mất kết nối."
                    .to_string()
            })?;
        if !(response.status().is_success()
            || response.status() == reqwest::StatusCode::UNAUTHORIZED)
        {
            return Err("Đã xóa phiên trên thiết bị. Máy chủ chưa xác nhận thu hồi phiên.".into());
        }
    }
    Ok(())
}

#[path = "workspace.rs"]
pub mod workspace;

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn authorization_uses_desktop_loopback_and_pkce() {
        let request = OAuthRequest {
            state: "state".into(),
            verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk".into(),
            nonce: "nonce".into(),
        };
        let url = request.authorization_url("desktop.apps.googleusercontent.com", 54321);
        let query: std::collections::HashMap<_, _> = url.query_pairs().collect();
        assert_eq!(query["redirect_uri"], "http://127.0.0.1:54321");
        assert_eq!(
            query["code_challenge"],
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        assert_eq!(query["code_challenge_method"], "S256");
        assert_eq!(query["state"], "state");
        assert_eq!(query["nonce"], "nonce");
        assert!(!query.contains_key("client_secret"));
    }

    #[test]
    fn callback_requires_one_matching_state_and_one_code() {
        for value in [
            "/?code=code",
            "/?state=wrong&code=code",
            "/?state=expected&state=wrong&code=code",
            "/?state=expected&code=",
            "/?state=expected&code=a&code=b",
            "/callback?state=expected&code=code",
            "/?state=expected&code=code&error=denied",
        ] {
            assert!(callback_result(&value.parse().unwrap(), "expected").is_none());
        }
        assert_eq!(
            callback_result(
                &"/?state=expected&code=encoded%2Bcode".parse().unwrap(),
                "expected"
            ),
            Some(Ok("encoded+code".into()))
        );
        assert!(callback_result(
            &"/?state=expected&error=access_denied".parse().unwrap(),
            "expected"
        )
        .unwrap()
        .is_err());
    }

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
    fn staging_auth_sends_the_gate_only_to_the_staging_api() {
        let gate = "synthetic-staging-token-for-tests";
        let staging = api_url(STAGING_API_URL).unwrap();
        let public = Api::new(staging.clone(), None).unwrap();
        let request = public.request(Method::POST, "auth/login").build().unwrap();
        assert!(!request.headers().contains_key(STAGING_HEADER));
        assert!(Api::new(staging.clone(), Some("too-short")).is_err());
        let api = Api::new(staging, Some(gate)).unwrap();
        for (method, endpoint) in [
            (Method::GET, "users/me"),
            (Method::POST, "auth/login"),
            (Method::POST, "auth/google/exchange"),
            (Method::POST, "auth/logout"),
        ] {
            let request = api.request(method, endpoint).build().unwrap();
            assert_eq!(
                request.url().as_str(),
                format!("{STAGING_API_URL}{endpoint}")
            );
            assert_eq!(request.headers()[STAGING_HEADER], gate);
        }

        for url in [
            "http://127.0.0.1:8080/api/v1",
            "https://spaceless-staging-api.whgaming200.workers.dev:8443/api/v1",
            "https://example.com/api/v1",
        ] {
            let api = Api::new(api_url(url).unwrap(), Some(gate)).unwrap();
            let request = api.request(Method::GET, "users/me").build().unwrap();
            assert!(!request.headers().contains_key(STAGING_HEADER));
        }
    }

    #[test]
    fn cancel_prevents_a_pending_login_from_creating_a_session() {
        let state = AuthState::default();
        let attempt = state.begin().unwrap();
        assert!(state.begin().is_err());
        attempt.cancel.cancel();
        assert!(attempt
            .commit(Session {
                token: "test".into(),
                expires_at: String::new(),
                api: Api::new(api_url("https://example.com/api/v1/").unwrap(), None).unwrap(),
                cancel: CancellationToken::new(),
                socket: None,
            })
            .is_err());
        drop(attempt);
        assert!(state.begin().is_ok());
        assert!(state.0.lock().unwrap().session.is_none());
    }

    #[tokio::test]
    async fn callback_listener_ignores_head_and_bad_state_then_accepts_get() {
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .await
            .unwrap();
        let address = listener.local_addr().unwrap();
        let (sender, mut receiver) = oneshot::channel();
        let callback = Arc::new(CallbackState {
            expected: "expected".into(),
            sender: Mutex::new(Some(sender)),
        });
        let router = Router::new()
            .route("/", get(receive_callback))
            .with_state(callback);
        let shutdown = CancellationToken::new();
        let stop = shutdown.clone();
        let server = tokio::spawn(async move {
            axum::serve(listener, router)
                .with_graceful_shutdown(stop.cancelled_owned())
                .await
                .unwrap()
        });
        let client = client_builder().build().unwrap();
        let base = format!("http://{address}");
        let head = client
            .head(format!("{base}/?state=expected&code=secret"))
            .send()
            .await
            .unwrap();
        assert_eq!(head.status(), StatusCode::METHOD_NOT_ALLOWED);
        assert!(matches!(
            receiver.try_recv(),
            Err(oneshot::error::TryRecvError::Empty)
        ));
        let rejected = client
            .get(format!("{base}/?state=wrong&code=secret"))
            .send()
            .await
            .unwrap();
        assert_eq!(rejected.status(), StatusCode::BAD_REQUEST);
        assert!(!rejected.text().await.unwrap().contains("secret"));
        assert!(matches!(
            receiver.try_recv(),
            Err(oneshot::error::TryRecvError::Empty)
        ));
        let pending = tokio::spawn({
            let client = client.clone();
            let base = base.clone();
            async move {
                client
                    .get(format!("{base}/?state=expected&code=secret"))
                    .send()
                    .await
                    .unwrap()
            }
        });
        let submission = (&mut receiver).await.unwrap();
        assert_eq!(submission.result, Ok("secret".into()));
        assert!(!pending.is_finished());
        let duplicate = client
            .get(format!("{base}/?state=expected&code=secret"))
            .send()
            .await
            .unwrap();
        assert_eq!(duplicate.status(), StatusCode::BAD_REQUEST);
        assert!(!duplicate.text().await.unwrap().contains("spacelessapp://"));
        submission
            .completion
            .send(BrowserOutcome::Success)
            .unwrap_or_else(|_| panic!("callback closed before confirmation"));
        let accepted = pending.await.unwrap();
        assert_eq!(accepted.status(), StatusCode::OK);
        assert_eq!(accepted.headers()[header::CACHE_CONTROL], "no-store");
        let csp = accepted.headers()[header::CONTENT_SECURITY_POLICY]
            .to_str()
            .unwrap();
        assert!(csp.contains("default-src 'none'"));
        assert!(!csp.contains("script-src"));
        let page = accepted.text().await.unwrap();
        assert!(!page.contains("secret"));
        assert!(page.contains("Đăng nhập thành công"));
        assert!(page.contains("spacelessapp://auth/return"));
        shutdown.cancel();
        tokio::time::timeout(Duration::from_secs(1), server)
            .await
            .unwrap()
            .unwrap();
        assert!(tokio::net::TcpStream::connect(address).await.is_err());
    }

    #[tokio::test]
    async fn callback_failure_never_claims_success() {
        for (outcome, status) in [
            (Some(BrowserOutcome::Failed), StatusCode::BAD_GATEWAY),
            (Some(BrowserOutcome::Cancelled), StatusCode::GONE),
            (None, StatusCode::BAD_GATEWAY),
        ] {
            let (sender, receiver) = oneshot::channel();
            let state = Arc::new(CallbackState {
                expected: "private-state".into(),
                sender: Mutex::new(Some(sender)),
            });
            let pending = tokio::spawn(receive_callback(
                State(state),
                Method::GET,
                "/?state=private-state&error=denied&error_description=private-error"
                    .parse()
                    .unwrap(),
            ));
            let submission = receiver.await.unwrap();
            assert!(submission.result.is_err());
            assert!(!pending.is_finished());
            if let Some(outcome) = outcome {
                let _ = submission.completion.send(outcome);
            } else {
                drop(submission.completion);
            }
            let response = pending.await.unwrap();
            assert_eq!(response.status(), status);
            let page = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap();
            let page = String::from_utf8(page.to_vec()).unwrap();
            assert!(!page.contains("Đăng nhập thành công"));
            assert!(!page.contains("private-state"));
            assert!(!page.contains("private-error"));
            assert!(page.contains("spacelessapp://auth/return"));
        }
    }

    #[tokio::test]
    async fn received_tokens_are_revoked_unless_a_verified_session_is_committed() {
        for (body, status, cancel_before, cancel_during, successful) in [
            (
                r#"{"username":"verified","full_name":"Verified User"}"#,
                StatusCode::OK,
                false,
                false,
                true,
            ),
            (
                r#"{"username":"verified","full_name":"Verified User"}"#,
                StatusCode::OK,
                true,
                false,
                false,
            ),
            (
                r#"{"username":"verified","full_name":"Verified User"}"#,
                StatusCode::OK,
                false,
                true,
                false,
            ),
            ("{}", StatusCode::OK, false, false, false),
            ("{}", StatusCode::UNAUTHORIZED, false, false, false),
        ] {
            let state = AuthState::default();
            let attempt = state.begin().unwrap();
            let cancellation = attempt.cancel.clone();
            let revocations = Arc::new(AtomicUsize::new(0));
            let observed = revocations.clone();
            let router = Router::new()
                .route(
                    "/token",
                    get(|| async {
                        (
                            [(header::CONTENT_TYPE, "application/json")],
                            r#"{"access_token":"fixture-session","expires_at":"2030-01-01T00:00:00Z"}"#,
                        )
                    }),
                )
                .route(
                    "/api/v1/users/me",
                    get(move || {
                        let cancellation = cancellation.clone();
                        async move {
                            if cancel_during {
                                cancellation.cancel();
                            }
                            (status, [(header::CONTENT_TYPE, "application/json")], body)
                        }
                    }),
                )
                .route(
                    "/api/v1/auth/logout",
                    axum::routing::post(move |headers: axum::http::HeaderMap| {
                        let observed = observed.clone();
                        async move {
                            assert_eq!(headers[header::AUTHORIZATION], "Bearer fixture-session");
                            observed.fetch_add(1, Ordering::SeqCst);
                            StatusCode::NO_CONTENT
                        }
                    }),
                );
            let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
                .await
                .unwrap();
            let address = listener.local_addr().unwrap();
            let shutdown = CancellationToken::new();
            let stop = shutdown.clone();
            let server = tokio::spawn(async move {
                axum::serve(listener, router)
                    .with_graceful_shutdown(stop.cancelled_owned())
                    .await
                    .unwrap();
            });
            if cancel_before {
                attempt.cancel.cancel();
            }
            let response = client_builder()
                .build()
                .unwrap()
                .get(format!("http://{address}/token"))
                .send()
                .await
                .unwrap();
            let result = establish(
                Api::new(api_url(&format!("http://{address}/api/v1/")).unwrap(), None).unwrap(),
                response,
                &attempt,
            )
            .await;
            assert_eq!(result.is_ok(), successful);
            assert_eq!(state.0.lock().unwrap().session.is_some(), successful);
            assert_eq!(revocations.load(Ordering::SeqCst), usize::from(!successful));
            shutdown.cancel();
            tokio::time::timeout(Duration::from_secs(1), server)
                .await
                .unwrap()
                .unwrap();
        }
    }
}
