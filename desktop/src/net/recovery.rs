use std::{
    net::Ipv4Addr,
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
use serde::Serialize;
use serde_json::{Value, json};
use tokio::{
    net::TcpListener,
    sync::{Notify, mpsc::UnboundedSender},
};
use tokio_util::sync::CancellationToken;

use super::{
    Api, NETWORK_ERROR,
    auth::{Auth, Refusal, accepted, random_secret},
    links::{Link, valid_token},
    page::loopback_page,
};

const RETURN_WINDOW: Duration = Duration::from_secs(15 * 60);

#[derive(Clone, Serialize)]
struct DesktopReturn {
    port: u16,
    state: String,
}

struct ActiveReturn {
    info: DesktopReturn,
    extend: Arc<Notify>,
    stop: CancellationToken,
}

#[derive(Clone)]
pub struct Recovery {
    links: UnboundedSender<Link>,
    active: Arc<Mutex<Option<ActiveReturn>>>,
}

struct Expected {
    links: UnboundedSender<Link>,
    state: String,
    stop: CancellationToken,
}

fn return_token(uri: &Uri, expected: &str) -> Option<String> {
    let query = uri.query()?;
    if uri.path() != "/reset" || query.len() > 512 {
        return None;
    }
    let mut pairs: Vec<(String, String)> = url::form_urlencoded::parse(query.as_bytes())
        .into_owned()
        .collect();
    pairs.sort();
    match pairs.as_slice() {
        [(state_key, state), (token_key, token)]
            if state_key == "state"
                && token_key == "token"
                && state == expected
                && valid_token(token) =>
        {
            Some(token.clone())
        }
        _ => None,
    }
}

fn return_page(received: bool) -> Response {
    if received {
        loopback_page(
            StatusCode::OK,
            "Tiếp tục trong SpaceLess",
            "Đặt mật khẩu mới trong cửa sổ SpaceLess đã yêu cầu email. Nếu chưa thấy cửa sổ, hãy nhấn Alt+Tab để chuyển sang SpaceLess.",
            false,
        )
    } else {
        loopback_page(
            StatusCode::BAD_REQUEST,
            "Liên kết không hợp lệ",
            "Liên kết này không dùng được trên máy này nữa. Hãy yêu cầu email khôi phục mới trong SpaceLess.",
            false,
        )
    }
}

async fn receive_return(State(state): State<Arc<Expected>>, uri: Uri) -> Response {
    let received = return_token(&uri, &state.state)
        .is_some_and(|token| state.links.send(Link::Reset(token)).is_ok());
    if received {
        state.stop.cancel();
    }
    return_page(received)
}

fn forgot_body(email: &str, desktop_return: Option<&DesktopReturn>) -> Value {
    match desktop_return {
        Some(desktop_return) => json!({"email": email, "desktop_return": desktop_return}),
        None => json!({"email": email}),
    }
}

impl Recovery {
    pub fn new(links: UnboundedSender<Link>) -> Self {
        Self {
            links,
            active: Default::default(),
        }
    }

    async fn listen(&self) -> Option<DesktopReturn> {
        if let Some(active) = self.active.lock().ok()?.as_ref()
            && !active.stop.is_cancelled()
        {
            active.extend.notify_one();
            return Some(active.info.clone());
        }
        let state = random_secret().ok()?;
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.ok()?;
        let info = DesktopReturn {
            port: listener.local_addr().ok()?.port(),
            state: state.clone(),
        };
        let (stop, extend) = (CancellationToken::new(), Arc::new(Notify::new()));
        let router = Router::new()
            .route("/reset", get(receive_return))
            .fallback(|| async { return_page(false) })
            .with_state(Arc::new(Expected {
                links: self.links.clone(),
                state,
                stop: stop.clone(),
            }));
        let (timer_stop, timer_extend) = (stop.clone(), extend.clone());
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = timer_stop.cancelled() => break,
                    _ = timer_extend.notified() => continue,
                    _ = tokio::time::sleep(RETURN_WINDOW) => { timer_stop.cancel(); break; }
                }
            }
        });
        let serve_stop = stop.clone();
        tokio::spawn(async move {
            let _ = axum::serve(listener, router)
                .with_graceful_shutdown(serve_stop.cancelled_owned())
                .await;
        });
        let replaced = self.active.lock().ok()?.replace(ActiveReturn {
            info: info.clone(),
            extend,
            stop,
        });
        if let Some(old) = replaced {
            old.stop.cancel();
        }
        Some(info)
    }

    pub async fn forgot(&self, email: String) -> Result<(), String> {
        let api = Api::configured()?;
        let desktop_return = self.listen().await;
        let response = api
            .request(Method::POST, "auth/forgot-password")
            .json(&forgot_body(&email, desktop_return.as_ref()))
            .send()
            .await
            .map_err(|_| NETWORK_ERROR.to_string())?;
        accepted(response).await.map_err(|refusal| refusal.message)
    }
}

