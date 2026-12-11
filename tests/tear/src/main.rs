//! A tear model of Sidenote's entries: two agents and the owner post, edit, dismiss,
//! snooze, revert, delete and restore entries while the clock moves, all through the real
//! router on an in-memory database. It asserts facts the API shows, never a copy of the
//! rules: what history says, what `asking` implies, and the contracts in docs/design.md.

use std::collections::HashSet;

use axum::body::Body;
use axum::http::{Method, Request};
use axum::Router;
use chrono::{DateTime, Duration, Utc};
use http_body_util::BodyExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sidenote::db::{Clock, Db};
use sidenote::push::{Delivery, PushPayload, PushSender, Subscription, VapidKeys};
use sidenote::{admin, app, scheduler, AppState};
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use tear_host::{serve_tests, Choice, Failure, Host, HostCtx, Hosts, Sent, Test, TestInfo, World};
use tower::ServiceExt;

const T0: &str = "2026-12-03T09:00:00Z";
const LEVELS: [&str; 3] = ["none", "normal", "urgent"];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Act {
    /// An agent posts; with a key, twice in a row (a retry).
    AgentPost { agent: u8, key: Option<u8>, task: bool, level: u8, reraise: bool, title: u8, due: Option<u8> },
    OwnerCreate { task: bool, level: u8, due: Option<u8> },
    Attention { agent: Option<u8>, entry: u8, level: u8, reraise: bool },
    Done { agent: Option<u8>, entry: u8, done: bool },
    Kind { entry: u8, task: bool },
    Due { entry: u8, due: Option<u8> },
    Dismiss { entry: u8 },
    Snooze { entry: u8, minutes: u16 },
    Delete { entry: u8 },
    Restore { entry: u8 },
    Revert { entry: u8, nth: u8 },
    Advance { minutes: u16 },
    Read { entry: u8 },
    Unread { entry: u8 },
    ChangesSeen { entry: u8 },
    Title { agent: Option<u8>, entry: u8, title: u8 },
    /// One scheduler pass: ends snoozes and sends due pushes.
    Tick,
}

/// Records every push the scheduler sends.
#[derive(Default)]
struct Pushes(Mutex<Vec<i64>>);

impl PushSender for Pushes {
    fn send<'a>(&'a self, _: &'a Subscription, _: &'a VapidKeys, p: &'a PushPayload) -> Pin<Box<dyn Future<Output = Delivery> + Send + 'a>> {
        self.0.lock().unwrap().push(p.entry_id);
        Box::pin(async { Delivery::Ok })
    }
}

pub struct Sidenote {
    rt: tokio::runtime::Runtime,
    router: Router,
    clock: Clock,
    owner: String,
    agents: Vec<String>,
    /// Every entry created, deleted or not, in creation order.
    ids: Vec<i64>,
    state: AppState,
    pushes: Arc<Pushes>,
    /// When each entry was last pushed.
    pushed: std::collections::HashMap<i64, String>,
}

impl Sidenote {
    fn call(&self, method: Method, path: &str, token: &str, body: Option<Value>) -> (u16, Value) {
        let req = Request::builder()
            .method(method)
            .uri(format!("/api/v1{path}"))
            .header("authorization", format!("Bearer {token}"));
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
            (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
        })
    }

    fn entry(&self, id: i64) -> Option<Value> {
        let (status, v) = self.call(Method::GET, &format!("/entries/{id}"), &self.owner, None);
        (status == 200).then_some(v)
    }

    fn history(&self, id: i64) -> Vec<Value> {
        let (_, v) = self.call(Method::GET, &format!("/entries/{id}/history"), &self.owner, None);
        v["events"].as_array().cloned().unwrap_or_default()
    }

    fn pick(&self, entry: u8) -> Option<i64> {
        (!self.ids.is_empty()).then(|| self.ids[entry as usize % self.ids.len()])
    }

    fn now(&self) -> String {
        self.clock.now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
    }

    fn token(&self, agent: Option<u8>) -> &str {
        match agent {
            Some(a) => &self.agents[a as usize % self.agents.len()],
            None => &self.owner,
        }
    }
}

fn due_day(offset: u8) -> String {
    let t0: DateTime<Utc> = T0.parse().unwrap();
    (t0 + Duration::days(offset as i64)).format("%Y-%m-%d").to_string()
}

