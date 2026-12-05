pub mod admin;
mod agents;
mod api;
mod auth;
mod capture;
mod context;
mod observations;
mod days;
pub mod db;
mod entries;
mod error;
mod keys;
pub mod live;
pub mod markdown;
pub mod push;
pub mod scheduler;
mod settings;
mod web;

use std::sync::Arc;

use axum::Router;
use axum::http::{HeaderName, HeaderValue, header};
use tokio::sync::Notify;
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
    pub push: Arc<dyn push::PushSender>,
    scheduler_wake: Arc<Notify>,
    pub live: live::Live,
}

impl AppState {
    pub fn new(db: db::Db, trust_forwarded: bool) -> AppState {
        Self::with_push(db, trust_forwarded, Arc::new(push::WebPushSender::default()))
    }

    pub fn with_push(db: db::Db, trust_forwarded: bool, push: Arc<dyn push::PushSender>) -> AppState {
        AppState {
            db,
            clock: db::Clock::default(),
            limiter: Arc::default(),
            trust_forwarded,
            push,
            scheduler_wake: Arc::new(Notify::new()),
            live: live::Live::default(),
        }
    }

    pub fn wake_scheduler(&self) {
        self.scheduler_wake.notify_one();
    }
}

pub fn app(state: AppState) -> Router {
    let api = api::router()
        .layer(axum::middleware::from_fn_with_state(state.clone(), live::publish_writes))
        .layer(SetResponseHeaderLayer::overriding(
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