pub const UNCERTAIN: &str = "UNCERTAIN";

fn unanswered(error: reqwest::Error) -> Refusal {
    if error.is_connect() {
        return NETWORK_ERROR.to_string().into();
    }
    Refusal {
        code: UNCERTAIN.into(),
        message:
            "Mật khẩu có thể đã được đổi. Hãy thử đăng nhập bằng mật khẩu mới trước khi đổi lại."
                .into(),
    }
}

pub async fn reset(token: String, new_password: String) -> Result<(), Refusal> {
    let response = Api::configured()?
        .request(Method::POST, "auth/reset-password")
        .json(&json!({"token": token, "new_password": new_password}))
        .send()
        .await
        .map_err(unanswered)?;
    accepted(response).await
}

pub async fn change(auth: Auth, current: String, new_password: String) -> Result<(), Refusal> {
    let session = auth
        .session()
        .ok_or_else(|| "Phiên đã kết thúc. Hãy đăng nhập lại.".to_string())?;
    let response = session
        .api
        .request(Method::POST, "auth/change-password")
        .bearer_auth(&session.token)
        .json(&json!({"current_password": current, "new_password": new_password}))
        .send()
        .await
        .map_err(unanswered)?;
    accepted(response).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback_return_requires_the_expected_state_and_one_hex_token() {
        let token = "ab".repeat(32);
        let uri = |query: &str| format!("/reset?{query}").parse::<Uri>().unwrap();
        for query in [
            format!("state=s3cret&token={token}"),
            format!("token={token}&state=s3cret"),
        ] {
            assert_eq!(return_token(&uri(&query), "s3cret"), Some(token.clone()));
        }
        for query in [
            format!("state=wrong&token={token}"),
            format!("state=s3cret&token={}", "g".repeat(64)),
            format!("state=s3cret&token={token}&token={token}"),
            format!("state=s3cret&state=s3cret&token={token}"),
            format!("state=s3cret&token={token}&extra=1"),
            "state=s3cret".into(),
        ] {
            assert_eq!(return_token(&uri(&query), "s3cret"), None, "{query}");
        }
        let other = format!("/other?state=s3cret&token={token}")
            .parse()
            .unwrap();
        assert_eq!(return_token(&other, "s3cret"), None);
    }

    #[test]
    fn the_return_port_accepts_one_matching_link_then_closes() {
        crate::net::block_on(async {
            let (sender, mut links) = tokio::sync::mpsc::unbounded_channel();
            let recovery = Recovery::new(sender);
            let info = recovery.listen().await.unwrap();
            assert_eq!(recovery.listen().await.unwrap().port, info.port);
            let token = "ab".repeat(32);
            let visit = |state: &str| {
                reqwest::get(format!(
                    "http://127.0.0.1:{}/reset?state={state}&token={token}",
                    info.port
                ))
            };
            assert_eq!(
                visit("wrong").await.unwrap().status(),
                StatusCode::BAD_REQUEST
            );
            assert!(links.try_recv().is_err());
            let page = visit(&info.state).await.unwrap();
            assert_eq!(page.status(), StatusCode::OK);
            assert!(!page.text().await.unwrap().contains(&token));
            assert_eq!(links.recv().await, Some(Link::Reset(token.clone())));
            tokio::time::sleep(Duration::from_millis(200)).await;
            assert!(visit(&info.state).await.is_err());
            assert_ne!(recovery.listen().await.unwrap().state, info.state);
        });
    }

    #[test]
    fn forgot_body_adds_the_desktop_return_only_when_listening() {
        assert_eq!(forgot_body("a@b.c", None), json!({"email":"a@b.c"}));
        let desktop_return = DesktopReturn {
            port: 50123,
            state: "s".into(),
        };
        assert_eq!(
            forgot_body("a@b.c", Some(&desktop_return)),
            json!({"email":"a@b.c","desktop_return":{"port":50123,"state":"s"}})
        );
    }
}
