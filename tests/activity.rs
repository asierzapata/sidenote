//! Activity, end to end: the Mac app (an ordinary agent) posts activity events over HTTP,
//! and visits and metrics come back out of the real router and a real SQLite. The streams
//! are small mornings; every time in them is 2026-12-09, UTC, unless a test says otherwise.

use axum::Router;
use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use chrono::{DateTime, Utc};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sidenote::db::{Clock, Db};
use sidenote::live::{Change, Topic};
use sidenote::{AppState, admin, app};
use tower::ServiceExt;

const WEB: &str = "web/web-search@stack:search-v2";
const API: &str = "api/api-billing@fix-invoice";
const REX_BLOCK: &str = "block:0f8fad5b-d9cb-469f-a165-70867728950e";
const CLAUDE_SESSION: &str = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const OTHER_SESSION: &str = "3f2b8d14-9a6e-4c71-8b05-d1e2f3a4b5c6";

/// One Claude session per thread, unless a test names the session itself.
fn session_of(thread: &str) -> &'static str {
    if thread == API { OTHER_SESSION } else { CLAUDE_SESSION }
}

struct H {
    app: Router,
    state: AppState,
    clock: Clock,
    owner: String,
    mac: String,
}

impl H {
    async fn new() -> H {
        let db = Db::open_in_memory().unwrap();
        let owner = admin::init(&db).unwrap();
        let state = AppState::new(db, false);
        let clock = state.clock.clone();
        clock.set("2026-12-09T13:00:00Z".parse::<DateTime<Utc>>().unwrap());
        let mut h = H { app: app(state.clone()), state, clock, owner, mac: String::new() };
        let (_, created) = h.call(Method::POST, "/agents", Some(&h.owner.clone()), Some(json!({ "name": "time-tracker" }))).await;
        h.mac = created["token"].as_str().unwrap().to_string();
        h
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

    /// The Mac app sends a batch; it must be accepted.
    async fn send(&self, feed: &Feed) -> Value {
        let (status, body) = self.call(Method::POST, "/activity/events", Some(&self.mac), Some(feed.batch())).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    /// A batch that must be rejected with 400; returns the message.
    async fn rejected(&self, batch: Value) -> String {
        let (status, body) = self.call(Method::POST, "/activity/events", Some(&self.mac), Some(batch)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        body["error"]["message"].as_str().unwrap().to_string()
    }

    async fn get(&self, path: &str) -> Value {
        let (status, body) = self.call(Method::GET, path, Some(&self.owner), None).await;
        assert_eq!(status, StatusCode::OK, "GET {path}: {body}");
        body
    }

    async fn visits(&self, query: &str) -> Vec<Value> {
        self.get(&format!("/activity/visits?{query}")).await["visits"].as_array().unwrap().clone()
    }
}

// ---------------------------------------------------------------------------------------
// Building activity event streams
// ---------------------------------------------------------------------------------------

fn threads() -> Vec<Value> {
    vec![
        json!({ "key": WEB, "repo": "web", "worktree": "web-search", "branch": "search-ranking-3", "stack": "search-v2", "rex_session": "search" }),
        json!({ "key": API, "repo": "api", "worktree": "api-billing", "branch": "fix-invoice" }),
    ]
}

/// What the Mac app would send: threads, then events, each with its own ULID.
struct Feed {
    threads: Vec<Value>,
    events: Vec<Value>,
}

fn stamp(at: &str) -> String {
    if at.len() == 8 { format!("2026-12-09T{at}.000Z") } else { at.to_string() }
}

impl Feed {
    fn new() -> Feed {
        Feed { threads: threads(), events: vec![] }
    }

    fn batch(&self) -> Value {
        json!({ "threads": self.threads, "events": self.events })
    }

    fn push(mut self, at: &str, kind: &str, thread: Option<&str>, extra: Value) -> Feed {
        let id = format!("01JF3Z8Q4M9X2V7K5N6P8R{:04}", self.events.len());
        let mut e = json!({ "id": id, "at": stamp(at), "kind": kind, "thread": thread });
        e.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        self.events.push(e);
        self
    }

    fn focus(self, at: &str, thread: &str) -> Feed {
        let surface = json!({ "app": "com.rex.app", "category": "terminal", "ref": { "type": "rex_block", "id": REX_BLOCK } });
        self.push(at, "focus", Some(thread), json!({ "surface": surface }))
    }

    fn slack(self, at: &str) -> Feed {
        self.push(at, "focus", None, json!({ "surface": { "app": "com.tinyspeck.slackmacgap", "category": "comms", "ref": null } }))
    }

    fn presence(self, at: &str, state: &str) -> Feed {
        self.push(at, "presence", None, json!({ "state": state }))
    }

    fn agent(self, at: &str, thread: &str, state: &str) -> Feed {
        self.agent_session(at, thread, session_of(thread), state)
    }

    fn agent_session(self, at: &str, thread: &str, session: &str, state: &str) -> Feed {
        self.push(at, "agent_state", Some(thread), json!({ "state": state, "agent_session": session }))
    }

    fn action(self, at: &str, thread: &str, state: &str) -> Feed {
        self.push(at, "action", Some(thread), json!({ "state": state, "agent_session": session_of(thread) }))
    }

    fn ping(self, at: &str, source: &str) -> Feed {
        self.push(at, "trigger", None, json!({ "state": format!("notification:{source}") }))
    }
}

/// A morning, two threads in parallel: `web` (search ranking) and `api` (billing fix).
///
/// 09:00 I start on web and prompt it. 09:03 I move to api and prompt it. While I'm there web
/// finishes (09:10), and a Slack banner pulls me away (09:12). I come back to api, glance at
/// it for 6 s, and go to web, which has been waiting 4 minutes: I answer it. 09:20 I go idle
/// and come back at 09:35. api asked for permission while I was away; I look at it and
/// don't answer. 09:40 I pause.
fn morning() -> Feed {
    Feed::new()
        .focus("09:00:00", WEB)
        .action("09:00:30", WEB, "prompt_submitted")
        .agent("09:00:31", WEB, "running")
        .focus("09:03:00", API)
        .action("09:03:10", API, "prompt_submitted")
        .agent("09:03:11", API, "running")
        .agent("09:10:00", WEB, "done")
        .ping("09:12:00", "slack")
        .slack("09:12:10")
        .focus("09:14:00", API)
        .focus("09:14:06", WEB)
        .action("09:14:30", WEB, "prompt_submitted")
        .agent("09:14:31", WEB, "running")
        .presence("09:20:00", "idle")
        .agent("09:25:00", API, "waiting_permission")
        .presence("09:35:00", "active")
        .focus("09:35:02", API)
        .presence("09:40:00", "paused")
}

/// One line per visit: who, from when, how long, and what it was.
fn rows(visits: &[Value]) -> Vec<String> {
    visits
        .iter()
        .map(|v| {
            let who = match v["thread"].as_str() {
                Some(WEB) => "web",
                Some(API) => "api",
                _ => "slack",
            };
            let mut s = format!("{who} {} {}s", &v["start"].as_str().unwrap()[11..19], v["seconds"]);
            if let Some(q) = v["quadrant"].as_str() {
                s += &format!(" {q}");
            }
            if v["glance"] == true {
                s += " glance";
            }
            if let Some(t) = v["triggered_by"].as_str() {
                s += &format!(" triggered:{}", t.trim_start_matches("notification:"));
            }
            s
        })
        .collect()
}

// ---------------------------------------------------------------------------------------
// A morning, read back
// ---------------------------------------------------------------------------------------

#[tokio::test]
async fn a_morning_becomes_visits_with_their_quadrants_glances_and_interruption() {
    let h = H::new().await;
    let sent = h.send(&morning()).await;
    assert_eq!(sent, json!({ "accepted": 18, "duplicates": 0 }));

    let visits = h.visits("from=2026-12-09&to=2026-12-09").await;
    assert_eq!(
        rows(&visits),
        [
            "web 09:00:00 180s self_directed",
            "api 09:03:00 550s self_directed",
            "slack 09:12:10 110s triggered:slack",
            "api 09:14:00 6s polling glance",
            "web 09:14:06 354s orchestration",
            "api 09:35:02 298s deferral",
        ]
    );
    // The Slack visit is the interruption of api; the visit after it is a return, not a trigger.
    assert_eq!(visits[2]["interrupted"], API);
    assert_eq!(visits[1]["interrupted"], Value::Null);
    // web asked (it finished) and I answered with a prompt; api asked while I was away and I didn't.
    assert_eq!((visits[4]["asked"].clone(), visits[4]["acted"].clone()), (json!(true), json!(["prompt_submitted"])));
    assert_eq!((visits[5]["asked"].clone(), visits[5]["acted"].clone()), (json!(true), json!([])));
    assert_eq!(visits[0]["surface"], json!({ "app": "com.rex.app", "category": "terminal", "ref": { "type": "rex_block", "id": REX_BLOCK } }));

    let only_api = h.visits(&format!("from=2026-12-09&thread={}", "api%2Fapi-billing%40fix-invoice")).await;
    assert_eq!(only_api.len(), 3);
}

#[tokio::test]
async fn the_same_morning_as_numbers() {
    let h = H::new().await;
    h.send(&morning()).await;

    let m = h.get("/activity/metrics?from=2026-12-09&to=2026-12-09&group_by=day").await;
    let day = &m["groups"][0];
    assert_eq!(m["groups"].as_array().unwrap().len(), 1);
    assert_eq!(day["key"], "2026-12-09");
    assert_eq!(day["active_seconds"], 180 + 550 + 110 + 6 + 354 + 298);
    assert_eq!(day["visits"], json!({ "orchestration": 1, "deferral": 1, "self_directed": 2, "polling": 1, "no_thread": 1 }));
    assert_eq!(day["glances"], 1);
    assert_eq!(day["interruptions"], 1);
    // web to api, api to Slack, Slack to api, api to web; back on api at 09:35 came after 15
    // minutes away, which isn't switching.
    assert_eq!(day["switches"], 4);
    // web waited 09:10:00 to 09:14:06. api asked at 09:25:00, but I was idle until 09:35:00 and
    // came to it at 09:35:02: only those 2 s were spent waiting while I was at the Mac.
    assert_eq!(day["waiting_on_me"], json!({ "total_seconds": 246 + 2, "worst_seconds": 246 }));
    assert_eq!(day["longest_span_seconds"], 550);
    assert_eq!(day["unexplained_away_seconds"], 900, "idle 09:20 to 09:35; the pause isn't counted");
    // One agent from 09:00:31, two from 09:03:11, one from the 09:10 finish, two again from 09:14:31.
    assert_eq!(day["concurrency"], json!({ "peak": 2, "mean": 1.67 }));
    assert_eq!(m["total"]["active_seconds"], day["active_seconds"]);

    let by_thread = h.get("/activity/metrics?from=2026-12-09&to=2026-12-09&group_by=thread").await;
    let keys: Vec<_> = by_thread["groups"].as_array().unwrap().iter().map(|g| (g["key"].as_str(), g["active_seconds"].as_i64().unwrap())).collect();
    assert_eq!(keys, [(Some(API), 550 + 6 + 298), (Some(WEB), 180 + 354), (None, 110)]);
    let web = &by_thread["groups"][1];
    assert_eq!(web["waiting_on_me"]["total_seconds"], 246);
    assert_eq!(web["unexplained_away_seconds"], Value::Null);
    let api = &by_thread["groups"][0];
    assert_eq!(api["interruptions"], 1, "the thread I was pulled off");
    assert_eq!(api["switches"], 2, "counted for where I switched to: 09:03 and 09:14");
    assert_eq!((web["switches"].clone(), by_thread["groups"][2]["switches"].clone()), (json!(1), json!(1)));
}

#[tokio::test]
async fn a_range_inside_the_morning_cuts_visits_but_keeps_what_they_earned() {
    let h = H::new().await;
    h.send(&morning()).await;

    // From 09:13: the Slack visit began before it, and web's wait began at 09:10.
    let visits = h.visits("from=2026-12-09T09:13:00Z&to=2026-12-09T09:17:00Z").await;
    assert_eq!(rows(&visits), ["slack 09:13:00 60s triggered:slack", "api 09:14:00 6s polling glance", "web 09:14:06 174s orchestration"]);
    assert_eq!((visits[0]["clipped_start"].clone(), visits[2]["clipped_start"].clone()), (json!(true), json!(false)));
    assert_eq!(visits[2]["asked"], true, "asked at 09:10, before the range");

    let m = h.get("/activity/metrics?from=2026-12-09T09:13:00Z&to=2026-12-09T09:17:00Z&group_by=day").await;
    let total = &m["total"];
    assert_eq!(total["active_seconds"], 60 + 6 + 174);
    assert_eq!(total["visits"], json!({ "orchestration": 1, "deferral": 0, "self_directed": 0, "polling": 1, "no_thread": 0 }), "the Slack visit began before the range");
    assert_eq!(total["interruptions"], 0);
    assert_eq!(total["switches"], 2, "to api and to web; the switch to Slack was before the range");
    assert_eq!(total["waiting_on_me"]["total_seconds"], 60 + 6, "web had been waiting since 09:10, and I came at 09:14:06");
}

#[tokio::test]
async fn a_visit_still_going_stops_at_now() {
    let h = H::new().await;
    h.send(&Feed::new().focus("09:50:00", WEB)).await;
    h.clock.set("2026-12-09T10:00:00Z".parse().unwrap());
    let visits = h.visits("from=2026-12-09").await;
    assert_eq!(rows(&visits), ["web 09:50:00 600s polling"]);
}

#[tokio::test]
async fn days_and_hours_are_in_my_timezone() {
    let h = H::new().await;
    h.call(Method::PATCH, "/settings", Some(&h.owner), Some(json!({ "timezone": "Europe/Madrid" }))).await;
    h.clock.set("2026-12-10T12:00:00Z".parse().unwrap());
    // 22:30Z to 23:30Z is 23:30 to 00:30 in Madrid.
    h.send(&Feed::new().focus("2026-12-09T22:30:00.000Z", WEB).presence("2026-12-09T23:30:00.000Z", "locked")).await;

    let days = h.get("/activity/metrics?from=2026-12-09&to=2026-12-10&group_by=day").await;
    let by_day: Vec<_> = days["groups"].as_array().unwrap().iter().map(|g| (g["key"].as_str().unwrap(), g["active_seconds"].as_i64().unwrap(), g["visits"]["polling"].as_i64().unwrap())).collect();
    assert_eq!(by_day, [("2026-12-09", 1800, 1), ("2026-12-10", 1800, 0)], "split at local midnight, counted on the day it began");

    let hours = h.get("/activity/metrics?from=2026-12-09&to=2026-12-10&group_by=hour").await;
    let by_hour: Vec<_> = hours["groups"].as_array().unwrap().iter().map(|g| (g["key"].as_str().unwrap(), g["active_seconds"].as_i64().unwrap())).collect();
    assert_eq!(by_hour, [("2026-12-09T23", 1800), ("2026-12-10T00", 1800)]);

    // `2026-12-09` means that day in Madrid, so UTC's 22:30 belongs to it and 23:30 doesn't.
    assert_eq!(h.visits("from=2026-12-09&to=2026-12-09").await.len(), 1);
    let m = h.get("/activity/metrics?from=2026-12-09&to=2026-12-09").await;
    assert_eq!(m["total"]["active_seconds"], 1800);
}

// ---------------------------------------------------------------------------------------
// The rules, one at a time, through the API
// ---------------------------------------------------------------------------------------

#[tokio::test]
async fn an_agent_that_turns_waiting_while_i_am_on_the_thread_asks_nothing() {
    let h = H::new().await;
    h.send(
        &Feed::new()
            .focus("09:00:00", WEB)
            .agent("09:01:00", WEB, "running")
            .agent("09:05:00", WEB, "waiting_input") // in front of me
            .focus("09:06:00", API)
            .focus("09:10:00", WEB),
    )
    .await;
    let visits = h.visits("from=2026-12-09").await;
    assert_eq!(rows(&visits), ["web 09:00:00 360s polling", "api 09:06:00 240s polling", "web 09:10:00 13800s polling"]);
    assert!(visits.iter().all(|v| v["asked"] == false));
    let m = h.get("/activity/metrics?from=2026-12-09").await;
    assert_eq!(m["total"]["waiting_on_me"], json!({ "total_seconds": 0, "worst_seconds": 0 }), "no waiting time either");
}

#[tokio::test]
async fn a_finished_session_that_is_then_ended_stops_waiting_when_it_ends() {
    let h = H::new().await;
    h.send(
        &Feed::new()
            .focus("09:00:00", API)
            .agent("09:01:00", WEB, "running")
            .agent("09:10:00", WEB, "done")
            .agent("09:20:00", WEB, "ended") // Claude Code's SessionEnd: I closed it unseen
            .focus("09:30:00", WEB),
    )
    .await;
    let visits = h.visits("from=2026-12-09").await;
    assert_eq!(visits[1]["asked"], false, "nothing was waiting when I got there");
    assert_eq!(visits[1]["quadrant"], "polling");
    let m = h.get("/activity/metrics?from=2026-12-09").await;
    assert_eq!(m["total"]["waiting_on_me"], json!({ "total_seconds": 600, "worst_seconds": 600 }), "09:10 to 09:20, not to my visit");
    assert_eq!(m["total"]["concurrency"]["peak"], 1);
    let end_of_day = h.get("/activity/metrics?from=2026-12-09T09:25:00Z&to=2026-12-09T09:29:00Z").await;
    assert_eq!(end_of_day["total"]["concurrency"], json!({ "peak": 0, "mean": 0.0 }), "ended: no longer concurrent");
}

#[tokio::test]
async fn one_running_and_one_waiting_session_on_a_thread_ask_and_count_as_one_thread() {
    let h = H::new().await;
    h.send(
        &Feed::new()
            .focus("09:00:00", API)
            .agent_session("09:01:00", WEB, CLAUDE_SESSION, "running")
            .agent_session("09:02:00", WEB, OTHER_SESSION, "running")
            .agent_session("09:05:00", WEB, OTHER_SESSION, "waiting_input")
            .focus("09:10:00", WEB),
    )
    .await;
    let visits = h.visits("from=2026-12-09&to=2026-12-09T09:20:00Z").await;
    assert_eq!(visits[1]["asked"], true, "the other session is still running, and the thread asked");
    let m = h.get("/activity/metrics?from=2026-12-09&to=2026-12-09T09:20:00Z").await;
    assert_eq!(m["total"]["waiting_on_me"], json!({ "total_seconds": 300, "worst_seconds": 300 }));
    assert_eq!(m["total"]["concurrency"]["peak"], 1, "two live sessions, one thread");
}

#[tokio::test]
async fn ending_one_of_two_sessions_leaves_the_thread_live() {
    let h = H::new().await;
    h.send(
        &Feed::new()
            .focus("09:00:00", API) // concurrency is measured while I'm at the Mac
            .agent_session("09:01:00", WEB, CLAUDE_SESSION, "running")
            .agent_session("09:02:00", WEB, OTHER_SESSION, "running")
            .agent_session("09:05:00", WEB, OTHER_SESSION, "ended"),
    )
    .await;
    let m = h.get("/activity/metrics?from=2026-12-09T09:06:00Z&to=2026-12-09T09:09:00Z").await;
    assert_eq!(m["total"]["concurrency"], json!({ "peak": 1, "mean": 1.0 }), "the first session still runs");
}

#[tokio::test]
async fn a_session_with_no_event_for_twelve_hours_ends_at_its_last_event_plus_twelve_hours() {
    let h = H::new().await;
    h.send(&Feed::new().focus("08:00:00", API).agent("09:00:00", WEB, "done")).await;
    h.clock.set("2026-12-09T23:00:00Z".parse().unwrap());
    let m = h.get("/activity/metrics?from=2026-12-09T08:00:00Z").await;
    assert_eq!(m["total"]["waiting_on_me"], json!({ "total_seconds": 43200, "worst_seconds": 43200 }), "09:00 to 21:00");
}

#[tokio::test]
async fn any_event_carrying_the_session_id_keeps_it_from_going_stale() {
    let h = H::new().await;
    h.clock.set("2026-12-09T23:00:00Z".parse().unwrap());
    h.send(&Feed::new().focus("08:00:00", API).agent("09:00:00", WEB, "done").action("20:00:00", WEB, "prompt_submitted")).await;
    let m = h.get("/activity/metrics?from=2026-12-09T08:00:00Z").await;
    assert_eq!(m["total"]["waiting_on_me"]["total_seconds"], 14 * 3600, "09:00 to now: its last event was 20:00, so it's stale only at 08:00 tomorrow");
}

#[tokio::test]
async fn waiting_stops_counting_while_i_am_away_and_resumes_when_i_am_back() {
    let h = H::new().await;
    h.send(
        &Feed::new()
            .focus("09:00:00", API)
            .agent("09:01:00", WEB, "done")
            .presence("09:10:00", "idle")
            .presence("09:20:00", "locked")
            .presence("09:30:00", "active")
            .focus("09:35:00", WEB),
    )
    .await;
    let m = h.get("/activity/metrics?from=2026-12-09&to=2026-12-09").await;
    assert_eq!(m["total"]["waiting_on_me"], json!({ "total_seconds": 540 + 300, "worst_seconds": 540 }), "09:01 to 09:10, then 09:30 to 09:35");
    assert_eq!(h.visits("from=2026-12-09").await[1]["asked"], true, "away doesn't unask it");
}

#[tokio::test]
async fn going_idle_mid_visit_ends_it_and_only_a_focus_brings_it_back() {
    let h = H::new().await;
    h.send(&Feed::new().focus("09:00:00", WEB).presence("09:05:00", "idle").presence("09:08:00", "active").focus("09:09:00", WEB).presence("09:12:00", "asleep")).await;
    assert_eq!(rows(&h.visits("from=2026-12-09").await), ["web 09:00:00 300s polling", "web 09:09:00 180s polling"]);
}

#[tokio::test]
async fn repeated_focus_on_one_thread_is_one_visit() {
    let h = H::new().await;
    let safari = json!({ "surface": { "app": "com.apple.Safari", "category": "browser", "ref": { "type": "pr", "id": "acme/web#412" } } });
    h.send(
        &Feed::new()
            .focus("09:00:00", WEB)
            .push("09:02:00", "focus", Some(WEB), safari)
            .focus("09:03:00", WEB)
            .focus("09:05:00", API),
    )
    .await;
    assert_eq!(rows(&h.visits("from=2026-12-09&to=2026-12-09T09:06:00Z").await), ["web 09:00:00 300s polling", "api 09:05:00 60s polling"]);
}

#[tokio::test]
async fn a_notification_explains_a_switch_only_in_the_thirty_seconds_before_it() {
    let h = H::new().await;
    h.send(
        &Feed::new()
            .focus("09:00:00", WEB)
            .ping("09:10:00", "slack")
            .slack("09:10:30") // 30 s: triggered
            .focus("09:12:00", WEB)
            .ping("09:14:00", "slack")
            .slack("09:14:31") // 31 s: not triggered
            .focus("09:16:00", WEB)
            .ping("09:18:00", "calendar")
            .slack("09:18:10") // the wrong source
            .focus("09:19:00", WEB),
    )
    .await;
    let visits = h.visits("from=2026-12-09&to=2026-12-09T09:20:00Z").await;
    let triggered: Vec<_> = visits.iter().filter(|v| v["thread"].is_null()).map(|v| v["triggered_by"].clone()).collect();
    assert_eq!(triggered, [json!("notification:slack"), Value::Null, Value::Null]);
    assert_eq!(h.get("/activity/metrics?from=2026-12-09&to=2026-12-09T09:20:00Z").await["total"]["interruptions"], 1);
}

#[tokio::test]
async fn a_glance_is_under_ten_seconds_and_an_action_makes_it_more_than_one() {
    let h = H::new().await;
    h.send(
        &Feed::new()
            .focus("09:00:00", WEB)
            .focus("09:00:09", API) // 9 s
            .focus("09:00:12", WEB) // 3 s, with a commit
            .action("09:00:13", WEB, "commit")
            .focus("09:00:15", API) // 3 s
            .focus("09:00:25", WEB), // 10 s exactly
    )
    .await;
    let visits = h.visits("from=2026-12-09&to=2026-12-09T09:00:30Z").await;
    assert_eq!(
        rows(&visits),
        [
            "web 09:00:00 9s polling glance",
            "api 09:00:09 3s polling glance",
            "web 09:00:12 3s self_directed",
            "api 09:00:15 10s polling",
            "web 09:00:25 5s polling glance"
        ]
    );
}

// ---------------------------------------------------------------------------------------
// Ingest
// ---------------------------------------------------------------------------------------

#[tokio::test]
async fn a_resent_batch_is_accepted_once_and_a_late_event_in_it_still_lands() {
    let h = H::new().await;
    let mut rx = h.state.live.subscribe();
    let feed = morning();
    assert_eq!(h.send(&feed).await, json!({ "accepted": 18, "duplicates": 0 }));
    let before = rows(&h.visits("from=2026-12-09").await);

    assert_eq!(h.send(&feed).await, json!({ "accepted": 0, "duplicates": 18 }), "a retry after a lost answer");
    assert_eq!(rows(&h.visits("from=2026-12-09").await), before, "nothing doubled");

    // The same batch plus one more activity event.
    let longer = Feed { threads: feed.threads.clone(), events: feed.events.clone() }.focus("09:45:00", API);
    assert_eq!(h.send(&longer).await, json!({ "accepted": 1, "duplicates": 18 }));

    let changes: Vec<Change> = std::iter::from_fn(|| rx.try_recv().ok()).collect();
    assert_eq!(
        changes,
        [
            Change { topics: vec![Topic::Activity], entry: None, origin: None },
            Change { topics: vec![Topic::Activity], entry: None, origin: None },
        ],
        "a live update for each batch that stored something, none for the pure resend"
    );
}

#[tokio::test]
async fn out_of_order_batches_derive_the_same_visits_as_in_order_ones() {
    let in_order = H::new().await;
    in_order.send(&morning()).await;

    // The Mac was offline: the later chunks arrive first, and each chunk backwards.
    let late = H::new().await;
    let all = morning();
    for chunk in all.events.chunks(5).rev() {
        let mut events = chunk.to_vec();
        events.reverse();
        late.send(&Feed { threads: all.threads.clone(), events }).await;
    }

    for path in [
        "/activity/visits?from=2026-12-09",
        "/activity/metrics?from=2026-12-09&group_by=day",
        "/activity/metrics?from=2026-12-09&group_by=thread",
    ] {
        assert_eq!(late.get(path).await, in_order.get(path).await, "{path}");
    }
}

#[tokio::test]
async fn a_batch_with_one_bad_item_stores_nothing_and_names_the_item() {
    let h = H::new().await;
    let mut feed = Feed::new().focus("09:00:00", WEB).agent("09:01:00", WEB, "running").focus("09:02:00", API);
    feed.events.push(json!({ "id": "01JF3Z8Q4M9X2V7K5N6P8R0099", "at": "2026-12-09T09:03:00.000Z", "kind": "scroll", "thread": null }));
    let message = h.rejected(feed.batch()).await;
    assert!(message.starts_with("events[3]:") && message.contains("unknown kind \"scroll\""), "{message}");

    // Nothing of it was stored: not the three good events, not the threads.
    assert_eq!(h.get("/activity/threads").await["threads"], json!([]));
    assert_eq!(h.visits("from=2026-12-09").await.len(), 0);
    // Resending the good part works as if the first try had never happened.
    feed.events.pop();
    assert_eq!(h.send(&feed).await, json!({ "accepted": 3, "duplicates": 0 }));
}

#[tokio::test]
async fn a_thread_the_batch_doesnt_introduce_and_i_dont_know_is_rejected_whole() {
    let h = H::new().await;
    let feed = Feed::new().focus("09:00:00", WEB).focus("09:01:00", "ghost/ghost@nowhere");
    let message = h.rejected(feed.batch()).await;
    assert!(message.starts_with("events[1]:") && message.contains("unknown thread"), "{message}");
    assert_eq!(h.get("/activity/threads").await["threads"], json!([]), "the batch's own threads weren't kept either");
    assert_eq!(h.visits("from=2026-12-09").await.len(), 0, "nor the valid event before it");
}

#[tokio::test]
async fn threads_sent_earlier_are_known_and_a_new_batch_updates_them() {
    let h = H::new().await;
    h.send(&Feed::new().focus("09:00:00", WEB)).await;
    h.clock.set("2026-12-09T14:00:00Z".parse().unwrap());
    let (status, _) = h
        .call(
            Method::POST,
            "/activity/events",
            Some(&h.mac),
            Some(json!({ "events": [Feed::new().focus("13:59:00", WEB).events[0].clone()] })),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "an event for a thread that an earlier batch sent");

    let mut moved = threads()[0].clone();
    moved["branch"] = json!("search-ranking-4");
    h.call(Method::POST, "/activity/events", Some(&h.mac), Some(json!({ "threads": [moved] }))).await;
    let listed = h.get("/activity/threads").await;
    let web = listed["threads"].as_array().unwrap().iter().find(|t| t["key"] == WEB).unwrap();
    assert_eq!(web["branch"], "search-ranking-4");
    assert_eq!((web["first_seen_at"].as_str(), web["last_seen_at"].as_str()), (Some("2026-12-09T13:00:00.000Z"), Some("2026-12-09T14:00:00.000Z")));
}

#[tokio::test]
async fn a_thread_sent_without_a_rex_session_keeps_the_one_it_had() {
    // Hooks don't know the Rex session's label; the app does. A hook batch mustn't erase it.
    let h = H::new().await;
    h.send(&Feed::new().focus("09:00:00", WEB)).await;
    let mut from_hook = threads()[0].clone();
    from_hook["rex_session"] = json!(null);
    h.call(Method::POST, "/activity/events", Some(&h.mac), Some(json!({ "threads": [from_hook] }))).await;
    let listed = h.get("/activity/threads").await;
    let web = listed["threads"].as_array().unwrap().iter().find(|t| t["key"] == WEB).unwrap();
    assert_eq!(web["rex_session"], "search");
}

/// One broken thing in an otherwise good event, and what the message must say.
#[tokio::test]
async fn the_contract_rejects_what_it_doesnt_know_and_what_could_carry_text() {
    let h = H::new().await;
    let focus = || Feed::new().focus("09:00:00", WEB).events[0].clone();
    let agent = || Feed::new().agent("09:00:00", WEB, "running").events[0].clone();
    let with = |mut e: Value, path: &[&str], value: Value| {
        let mut at = &mut e;
        for key in &path[..path.len() - 1] {
            at = &mut at[*key];
        }
        at[path[path.len() - 1]] = value;
        e
    };
    let cases: Vec<(&str, Value, &str)> = vec![
        ("an unknown kind", with(focus(), &["kind"], json!("typing")), "unknown kind \"typing\""),
        ("an unknown state", with(agent(), &["state"], json!("thinking")), "unknown agent_state state \"thinking\""),
        ("a state of another kind", with(agent(), &["state"], json!("idle")), "unknown agent_state state"),
        ("no state where one is needed", with(agent(), &["state"], Value::Null), "agent_state needs a state"),
        ("a state on a focus", with(focus(), &["state"], json!("active")), "focus takes no state"),
        ("a focus with no surface", with(focus(), &["surface"], Value::Null), "focus needs a surface"),
        ("an unknown category", with(focus(), &["surface", "category"], json!("games")), "unknown surface.category"),
        ("an unknown ref type", with(focus(), &["surface", "ref", "type"], json!("window_title")), "unknown ref.type"),
        ("a window title as a ref id", with(focus(), &["surface", "ref", "id"], json!("Inbox (3) - Gmail")), "ref.id"),
        ("a rex block without its prefix", with(focus(), &["surface", "ref", "id"], json!("0f8fad5b-d9cb-469f-a165-70867728950e")), "block:<uuid>"),
        ("a PR ref with a title in it", with(focus(), &["surface", "ref"], json!({ "type": "pr", "id": "acme/web#412 Fix login" })), "<owner>/<repo>#<n>"),
        ("a window title as the app", with(focus(), &["surface", "app"], json!("Slack | #general | Acme")), "isn't a bundle id"),
        ("a field the contract doesn't have", with(focus(), &["title"], json!("Inbox (3)")), "unknown field `title`"),
        ("a field the surface doesn't have", with(focus(), &["surface", "url"], json!("https://example.com/a?token=1")), "unknown field `url`"),
        ("an id that isn't a ULID", with(focus(), &["id"], json!("abc")), "isn't a ULID"),
        ("a timestamp that isn't one", with(focus(), &["at"], json!("yesterday")), "RFC 3339"),
        ("a timestamp in the future", with(focus(), &["at"], json!("2026-12-09T14:00:00.000Z")), "in the future"),
        ("a session that isn't a uuid", with(agent(), &["agent_session"], json!("my secret session")), "agent_session"),
    ];
    for (name, event, reason) in cases {
        let message = h.rejected(json!({ "threads": threads(), "events": [event] })).await;
        assert!(message.starts_with("events[0]:") && message.contains(reason), "{name}: {message}");
    }

    // Threads are checked too.
    let mut bad_key = threads()[0].clone();
    bad_key["key"] = json!("web/web-search@stack:something-else");
    let message = h.rejected(json!({ "threads": [threads()[1].clone(), bad_key], "events": [] })).await;
    assert!(message.starts_with("threads[1]:") && message.contains("doesn't match"), "{message}");
    let mut long = threads()[1].clone();
    long["branch"] = json!("x".repeat(201));
    let message = h.rejected(json!({ "threads": [long], "events": [] })).await;
    assert!(message.starts_with("threads[0]:") && message.contains("branch"), "{message}");
    let message = h.rejected(json!({ "events": [], "extra": 1 })).await;
    assert!(message.contains("unknown field `extra`"), "{message}");
    assert_eq!(h.get("/activity/threads").await["threads"], json!([]), "none of it stored anything");
}

#[tokio::test]
async fn a_batch_takes_at_most_a_thousand_events() {
    let h = H::new().await;
    let many = |n: usize| {
        let mut feed = Feed::new();
        for i in 0..n {
            let id = format!("01JF3Z8Q4M9X2V7K5N6P8R{i:04}");
            feed.events.push(json!({ "id": id, "at": "2026-12-09T09:00:00.000Z", "kind": "presence", "thread": null, "state": "idle" }));
        }
        feed.batch()
    };
    let message = h.rejected(many(1001)).await;
    assert!(message.contains("at most 1000") && message.contains("1001"), "{message}");
    let (status, body) = h.call(Method::POST, "/activity/events", Some(&h.mac), Some(many(1000))).await;
    assert_eq!((status, body), (StatusCode::OK, json!({ "accepted": 1000, "duplicates": 0 })));
}

#[tokio::test]
async fn only_agents_post_and_owner_or_agents_read() {
    let h = H::new().await;
    let batch = Feed::new().focus("09:00:00", WEB).batch();
    let (status, _) = h.call(Method::POST, "/activity/events", Some(&h.owner), Some(batch.clone())).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "the owner key can't write activity events");
    let (status, _) = h.call(Method::POST, "/activity/events", None, Some(batch)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    for path in ["/activity/visits", "/activity/metrics", "/activity/threads"] {
        let (status, _) = h.call(Method::GET, path, None, None).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{path}");
        let (status, _) = h.call(Method::GET, path, Some(&h.mac), None).await;
        assert_eq!(status, StatusCode::OK, "{path} as an agent");
        let (status, _) = h.call(Method::GET, path, Some(&h.owner), None).await;
        assert_eq!(status, StatusCode::OK, "{path} as the owner");
    }
    for (path, why) in [
        ("/activity/metrics?group_by=week", "group_by"),
        ("/activity/visits?from=tomorrow", "from must be"),
        ("/activity/visits?from=2026-12-09&to=2026-12-08", "after from"),
        ("/activity/visits?from=2026-01-01&to=2026-12-08", "92 days"),
    ] {
        let (status, body) = h.call(Method::GET, path, Some(&h.owner), None).await;
        assert!(status == StatusCode::BAD_REQUEST && body["error"]["message"].as_str().unwrap().contains(why), "{path}: {body}");
    }
}

#[tokio::test]
async fn threads_carry_the_context_project_whose_label_is_their_repo() {
    let h = H::new().await;
    h.send(&morning()).await;
    h.call(Method::POST, "/context/items", Some(&h.owner), Some(json!({ "section": "project", "title": "Search ranking", "label": "web" }))).await;
    h.call(Method::POST, "/context/items", Some(&h.owner), Some(json!({ "section": "goal", "title": "api", "label": "api" }))).await;

    let listed = h.get("/activity/threads").await;
    let by_key = |key: &str| listed["threads"].as_array().unwrap().iter().find(|t| t["key"] == key).unwrap().clone();
    assert_eq!(by_key(WEB)["label"], "web");
    assert_eq!(by_key(WEB)["stack"], "search-v2");
    assert_eq!(by_key(WEB)["rex_session"], "search");
    assert_eq!(by_key(API)["label"], Value::Null, "only a project's label counts, and there's none for api");
    assert_eq!(by_key(API)["stack"], Value::Null);
}

// ---------------------------------------------------------------------------------------
// Spans: runs, waits and time away, for drawing
// ---------------------------------------------------------------------------------------

/// `(start, end)` of each span as `hh:mm:ss`, with `key` (thread or presence) when given.
fn spans(list: &Value, key: &str) -> Vec<String> {
    list.as_array()
        .unwrap()
        .iter()
        .map(|s| {
            let which = match s[key].as_str().unwrap() {
                WEB => "web",
                API => "api",
                other => other,
            };
            format!("{which} {}-{}", &s["start"].as_str().unwrap()[11..19], &s["end"].as_str().unwrap()[11..19])
        })
        .collect()
}

#[tokio::test]
async fn a_thread_that_runs_then_waits_then_gets_my_visit_has_a_run_and_a_wait() {
    let h = H::new().await;
    h.send(&Feed::new().focus("09:00:00", API).agent("09:01:00", WEB, "running").agent("09:05:00", WEB, "done").focus("09:08:00", WEB)).await;
    let r = h.get("/activity/visits?from=2026-12-09&to=2026-12-09T09:30:00Z").await;
    assert_eq!(spans(&r["runs"], "thread"), ["web 09:01:00-09:05:00"]);
    assert_eq!(spans(&r["waits"], "thread"), ["web 09:05:00-09:08:00"]);
    assert_eq!(r["away"], json!([]));
    assert_eq!(r["runs"][0]["start"], "2026-12-09T09:01:00.000Z", "stamped like visits");
}

#[tokio::test]
async fn time_away_is_listed_and_cuts_the_waits_that_span_it() {
    let h = H::new().await;
    h.send(
        &Feed::new()
            .focus("09:00:00", API)
            .agent("09:01:00", WEB, "running")
            .agent("09:02:00", WEB, "done")
            .presence("09:05:00", "idle")
            .presence("09:10:00", "active")
            .focus("09:12:00", WEB),
    )
    .await;
    let r = h.get("/activity/visits?from=2026-12-09&to=2026-12-09T09:30:00Z").await;
    assert_eq!(spans(&r["away"], "presence"), ["idle 09:05:00-09:10:00"]);
    assert_eq!(spans(&r["waits"], "thread"), ["web 09:02:00-09:05:00", "web 09:10:00-09:12:00"], "present-only");
}

#[tokio::test]
async fn two_overlapping_running_sessions_on_one_thread_are_one_run() {
    let h = H::new().await;
    h.send(
        &Feed::new()
            .focus("09:00:00", API)
            .agent_session("09:01:00", WEB, CLAUDE_SESSION, "running")
            .agent_session("09:02:00", WEB, OTHER_SESSION, "running")
            .agent_session("09:04:00", WEB, CLAUDE_SESSION, "ended")
            .agent_session("09:06:00", WEB, OTHER_SESSION, "ended"),
    )
    .await;
    let r = h.get("/activity/visits?from=2026-12-09&to=2026-12-09T09:30:00Z").await;
    assert_eq!(spans(&r["runs"], "thread"), ["web 09:01:00-09:06:00"]);
}

#[tokio::test]
async fn a_run_stops_when_the_agent_waits_and_a_still_open_run_ends_at_the_range_end() {
    let h = H::new().await;
    h.send(
        &Feed::new()
            .focus("09:00:00", API)
            .agent("09:01:00", WEB, "running")
            .agent("09:02:00", WEB, "waiting_input")
            .agent("09:03:00", WEB, "running")
            .agent("09:20:00", API, "running"),
    )
    .await;
    let r = h.get("/activity/visits?from=2026-12-09T09:10:00Z&to=2026-12-09T09:30:00Z").await;
    assert_eq!(spans(&r["runs"], "thread"), ["web 09:10:00-09:30:00", "api 09:20:00-09:30:00"], "clipped to the range");
    let r = h.get("/activity/visits?from=2026-12-09&to=2026-12-09T09:30:00Z").await;
    assert_eq!(spans(&r["runs"], "thread")[..2], ["web 09:01:00-09:02:00", "web 09:03:00-09:30:00"]);
}

#[tokio::test]
async fn the_thread_filter_narrows_waits_and_runs_but_not_time_away() {
    let h = H::new().await;
    h.send(
        &Feed::new()
            .focus("09:00:00", API)
            .agent("09:01:00", WEB, "running")
            .agent("09:01:30", API, "running")
            .agent("09:02:00", WEB, "done")
            .agent("09:03:00", API, "done")
            .presence("09:05:00", "idle")
            .presence("09:10:00", "active"),
    )
    .await;
    let q = format!("/activity/visits?from=2026-12-09&to=2026-12-09T09:30:00Z&thread={WEB}");
    let r = h.get(&q).await;
    assert_eq!(spans(&r["runs"], "thread"), ["web 09:01:00-09:02:00"]);
    assert_eq!(spans(&r["waits"], "thread"), ["web 09:02:00-09:05:00", "web 09:10:00-09:30:00"]);
    assert_eq!(spans(&r["away"], "presence"), ["idle 09:05:00-09:10:00"]);
    let all = h.get("/activity/visits?from=2026-12-09&to=2026-12-09T09:30:00Z").await;
    assert_eq!(all["runs"].as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn coming_back_to_the_same_place_or_after_a_minute_away_is_not_a_switch() {
    let h = H::new().await;
    h.send(
        &Feed::new()
            .focus("10:00:00", WEB)
            .presence("10:05:00", "idle")
            .presence("10:05:20", "active")
            .focus("10:05:21", WEB) // the same thread after 21 s away
            .presence("10:10:00", "idle")
            .presence("10:12:00", "active")
            .focus("10:12:00", API) // somewhere else, but after two minutes away
            .slack("10:15:00") // and straight on to Slack
            .presence("10:16:00", "paused"),
    )
    .await;
    let m = h.get("/activity/metrics?from=2026-12-09&to=2026-12-09&group_by=day").await;
    assert_eq!(m["groups"][0]["switches"], 1, "only api to Slack");
}

#[tokio::test]
async fn passing_through_a_place_for_under_two_seconds_is_not_a_visit_or_a_switch() {
    let h = H::new().await;
    h.send(
        &Feed::new()
            .focus("09:00:00", WEB)
            .slack("09:05:00") // a wrong shortcut: 1 s in Slack and back
            .focus("09:05:01", WEB)
            .slack("09:10:00") // passing through Slack's space on the way to api
            .focus("09:10:01", API)
            .focus("09:12:00", WEB) // 1 s on web, but I commit: a visit
            .action("09:12:00", WEB, "commit")
            .focus("09:12:01", API),
    )
    .await;
    let visits = h.visits("from=2026-12-09&to=2026-12-09T09:15:00Z").await;
    assert_eq!(
        rows(&visits),
        ["web 09:00:00 601s polling", "api 09:10:01 119s polling", "web 09:12:00 1s self_directed", "api 09:12:01 179s polling"]
    );
    let m = h.get("/activity/metrics?from=2026-12-09&to=2026-12-09T09:15:00Z").await;
    assert_eq!(m["total"]["switches"], 3, "web to api, api to web, web to api; Slack was never a stop");
    assert_eq!(m["total"]["glances"], 0);

    let now = h.visits("from=2026-12-09&to=2026-12-09T09:12:02Z").await;
    assert_eq!(rows(&now).last().unwrap(), "api 09:12:01 1s polling glance", "the visit still going may only have just begun");
}
