//! Integration tests: real router, real SQLite (in memory), real HTTP requests. Only the
//! clock is controlled, so a snooze can end.

use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use chrono::{DateTime, Duration, Utc};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sidenote::db::{Clock, Db};
use sidenote::live::{Change, Topic};
use sidenote::push::{Delivery, Level, PushPayload, PushSender, Subscription, VapidKeys};
use sidenote::scheduler::{self, TickReport};
use sidenote::{AppState, admin, app};
use tower::ServiceExt;

const T0: &str = "2026-12-03T09:00:00Z";
const VALID_P256DH: &str = "BLn9b-VR0ca83knDNZ32dCHGyjJp-1riX9ZTN40MqV8K_LpQmLqxC_DoHvqvFXO_nGdAB4W9dogZb_sM-uV4JbY";
const VALID_AUTH: &str = "_ordMnz7uTCmrpBTeUV4Bw";

#[derive(Default)]
struct FakePush {
    sent: Mutex<Vec<(String, PushPayload)>>,
    gone: Mutex<Vec<String>>,
    /// Endpoints whose pushes fail transiently until cleared.
    flaky: Mutex<Vec<String>>,
}

impl FakePush {
    fn take(&self) -> Vec<(String, PushPayload)> {
        std::mem::take(&mut *self.sent.lock().unwrap())
    }

    fn set_flaky(&self, endpoint: &str, flaky: bool) {
        let mut list = self.flaky.lock().unwrap();
        list.retain(|e| e != endpoint);
        if flaky {
            list.push(endpoint.to_string());
        }
    }

    fn mark_gone(&self, endpoint: &str) {
        self.gone.lock().unwrap().push(endpoint.to_string());
    }
}

impl PushSender for FakePush {
    fn send<'a>(
        &'a self,
        sub: &'a Subscription,
        _vapid: &'a VapidKeys,
        payload: &'a PushPayload,
    ) -> Pin<Box<dyn Future<Output = Delivery> + Send + 'a>> {
        Box::pin(async move {
            if self.gone.lock().unwrap().iter().any(|e| e == &sub.endpoint) {
                return Delivery::Gone;
            }
            if self.flaky.lock().unwrap().iter().any(|e| e == &sub.endpoint) {
                return Delivery::Failed("503".into());
            }
            self.sent.lock().unwrap().push((sub.endpoint.clone(), payload.clone()));
            Delivery::Ok
        })
    }
}

struct Harness {
    app: Router,
    state: AppState,
    db: Db,
    clock: Clock,
    push: Arc<FakePush>,
    owner: String,
    _files_dir: tempfile::TempDir,
}

impl Harness {
    fn new() -> Harness {
        Self::with_trust(false)
    }

    /// Served behind the tunnel, which sets the forwarded headers.
    fn behind_tunnel() -> Harness {
        Self::with_trust(true)
    }

    fn with_trust(trust_forwarded: bool) -> Harness {
        let db = Db::open_in_memory().unwrap();
        let owner = admin::init(&db).unwrap();
        let push = Arc::new(FakePush::default());
        let files_dir = tempfile::tempdir().unwrap();
        let state = AppState::with_push(db.clone(), trust_forwarded, push.clone())
            .with_files_dir(files_dir.path().to_path_buf());
        let clock = state.clock.clone();
        clock.set(at(T0));
        Harness { app: app(state.clone()), state, db, clock, push, owner, _files_dir: files_dir }
    }

    async fn tick(&self) -> TickReport {
        scheduler::tick(&self.state).await.unwrap()
    }

    async fn subscribe_push(&self, endpoint: &str) -> i64 {
        let created = self
            .ok(
                Method::POST,
                "/push/subscriptions",
                &self.owner,
                Some(json!({
                    "endpoint": endpoint,
                    "p256dh": VALID_P256DH,
                    "auth": VALID_AUTH,
                    "user_agent": "iPhone"
                })),
            )
            .await;
        created["id"].as_i64().unwrap()
    }

    fn advance(&self, minutes: i64) {
        self.clock.set(self.clock.now() + Duration::minutes(minutes));
    }

    async fn call(&self, method: Method, path: &str, token: Option<&str>, body: Option<Value>) -> (StatusCode, Value) {
        let mut req = Request::builder().method(method).uri(format!("/api/v1{path}"));
        if let Some(token) = token {
            req = req.header("authorization", format!("Bearer {token}"));
        }
        let req = match body {
            Some(body) => req.header("content-type", "application/json").body(Body::from(body.to_string())),
            None => req.body(Body::empty()),
        }
        .unwrap();
        let res = self.app.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    /// Calls that must succeed; returns the body.
    async fn ok(&self, method: Method, path: &str, token: &str, body: Option<Value>) -> Value {
        let (status, value) = self.call(method.clone(), path, Some(token), body).await;
        assert!(status.is_success(), "{method} {path} answered {status}: {value}");
        value
    }

    async fn agent(&self, name: &str) -> String {
        let created = self.ok(Method::POST, "/agents", &self.owner, Some(json!({ "name": name }))).await;
        created["token"].as_str().unwrap().to_string()
    }

    async fn post(&self, token: &str, entry: Value) -> (StatusCode, Value) {
        self.call(Method::POST, "/entries", Some(token), Some(entry)).await
    }

    async fn get(&self, id: i64) -> Value {
        self.ok(Method::GET, &format!("/entries/{id}"), &self.owner, None).await
    }

    async fn events(&self, id: i64) -> Vec<Value> {
        let history = self.ok(Method::GET, &format!("/entries/{id}/history"), &self.owner, None).await;
        history["events"].as_array().unwrap().clone()
    }

    /// A GET that answers text, such as `/context.md`.
    async fn text(&self, path: &str, token: &str) -> String {
        let req = Request::builder()
            .uri(format!("/api/v1{path}"))
            .header("authorization", format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap();
        let res = self.app.clone().oneshot(req).await.unwrap();
        assert_eq!(res.status(), StatusCode::OK, "GET {path}");
        String::from_utf8(res.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap()
    }

    async fn context_item(&self, item: Value) -> Value {
        let (status, created) = self.call(Method::POST, "/context/items", Some(&self.owner), Some(item)).await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        created
    }

    async fn actions(&self, id: i64) -> Vec<String> {
        self.events(id).await.iter().map(|e| e["action"].as_str().unwrap().to_string()).collect()
    }
}

fn at(s: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(s).unwrap().to_utc()
}

fn id(entry: &Value) -> i64 {
    entry["id"].as_i64().unwrap()
}

fn report(key: &str, title: &str, attention: &str) -> Value {
    json!({ "kind": "report", "key": key, "title": title, "attention": attention })
}

// ---------------------------------------------------------------------------------------
// Who can do what
// ---------------------------------------------------------------------------------------

/// Every owner-only route, called with an agent token. Add each new owner-only route here.
fn owner_only_routes(entry: i64, event: i64, agent: i64) -> Vec<(Method, String, Option<Value>)> {
    vec![
        (Method::DELETE, format!("/entries/{entry}"), None),
        (Method::POST, format!("/entries/{entry}/restore"), None),
        (Method::POST, format!("/entries/{entry}/notes"), Some(json!({ "body": "x" }))),
        (Method::POST, format!("/entries/{entry}/read"), None),
        (Method::POST, format!("/entries/{entry}/unread"), None),
        (Method::POST, format!("/entries/{entry}/dismiss"), None),
        (Method::POST, format!("/entries/{entry}/snooze"), Some(json!({ "until": "2027-01-01T08:00:00Z" }))),
        (Method::POST, format!("/entries/{entry}/changes-seen"), None),
        (Method::POST, format!("/events/{event}/revert"), None),
        (Method::GET, "/home".into(), None),
        (Method::GET, "/search?deleted=true".into(), None),
        (Method::GET, "/live".into(), None),
        (Method::GET, "/oauth/request?client_id=x".into(), None),
        (Method::POST, "/oauth/approve".into(), Some(json!({ "name": "x" }))),
        (Method::PATCH, "/settings".into(), Some(json!({ "timezone": "Europe/Madrid" }))),
        (Method::GET, "/agents".into(), None),
        (Method::POST, "/agents".into(), Some(json!({ "name": "sneaky" }))),
        (Method::PATCH, format!("/agents/{agent}"), Some(json!({ "name": "renamed" }))),
        (Method::POST, format!("/agents/{agent}/rotate"), None),
        (Method::GET, format!("/agents/{agent}/scorecard"), None),
        (Method::DELETE, format!("/agents/{agent}"), None),
        (Method::PATCH, "/labels/1".into(), Some(json!({ "name": "renamed" }))),
        (Method::POST, "/labels/1/merge".into(), Some(json!({ "into": 2 }))),
        (Method::GET, "/push/vapid-key".into(), None),
        (Method::GET, "/push/subscriptions".into(), None),
        (
            Method::POST,
            "/push/subscriptions".into(),
            Some(json!({ "endpoint": "https://push.example/1", "p256dh": VALID_P256DH, "auth": VALID_AUTH })),
        ),
        (Method::PATCH, "/push/subscriptions/1".into(), Some(json!({ "level": "all" }))),
        (Method::DELETE, "/push/subscriptions/1".into(), None),
        (Method::GET, "/destinations".into(), None),
        (
            Method::POST,
            "/destinations".into(),
            Some(json!({ "channel": "printer", "name": "x", "address": "http://x", "token": "x", "filters": [{ "min_level": "none" }] })),
        ),
        (Method::PATCH, "/destinations/1".into(), Some(json!({ "enabled": false }))),
        (Method::DELETE, "/destinations/1".into(), None),
        (Method::GET, "/destinations/1/deliveries".into(), None),
        (Method::POST, "/destinations/1/check".into(), None),
        (Method::POST, "/destinations/1/test".into(), None),
        (Method::GET, "/context/preview".into(), None),
        (Method::POST, "/context/items".into(), Some(json!({ "section": "goal", "title": "x" }))),
        (Method::PATCH, "/context/items/1".into(), Some(json!({ "title": "x" }))),
        (Method::POST, "/context/revisions/1/restore".into(), None),
        (Method::POST, "/observations/1/verdict".into(), Some(json!({ "verdict": "confirmed" }))),
    ]
}

#[tokio::test]
async fn agents_get_403_on_every_owner_only_route() {
    let h = Harness::new();
    let token = h.agent("prod-monitor").await;
    let (_, entry) = h.post(&token, report("k", "Deploy healthy", "normal")).await;
    let event = h.events(id(&entry)).await[0]["id"].as_i64().unwrap();
    let agent = h.ok(Method::GET, "/me", &token, None).await["id"].as_i64().unwrap();

    for (method, path, body) in owner_only_routes(id(&entry), event, agent) {
        let (status, _) = h.call(method.clone(), &path, Some(&token), body).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{method} {path}");
    }
    // Nothing those calls touched changed.
    let after = h.get(id(&entry)).await;
    assert_eq!((after["asking"].clone(), after["read_at"].clone()), (json!(true), Value::Null));
    assert_eq!(h.actions(id(&entry)).await, ["created"]);
}

#[tokio::test]
async fn missing_wrong_and_revoked_tokens_get_the_same_401() {
    let h = Harness::new();
    let token = h.agent("daily-brief").await;
    let agent = h.ok(Method::GET, "/me", &token, None).await["id"].as_i64().unwrap();
    h.ok(Method::DELETE, &format!("/agents/{agent}"), &h.owner, None).await;

    let missing = h.call(Method::GET, "/me", None, None).await;
    let wrong = h.call(Method::GET, "/me", Some("sn_not-a-real-token"), None).await;
    let revoked = h.call(Method::GET, "/me", Some(&token), None).await;
    assert_eq!(missing.0, StatusCode::UNAUTHORIZED);
    assert_eq!(missing, wrong);
    assert_eq!(missing, revoked);
}

#[tokio::test]
async fn repeated_wrong_tokens_are_rate_limited() {
    let h = Harness::new();
    for _ in 0..10 {
        assert_eq!(h.call(Method::GET, "/me", Some("sn_wrong"), None).await.0, StatusCode::UNAUTHORIZED);
    }
    assert_eq!(h.call(Method::GET, "/me", Some("sn_wrong"), None).await.0, StatusCode::TOO_MANY_REQUESTS);
    // While blocked, even the right key from the same address waits.
    assert_eq!(h.call(Method::GET, "/me", Some(&h.owner.clone()), None).await.0, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn init_runs_once_and_rekey_replaces_the_owner_key() {
    let h = Harness::new();
    assert!(admin::init(&h.db).is_err(), "a second init must not replace the key");
    let new_key = admin::rekey_owner(&h.db).unwrap();
    assert_eq!(h.call(Method::GET, "/me", Some(&h.owner.clone()), None).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(h.ok(Method::GET, "/me", &new_key, None).await["kind"], "owner");
}

#[tokio::test]
async fn agents_can_read_edit_and_complete_my_tasks() {
    let h = Harness::new();
    let token = h.agent("inbox-triage").await;
    let (_, task) = h.post(&h.owner.clone(), json!({ "kind": "task", "title": "Send Q4 numbers" })).await;
    let path = format!("/entries/{}", id(&task));

    h.ok(Method::GET, &path, &token, None).await;
    let edited = h.ok(Method::PATCH, &path, &token, Some(json!({ "labels": ["#Finance"] }))).await;
    assert_eq!(edited["labels"], json!(["finance"]));
    let done = h.ok(Method::PATCH, &path, &token, Some(json!({ "done": true }))).await;
    assert!(done["done_at"].is_string());
    assert_eq!(h.actions(id(&task)).await, ["created", "edited", "completed"]);
    let completed = &h.events(id(&task)).await[2];
    assert_eq!(completed["actor"]["name"], "inbox-triage");
}

#[tokio::test]
async fn margin_notes_are_mine_and_agents_can_read_them() {
    let h = Harness::new();
    let token = h.agent("daily-brief").await;
    let (_, brief) = h.post(&token, report("2026-12-03", "Quiet morning", "none")).await;
    let notes = format!("/entries/{}/notes", id(&brief));
    let note = h.ok(Method::POST, &notes, &h.owner, Some(json!({ "body": "Ask Lena about the RFC" }))).await;

    let (status, _) = h.call(Method::PATCH, &format!("/entries/{}", id(&note)), Some(&token), Some(json!({ "body": "x" }))).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let seen = h.ok(Method::GET, &format!("/entries/{}", id(&brief)), &token, None).await;
    assert_eq!(seen["notes"][0]["body"], "Ask Lena about the RFC");
    // Notes are not entries of their own in lists.
    let list = h.ok(Method::GET, "/entries", &h.owner, None).await;
    assert_eq!(list["entries"].as_array().unwrap().len(), 1);
}

// ---------------------------------------------------------------------------------------
// Keyed posts
// ---------------------------------------------------------------------------------------

#[tokio::test]
async fn the_same_key_from_the_same_agent_updates_one_entry() {
    let h = Harness::new();
    let monitor = h.agent("prod-monitor").await;
    let brief = h.agent("daily-brief").await;
    let (first, a) = h.post(&monitor, report("deploy-1", "Watching", "none")).await;
    let (second, b) = h.post(&monitor, report("deploy-1", "Healthy", "none")).await;
    let (third, c) = h.post(&brief, report("deploy-1", "Other agent", "none")).await;
    assert_eq!((first, second, third), (StatusCode::CREATED, StatusCode::OK, StatusCode::CREATED));
    assert_eq!(a["id"], b["id"]);
    assert_ne!(a["id"], c["id"]);
    assert_eq!(b["title"], "Healthy");
}

#[tokio::test]
async fn concurrent_posts_with_one_key_make_one_entry() {
    let h = Harness::new();
    let token = h.agent("prod-monitor").await;
    let calls = (0..8).map(|i| h.post(&token, report("deploy-1", &format!("Attempt {i}"), "none")));
    let results = join_all(calls).await;
    assert_eq!(results.iter().filter(|(s, _)| *s == StatusCode::CREATED).count(), 1, "{results:?}");
    assert!(results.iter().all(|(s, _)| s.is_success()));
    let list = h.ok(Method::GET, "/entries", &h.owner, None).await;
    assert_eq!(list["entries"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn a_keyed_post_replaces_content_but_never_my_state() {
    let h = Harness::new();
    let token = h.agent("ci").await;
    let full = json!({ "kind": "task", "key": "flaky", "title": "Fix flaky tests", "body": "Two left",
                       "labels": ["ci"], "due_on": "2026-12-05" });
    let (_, task) = h.post(&token, full).await;
    let path = format!("/entries/{}", id(&task));
    h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "done": true }))).await;
    h.ok(Method::POST, &format!("{path}/read"), &h.owner, None).await;

    let (_, reposted) = h.post(&token, json!({ "kind": "task", "key": "flaky", "title": "Fix flaky tests" })).await;
    // Fields left out go back to their defaults...
    assert_eq!(reposted["body"], "");
    assert_eq!(reposted["labels"], json!([]));
    assert_eq!(reposted["due_on"], Value::Null);
    // ...but done and read are mine.
    assert!(reposted["done_at"].is_string(), "{reposted}");
    assert!(reposted["read_at"].is_string(), "{reposted}");
}

#[tokio::test]
async fn a_repost_that_changes_nothing_leaves_no_trace() {
    let h = Harness::new();
    let token = h.agent("daily-brief").await;
    let (_, a) = h.post(&token, report("2026-12-03", "Quiet morning", "none")).await;
    h.advance(10);
    let (status, b) = h.post(&token, report("2026-12-03", "Quiet morning", "none")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(a["updated_at"], b["updated_at"]);
    assert_eq!(h.actions(id(&a)).await, ["created"]);
}

#[tokio::test]
async fn my_posts_cannot_carry_a_key() {
    let h = Harness::new();
    let (status, body) = h.post(&h.owner.clone(), report("mine", "x", "none")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["error"]["message"].as_str().unwrap().contains("key"), "{body}");
}

#[tokio::test]
async fn deleting_frees_the_key_and_restoring_gives_up_a_taken_one() {
    let h = Harness::new();
    let token = h.agent("prod-monitor").await;
    let (_, old) = h.post(&token, report("incident", "Old incident", "none")).await;
    h.ok(Method::DELETE, &format!("/entries/{}", id(&old)), &h.owner, None).await;
    assert_eq!(h.call(Method::GET, &format!("/entries/{}", id(&old)), Some(&h.owner.clone()), None).await.0, StatusCode::NOT_FOUND);

    let (status, new) = h.post(&token, report("incident", "New incident", "none")).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_ne!(old["id"], new["id"]);

    let restored = h.ok(Method::POST, &format!("/entries/{}/restore", id(&old)), &h.owner, None).await;
    assert_eq!(restored["key"], Value::Null);
    let (_, again) = h.post(&token, report("incident", "Still the new one", "none")).await;
    assert_eq!(again["id"], new["id"]);
    assert_eq!(h.actions(id(&old)).await, ["created", "deleted", "restored"]);
}

// ---------------------------------------------------------------------------------------
// Attention
// ---------------------------------------------------------------------------------------

#[tokio::test]
async fn a_dismiss_holds_until_the_level_goes_above_it() {
    let h = Harness::new();
    let token = h.agent("prod-monitor").await;
    let (_, e) = h.post(&token, report("latency", "p95 up", "normal")).await;
    let dismissed = h.ok(Method::POST, &format!("/entries/{}/dismiss", id(&e)), &h.owner, None).await;
    assert_eq!(dismissed["asking"], false);
    assert!(dismissed["read_at"].is_string(), "dismissing marks it read");

    // The same level again, and a flap through none, don't bring it back.
    for level in ["normal", "none", "normal"] {
        h.advance(5);
        let (_, same) = h.post(&token, report("latency", "p95 up", level)).await;
        assert_eq!(same["asking"], false, "after {level}: {same}");
    }

    h.advance(5);
    let (_, urgent) = h.post(&token, report("latency", "p95 up", "urgent")).await;
    assert_eq!(urgent["asking"], true);
    assert_eq!(urgent["read_at"], Value::Null, "an agent raising it makes it unread");
    assert_eq!(urgent["surfaced_at"], json!("2026-12-03T09:20:00.000Z"));
    assert_eq!(h.actions(id(&e)).await.last().unwrap(), "raised");
}

#[tokio::test]
async fn reraise_brings_back_a_dismissed_entry_at_the_same_level() {
    let h = Harness::new();
    let token = h.agent("prod-monitor").await;
    let (_, e) = h.post(&token, report("latency", "p95 up", "normal")).await;
    h.ok(Method::POST, &format!("/entries/{}/dismiss", id(&e)), &h.owner, None).await;
    let mut again = report("latency", "p95 up again", "normal");
    again["reraise"] = json!(true);
    let (_, back) = h.post(&token, again).await;
    assert_eq!(back["asking"], true);
}

#[tokio::test]
async fn dismissing_twice_is_one_dismiss() {
    let h = Harness::new();
    let token = h.agent("prod-monitor").await;
    let (_, e) = h.post(&token, report("latency", "p95 up", "normal")).await;
    let path = format!("/entries/{}/dismiss", id(&e));
    h.ok(Method::POST, &path, &h.owner, None).await;
    h.advance(1);
    h.ok(Method::POST, &path, &h.owner, None).await;
    assert_eq!(h.actions(id(&e)).await, ["created", "dismissed"]);
}

#[tokio::test]
async fn a_snooze_keeps_the_entry_quiet_until_it_ends_then_it_surfaces_then() {
    let h = Harness::new();
    let token = h.agent("prod-monitor").await;
    let (_, e) = h.post(&token, report("latency", "p95 up", "normal")).await;
    let snoozed = h
        .ok(Method::POST, &format!("/entries/{}/snooze", id(&e)), &h.owner, Some(json!({ "until": "2026-12-03T11:00:00+01:00" })))
        .await;
    assert_eq!(snoozed["asking"], false);

    // A same-level update while snoozed stays quiet.
    h.advance(30);
    let (_, same) = h.post(&token, report("latency", "p95 still up", "normal")).await;
    assert_eq!(same["asking"], false);

    h.advance(60);
    let ended = h.get(id(&e)).await;
    assert_eq!(ended["asking"], true);
    assert_eq!(ended["surfaced_at"], "2026-12-03T10:00:00.000Z", "it surfaces when the snooze ends");
    assert_eq!(ended["snoozed_until"], Value::Null);
}

#[tokio::test]
async fn urgent_breaks_through_a_snooze() {
    let h = Harness::new();
    let token = h.agent("prod-monitor").await;
    let (_, e) = h.post(&token, report("latency", "p95 up", "normal")).await;
    h.ok(Method::POST, &format!("/entries/{}/snooze", id(&e)), &h.owner, Some(json!({ "until": "2026-12-04T08:00:00Z" }))).await;
    let (_, urgent) = h.post(&token, report("latency", "Checkout down", "urgent")).await;
    assert_eq!(urgent["asking"], true);
    assert_eq!(urgent["snoozed_until"], Value::Null);
}

#[tokio::test]
async fn snoozing_a_quiet_entry_makes_it_a_reminder() {
    let h = Harness::new();
    let (_, note) = h.post(&h.owner.clone(), json!({ "kind": "note", "title": "Call the bank" })).await;
    assert_eq!(note["asking"], false);
    let snoozed = h
        .ok(Method::POST, &format!("/entries/{}/snooze", id(&note)), &h.owner, Some(json!({ "until": "2026-12-03T18:00:00Z" })))
        .await;
    assert_eq!((snoozed["attention"].clone(), snoozed["asking"].clone()), (json!("normal"), json!(false)));
    h.advance(9 * 60);
    assert_eq!(h.get(id(&note)).await["asking"], true);
}

#[tokio::test]
async fn a_snooze_must_end_in_the_future() {
    let h = Harness::new();
    let (_, note) = h.post(&h.owner.clone(), json!({ "kind": "note", "title": "x" })).await;
    let path = format!("/entries/{}/snooze", id(&note));
    for until in [T0, "2026-12-03T08:00:00Z", "tomorrow"] {
        let (status, _) = h.call(Method::POST, &path, Some(&h.owner.clone()), Some(json!({ "until": until }))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{until}");
    }
}

#[tokio::test]
async fn completing_a_task_stops_it_asking() {
    let h = Harness::new();
    let (_, task) = h.post(&h.owner.clone(), json!({ "kind": "task", "title": "Book flights", "attention": "normal" })).await;
    assert_eq!(task["asking"], true);
    let done = h.ok(Method::PATCH, &format!("/entries/{}", id(&task)), &h.owner, Some(json!({ "done": true }))).await;
    assert_eq!(done["asking"], false);
}

#[tokio::test]
async fn the_same_rules_hold_for_patch() {
    let h = Harness::new();
    let token = h.agent("prod-monitor").await;
    let (_, e) = h.post(&token, report("latency", "p95 up", "normal")).await;
    let path = format!("/entries/{}", id(&e));

    h.ok(Method::POST, &format!("{path}/dismiss"), &h.owner, None).await;
    let same = h.ok(Method::PATCH, &path, &token, Some(json!({ "attention": "normal", "body": "still up" }))).await;
    assert_eq!(same["asking"], false);
    let urgent = h.ok(Method::PATCH, &path, &token, Some(json!({ "attention": "urgent" }))).await;
    assert_eq!(urgent["asking"], true);

    h.ok(Method::POST, &format!("{path}/dismiss"), &h.owner, None).await;
    let back = h.ok(Method::PATCH, &path, &token, Some(json!({ "reraise": true }))).await;
    assert_eq!(back["asking"], true);
}

#[tokio::test]
async fn reopening_a_task_that_asks_raises_it_again() {
    let h = Harness::new();
    let token = h.agent("ci").await;
    let (_, task) = h.post(&token, json!({ "kind": "task", "title": "Fix the build", "attention": "normal" })).await;
    let path = format!("/entries/{}", id(&task));
    h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "done": true }))).await;
    h.advance(5);
    let reopened = h.ok(Method::PATCH, &path, &token, Some(json!({ "done": false }))).await;
    assert_eq!(reopened["asking"], true);
    assert_eq!(reopened["surfaced_at"], "2026-12-03T09:05:00.000Z");
    assert_eq!(h.actions(id(&task)).await, ["created", "completed", "reopened"]);
}

#[tokio::test]
async fn a_keyed_post_that_stops_being_a_task_drops_done() {
    let h = Harness::new();
    let token = h.agent("ci").await;
    let (_, task) = h.post(&token, json!({ "kind": "task", "key": "k", "title": "Fix" })).await;
    h.ok(Method::PATCH, &format!("/entries/{}", id(&task)), &h.owner, Some(json!({ "done": true }))).await;
    let (_, note) = h.post(&token, json!({ "kind": "note", "key": "k", "title": "Fixed" })).await;
    assert_eq!(note["done_at"], Value::Null);
}

/// My level and the agents' are stored apart, so a routine re-post can't undo my reminder.
#[tokio::test]
async fn a_keyed_post_keeps_the_level_i_set() {
    let h = Harness::new();
    let token = h.agent("daily-brief").await;
    let (_, brief) = h.post(&token, report("2026-12-03", "Brief", "none")).await;
    h.ok(Method::POST, &format!("/entries/{}/snooze", id(&brief)), &h.owner, Some(json!({ "until": "2026-12-03T18:00:00Z" }))).await;
    let (_, reposted) = h.post(&token, report("2026-12-03", "Brief, updated", "none")).await;
    assert_eq!(reposted["owner_attention"], "normal");
    assert_eq!(reposted["asking"], false, "still snoozed");
    h.advance(10 * 60);
    assert_eq!(h.get(id(&brief)).await["asking"], true, "the reminder fires");
}

#[tokio::test]
async fn the_entry_asks_at_the_higher_of_my_level_and_the_agents() {
    let h = Harness::new();
    let token = h.agent("prod-monitor").await;
    let (_, e) = h.post(&token, report("latency", "p95 up", "urgent")).await;
    let path = format!("/entries/{}", id(&e));
    let flagged = h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "attention": "normal" }))).await;
    assert_eq!(flagged["attention"], "urgent");
    let (_, resolved) = h.post(&token, report("latency", "p95 back to normal", "none")).await;
    assert_eq!((resolved["attention"].clone(), resolved["agent_attention"].clone()), (json!("normal"), json!("none")));
    let unflagged = h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "attention": "none" }))).await;
    assert_eq!(unflagged["asking"], false);
}

