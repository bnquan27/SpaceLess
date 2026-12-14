use axum::{
    http::{StatusCode, header},
    response::{Html, IntoResponse, Response},
};

const PAGE: &str = include_str!("return.html");

pub fn loopback_page(status: StatusCode, title: &str, message: &str, action: bool) -> Response {
    let page = PAGE
        .replace("{{TITLE}}", title)
        .replace("{{MESSAGE}}", message)
        .replace(
            "{{ACTION}}",
            if action {
                r#"<a href="spacelessapp://auth/return">Mở SpaceLess</a>"#
            } else {
                ""
            },
        );
    (
        status,
        [
            (header::CACHE_CONTROL, "no-store"),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
            ),
            (header::REFERRER_POLICY, "no-referrer"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        Html(page),
    )
        .into_response()
}
