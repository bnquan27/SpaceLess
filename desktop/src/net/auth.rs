use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    Router,
    extract::State,
    http::{Method, StatusCode, Uri},
    response::Response,
    routing::get,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{DateTime, Utc};
use rand::{RngCore, rngs::OsRng};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::{net::TcpListener, sync::oneshot};
use tokio_util::sync::CancellationToken;
use url::Url;

use super::{
    Api, INVALID_RESPONSE, NETWORK_ERROR,
    page::loopback_page,
    staging_mode,
    vault::{Kept, Vault},
};

pub const CANCELLED: &str = "Đã hủy đăng nhập. Bạn có thể thử lại.";
const RENEW_BEFORE: Duration = Duration::from_secs(60);
const RENEW_RETRY: Duration = Duration::from_secs(15);

#[derive(Clone, Default)]
pub struct Auth(Arc<Shared>);

#[derive(Default)]
struct Shared {
    inner: Mutex<Inner>,
    exclusive: tokio::sync::Mutex<()>,
    renewed: tokio::sync::watch::Sender<()>,
}

#[derive(Default)]
struct Inner {
    generation: u64,
    pending: Option<(u64, CancellationToken)>,
    session: Option<Session>,
}

#[derive(Clone)]
pub struct Session {
    username: String,
    pub token: String,
    pub expires_at: DateTime<Utc>,
    pub api: Api,
    pub cancel: CancellationToken,
}

impl Session {
    fn vault(&self) -> Vault {
        Vault::new(self.api.base.as_str())
    }

    fn keep(&self) {
        self.vault().write(&Kept {
            username: self.username.clone(),
            token: self.token.clone(),
            expires_at: self.expires_at,
        })
    }
}

pub enum Resumed {
    Nothing,
    SignedIn(Profile),
    Expired(String),
}

struct Attempt {
    state: Arc<Shared>,
    generation: u64,
    cancel: CancellationToken,
}

impl Attempt {
    fn commit(&self, session: Session) -> Result<(), String> {
        let mut inner = self.state.inner.lock().unwrap();
        if self.cancel.is_cancelled() || inner.generation != self.generation {
            return Err(CANCELLED.into());
        }
        session.keep();
        inner.session = Some(session);
        Ok(())
    }
}