// ---------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------

#[tokio::test]
async fn what_i_write_starts_read_and_i_can_mark_it_unread() {
    let h = Harness::new();
    let (_, note) = h.post(&h.owner.clone(), json!({ "kind": "note", "title": "Idea" })).await;
    assert!(note["read_at"].is_string());
    let unread = h.ok(Method::POST, &format!("/entries/{}/unread", id(&note)), &h.owner, None).await;
    assert_eq!(unread["read_at"], Value::Null, "I can keep my own note in front of me");
    let read = h.ok(Method::POST, &format!("/entries/{}/read", id(&note)), &h.owner, None).await;
    assert!(read["read_at"].is_string());
    assert_eq!(h.actions(id(&note)).await, ["created"], "reading is not history");
}

#[tokio::test]
async fn an_agent_edit_after_i_read_shows_and_reading_again_clears_it() {
    let h = Harness::new();
    let token = h.agent("ci").await;
    let (_, e) = h.post(&token, report("build", "Build green", "none")).await;
    assert_eq!(e["read_at"], Value::Null);
    let read = h.ok(Method::POST, &format!("/entries/{}/read", id(&e)), &h.owner, None).await;
    assert_eq!(read["edited_since_read"], false);

    h.advance(1);
    let (_, edited) = h.post(&token, report("build", "Build green; two flaky", "none")).await;
    assert_eq!(edited["edited_since_read"], true);
    assert!(edited["read_at"].is_string(), "a quiet edit doesn't make it unread");

    h.advance(1);
    let reread = h.ok(Method::POST, &format!("/entries/{}/read", id(&e)), &h.owner, None).await;
    assert_eq!(reread["edited_since_read"], false);
    let unread = h.ok(Method::POST, &format!("/entries/{}/unread", id(&e)), &h.owner, None).await;
    assert_eq!(unread["read_at"], Value::Null);
    // Reading is not history.
    assert_eq!(h.actions(id(&e)).await, ["created", "edited"]);
}

#[tokio::test]
async fn changes_since_i_read_stay_until_i_have_seen_them() {
    let h = Harness::new();
    let token = h.agent("ci").await;
    let body = |b: &str| json!({ "kind": "report", "key": "build", "title": "Build green", "body": b, "labels": ["ci"] });
    let (_, e) = h.post(&token, body("All **green**.")).await;
    let path = format!("/entries/{}", id(&e));
    h.ok(Method::POST, &format!("{path}/read"), &h.owner, None).await;
    assert_eq!(h.get(id(&e)).await["unseen_changes"], Value::Null);

    h.advance(1);
    h.post(&token, json!({ "kind": "report", "key": "build", "title": "Build green", "body": "Two **flaky**.", "labels": ["ci", "flaky"] })).await;
    h.advance(1);
    h.ok(Method::POST, &format!("{path}/read"), &h.owner, None).await;
    h.ok(Method::POST, &format!("{path}/read"), &h.owner, None).await;

    let unseen = &h.get(id(&e)).await["unseen_changes"];
    let edit = h.events(id(&e)).await[1]["id"].clone();
    assert_eq!(unseen["events"], json!([edit]), "reading again doesn't count as seeing the changes");
    assert_eq!(unseen["before"], json!({ "body": "All **green**.", "labels": ["ci"] }));
    assert!(unseen["before_body_html"].as_str().unwrap().contains("<strong>green</strong>"));

    h.ok(Method::POST, &format!("{path}/changes-seen"), &h.owner, None).await;
    assert_eq!(h.get(id(&e)).await["unseen_changes"], Value::Null);
    assert_eq!(h.actions(id(&e)).await, ["created", "edited"], "seeing changes is not history");
}

#[tokio::test]
async fn changes_before_my_first_read_are_not_changes_to_me() {
    let h = Harness::new();
    let token = h.agent("ci").await;
    let (_, e) = h.post(&token, report("build", "Build red", "none")).await;
    h.advance(1);
    h.post(&token, report("build", "Build green", "none")).await;
    h.ok(Method::POST, &format!("/entries/{}/read", id(&e)), &h.owner, None).await;
    assert_eq!(h.get(id(&e)).await["unseen_changes"], Value::Null);
}

#[tokio::test]
async fn an_agent_changing_my_task_shows_what_it_changed_and_mine_are_in_the_before() {
    let h = Harness::new();
    let token = h.agent("inbox-triage").await;
    let (_, task) = h.post(&h.owner.clone(), json!({ "kind": "task", "title": "Send Q4 numbers", "body": "By 15:00" })).await;
    let path = format!("/entries/{}", id(&task));
    h.advance(1);
    h.ok(Method::PATCH, &path, &token, Some(json!({ "title": "Send Q4 numbers to Lena", "done": true }))).await;
    h.advance(1);
    h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "body": "By 16:00" }))).await;

    let unseen = &h.get(id(&task)).await["unseen_changes"];
    assert_eq!(unseen["events"].as_array().unwrap().len(), 1, "only the agent's change counts");
    assert_eq!(unseen["before"]["title"], "Send Q4 numbers");
    assert_eq!(unseen["before"]["done_at"], Value::Null);
    assert_eq!(unseen["before"]["body"], "By 15:00", "the before is the entry as I last saw it");
}

#[tokio::test]
async fn an_event_comes_with_its_body_rendered_before_and_after() {
    let h = Harness::new();
    let token = h.agent("ci").await;
    let (_, e) = h.post(&token, json!({ "kind": "report", "key": "b", "title": "T", "body": "# One" })).await;
    h.post(&token, json!({ "kind": "report", "key": "b", "title": "T", "body": "# Two" })).await;
    let edit = h.events(id(&e)).await[1]["id"].as_i64().unwrap();
    let event = h.ok(Method::GET, &format!("/events/{edit}"), &token, None).await;
    assert_eq!(event["action"], "edited");
    assert_eq!(event["before_body_html"], "<h1>One</h1>\n");
    assert_eq!(event["after_body_html"], "<h1>Two</h1>\n");

    h.ok(Method::DELETE, &format!("/entries/{}", id(&e)), &h.owner, None).await;
    let (status, _) = h.call(Method::GET, &format!("/events/{edit}"), Some(&token), None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

// ---------------------------------------------------------------------------------------
// History and revert
// ---------------------------------------------------------------------------------------

#[tokio::test]
async fn every_change_is_one_event_with_what_changed() {
    let h = Harness::new();
    let token = h.agent("daily-brief").await;
    let (_, e) = h.post(&token, report("2026-12-03", "Draft", "none")).await;
    let path = format!("/entries/{}", id(&e));
    h.post(&token, report("2026-12-03", "Final", "none")).await;
    h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "attention": "normal" }))).await;
    h.ok(Method::POST, &format!("{path}/dismiss"), &h.owner, None).await;
    h.ok(Method::POST, &format!("{path}/snooze"), &h.owner, Some(json!({ "until": "2026-12-04T08:00:00Z" }))).await;

    let events = h.events(id(&e)).await;
    let actions: Vec<&str> = events.iter().map(|e| e["action"].as_str().unwrap()).collect();
    assert_eq!(actions, ["created", "edited", "raised", "dismissed", "snoozed"]);
    assert_eq!(events[1]["before"], json!({ "title": "Draft" }));
    assert_eq!(events[1]["after"], json!({ "title": "Final" }));
    assert_eq!(events[1]["actor"]["kind"], "agent");
    assert_eq!(events[2]["actor"], json!({ "kind": "owner" }));
}

