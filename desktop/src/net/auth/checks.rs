use super::*;
use crate::net::{api_url, block_on, client_builder};
use axum::{Json, http::HeaderMap, routing::post};
use std::sync::atomic::{AtomicUsize, Ordering};

struct Server {
    base: String,
    stop: CancellationToken,
}

impl Server {
    async fn start(router: Router) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let stop = CancellationToken::new();
        let stopped = stop.clone();
        tokio::spawn(async move {
            axum::serve(listener, router)
                .with_graceful_shutdown(stopped.cancelled_owned())
                .await
        });
        Self { base, stop }
    }

    fn api(&self) -> Api {
        Api::new(api_url(&format!("{}/api/v1", self.base)).unwrap(), None).unwrap()
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop.cancel();
    }
}

fn session(api: Api, seconds: i64) -> Session {
    Session {
        username: "an".into(),
        token: "first".into(),
        expires_at: Utc::now() + chrono::Duration::seconds(seconds),
        api,
        cancel: CancellationToken::new(),
    }
}

#[test]
fn authorization_uses_desktop_loopback_and_pkce() {
    let request = OAuthRequest {
        state: "state".into(),
        pkce: Pkce::s256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk".into()),
        nonce: "nonce".into(),
    };
    let url = request.authorization_url("desktop.apps.googleusercontent.com", 54321);
    let query: std::collections::HashMap<_, _> = url.query_pairs().collect();
    assert_eq!(query["redirect_uri"], "http://127.0.0.1:54321");
    assert_eq!(
        query["code_challenge"],
        "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
    );
    assert!(!url.as_str().contains(&request.pkce.proof));
    assert_eq!(query["code_challenge_method"], "S256");
    assert_eq!(query["state"], "state");
    assert_eq!(query["nonce"], "nonce");
    assert!(!query.contains_key("client_secret"));
}

#[test]
fn callback_requires_one_matching_state_and_one_code() {
    let result = |value: &str| callback_result(&value.parse().unwrap(), "expected");
    for value in [
        "/?code=code",
        "/?state=wrong&code=code",
        "/?state=expected&state=wrong&code=code",
        "/?state=expected&code=",
        "/?state=expected&code=a&code=b",
        "/callback?state=expected&code=code",
        "/?state=expected&code=code&error=denied",
    ] {
        assert!(result(value).is_none());
    }
    assert_eq!(
        result("/?state=expected&code=encoded%2Bcode"),
        Some(Ok("encoded+code".into()))
    );
    assert!(
        result("/?state=expected&error=access_denied")
            .unwrap()
            .is_err()
    );
}

#[test]
fn the_callback_page_waits_for_the_verified_outcome() {
    block_on(async {
        let client = client_builder().build().unwrap();
        for (outcome, status, title) in [
            (Some(Outcome::Success), 200, "Đăng nhập thành công"),
            (Some(Outcome::Failed), 502, "Chưa thể đăng nhập"),
            (Some(Outcome::Cancelled), 410, "Đã hủy đăng nhập"),
            (None, 502, "Chưa thể đăng nhập"),
        ] {
            let (sender, receiver) = oneshot::channel();
            let server = Server::start(callback_router("expected".into(), sender)).await;
            let visit = |query: &str| client.get(format!("{}/?{query}", server.base)).send();
            let head = client
                .head(format!("{}/?state=expected&code=secret", server.base))
                .send();
            assert_eq!(head.await.unwrap().status(), 405);
            let rejected = visit("state=wrong&code=secret").await.unwrap();
            assert_eq!(rejected.status(), 400);
            assert!(!rejected.text().await.unwrap().contains("secret"));
            let pending = tokio::spawn(visit("state=expected&code=secret"));
            let submission = receiver.await.unwrap();
            assert_eq!(submission.result, Ok("secret".into()));
            assert!(!pending.is_finished());
            assert_eq!(
                visit("state=expected&code=secret").await.unwrap().status(),
                400
            );
            match outcome {
                Some(outcome) => assert!(submission.completion.send(outcome).is_ok()),
                None => drop(submission.completion),
            }
            let page = pending.await.unwrap().unwrap();
            assert_eq!(page.status(), status);
            assert_eq!(page.headers()["cache-control"], "no-store");
            let page = page.text().await.unwrap();
            assert!(page.contains(title));
            assert!(page.contains("spacelessapp://auth/return"));
            assert!(!page.contains("secret"));
        }
    });
}

