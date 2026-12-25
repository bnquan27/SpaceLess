use std::{
    path::PathBuf,
    time::{Duration, Instant},
};

use axum::http::{Method, StatusCode};
use futures_util::{SinkExt, StreamExt};
use reqwest::header::HeaderValue;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tokio::sync::mpsc::UnboundedSender;
use tokio_tungstenite::{
    connect_async,
    tungstenite::{Error, Message, client::IntoClientRequest},
};
use url::Url;

use super::{
    Api, INVALID_RESPONSE, NETWORK_ERROR, STAGING_HEADER,
    auth::{Auth, Session},
    files::{self, Attached, Destination},
};
use crate::model::{Event, Id, Presence};

const LIVING_HOST: &str = match (option_env!("SPACELESS_LIVING_V11"), option_env!("SPACELESS_LIVING_V108")) {
    _ if option_env!("SPACELESS_LIVING_FEEDBACK").is_some() => "spaceless-staging-living-v11-feedback.whgaming200.workers.dev",
    _ if option_env!("SPACELESS_LIVING_CONTEXT").is_some() => "spaceless-staging-living-v11-context.whgaming200.workers.dev",
    (Some(_), _) => "spaceless-staging-living-v11.whgaming200.workers.dev",
    (_, Some(_)) => "spaceless-staging-living-v108.whgaming200.workers.dev",
    _ => "spaceless-staging-living.whgaming200.workers.dev",
};
const MAX_FILE: usize = 25_000_000;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Fault {
    pub status: u16,
    pub message: String,
}

impl Fault {
    pub fn new(status: u16, message: &str) -> Self {
        Self {
            status,
            message: message.into(),
        }
    }
    pub fn network() -> Self {
        Self::new(0, NETWORK_ERROR)
    }
    fn invalid() -> Self {
        Self::new(502, INVALID_RESPONSE)
    }
    fn expired() -> Self {
        Self::new(401, "Phiên đã kết thúc. Vui lòng đăng nhập lại.")
    }
}

#[derive(Debug)]
pub enum Frame {
    Open,
    Closed { unauthorized: bool },
    Event(Event),
    Presence(Id, Presence),
    Latency(Option<u64>),
}

async fn checked(response: reqwest::Response) -> Result<reqwest::Response, Fault> {
    if response.status().is_success() {
        return Ok(response);
    }
    let status = response.status().as_u16();
    let body: Value = response.json().await.unwrap_or_default();
    Err(Fault::new(
        status,
        body["error"]["message"]
            .as_str()
            .filter(|message| message.len() < 500)
            .unwrap_or("Máy chủ chưa xử lý được yêu cầu."),
    ))
}

async fn parsed<T: DeserializeOwned>(response: reqwest::Response) -> Result<T, Fault> {
    let response = checked(response).await?;
    if response.status() == StatusCode::NO_CONTENT {
        return serde_json::from_value(Value::Null).map_err(|_| Fault::invalid());
    }
    response.json().await.map_err(|_| Fault::invalid())
}

pub(super) async fn attempt<T: DeserializeOwned>(
    session: Session,
    method: Method,
    path: &str,
    body: Option<&Value>,
) -> Result<T, Fault> {
    let mut request = session
        .api
        .request(method, path)
        .bearer_auth(&session.token);
    if let Some(body) = body {
        request = request.json(body);
    }
    session
        .until_cancelled(async {
            parsed(request.send().await.map_err(|_| Fault::network())?).await
        })
        .await
}

fn file_url(url: &Url) -> bool {
    (url.scheme() == "https"
        || (url.scheme() == "http" && matches!(url.host_str(), Some("127.0.0.1" | "localhost"))))
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
}

impl Session {
    async fn until_cancelled<T>(
        &self,
        work: impl Future<Output = Result<T, Fault>>,
    ) -> Result<T, Fault> {
        tokio::select! {
            _ = self.cancel.cancelled() => Err(Fault::expired()),
            result = work => result,
        }
    }
}

