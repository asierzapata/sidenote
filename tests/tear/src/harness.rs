//! The real Sidenote router on an in-memory database, with a clock the test moves and a
//! push sender that records what the scheduler sends. Every area's model drives one.

use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::http::{Method, Request};
use axum::Router;
use chrono::Duration;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sidenote::db::{Clock, Db};
use sidenote::push::{Delivery, PushPayload, PushSender, Subscription, VapidKeys};
use sidenote::{admin, app, scheduler, AppState};
use tear_host::Failure;
use tower::ServiceExt;

pub const T0: &str = "2026-12-03T09:00:00Z";

/// Records every push the scheduler sends, as (endpoint, entry id).
#[derive(Default)]
pub struct Pushes(pub Mutex<Vec<(String, i64)>>);

impl PushSender for Pushes {
    fn send<'a>(&'a self, sub: &'a Subscription, _: &'a VapidKeys, p: &'a PushPayload) -> Pin<Box<dyn Future<Output = Delivery> + Send + 'a>> {
        self.0.lock().unwrap().push((sub.endpoint.clone(), p.entry_id));
        Box::pin(async { Delivery::Ok })
    }
}

pub struct Api {
    rt: tokio::runtime::Runtime,
    router: Router,
    pub clock: Clock,
    pub state: AppState,
    pub owner: String,
    pub pushes: Arc<Pushes>,
}

impl Api {
    pub fn open() -> Result<Api, Failure> {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let db = Db::open_in_memory().map_err(|e| Failure::assert("open", e.to_string()))?;
        let owner = admin::init(&db).map_err(|e| Failure::assert("open", e.to_string()))?;
        let pushes = Arc::new(Pushes::default());
        let state = AppState::with_push(db, false, pushes.clone());
        let clock = state.clock.clone();
        clock.set(T0.parse().unwrap());
        let router = rt.block_on(async { app(state.clone()) });
        Ok(Api { rt, router, clock, state, owner, pushes })
    }

    /// One request; the clock moves a second first, since real requests never share an instant.
    pub fn call(&self, method: Method, path: &str, token: Option<&str>, body: Option<Value>) -> (u16, Value) {
        self.clock.set(self.clock.now() + Duration::seconds(1));
        self.raw(method, path, token, body)
    }

    /// A request without moving the clock, for reads inside checks.
    pub fn raw(&self, method: Method, path: &str, token: Option<&str>, body: Option<Value>) -> (u16, Value) {
        let mut req = Request::builder().method(method).uri(format!("/api/v1{path}"));
        if let Some(t) = token {
            req = req.header("authorization", format!("Bearer {t}"));
        }
        let req = match body {
            Some(b) => req.header("content-type", "application/json").body(Body::from(b.to_string())),
            None => req.body(Body::empty()),
        }
        .unwrap();
        let router = self.router.clone();
        self.rt.block_on(async move {
            let res = router.oneshot(req).await.unwrap();
            let status = res.status().as_u16();
            let bytes = res.into_body().collect().await.unwrap().to_bytes();
            let v = serde_json::from_slice(&bytes)
                .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
            (status, v)
        })
    }

    /// An owner read inside a check.
    pub fn get(&self, path: &str) -> Value {
        self.raw(Method::GET, path, Some(&self.owner.clone()), None).1
    }

    pub fn now(&self) -> String {
        self.clock.now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
    }

    pub fn advance(&self, minutes: i64) {
        self.clock.set(self.clock.now() + Duration::minutes(minutes));
    }

    /// One scheduler pass. Returns its report, or the error, as JSON.
    pub fn tick(&self) -> Value {
        let state = self.state.clone();
        match self.rt.block_on(async move { scheduler::tick(&state).await }) {
            Ok(r) => json!({
                "ok": true,
                "pushes_claimed": r.pushes_claimed,
                "pushes_sent": r.pushes_sent,
                "quiet_filed": r.quiet_filed,
                "quiet_cleared": r.quiet_cleared,
                "snoozes_ended": r.snoozes_ended,
            }),
            Err(e) => json!({ "ok": false, "error": format!("{e:?}") }),
        }
    }

    /// Creates an agent and returns (id, token).
    pub fn agent(&self, name: &str, body: Value) -> (i64, String) {
        let mut b = body;
        b["name"] = json!(name);
        let (st, v) = self.call(Method::POST, "/agents", Some(&self.owner.clone()), Some(b));
        assert!(st < 300, "create agent {name}: {st} {v}");
        (v["agent"]["id"].as_i64().or(v["id"].as_i64()).expect("agent id"), v["token"].as_str().expect("token").to_string())
    }
}

pub fn fail(name: &str, msg: impl Into<String>) -> Result<(), Failure> {
    Err(Failure::assert(name, msg.into()))
}

/// Fails on any 5xx: the server never answers internal error for a well-formed request.
pub fn no_500(what: &str, status: u64, body: &Value) -> Result<(), Failure> {
    if status >= 500 {
        return fail("no-500", format!("{what} answered {status}: {body}"));
    }
    Ok(())
}