#[test]
fn cancelling_before_the_first_poll_does_not_steal_the_retry() {
    block_on(async {
        let auth = Auth::default();
        let google = auth.google_login();
        assert!(auth.0.inner.lock().unwrap().pending.is_some());
        assert!(auth.cancel());
        let credential = format!("{:032x}", rand::random::<u128>());
        let password = auth.password_login("fixture".into(), credential);
        assert!(auth.begin().is_err());
        assert_eq!(google.await.err().as_deref(), Some(CANCELLED));
        assert!(auth.begin().is_err());
        assert!(auth.cancel());
        let retry = auth.begin().unwrap();
        assert_eq!(password.await.err().as_deref(), Some(CANCELLED));
        assert!(auth.begin().is_err());
        drop(retry);
        assert!(auth.begin().is_ok());
    });
}

#[test]
fn cancelling_prevents_a_pending_login_from_creating_a_session() {
    block_on(async {
        let auth = Auth::default();
        let attempt = auth.begin().unwrap();
        assert!(auth.begin().is_err());
        assert!(auth.cancel());
        let retry = auth.begin().unwrap();
        let api = Api::new(api_url("https://example.com/api/v1").unwrap(), None).unwrap();
        assert!(attempt.commit(session(api.clone(), 60)).is_err());
        drop(attempt);
        assert!(auth.session().is_none());
        assert!(auth.begin().is_err());
        retry.commit(session(api, 60)).unwrap();
        assert!(auth.session().is_some());
    });
}

#[test]
fn received_tokens_are_revoked_unless_a_verified_session_is_committed() {
    block_on(async {
        let valid = json!({"username":"verified","full_name":"Verified User"});
        for (body, status, cancel, successful) in [
            (valid.clone(), 200, false, true),
            (valid, 200, true, false),
            (json!({}), 200, false, false),
            (json!({}), 401, false, false),
        ] {
            let auth = Auth::default();
            let revoked = Arc::new(AtomicUsize::new(0));
            let (during, observed) = (auth.clone(), revoked.clone());
            let status = StatusCode::from_u16(status).unwrap();
            let server = Server::start(
                Router::new()
                    .route(
                        "/token",
                        get(|| async {
                            Json(json!({
                                "access_token": "fixture",
                                "expires_at": "2030-01-01T00:00:00Z",
                            }))
                        }),
                    )
                    .route(
                        "/api/v1/users/me",
                        get(move || async move {
                            if cancel {
                                during.cancel();
                            }
                            (status, Json(body))
                        }),
                    )
                    .route(
                        "/api/v1/auth/logout",
                        post(move |headers: HeaderMap| async move {
                            assert_eq!(headers["authorization"], "Bearer fixture");
                            observed.fetch_add(1, Ordering::SeqCst);
                            StatusCode::NO_CONTENT
                        }),
                    ),
            )
            .await;
            let attempt = auth.begin().unwrap();
            let response = reqwest::get(format!("{}/token", server.base))
                .await
                .unwrap();
            let result = establish(server.api(), response, &attempt).await;
            assert_eq!(result.is_ok(), successful);
            assert_eq!(auth.session().is_some(), successful);
            assert_eq!(revoked.load(Ordering::SeqCst), usize::from(!successful));
        }
    });
}