impl Auth {
    pub async fn watch_living(&self, room: Id, tx: tokio::sync::watch::Sender<Option<Value>>) {
        let mut renew = self.renewals();
        let mut delay = 1;
        loop {
            let Some(session) = self.session() else {
                return;
            };
            if session.api.base.as_str() != super::STAGING_API_URL {
                return;
            }
            tokio::select! {
                _ = tx.closed() => return,
                _ = session.cancel.cancelled() => return,
                _ = renew.changed() => continue,
                _ = living_stream(&session, room, &tx, &mut delay) => {}
            }
            if tx.send(None).is_err() {
                return;
            }
            tokio::select! {
                _ = tx.closed() => return,
                _ = session.cancel.cancelled() => return,
                _ = renew.changed() => delay=1,
                _ = tokio::time::sleep(Duration::from_secs(delay)) => delay=(delay*2).min(30)
            }
        }
    }

    pub async fn living(
        &self,
        room: Id,
        op: &'static str,
        source: Option<Id>,
        body: Option<Value>,
    ) -> Result<Value, Fault> {
        let session = self.session().ok_or_else(Fault::expired)?;
        if session.api.base.as_str() != super::STAGING_API_URL {
            return Err(Fault::invalid());
        }
        let suffix = source.map(|id| format!("/{id}")).unwrap_or_default();
        let url = format!("https://{LIVING_HOST}/rooms/{room}/{op}{suffix}");
        let request = session
            .api
            .client
            .post(url)
            .bearer_auth(&session.token)
            .timeout(Duration::from_secs(if op == "predict" && option_env!("SPACELESS_LIVING_FEEDBACK").is_some() {
                125
            } else {
                18
            }));
        let request = if let Some(body) = body {
            request.json(&body)
        } else {
            request
        };
        session
            .until_cancelled(async {
                parsed(request.send().await.map_err(|_| Fault::network())?).await
            })
            .await
    }