pub struct SidenoteHost;

impl Host for SidenoteHost {
    type App = Sidenote;
    type Action = Act;
    type Reply = Value;
    type Snap = Value;

    fn open(&self, _ctx: &HostCtx) -> Result<Sidenote, Failure> {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let db = Db::open_in_memory().map_err(|e| Failure::assert("open", e.to_string()))?;
        let owner = admin::init(&db).map_err(|e| Failure::assert("open", e.to_string()))?;
        let pushes = Arc::new(Pushes::default());
        let state = AppState::with_push(db, false, pushes.clone());
        let clock = state.clock.clone();
        clock.set(T0.parse().unwrap());
        let router = rt.block_on(async { app(state.clone()) });
        let mut s = Sidenote { rt, router, clock, owner, agents: vec![], ids: vec![], state, pushes, pushed: Default::default() };
        let sub = json!({
            "endpoint": "https://push.example/1",
            "p256dh": "BLn9b-VR0ca83knDNZ32dCHGyjJp-1riX9ZTN40MqV8K_LpQmLqxC_DoHvqvFXO_nGdAB4W9dogZb_sM-uV4JbY",
            "auth": "_ordMnz7uTCmrpBTeUV4Bw",
        });
        let (st, v) = s.call(Method::POST, "/push/subscriptions", &s.owner.clone(), Some(sub));
        assert!(st < 300, "subscribe: {st} {v}");
        for name in ["monitor", "brief"] {
            let (_, v) = s.call(Method::POST, "/agents", &s.owner.clone(), Some(json!({ "name": name })));
            s.agents.push(v["token"].as_str().expect("agent token").to_string());
        }
        Ok(s)
    }

