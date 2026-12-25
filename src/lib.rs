pub mod admin;
mod activity;
mod agents;
mod api;
pub mod attachments;
mod auth;
mod capture;
mod context;
mod observations;
mod days;
pub mod db;
mod destinations;
mod entries;
mod error;
mod keys;
pub mod live;
pub mod markdown;
mod mcp;
mod oauth;
pub mod printer;
pub mod push;
pub mod scheduler;
mod settings;
mod ticket;
mod web;

use std::path::PathBuf;
use std::sync::Arc;

use axum::Router;
use axum::routing::{get, post};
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
    register_limiter: Arc<auth::RequestLimiter>,
    token_limiter: Arc<auth::RequestLimiter>,
    /// True only behind the Cloudflare Tunnel, where `CF-Connecting-IP` can be trusted.
    pub(crate) trust_forwarded: bool,
    pub push: Arc<dyn push::PushSender>,
    pub printer: printer::Client,
    pub scheduler_wake: Arc<Notify>,
    /// Wakes the printer's own loop, so a computer that's off never holds up a push.
    pub(crate) printer_wake: Arc<Notify>,
    pub live: live::Live,
    pub data_dir: Option<PathBuf>,
    pub files_dir: PathBuf,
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
            register_limiter: Arc::new(auth::RequestLimiter::new(20, std::time::Duration::from_secs(3600))),
            token_limiter: Arc::new(auth::RequestLimiter::new(60, std::time::Duration::from_secs(60))),
            trust_forwarded,
            push,
            printer: printer::Client::new(None).expect("a client without a proxy builds"),
            scheduler_wake: Arc::new(Notify::new()),
            printer_wake: Arc::new(Notify::new()),
            live: live::Live::default(),
            data_dir: None,
            files_dir: std::env::temp_dir().join("sidenote-files"),
        }
    }

    pub fn with_data_dir(mut self, data_dir: PathBuf) -> Self {
        self.files_dir = data_dir.join("files");
        self.data_dir = Some(data_dir);
        self
    }

    pub fn with_printer(mut self, printer: printer::Client) -> Self {
        self.printer = printer;
        self
    }

    pub fn with_files_dir(mut self, files_dir: PathBuf) -> AppState {
        self.files_dir = files_dir;
        self
    }

    pub fn wake_scheduler(&self) {
        self.scheduler_wake.notify_one();
    }
}

pub fn app(state: AppState) -> Router {
    let api: Router = api::router()
        .layer(axum::middleware::from_fn_with_state(state.clone(), live::publish_writes))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store"),
        ))
        .with_state(state.clone());

    // What chat apps reach from their own servers or, for some clients, from a browser:
    // the MCP endpoint, OAuth discovery, registration and tokens. Nothing here reads a
    // cookie, so any origin may call it. The consent page is the web app's /oauth/authorize.
    let cors = tower_http::cors::CorsLayer::new()
        .allow_origin(tower_http::cors::Any)
        .allow_methods(tower_http::cors::Any)
        .allow_headers(tower_http::cors::Any)
        .expose_headers([header::WWW_AUTHENTICATE, HeaderName::from_static("mcp-session-id")]);
    let connect = Router::new()
        .route("/.well-known/oauth-protected-resource", get(oauth::protected_resource))
        .route("/.well-known/oauth-protected-resource/mcp", get(oauth::protected_resource))
        .route("/.well-known/oauth-authorization-server", get(oauth::authorization_server))
        .route("/.well-known/openid-configuration", get(oauth::authorization_server))
        .route("/oauth/register", post(oauth::register))
        .route("/oauth/token", post(oauth::token))
        .with_state(state.clone())
        .merge(mcp::router(api.clone(), state.trust_forwarded))
        .layer(cors);

    let headers = [
        (header::CONTENT_SECURITY_POLICY, web::CSP),
        (header::STRICT_TRANSPORT_SECURITY, "max-age=31536000"),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (HeaderName::from_static("permissions-policy"), "camera=(), microphone=(), geolocation=()"),
    ];

    let mut router = Router::new()
        .nest_service("/api/v1", api)
        .merge(connect)
        .fallback(web::serve)
        .layer(RequestBodyLimitLayer::new(attachments::MAX_ATTACHMENT_BYTES))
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