    pub async fn call<T: DeserializeOwned>(
        &self,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<T, Fault> {
        let session = self.session().ok_or_else(Fault::expired)?;
        let used = session.token.clone();
        let result = attempt(session, method.clone(), path, body.as_ref()).await;
        match result {
            Err(Fault { status: 401, .. }) => match self.replaced(&used).await {
                Some(session) => attempt(session, method, path, body.as_ref()).await,
                None => result,
            },
            result => result,
        }
    }

    pub async fn google_profile(
        &self,
        mut body: Value,
        cancel: tokio_util::sync::CancellationToken,
    ) -> Result<Value, Fault> {
        let session = self.session().ok_or_else(Fault::expired)?;
        let api = session.api.clone();
        let mut failure = None;
        let result = Self::google_flow(&api, &cancel, async |proof| {
            body["google_exchange"] = proof;
            self.patch_after_google(&session, &cancel, &body)
                .await
                .map_err(|fault| {
                    failure = Some(fault);
                    String::new()
                })
        })
        .await;
        result.map_err(|message| failure.unwrap_or_else(|| Fault::new(400, &message)))
    }

    pub async fn upload_icon(
        &self,
        channel: Id,
        name: &str,
        mime: &str,
        bytes: Vec<u8>,
    ) -> Result<Id, Fault> {
        let grant: Value = self
            .call(
                Method::POST,
                &format!("channels/{channel}/images/uploads/presign"),
                Some(json!({"file_name": name, "mime_type": mime,
                    "file_size_bytes": bytes.len(), "purpose": "ICON"})),
            )
            .await?;
        self.put(&grant, bytes).await?;
        serde_json::from_value(grant["upload_id"].clone()).map_err(|_| Fault::invalid())
    }

    pub async fn upload_face(&self, name: &str, mime: &str, bytes: Vec<u8>) -> Result<Id, Fault> {
        let grant: Value = self
            .call(
                Method::POST,
                "users/me/avatar/uploads/presign",
                Some(json!({"file_name": name, "mime_type": mime,
                    "file_size_bytes": bytes.len()})),
            )
            .await?;
        self.put(&grant, bytes).await?;
        serde_json::from_value(grant["upload_id"].clone()).map_err(|_| Fault::invalid())
    }

    pub async fn upload(&self, room: Id, file: &Attached) -> Result<Id, Fault> {
        let bytes = tokio::fs::read(&file.path)
            .await
            .map_err(|_| Fault::new(422, "Không đọc được tệp. Hãy chọn lại."))?;
        let grant: Value = self
            .call(
                Method::POST,
                &format!("rooms/{room}/uploads/presign"),
                Some(json!({"file_name": file.name, "mime_type": file.mime,
                    "file_size_bytes": bytes.len()})),
            )
            .await?;
        self.put(&grant, bytes).await?;
        serde_json::from_value(grant["upload_id"].clone()).map_err(|_| Fault::invalid())
    }

    pub async fn save(&self, attachment: Id, place: Destination) -> Result<PathBuf, Fault> {
        let grant: Value = self
            .call(Method::GET, &format!("attachments/{attachment}/url"), None)
            .await?;
        let bytes = self
            .download(grant["url"].as_str().unwrap_or_default())
            .await?;
        files::store(place, bytes)
            .await
            .map_err(|_| Fault::new(422, "Không lưu được tệp vào vị trí này."))
    }

    async fn put(&self, grant: &Value, bytes: Vec<u8>) -> Result<(), Fault> {
        let session = self.session().ok_or_else(Fault::expired)?;
        let url = grant["put_url"]
            .as_str()
            .and_then(|url| Url::parse(url).ok())
            .filter(file_url)
            .ok_or_else(Fault::invalid)?;
        let mut request = session
            .api
            .client
            .put(url)
            .timeout(Duration::from_secs(120));
        for (name, value) in grant["required_headers"]
            .as_object()
            .ok_or_else(Fault::invalid)?
        {
            if matches!(
                name.to_ascii_lowercase().as_str(),
                "authorization" | "cookie" | STAGING_HEADER
            ) {
                return Err(Fault::invalid());
            }
            request = request.header(name, value.as_str().ok_or_else(Fault::invalid)?);
        }
        session
            .until_cancelled(async {
                let response = request
                    .body(bytes)
                    .send()
                    .await
                    .map_err(|_| Fault::network())?;
                if response.status().is_success() {
                    return Ok(());
                }
                Err(Fault::new(
                    response.status().as_u16(),
                    "Chưa gửi được tệp. Hãy thử lại.",
                ))
            })
            .await
    }

    pub async fn link_media(&self, url: String) -> Result<(Vec<u8>, &'static str), Fault> {
        let session = self.session().ok_or_else(Fault::expired)?;
        let request = session
            .api
            .request(Method::POST, "link-previews")
            .bearer_auth(&session.token)
            .json(&json!({"media":true,"url":url}))
            .timeout(Duration::from_secs(30));
        session
            .until_cancelled(async {
                let mut response =
                    checked(request.send().await.map_err(|_| Fault::network())?).await?;
                let (_, mime) = super::files::media(
                    response
                        .headers()
                        .get("content-type")
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or_default(),
                )
                .ok_or_else(Fault::invalid)?;
                let mut bytes = Vec::new();
                while let Some(chunk) = response.chunk().await.map_err(|_| Fault::network())? {
                    if bytes.len() + chunk.len() > MAX_FILE {
                        return Err(Fault::invalid());
                    }
                    bytes.extend_from_slice(&chunk)
                }
                Ok((bytes, mime))
            })
            .await
    }
    pub async fn image(&self, path: &str) -> Result<Vec<u8>, Fault> {
        let route = path.strip_prefix("/api/v1/").unwrap_or(path);
        let grant: Value = self.call(Method::GET, route, None).await?;
        self.download(grant["url"].as_str().unwrap_or_default())
            .await
    }

    async fn download(&self, path: &str) -> Result<Vec<u8>, Fault> {
        let session = self.session().ok_or_else(Fault::expired)?;
        let request = download_request(&session.api, path)?.bearer_auth(&session.token);
        session
            .until_cancelled(async {
                let response = request.send().await.map_err(|_| Fault::network())?;
                let mut response = checked(response).await?;
                let mut bytes = Vec::new();
                while let Some(chunk) = response.chunk().await.map_err(|_| Fault::network())? {
                    if bytes.len() + chunk.len() > MAX_FILE {
                        return Err(Fault::invalid());
                    }
                    bytes.extend_from_slice(&chunk);
                }
                Ok(bytes)
            })
            .await
    }

    pub async fn socket(&self, frames: UnboundedSender<Frame>) {
        let Some(session) = self.session() else {
            let _ = frames.send(Frame::Closed { unauthorized: true });
            return;
        };
        tokio::select! {
            _ = session.cancel.cancelled() => {}
            unauthorized = listen(&session, &frames) => {
                let _ = frames.send(Frame::Closed { unauthorized });
            }
        }
    }
}

fn download_request(api: &Api, path: &str) -> Result<reqwest::RequestBuilder, Fault> {
    let url = api.base.join(path).map_err(|_| Fault::invalid())?;
    let same_api = url.origin() == api.base.origin();
    let gateway = option_env!("SPACELESS_FILE_URL")
        .or((api.base.scheme() == "http").then_some("http://127.0.0.1:8081"))
        .filter(|_| api.staging_gate.is_none())
        .and_then(|base| Url::parse(base).ok())
        .is_some_and(|base| file_url(&base) && base.origin() == url.origin());
    if !file_url(&url) || !(same_api || gateway) || !url.path().starts_with("/files/") {
        return Err(Fault::new(400, "Địa chỉ tải tệp chưa được cấu hình."));
    }
    let request = api.client.get(url).timeout(Duration::from_secs(30));
    Ok(match &api.staging_gate {
        Some(gate) if same_api => request.header(STAGING_HEADER, gate.clone()),
        _ => request,
    })
}

async fn living_stream(
    session: &Session,
    room: Id,
    tx: &tokio::sync::watch::Sender<Option<Value>>,
    retry: &mut u64,
) -> Option<()> {
    let url = format!("wss://{LIVING_HOST}/rooms/{room}/stream");
    let mut request = url.into_client_request().ok()?;
    let authorization = format!("Bearer {}", session.token);
    let mut bearer = HeaderValue::try_from(&authorization).ok()?;
    bearer.set_sensitive(true);
    request.headers_mut().insert("authorization", bearer);
    let (mut socket, _) = tokio::time::timeout(Duration::from_secs(12), connect_async(request))
        .await
        .ok()?
        .ok()?;
    let mut heartbeat = tokio::time::interval(Duration::from_secs(30));
    heartbeat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    heartbeat.tick().await;
    let mut awaiting_pong = false;
    let mut requested = Some(Instant::now());
    let mut version = 0;
    let mut latest = 0;
    loop {
        let message = tokio::select! {
            _=heartbeat.tick()=>{
                if awaiting_pong||requested.is_some_and(|t|t.elapsed()>=Duration::from_secs(25)){return None}
                awaiting_pong=true;
                tokio::time::timeout(Duration::from_secs(5),socket.send(Message::Ping(Default::default()))).await.ok()?.ok()?;
                continue
            }
            frame=socket.next()=>frame?.ok()?,
        };
        match message {
            Message::Text(text) => {
                let mut frame: Value = serde_json::from_str(&text).ok()?;
                if let Some(change) = frame["changed"].as_u64() {
                    latest = latest.max(change);
                } else {
                    let state = frame["state"].take();
                    version = state["version"].as_u64()?;
                    tx.send(Some(state)).ok()?;
                    *retry = 1;
                    requested = None;
                }
                if requested.is_none() && latest > version {
                    requested = Some(Instant::now());
                    let request = Message::Text(authorization.clone().into());
                    tokio::time::timeout(Duration::from_secs(5), socket.send(request))
                        .await
                        .ok()?
                        .ok()?;
                }
            }
            Message::Pong(_) => awaiting_pong = false,
            Message::Ping(_) => socket.flush().await.ok()?,
            Message::Close(_) => return None,
            _ => {}
        }
    }
}

async fn listen(session: &Session, frames: &UnboundedSender<Frame>) -> bool {
    let mut url = session.api.base.join("ws").unwrap();
    let scheme = if url.scheme() == "https" { "wss" } else { "ws" };
    url.set_scheme(scheme).unwrap();
    let Ok(mut request) = url.as_str().into_client_request() else {
        return false;
    };
    let Ok(mut bearer) = HeaderValue::try_from(format!("Bearer {}", session.token)) else {
        return true;
    };
    bearer.set_sensitive(true);
    request.headers_mut().insert("authorization", bearer);
    if let Some(gate) = &session.api.staging_gate {
        request.headers_mut().insert(STAGING_HEADER, gate.clone());
    }
    let connected = tokio::time::timeout(Duration::from_secs(12), connect_async(request)).await;
    let mut socket = match connected {
        Ok(Ok((socket, _))) => socket,
        Ok(Err(Error::Http(response))) => return response.status() == StatusCode::UNAUTHORIZED,
        _ => return false,
    };
    if frames.send(Frame::Open).is_err() {
        return false;
    }
    let mut tick = tokio::time::interval(Duration::from_secs(5));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut counter = 0u64;
    let mut pending: Option<([u8; 8], Instant)> = None;
    loop {
        let message = tokio::select! {
            _ = tick.tick() => {
                if let Some((_, sent)) = pending {
                    let _ = frames.send(Frame::Latency(None));
                    if sent.elapsed() >= Duration::from_secs(10) {
                        return false;
                    }
                    continue;
                }
                counter += 1;
                let payload = counter.to_be_bytes();
                pending = Some((payload, Instant::now()));
                let ping = socket.send(Message::Ping(payload.to_vec().into()));
                if !matches!(tokio::time::timeout(Duration::from_secs(5), ping).await, Ok(Ok(()))) {
                    return false;
                }
                continue;
            }
            message = socket.next() => message,
        };
        let next = match message {
            Some(Ok(Message::Text(text))) => frame(&text),
            Some(Ok(Message::Ping(_))) => {
                if socket.flush().await.is_err() {
                    return false;
                }
                None
            }
            Some(Ok(Message::Pong(payload))) => pending
                .take_if(|(expected, _)| payload.as_ref() == expected)
                .map(|(_, sent)| Frame::Latency(Some(sent.elapsed().as_millis() as u64))),
            Some(Ok(Message::Close(_)) | Err(_)) | None => return false,
            Some(Ok(_)) => None,
        };
        if next.is_some_and(|frame| frames.send(frame).is_err()) {
            return false;
        }
    }
}

fn frame(text: &str) -> Option<Frame> {
    let value: Value = serde_json::from_str(text).ok()?;
    if value["type"] == "PRESENCE_UPDATE" {
        let data = &value["data"];
        return Some(Frame::Presence(
            serde_json::from_value(data["user_id"].clone()).ok()?,
            serde_json::from_value(data.clone()).ok()?,
        ));
    }
    serde_json::from_value(value).ok().map(Frame::Event)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::{api_url, block_on};

    #[test]
    fn frames_separate_presence_from_events() {
        let presence =
            r#"{"type":"PRESENCE_UPDATE","data":{"user_id":"4","online":true,"version":"9"}}"#;
        assert!(matches!(
            frame(presence),
            Some(Frame::Presence(
                Id(4),
                Presence {
                    online: true,
                    version: Id(9)
                }
            ))
        ));
        let event =
            r#"{"event_id":"1","type":"ROOM_CREATE","stream":"room:2","revision":"3","data":{}}"#;
        assert!(matches!(frame(event), Some(Frame::Event(event)) if event.revision == Id(3)));
        assert!(frame(r#"{"type":"ROOM_CREATE","stream":"room:2","revision":"x"}"#).is_none());
    }

    #[test]
    fn downloads_stay_on_the_configured_hosts() {
        block_on(async {
            let api = Api::new(api_url("http://127.0.0.1:55784/api/v1").unwrap(), None).unwrap();
            for (path, allowed) in [
                ("/files/5?token=a", true),
                ("http://127.0.0.1:55784/files/5", true),
                ("http://127.0.0.1:8081/files/5", true),
                ("https://example.com/files/5", false),
                ("/api/v1/users/me", false),
                ("http://user@127.0.0.1:55784/files/5", false),
            ] {
                assert_eq!(download_request(&api, path).is_ok(), allowed, "{path}");
            }
        });
    }
}