    fn act(&self, s: &mut Sidenote, a: Act, _ctx: &HostCtx) -> Result<Value, Failure> {
        // Real requests are never at the same instant.
        s.clock.set(s.clock.now() + Duration::seconds(1));
        let now = s.now();
        let reply = match a {
            Act::AgentPost { agent, key, task, level, reraise, title, due } => {
                let mut body = json!({
                    "kind": if task { "task" } else { "report" },
                    "title": format!("t{title}"),
                    "attention": LEVELS[level as usize % 3],
                    "reraise": reraise,
                });
                if let Some(k) = key {
                    body["key"] = json!(format!("k{k}"));
                }
                if let Some(d) = due {
                    body["due_on"] = json!(due_day(d));
                }
                let token = s.token(Some(agent)).to_string();
                let (st, first) = s.call(Method::POST, "/entries", &token, Some(body.clone()));
                if st == 201 {
                    s.ids.push(first["id"].as_i64().unwrap());
                }
                let mut r = json!({ "status": st, "after": first });
                if key.is_some() && st < 300 {
                    let id = first["id"].as_i64().unwrap();
                    let events = s.history(id).len();
                    let (st2, second) = s.call(Method::POST, "/entries", &token, Some(body));
                    r["retry"] = json!({ "status": st2, "after": second, "events_before": events, "events_after": s.history(id).len() });
                }
                r
            }
            Act::OwnerCreate { task, level, due } => {
                let mut body = json!({ "kind": if task { "task" } else { "note" }, "title": "mine", "attention": LEVELS[level as usize % 3] });
                if let Some(d) = due {
                    body["due_on"] = json!(due_day(d));
                }
                let (st, v) = s.call(Method::POST, "/entries", &s.owner.clone(), Some(body));
                if st == 201 {
                    s.ids.push(v["id"].as_i64().unwrap());
                }
                json!({ "status": st, "after": v })
            }
            Act::Tick => {
                let state = s.state.clone();
                let report = s.rt.block_on(async move { scheduler::tick(&state).await });
                let sent: Vec<i64> = std::mem::take(&mut *s.pushes.0.lock().unwrap());
                for id in &sent {
                    s.pushed.insert(*id, now.clone());
                }
                // Every live entry asking at urgent should have pushed since it surfaced.
                let mut missed = vec![];
                for &id in &s.ids {
                    if let Some(e) = s.entry(id) {
                        if e["asking"] == json!(true) && e["attention"] == json!("urgent") && e["parent_id"].is_null() {
                            let surfaced = e["surfaced_at"].as_str().unwrap_or("").to_string();
                            if s.pushed.get(&id).is_none_or(|at| at.as_str() < surfaced.as_str()) {
                                missed.push(e);
                            }
                        }
                    }
                }
                json!({ "status": if report.is_ok() { 200 } else { 500 }, "sent": sent, "missed": missed })
            }
            Act::Advance { minutes } => {
                s.clock.set(s.clock.now() + Duration::minutes(minutes as i64));
                json!({ "status": 200 })
            }
            ref other => {
                let entry = match other {
                    Act::Attention { entry, .. }
                    | Act::Done { entry, .. }
                    | Act::Kind { entry, .. }
                    | Act::Due { entry, .. }
                    | Act::Dismiss { entry }
                    | Act::Snooze { entry, .. }
                    | Act::Delete { entry }
                    | Act::Restore { entry }
                    | Act::Revert { entry, .. }
                    | Act::Read { entry }
                    | Act::Unread { entry }
                    | Act::ChangesSeen { entry }
                    | Act::Title { entry, .. } => *entry,
                    _ => unreachable!(),
                };
                let Some(id) = s.pick(entry) else { return Ok(json!({ "status": 0 })) };
                let before = s.entry(id);
                let owner = s.owner.clone();
                let (st, after, extra) = match other {
                    Act::Attention { agent, level, reraise, .. } => {
                        let t = s.token(*agent).to_string();
                        let (st, v) = s.call(Method::PATCH, &format!("/entries/{id}"), &t, Some(json!({ "attention": LEVELS[*level as usize % 3], "reraise": reraise })));
                        (st, v, Value::Null)
                    }
                    Act::Done { agent, done, .. } => {
                        let t = s.token(*agent).to_string();
                        let (st, v) = s.call(Method::PATCH, &format!("/entries/{id}"), &t, Some(json!({ "done": done })));
                        (st, v, Value::Null)
                    }
                    Act::Kind { task, .. } => {
                        let (st, v) = s.call(Method::PATCH, &format!("/entries/{id}"), &owner, Some(json!({ "kind": if *task { "task" } else { "note" } })));
                        (st, v, Value::Null)
                    }
                    Act::Due { due, .. } => {
                        let (st, v) = s.call(Method::PATCH, &format!("/entries/{id}"), &owner, Some(json!({ "due_on": due.map(due_day) })));
                        (st, v, Value::Null)
                    }
                    Act::Dismiss { .. } => {
                        let (st, v) = s.call(Method::POST, &format!("/entries/{id}/dismiss"), &owner, None);
                        (st, v, Value::Null)
                    }
                    Act::Snooze { minutes, .. } => {
                        let until = (s.clock.now() + Duration::minutes(*minutes as i64)).format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
                        let (st, v) = s.call(Method::POST, &format!("/entries/{id}/snooze"), &owner, Some(json!({ "until": until })));
                        (st, v, json!({ "until": until }))
                    }
                    Act::Delete { .. } => {
                        let (st, v) = s.call(Method::DELETE, &format!("/entries/{id}"), &owner, None);
                        (st, v, Value::Null)
                    }
                    Act::Restore { .. } => {
                        let (st, v) = s.call(Method::POST, &format!("/entries/{id}/restore"), &owner, None);
                        (st, v, Value::Null)
                    }
                    Act::Revert { nth, .. } => {
                        let events = s.history(id);
                        if events.is_empty() {
                            return Ok(json!({ "status": 0 }));
                        }
                        let event = events[*nth as usize % events.len()].clone();
                        let (st, v) = s.call(Method::POST, &format!("/events/{}/revert", event["id"]), &owner, None);
                        (st, v, json!({ "event": event }))
                    }
                    Act::Read { .. } | Act::Unread { .. } | Act::ChangesSeen { .. } => {
                        let path = match other {
                            Act::Read { .. } => "read",
                            Act::Unread { .. } => "unread",
                            _ => "changes-seen",
                        };
                        let (st, v) = s.call(Method::POST, &format!("/entries/{id}/{path}"), &owner, None);
                        (st, v, json!({ "detail": s.entry(id) }))
                    }
                    Act::Title { agent, title, .. } => {
                        let t = s.token(*agent).to_string();
                        let (st, v) = s.call(Method::PATCH, &format!("/entries/{id}"), &t, Some(json!({ "title": format!("t{title}") })));
                        (st, v, json!({ "detail": s.entry(id) }))
                    }
                    _ => unreachable!(),
                };
                json!({ "id": id, "status": st, "before": before, "after": after, "extra": extra, "now": now })
            }
        };
        Ok(reply)
    }
}