#[test]
fn profile_confirmation_uses_only_the_current_token_of_the_original_session() {
    block_on(async {
        let calls = Arc::new(AtomicUsize::new(0));
        let observed = calls.clone();
        let server = Server::start(
            Router::new()
                .route(
                    "/api/v1/auth/refresh",
                    post(|| async {
                        Json(json!({
                            "access_token": "second",
                            "expires_at": Utc::now() + chrono::Duration::seconds(600),
                        }))
                    }),
                )
                .route(
                    "/api/v1/users/me",
                    axum::routing::patch(
                        move |headers: HeaderMap, Json(body): Json<Value>| async move {
                            observed.fetch_add(1, Ordering::SeqCst);
                            if headers["authorization"] != "Bearer second" {
                                return Err(StatusCode::UNAUTHORIZED);
                            }
                            Ok(Json(body))
                        },
                    ),
                )
                .route(
                    "/api/v1/auth/logout",
                    post(|| async { StatusCode::NO_CONTENT }),
                ),
        )
        .await;
        let auth = Auth::default();
        let original = session(server.api(), 30);
        auth.0.inner.lock().unwrap().session = Some(original.clone());
        let proof = json!({"google_exchange":{"code":"fixture"}});
        let cancel = CancellationToken::new();
        assert!(auth.renew().await.is_ok());
        let result = auth.patch_after_google(&original, &cancel, &proof).await;
        assert_eq!(result.unwrap(), proof);
        cancel.cancel();
        assert!(
            auth.patch_after_google(&original, &cancel, &proof)
                .await
                .is_err()
        );
        auth.logout().await.unwrap();
        auth.0.inner.lock().unwrap().session = Some(session(server.api(), 600));
        let retry = CancellationToken::new();
        assert!(
            auth.patch_after_google(&original, &retry, &proof)
                .await
                .is_err()
        );
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    });
}

#[test]
fn a_session_near_expiry_renews_once_then_ends_when_revoked() {
    block_on(async {
        let calls = Arc::new(AtomicUsize::new(0));
        let observed = calls.clone();
        let server = Server::start(Router::new().route(
            "/api/v1/auth/refresh",
            post(move |headers: HeaderMap| async move {
                match observed.fetch_add(1, Ordering::SeqCst) {
                    0 => {
                        assert_eq!(headers["authorization"], "Bearer first");
                        Ok(Json(json!({
                            "access_token": "second",
                            "expires_at": Utc::now() + chrono::Duration::seconds(61),
                        })))
                    }
                    _ => {
                        assert_eq!(headers["authorization"], "Bearer second");
                        Err(StatusCode::UNAUTHORIZED)
                    }
                }
            }),
        ))
        .await;
        let auth = Auth::default();
        auth.0.inner.lock().unwrap().session = Some(session(server.api(), 30));
        let watch = tokio::spawn({
            let auth = auth.clone();
            async move { auth.expired().await }
        });
        tokio::time::sleep(Duration::from_millis(400)).await;
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(auth.session().unwrap().token, "second");
        assert!(watch.await.unwrap());
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    });
}

#[test]
fn signing_out_clears_the_device_even_when_the_server_fails() {
    block_on(async {
        let server = Server::start(Router::new().route(
            "/api/v1/auth/logout",
            post(|| async { StatusCode::INTERNAL_SERVER_ERROR }),
        ))
        .await;
        for (api, message) in [
            (server.api(), "chưa xác nhận"),
            (
                Api::new(api_url("http://127.0.0.1:1/api/v1").unwrap(), None).unwrap(),
                "mất kết nối",
            ),
        ] {
            let auth = Auth::default();
            auth.0.inner.lock().unwrap().session = Some(session(api, 600));
            let watch = tokio::spawn({
                let auth = auth.clone();
                async move { auth.expired().await }
            });
            tokio::time::sleep(Duration::from_millis(20)).await;
            assert!(auth.logout().await.unwrap_err().contains(message));
            assert!(auth.session().is_none());
            assert!(!watch.await.unwrap());
            assert!(auth.logout().await.is_ok());
        }
    });
}
