pub mod admin;
mod agents;
mod api;
mod auth;
mod capture;
mod days;
pub mod db;
mod entries;
mod error;
mod keys;
pub mod markdown;
mod settings;
mod web;

use std::sync::Arc;

use axum::Router;
use axum::http::{HeaderName, HeaderValue, header};
use tower_http::limit::RequestBodyLimitLayer;
use tower_http::set_header::SetResponseHeaderLayer;
use tower_http::trace::{DefaultMakeSpan, DefaultOnResponse, TraceLayer};

#[derive(Clone)]
pub struct AppState {
    pub db: db::Db,
    pub clock: db::Clock,
    limiter: Arc<auth::FailureLimiter>,
    /// True only behind the Cloudflare Tunnel, where `CF-Connecting-IP` can be trusted.
    trust_forwarded: bool,
}

impl AppState {
    pub fn new(db: db::Db, trust_forwarded: bool) -> AppState {
        AppState { db, clock: db::Clock::default(), limiter: Arc::default(), trust_forwarded }
    }
}

pub fn app(state: AppState) -> Router {
    let api = api::router().layer(SetResponseHeaderLayer::overriding(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store"),
    ));

    let headers = [
        (header::CONTENT_SECURITY_POLICY, web::CSP),
        (header::STRICT_TRANSPORT_SECURITY, "max-age=31536000"),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (HeaderName::from_static("permissions-policy"), "camera=(), microphone=(), geolocation=()"),
    ];

    let mut router = Router::new()
        .nest("/api/v1", api)
        .fallback(web::serve)
        .with_state(state)
        .layer(RequestBodyLimitLayer::new(2 * 1024 * 1024))
        // The default span records method, path and version, never headers, so keys
        // can't reach the log.
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(DefaultMakeSpan::new().level(tracing::Level::INFO))
                .on_response(DefaultOnResponse::new().level(tracing::Level::INFO)),
        );
    for (name, value) in headers {
        router = router.layer(SetResponseHeaderLayer::overriding(name, HeaderValue::from_static(value)));
    }
    router
}