pub struct EntriesTest;

fn fail(name: &str, msg: String) -> Result<(), Failure> {
    Err(Failure::assert(name, msg))
}

/// Fields every event records, compared with the entry as the API shows it.
const RECORDED: [&str; 6] = ["kind", "title", "body", "labels", "due_on", "done_at"];

impl Test for EntriesTest {
    type State = bool;
    type Action = Act;

    fn info(&self) -> TestInfo {
        TestInfo {
            id: "entries".to_owned(),
            description: Some("Entries, attention and history through the real router".to_owned()),
            max_steps: Some(14),
            bug: None,
            services: None,
            hosts: vec!["sidenote".to_owned()],
            concurrency: None,
            allow_pending: None,
            processes: None,
        }
    }

    fn hosts(&self) -> Hosts {
        Hosts::new().host("sidenote", SidenoteHost)
    }

    /// Whether a revert of a dismiss or snooze has succeeded in this trial (see reply).
    fn state(&self) -> bool {
        false
    }

    fn choices(&self, w: &World<'_, bool>) -> Vec<Choice<Act>> {
        let s = w.app::<Sidenote>("sidenote");
        let mut c = vec![];
        for agent in 0..2 {
            for key in [None, Some(0), Some(1)] {
                for level in 0..3 {
                    c.push(Choice::exact(Act::AgentPost { agent, key, task: false, level, reraise: false, title: 0, due: None }));
                }
            }
        }
        c.push(Choice::exact(Act::AgentPost { agent: 0, key: Some(0), task: false, level: 1, reraise: false, title: 1, due: None }));
        c.push(Choice::exact(Act::AgentPost { agent: 0, key: Some(0), task: false, level: 2, reraise: true, title: 0, due: None }));
        c.push(Choice::exact(Act::AgentPost { agent: 0, key: Some(0), task: true, level: 0, reraise: false, title: 0, due: Some(0) }));
        c.push(Choice::exact(Act::AgentPost { agent: 0, key: Some(1), task: true, level: 1, reraise: false, title: 0, due: Some(1) }));
        c.push(Choice::exact(Act::AgentPost { agent: 1, key: None, task: true, level: 2, reraise: false, title: 0, due: Some(1) }).weight(10));
        for (task, level, due) in [(true, 2, Some(1)), (true, 0, None), (true, 0, Some(0)), (true, 1, Some(1)), (false, 0, None), (false, 2, None)] {
            c.push(Choice::exact(Act::OwnerCreate { task, level, due }));
        }
        c.push(Choice::exact(Act::Advance { minutes: 60 }).weight(2));
        c.push(Choice::exact(Act::Tick).weight(15));
        c.push(Choice::exact(Act::Advance { minutes: 24 * 60 }).weight(10));
        if !s.ids.is_empty() {
            for entry in 0..3u8 {
                for level in 0..3 {
                    c.push(Choice::exact(Act::Attention { agent: None, entry, level, reraise: false }));
                    c.push(Choice::exact(Act::Attention { agent: Some(0), entry, level, reraise: false }));
                }
                c.push(Choice::exact(Act::Attention { agent: Some(1), entry, level: 1, reraise: true }));
                for done in [true, false] {
                    c.push(Choice::exact(Act::Done { agent: None, entry, done }));
                    c.push(Choice::exact(Act::Done { agent: Some(0), entry, done }));
                }
                c.push(Choice::exact(Act::Kind { entry, task: true }));
                c.push(Choice::exact(Act::Kind { entry, task: false }));
                c.push(Choice::exact(Act::Due { entry, due: Some(0) }));
                c.push(Choice::exact(Act::Due { entry, due: Some(2) }));
                c.push(Choice::exact(Act::Due { entry, due: None }));
                c.push(Choice::exact(Act::Dismiss { entry }).weight(3));
                c.push(Choice::exact(Act::Snooze { entry, minutes: 30 }).weight(2));
                c.push(Choice::exact(Act::Snooze { entry, minutes: 26 * 60 }));
                c.push(Choice::exact(Act::Delete { entry }));
                c.push(Choice::exact(Act::Restore { entry }));
                c.push(Choice::exact(Act::Read { entry }).weight(2));
                c.push(Choice::exact(Act::Unread { entry }));
                c.push(Choice::exact(Act::ChangesSeen { entry }));
                for title in 0..2 {
                    c.push(Choice::exact(Act::Title { agent: Some(0), entry, title }).weight(2));
                    c.push(Choice::exact(Act::Title { agent: None, entry, title }));
                }
                for nth in 0..4 {
                    c.push(Choice::exact(Act::Revert { entry, nth }).weight(2));
                }
            }
        }
        c
    }

