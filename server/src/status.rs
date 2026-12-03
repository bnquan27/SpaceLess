use std::time::Duration;

use axum::{Json, extract::{Request, State}, http::{StatusCode, header}, middleware::Next, response::{IntoResponse, Response}};
use serde_json::json;

use crate::{ApiError, AppState};

fn maintenance() -> bool {
    std::env::var("SPACELESS_MAINTENANCE").as_deref() == Ok("1")
}

fn maintenance_error() -> ApiError {
    ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "MAINTENANCE", "Máy chủ đang bảo trì.")
}

pub async fn maintenance_guard(request: Request, next: Next) -> Response {
    if maintenance() { maintenance_error().into_response() } else { next.run(request).await }
}

pub async fn status(State(state): State<AppState>) -> Response {
    let mut response = if maintenance() {
        maintenance_error().into_response()
    } else if matches!(tokio::time::timeout(Duration::from_secs(2), sqlx::query("SELECT 1").execute(&state.pool)).await, Ok(Ok(_))) {
        Json(json!({"status": "ready"})).into_response()
    } else {
        ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "SERVICE_UNAVAILABLE", "Máy chủ đang gặp sự cố.").into_response()
    };
    response.headers_mut().insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    response
}