impl Drop for Attempt {
    fn drop(&mut self) {
        let mut inner = self.state.inner.lock().unwrap();
        if inner
            .pending
            .as_ref()
            .is_some_and(|(id, _)| *id == self.generation)
        {
            inner.pending = None;
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Profile {
    #[serde(default)]
    pub needs_username: bool,
    pub username: String,
    pub full_name: String,
}

#[derive(Clone, Default, Serialize)]
pub struct Registration {
    pub challenge_id: String,
    pub otp: String,
    pub username: String,
    pub password: String,
    pub full_name: String,
    pub date_of_birth: String,
    pub email: String,
    pub phone: String,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_at: DateTime<Utc>,
}

enum Renewal {
    Expired,
    Retry,
}

#[cfg(feature = "qa")]
const LOOPBACK_CLIENT: &str = "cancel-fixture";

pub fn google_client_id() -> Result<String, String> {
    #[cfg(feature = "qa")]
    if std::env::var("SPACELESS_QA_GOOGLE").as_deref() == Ok("cancel") {
        return Ok(LOOPBACK_CLIENT.into());
    }
    let client_id = if staging_mode() {
        std::env::var("SPACELESS_DESKTOP_GOOGLE_CLIENT_ID").ok()
    } else {
        option_env!("SPACELESS_GOOGLE_CLIENT_ID").map(str::to_owned)
    };
    client_id
        .filter(|value| {
            value.ends_with(".apps.googleusercontent.com") && !value.contains(char::is_whitespace)
        })
        .ok_or_else(|| "Đăng nhập bằng Google hiện không khả dụng.".into())
}

async fn token(response: reqwest::Response) -> Result<TokenResponse, String> {
    match response.status().as_u16() {
        200..=299 => {
            let token: TokenResponse = response
                .json()
                .await
                .map_err(|_| INVALID_RESPONSE.to_string())?;
            if token.access_token.is_empty() || token.access_token.len() > 16384 {
                return Err(INVALID_RESPONSE.into());
            }
            Ok(token)
        }
        401 => Err(
            "Không thể xác thực tài khoản. Kiểm tra thông tin hoặc thử lại với Google.".into(),
        ),
        403 => Err("Không thể đăng nhập tài khoản này. Tài khoản có thể đã bị khóa hoặc cần dùng phương thức đăng nhập cũ.".into()),
        409 => Err(
            "Email này đã gắn với một tài khoản. Hãy dùng phương thức đăng nhập trước đây.".into(),
        ),
        429 => Err("Bạn đã thử quá nhiều lần. Vui lòng đợi rồi thử lại.".into()),
        _ => Err("Máy chủ chưa thể hoàn tất đăng nhập. Vui lòng thử lại sau.".into()),
    }
}

async fn profile(api: &Api, token: &str) -> Result<Option<Profile>, String> {
    let response = api
        .request(Method::GET, "users/me")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| NETWORK_ERROR.to_string())?;
    if response.status() == StatusCode::UNAUTHORIZED {
        return Ok(None);
    }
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
    Ok(Some(profile))
}

async fn establish(
    api: Api,
    response: reqwest::Response,
    attempt: &Attempt,
) -> Result<Profile, String> {
    let token = token(response).await?;
    let result = async {
        if attempt.cancel.is_cancelled() {
            return Err(CANCELLED.into());
        }
        let profile = tokio::select! {
            biased;
            _ = attempt.cancel.cancelled() => return Err(CANCELLED.into()),
            profile = profile(&api, &token.access_token) => match profile? {
                Some(profile) => profile,
                None => {
                    return Err(
                        "Không thể xác minh hồ sơ tài khoản. Vui lòng đăng nhập lại.".into(),
                    );
                }
            },
        };
        attempt.commit(Session {
            username: profile.username.clone(),
            token: token.access_token.clone(),
            expires_at: token.expires_at,
            api: api.clone(),
            cancel: CancellationToken::new(),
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

impl Auth {
    fn begin(&self) -> Result<Attempt, String> {
        let mut inner = self.0.inner.lock().unwrap();
        let busy = inner
            .pending
            .as_ref()
            .is_some_and(|(_, cancel)| !cancel.is_cancelled());
        if busy || inner.session.is_some() {
            return Err("Một phiên đăng nhập đang hoạt động. Vui lòng chờ hoặc hủy.".into());
        }
        inner.generation += 1;
        let generation = inner.generation;
        let cancel = CancellationToken::new();
        inner.pending = Some((generation, cancel.clone()));
        Ok(Attempt {
            state: self.0.clone(),
            generation,
            cancel,
        })
    }

    pub fn session(&self) -> Option<Session> {
        self.0.inner.lock().unwrap().session.clone()
    }

    pub fn cancel(&self) -> bool {
        let inner = self.0.inner.lock().unwrap();
        if let Some((_, cancel)) = &inner.pending {
            cancel.cancel();
        }
        inner.session.is_none()
    }

    pub async fn resume(&self) -> Result<Resumed, String> {
        let api = Api::configured()?;
        let vault = Vault::new(api.base.as_str());
        let Some(kept) = vault.read().filter(|_| self.session().is_none()) else {
            return Ok(Resumed::Nothing);
        };
        let attempt = self.begin()?;
        let found = if kept.expires_at > Utc::now() {
            profile(&api, &kept.token).await?
        } else {
            None
        };
        let Some(profile) = found else {
            vault.clear();
            return Ok(Resumed::Expired(kept.username));
        };
        attempt.commit(Session {
            username: profile.username.clone(),
            token: kept.token,
            expires_at: kept.expires_at,
            api,
            cancel: CancellationToken::new(),
        })?;
        Ok(Resumed::SignedIn(profile))
    }

    pub fn password_login(
        &self,
        username: String,
        password: String,
    ) -> impl Future<Output = Result<Profile, String>> + use<> {
        let attempt = self.begin();
        async move {
            let attempt = attempt?;
            if attempt.cancel.is_cancelled() {
                return Err(CANCELLED.into());
            }
            let api = Api::configured()?;
            let request = api
                .request(Method::POST, "auth/login")
                .json(&json!({"username": username, "password": password}));
            let response = tokio::select! {
                biased;
                _ = attempt.cancel.cancelled() => return Err(CANCELLED.into()),
                response = request.send() => response.map_err(|_| NETWORK_ERROR.to_string())?,
            };
            if response.status() == StatusCode::UNAUTHORIZED {
                return Err(
                    "Tên đăng nhập hoặc mật khẩu không khớp. Vui lòng kiểm tra lại.".into(),
                );
            }
            establish(api, response, &attempt).await
        }
    }

    pub async fn choose_username(&self, username: String) -> Result<Profile, String> {
        let profile: Profile = self
            .call(
                Method::PUT,
                "users/me/username",
                Some(json!({ "username": username })),
            )
            .await
            .map_err(|fault| fault.message)?;
        if profile.needs_username {
            return Err(INVALID_RESPONSE.into());
        }
        self.remember_username(&profile.username)?;
        Ok(profile)
    }

    pub fn remember_username(&self, username: &str) -> Result<(), String> {
        let mut inner = self.0.inner.lock().unwrap();
        let session = inner.session.as_mut().ok_or_else(|| CANCELLED.to_owned())?;
        if session.username != username {
            session.username = username.to_owned();
            session.keep();
        }
        Ok(())
    }

    pub fn google_login(&self) -> impl Future<Output = Result<Profile, String>> + use<> {
        let attempt = self.begin();
        async move {
            let attempt = attempt?;
            if attempt.cancel.is_cancelled() {
                return Err(CANCELLED.into());
            }
            let api = Api::configured()?;
            Self::google_flow(&api, &attempt.cancel, async |proof| {
                let response = api
                    .request(Method::POST, "auth/google/exchange")
                    .json(&proof)
                    .send()
                    .await
                    .map_err(|_| NETWORK_ERROR.to_string())?;
                establish(api.clone(), response, &attempt).await
            })
            .await
        }
    }

    pub(super) async fn patch_after_google(
        &self,
        previous: &Session,
        cancel: &CancellationToken,
        body: &Value,
    ) -> Result<Value, super::workspace::Fault> {
        let _guard = self.0.exclusive.lock().await;
        let session = self
            .session()
            .filter(|_| !previous.cancel.is_cancelled() && !cancel.is_cancelled())
            .ok_or_else(|| super::workspace::Fault::new(400, "Đã hủy xác nhận đổi email."))?;
        super::workspace::attempt(session, Method::PATCH, "users/me", Some(body)).await
    }

    pub(super) async fn google_flow<T>(
        api: &Api,
        cancel: &CancellationToken,
        finish: impl AsyncFnOnce(Value) -> Result<T, String>,
    ) -> Result<T, String> {
        let client_id = google_client_id()?;
        #[cfg(feature = "qa")]
        if client_id == LOOPBACK_CLIENT && api.base.host_str() != Some("127.0.0.1") {
            return Err(CANCELLED.into());
        }
        api.check_google_connection().await?;
        if cancel.is_cancelled() {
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
        let router = callback_router(oauth.state.clone(), sender);
        let shutdown = CancellationToken::new();
        let stop = shutdown.clone();
        let mut server = tokio::spawn(async move {
            axum::serve(listener, router)
                .with_graceful_shutdown(stop.cancelled_owned())
                .await
        });
        let submission = async {
            if cancel.is_cancelled() {
                return Err(CANCELLED.into());
            }
            oauth.open_consent(api, &client_id, port).await?;
            tokio::select! {
                biased;
                result = receiver => result
                    .map_err(|_| "Cổng đăng nhập đã đóng. Vui lòng thử lại.".to_string()),
                _ = cancel.cancelled() => Err(CANCELLED.to_string()),
                _ = tokio::time::sleep(Duration::from_secs(180)) => Err(
                    "Đã hết thời gian đăng nhập Google. Hãy thử lại và hoàn tất trong 3 phút."
                        .into()
                ),
            }
        }
        .await;
        let result = match submission {
            Ok(Submission { result, completion }) => {
                let result = async {
                    let code = result?;
                    if cancel.is_cancelled() {
                        return Err(CANCELLED.into());
                    }
                    finish(json!({
                        "code": code,
                        "code_verifier": oauth.pkce.proof,
                        "nonce": oauth.nonce,
                        "loopback_port": port,
                    }))
                    .await
                }
                .await;
                let _ = completion.send(if result.is_ok() {
                    Outcome::Success
                } else if cancel.is_cancelled() {
                    Outcome::Cancelled
                } else {
                    Outcome::Failed
                });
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

    pub async fn logout(&self) -> Result<(), String> {
        let _guard = self.0.exclusive.lock().await;
        let session = self.0.inner.lock().unwrap().session.take();
        let Some(session) = session else {
            return Ok(());
        };
        session.cancel.cancel();
        session.vault().clear();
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
        if response.status().is_success() || response.status() == StatusCode::UNAUTHORIZED {
            Ok(())
        } else {
            Err("Đã xóa phiên trên thiết bị. Máy chủ chưa xác nhận thu hồi phiên.".into())
        }
    }

    async fn renew(&self) -> Result<(), Renewal> {
        let _guard = self.0.exclusive.lock().await;
        let session = self.session().ok_or(Renewal::Expired)?;
        let response = session
            .api
            .request(Method::POST, "auth/refresh")
            .bearer_auth(&session.token)
            .send()
            .await
            .map_err(|_| Renewal::Retry)?;
        if response.status() == StatusCode::UNAUTHORIZED {
            return Err(Renewal::Expired);
        }
        let token = token(response).await.map_err(|_| Renewal::Retry)?;
        let mut inner = self.0.inner.lock().unwrap();
        let active = inner.session.as_mut().ok_or(Renewal::Expired)?;
        active.token = token.access_token;
        active.expires_at = token.expires_at;
        active.keep();
        self.0.renewed.send_replace(());
        Ok(())
    }

    pub fn renewals(&self) -> tokio::sync::watch::Receiver<()> {
        self.0.renewed.subscribe()
    }

    pub async fn replaced(&self, used: &str) -> Option<Session> {
        let _guard = self.0.exclusive.lock().await;
        self.session().filter(|session| session.token != used)
    }

    pub async fn expired(&self) -> bool {
        let Some(session) = self.session() else {
            return false;
        };
        tokio::select! {
            _ = session.cancel.cancelled() => false,
            _ = self.renew_until_expired() => true,
        }
    }

    async fn renew_until_expired(&self) {
        while let Some(session) = self.session() {
            let left = (session.expires_at - Utc::now())
                .to_std()
                .unwrap_or_default()
                .saturating_sub(RENEW_BEFORE);
            if !left.is_zero() {
                tokio::time::sleep(left.min(Duration::from_secs(60))).await;
                continue;
            }
            match self.renew().await {
                Ok(()) => {}
                Err(Renewal::Expired) => return,
                Err(Renewal::Retry) => tokio::time::sleep(RENEW_RETRY).await,
            }
        }
    }
}

pub async fn request_otp(username: String, email: String) -> Result<String, String> {
    let response = Api::configured()
        .map_err(|_| "Chưa thể kết nối máy chủ.".to_string())?
        .request(Method::POST, "auth/register/otp")
        .json(&json!({"username": username, "email": email}))
        .send()
        .await
        .map_err(|_| "Không thể gửi mã. Kiểm tra kết nối và thử lại.".to_string())?;
    if !response.status().is_success() {
        return Err(accepted(response)
            .await
            .err()
            .map(|e| e.message)
            .unwrap_or_default());
    }
    let body: Value = response
        .json()
        .await
        .map_err(|_| INVALID_RESPONSE.to_string())?;
    body["challenge_id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| INVALID_RESPONSE.to_string())
}

pub async fn register(input: Registration) -> Result<Option<Profile>, String> {
    let api = Api::configured()
        .map_err(|_| "Hiện chưa thể tạo tài khoản. Vui lòng thử lại sau.".to_string())?;
    let response = api
        .request(Method::POST, "auth/register")
        .json(&input)
        .send()
        .await
        .map_err(|_| "Không thể tạo tài khoản. Kiểm tra kết nối rồi thử lại.".to_string())?;
    match response.status() {
        StatusCode::CREATED => {
            let profile = response.json().await;
            profile.map(Some).map_err(|_| INVALID_RESPONSE.into())
        }
        StatusCode::CONFLICT => Ok(None),
        StatusCode::BAD_REQUEST | StatusCode::GONE | StatusCode::TOO_MANY_REQUESTS => {
            Err(accepted(response)
                .await
                .err()
                .map(|e| e.message)
                .unwrap_or_default())
        }
        _ => Err("Không thể tạo tài khoản. Vui lòng thử lại sau.".into()),
    }
}

pub struct Refusal {
    pub code: String,
    pub message: String,
}

impl From<String> for Refusal {
    fn from(message: String) -> Self {
        Self {
            code: String::new(),
            message,
        }
    }
}

pub async fn accepted(response: reqwest::Response) -> Result<(), Refusal> {
    if response.status().is_success() {
        return Ok(());
    }
    let body: Value = response.json().await.unwrap_or(Value::Null);
    let error = &body["error"];
    Err(Refusal {
        code: error["code"].as_str().unwrap_or_default().to_owned(),
        message: error["message"]
            .as_str()
            .filter(|value| value.len() < 500)
            .unwrap_or("Máy chủ chưa xử lý được yêu cầu. Hãy thử lại sau.")
            .to_owned(),
    })
}

// RFC 7636 section 4.2. Only the challenge is sent to the browser.
struct Pkce {
    proof: String,
    challenge: String,
}

impl Pkce {
    fn s256(proof: String) -> Self {
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(proof.as_bytes()));
        Self { proof, challenge }
    }
}

struct OAuthRequest {
    state: String,
    pkce: Pkce,
    nonce: String,
}

pub fn random_secret() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    OsRng
        .try_fill_bytes(&mut bytes)
        .map_err(|_| "Không thể tạo mã bảo vệ đăng nhập. Vui lòng thử lại.".to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

impl OAuthRequest {
    async fn open_consent(&self, _api: &Api, client_id: &str, port: u16) -> Result<(), String> {
        #[cfg(feature = "qa")]
        if client_id == LOOPBACK_CLIENT {
            _api.request(Method::POST, "qa/consent")
                .json(&json!({"port": port, "state": self.state}))
                .send()
                .await
                .and_then(reqwest::Response::error_for_status)
                .map_err(|_| NETWORK_ERROR.to_string())?;
            return Ok(());
        }
        open::that_detached(self.authorization_url(client_id, port).as_str()).map_err(|_| {
            "Không thể mở trình duyệt mặc định. Kiểm tra cài đặt trình duyệt rồi thử lại."
                .to_string()
        })
    }

    fn new() -> Result<Self, String> {
        Ok(Self {
            state: random_secret()?,
            pkce: Pkce::s256(random_secret()?),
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
            .append_pair("code_challenge", &self.pkce.challenge)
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
            .collect::<Vec<&str>>()
    };
    if values("state") != [expected] {
        return None;
    }
    match (values("error").as_slice(), values("code").as_slice()) {
        ([_], []) => Some(Err(
            "Google chưa cấp quyền đăng nhập. Bạn có thể thử lại.".into()
        )),
        ([], [code]) if !code.is_empty() => Some(Ok((*code).to_owned())),
        _ => None,
    }
}

struct Callback {
    expected: String,
    sender: Mutex<Option<oneshot::Sender<Submission>>>,
}

struct Submission {
    result: Result<String, String>,
    completion: oneshot::Sender<Outcome>,
}

#[derive(Clone, Copy)]
enum Outcome {
    Success,
    Failed,
    Cancelled,
    Expired,
}

fn callback_page(status: StatusCode, outcome: Option<Outcome>) -> Response {
    let (title, message) = match outcome {
        Some(Outcome::Success) => (
            "Đăng nhập thành công",
            "SpaceLess đã xác nhận tài khoản của bạn. Quay lại ứng dụng để tiếp tục.",
        ),
        Some(Outcome::Failed) => (
            "Chưa thể đăng nhập",
            "SpaceLess chưa thể xác nhận tài khoản. Quay lại ứng dụng để xem thông báo và thử lại.",
        ),
        Some(Outcome::Cancelled) => (
            "Đã hủy đăng nhập",
            "Lần đăng nhập này đã được hủy. Bạn có thể quay lại SpaceLess để thử lại.",
        ),
        Some(Outcome::Expired) => (
            "Đã hết thời gian đăng nhập",
            "SpaceLess chưa nhận được xác nhận kịp thời. Quay lại ứng dụng để thử lại.",
        ),
        None => (
            "Liên kết không hợp lệ",
            "Liên kết này không còn hợp lệ. Hãy quay lại SpaceLess và bắt đầu đăng nhập lại.",
        ),
    };
    loopback_page(status, title, message, outcome.is_some())
}

fn callback_router(expected: String, sender: oneshot::Sender<Submission>) -> Router {
    Router::new()
        .route("/", get(receive_callback))
        .fallback(|| async { callback_page(StatusCode::NOT_FOUND, None) })
        .with_state(Arc::new(Callback {
            expected,
            sender: Mutex::new(Some(sender)),
        }))
}

async fn receive_callback(
    State(state): State<Arc<Callback>>,
    method: Method,
    uri: Uri,
) -> Response {
    if method != Method::GET {
        return callback_page(StatusCode::METHOD_NOT_ALLOWED, None);
    }
    let claimed = callback_result(&uri, &state.expected)
        .and_then(|result| Some((result, state.sender.lock().unwrap().take()?)));
    let Some((result, sender)) = claimed else {
        return callback_page(StatusCode::BAD_REQUEST, None);
    };
    let (completion, outcome) = oneshot::channel();
    if sender.send(Submission { result, completion }).is_err() {
        return callback_page(StatusCode::BAD_REQUEST, None);
    }
    let outcome = match tokio::time::timeout(Duration::from_secs(60), outcome).await {
        Ok(Ok(outcome)) => outcome,
        Ok(Err(_)) => Outcome::Failed,
        Err(_) => Outcome::Expired,
    };
    let status = match outcome {
        Outcome::Success => StatusCode::OK,
        Outcome::Failed => StatusCode::BAD_GATEWAY,
        Outcome::Cancelled => StatusCode::GONE,
        Outcome::Expired => StatusCode::GATEWAY_TIMEOUT,
    };
    callback_page(status, Some(outcome))
}

#[cfg(test)]
mod checks;