    fn act(&self, w: &mut World<'_, bool>, a: Act) -> Result<(), Failure> {
        w.send("sidenote", a);
        Ok(())
    }

    fn reply(&self, w: &mut World<'_, bool>, sent: &Sent, r: Value) -> Result<(), Failure> {
        let a: Act = sent.decode()?;
        let status = r["status"].as_u64().unwrap_or(0);
        let quiet_revert = matches!(a, Act::Revert { .. })
            && ["quiet_level", "dismissed_at", "snoozed_until"].iter().any(|f| r["extra"]["event"]["before"].get(*f).is_some());
        if quiet_revert && status < 300 {
            *w.state = true;
        }
        if status >= 500 && quiet_revert {
            // Reverting a dismiss or snooze writes back only that event's quiet fields, so
            // a later snooze or dismiss is left without a quiet_level and the row's CHECK fails.
            return Err(Failure::known_bug("revert-quiet-level-check"));
        }
        if status >= 500 {
            return fail("no-500", format!("{a:?} answered {status}: {}", r["after"]));
        }
        let after = &r["after"];
        let ok = (200..300).contains(&status);
        match &a {
            Act::AgentPost { .. } => {
                if !ok {
                    return fail("post-accepted", format!("post answered {status}: {after}"));
                }
                if let Some(retry) = r.get("retry") {
                    if retry["events_after"] != retry["events_before"] {
                        return fail("keyed-retry-no-event", format!("reposting the same content added history: {retry}"));
                    }
                    let mut x = after.clone();
                    let mut y = retry["after"].clone();
                    for f in ["updated_at"] {
                        x[f] = Value::Null;
                        y[f] = Value::Null;
                    }
                    if x != y {
                        return fail("keyed-retry-idempotent", format!("first: {after}\nsecond: {}", retry["after"]));
                    }
                }
            }
            Act::Dismiss { .. } if ok => {
                if after["asking"] == json!(true) && *w.state {
                    // A quiet revert can leave an entry dismissed with an ended snooze; settling
                    // the snooze drops quiet_level, and the write then treats it as raised.
                    return Err(Failure::known_bug("revert-dismissed-and-snoozed"));
                }
                if after["asking"] == json!(true) {
                    return fail("dismiss-quiets", format!("still asking after dismiss: {after}"));
                }
                if after["read_at"].is_null() {
                    return fail("dismiss-reads", format!("dismiss didn't mark read: {after}"));
                }
            }
            Act::Snooze { .. } if ok => {
                if after["asking"] == json!(true) {
                    return fail("snooze-quiets", format!("still asking after snooze: {after}"));
                }
                if after["snoozed_until"] != r["extra"]["until"] {
                    return fail("snooze-until", format!("snoozed_until {} != {}", after["snoozed_until"], r["extra"]["until"]));
                }
            }
            Act::Tick => {
                let missed = r["missed"].as_array().cloned().unwrap_or_default();
                if !missed.is_empty() && missed.iter().all(|e| e["due_asking"] == json!(true)) {
                    // The scheduler claims pushes from the stored surfaced_at; a due morning
                    // only exists in the view, so it never pushes.
                    return Err(Failure::known_bug("due-morning-no-push"));
                }
                if !missed.is_empty() {
                    return fail("urgent-pushes", format!("urgent and asking but never pushed since surfacing: {}", r["missed"]));
                }
            }
            Act::Read { .. } if ok => {
                if after["read_at"] != r["now"] || after["edited_since_read"] != json!(false) {
                    return fail("read-reads", format!("now {}: {after}", r["now"]));
                }
            }
            Act::Unread { .. } if ok => {
                if !after["read_at"].is_null() {
                    return fail("unread-unreads", format!("{after}"));
                }
            }
            Act::ChangesSeen { .. } if ok => {
                if !r["extra"]["detail"]["unseen_changes"].is_null() {
                    return fail("changes-seen-clears", format!("{}", r["extra"]["detail"]));
                }
            }
            Act::Title { agent: Some(_), .. } if ok => {
                let before = &r["before"];
                let detail = &r["extra"]["detail"];
                let seen_before = !before["read_at"].is_null() || before["author"]["kind"] == json!("owner");
                if before["title"] != after["title"] && seen_before {
                    if detail["unseen_changes"].is_null() {
                        return fail("agent-edit-unseen", format!("before {before}\nafter {detail}"));
                    }
                    if !after["read_at"].is_null() && after["edited_since_read"] != json!(true) {
                        return fail("agent-edit-since-read", format!("{after}"));
                    }
                }
            }
            Act::Revert { .. } => {
                let event = &r["extra"]["event"];
                let action = event["action"].as_str().unwrap_or("");
                let live = !r["before"].is_null();
                let refused = matches!(action, "created" | "deleted" | "restored");
                if refused && status != 400 {
                    return fail("revert-refuses", format!("revert of {action} answered {status}"));
                }
                if !refused && live && !ok {
                    return fail("revert-works", format!("revert of {action} answered {status}: {after}"));
                }
                if !refused && live && ok {
                    if let Some(before) = event["before"].as_object() {
                        for f in ["title", "body", "labels", "due_on"] {
                            if let Some(v) = before.get(f) {
                                if &after[f] != v {
                                    return fail("revert-restores", format!("{f} is {} after reverting to {v}; event {event}", after[f]));
                                }
                            }
                        }
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn check(&self, w: &World<'_, bool>) -> Result<(), Failure> {
        let s = w.app::<Sidenote>("sidenote");
        let (_, home) = s.call(Method::GET, "/home", &s.owner, None);
        let feed: HashSet<i64> =
            home["feed"].as_array().into_iter().flatten().filter_map(|e| e["id"].as_i64()).collect();
        let now = s.now();
        let mut keys = HashSet::new();
        for &id in &s.ids {
            let Some(e) = s.entry(id) else { continue };
            // One live entry per agent and key.
            if let (Some(key), Some(agent)) = (e["key"].as_str(), e["author"]["id"].as_i64()) {
                if !keys.insert((agent, key.to_string())) {
                    return fail("one-live-key", format!("two live entries for agent {agent} key {key}"));
                }
            }
            // The level asked at is the higher of the two, at least normal while due.
            let rank = |v: &Value| LEVELS.iter().position(|l| v == l).unwrap_or(0);
            let mut want = rank(&e["agent_attention"]).max(rank(&e["owner_attention"]));
            if e["due_asking"] == json!(true) {
                want = want.max(1);
            }
            if rank(&e["attention"]) != want {
                return fail("attention-is-max", format!("{e}"));
            }
            if e["asking"] == json!(true) {
                if !e["done_at"].is_null() {
                    return fail("asking-not-done", format!("{e}"));
                }
                if e["snoozed_until"].as_str().is_some_and(|u| u > now.as_str()) {
                    return fail("asking-not-snoozed", format!("now {now}: {e}"));
                }
                if !e["dismissed_at"].is_null() && e["due_asking"] != json!(true) {
                    return fail("asking-not-dismissed", format!("{e}"));
                }
                if !feed.contains(&id) {
                    return fail("asking-in-feed", format!("asking entry {id} missing from home feed: {e}"));
                }
            }
            // History is a faithful record: the latest event that set a field set it to
            // what the entry shows now.
            let events = s.history(id);
            for f in RECORDED {
                if let Some(ev) = events.iter().rev().find(|ev| ev["after"].get(f).is_some()) {
                    if ev["after"][f] != e[f] {
                        return fail("history-matches", format!("{f}: entry has {} but last event {} set {}", e[f], ev["action"], ev["after"][f]));
                    }
                }
            }
        }
        Ok(())
    }
}

fn main() {
    let tests: Vec<Box<dyn tear_host::ErasedTest>> = vec![Box::new(EntriesTest)];
    if let Err(err) = serve_tests(tests) {
        eprintln!("sidenote host error: {err}");
        std::process::exit(1);
    }
}