#[tokio::test]
async fn revert_writes_back_only_the_fields_that_event_changed() {
    let h = Harness::new();
    let token = h.agent("inbox-triage").await;
    let (_, task) = h.post(&h.owner.clone(), json!({ "kind": "task", "title": "Send Q4 numbers", "body": "By 15:00" })).await;
    let path = format!("/entries/{}", id(&task));
    h.ok(Method::PATCH, &path, &token, Some(json!({ "title": "Send numbers" }))).await;
    h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "body": "By 16:00" }))).await;

    let agent_edit = h.events(id(&task)).await[1]["id"].as_i64().unwrap();
    let reverted = h.ok(Method::POST, &format!("/events/{agent_edit}/revert"), &h.owner, None).await;
    assert_eq!(reverted["title"], "Send Q4 numbers");
    assert_eq!(reverted["body"], "By 16:00", "a later change to another field stays");
    assert_eq!(h.actions(id(&task)).await, ["created", "edited", "edited", "reverted"]);

    let created = h.events(id(&task)).await[0]["id"].as_i64().unwrap();
    let (status, _) = h.call(Method::POST, &format!("/events/{created}/revert"), Some(&h.owner.clone()), None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

// ---------------------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------------------

#[tokio::test]
async fn an_agent_token_is_shown_once_and_rotating_replaces_it() {
    let h = Harness::new();
    let created = h.ok(Method::POST, "/agents", &h.owner, Some(json!({ "name": "prod-monitor", "expected_interval_minutes": 60 }))).await;
    let old = created["token"].as_str().unwrap().to_string();
    let agent = created["agent"]["id"].as_i64().unwrap();

    let list = h.ok(Method::GET, "/agents", &h.owner, None).await;
    assert!(!list.to_string().contains(&old), "the list never shows tokens");
    assert_eq!(list["agents"][0]["last_seen_at"], Value::Null);

    h.ok(Method::GET, "/me", &old, None).await;
    let list = h.ok(Method::GET, "/agents", &h.owner, None).await;
    assert_eq!(list["agents"][0]["last_seen_at"], "2026-12-03T09:00:00.000Z");

    let rotated = h.ok(Method::POST, &format!("/agents/{agent}/rotate"), &h.owner, None).await;
    assert_eq!(h.call(Method::GET, "/me", Some(&old), None).await.0, StatusCode::UNAUTHORIZED);
    let me = h.ok(Method::GET, "/me", rotated["token"].as_str().unwrap(), None).await;
    assert_eq!(me["name"], "prod-monitor");
}

#[tokio::test]
async fn creating_or_rotating_an_agent_returns_its_setup_instructions() {
    let h = Harness::behind_tunnel();
    // As the tunnel forwards it: the public host and scheme.
    let send = |method: Method, path: &str, body: Option<Value>| {
        let req = Request::builder()
            .method(method)
            .uri(format!("/api/v1{path}"))
            .header("authorization", format!("Bearer {}", h.owner))
            .header("host", "notes.example.com")
            .header("x-forwarded-proto", "https")
            .header("content-type", "application/json")
            .body(Body::from(body.map(|b| b.to_string()).unwrap_or_default()))
            .unwrap();
        let app = h.app.clone();
        async move {
            let res = app.oneshot(req).await.unwrap();
            let bytes = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
            serde_json::from_slice::<Value>(&bytes).unwrap()
        }
    };
    let created = send(Method::POST, "/agents", Some(json!({ "name": "prod-monitor" }))).await;
    let text = created["instructions"].as_str().unwrap();
    assert!(text.contains(&format!("SIDENOTE_TOKEN={}", created["token"].as_str().unwrap())), "{text}");
    assert!(text.contains("SIDENOTE_URL=https://notes.example.com\n"), "{text}");
    assert!(!text.contains("{{"), "every placeholder is filled");
    assert!(text.contains("## Asking for attention"), "carries the filing guide");
    assert!(text.contains("### `POST /entries`"), "carries the API reference");
    assert!(text.contains("\"prod-monitor\""));

    let rotated = send(Method::POST, &format!("/agents/{}/rotate", created["agent"]["id"]), None).await;
    let text = rotated["instructions"].as_str().unwrap();
    assert!(text.contains(&format!("SIDENOTE_TOKEN={}", rotated["token"].as_str().unwrap())));
    assert!(text.contains("\"prod-monitor\""), "rotating knows the agent's name");
}

#[tokio::test]
async fn an_agent_that_misses_its_interval_is_quiet() {
    let h = Harness::new();
    let created = h.ok(Method::POST, "/agents", &h.owner, Some(json!({ "name": "prod-monitor", "expected_interval_minutes": 60 }))).await;
    h.ok(Method::GET, "/me", created["token"].as_str().unwrap(), None).await;
    h.advance(59);
    assert_eq!(h.ok(Method::GET, "/agents", &h.owner, None).await["agents"][0]["quiet"], false);
    h.advance(2);
    assert_eq!(h.ok(Method::GET, "/agents", &h.owner, None).await["agents"][0]["quiet"], true);
}

#[tokio::test]
async fn a_scorecard_counts_how_an_agents_entries_landed() {
    let h = Harness::new();
    let ci = h.agent("ci").await;
    let owner = h.owner.clone();
    let agent_id = h.ok(Method::GET, "/agents", &owner, None).await["agents"][0]["id"].as_i64().unwrap();

    let (_, opened) = h.post(&ci, report("a", "Read and kept", "none")).await;
    h.ok(Method::POST, &format!("/entries/{}/read", id(&opened)), &owner, None).await;
    let (_, skimmed) = h.post(&ci, report("b", "Opened then dismissed", "normal")).await;
    h.ok(Method::POST, &format!("/entries/{}/read", id(&skimmed)), &owner, None).await;
    h.ok(Method::POST, &format!("/entries/{}/dismiss", id(&skimmed)), &owner, None).await;
    let (_, ignored) = h.post(&ci, report("c", "Dismissed unopened", "urgent")).await;
    h.ok(Method::POST, &format!("/entries/{}/dismiss", id(&ignored)), &owner, None).await;
    // An edit of my task by the agent, which I revert.
    let (_, task) = h.post(&owner, json!({ "kind": "task", "title": "Mine" })).await;
    h.ok(Method::PATCH, &format!("/entries/{}", id(&task)), &ci, Some(json!({ "title": "Renamed by ci" }))).await;
    let edit = h.events(id(&task)).await.last().unwrap()["id"].as_i64().unwrap();
    h.ok(Method::POST, &format!("/events/{edit}/revert"), &owner, None).await;

    let card = h.ok(Method::GET, &format!("/agents/{agent_id}/scorecard"), &owner, None).await;
    assert_eq!(card["filed"], 3);
    assert_eq!(card["opened"], 2, "dismissing marks read but isn't opening");
    assert_eq!(card["dismissed_unopened"], 1);
    assert_eq!(card["urgent"], 1);
    assert_eq!(card["urgent_dismissed_unopened"], 1);
    assert_eq!(card["edits"], 1);
    assert_eq!(card["reverted"], 1);

    // A month on, none of it counts.
    h.advance(31 * 24 * 60);
    let card = h.ok(Method::GET, &format!("/agents/{agent_id}/scorecard"), &owner, None).await;
    assert_eq!((card["filed"].clone(), card["reverted"].clone()), (json!(0), json!(0)));
}

#[tokio::test]
async fn agent_names_are_unique_among_live_agents() {
    let h = Harness::new();
    h.agent("ci").await;
    let (status, _) = h.call(Method::POST, "/agents", Some(&h.owner.clone()), Some(json!({ "name": "ci" }))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

// ---------------------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------------------

#[tokio::test]
async fn invalid_entries_are_rejected_with_a_reason() {
    let h = Harness::new();
    let token = h.agent("ci").await;
    let cases = [
        json!({ "kind": "memo", "title": "x" }),
        json!({ "kind": "note", "title": "  " }),
        json!({ "kind": "note", "title": "x", "labels": ["two words"] }),
        json!({ "kind": "note", "title": "x", "due_on": "friday" }),
        json!({ "kind": "note", "title": "x", "attention": "high" }),
        json!({ "kind": "note", "title": "x", "status": "done" }),
        json!({ "kind": "note", "title": "x", "key": "has space" }),
    ];
    for case in cases {
        let (status, body) = h.post(&token, case.clone()).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{case}");
        assert_eq!(body["error"]["code"], "bad_request");
    }
    let (_, note) = h.post(&token, json!({ "kind": "note", "title": "x" })).await;
    let (status, _) = h.call(Method::PATCH, &format!("/entries/{}", id(&note)), Some(&token), Some(json!({ "done": true }))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "only tasks can be done");
}

#[tokio::test]
async fn lists_filter_by_kind_label_author_and_page_newest_first() {
    let h = Harness::new();
    let token = h.agent("ci").await;
    h.post(&h.owner.clone(), json!({ "kind": "task", "title": "Mine", "labels": ["home"] })).await;
    h.post(&token, json!({ "kind": "report", "title": "Build", "labels": ["work"] })).await;
    h.post(&token, json!({ "kind": "task", "title": "Fix test", "labels": ["work"] })).await;

    let titles = |v: Value| -> Vec<String> {
        v["entries"].as_array().unwrap().iter().map(|e| e["title"].as_str().unwrap().to_string()).collect()
    };
    assert_eq!(titles(h.ok(Method::GET, "/entries?kind=task", &h.owner, None).await), ["Fix test", "Mine"]);
    assert_eq!(titles(h.ok(Method::GET, "/entries?label=work", &h.owner, None).await), ["Fix test", "Build"]);
    assert_eq!(titles(h.ok(Method::GET, "/entries?author=owner", &h.owner, None).await), ["Mine"]);
    assert_eq!(titles(h.ok(Method::GET, "/entries?author=ci", &h.owner, None).await), ["Fix test", "Build"]);

    let page = h.ok(Method::GET, "/entries?limit=2", &h.owner, None).await;
    assert_eq!(titles(page.clone()), ["Fix test", "Build"]);
    let next = h.ok(Method::GET, &format!("/entries?limit=2&cursor={}", page["next_cursor"]), &h.owner, None).await;
    assert_eq!(titles(next.clone()), ["Mine"]);
    assert_eq!(next["next_cursor"], Value::Null);

    let labels = h.ok(Method::GET, "/labels", &token, None).await;
    assert_eq!(labels["labels"], json!([{ "id": 1, "name": "home", "count": 1 }, { "id": 2, "name": "work", "count": 2 }]));
}

// ---------------------------------------------------------------------------------------
// Capture and Home
// ---------------------------------------------------------------------------------------

#[tokio::test]
async fn capture_reads_the_grammar_in_my_timezone() {
    let h = Harness::new();
    // 12:00 UTC is already Friday 01:00 in Auckland.
    h.clock.set(at("2026-12-03T12:00:00Z"));
    h.ok(Method::PATCH, "/settings", &h.owner, Some(json!({ "timezone": "Pacific/Auckland" }))).await;
    assert_eq!(h.ok(Method::GET, "/me", &h.owner, None).await["timezone"], "Pacific/Auckland");

    let preview = h.ok(Method::POST, "/capture", &h.owner, Some(json!({ "text": "! [] call Lena #Work today", "dry_run": true }))).await;
    assert_eq!(preview["due_on"], "2026-12-04");
    assert_eq!(preview["tokens"].as_array().unwrap().len(), 4);
    assert_eq!(h.ok(Method::GET, "/entries", &h.owner, None).await["entries"], json!([]), "a dry run saves nothing");

    let (status, entry) = h.call(Method::POST, "/capture", Some(&h.owner.clone()), Some(json!({ "text": "! [] call Lena #Work today\nabout the RFC" }))).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!((entry["kind"].clone(), entry["title"].clone(), entry["body"].clone()), (json!("task"), json!("call Lena"), json!("about the RFC")));
    assert_eq!((entry["labels"].clone(), entry["due_on"].clone(), entry["owner_attention"].clone()), (json!(["work"]), json!("2026-12-04"), json!("normal")));

    // Writing while Home is filtered by a label: the label joins whatever the text names.
    let entry = h.ok(Method::POST, "/capture", &h.owner, Some(json!({ "text": "ping Lena #work", "labels": ["#Skyframe", "work"] }))).await;
    assert_eq!(entry["labels"], json!(["skyframe", "work"]));
    let (status, _) = h.call(Method::POST, "/capture", Some(&h.owner.clone()), Some(json!({ "text": "x", "labels": ["not a label"] }))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _) = h.call(Method::POST, "/capture", Some(&h.owner.clone()), Some(json!({ "text": "[] #work" }))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "nothing left for a title");
    let (status, _) = h.call(Method::PATCH, "/settings", Some(&h.owner.clone()), Some(json!({ "timezone": "Mars/Olympus" }))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // A chat agent captures what I asked it to jot down: same grammar, its own name and level.
    let token = h.agent("gemini").await;
    let entry = h.ok(Method::POST, "/capture", &token, Some(json!({ "text": "! [] book flights fri" }))).await;
    assert_eq!((entry["author"]["name"].clone(), entry["due_on"].clone()), (json!("gemini"), json!("2026-12-04")));
    assert_eq!((entry["agent_attention"].clone(), entry["owner_attention"].clone()), (json!("normal"), json!("none")));
}

#[tokio::test]
async fn home_shows_today_and_whatever_still_asks() {
    let h = Harness::new();
    let ci = h.agent("ci").await;
    let owner = h.owner.clone();
    // Yesterday: one quiet report, one that asks, one snoozed until 08:00 today.
    h.clock.set(at("2026-12-02T10:00:00Z"));
    h.post(&ci, report("old-quiet", "Old quiet", "none")).await;
    h.post(&ci, report("old-asking", "Old asking", "normal")).await;
    let (_, snoozed) = h.post(&ci, report("old-snoozed", "Old snoozed", "normal")).await;
    h.ok(Method::POST, &format!("/entries/{}/snooze", id(&snoozed)), &owner, Some(json!({ "until": "2026-12-03T08:00:00Z" }))).await;
    let (_, later) = h.post(&ci, report("later", "Back tomorrow", "normal")).await;
    h.ok(Method::POST, &format!("/entries/{}/snooze", id(&later)), &owner, Some(json!({ "until": "2026-12-04T08:00:00Z" }))).await;

    // Today.
    h.clock.set(at(T0));
    h.post(&ci, report("new-quiet", "New quiet", "none")).await;
    h.post(&owner, json!({ "kind": "task", "title": "Quiet task", "due_on": "2026-12-06" })).await;
    h.post(&owner, json!({ "kind": "task", "title": "Asking task", "attention": "normal" })).await;
    let (_, done) = h.post(&owner, json!({ "kind": "task", "title": "Done today" })).await;
    h.ok(Method::PATCH, &format!("/entries/{}", id(&done)), &owner, Some(json!({ "done": true }))).await;

    let home = h.ok(Method::GET, "/home", &owner, None).await;
    let titles = |list: &Value| -> Vec<String> { list.as_array().unwrap().iter().map(|e| e["title"].as_str().unwrap().to_string()).collect() };
    assert_eq!(home["date"], "2026-12-03");
    assert_eq!(titles(&home["feed"]), ["Asking task", "New quiet", "Old snoozed", "Old asking"]);
    assert_eq!(home["feed"][2]["surfaced_at"], "2026-12-03T08:00:00.000Z", "a snooze that ended surfaces at its end");
    assert_eq!(titles(&home["tasks"]), ["Quiet task", "Asking task", "Done today"]);
    assert_eq!(titles(&home["upcoming"]), ["Back tomorrow", "Quiet task"]);
    assert_eq!(home["agents"][0]["name"], "ci");
}

#[tokio::test]
async fn a_task_asks_from_8am_on_its_due_day_until_i_deal_with_it() {
    let h = Harness::new();
    let owner = h.owner.clone();
    h.ok(Method::PATCH, "/settings", &owner, Some(json!({ "timezone": "Europe/Madrid" }))).await;
    // Wednesday 3 Dec: a task due Friday doesn't ask yet.
    let (_, task) = h.post(&owner, json!({ "kind": "task", "title": "Send Q4 numbers", "due_on": "2026-12-05" })).await;
    let path = format!("/entries/{}", id(&task));
    assert_eq!(h.get(id(&task)).await["asking"], false);

    // Friday 07:59 in Madrid (06:59Z): not yet. 08:00 (07:00Z): it asks, surfaced at 08:00.
    h.clock.set(at("2026-12-05T06:59:00Z"));
    assert_eq!(h.get(id(&task)).await["asking"], false);
    h.clock.set(at("2026-12-05T09:30:00Z"));
    let e = h.get(id(&task)).await;
    assert_eq!((e["asking"].clone(), e["due_asking"].clone(), e["attention"].clone()), (json!(true), json!(true), json!("normal")));
    assert_eq!(e["surfaced_at"], "2026-12-05T07:00:00.000Z");
    let feed = h.ok(Method::GET, "/home", &owner, None).await["feed"].clone();
    assert_eq!(feed[0]["title"], "Send Q4 numbers");
    assert_eq!(h.events(id(&task)).await.len(), 1, "asking because it's due is derived, not an event");

    // Still asking on Saturday while it's overdue; a snooze silences it until it ends.
    h.clock.set(at("2026-12-06T10:00:00Z"));
    assert_eq!(h.get(id(&task)).await["asking"], true);
    h.ok(Method::POST, &format!("{path}/snooze"), &owner, Some(json!({ "until": "2026-12-06T12:00:00Z" }))).await;
    let e = h.get(id(&task)).await;
    assert_eq!((e["asking"].clone(), e["owner_attention"].clone()), (json!(false), json!("none")), "no reminder level needed");
    h.clock.set(at("2026-12-06T12:30:00Z"));
    assert_eq!(h.get(id(&task)).await["asking"], true, "still due when the snooze ends");

    // A dismiss quiets it; rescheduling to Monday makes it ask again on Monday morning.
    h.ok(Method::POST, &format!("{path}/dismiss"), &owner, None).await;
    assert_eq!(h.get(id(&task)).await["asking"], false);
    h.ok(Method::PATCH, &path, &owner, Some(json!({ "due_on": "2026-12-08" }))).await;
    h.clock.set(at("2026-12-08T07:30:00Z"));
    assert_eq!(h.get(id(&task)).await["asking"], true, "an older dismiss doesn't hold past the new due morning");

    // Done ends it.
    h.ok(Method::PATCH, &path, &owner, Some(json!({ "done": true }))).await;
    assert_eq!(h.get(id(&task)).await["asking"], false);
}

#[tokio::test]
async fn my_morning_hour_decides_when_a_due_task_asks() {
    let h = Harness::new();
    let owner = h.owner.clone();
    let me = h.ok(Method::GET, "/me", &owner, None).await;
    assert_eq!((me["morning_hour"].clone(), me["evening_hour"].clone()), (json!(8), json!(18)));

    h.ok(Method::PATCH, "/settings", &owner, Some(json!({ "timezone": "Europe/Madrid", "morning_hour": 10 }))).await;
    let me = h.ok(Method::GET, "/me", &owner, None).await;
    assert_eq!((me["morning_hour"].clone(), me["evening_hour"].clone()), (json!(10), json!(18)));

    let (_, task) = h.post(&owner, json!({ "kind": "task", "title": "Send Q4 numbers", "due_on": "2026-12-05" })).await;
    h.clock.set(at("2026-12-05T08:30:00Z"));
    assert_eq!(h.get(id(&task)).await["asking"], false, "09:30 in Madrid is before my morning");
    h.clock.set(at("2026-12-05T09:00:00Z"));
    let e = h.get(id(&task)).await;
    assert_eq!((e["asking"].clone(), e["surfaced_at"].clone()), (json!(true), json!("2026-12-05T09:00:00.000Z")));

    for bad in [json!({ "morning_hour": 24 }), json!({ "evening_hour": 9 }), json!({ "morning_hour": 18 })] {
        let (status, _) = h.call(Method::PATCH, "/settings", Some(&owner), Some(bad.clone())).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad}");
    }
}

#[tokio::test]
async fn a_due_day_brings_back_any_entry_that_isnt_done() {
    let h = Harness::new();
    let owner = h.owner.clone();
    let (_, note) = h.post(&owner, json!({ "kind": "note", "title": "Lena's birthday", "due_on": "2026-12-05" })).await;
    let home = h.ok(Method::GET, "/home", &owner, None).await;
    assert_eq!(home["upcoming"][0]["id"], note["id"], "a dated note is coming up");
    assert_eq!(h.get(id(&note)).await["asking"], false);
    h.clock.set(at("2026-12-05T08:00:00Z"));
    let back = h.get(id(&note)).await;
    assert_eq!((back["asking"].clone(), back["surfaced_at"].clone()), (json!(true), json!("2026-12-05T08:00:00.000Z")));
    let day = h.ok(Method::GET, "/days/2026-12-05", &owner, None).await;
    assert_eq!(day["due"][0]["id"], note["id"]);
    h.ok(Method::POST, &format!("/entries/{}/dismiss", id(&note)), &owner, None).await;
    assert_eq!(h.get(id(&note)).await["asking"], false, "a note is put away by dismissing it");

    let (_, task) = h.post(&owner, json!({ "kind": "task", "title": "Was due", "due_on": "2026-12-05" })).await;
    assert_eq!(h.get(id(&task)).await["asking"], true, "UTC 08:00 has come");
    h.ok(Method::PATCH, &format!("/entries/{}", id(&task)), &owner, Some(json!({ "done": true }))).await;
    assert_eq!(h.get(id(&task)).await["asking"], false);
}

#[tokio::test]
async fn home_starts_my_day_at_my_midnight() {
    let h = Harness::new();
    let ci = h.agent("ci").await;
    let owner = h.owner.clone();
    // Auckland is UTC+13 in December: 11:00Z is midnight there.
    h.ok(Method::PATCH, "/settings", &owner, Some(json!({ "timezone": "Pacific/Auckland" }))).await;
    h.clock.set(at("2026-12-03T10:30:00Z"));
    h.post(&ci, report("before", "Before my midnight", "none")).await;
    h.clock.set(at("2026-12-03T11:30:00Z"));
    h.post(&ci, report("after", "After my midnight", "none")).await;

    let home = h.ok(Method::GET, "/home", &owner, None).await;
    assert_eq!(home["date"], "2026-12-04");
    let feed: Vec<&str> = home["feed"].as_array().unwrap().iter().map(|e| e["title"].as_str().unwrap()).collect();
    assert_eq!(feed, ["After my midnight"]);
}

// ---------------------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------------------

fn encode(q: &str) -> String {
    q.bytes().map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

async fn search(h: &Harness, token: &str, query: &str) -> Vec<String> {
    let found = h.ok(Method::GET, &format!("/search?{query}"), token, None).await;
    found["entries"].as_array().unwrap().iter().map(|e| e["title"].as_str().unwrap().to_string()).collect()
}

#[tokio::test]
async fn search_finds_words_in_titles_bodies_and_my_margin_notes() {
    let h = Harness::new();
    let ci = h.agent("prod-monitor").await;
    let owner = h.owner.clone();
    let (_, checkout) = h.post(&ci, json!({ "kind": "report", "key": "a", "title": "Checkout latency is up",
        "body": "The tax lookup now runs once per line item.", "labels": ["deploys"] })).await;
    h.post(&owner, json!({ "kind": "task", "title": "Book the passport appointment" })).await;
    let (_, gone) = h.post(&owner, json!({ "kind": "note", "title": "Checkout idea I deleted" })).await;
    h.ok(Method::DELETE, &format!("/entries/{}", id(&gone)), &owner, None).await;
    h.ok(Method::POST, &format!("/entries/{}/notes", id(&checkout)), &owner, Some(json!({ "body": "Ask about cache invalidation" }))).await;

    assert_eq!(search(&h, &owner, "q=tax").await, ["Checkout latency is up"], "a word in the body");
    assert_eq!(search(&h, &owner, "q=invalid").await, ["Checkout latency is up"], "the last word is a prefix, and a note finds its entry");
    assert_eq!(search(&h, &owner, "q=checkout").await, ["Checkout latency is up"], "deleted entries stay out");
    assert_eq!(search(&h, &owner, "q=checkout%20tax").await.len(), 1, "every word is required");
    assert!(search(&h, &owner, "q=checkout%20passport").await.is_empty());
    assert!(search(&h, &owner, "q=checkout&author=owner").await.is_empty(), "filters apply to the entry found");
    assert_eq!(search(&h, &owner, "q=checkout&label=deploys&kind=report").await.len(), 1);
    assert_eq!(search(&h, &owner, "author=owner").await, ["Book the passport appointment"], "no words: just the filters");

    for junk in ["\"", "foo:bar", "-x", "AND", "(", "*", "checkout\" OR \"x"] {
        let (status, _) = h.call(Method::GET, &format!("/search?q={}", encode(junk)), Some(&owner), None).await;
        assert_eq!(status, StatusCode::OK, "{junk}");
    }
    assert_eq!(search(&h, &ci, "q=passport").await, ["Book the passport appointment"], "agents can search");

    // A note on a deleted entry, and a deleted note, find nothing.
    let (_, doomed) = h.post(&owner, json!({ "kind": "note", "title": "Short-lived" })).await;
    h.ok(Method::POST, &format!("/entries/{}/notes", id(&doomed)), &owner, Some(json!({ "body": "zebra" }))).await;
    h.ok(Method::DELETE, &format!("/entries/{}", id(&doomed)), &owner, None).await;
    assert!(search(&h, &owner, "q=zebra").await.is_empty(), "a note on a deleted entry");
    let note = h.ok(Method::POST, &format!("/entries/{}/notes", id(&checkout)), &owner, Some(json!({ "body": "giraffe" }))).await;
    h.ok(Method::DELETE, &format!("/entries/{}", id(&note)), &owner, None).await;
    assert!(search(&h, &owner, "q=giraffe").await.is_empty(), "a deleted note");
}

#[tokio::test]
async fn the_trash_lists_deleted_entries_for_me_only() {
    let h = Harness::new();
    let ci = h.agent("ci").await;
    let owner = h.owner.clone();
    let (_, kept) = h.post(&owner, json!({ "kind": "note", "title": "Kept lighthouse note" })).await;
    let (_, gone) = h.post(&owner, json!({ "kind": "note", "title": "Deleted lighthouse note" })).await;
    h.ok(Method::DELETE, &format!("/entries/{}", id(&gone)), &owner, None).await;

    let trash = h.ok(Method::GET, "/search?deleted=true", &owner, None).await;
    let ids: Vec<i64> = trash["entries"].as_array().unwrap().iter().map(id).collect();
    assert_eq!(ids, [id(&gone)]);
    assert!(trash["entries"][0]["deleted_at"].is_string());
    let found = h.ok(Method::GET, "/search?deleted=true&q=lighthouse", &owner, None).await;
    assert_eq!(found["entries"].as_array().unwrap().len(), 1, "words search the trash too");
    let live = h.ok(Method::GET, "/search?q=lighthouse", &owner, None).await;
    assert_eq!(live["entries"][0]["id"], json!(id(&kept)));
    assert_eq!(live["entries"].as_array().unwrap().len(), 1);
    assert!(live["entries"][0]["deleted_at"].is_null());

    let (status, _) = h.call(Method::GET, "/search?deleted=true", Some(&ci), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = h.call(Method::GET, "/entries?deleted=true", Some(&owner), None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "the trash is only on search");
}

#[tokio::test]
async fn search_follows_edits_and_restores() {
    let h = Harness::new();
    let owner = h.owner.clone();
    let (_, e) = h.post(&owner, json!({ "kind": "note", "title": "Old wording" })).await;
    h.ok(Method::PATCH, &format!("/entries/{}", id(&e)), &owner, Some(json!({ "title": "New wording" }))).await;
    assert!(search(&h, &owner, "q=old").await.is_empty());
    assert_eq!(search(&h, &owner, "q=new").await, ["New wording"]);
    h.ok(Method::DELETE, &format!("/entries/{}", id(&e)), &owner, None).await;
    assert!(search(&h, &owner, "q=new").await.is_empty());
    h.ok(Method::POST, &format!("/entries/{}/restore", id(&e)), &owner, None).await;
    assert_eq!(search(&h, &owner, "q=new").await, ["New wording"]);
}

// ---------------------------------------------------------------------------------------
// Days
// ---------------------------------------------------------------------------------------

#[tokio::test]
async fn a_day_lists_what_happened_in_my_timezone_with_bursts_folded() {
    let h = Harness::new();
    let ci = h.agent("ci").await;
    let owner = h.owner.clone();
    // Auckland is UTC+13 in December: 4 December there runs from 11:00Z on the 3rd.
    h.ok(Method::PATCH, "/settings", &owner, Some(json!({ "timezone": "Pacific/Auckland" }))).await;
    let at_ = |t: &str| at(&format!("2026-12-03T{t}:00Z"));
    h.clock.set(at_("10:30"));
    h.post(&ci, report("before", "The day before", "none")).await;
    h.clock.set(at_("11:30"));
    let (_, rep) = h.post(&ci, report("a", "Report v0", "none")).await;
    for (t, v) in [("11:40", 1), ("11:45", 2), ("11:50", 3)] {
        h.clock.set(at_(t));
        h.post(&ci, report("a", &format!("Report v{v}"), "none")).await;
    }
    h.clock.set(at_("12:00"));
    let note = h.ok(Method::POST, &format!("/entries/{}/notes", id(&rep)), &owner, Some(json!({ "body": "Ask why" }))).await;
    h.clock.set(at_("12:10"));
    h.post(&ci, report("a", "Report v4", "none")).await;
    h.clock.set(at_("12:12"));
    h.ok(Method::PATCH, &format!("/entries/{}", id(&rep)), &owner, Some(json!({ "title": "Mine" }))).await;
    h.clock.set(at_("12:14"));
    h.ok(Method::PATCH, &format!("/entries/{}", id(&note)), &owner, Some(json!({ "body": "Ask why, again" }))).await;
    h.clock.set(at_("12:20"));
    let (_, gone) = h.post(&owner, json!({ "kind": "note", "title": "Gone" })).await;
    h.clock.set(at_("12:30"));
    h.ok(Method::DELETE, &format!("/entries/{}", id(&gone)), &owner, None).await;

    let day = h.ok(Method::GET, "/days/2026-12-04", &owner, None).await;
    let rows: Vec<(String, String, usize, bool, bool)> = day["happened"].as_array().unwrap().iter().map(|r| (
        r["action"].as_str().unwrap().to_string(),
        r["title"].as_str().unwrap().to_string(),
        r["events"].as_array().unwrap().len(),
        r["on_note"].as_bool().unwrap(),
        r["deleted"].as_bool().unwrap(),
    )).collect();
    let row = |a: &str, t: &str, n, note, del| (a.to_string(), t.to_string(), n, note, del);
    assert_eq!(rows, [
        row("created", "Mine", 1, false, false),
        row("edited", "Mine", 3, false, false),
        row("created", "Mine", 1, true, false),
        row("edited", "Mine", 1, false, false),
        row("edited", "Mine", 1, false, false),
        row("edited", "Mine", 1, true, false),
        row("created", "Gone", 1, false, true),
        row("deleted", "Gone", 1, false, true),
    ], "edits in a row by one author fold; another author, or an edit to my note, starts a new row; rows name the entry as it is now");
    assert_eq!(day["happened"][2]["entry_id"], id(&rep), "a note's row opens the entry it is on");
    assert_eq!(day["happened"][2]["events"][0]["entry_id"], id(&note));
    assert_eq!(day["happened"][1]["at"], "2026-12-03T11:50:00.000Z", "a folded row is at its last edit");

    let before = h.ok(Method::GET, "/days/2026-12-03", &ci, None).await;
    let titles: Vec<&str> = before["happened"].as_array().unwrap().iter().map(|r| r["title"].as_str().unwrap()).collect();
    assert_eq!(titles, ["The day before"], "agents can read days too");

    let month = h.ok(Method::GET, "/calendar?month=2026-12", &owner, None).await;
    let marked: Vec<&String> = month["days"].as_object().unwrap().keys().collect();
    assert_eq!(marked, ["2026-12-03", "2026-12-04"], "local days, not UTC ones");
    let mark = &month["days"]["2026-12-04"];
    assert_eq!(mark["happened"], day["happened"].as_array().unwrap().len(), "the calendar counts the day's rows, folded the same way");
    let actors: Vec<&str> = mark["actors"].as_array().unwrap().iter().map(|a| a["kind"].as_str().unwrap()).collect();
    assert_eq!(actors, ["agent", "owner"], "who changed something, in order of their first change, once each");
    assert_eq!(mark["actors"][0]["name"], "ci");
}

#[tokio::test]
async fn a_day_ahead_shows_what_is_due_and_what_comes_back() {
    let h = Harness::new();
    let ci = h.agent("ci").await;
    let owner = h.owner.clone();
    h.post(&owner, json!({ "kind": "task", "title": "Open due", "due_on": "2026-12-05" })).await;
    let (_, done) = h.post(&owner, json!({ "kind": "task", "title": "Done due", "due_on": "2026-12-05" })).await;
    h.ok(Method::PATCH, &format!("/entries/{}", id(&done)), &owner, Some(json!({ "done": true }))).await;
    let (_, done_later) = h.post(&owner, json!({ "kind": "task", "title": "Done early", "due_on": "2026-12-06" })).await;
    h.ok(Method::PATCH, &format!("/entries/{}", id(&done_later)), &owner, Some(json!({ "done": true }))).await;
    let (_, rep) = h.post(&ci, report("r", "Comes back", "normal")).await;
    h.ok(Method::POST, &format!("/entries/{}/snooze", id(&rep)), &owner, Some(json!({ "until": "2026-12-05T08:00:00Z" }))).await;

    let day = h.ok(Method::GET, "/days/2026-12-05", &owner, None).await;
    let due: Vec<&str> = day["due"].as_array().unwrap().iter().map(|e| e["title"].as_str().unwrap()).collect();
    assert_eq!(due, ["Open due", "Done due"], "open first");
    assert_eq!(day["returning"][0]["entry"]["title"], "Comes back");
    assert_eq!(day["returning"][0]["at"], "2026-12-05T08:00:00.000Z");
    assert_eq!(day["happened"], json!([]));

    let month = h.ok(Method::GET, "/calendar?month=2026-12", &owner, None).await;
    let ahead: Vec<(&String, bool)> = month["days"].as_object().unwrap().iter().map(|(d, m)| (d, m["ahead"].as_bool().unwrap())).collect();
    assert_eq!(ahead, [(&"2026-12-03".to_string(), false), (&"2026-12-05".to_string(), true)], "a done task no longer marks its day");
    assert_eq!(month["days"]["2026-12-05"]["happened"], 0, "a day ahead has nothing that happened");

    // Once the snooze has ended it is in that day's feed, not "coming back".
    h.clock.set(at("2026-12-05T09:00:00Z"));
    let day = h.ok(Method::GET, "/days/2026-12-05", &owner, None).await;
    assert_eq!(day["returning"], json!([]));

    let today = h.ok(Method::GET, "/days/today", &owner, None).await;
    assert_eq!(today["date"], "2026-12-05", "today is a day in my timezone");

    for bad in ["/days/2026-13-01", "/days/yesterday", "/calendar?month=2026-13", "/calendar?month=dec"] {
        assert_eq!(h.call(Method::GET, bad, Some(&owner), None).await.0, StatusCode::BAD_REQUEST, "{bad}");
    }
}

#[tokio::test]
async fn a_label_narrows_home_days_and_the_calendar() {
    let h = Harness::new();
    let ci = h.agent("ci").await;
    let owner = h.owner.clone();
    let (_, work) = h.post(&ci, json!({ "kind": "report", "key": "w", "title": "Work report", "labels": ["work"], "attention": "normal" })).await;
    h.post(&ci, json!({ "kind": "report", "key": "o", "title": "Other report", "attention": "normal" })).await;
    let (_, later) = h.post(&ci, json!({ "kind": "report", "key": "l", "title": "Snoozed, unlabelled", "attention": "normal" })).await;
    h.ok(Method::POST, &format!("/entries/{}/snooze", id(&later)), &owner, Some(json!({ "until": "2026-12-07T08:00:00Z" }))).await;
    h.post(&owner, json!({ "kind": "task", "title": "Work task", "labels": ["work"], "due_on": "2026-12-05" })).await;
    h.post(&owner, json!({ "kind": "task", "title": "Home task", "due_on": "2026-12-06" })).await;
    // A note of mine on the work report counts as the report's.
    h.ok(Method::POST, &format!("/entries/{}/notes", id(&work)), &owner, Some(json!({ "body": "Margin" }))).await;

    let titles = |list: &Value| -> Vec<String> { list.as_array().unwrap().iter().map(|e| e["title"].as_str().unwrap().to_string()).collect() };
    let home = h.ok(Method::GET, "/home?label=work", &owner, None).await;
    assert_eq!(titles(&home["feed"]), ["Work report"]);
    assert_eq!(titles(&home["tasks"]), ["Work task"]);
    assert_eq!(titles(&home["upcoming"]), ["Work task"]);
    assert_eq!(titles(&h.ok(Method::GET, "/home", &owner, None).await["feed"]).len(), 3, "no label, no filter");
    assert_eq!(h.ok(Method::GET, "/days/2026-12-07", &owner, None).await["returning"].as_array().unwrap().len(), 1);
    assert_eq!(h.ok(Method::GET, "/days/2026-12-07?label=work", &owner, None).await["returning"], json!([]));

    let day = h.ok(Method::GET, "/days/2026-12-03?label=work", &owner, None).await;
    let happened: Vec<(&str, &str, bool)> = day["happened"].as_array().unwrap().iter()
        .map(|r| (r["title"].as_str().unwrap(), r["action"].as_str().unwrap(), r["on_note"].as_bool().unwrap())).collect();
    assert_eq!(happened, [("Work report", "created", false), ("Work task", "created", false), ("Work report", "created", true)]);
    let ahead = h.ok(Method::GET, "/days/2026-12-05?label=work", &owner, None).await;
    assert_eq!(titles(&ahead["due"]), ["Work task"]);
    assert!(h.ok(Method::GET, "/days/2026-12-06?label=work", &owner, None).await["due"].as_array().unwrap().is_empty());

    let month = h.ok(Method::GET, "/calendar?month=2026-12&label=work", &owner, None).await;
    let marked: Vec<&String> = month["days"].as_object().unwrap().keys().collect();
    assert_eq!(marked, ["2026-12-03", "2026-12-05"], "the 6th and 7th have only unlabelled things");
    let month = h.ok(Method::GET, "/calendar?month=2026-12&label=nothing", &owner, None).await;
    assert_eq!(month["days"], json!({}));
}

// ---------------------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------------------

async fn label_ids(h: &Harness) -> std::collections::BTreeMap<String, (i64, i64)> {
    let list = h.ok(Method::GET, "/labels", &h.owner, None).await;
    list["labels"].as_array().unwrap().iter()
        .map(|l| (l["name"].as_str().unwrap().to_string(), (l["id"].as_i64().unwrap(), l["count"].as_i64().unwrap())))
        .collect()
}

#[tokio::test]
async fn i_can_rename_and_merge_labels() {
    let h = Harness::new();
    let ci = h.agent("ci").await;
    let owner = h.owner.clone();
    let (_, r1) = h.post(&ci, json!({ "kind": "report", "key": "1", "title": "One", "labels": ["deploys", "prod", "prod-env"] })).await;
    let (_, r2) = h.post(&ci, json!({ "kind": "report", "key": "2", "title": "Two", "labels": ["prod-env"] })).await;
    let (_, mine) = h.post(&owner, json!({ "kind": "note", "title": "Mine", "labels": ["deploy"] })).await;
    let ids = label_ids(&h).await;
    let labels_of = |e: Value| e["labels"].clone();

    // Renaming onto a name in use points at merge.
    let (status, err) = h.call(Method::PATCH, &format!("/labels/{}", ids["deploy"].0), Some(&owner), Some(json!({ "name": "deploys" }))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(err.to_string().contains("merge"), "{err}");

    h.ok(Method::POST, &format!("/labels/{}/merge", ids["deploy"].0), &owner, Some(json!({ "into": ids["deploys"].0 }))).await;
    let merged = h.ok(Method::POST, &format!("/labels/{}/merge", ids["prod-env"].0), &owner, Some(json!({ "into": ids["prod"].0 }))).await;
    assert_eq!(merged["count"], 2);
    assert_eq!(labels_of(h.get(id(&r1)).await), json!(["deploys", "prod"]), "an entry with both keeps one");
    assert_eq!(labels_of(h.get(id(&r2)).await), json!(["prod"]));
    assert_eq!(labels_of(h.get(id(&mine)).await), json!(["deploys"]));

    let renamed = h.ok(Method::PATCH, &format!("/labels/{}", ids["prod"].0), &owner, Some(json!({ "name": "#Production" }))).await;
    assert_eq!(renamed["name"], "production", "the same rules as an entry's labels");
    assert_eq!(labels_of(h.get(id(&r2)).await), json!(["production"]));
    let ids_after: Vec<String> = label_ids(&h).await.into_keys().collect();
    assert_eq!(ids_after, ["deploys", "production"]);
    assert_eq!(h.actions(id(&r1)).await, ["created"], "entry history doesn't record it");

    let label = ids["deploys"].0;
    for (method, path, body, want) in [
        (Method::POST, format!("/labels/{label}/merge"), json!({ "into": label }), StatusCode::BAD_REQUEST),
        (Method::POST, format!("/labels/{label}/merge"), json!({ "into": 999 }), StatusCode::NOT_FOUND),
        (Method::PATCH, "/labels/999".to_string(), json!({ "name": "x" }), StatusCode::NOT_FOUND),
        (Method::PATCH, format!("/labels/{label}"), json!({ "name": "has space" }), StatusCode::BAD_REQUEST),
    ] {
        assert_eq!(h.call(method.clone(), &path, Some(&owner), Some(body)).await.0, want, "{method} {path}");
    }
}

// ---------------------------------------------------------------------------------------
// Web
// ---------------------------------------------------------------------------------------

#[tokio::test]
async fn every_response_carries_a_strict_csp() {
    let h = Harness::new();
    for path in ["/", "/api/v1/me", "/entries/3"] {
        let res = h.app.clone().oneshot(Request::get(path).body(Body::empty()).unwrap()).await.unwrap();
        let csp = res.headers().get("content-security-policy").unwrap().to_str().unwrap();
        assert!(csp.contains("script-src 'self';"), "{path}: {csp}");
        assert!(!csp.contains("unsafe-inline"));
        assert_eq!(res.headers().get("x-content-type-options").unwrap(), "nosniff");
    }
}

#[tokio::test]
async fn the_agent_guides_are_public() {
    let h = Harness::new();
    for path in ["/api/v1/docs/filing.md", "/api/v1/docs/api.md"] {
        let res = h.app.clone().oneshot(Request::get(path).body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(res.status(), StatusCode::OK, "{path}");
    }
}

// ---------------------------------------------------------------------------------------
// Push, scheduler and quiet agents
// ---------------------------------------------------------------------------------------

#[tokio::test]
async fn vapid_key_and_push_subscriptions_crud_and_validation() {
    let h = Harness::new();
    let k1 = h.ok(Method::GET, "/push/vapid-key", &h.owner, None).await["public_key"].as_str().unwrap().to_string();
    let k2 = h.ok(Method::GET, "/push/vapid-key", &h.owner, None).await["public_key"].as_str().unwrap().to_string();
    assert!(!k1.is_empty());
    assert_eq!(k1, k2, "VAPID public key is persisted across calls");

    let sub_id = h.subscribe_push("https://push.example/device-a").await;
    let same_id = h.subscribe_push("https://push.example/device-a").await;
    assert_eq!(sub_id, same_id, "same endpoint upserts in place");

    let list = h.ok(Method::GET, "/push/subscriptions", &h.owner, None).await;
    assert_eq!(list["subscriptions"].as_array().unwrap().len(), 1);
    assert_eq!(list["subscriptions"][0]["user_agent"], "iPhone");

    let (status, _) = h.call(Method::DELETE, &format!("/push/subscriptions/{sub_id}"), Some(&h.owner), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = h.call(Method::DELETE, &format!("/push/subscriptions/{sub_id}"), Some(&h.owner), None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    for bad_body in [
        json!({ "endpoint": "http://insecure.example/1", "p256dh": VALID_P256DH, "auth": VALID_AUTH }),
        json!({ "endpoint": "https://push.example/1", "p256dh": "not-a-key", "auth": VALID_AUTH }),
        json!({ "endpoint": "https://push.example/1", "p256dh": VALID_P256DH, "auth": "short" }),
    ] {
        let (status, _) = h.call(Method::POST, "/push/subscriptions", Some(&h.owner), Some(bad_body)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
}

#[tokio::test]
async fn urgent_entries_push_once_on_file_reraise_and_snooze_end() {
    let h = Harness::new();
    let monitor = h.agent("prod-monitor").await;
    h.subscribe_push("https://push.example/iphone").await;

    // Normal entries never push.
    h.post(&monitor, report("daily", "All green", "normal")).await;
    assert_eq!(h.tick().await.pushes_sent, 0);
    assert!(h.push.take().is_empty());

    // Urgent entry pushes once on file, and never again on repeated ticks or routine edits.
    let (_, urgent) = h.post(&monitor, report("inc-1", "Checkout p95 up 40%", "urgent")).await;
    let eid = id(&urgent);
    assert_eq!(h.tick().await.pushes_sent, 1);
    let sent = h.push.take();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].1.entry_id, eid);
    assert_eq!(sent[0].1.title, "Checkout p95 up 40%");
    assert_eq!(sent[0].1.url, format!("/entries/{eid}"));

    assert_eq!(h.tick().await.pushes_sent, 0, "second tick sends nothing extra");
    h.post(&monitor, report("inc-1", "Checkout p95 up 45%", "urgent")).await;
    assert_eq!(h.tick().await.pushes_sent, 0, "same-level refresh doesn't re-push");

    // Dismissing then re-raising pushes again, even at the same frozen timestamp.
    h.ok(Method::POST, &format!("/entries/{eid}/dismiss"), &h.owner, None).await;
    h.post(&monitor, json!({ "kind": "report", "key": "inc-1", "title": "Checkout down", "attention": "urgent", "reraise": true })).await;
    assert_eq!(h.tick().await.pushes_sent, 1);
    assert_eq!(h.push.take()[0].1.title, "Checkout down");
    assert_eq!(h.tick().await.pushes_sent, 0);

    // Snoozing suppresses push until the snooze ends, then pushes exactly once.
    let until = (h.clock.now() + Duration::minutes(60)).to_rfc3339();
    h.ok(Method::POST, &format!("/entries/{eid}/snooze"), &h.owner, Some(json!({ "until": until }))).await;
    h.advance(30);
    assert_eq!(h.tick().await.pushes_sent, 0);
    h.advance(30);
    assert_eq!(h.tick().await.pushes_sent, 1);
    assert_eq!(h.push.take()[0].1.entry_id, eid);
    assert_eq!(h.tick().await.pushes_sent, 0, "running scheduler twice sends none extra");
}

#[tokio::test]
async fn each_device_takes_only_the_pushes_its_level_lets_through() {
    let h = Harness::new();
    let monitor = h.agent("prod-monitor").await;
    for (endpoint, level) in [("off", "off"), ("urgent", "urgent"), ("all", "all")] {
        let sub = h.subscribe_push(&format!("https://push.example/{endpoint}")).await;
        h.ok(Method::PATCH, &format!("/push/subscriptions/{sub}"), &h.owner, Some(json!({ "level": level }))).await;
    }
    let endpoints = |sent: Vec<(String, PushPayload)>| -> Vec<String> {
        let mut e: Vec<String> = sent.into_iter().map(|(e, _)| e.trim_start_matches("https://push.example/").to_string()).collect();
        e.sort();
        e
    };

    // An agent's normal entry reaches only the All device, once.
    let (_, normal) = h.post(&monitor, report("daily", "All green", "normal")).await;
    assert_eq!(h.tick().await.pushes_sent, 1);
    let sent = h.push.take();
    assert_eq!(sent[0].1.entry_id, id(&normal));
    assert_eq!(sent[0].1.level, Level::Normal);
    assert_eq!(endpoints(sent), ["all"]);
    assert_eq!(h.tick().await.pushes_sent, 0, "second tick sends nothing again");

    // An urgent entry reaches the Urgent and All devices, never the Off one.
    h.post(&monitor, report("inc-1", "Checkout down", "urgent")).await;
    h.tick().await;
    let sent = h.push.take();
    assert!(sent.iter().all(|(_, p)| p.level == Level::Urgent));
    assert_eq!(endpoints(sent), ["all", "urgent"]);

    // My own normal entry, and an agent's entry that doesn't ask, push nowhere.
    h.post(&h.owner, json!({ "kind": "task", "title": "Buy milk", "attention": "normal" })).await;
    h.post(&monitor, report("log", "Backup ran", "none")).await;
    assert_eq!(h.tick().await.pushes_sent, 0);
    assert!(h.push.take().is_empty());
}

async fn subscribe_all(h: &Harness, endpoint: &str) -> i64 {
    let sub = h.subscribe_push(endpoint).await;
    h.ok(Method::PATCH, &format!("/push/subscriptions/{sub}"), &h.owner, Some(json!({ "level": "all" }))).await;
    sub
}

#[tokio::test]
async fn capturing_something_asking_wakes_the_scheduler() {
    let h = Harness::new();
    let woken = || async { tokio::time::timeout(std::time::Duration::from_millis(100), h.state.scheduler_wake.notified()).await.is_ok() };
    h.ok(Method::POST, "/capture", &h.owner, Some(json!({ "text": "ping Lena" }))).await;
    assert!(!woken().await, "a capture that doesn't ask leaves the scheduler alone");
    h.ok(Method::POST, "/capture", &h.owner, Some(json!({ "text": "! [] call Lena" }))).await;
    assert!(woken().await, "an urgent capture wakes the scheduler");
}

#[tokio::test]
async fn an_urgent_due_task_reaches_urgent_devices() {
    let h = Harness::new();
    h.subscribe_push("https://push.example/urgent").await;
    h.post(&h.owner, json!({ "kind": "task", "title": "Pay rent", "due_on": "2026-12-04", "attention": "urgent" })).await;
    assert_eq!(h.tick().await.pushes_sent, 1, "asking urgent from the start pushes now");
    h.push.take();
    h.clock.set(at("2026-12-04T08:00:00Z"));
    assert_eq!(h.tick().await.pushes_sent, 1, "the due morning surfaces it again, as a reminder");
    assert_eq!(h.tick().await.pushes_sent, 0);
}

#[tokio::test]
async fn quiet_agent_notes_and_agent_edits_to_my_entries_push_to_all_devices() {
    let h = Harness::new();
    let agent = h.ok(Method::POST, "/agents", &h.owner, Some(json!({ "name": "prod-monitor", "expected_interval_minutes": 60 }))).await;
    let token = agent["token"].as_str().unwrap().to_string();
    subscribe_all(&h, "https://push.example/all").await;
    h.subscribe_push("https://push.example/urgent").await;

    h.advance(61);
    assert_eq!(h.tick().await.quiet_filed, 1);
    assert_eq!(h.tick().await.pushes_sent, 1, "the quiet note is a system entry at normal");
    let sent = h.push.take();
    assert_eq!(sent[0].0, "https://push.example/all");
    assert!(sent[0].1.body.starts_with("Sidenote"));
    assert_eq!(h.tick().await.pushes_sent, 0);

    // My own entry, then an agent raises it to normal.
    let (_, mine) = h.post(&h.owner, json!({ "kind": "note", "title": "Mine", "attention": "normal" })).await;
    assert_eq!(h.tick().await.pushes_sent, 0, "my own normal entry doesn't ping me");
    h.ok(Method::GET, "/me", &token, None).await;
    h.ok(Method::PATCH, &format!("/entries/{}", id(&mine)), &token, Some(json!({ "attention": "normal", "reraise": true }))).await;
    h.tick().await;
    let sent = h.push.take();
    assert!(sent.iter().any(|(e, p)| e == "https://push.example/all" && p.entry_id == id(&mine)), "{sent:?}");
}

#[tokio::test]
async fn transient_push_failures_retry_with_backoff_and_never_double_push() {
    let h = Harness::new();
    let monitor = h.agent("prod-monitor").await;
    h.subscribe_push("https://push.example/good").await;
    h.subscribe_push("https://push.example/flaky").await;
    h.push.set_flaky("https://push.example/flaky", true);

    h.post(&monitor, report("inc-1", "DB down", "urgent")).await;
    assert_eq!(h.tick().await.pushes_sent, 1);
    assert_eq!(h.push.take().len(), 1, "the good device got it");
    assert_eq!(h.tick().await.pushes_sent, 0, "retries wait for their backoff");

    h.advance(1);
    assert_eq!(h.tick().await.pushes_sent, 0, "still failing");
    h.push.set_flaky("https://push.example/flaky", false);
    h.advance(4);
    assert_eq!(h.tick().await.pushes_sent, 0, "second backoff is five minutes");
    h.advance(1);
    assert_eq!(h.tick().await.pushes_sent, 1, "the flaky device gets it once it recovers");
    let sent = h.push.take();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].0, "https://push.example/flaky", "the device that already had it isn't pushed again");
    h.advance(120);
    assert_eq!(h.tick().await.pushes_sent, 0, "nothing more is queued");
}

#[tokio::test]
async fn push_retries_stop_at_the_attempt_limit_and_when_the_entry_is_dealt_with() {
    let h = Harness::new();
    let monitor = h.agent("prod-monitor").await;
    h.subscribe_push("https://push.example/flaky").await;
    h.push.set_flaky("https://push.example/flaky", true);
    h.post(&monitor, report("inc-1", "DB down", "urgent")).await;
    for _ in 0..8 {
        h.tick().await;
        h.advance(61);
    }
    h.push.set_flaky("https://push.example/flaky", false);
    h.advance(61);
    assert_eq!(h.tick().await.pushes_sent, 0, "gave up after the attempt limit");

    // A retry for an entry I dismissed meanwhile is dropped.
    h.push.set_flaky("https://push.example/flaky", true);
    let (_, second) = h.post(&monitor, report("inc-2", "Disk full", "urgent")).await;
    h.tick().await;
    h.ok(Method::POST, &format!("/entries/{}/dismiss", id(&second)), &h.owner, None).await;
    h.push.set_flaky("https://push.example/flaky", false);
    h.advance(2);
    assert_eq!(h.tick().await.pushes_sent, 0);

    // A dead subscription is pruned rather than retried.
    h.push.mark_gone("https://push.example/flaky");
    h.post(&monitor, report("inc-3", "Again", "urgent")).await;
    h.tick().await;
    let list = h.ok(Method::GET, "/push/subscriptions", &h.owner, None).await;
    assert!(list["subscriptions"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn push_subscription_level_defaults_to_urgent_and_only_takes_the_three_levels() {
    let h = Harness::new();
    let sub = h.subscribe_push("https://push.example/iphone").await;
    let list = h.ok(Method::GET, "/push/subscriptions", &h.owner, None).await;
    assert_eq!(list["subscriptions"][0]["level"], "urgent", "devices start on urgent, as before levels existed");

    let path = format!("/push/subscriptions/{sub}");
    for level in ["off", "all", "urgent", "all"] {
        let updated = h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "level": level }))).await;
        assert_eq!(updated["level"], level);
    }
    h.subscribe_push("https://push.example/iphone").await;
    let list = h.ok(Method::GET, "/push/subscriptions", &h.owner, None).await;
    assert_eq!(list["subscriptions"][0]["level"], "all", "subscribing again keeps the level");

    for bad in [json!({ "level": "loud" }), json!({ "level": null }), json!({}), json!({ "level": "all", "x": 1 })] {
        let (status, _) = h.call(Method::PATCH, &path, Some(&h.owner), Some(bad.clone())).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad}");
    }
    let (status, _) = h.call(Method::PATCH, "/push/subscriptions/999", Some(&h.owner), Some(json!({ "level": "all" }))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn concurrent_scheduler_ticks_send_one_push() {
    let h = Harness::new();
    let monitor = h.agent("prod-monitor").await;
    h.subscribe_push("https://push.example/iphone").await;
    h.post(&monitor, report("inc-2", "DB failover", "urgent")).await;

    let reports = join_all((0..4).map(|_| scheduler::tick(&h.state))).await;
    let total_sent: usize = reports.into_iter().map(|r| r.unwrap().pushes_sent).sum();
    assert_eq!(total_sent, 1);
    assert_eq!(h.push.take().len(), 1);
}

#[tokio::test]
async fn gone_push_subscription_is_removed_and_ok_updates_last_ok_at() {
    let h = Harness::new();
    let monitor = h.agent("prod-monitor").await;
    h.subscribe_push("https://push.example/alive").await;
    h.subscribe_push("https://push.example/dead").await;
    h.push.mark_gone("https://push.example/dead");

    h.post(&monitor, report("inc-3", "Disk full", "urgent")).await;
    let report = h.tick().await;
    assert_eq!(report.pushes_sent, 1);

    let list = h.ok(Method::GET, "/push/subscriptions", &h.owner, None).await;
    let subs = list["subscriptions"].as_array().unwrap();
    assert_eq!(subs.len(), 1);
    assert_eq!(subs[0]["endpoint"], "https://push.example/alive");
    assert!(subs[0]["last_ok_at"].is_string());
}

#[tokio::test]
async fn quiet_agent_files_one_system_note_and_clears_when_it_returns() {
    let h = Harness::new();
    let created = h
        .ok(
            Method::POST,
            "/agents",
            &h.owner,
            Some(json!({ "name": "prod-monitor", "expected_interval_minutes": 60 })),
        )
        .await;
    let token = created["token"].as_str().unwrap().to_string();

    // Not quiet yet at T0.
    assert_eq!(h.tick().await.quiet_filed, 0);

    // Missed its 60-minute interval: files exactly one system note.
    h.advance(61);
    assert_eq!(h.tick().await.quiet_filed, 1);
    assert_eq!(h.tick().await.quiet_filed, 0, "second tick doesn't duplicate");
    h.advance(10);
    assert_eq!(h.tick().await.quiet_filed, 0, "later tick doesn't file one per minute");

    let list = h.ok(Method::GET, "/entries?author=system", &h.owner, None).await;
    let entries = list["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 1);
    let note = &entries[0];
    let note_id = id(note);
    assert_eq!(note["author"]["kind"], "system");
    assert_eq!(note["attention"], "normal");
    assert_eq!(note["asking"], true);
    assert!(note["title"].as_str().unwrap().contains("prod-monitor hasn't run"));

    // Agent checks back in: scheduler clears the quiet note's attention.
    h.ok(Method::GET, "/me", &token, None).await;
    assert_eq!(h.tick().await.quiet_filed, 0);
    let cleared = h.get(note_id).await;
    assert_eq!(cleared["attention"], "none");
    assert_eq!(cleared["asking"], false);
    assert_eq!(h.actions(note_id).await, ["created", "edited"]);

    // If it goes quiet again in a future spell, a fresh note is filed.
    h.advance(61);
    assert_eq!(h.tick().await.quiet_filed, 1);
    let list2 = h.ok(Method::GET, "/entries?author=system", &h.owner, None).await;
    assert_eq!(list2["entries"].as_array().unwrap().len(), 2);
}

/// Polls all futures together so the requests overlap on the blocking pool.
async fn join_all<F: std::future::Future>(futures: impl Iterator<Item = F>) -> Vec<F::Output> {
    let mut pinned: Vec<_> = futures.map(Box::pin).collect();
    let mut results: Vec<Option<F::Output>> = (0..pinned.len()).map(|_| None).collect();
    std::future::poll_fn(|cx| {
        let mut pending = false;
        for (i, f) in pinned.iter_mut().enumerate() {
            if results[i].is_none() {
                match f.as_mut().poll(cx) {
                    std::task::Poll::Ready(v) => results[i] = Some(v),
                    std::task::Poll::Pending => pending = true,
                }
            }
        }
        if pending { std::task::Poll::Pending } else { std::task::Poll::Ready(()) }
    })
    .await;
    results.into_iter().map(Option::unwrap).collect()
}

// ---------------------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------------------

#[tokio::test]
async fn context_is_mine_to_write_and_every_agent_reads_it() {
    let h = Harness::new();
    let token = h.agent("daily-briefing").await;
    h.context_item(json!({ "section": "goal", "title": "Ship Projections before February", "due_on": "2027-02-01" })).await;
    h.context_item(json!({ "section": "project", "title": "Platform Initiative", "status": "at_risk", "label": "#Platform" })).await;
    h.context_item(json!({ "section": "now", "title": "Projections demo on Thursday" })).await;

    let context = h.ok(Method::GET, "/context", &token, None).await;
    let items = context["items"].as_array().unwrap();
    let sections: Vec<&str> = items.iter().map(|i| i["section"].as_str().unwrap()).collect();
    assert_eq!(sections, ["now", "goal", "project"], "fastest-changing sections first");
    assert_eq!(items[2]["label"], "platform");
    assert_eq!(context["updated_at"], items[0]["updated_at"]);

    let (status, _) = h.call(Method::POST, "/context/items", Some(&token), Some(json!({ "section": "goal", "title": "x" }))).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn context_fields_must_fit_their_section() {
    let h = Harness::new();
    let bad = [
        json!({ "section": "mood", "title": "x" }),
        json!({ "section": "project", "title": "x", "status": "worry" }),
        json!({ "section": "person", "title": "x", "status": "on_track" }),
        json!({ "section": "goal", "title": "x", "label": "work" }),
        json!({ "section": "person", "title": "x", "due_on": "2027-01-01" }),
        json!({ "section": "goal", "title": "x", "agent_id": 1 }),
        json!({ "section": "preference", "title": "x", "agent_id": 999 }),
        json!({ "section": "goal", "title": " " }),
    ];
    for item in bad {
        let (status, _) = h.call(Method::POST, "/context/items", Some(&h.owner), Some(item.clone())).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{item}");
    }

    // Moving a project to Radar drops its health and label, which Radar doesn't use.
    let item = h.context_item(json!({ "section": "project", "title": "Fabric", "status": "at_risk", "label": "fabric" })).await;
    let moved = h
        .ok(Method::PATCH, &format!("/context/items/{}", id(&item)), &h.owner, Some(json!({ "section": "radar", "status": "worry" })))
        .await;
    assert_eq!(moved["status"], "worry");
    assert_eq!(moved["label"], Value::Null);
}

#[tokio::test]
async fn agents_read_what_applies_to_them_in_one_markdown_document() {
    let h = Harness::new();
    let brief = h.agent("daily-briefing").await;
    let monitor = h.agent("prod-monitor").await;
    let agents = h.ok(Method::GET, "/agents", &h.owner, None).await;
    let brief_id = agents["agents"].as_array().unwrap().iter().find(|a| a["name"] == "daily-briefing").unwrap()["id"].clone();

    h.context_item(json!({ "section": "preference", "title": "Skip coffee breaks", "agent_id": brief_id })).await;
    h.context_item(json!({ "section": "preference", "title": "Write in English" })).await;
    h.context_item(json!({ "section": "radar", "title": "Fabric stalls while I'm out", "status": "worry", "body": "Nobody else knows the runtime." })).await;
    h.context_item(json!({ "section": "now", "title": "Off last week", "due_on": "2026-12-01" })).await;
    let archived = h.context_item(json!({ "section": "goal", "title": "Old goal" })).await;
    h.ok(Method::PATCH, &format!("/context/items/{}", id(&archived)), &h.owner, Some(json!({ "archived": true }))).await;

    let for_brief = h.text("/context.md", &brief).await;
    assert!(for_brief.contains("## Working with me"));
    assert!(for_brief.contains("**Skip coffee breaks**"));
    assert!(for_brief.contains("**Write in English**"));
    assert!(for_brief.contains("Worry: **Fabric stalls while I'm out**"));
    assert!(for_brief.contains("  Nobody else knows the runtime."));
    assert!(!for_brief.contains("Off last week"), "a lapsed Now item is left out");
    assert!(!for_brief.contains("Old goal"), "archived items are left out");

    let for_monitor = h.text("/context.md", &monitor).await;
    assert!(!for_monitor.contains("Skip coffee breaks"), "another agent's preference is left out");
    assert!(for_monitor.contains("Write in English"));

    let preview = h.ok(Method::GET, "/context/preview", &h.owner, None).await;
    assert!(preview["markdown"].as_str().unwrap().contains("only for daily-briefing"));
    assert!(preview["html"].as_str().unwrap().contains("<h2"));
}

#[tokio::test]
async fn context_items_go_stale_and_keep_their_history() {
    let h = Harness::new();
    let item = h.context_item(json!({ "section": "now", "title": "Interviewing this week" })).await;
    let path = format!("/context/items/{}", id(&item));
    assert_eq!(item["stale"], false);

    h.advance(8 * 24 * 60);
    let stale = h.ok(Method::GET, "/context", &h.owner, None).await;
    assert_eq!(stale["items"][0]["stale"], true, "Now goes stale after a week");
    let reviewed = h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "reviewed": true }))).await;
    assert_eq!(reviewed["stale"], false);
    assert_eq!(reviewed["updated_at"], item["updated_at"], "confirming isn't a change");

    h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "title": "Interviewing two candidates" }))).await;
    // Reordering is not history.
    h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "position": 0.5 }))).await;
    // An edit that changes nothing leaves no revision.
    h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "title": "Interviewing two candidates" }))).await;

    let history = h.ok(Method::GET, &format!("{path}/history"), &h.owner, None).await;
    let revisions = history["revisions"].as_array().unwrap();
    let actions: Vec<&str> = revisions.iter().map(|r| r["action"].as_str().unwrap()).collect();
    assert_eq!(actions, ["edited", "reviewed", "created"]);

    let first = revisions.last().unwrap()["id"].as_i64().unwrap();
    let restored = h.ok(Method::POST, &format!("/context/revisions/{first}/restore"), &h.owner, None).await;
    assert_eq!(restored["title"], "Interviewing this week");
    let history = h.ok(Method::GET, &format!("{path}/history"), &h.owner, None).await;
    assert_eq!(history["revisions"][0]["action"], "reverted");

    let (status, _) = h.call(Method::GET, "/context/items/999/history", Some(&h.owner), None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

// ---------------------------------------------------------------------------------------
// Observations
// ---------------------------------------------------------------------------------------

fn observation(key: &str, title: &str) -> Value {
    json!({ "key": key, "section": "project", "title": title, "body": "Six Fabric PRs reviewed, none written." })
}

#[tokio::test]
async fn agents_keep_one_observation_per_key_and_reposting_counts_as_seen() {
    let h = Harness::new();
    let brief = h.agent("daily-briefing").await;
    let (status, first) =
        h.call(Method::POST, "/observations", Some(&brief), Some(observation("fabric-reviews", "Fabric moved into your reviews"))).await;
    assert_eq!(status, StatusCode::CREATED, "{first}");
    assert_eq!(first["seen_count"], 1);

    h.advance(24 * 60);
    let (status, again) =
        h.call(Method::POST, "/observations", Some(&brief), Some(observation("fabric-reviews", "Fabric moved into your reviews"))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(again["id"], first["id"]);
    assert_eq!(again["seen_count"], 2);
    assert_eq!(again["updated_at"], first["updated_at"], "seeing it again isn't a change");
    assert_ne!(again["last_seen_at"], first["last_seen_at"]);

    // Observations never reach the feed.
    let home = h.ok(Method::GET, "/home", &h.owner, None).await;
    assert!(home["feed"].as_array().unwrap().is_empty());

    // The owner writes Context instead, and only the writer withdraws.
    let (status, _) =
        h.call(Method::POST, "/observations", Some(&h.owner), Some(observation("x", "x"))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let monitor = h.agent("prod-monitor").await;
    let path = format!("/observations/{}", id(&first));
    assert_eq!(h.call(Method::DELETE, &path, Some(&monitor), None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(h.call(Method::DELETE, &path, Some(&brief), None).await.0, StatusCode::NO_CONTENT);
    let list = h.ok(Method::GET, "/observations", &monitor, None).await;
    assert!(list["observations"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn every_agent_reads_every_observation_with_my_verdicts() {
    let h = Harness::new();
    let brief = h.agent("daily-briefing").await;
    let monitor = h.agent("prod-monitor").await;
    let post = |key: &'static str, title: &'static str| {
        let brief = brief.clone();
        let h = &h;
        async move { h.call(Method::POST, "/observations", Some(&brief), Some(observation(key, title))).await.1 }
    };
    let confirmed = post("a", "Thais gets answers within the hour").await;
    let corrected = post("b", "Fabric is your project now").await;
    let dismissed = post("c", "You like long briefs").await;
    post("d", "Reviews cluster on Tuesdays").await;
    let adopted = post("e", "Projections slipped twice in standups").await;

    let verdict = |id: i64, body: Value| {
        let h = &h;
        async move { h.call(Method::POST, &format!("/observations/{id}/verdict"), Some(&h.owner), Some(body)).await }
    };
    assert_eq!(verdict(id(&confirmed), json!({ "verdict": "confirmed" })).await.0, StatusCode::OK);
    assert_eq!(verdict(id(&corrected), json!({ "verdict": "corrected" })).await.0, StatusCode::BAD_REQUEST, "a correction needs a note");
    let (_, c) = verdict(id(&corrected), json!({ "verdict": "corrected", "note": "Reviews are a favour to Diana" })).await;
    assert_eq!(c["verdict"], "corrected");
    verdict(id(&dismissed), json!({ "verdict": "dismissed" })).await;
    let (_, a) = verdict(id(&adopted), json!({ "verdict": "adopted" })).await;
    let item = a["adopted_item_id"].as_i64().expect("adopting creates a Context line");

    // A repost keeps my verdict.
    h.call(Method::POST, "/observations", Some(&brief), Some(observation("b", "Fabric is your project now"))).await;
    let unreviewed = h.ok(Method::GET, "/observations?verdict=none", &h.owner, None).await;
    assert_eq!(unreviewed["observations"].as_array().unwrap().len(), 1);

    let text = h.text("/context.md", &monitor).await;
    assert!(text.contains("**Projections slipped twice in standups**"), "the adopted line is mine now");
    assert!(text.contains("## What agents have noticed"));
    let confirmed_at = text.find("### Confirmed by your owner").unwrap();
    let open_at = text.find("### Not yet reviewed").unwrap();
    let refused_at = text.find("### Don't assume these").unwrap();
    assert!(confirmed_at < open_at && open_at < refused_at);
    assert!(text[confirmed_at..open_at].contains("Thais gets answers within the hour"));
    assert!(text[open_at..refused_at].contains("**Reviews cluster on Tuesdays** (unconfirmed, project, daily-briefing"));
    assert!(text[refused_at..].contains("Not true: **Fabric is your project now** (daily-briefing). Your owner says: Reviews are a favour to Diana"));
    assert!(text[refused_at..].contains("Not useful: **You like long briefs**"));
    let adopted_line = h.ok(Method::GET, "/context", &h.owner, None).await;
    assert!(adopted_line["items"].as_array().unwrap().iter().any(|i| i["id"] == item));

    // Unreviewed and unseen for a month: it fades out of what agents read.
    h.advance(31 * 24 * 60);
    let text = h.text("/context.md", &monitor).await;
    assert!(!text.contains("Reviews cluster on Tuesdays"));
    assert!(text.contains("Thais gets answers within the hour"), "confirmed ones don't fade");
}

// ---------------------------------------------------------------------------------------
// Live updates
// ---------------------------------------------------------------------------------------

/// Everything published since the last call, without waiting.
fn drain(rx: &mut tokio::sync::broadcast::Receiver<Change>) -> Vec<Change> {
    std::iter::from_fn(|| rx.try_recv().ok()).collect()
}

#[tokio::test]
async fn writes_are_published_to_open_tabs_and_reads_are_not() {
    let h = Harness::new();
    let token = h.agent("prod-monitor").await;
    let mut rx = h.state.live.subscribe();

    let (_, e) = h.post(&token, report("deploy", "Checkout down", "urgent")).await;
    h.ok(Method::GET, "/home", &h.owner, None).await;
    h.get(id(&e)).await;
    assert_eq!(drain(&mut rx), [Change { topics: vec![Topic::Entries, Topic::Labels], entry: None, origin: None }], "only the post");

    // The tab that acts says who it is, so it can skip its own echo.
    let req = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/entries/{}/dismiss", id(&e)))
        .header("authorization", format!("Bearer {}", h.owner))
        .header("x-sidenote-client", "tab-1")
        .body(Body::empty())
        .unwrap();
    assert!(h.app.clone().oneshot(req).await.unwrap().status().is_success());
    assert_eq!(drain(&mut rx), [Change { topics: vec![Topic::Entries], entry: Some(id(&e)), origin: Some("tab-1".into()) }]);

    // Context, agents, failures, previews and reposts that change nothing.
    h.advance(1);
    h.context_item(json!({ "section": "goal", "title": "Ship live updates" })).await;
    h.ok(Method::PATCH, "/agents/1", &h.owner, Some(json!({ "name": "monitor" }))).await;
    assert_eq!(drain(&mut rx).iter().map(|c| c.topics.clone()).collect::<Vec<_>>(), [vec![Topic::Context], vec![Topic::Agents]]);
    h.call(Method::POST, "/entries", Some(&token), Some(json!({ "kind": "nope" }))).await;
    h.ok(Method::POST, "/capture", &h.owner, Some(json!({ "text": "[] call Lena", "dry_run": true }))).await;
    h.post(&token, report("deploy", "Checkout down", "urgent")).await;
    assert_eq!(drain(&mut rx), [], "nothing changed");
    h.post(&token, report("deploy", "Checkout back up", "none")).await;
    assert_eq!(drain(&mut rx).len(), 1, "a repost that changes something is published");
}

#[tokio::test]
async fn the_scheduler_publishes_ended_snoozes_urgent_pushes_and_quiet_agents() {
    let h = Harness::new();
    h.subscribe_push("https://push.example/phone").await;
    let token = h.agent("prod-monitor").await;
    let (_, e) = h.post(&token, report("latency", "p95 up", "urgent")).await;
    h.ok(Method::POST, &format!("/entries/{}/snooze", id(&e)), &h.owner, Some(json!({ "until": "2026-12-03T10:00:00Z" }))).await;
    h.tick().await;
    let mut rx = h.state.live.subscribe();

    assert_eq!(h.tick().await.snoozes_ended, 0);
    assert_eq!(drain(&mut rx), [], "a pass that changes nothing is quiet");

    h.advance(61);
    let report = h.tick().await;
    assert_eq!((report.snoozes_ended, report.pushes_claimed), (1, 1));
    assert_eq!(drain(&mut rx), [Change { topics: vec![Topic::Entries], entry: None, origin: None }]);
    h.tick().await;
    assert_eq!(drain(&mut rx), [], "running it again publishes nothing more");

    h.ok(Method::PATCH, "/agents/1", &h.owner, Some(json!({ "expected_interval_minutes": 60 }))).await;
    drain(&mut rx);
    h.advance(61);
    assert_eq!(h.tick().await.quiet_filed, 1);
    assert_eq!(drain(&mut rx), [Change { topics: vec![Topic::Entries, Topic::Agents], entry: None, origin: None }]);
}

#[tokio::test]
async fn the_owner_gets_an_event_stream_that_starts_ready_and_carries_changes() {
    let h = Harness::new();
    let req = Request::builder()
        .uri("/api/v1/live")
        .header("authorization", format!("Bearer {}", h.owner))
        .body(Body::empty())
        .unwrap();
    let res = h.app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(res.headers()["content-type"], "text/event-stream");
    let mut body = res.into_body();

    let next = async |body: &mut Body| {
        let frame = tokio::time::timeout(std::time::Duration::from_secs(2), body.frame()).await.unwrap().unwrap().unwrap();
        String::from_utf8(frame.into_data().unwrap().to_vec()).unwrap()
    };
    assert_eq!(next(&mut body).await, "event: ready\ndata: {}\n\n");
    h.post(&h.owner.clone(), json!({ "kind": "note", "title": "Live" })).await;
    assert_eq!(next(&mut body).await, "event: change\ndata: {\"topics\":[\"entries\",\"labels\"]}\n\n");

    h.state.live.close();
    let end = tokio::time::timeout(std::time::Duration::from_secs(2), body.frame()).await.unwrap();
    assert!(end.is_none(), "closing ends the stream");
}

#[tokio::test]
async fn an_agents_capture_is_born_read_unless_it_asks_for_attention() {
    let h = Harness::new();
    let token = h.agent("chat").await;
    let call = |text: &str| h.call(Method::POST, "/capture", Some(&token), Some(json!({ "text": text })));
    let (status, quiet) = call("[] call Lena fri").await;
    assert_eq!(status, StatusCode::CREATED);
    assert!(quiet["read_at"].is_string(), "dictation starts read");
    assert_eq!(quiet["author"]["name"], "chat");
    let (_, loud) = call("! [] call Lena now").await;
    assert!(loud["read_at"].is_null(), "! asks for attention, so it arrives unread");
    let (_, written) = h.post(&token, json!({ "kind": "note", "title": "On my own" })).await;
    assert!(written["read_at"].is_null(), "entries an agent files itself stay unread");
}

#[tokio::test]
async fn context_markdown_marks_each_item_with_its_id() {
    let h = Harness::new();
    let item = h.context_item(json!({ "section": "goal", "title": "Ship Projections" })).await;
    let text = h.text("/context.md", &h.owner.clone()).await;
    assert!(text.contains(&format!("- [#{}] **Ship Projections**", item["id"])), "{text}");
}

#[tokio::test]
async fn capture_only_device_keys_can_only_capture_and_read_me() {
    let h = Harness::new();
    let (status, created) = h.call(Method::POST, "/device-keys", Some(&h.owner), Some(json!({ "name": "iPhone Shortcut" }))).await;
    assert_eq!(status, StatusCode::CREATED);
    let token = created["token"].as_str().unwrap().to_string();
    assert!(token.starts_with("sn_cap_"), "{token}");
    let key_id = created["key"]["id"].as_i64().unwrap();
    assert_eq!(created["key"]["name"], "iPhone Shortcut");
    assert_eq!(created["key"]["scope"], "capture");
    assert!(created["key"]["last_used_at"].is_null());

    // GET /me works and updates last_used_at.
    let (status, me) = h.call(Method::GET, "/me", Some(&token), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me, json!({ "kind": "device_key", "id": key_id, "name": "iPhone Shortcut", "scope": "capture" }));

    let listed = h.ok(Method::GET, "/device-keys", &h.owner, None).await;
    assert_eq!(listed["device_keys"].as_array().unwrap().len(), 1);
    assert!(listed["device_keys"][0]["last_used_at"].is_string());

    // POST /capture works and authors the entry as Owner.
    let (status, entry) = h.call(Method::POST, "/capture", Some(&token), Some(json!({ "text": "[] buy milk #home" }))).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(entry["author"]["kind"], "owner");
    assert_eq!(entry["kind"], "task");
    assert_eq!(entry["title"], "buy milk");
    assert_eq!(entry["labels"], json!(["home"]));

    // Every other route is forbidden (403).
    for (method, path, body) in [
        (Method::GET, "/entries", None),
        (Method::POST, "/entries", Some(json!({ "kind": "note", "title": "Nope" }))),
        (Method::GET, "/home", None),
        (Method::GET, "/context", None),
        (Method::GET, "/context.md", None),
        (Method::GET, "/labels", None),
        (Method::GET, "/observations", None),
        (Method::GET, "/export", None),
        (Method::PATCH, "/me", Some(json!({ "description": "nope" }))),
        (Method::GET, "/device-keys", None),
    ] {
        let (st, _) = h.call(method.clone(), path, Some(&token), body).await;
        assert_eq!(st, StatusCode::FORBIDDEN, "{method} {path}");
    }

    // Revoking immediately invalidates the token (401) and hides it from GET /device-keys.
    let (status, _) = h.call(Method::DELETE, &format!("/device-keys/{key_id}"), Some(&h.owner), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let listed = h.ok(Method::GET, "/device-keys", &h.owner, None).await;
    assert_eq!(listed["device_keys"].as_array().unwrap().len(), 0);
    let (status, _) = h.call(Method::GET, "/me", Some(&token), None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn read_only_agent_scope_blocks_writes_and_allows_reads() {
    let h = Harness::new();
    let (status, created) = h
        .call(
            Method::POST,
            "/agents",
            Some(&h.owner),
            Some(json!({ "name": "reader", "scope": "read", "description": "  Summarizes context  " })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(created["agent"]["scope"], "read");
    assert_eq!(created["agent"]["description"], "Summarizes context");
    let reader = created["token"].as_str().unwrap().to_string();
    let reader_id = created["agent"]["id"].as_i64().unwrap();

    // Seed an entry and an observation from a write agent so reader has targets to try mutating.
    let writer = h.agent("writer").await;
    let (_, entry) = h.post(&writer, json!({ "kind": "note", "title": "Seed" })).await;
    let entry_id = id(&entry);
    let (st, obs) = h
        .call(Method::POST, "/observations", Some(&writer), Some(json!({ "key": "k1", "section": "goal", "title": "Obs" })))
        .await;
    assert_eq!(st, StatusCode::CREATED);
    let obs_id = id(&obs);

    // Reads succeed.
    let (st, me) = h.call(Method::GET, "/me", Some(&reader), None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(me["scope"], "read");
    assert_eq!(me["description"], "Summarizes context");
    assert_eq!(h.call(Method::GET, "/entries", Some(&reader), None).await.0, StatusCode::OK);
    assert_eq!(h.call(Method::GET, "/context", Some(&reader), None).await.0, StatusCode::OK);
    assert_eq!(h.call(Method::GET, "/observations", Some(&reader), None).await.0, StatusCode::OK);

    // All write routes return 403.
    assert_eq!(
        h.call(Method::POST, "/entries", Some(&reader), Some(json!({ "kind": "note", "title": "No" }))).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        h.call(Method::PATCH, &format!("/entries/{entry_id}"), Some(&reader), Some(json!({ "title": "No" }))).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        h.call(Method::POST, "/capture", Some(&reader), Some(json!({ "text": "No" }))).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        h.call(Method::POST, "/observations", Some(&reader), Some(json!({ "key": "k2", "section": "goal", "title": "No" })))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        h.call(Method::DELETE, &format!("/observations/{obs_id}"), Some(&reader), None).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        h.call(Method::PATCH, "/me", Some(&reader), Some(json!({ "description": "No" }))).await.0,
        StatusCode::FORBIDDEN
    );

    // Upgrading scope to write via PATCH /agents/{id} lets it write.
    let patched = h.ok(Method::PATCH, &format!("/agents/{reader_id}"), &h.owner, Some(json!({ "scope": "write" }))).await;
    assert_eq!(patched["scope"], "write");
    assert_eq!(
        h.call(Method::POST, "/entries", Some(&reader), Some(json!({ "kind": "note", "title": "Now works" }))).await.0,
        StatusCode::CREATED
    );
}

#[tokio::test]
async fn agent_description_flows_to_author_and_patch_me() {
    let h = Harness::new();
    let (st, created) = h
        .call(Method::POST, "/agents", Some(&h.owner), Some(json!({ "name": "brief", "description": "Morning digest" })))
        .await;
    assert_eq!(st, StatusCode::CREATED);
    let token = created["token"].as_str().unwrap().to_string();

    // Too long description is rejected.
    let (st, _) = h.call(Method::PATCH, "/me", Some(&token), Some(json!({ "description": "a".repeat(201) }))).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

    // Owner cannot PATCH /me.
    let (st, _) = h.call(Method::PATCH, "/me", Some(&h.owner), Some(json!({ "description": "owner" }))).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

    // Write agent updates its own description via PATCH /me.
    let (st, updated) = h.call(Method::PATCH, "/me", Some(&token), Some(json!({ "description": "  Daily brief bot  " }))).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(updated["description"], "Daily brief bot");

    // Author::Agent JSON on entries carries the description.
    let (_, entry) = h.post(&token, json!({ "kind": "report", "title": "Today" })).await;
    assert_eq!(entry["author"]["description"], "Daily brief bot");
}

#[tokio::test]
async fn export_returns_full_space_without_secrets() {
    let h = Harness::new();
    let token = h.agent("bot").await;
    // Agents cannot export.
    assert_eq!(h.call(Method::GET, "/export", Some(&token), None).await.0, StatusCode::FORBIDDEN);

    let (_, e1) = h.post(&token, json!({ "kind": "note", "title": "Live note", "labels": ["ops"] })).await;
    h.ok(Method::POST, &format!("/entries/{}/notes", id(&e1)), &h.owner, Some(json!({ "body": "Margin thought" }))).await;
    let (_, e2) = h.post(&h.owner.clone(), json!({ "kind": "note", "title": "Deleted note" })).await;
    h.call(Method::DELETE, &format!("/entries/{}", id(&e2)), Some(&h.owner), None).await;
    let item = h.context_item(json!({ "section": "goal", "title": "Ship export" })).await;
    h.ok(Method::PATCH, &format!("/context/items/{}", id(&item)), &h.owner, Some(json!({ "archived": true }))).await;
    h.call(Method::POST, "/observations", Some(&token), Some(json!({ "key": "k1", "section": "goal", "title": "Noticed" }))).await;

    let exported = h.ok(Method::GET, "/export", &h.owner, None).await;
    assert!(exported["exported_at"].is_string());
    assert_eq!(exported["settings"]["timezone"], "UTC");
    assert_eq!(exported["agents"].as_array().unwrap().len(), 1);
    assert!(exported["agents"][0].get("token_hash").is_none());
    assert_eq!(exported["labels"].as_array().unwrap().len(), 1);
    // Live entry + margin note + deleted entry = 3.
    assert_eq!(exported["entries"].as_array().unwrap().len(), 3);
    assert!(!exported["entry_events"].as_array().unwrap().is_empty());
    assert_eq!(exported["context_items"].as_array().unwrap().len(), 1);
    assert!(exported["context_revisions"].as_array().unwrap().len() >= 2);
    assert_eq!(exported["observations"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn delete_label_rejects_in_use_and_deletes_unused() {
    let h = Harness::new();
    let (_, e) = h.post(&h.owner.clone(), json!({ "kind": "note", "title": "Tagged", "labels": ["alpha"] })).await;
    let labels = h.ok(Method::GET, "/labels", &h.owner, None).await;
    let label_id = labels["labels"][0]["id"].as_i64().unwrap();

    // In use -> 409 Conflict.
    let (st, _) = h.call(Method::DELETE, &format!("/labels/{label_id}"), Some(&h.owner), None).await;
    assert_eq!(st, StatusCode::CONFLICT);

    // Remove the label from the entry -> now 0 entries reference it -> 204 No Content.
    h.ok(Method::PATCH, &format!("/entries/{}", id(&e)), &h.owner, Some(json!({ "labels": [] }))).await;
    let (st, _) = h.call(Method::DELETE, &format!("/labels/{label_id}"), Some(&h.owner), None).await;
    assert_eq!(st, StatusCode::NO_CONTENT);

    let labels = h.ok(Method::GET, "/labels", &h.owner, None).await;
    assert_eq!(labels["labels"].as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn context_updated_at_reflects_observations_and_verdicts() {
    let h = Harness::new();
    let token = h.agent("observer").await;
    h.context_item(json!({ "section": "goal", "title": "Base" })).await;
    let ctx1 = h.ok(Method::GET, "/context", &h.owner, None).await;
    let t1 = ctx1["updated_at"].as_str().unwrap().to_string();

    h.advance(10);
    let (st, obs) = h
        .call(Method::POST, "/observations", Some(&token), Some(json!({ "key": "obs-1", "section": "goal", "title": "New obs" })))
        .await;
    assert_eq!(st, StatusCode::CREATED);
    let ctx2 = h.ok(Method::GET, "/context", &h.owner, None).await;
    let t2 = ctx2["updated_at"].as_str().unwrap().to_string();
    assert!(t2 > t1, "posting observation should advance context updated_at");

    h.advance(10);
    let adopted = h
        .ok(Method::POST, &format!("/observations/{}/verdict", id(&obs)), &h.owner, Some(json!({ "verdict": "adopted" })))
        .await;
    assert!(adopted["adopted_item_id"].is_i64());
    let ctx3 = h.ok(Method::GET, "/context", &h.owner, None).await;
    let t3 = ctx3["updated_at"].as_str().unwrap().to_string();
    assert!(t3 > t2, "verdict should advance context updated_at");
}

#[tokio::test]
async fn quiet_agent_recovery_appends_back_at_in_owner_timezone() {
    let h = Harness::new();
    h.ok(Method::PATCH, "/settings", &h.owner, Some(json!({ "timezone": "Europe/Madrid" }))).await;
    let (st, created) = h
        .call(Method::POST, "/agents", Some(&h.owner), Some(json!({ "name": "cron", "expected_interval_minutes": 60 })))
        .await;
    assert_eq!(st, StatusCode::CREATED);
    let token = created["token"].as_str().unwrap().to_string();

    // Miss interval -> quiet note filed.
    h.advance(61);
    assert_eq!(h.tick().await.quiet_filed, 1);

    // Agent checks in at 10:15 UTC -> 11:15 in Europe/Madrid (December is CET = UTC+1).
    h.clock.set(at("2026-12-03T10:15:00Z"));
    h.ok(Method::GET, "/me", &token, None).await;
    assert_eq!(h.tick().await.quiet_cleared, 1);

    let list = h.ok(Method::GET, "/entries?author=system", &h.owner, None).await;
    let entry = &list["entries"][0];
    assert_eq!(entry["attention"], "none");
    assert!(entry["body"].as_str().unwrap().ends_with("\n\nBack at 11:15"), "body: {}", entry["body"]);
}

#[tokio::test]
async fn scheduler_runs_daily_backup_and_prunes_to_seven() {
    let tmp = std::env::temp_dir().join(format!("sidenote-backup-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).unwrap();
    let db = Db::open(&tmp.join("sidenote.db")).unwrap();
    let owner = admin::init(&db).unwrap();
    let state = AppState::new(db.clone(), false).with_data_dir(tmp.clone());
    state.clock.set(at("2026-12-01T00:00:00Z"));
    let router = app(state.clone());

    // First tick runs backup and sets last_backup_at.
    assert!(scheduler::tick(&state).await.unwrap().backup_ran);
    // Immediate second tick skips (< 24h).
    assert!(!scheduler::tick(&state).await.unwrap().backup_ran);

    // Run 8 more days of backups (total 9) -> pruned to 7.
    for day in 2..=9 {
        state.clock.set(at(&format!("2026-12-0{day}T00:00:00Z")));
        assert!(scheduler::tick(&state).await.unwrap().backup_ran);
    }

    let backups: Vec<_> = std::fs::read_dir(tmp.join("backups"))
        .unwrap()
        .filter_map(|e| e.ok())
        .collect();
    assert_eq!(backups.len(), 7);

    // GET /me exposes last_backup_at.
    let req = Request::builder()
        .uri("/api/v1/me")
        .header("authorization", format!("Bearer {owner}"))
        .body(Body::empty())
        .unwrap();
    let res = router.oneshot(req).await.unwrap();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    let me: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(me["last_backup_at"], "2026-12-09T00:00:00.000Z");

    let _ = std::fs::remove_dir_all(&tmp);
}

#[tokio::test]
async fn attachments_upload_fetch_magic_bytes_and_markdown_rendering() {
    let h = Harness::new();
    let agent = h.agent("reporter").await;

    // Minimal valid PNG header + bytes and JPEG header + bytes.
    let png_bytes: Vec<u8> = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRfake".to_vec();
    let jpg_bytes: Vec<u8> = b"\xff\xd8\xff\xe0\x00\x10JFIFfake".to_vec();

    // Reject non-image content type.
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/attachments")
        .header("authorization", format!("Bearer {}", h.owner))
        .header("content-type", "text/plain")
        .body(Body::from("hello"))
        .unwrap();
    assert_eq!(h.app.clone().oneshot(req).await.unwrap().status(), StatusCode::BAD_REQUEST);

    // Reject spoofed content type (text bytes claiming image/png).
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/attachments")
        .header("authorization", format!("Bearer {}", h.owner))
        .header("content-type", "image/png")
        .body(Body::from("<svg onload=alert(1)>"))
        .unwrap();
    assert_eq!(h.app.clone().oneshot(req).await.unwrap().status(), StatusCode::BAD_REQUEST);

    // Reject mismatched magic bytes (JPEG bytes claiming image/png).
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/attachments")
        .header("authorization", format!("Bearer {}", h.owner))
        .header("content-type", "image/png")
        .body(Body::from(jpg_bytes.clone()))
        .unwrap();
    assert_eq!(h.app.clone().oneshot(req).await.unwrap().status(), StatusCode::BAD_REQUEST);

    // Upload valid PNG as owner.
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/attachments")
        .header("authorization", format!("Bearer {}", h.owner))
        .header("content-type", "image/png")
        .header("x-filename", "chart.png")
        .body(Body::from(png_bytes.clone()))
        .unwrap();
    let res = h.app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::CREATED);
    let body = res.into_body().collect().await.unwrap().to_bytes();
    let uploaded: Value = serde_json::from_slice(&body).unwrap();
    let att_id = uploaded["id"].as_str().unwrap();
    assert!(att_id.starts_with("att_") && att_id.len() == 36, "{uploaded}");
    assert_eq!(uploaded["filename"], "chart.png");
    assert_eq!(uploaded["mime_type"], "image/png");
    assert_eq!(uploaded["size_bytes"], png_bytes.len() as i64);
    assert_eq!(uploaded["url"], format!("/api/v1/attachments/{att_id}"));
    assert_eq!(uploaded["markdown"], format!("![chart.png](/api/v1/attachments/{att_id})"));

    // Upload valid JPEG as agent.
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/attachments")
        .header("authorization", format!("Bearer {agent}"))
        .header("content-type", "image/jpeg")
        .body(Body::from(jpg_bytes))
        .unwrap();
    assert_eq!(h.app.clone().oneshot(req).await.unwrap().status(), StatusCode::CREATED);

    // Fetch unauthenticated capability URL and check security + cache headers.
    let req = Request::builder()
        .method(Method::GET)
        .uri(uploaded["url"].as_str().unwrap())
        .body(Body::empty())
        .unwrap();
    let res = h.app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(res.headers()["content-type"], "image/png");
    assert_eq!(res.headers()["content-disposition"], "inline");
    assert_eq!(res.headers()["x-content-type-options"], "nosniff");
    assert_eq!(res.headers()["cache-control"], "private, max-age=31536000, immutable");
    assert_eq!(res.into_body().collect().await.unwrap().to_bytes().as_ref(), png_bytes.as_slice());

    // Missing attachment returns 404.
    let req = Request::builder()
        .method(Method::GET)
        .uri("/api/v1/attachments/att_00000000000000000000000000000000")
        .body(Body::empty())
        .unwrap();
    assert_eq!(h.app.clone().oneshot(req).await.unwrap().status(), StatusCode::NOT_FOUND);

    // Markdown renders local attachment as <img> and remote image as link.
    let md = format!("{}\n\n![remote](https://tracker.test/pixel.png)", uploaded["markdown"].as_str().unwrap());
    let (_, entry) = h.post(&h.owner.clone(), json!({ "kind": "note", "title": "With image", "body": md })).await;
    let detail = h.get(id(&entry)).await;
    let html = detail["body_html"].as_str().unwrap();
    assert!(html.contains(&format!("<img src=\"/api/v1/attachments/{att_id}\"")), "{html}");
    assert!(html.contains("loading=\"lazy\""), "{html}");
    assert!(html.contains("Image from tracker.test"), "{html}");
    assert!(!html.contains("src=\"https://tracker.test/pixel.png\""), "{html}");
}

#[tokio::test]
async fn search_v2_scopes_date_range_and_cursor_pagination() {
    let h = Harness::new();
    let agent = h.agent("monitor").await;

    // Day 1 (2026-12-03): an older asking entry, an open task, and a done task.
    let (_, asking_old) = h.post(&agent, json!({ "kind": "report", "title": "Alpha asking", "attention": "normal" })).await;
    let (_, open_task) = h.post(&h.owner.clone(), json!({ "kind": "task", "title": "Alpha open task" })).await;
    let (_, done_task) = h.post(&h.owner.clone(), json!({ "kind": "task", "title": "Alpha done task" })).await;
    h.ok(Method::PATCH, &format!("/entries/{}", id(&done_task)), &h.owner, Some(json!({ "done": true }))).await;

    // Day 2 (2026-12-04): an unread agent note and a deleted note.
    h.advance(24 * 60);
    let (_, unread_note) = h.post(&agent, json!({ "kind": "note", "title": "Alpha unread" })).await;
    let (_, deleted_note) = h.post(&h.owner.clone(), json!({ "kind": "note", "title": "Alpha deleted" })).await;
    h.ok(Method::DELETE, &format!("/entries/{}", id(&deleted_note)), &h.owner, None).await;

    // Day 3 (2026-12-05): several newer plain owner notes (already read, not asking, not tasks).
    h.advance(24 * 60);
    for i in 0..4 {
        h.post(&h.owner.clone(), json!({ "kind": "note", "title": format!("Alpha filler {i}") })).await;
    }

    // scope=asking filters BEFORE limit, so the older asking entry is still found with limit=1.
    let res = h.ok(Method::GET, "/search?scope=asking&limit=1", &h.owner, None).await;
    let entries = res["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0]["id"], asking_old["id"]);
    assert!(res["next_cursor"].is_null());

    // scope=open returns only open tasks.
    let res = h.ok(Method::GET, "/search?scope=open&limit=1", &h.owner, None).await;
    let entries = res["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0]["id"], open_task["id"]);
    assert!(res["next_cursor"].is_null());

    // scope=unread returns unread agent entries (unread_note + asking_old).
    let res = h.ok(Method::GET, "/search?scope=unread", &h.owner, None).await;
    let ids: Vec<i64> = res["entries"].as_array().unwrap().iter().map(id).collect();
    assert_eq!(ids, vec![id(&unread_note), id(&asking_old)]);

    // scope=deleted is owner-only.
    let res = h.ok(Method::GET, "/search?scope=deleted", &h.owner, None).await;
    assert_eq!(res["entries"].as_array().unwrap().len(), 1);
    assert_eq!(res["entries"][0]["id"], deleted_note["id"]);
    let (status, _) = h.call(Method::GET, "/search?scope=deleted", Some(&agent), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = h.call(Method::GET, "/search?deleted=true", Some(&agent), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Date range filtering (from / to inclusive in owner timezone).
    let res = h.ok(Method::GET, "/search?from=2026-12-04&to=2026-12-04", &h.owner, None).await;
    let ids: Vec<i64> = res["entries"].as_array().unwrap().iter().map(id).collect();
    assert_eq!(ids, vec![id(&unread_note)]);

    // Cursor pagination with FTS query `q=Alpha`.
    let page1 = h.ok(Method::GET, "/search?q=Alpha&limit=3", &h.owner, None).await;
    assert_eq!(page1["entries"].as_array().unwrap().len(), 3);
    let c1 = page1["next_cursor"].as_i64().unwrap();
    let page2 = h.ok(Method::GET, &format!("/search?q=Alpha&limit=3&cursor={c1}"), &h.owner, None).await;
    assert_eq!(page2["entries"].as_array().unwrap().len(), 3);
    let c2 = page2["next_cursor"].as_i64().unwrap();
    let page3 = h.ok(Method::GET, &format!("/search?q=Alpha&limit=3&cursor={c2}"), &h.owner, None).await;
    assert_eq!(page3["entries"].as_array().unwrap().len(), 2);
    assert!(page3["next_cursor"].is_null());

    // All 8 live entries returned across the 3 pages without duplicates.
    let mut all_ids: Vec<i64> = [&page1, &page2, &page3]
        .into_iter()
        .flat_map(|p| p["entries"].as_array().unwrap().iter().map(id))
        .collect();
    all_ids.sort();
    all_ids.dedup();
    assert_eq!(all_ids.len(), 8);
}

#[tokio::test]
async fn get_entry_include_deleted_is_owner_only() {
    let h = Harness::new();
    let agent = h.agent("reader").await;
    let (_, entry) = h.post(&h.owner.clone(), json!({ "kind": "note", "title": "To trash" })).await;
    let eid = id(&entry);
    h.ok(Method::DELETE, &format!("/entries/{eid}"), &h.owner, None).await;

    let (status, _) = h.call(Method::GET, &format!("/entries/{eid}"), Some(&h.owner), None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, detail) = h.call(Method::GET, &format!("/entries/{eid}?include_deleted=true"), Some(&h.owner), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(detail["title"], "To trash");
    assert!(detail["deleted_at"].is_string());

    let (status, _) = h.call(Method::GET, &format!("/entries/{eid}?include_deleted=true"), Some(&agent), None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn entry_links_render_and_populate_mentioned_in_backlinks() {
    let h = Harness::new();
    let (_, target) = h.post(&h.owner.clone(), json!({ "kind": "report", "title": "Root cause" })).await;
    let tid = id(&target);

    let (_, ref_wiki) = h
        .post(&h.owner.clone(), json!({ "kind": "note", "title": "Follow-up A", "body": format!("Builds on [[#{tid}]].") }))
        .await;
    let (_, ref_path) = h
        .post(&h.owner.clone(), json!({ "kind": "note", "title": "Follow-up B", "body": format!("See [root](/entries/{tid}) for context.") }))
        .await;
    // Boundary check: /entries/<tid>0 must NOT match /entries/<tid>.
    h.post(&h.owner.clone(), json!({ "kind": "note", "title": "Unrelated", "body": format!("See /entries/{tid}0 instead.") }))
        .await;
    // Deleted entry must NOT appear in backlinks.
    let (_, deleted_ref) = h
        .post(&h.owner.clone(), json!({ "kind": "note", "title": "Trashed ref", "body": format!("Old [[#{tid}]]") }))
        .await;
    h.ok(Method::DELETE, &format!("/entries/{}", id(&deleted_ref)), &h.owner, None).await;
    // Margin note must NOT appear in backlinks.
    h.ok(Method::POST, &format!("/entries/{}/notes", id(&ref_wiki)), &h.owner, Some(json!({ "body": format!("Margin [[#{tid}]]") })))
        .await;

    let detail = h.get(tid).await;
    let backlinks = detail["mentioned_in"].as_array().unwrap();
    let backlink_ids: Vec<i64> = backlinks.iter().map(|b| b["id"].as_i64().unwrap()).collect();
    assert_eq!(backlink_ids, vec![id(&ref_path), id(&ref_wiki)]);
    assert_eq!(backlinks[0]["title"], "Follow-up B");
    assert_eq!(backlinks[0]["kind"], "note");

    let ref_detail = h.get(id(&ref_wiki)).await;
    let html = ref_detail["body_html"].as_str().unwrap();
    assert!(
        html.contains(&format!("<a href=\"/entries/{tid}\" class=\"entry-ref\" data-entry-id=\"{tid}\">#{tid}</a>")),
        "{html}"
    );
    assert!(!html.contains("target=\"_blank\""), "{html}");
}

#[tokio::test]
async fn time_aware_capture_parses_and_schedules_reminder() {
    let h = Harness::new();
    h.ok(Method::PATCH, "/settings", &h.owner, Some(json!({ "timezone": "Europe/Madrid" }))).await;

    // Dry run returns remind_at and a remind token.
    let preview = h
        .ok(Method::POST, "/capture", &h.owner, Some(json!({ "text": "[] call Lena fri 9am", "dry_run": true })))
        .await;
    assert_eq!(preview["title"], "call Lena");
    assert!(preview["due_on"].is_null());
    assert_eq!(preview["remind_at"], "2026-12-04T08:00:00.000Z");
    assert!(preview["tokens"].as_array().unwrap().iter().any(|t| t["kind"] == "remind" && t["text"] == "fri 9am"));

    // Actual capture creates a snoozed reminder that surfaces at that exact time.
    let created = h
        .ok(Method::POST, "/capture", &h.owner, Some(json!({ "text": "[] call Lena tomorrow 14:30" })))
        .await;
    let eid = id(&created);
    assert_eq!(created["title"], "call Lena");
    assert_eq!(created["snoozed_until"], "2026-12-04T13:30:00.000Z");
    assert_eq!(created["owner_attention"], "normal");
    assert_eq!(created["asking"], false);

    // Advance clock to 2026-12-04T13:31:00Z (from T0 = 2026-12-03T09:00:00Z -> +28h31m).
    h.advance(28 * 60 + 31);
    let after = h.get(eid).await;
    assert_eq!(after["asking"], true);
    assert!(after["snoozed_until"].is_null());
}

// ---------------------------------------------------------------------------------------
// Found by the tear models in tests/tear
// ---------------------------------------------------------------------------------------

/// The latest event of `action` on an entry.
async fn event_of(h: &Harness, entry: i64, action: &str) -> i64 {
    let events = h.events(entry).await;
    events.iter().rev().find(|e| e["action"] == action).unwrap_or_else(|| panic!("no {action} event")).get("id").unwrap().as_i64().unwrap()
}

#[tokio::test]
async fn reverting_a_snooze_after_a_dismiss_keeps_the_dismiss() {
    let h = Harness::new();
    let agent = h.agent("monitor").await;
    let (_, entry) = h.post(&agent, json!({ "kind": "report", "title": "latency", "attention": "normal" })).await;
    let id = id(&entry);
    h.ok(Method::POST, &format!("/entries/{id}/snooze"), &h.owner, Some(json!({ "until": "2026-12-03T09:30:00Z" }))).await;
    h.ok(Method::POST, &format!("/entries/{id}/dismiss"), &h.owner, None).await;

    let snoozed = event_of(&h, id, "snoozed").await;
    let reverted = h.ok(Method::POST, &format!("/events/{snoozed}/revert"), &h.owner, None).await;
    assert_eq!(reverted["asking"], false, "the later dismiss stands: {reverted}");
    assert!(reverted["dismissed_at"].is_string() && reverted["snoozed_until"].is_null(), "{reverted}");
}

#[tokio::test]
async fn reverting_a_dismiss_after_a_snooze_brings_neither_back_wrongly() {
    // The snooze replaced the dismiss without changing the quiet level, so the snooze event
    // never recorded it; reverting that event must still leave a consistent entry.
    let h = Harness::new();
    let agent = h.agent("monitor").await;
    let (_, entry) = h.post(&agent, json!({ "kind": "report", "key": "k", "title": "latency", "attention": "normal" })).await;
    let id = id(&entry);
    h.ok(Method::POST, &format!("/entries/{id}/dismiss"), &h.owner, None).await;
    h.ok(Method::POST, &format!("/entries/{id}/snooze"), &h.owner, Some(json!({ "until": "2026-12-03T09:30:00Z" }))).await;
    h.post(&agent, json!({ "kind": "report", "key": "k", "title": "latency", "attention": "urgent" })).await;
    h.ok(Method::PATCH, &format!("/entries/{id}"), &agent, Some(json!({ "attention": "none" }))).await;

    let snoozed = event_of(&h, id, "snoozed").await;
    let reverted = h.ok(Method::POST, &format!("/events/{snoozed}/revert"), &h.owner, None).await;
    assert!(reverted["dismissed_at"].is_string(), "the snooze is undone, so the dismiss it replaced is back: {reverted}");
}

#[tokio::test]
async fn dismissing_after_reverting_to_an_ended_snooze_stays_dismissed() {
    let h = Harness::new();
    let agent = h.agent("monitor").await;
    let (_, entry) = h.post(&agent, json!({ "kind": "report", "title": "latency" })).await;
    let id = id(&entry);
    h.ok(Method::POST, &format!("/entries/{id}/snooze"), &h.owner, Some(json!({ "until": "2026-12-03T09:30:00Z" }))).await;
    h.ok(Method::POST, &format!("/entries/{id}/snooze"), &h.owner, Some(json!({ "until": "2026-12-04T11:00:00Z" }))).await;
    h.advance(60);
    h.ok(Method::POST, &format!("/entries/{id}/dismiss"), &h.owner, None).await;

    // Revert the second snooze: it brings back a snooze that ended an hour ago.
    let events = h.events(id).await;
    let second = events.iter().filter(|e| e["action"] == "snoozed").nth(1).unwrap()["id"].as_i64().unwrap();
    h.ok(Method::POST, &format!("/events/{second}/revert"), &h.owner, None).await;

    let dismissed = h.ok(Method::POST, &format!("/entries/{id}/dismiss"), &h.owner, None).await;
    assert_eq!(dismissed["asking"], false, "{dismissed}");
    assert_eq!(h.get(id).await["asking"], false);
}

#[tokio::test]
async fn an_urgent_task_pushes_again_on_its_due_morning() {
    let h = Harness::new();
    h.subscribe_push("https://push.example/phone").await;
    let agent = h.agent("brief").await;
    let (_, task) = h.post(&agent, json!({ "kind": "task", "title": "renew cert", "attention": "urgent", "due_on": "2026-12-04" })).await;
    assert_eq!(h.tick().await.pushes_sent, 1, "filed urgent");
    h.push.take();

    h.advance(24 * 60); // 2026-12-04 09:00, past the 08:00 morning
    assert_eq!(h.get(id(&task)).await["surfaced_at"], "2026-12-04T08:00:00.000Z");
    assert_eq!(h.tick().await.pushes_sent, 1, "surfaced on its due morning");
    assert_eq!(h.tick().await.pushes_sent, 0, "once");
}

#[tokio::test]
async fn an_urgent_task_dismissed_before_its_due_day_pushes_on_the_morning() {
    let h = Harness::new();
    h.subscribe_push("https://push.example/phone").await;
    let (_, task) = h.post(&h.owner, json!({ "kind": "task", "title": "renew cert", "attention": "urgent", "due_on": "2026-12-04" })).await;
    h.ok(Method::POST, &format!("/entries/{}/dismiss", id(&task)), &h.owner, None).await;
    h.tick().await;
    h.push.take();

    h.advance(24 * 60);
    assert_eq!(h.get(id(&task)).await["asking"], true);
    assert_eq!(h.tick().await.pushes_sent, 1);
}

#[tokio::test]
async fn a_due_date_alone_doesnt_push_a_task_filed_without_a_level() {
    let h = Harness::new();
    h.subscribe_push("https://push.example/phone").await;
    let sub = h.ok(Method::GET, "/push/subscriptions", &h.owner, None).await["subscriptions"][0]["id"].as_i64().unwrap();
    h.ok(Method::PATCH, &format!("/push/subscriptions/{sub}"), &h.owner, Some(json!({ "level": "all" }))).await;
    let agent = h.agent("brief").await;
    h.post(&agent, json!({ "kind": "task", "title": "renew cert", "due_on": "2026-12-04" })).await;
    h.advance(24 * 60);
    assert_eq!(h.tick().await.pushes_sent, 0, "it asks on Home, but a due date doesn't page me");
}

#[tokio::test]
async fn refused_settings_change_nothing() {
    let h = Harness::new();
    let (status, _) = h
        .call(Method::PATCH, "/settings", Some(&h.owner), Some(json!({ "timezone": "Europe/Madrid", "morning_hour": 20 })))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let me = h.ok(Method::GET, "/me", &h.owner, None).await;
    assert_eq!((me["timezone"].as_str(), me["morning_hour"].as_u64()), (Some("UTC"), Some(8)), "{me}");

    let (status, _) = h.call(Method::PATCH, "/settings", Some(&h.owner), Some(json!({ "timezone": "Europe/Madrid", "morning_hour": 7 }))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let me = h.ok(Method::GET, "/me", &h.owner, None).await;
    assert_eq!((me["timezone"].as_str(), me["morning_hour"].as_u64()), (Some("Europe/Madrid"), Some(7)));
}

#[tokio::test]
async fn capture_keeps_to_the_label_cap_of_a_post() {
    let h = Harness::new();
    let tags: String = (1..=21).map(|i| format!(" #l{i}")).collect();
    let (status, body) = h.call(Method::POST, "/capture", Some(&h.owner), Some(json!({ "text": format!("too many{tags}") }))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let tags: String = (1..=20).map(|i| format!(" #l{i}")).collect();
    let (status, body) = h.call(Method::POST, "/capture", Some(&h.owner), Some(json!({ "text": format!("just right{tags}") }))).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["labels"].as_array().unwrap().len(), 20);
}

#[tokio::test]
async fn a_preference_for_a_revoked_agent_can_still_be_edited() {
    let h = Harness::new();
    h.agent("brief").await;
    let agents = h.ok(Method::GET, "/agents", &h.owner, None).await;
    let brief = agents["agents"][0]["id"].as_i64().unwrap();
    let item = h.context_item(json!({ "section": "preference", "title": "Short briefs", "agent_id": brief })).await;
    let (status, _) = h.call(Method::DELETE, &format!("/agents/{brief}"), Some(&h.owner), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let path = format!("/context/items/{}", item["id"]);
    for patch in [json!({ "title": "Shorter briefs" }), json!({ "reviewed": true }), json!({ "position": 3.0 }), json!({ "archived": true })] {
        let (status, body) = h.call(Method::PATCH, &path, Some(&h.owner), Some(patch.clone())).await;
        assert_eq!(status, StatusCode::OK, "{patch}: {body}");
    }
    // Pointing it at a revoked agent anew is still refused.
    let other = h.context_item(json!({ "section": "preference", "title": "General" })).await;
    let (status, _) = h
        .call(Method::PATCH, &format!("/context/items/{}", other["id"]), Some(&h.owner), Some(json!({ "agent_id": brief })))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

// ---------------------------------------------------------------------------------------
// Destinations, and the ticket printer against a fake of its service
// ---------------------------------------------------------------------------------------

const TICKET_TOKEN: &str = "tkt_very-secret-token";

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Normal,
    /// Takes the ticket, but answers too late.
    TakesButHangs,
    Down,
    Refuses,
    Redirects,
    Full,
}

struct FakePrinter {
    address: String,
    mode: Arc<Mutex<Mode>>,
    /// Every ticket request, printed or not: its key and exact body.
    asked: Arc<Mutex<Vec<(String, String)>>>,
    /// What came out: one per key.
    printed: Arc<Mutex<Vec<(String, String)>>>,
}

impl FakePrinter {
    async fn start() -> FakePrinter {
        use axum::http::HeaderMap;
        use axum::response::IntoResponse;
        let mode = Arc::new(Mutex::new(Mode::Normal));
        let asked: Arc<Mutex<Vec<(String, String)>>> = Arc::default();
        let printed: Arc<Mutex<Vec<(String, String)>>> = Arc::default();
        let gate = {
            let mode = mode.clone();
            move |headers: &HeaderMap| {
                let mode = *mode.lock().unwrap();
                let status = match mode {
                    Mode::Down => StatusCode::BAD_GATEWAY,
                    Mode::Full => StatusCode::TOO_MANY_REQUESTS,
                    Mode::Refuses => StatusCode::UNPROCESSABLE_ENTITY,
                    Mode::Redirects => {
                        return Err((StatusCode::TEMPORARY_REDIRECT, [("location", "http://127.0.0.1:1/stolen")]).into_response());
                    }
                    _ if headers.get("authorization").is_none_or(|v| v != &format!("Bearer {TICKET_TOKEN}")) => StatusCode::UNAUTHORIZED,
                    _ => return Ok(mode),
                };
                Err((status, axum::Json(json!({ "error": "no" }))).into_response())
            }
        };
        let (list_gate, asks, prints) = (gate.clone(), asked.clone(), printed.clone());
        let service = Router::new()
            .route("/healthz", axum::routing::get(|| async { axum::Json(json!({ "ok": true, "printer": "ready", "waiting": 0 })) }))
            .route(
                "/v1/tickets",
                axum::routing::get(move |headers: HeaderMap| async move {
                    list_gate(&headers).map(|_| axum::Json(json!({ "tickets": [] })))
                })
                .post(move |headers: HeaderMap, body: String| async move {
                    let key = headers["idempotency-key"].to_str().unwrap().to_string();
                    asks.lock().unwrap().push((key.clone(), body.clone()));
                    let mode = gate(&headers)?;
                    let known = prints.lock().unwrap().iter().find(|(k, _)| *k == key).cloned();
                    let status = match known {
                        Some((_, old)) if old != body => StatusCode::CONFLICT,
                        Some(_) => StatusCode::OK,
                        None => {
                            prints.lock().unwrap().push((key.clone(), body));
                            StatusCode::ACCEPTED
                        }
                    };
                    if mode == Mode::TakesButHangs {
                        tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                    }
                    Ok::<_, axum::response::Response>((status, axum::Json(json!({ "id": format!("job-{key}"), "status": "queued" }))))
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, service).await.unwrap() });
        FakePrinter { address, mode, asked, printed }
    }

    fn set(&self, mode: Mode) {
        *self.mode.lock().unwrap() = mode;
    }

    fn asked(&self) -> Vec<(String, String)> {
        std::mem::take(&mut *self.asked.lock().unwrap())
    }

    fn printed(&self) -> Vec<Value> {
        self.printed.lock().unwrap().iter().map(|(_, body)| serde_json::from_str(body).unwrap()).collect()
    }
}

impl Harness {
    async fn with_printer(filters: Value) -> (Harness, FakePrinter, i64) {
        let mut h = Harness::new();
        let client = sidenote::printer::Client::with_timeout(None, std::time::Duration::from_millis(300)).unwrap();
        h.state = h.state.clone().with_printer(client);
        h.app = app(h.state.clone());
        let printer = FakePrinter::start().await;
        let created = h
            .ok(
                Method::POST,
                "/destinations",
                &h.owner,
                Some(json!({ "channel": "printer", "name": "Kitchen", "address": printer.address, "token": TICKET_TOKEN, "filters": filters })),
            )
            .await;
        let id = id(&created);
        (h, printer, id)
    }

    async fn destination(&self, id: i64) -> Value {
        let all = self.ok(Method::GET, "/destinations", &self.owner, None).await;
        all["destinations"].as_array().unwrap().iter().find(|d| d["id"] == id).cloned().unwrap_or(Value::Null)
    }

    async fn deliveries(&self, id: i64) -> Vec<Value> {
        self.ok(Method::GET, &format!("/destinations/{id}/deliveries"), &self.owner, None).await["deliveries"].as_array().unwrap().clone()
    }
}

fn brief(key: &str) -> Value {
    json!({ "kind": "report", "key": key, "title": "Monday 28", "summary": "Two meetings.\n\n- [ ] Approve the PR", "body": "The long one.", "labels": ["morning"] })
}

#[tokio::test]
async fn a_labelled_brief_that_asks_for_nothing_is_printed_once() {
    let (h, printer, dest) = Harness::with_printer(json!([{ "min_level": "none", "label": "#Morning" }])).await;
    let agent = h.agent("brief").await;
    assert_eq!(h.destination(dest).await["filters"], json!([{ "min_level": "none", "label": "morning" }]));

    let (_, entry) = h.post(&agent, brief("2026-12-28")).await;
    h.post(&agent, report("other", "Not for paper", "urgent")).await;
    h.post(&h.owner, json!({ "kind": "note", "title": "My own", "labels": ["morning"] })).await;
    h.tick().await;
    let tickets = printer.printed();
    assert_eq!(tickets.len(), 1, "only the agent's entry with the label");
    let expected = json!({
        "title": "Monday 28",
        "expiresAt": "2026-12-03T13:00:00.000Z",
        "blocks": [
            { "type": "heading", "text": "Monday 28" },
            { "type": "divider" },
            { "type": "text", "text": "Two meetings." },
            { "type": "checklist", "items": [{ "text": "Approve the PR", "done": false }] },
            { "type": "divider" },
            { "type": "text", "text": "brief · Thu 3 Dec, 09:00", "size": "small", "align": "center" },
        ],
    });
    assert_eq!(tickets[0], expected);

    // Edited, raised and back from a snooze: it's on paper already.
    h.post(&agent, { let mut b = brief("2026-12-28"); b["title"] = json!("Monday, updated"); b }).await;
    h.tick().await;
    h.post(&agent, { let mut b = brief("2026-12-28"); b["attention"] = json!("urgent"); b }).await;
    h.tick().await;
    h.ok(Method::POST, &format!("/entries/{}/snooze", id(&entry)), &h.owner, Some(json!({ "until": "2026-12-03T10:00:00Z" }))).await;
    h.advance(61);
    h.tick().await;
    assert_eq!(printer.printed().len(), 1);
    assert_eq!(h.deliveries(dest).await.len(), 1);
    assert_eq!(h.deliveries(dest).await[0]["state"], "sent");
}

#[tokio::test]
async fn an_unanswered_ticket_is_repeated_exactly_even_if_the_entry_changed() {
    let (h, printer, dest) = Harness::with_printer(json!([{ "min_level": "none" }])).await;
    let agent = h.agent("brief").await;
    printer.set(Mode::TakesButHangs);
    h.post(&agent, brief("day")).await;
    h.tick().await;
    assert_eq!(h.deliveries(dest).await[0]["state"], "waiting");
    assert_eq!(h.destination(dest).await["status"], "retrying");

    h.post(&agent, { let mut b = brief("day"); b["summary"] = json!("Rewritten."); b }).await;
    printer.set(Mode::Normal);
    h.advance(1);
    h.tick().await;
    let asked = printer.asked();
    assert_eq!(asked.len(), 2);
    assert_eq!(asked[0], asked[1], "same key, same body");
    assert_eq!(printer.printed().len(), 1);
    assert_eq!(h.deliveries(dest).await[0]["state"], "sent");
    assert_eq!(h.destination(dest).await["status"], "working");
}

#[tokio::test]
async fn a_computer_that_is_off_is_tried_for_four_hours_and_never_delays_a_push() {
    let (h, printer, dest) = Harness::with_printer(json!([{ "min_level": "normal" }])).await;
    let agent = h.agent("monitor").await;
    h.subscribe_push("https://push.example/phone").await;
    printer.set(Mode::Down);
    h.post(&agent, report("a", "Back by lunch", "urgent")).await;
    assert_eq!(h.tick().await.pushes_sent, 1);
    h.advance(180);
    printer.set(Mode::Normal);
    h.tick().await;
    assert_eq!(printer.printed().len(), 1, "it prints once the computer is back");

    printer.set(Mode::Down);
    h.post(&agent, report("b", "Too late", "urgent")).await;
    h.tick().await;
    h.advance(241);
    printer.set(Mode::Normal);
    h.tick().await;
    assert_eq!(printer.printed().len(), 1, "yesterday's news isn't printed");
    let latest = &h.deliveries(dest).await[0];
    assert_eq!(latest["state"], "dropped");
    assert!(latest["error"].as_str().unwrap().starts_with("Not sent in time."), "{latest}");
    assert_eq!(h.destination(dest).await["problem"], Value::Null, "being off isn't something to bother me with");

    // Dealt with while it waited.
    printer.set(Mode::Full);
    let (_, c) = h.post(&agent, report("c", "Handled", "urgent")).await;
    h.tick().await;
    h.ok(Method::POST, &format!("/entries/{}/dismiss", id(&c)), &h.owner, None).await;
    printer.set(Mode::Normal);
    h.advance(31);
    h.tick().await;
    assert_eq!(printer.printed().len(), 1);
    assert_eq!(h.deliveries(dest).await[0]["state"], "dropped");
}

#[tokio::test]
async fn a_refused_token_stops_everything_tells_me_once_and_resumes_when_fixed() {
    let (h, printer, dest) = Harness::with_printer(json!([{ "min_level": "none", "label": "morning" }])).await;
    let agent = h.agent("brief").await;
    let path = format!("/destinations/{dest}");
    h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "token": "wrong-secret" }))).await;
    subscribe_all(&h, "https://push.example/phone").await;
    h.post(&agent, brief("one")).await;
    h.post(&agent, brief("two")).await;
    h.tick().await;
    assert_eq!(printer.asked().len(), 1, "the second isn't tried with a token that was just refused");
    h.advance(30);
    h.tick().await;
    assert!(printer.asked().is_empty(), "nor is anything until it's fixed");

    let found = h.destination(dest).await;
    assert_eq!(found["status"], "needs_you");
    let notes = h.ok(Method::GET, "/entries?author=system", &h.owner, None).await;
    let notes = notes["entries"].as_array().unwrap();
    assert_eq!(notes.len(), 1);
    assert_eq!((notes[0]["title"].clone(), notes[0]["attention"].clone()), (json!("Kitchen needs you"), json!("normal")));
    assert_eq!(h.push.take().len(), 1, "the note reaches my phone");

    h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "token": TICKET_TOKEN }))).await;
    h.tick().await;
    assert_eq!(printer.printed().len(), 2, "both held tickets print");
    assert_eq!(h.destination(dest).await["status"], "working");
    assert_eq!(h.get(id(&notes[0])).await["asking"], false, "the note lets go by itself");

    // Neither token nor address is anywhere an agent, an export or I could read it back.
    let everything = [
        h.ok(Method::GET, "/entries", &agent, None).await,
        h.ok(Method::GET, "/export", &h.owner, None).await,
    ];
    for text in everything.map(|v| v.to_string()) {
        assert!(!text.contains(TICKET_TOKEN) && !text.contains("wrong-secret") && !text.contains(&printer.address), "{text}");
    }
    let mine = h.destination(dest).await;
    assert_eq!((mine["has_token"].clone(), mine["address"].clone()), (json!(true), json!(printer.address)));
    assert!(!mine.to_string().contains(TICKET_TOKEN));
}

#[tokio::test]
async fn the_token_never_follows_a_new_address_or_a_redirect() {
    let (h, printer, dest) = Harness::with_printer(json!([{ "min_level": "none" }])).await;
    let path = format!("/destinations/{dest}");
    let (status, error) = h.call(Method::PATCH, &path, Some(&h.owner), Some(json!({ "address": "http://elsewhere.example" }))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
    assert_eq!(h.destination(dest).await["address"], json!(printer.address));

    printer.set(Mode::Redirects);
    let check = h.ok(Method::POST, &format!("{path}/check"), &h.owner, None).await;
    assert_eq!(check["ok"], false);
    assert_eq!(h.destination(dest).await["status"], "needs_you");
    printer.set(Mode::Normal);
    let check = h.ok(Method::POST, &format!("{path}/check"), &h.owner, None).await;
    assert_eq!(check, json!({ "ok": true, "message": "Connected. The printer is ready." }));
    assert_eq!(h.destination(dest).await["status"], "working");
    assert!(printer.asked().is_empty(), "checking prints nothing");
    h.ok(Method::POST, &format!("{path}/test"), &h.owner, None).await;
    assert_eq!(printer.printed().len(), 1);

    printer.set(Mode::Refuses);
    let agent = h.agent("brief").await;
    h.post(&agent, brief("x")).await;
    h.tick().await;
    let latest = &h.deliveries(dest).await[0];
    assert_eq!((latest["state"].clone(), latest["error"].clone()), (json!("failed"), json!("The printer refused the ticket: no")));

    for bad in [
        json!({ "token": "" }),
        json!({ "token": "a b" }),
        json!({ "address": "ftp://x", "token": "x" }),
        json!({ "name": " " }),
        json!({ "filters": [] }),
        json!({ "filters": [{ "min_level": "loud" }] }),
        json!({ "channel": "push" }),
    ] {
        let (status, error) = h.call(Method::PATCH, &path, Some(&h.owner), Some(bad.clone())).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad}: {error}");
    }
}

#[tokio::test]
async fn turning_a_destination_up_or_on_never_replays_what_surfaced_before() {
    let h = Harness::new();
    let agent = h.agent("monitor").await;
    let device = h.subscribe_push("https://push.example/phone").await;
    // Not routed yet when the device is turned up: a server that was down, say.
    h.post(&agent, report("old", "Old news", "normal")).await;
    h.advance(1);
    let path = format!("/destinations/{device}");
    h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "filters": [{ "min_level": "normal" }] }))).await;
    assert_eq!(h.tick().await.pushes_sent, 0);
    assert_eq!(h.ok(Method::GET, "/push/subscriptions", &h.owner, None).await["subscriptions"][0]["level"], "all", "one setting, two views");

    h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "enabled": false }))).await;
    h.post(&agent, report("off", "While off", "urgent")).await;
    h.tick().await;
    h.advance(1);
    h.ok(Method::PATCH, &path, &h.owner, Some(json!({ "enabled": true }))).await;
    assert_eq!(h.tick().await.pushes_sent, 0);
    h.post(&agent, report("new", "Now", "normal")).await;
    assert_eq!(h.tick().await.pushes_sent, 1);

    h.push.take();
    let test = h.ok(Method::POST, &format!("{path}/test"), &h.owner, None).await;
    assert_eq!(test["ok"], true);
    assert_eq!(h.push.take().len(), 1);
    let (status, _) = h.call(Method::POST, &format!("{path}/check"), Some(&h.owner), None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "a device has nothing to check, only to test");
    h.ok(Method::DELETE, &path, &h.owner, None).await;
    assert_eq!(h.ok(Method::GET, "/push/subscriptions", &h.owner, None).await["subscriptions"], json!([]));
}

#[tokio::test]
async fn any_filter_can_match_and_labels_keep_working_when_renamed_or_merged() {
    let (h, printer, dest) =
        Harness::with_printer(json!([{ "min_level": "none", "label": "morning" }, { "min_level": "urgent" }])).await;
    let agent = h.agent("brief").await;
    let mut both = brief("both");
    both["attention"] = json!("urgent");
    h.post(&agent, both).await;
    h.tick().await;
    assert_eq!(printer.printed().len(), 1, "matching twice prints once");

    let labels = h.ok(Method::GET, "/labels", &h.owner, None).await;
    let morning = id(&labels["labels"][0]);
    h.ok(Method::PATCH, &format!("/labels/{morning}"), &h.owner, Some(json!({ "name": "am" }))).await;
    h.post(&agent, json!({ "kind": "note", "title": "x", "labels": ["dawn"] })).await;
    let labels = h.ok(Method::GET, "/labels", &h.owner, None).await;
    let dawn = id(labels["labels"].as_array().unwrap().iter().find(|l| l["name"] == "dawn").unwrap());
    h.ok(Method::POST, &format!("/labels/{morning}/merge"), &h.owner, Some(json!({ "into": dawn }))).await;
    assert_eq!(h.destination(dest).await["filters"][0]["label"], "dawn");

    h.ok(Method::PATCH, &format!("/destinations/{dest}"), &h.owner, Some(json!({ "filters": [{ "min_level": "none", "label": "unused" }] }))).await;
    let labels = h.ok(Method::GET, "/labels", &h.owner, None).await;
    let unused = id(labels["labels"].as_array().unwrap().iter().find(|l| l["name"] == "unused").unwrap());
    let (status, _) = h.call(Method::DELETE, &format!("/labels/{unused}"), Some(&h.owner), None).await;
    assert_eq!(status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn a_summary_is_kept_shown_searched_and_never_cut() {
    let h = Harness::new();
    let agent = h.agent("brief").await;
    let (_, entry) = h.post(&agent, brief("day")).await;
    let read = h.get(id(&entry)).await;
    assert_eq!(read["summary"], "Two meetings.\n\n- [ ] Approve the PR");
    assert!(read["summary_html"].as_str().unwrap().contains("<p>Two meetings.</p>"));
    let found = h.ok(Method::GET, "/search?q=approve", &h.owner, None).await;
    assert_eq!(found["entries"][0]["id"], entry["id"]);

    let path = format!("/entries/{}", id(&entry));
    h.ok(Method::PATCH, &path, &agent, Some(json!({ "summary": "Shorter." }))).await;
    let event = h.events(id(&entry)).await.pop().unwrap();
    assert_eq!((event["before"]["summary"].clone(), event["after"]["summary"].clone()), (read["summary"].clone(), json!("Shorter.")));
    h.ok(Method::POST, &format!("/events/{}/revert", id(&event)), &h.owner, None).await;
    assert_eq!(h.get(id(&entry)).await["summary"], read["summary"]);

    let (status, error) = h.call(Method::PATCH, &path, Some(&agent), Some(json!({ "summary": "x".repeat(1001) }))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(error["error"]["message"].as_str().unwrap().contains("this one has 1001"), "{error}");
    h.ok(Method::PATCH, &path, &agent, Some(json!({ "summary": "é".repeat(1000) }))).await;
}

// ---------------------------------------------------------------------------------------
// Later: tasks put aside
// ---------------------------------------------------------------------------------------

impl Harness {
    async fn patch(&self, token: &str, entry: i64, change: Value) -> Value {
        self.ok(Method::PATCH, &format!("/entries/{entry}"), token, Some(change)).await
    }

    /// An open task in Later.
    async fn put_aside(&self, token: &str, task: Value) -> i64 {
        let (_, task) = self.post(token, task).await;
        let entry = self.patch(&self.owner, id(&task), json!({ "later": true })).await;
        assert!(entry["later_at"].is_string(), "{entry}");
        id(&entry)
    }

    async fn in_later(&self, entry: i64) -> bool {
        self.get(entry).await["later_at"].is_string()
    }
}

fn ids(entries: &Value) -> Vec<i64> {
    entries.as_array().unwrap().iter().map(id).collect()
}

#[tokio::test]
async fn a_task_in_later_leaves_today_and_days_but_is_still_open() {
    let h = Harness::new();
    let ci = h.agent("ci").await;
    let owner = h.owner.clone();
    let task = json!({ "kind": "task", "title": "Learning harness", "due_on": "2026-12-05", "attention": "normal" });
    let (_, kept) = h.post(&ci, task.clone()).await;
    let later = h.put_aside(&ci, task).await;
    let kept = id(&kept);

    let home = h.ok(Method::GET, "/home", &owner, None).await;
    for list in ["feed", "tasks", "upcoming"] {
        assert_eq!(ids(&home[list]), [kept], "{list}");
    }
    let entry = h.get(later).await;
    assert_eq!((entry["asking"].clone(), entry["later_at"].clone()), (json!(false), json!("2026-12-03T09:00:00.000Z")));

    let day = h.ok(Method::GET, "/days/2026-12-05", &owner, None).await;
    assert_eq!(ids(&day["due"]), [kept]);
    h.patch(&owner, kept, json!({ "done": true })).await;
    let month = h.ok(Method::GET, "/calendar?month=2026-12", &owner, None).await;
    assert_eq!(month["days"]["2026-12-05"], Value::Null, "its day isn't marked");

    // Agents keep seeing it as an open task.
    let open = h.ok(Method::GET, "/entries?kind=task&open=true", &ci, None).await;
    assert_eq!(ids(&open["entries"]), [later]);
    assert!(open["entries"][0]["later_at"].is_string());
    for scope in ["open", "later"] {
        let found = h.ok(Method::GET, &format!("/search?scope={scope}"), &owner, None).await;
        assert_eq!(ids(&found["entries"]), [later], "{scope}");
    }

    // Its due morning passes in silence.
    h.clock.set(at("2026-12-05T08:00:00Z"));
    assert_eq!(h.get(later).await["asking"], false);
    let home = h.ok(Method::GET, "/home", &owner, None).await;
    assert_eq!((home["feed"].clone(), home["tasks"].clone()), (json!([]), json!([])));
}

#[tokio::test]
async fn putting_a_task_aside_twice_keeps_the_first_time() {
    let h = Harness::new();
    let task = h.put_aside(&h.owner, json!({ "kind": "task", "title": "Learning harness" })).await;
    h.advance(60);
    let again = h.patch(&h.owner, task, json!({ "later": true })).await;
    assert_eq!(again["later_at"], "2026-12-03T09:00:00.000Z");
    assert_eq!(h.actions(task).await, ["created", "edited"], "the second says nothing new");

    let back = h.patch(&h.owner, task, json!({ "later": false })).await;
    assert_eq!(back["later_at"], Value::Null);
    let home = h.ok(Method::GET, "/home", &h.owner, None).await;
    assert_eq!(ids(&home["tasks"]), [task]);
}

#[tokio::test]
async fn an_agent_refiling_its_task_only_brings_it_back_with_something_new() {
    let h = Harness::new();
    let ci = h.agent("ci").await;
    let task = |due: &str, attention: &str| json!({ "kind": "task", "key": "k", "title": "Run the codemod", "due_on": due, "attention": attention });
    let later = h.put_aside(&ci, task("2026-12-10", "none")).await;

    h.post(&ci, task("2026-12-10", "none")).await;
    assert!(h.in_later(later).await, "the same task again");
    h.post(&ci, task("2026-12-10", "normal")).await;
    assert!(h.in_later(later).await, "normal isn't enough");
    h.post(&ci, json!({ "kind": "task", "key": "k", "title": "Run the codemod" })).await;
    assert!(h.in_later(later).await, "losing its day isn't a reason to come back");

    h.post(&ci, task("2026-12-11", "none")).await;
    assert!(!h.in_later(later).await, "a new day is");

    h.patch(&h.owner, later, json!({ "later": true })).await;
    h.post(&ci, task("2026-12-11", "urgent")).await;
    let entry = h.get(later).await;
    assert_eq!((entry["later_at"].clone(), entry["asking"].clone()), (Value::Null, json!(true)), "so is urgent");

    h.patch(&h.owner, later, json!({ "later": true })).await;
    h.post(&ci, task("2026-12-11", "urgent")).await;
    assert!(h.in_later(later).await, "put aside while urgent, the same urgent doesn't undo it");
    let mut again = task("2026-12-11", "urgent");
    again["reraise"] = json!(true);
    h.post(&ci, again).await;
    assert_eq!(h.get(later).await["asking"], true, "reraise always does");
}

#[tokio::test]
async fn i_bring_a_task_back_by_dating_flagging_or_snoozing_it() {
    let h = Harness::new();
    let ci = h.agent("ci").await;
    let owner = h.owner.clone();
    let asking = json!({ "kind": "task", "title": "Learning harness", "attention": "normal" });

    let dated = h.put_aside(&ci, asking.clone()).await;
    h.patch(&owner, dated, json!({ "due_on": "2026-12-05" })).await;
    assert!(!h.in_later(dated).await);

    let flagged = h.put_aside(&ci, asking.clone()).await;
    let entry = h.patch(&owner, flagged, json!({ "attention": "normal" })).await;
    assert_eq!((entry["later_at"].clone(), entry["asking"].clone()), (Value::Null, json!(true)), "even at the level the agent had set");

    let snoozed = h.put_aside(&ci, asking.clone()).await;
    let entry = h.ok(Method::POST, &format!("/entries/{snoozed}/snooze"), &owner, Some(json!({ "until": "2026-12-04T08:00:00Z" }))).await;
    assert_eq!((entry["later_at"].clone(), entry["snoozed_until"].clone()), (Value::Null, json!("2026-12-04T08:00:00.000Z")));

    let quiet = h.put_aside(&ci, asking).await;
    let entry = h.ok(Method::POST, &format!("/entries/{quiet}/dismiss"), &owner, None).await;
    assert!(entry["later_at"].is_string(), "dismissing it leaves it where it is");
    assert_eq!(entry["dismissed_at"], Value::Null);
}

#[tokio::test]
async fn an_agent_cant_put_aside_what_i_want_back() {
    let h = Harness::new();
    let ci = h.agent("ci").await;
    let owner = h.owner.clone();
    let (_, dated) = h.post(&owner, json!({ "kind": "task", "title": "Dated", "due_on": "2026-12-05" })).await;
    let (_, flagged) = h.post(&owner, json!({ "kind": "task", "title": "Flagged", "attention": "normal" })).await;
    let (_, snoozed) = h.post(&ci, json!({ "kind": "task", "title": "Snoozed", "attention": "normal" })).await;
    h.ok(Method::POST, &format!("/entries/{}/snooze", id(&snoozed)), &owner, Some(json!({ "until": "2026-12-04T08:00:00Z" }))).await;
    for task in [&dated, &flagged, &snoozed] {
        let path = format!("/entries/{}", id(task));
        let (status, _) = h.call(Method::PATCH, &path, Some(&ci), Some(json!({ "later": true }))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{}", task["title"]);
        // Clearing the day in the same change is no way around it.
        let (status, _) = h.call(Method::PATCH, &path, Some(&ci), Some(json!({ "later": true, "due_on": null }))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{}", task["title"]);
        assert!(!h.in_later(id(task)).await);

        h.patch(&owner, id(task), json!({ "later": true })).await;
        assert!(h.in_later(id(task)).await, "I can");
        h.patch(&ci, id(task), json!({ "later": true })).await;
    }

    let (_, plain) = h.post(&owner, json!({ "kind": "task", "title": "Undated" })).await;
    h.advance(1);
    let entry = h.patch(&ci, id(&plain), json!({ "later": true })).await;
    assert!(entry["later_at"].is_string());
    let unseen = &h.get(id(&plain)).await["unseen_changes"];
    assert_eq!(unseen["before"], json!({ "later_at": null }), "I'm told an agent moved it");
}

#[tokio::test]
async fn later_is_only_for_open_tasks_with_nothing_bringing_them_back() {
    let h = Harness::new();
    let owner = h.owner.clone();
    let (_, note) = h.post(&owner, json!({ "kind": "note", "title": "A thought" })).await;
    let (_, done) = h.post(&owner, json!({ "kind": "task", "title": "Done" })).await;
    h.patch(&owner, id(&done), json!({ "done": true })).await;
    let (_, open) = h.post(&owner, json!({ "kind": "task", "title": "Open" })).await;
    let (_, margin) = h.call(Method::POST, &format!("/entries/{}/notes", id(&open)), Some(&owner), Some(json!({ "body": "x" }))).await;
    for (entry, change) in [
        (&note, json!({ "later": true })),
        (&done, json!({ "later": true })),
        (&margin, json!({ "later": true })),
        (&open, json!({ "later": true, "due_on": "2026-12-05" })),
        (&open, json!({ "later": true, "attention": "normal" })),
        (&open, json!({ "later": true, "reraise": true })),
        (&open, json!({ "later": true, "done": true })),
    ] {
        let (status, body) = h.call(Method::PATCH, &format!("/entries/{}", id(entry)), Some(&owner), Some(change.clone())).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{change}: {body}");
    }
    let (status, _) = h.post(&owner, json!({ "kind": "task", "title": "x", "later": true })).await;
    assert!(status.is_client_error(), "a post doesn't take it");

    h.patch(&owner, id(&open), json!({ "later": true })).await;
    let entry = h.patch(&owner, id(&open), json!({ "kind": "note" })).await;
    assert_eq!(entry["later_at"], Value::Null, "a note is never in Later");
}

#[tokio::test]
async fn completing_or_reverting_never_leaves_a_task_in_two_states() {
    let h = Harness::new();
    let owner = h.owner.clone();
    let revert_last = async |entry: i64| {
        let last = h.events(entry).await.last().unwrap()["id"].as_i64().unwrap();
        h.ok(Method::POST, &format!("/events/{last}/revert"), &h.owner, None).await
    };

    let done = h.put_aside(&owner, json!({ "kind": "task", "title": "Learning harness" })).await;
    let entry = h.patch(&owner, done, json!({ "done": true })).await;
    assert_eq!(entry["later_at"], Value::Null);
    let entry = h.patch(&owner, done, json!({ "done": false })).await;
    assert_eq!(entry["later_at"], Value::Null, "reopened into the open list");

    // Snoozed, put aside, undone: the snooze is back.
    let (_, task) = h.post(&owner, json!({ "kind": "task", "title": "Snoozed first" })).await;
    let task = id(&task);
    h.ok(Method::POST, &format!("/entries/{task}/snooze"), &owner, Some(json!({ "until": "2026-12-04T08:00:00Z" }))).await;
    let entry = h.patch(&owner, task, json!({ "later": true })).await;
    assert_eq!(entry["snoozed_until"], Value::Null);
    let entry = revert_last(task).await;
    assert_eq!((entry["later_at"].clone(), entry["snoozed_until"].clone()), (Value::Null, json!("2026-12-04T08:00:00.000Z")));

    // Put aside, dated, undone: back in Later without the day.
    let task = h.put_aside(&owner, json!({ "kind": "task", "title": "Dated since" })).await;
    h.patch(&owner, task, json!({ "due_on": "2026-12-05" })).await;
    let entry = revert_last(task).await;
    assert!(entry["later_at"].is_string());
    assert_eq!(entry["due_on"], Value::Null);

    // Brought back, then snoozed: undoing the first puts it in Later and ends the snooze.
    let task = h.put_aside(&owner, json!({ "kind": "task", "title": "Snoozed since" })).await;
    h.patch(&owner, task, json!({ "later": false })).await;
    let brought_back = h.events(task).await.last().unwrap()["id"].as_i64().unwrap();
    h.ok(Method::POST, &format!("/entries/{task}/snooze"), &owner, Some(json!({ "until": "2026-12-04T08:00:00Z" }))).await;
    let entry = h.ok(Method::POST, &format!("/events/{brought_back}/revert"), &owner, None).await;
    assert!(entry["later_at"].is_string());
    assert_eq!(entry["snoozed_until"], Value::Null);
}

#[tokio::test]
async fn a_task_in_later_reaches_no_device_until_it_comes_back() {
    let h = Harness::new();
    let ci = h.agent("ci").await;
    subscribe_all(&h, "https://push.example/all").await;
    let task = h.put_aside(&ci, json!({ "kind": "task", "title": "Rotate keys", "due_on": "2026-12-04", "attention": "urgent" })).await;
    assert_eq!(h.tick().await.pushes_sent, 0, "put aside before it was sent");
    h.clock.set(at("2026-12-04T08:00:00Z"));
    assert_eq!(h.tick().await.pushes_sent, 0, "nor on its due morning");
    h.patch(&h.owner, task, json!({ "later": false })).await;
    assert_eq!(h.tick().await.pushes_sent, 1, "back, and overdue");
}

#[tokio::test]
async fn a_quiet_task_put_aside_before_it_was_sent_isnt_printed() {
    let (h, printer, _) = Harness::with_printer(json!([{ "min_level": "none" }])).await;
    let agent = h.agent("brief").await;
    h.put_aside(&agent, json!({ "kind": "task", "title": "Tidy the skills" })).await;
    h.post(&agent, json!({ "kind": "task", "title": "Renew the passport" })).await;
    h.tick().await;
    let printed = printer.printed();
    let titles: Vec<&Value> = printed.iter().map(|t| &t["title"]).collect();
    assert_eq!(titles, ["Renew the passport"]);
}

#[tokio::test]
async fn capture_files_a_task_straight_into_later() {
    let h = Harness::new();
    let preview = h.ok(Method::POST, "/capture", &h.owner, Some(json!({ "text": "[] learning harness later", "dry_run": true }))).await;
    assert_eq!((preview["later"].clone(), preview["tokens"][1]["kind"].clone()), (json!(true), json!("later")));
    let task = h.ok(Method::POST, "/capture", &h.owner, Some(json!({ "text": "[] learning harness later" }))).await;
    assert_eq!(task["title"], "learning harness");
    assert!(h.in_later(id(&task)).await);
    assert_eq!(h.ok(Method::GET, "/home", &h.owner, None).await["tasks"], json!([]));

    let note = h.ok(Method::POST, "/capture", &h.owner, Some(json!({ "text": "read this later" }))).await;
    assert_eq!((note["title"].clone(), note["later_at"].clone()), (json!("read this later"), Value::Null));
}
