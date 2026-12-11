//! Agents, tokens, settings, capture, push devices and quiet agents: I create, rename,
//! rotate and revoke agents, change settings, capture lines and manage push devices; agents
//! post and call routes that are mine; time passes and the scheduler runs. Checks the auth
//! contract, that a refused write changes nothing, that capture saves what its preview
//! showed, push levels, quiet-agent notes and the scorecard (src/auth.rs, src/agents.rs,
//! src/capture.rs, src/push.rs, docs/design.md).

use axum::http::Method;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tear_host::{Choice, Failure, Host, HostCtx, Hosts, Sent, Test, TestInfo, World};

use crate::harness::{fail, no_500, Api};

const NAMES: [&str; 4] = ["researcher", "monitor", "brief", "owner"];
const TZS: [&str; 3] = ["Europe/Madrid", "America/Los_Angeles", "Not/AZone"];
const CAPTURES: [&str; 9] = [
    "[] call Lena tomorrow",
    "! deploy broke #prod",
    "!",
    "#work",
    "[] #work",
    "[] today",
    "note with #UPPER and #ok_1 2026-12-10",
    "a #l1 #l2 #l3 #l4 #l5 #l6 #l7 #l8 #l9 #l10 #l11 #l12 #l13 #l14 #l15 #l16 #l17 #l18 #l19 #l20 #l21",
    "first line fri\nsecond line\n  third",
];
const ENDPOINTS: [&str; 2] = ["https://push.example/a", "https://push.example/b"];
const P256DH: &str = "BLn9b-VR0ca83knDNZ32dCHGyjJp-1riX9ZTN40MqV8K_LpQmLqxC_DoHvqvFXO_nGdAB4W9dogZb_sM-uV4JbY";
const AUTH: &str = "_ordMnz7uTCmrpBTeUV4Bw";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Act {
    CreateAgent { name: u8, interval: Option<u16> },
    Rename { agent: u8, name: u8 },
    Interval { agent: u8, minutes: Option<u16> },
    Rotate { agent: u8 },
    Revoke { agent: u8 },
    /// An agent calls /me with its current token, or with one it held before a rotate.
    Me { agent: u8, old: bool },
    /// An agent calls a route that is mine.
    Forbidden { agent: u8, route: u8 },
    Post { agent: u8, level: u8 },
    Read { entry: u8 },
    Dismiss { entry: u8 },
    Settings { tz: Option<u8>, morning: Option<u8>, evening: Option<u8> },
    Capture { text: u8, agent: Option<u8> },
    Subscribe { endpoint: u8 },
    Level { endpoint: u8, level: u8 },
    Unsubscribe { endpoint: u8 },
    Advance { minutes: u16 },
    Tick,
}

#[derive(Clone)]
struct Agent {
    id: i64,
    token: String,
    old_tokens: Vec<String>,
    live: bool,
}

pub struct Access {
    api: Api,
    agents: Vec<Agent>,
    entries: Vec<i64>,
    /// Requests with a token the server can't resolve. The failure limiter answers 429 to
    /// everyone after 10 in a minute, so the model stops sending them before that.
    bad_tokens: u32,
}

impl Access {
    fn owner(&self) -> String {
        self.api.owner.clone()
    }
    fn agent(&self, i: u8) -> Option<&Agent> {
        (!self.agents.is_empty()).then(|| &self.agents[i as usize % self.agents.len()])
    }
    fn subs(&self) -> Vec<Value> {
        self.api.get("/push/subscriptions")["subscriptions"].as_array().cloned().unwrap_or_default()
    }
    fn sub_id(&self, endpoint: u8) -> Option<i64> {
        let e = ENDPOINTS[endpoint as usize % 2];
        self.subs().iter().find(|s| s["endpoint"] == json!(e)).and_then(|s| s["id"].as_i64())
    }
    fn live_agents(&self) -> Vec<Value> {
        self.api.get("/agents")["agents"].as_array().cloned().unwrap_or_default()
    }
}

pub struct AccessHost;

impl Host for AccessHost {
    type App = Access;
    type Action = Act;
    type Reply = Value;
    type Snap = Value;

    fn open(&self, _: &HostCtx) -> Result<Access, Failure> {
        Ok(Access { api: Api::open()?, agents: vec![], entries: vec![], bad_tokens: 0 })
    }

    fn act(&self, s: &mut Access, a: Act, _: &HostCtx) -> Result<Value, Failure> {
        let owner = s.owner();
        let skip = json!({ "status": 0 });
        Ok(match a {
            Act::CreateAgent { name, interval } => {
                let mut body = json!({ "name": NAMES[name as usize % 4] });
                if let Some(m) = interval {
                    body["expected_interval_minutes"] = json!(m);
                }
                let taken = s.live_agents().iter().any(|a| a["name"] == body["name"]);
                let (st, v) = s.api.call(Method::POST, "/agents", Some(&owner), Some(body.clone()));
                if st == 201 {
                    s.agents.push(Agent { id: v["agent"]["id"].as_i64().unwrap(), token: v["token"].as_str().unwrap().into(), old_tokens: vec![], live: true });
                }
                json!({ "status": st, "body": body, "after": v, "taken": taken })
            }
            Act::Rename { agent, name } => {
                let Some(ag) = s.agent(agent).cloned() else { return Ok(skip) };
                let name = NAMES[name as usize % 4];
                let taken = s.live_agents().iter().any(|a| a["name"] == json!(name) && a["id"] != json!(ag.id));
                let (st, v) = s.api.call(Method::PATCH, &format!("/agents/{}", ag.id), Some(&owner), Some(json!({ "name": name })));
                json!({ "status": st, "after": v, "taken": taken, "live": ag.live, "name": name })
            }
            Act::Interval { agent, minutes } => {
                let Some(ag) = s.agent(agent).cloned() else { return Ok(skip) };
                let (st, v) = s.api.call(Method::PATCH, &format!("/agents/{}", ag.id), Some(&owner), Some(json!({ "expected_interval_minutes": minutes })));
                json!({ "status": st, "after": v, "live": ag.live })
            }
            Act::Rotate { agent } => {
                let i = agent as usize % s.agents.len().max(1);
                let Some(ag) = s.agent(agent).cloned() else { return Ok(skip) };
                let (st, v) = s.api.call(Method::POST, &format!("/agents/{}/rotate", ag.id), Some(&owner), None);
                if st == 200 {
                    let a = &mut s.agents[i];
                    a.old_tokens.push(std::mem::replace(&mut a.token, v["token"].as_str().unwrap().into()));
                }
                json!({ "status": st, "after": v, "live": ag.live })
            }
            Act::Revoke { agent } => {
                let i = agent as usize % s.agents.len().max(1);
                let Some(ag) = s.agent(agent).cloned() else { return Ok(skip) };
                let (st, v) = s.api.call(Method::DELETE, &format!("/agents/{}", ag.id), Some(&owner), None);
                if st == 204 {
                    s.agents[i].live = false;
                }
                json!({ "status": st, "after": v, "live": ag.live })
            }
            Act::Me { agent, old } => {
                let Some(ag) = s.agent(agent).cloned() else { return Ok(skip) };
                let token = if old { ag.old_tokens.last().cloned() } else { Some(ag.token.clone()) };
                let Some(token) = token else { return Ok(skip) };
                let should_work = ag.live && !old;
                if !should_work {
                    if s.bad_tokens >= 8 {
                        return Ok(skip);
                    }
                    s.bad_tokens += 1;
                }
                let (st, v) = s.api.call(Method::GET, "/me", Some(&token), None);
                json!({ "status": st, "after": v, "should_work": should_work, "id": ag.id })
            }
            Act::Forbidden { agent, route } => {
                let Some(ag) = s.agent(agent).cloned() else { return Ok(skip) };
                if !ag.live {
                    return Ok(skip);
                }
                let e = s.entries.first().copied().unwrap_or(1);
                let routes: Vec<(Method, String, Option<Value>)> = vec![
                    (Method::POST, format!("/entries/{e}/dismiss"), None),
                    (Method::DELETE, format!("/entries/{e}"), None),
                    (Method::PATCH, "/settings".into(), Some(json!({ "timezone": "Europe/Madrid" }))),
                    (Method::POST, "/agents".into(), Some(json!({ "name": "sneaky" }))),
                    (Method::POST, format!("/agents/{}/rotate", ag.id), None),
                    (Method::DELETE, format!("/agents/{}", ag.id), None),
                    (Method::GET, "/home".into(), None),
                    (Method::POST, "/push/subscriptions".into(), Some(json!({ "endpoint": "https://evil.example/x", "p256dh": P256DH, "auth": AUTH }))),
                ];
                let (m, path, body) = routes[route as usize % routes.len()].clone();
                let before = (s.api.get("/me"), s.live_agents(), s.subs());
                let (st, v) = s.api.call(m, &path, Some(&ag.token), body);
                let after = (s.api.get("/me"), s.live_agents(), s.subs());
                let strip = |agents: &Vec<Value>| agents.iter().map(|a| { let mut a = a.clone(); a["last_seen_at"] = Value::Null; a["quiet"] = Value::Null; a }).collect::<Vec<_>>();
                let unchanged = before.0 == after.0 && strip(&before.1) == strip(&after.1) && before.2 == after.2;
                json!({ "status": st, "after": v, "path": path, "unchanged": unchanged })
            }
            Act::Post { agent, level } => {
                let Some(ag) = s.agent(agent).cloned() else { return Ok(skip) };
                if !ag.live {
                    return Ok(skip);
                }
                let level = ["none", "normal", "urgent"][level as usize % 3];
                let (st, v) = s.api.call(Method::POST, "/entries", Some(&ag.token), Some(json!({ "kind": "report", "title": "r", "attention": level })));
                if st == 201 {
                    s.entries.push(v["id"].as_i64().unwrap());
                }
                json!({ "status": st, "after": v })
            }
            Act::Read { entry } | Act::Dismiss { entry } => {
                if s.entries.is_empty() {
                    return Ok(skip);
                }
                let id = s.entries[entry as usize % s.entries.len()];
                let what = if matches!(a, Act::Read { .. }) { "read" } else { "dismiss" };
                let (st, v) = s.api.call(Method::POST, &format!("/entries/{id}/{what}"), Some(&owner), None);
                json!({ "status": st, "after": v })
            }
            Act::Settings { tz, morning, evening } => {
                let mut body = json!({});
                if let Some(t) = tz {
                    body["timezone"] = json!(TZS[t as usize % 3]);
                }
                if let Some(m) = morning {
                    body["morning_hour"] = json!(m);
                }
                if let Some(e) = evening {
                    body["evening_hour"] = json!(e);
                }
                let before = s.api.get("/me");
                let (st, v) = s.api.call(Method::PATCH, "/settings", Some(&owner), Some(body.clone()));
                json!({ "status": st, "body": body, "after": v, "me_before": before, "me_after": s.api.get("/me") })
            }
            Act::Capture { text, agent } => {
                let token = match agent {
                    Some(i) => match s.agent(i) {
                        Some(a) if a.live => a.token.clone(),
                        _ => return Ok(skip),
                    },
                    None => owner.clone(),
                };
                let text = CAPTURES[text as usize % CAPTURES.len()];
                let (_, preview) = s.api.call(Method::POST, "/capture", Some(&token), Some(json!({ "text": text, "dry_run": true })));
                let (st, v) = s.api.call(Method::POST, "/capture", Some(&token), Some(json!({ "text": text })));
                if st == 201 {
                    s.entries.push(v["id"].as_i64().unwrap());
                }
                let entries = s.api.get("/entries?limit=200")["entries"].as_array().map(|a| a.len());
                json!({ "status": st, "text": text, "preview": preview, "after": v, "entries": entries })
            }
            Act::Subscribe { endpoint } => {
                let e = ENDPOINTS[endpoint as usize % 2];
                let before = s.subs().into_iter().find(|x| x["endpoint"] == json!(e));
                let (st, v) = s.api.call(Method::POST, "/push/subscriptions", Some(&owner), Some(json!({ "endpoint": e, "p256dh": P256DH, "auth": AUTH })));
                json!({ "status": st, "before": before, "after": v, "count": s.subs().len() })
            }
            Act::Level { endpoint, level } => {
                let Some(id) = s.sub_id(endpoint) else { return Ok(skip) };
                let level = ["off", "urgent", "all"][level as usize % 3];
                let (st, v) = s.api.call(Method::PATCH, &format!("/push/subscriptions/{id}"), Some(&owner), Some(json!({ "level": level })));
                json!({ "status": st, "after": v, "level": level })
            }
            Act::Unsubscribe { endpoint } => {
                let Some(id) = s.sub_id(endpoint) else { return Ok(skip) };
                let (st, v) = s.api.call(Method::DELETE, &format!("/push/subscriptions/{id}"), Some(&owner), None);
                json!({ "status": st, "after": v, "gone": s.subs().iter().all(|x| x["id"] != json!(id)) })
            }
            Act::Advance { minutes } => {
                s.api.advance(minutes as i64);
                json!({ "status": 200 })
            }
            Act::Tick => {
                let levels: Vec<(String, String)> = s.subs().iter().map(|x| (x["endpoint"].as_str().unwrap().into(), x["level"].as_str().unwrap().into())).collect();
                s.api.pushes.0.lock().unwrap().clear();
                let report = s.api.tick();
                let sent: Vec<(String, i64)> = std::mem::take(&mut *s.api.pushes.0.lock().unwrap());
                let sent: Vec<Value> = sent.into_iter().map(|(e, id)| {
                    let entry = s.api.get(&format!("/entries/{id}"));
                    json!({ "endpoint": e, "level": levels.iter().find(|l| l.0 == e).map(|l| l.1.clone()), "entry": entry })
                }).collect();
                let quiet: Vec<Value> = s.live_agents().into_iter().filter(|a| a["quiet"] == json!(true)).collect();
                let notes: Vec<Value> = s.api.get("/entries?author=system&limit=200")["entries"].as_array().cloned().unwrap_or_default()
                    .into_iter().filter(|e| e["agent_attention"] != json!("none")).collect();
                json!({ "status": if report["ok"] == json!(true) { 200 } else { 500 }, "after": report, "sent": sent, "quiet": quiet, "notes": notes })
            }
        })
    }
}

pub struct AccessTest;

impl Test for AccessTest {
    type State = ();
    type Action = Act;

    fn info(&self) -> TestInfo {
        TestInfo {
            id: "access".to_owned(),
            description: Some("Agents, tokens, settings, capture, push devices and quiet agents".to_owned()),
            max_steps: Some(18),
            bug: None,
            services: None,
            hosts: vec!["access".to_owned()],
            concurrency: None,
            allow_pending: None,
            processes: None,
        }
    }

    fn hosts(&self) -> Hosts {
        Hosts::new().host("access", AccessHost)
    }

    fn state(&self) {}

    fn choices(&self, w: &World<'_, ()>) -> Vec<Choice<Act>> {
        let s = w.app::<Access>("access");
        let mut v = vec![];
        for name in 0..4 {
            v.push(Choice::exact(Act::CreateAgent { name, interval: None }));
            v.push(Choice::exact(Act::CreateAgent { name, interval: Some(60) }).weight(2));
        }
        for t in 0..3 {
            v.push(Choice::exact(Act::Settings { tz: Some(t), morning: None, evening: None }));
            v.push(Choice::exact(Act::Settings { tz: Some(t), morning: Some(20), evening: None }));
        }
        v.push(Choice::exact(Act::Settings { tz: None, morning: Some(7), evening: Some(19) }));
        v.push(Choice::exact(Act::Settings { tz: None, morning: None, evening: Some(5) }));
        for text in 0..CAPTURES.len() as u8 {
            v.push(Choice::exact(Act::Capture { text, agent: None }));
        }
        v.push(Choice::exact(Act::Capture { text: 1, agent: Some(0) }));
        for endpoint in 0..2 {
            v.push(Choice::exact(Act::Subscribe { endpoint }).weight(2));
            for level in 0..3 {
                v.push(Choice::exact(Act::Level { endpoint, level }));
            }
            v.push(Choice::exact(Act::Unsubscribe { endpoint }));
        }
        v.push(Choice::exact(Act::Advance { minutes: 90 }).weight(3));
        v.push(Choice::exact(Act::Tick).weight(4));
        if !s.agents.is_empty() {
            for agent in 0..2 {
                for name in 0..4 {
                    v.push(Choice::exact(Act::Rename { agent, name }));
                }
                v.push(Choice::exact(Act::Interval { agent, minutes: Some(30) }));
                v.push(Choice::exact(Act::Interval { agent, minutes: None }));
                v.push(Choice::exact(Act::Rotate { agent }).weight(2));
                v.push(Choice::exact(Act::Revoke { agent }));
                v.push(Choice::exact(Act::Me { agent, old: false }).weight(3));
                v.push(Choice::exact(Act::Me { agent, old: true }).weight(2));
                for route in 0..8 {
                    v.push(Choice::exact(Act::Forbidden { agent, route }));
                }
                for level in 0..3 {
                    v.push(Choice::exact(Act::Post { agent, level }).weight(2));
                }
            }
        }
        if !s.entries.is_empty() {
            for entry in 0..2 {
                v.push(Choice::exact(Act::Read { entry }).weight(2));
                v.push(Choice::exact(Act::Dismiss { entry }).weight(2));
            }
        }
        v
    }

    fn act(&self, w: &mut World<'_, ()>, a: Act) -> Result<(), Failure> {
        w.send("access", a);
        Ok(())
    }

    fn reply(&self, _: &mut World<'_, ()>, sent: &Sent, r: Value) -> Result<(), Failure> {
        let a: Act = sent.decode()?;
        let st = r["status"].as_u64().unwrap_or(0);
        if st == 0 {
            return Ok(());
        }
        no_500(&format!("{a:?}"), st, &r["after"])?;
        let after = &r["after"];
        let ok = (200..300).contains(&st);
        match &a {
            Act::CreateAgent { name, .. } => {
                let reserved = NAMES[*name as usize % 4] == "owner";
                let want_ok = !reserved && r["taken"] == json!(false);
                if ok != want_ok {
                    return fail("agent-names", format!("{st} creating {} (taken: {}): {after}", r["body"], r["taken"]));
                }
            }
            Act::Rename { .. } => {
                let reserved = r["name"] == json!("owner");
                let want = if reserved { 400 } else if r["live"] == json!(false) { 404 } else if r["taken"] == json!(true) { 400 } else { 200 };
                if st != want {
                    return fail("rename-status", format!("{st}, expected {want}: {after}"));
                }
            }
            Act::Interval { .. } | Act::Rotate { .. } | Act::Revoke { .. } => {
                let want_ok = r["live"] == json!(true);
                if ok != want_ok || (!ok && st != 404) {
                    return fail("agent-ops-on-live-only", format!("{a:?} on live={} answered {st}: {after}", r["live"]));
                }
            }
            Act::Me { .. } => {
                if r["should_work"] == json!(true) {
                    if st != 200 || after["id"] != r["id"] || after["kind"] != json!("agent") {
                        return fail("token-works", format!("{st}: {after}"));
                    }
                } else if st != 401 {
                    return fail("dead-token-401", format!("old or revoked token answered {st}: {after}"));
                }
            }
            Act::Forbidden { .. } => {
                if st != 403 {
                    return fail("owner-routes-403", format!("agent got {st} on {}: {after}", r["path"]));
                }
                if r["unchanged"] != json!(true) {
                    return fail("refused-changes-nothing", format!("{}", r["path"]));
                }
            }
            Act::Post { .. } if !ok => return fail("post-accepted", format!("{st}: {after}")),
            Act::Settings { .. } => {
                let (b, m) = (&r["me_before"], &r["me_after"]);
                if !ok {
                    if b != m && b["timezone"] != m["timezone"] && b["morning_hour"] == m["morning_hour"] {
                        // The timezone is saved before the hours are checked.
                        return Err(Failure::known_bug("settings-timezone-saved-on-400"));
                    }
                    if b != m {
                        return fail("refused-settings-change-nothing", format!("{st} for {} but /me went {b} -> {m}", r["body"]));
                    }
                } else {
                    let body = &r["body"];
                    for (f, k) in [("timezone", "timezone"), ("morning_hour", "morning_hour"), ("evening_hour", "evening_hour")] {
                        if !body[f].is_null() && m[k] != body[f] {
                            return fail("settings-apply", format!("{f}: sent {} but /me has {}", body[f], m[k]));
                        }
                    }
                    if m["morning_hour"].as_u64() >= m["evening_hour"].as_u64() {
                        return fail("morning-before-evening", format!("{m}"));
                    }
                }
            }
            Act::Capture { .. } => {
                let p = &r["preview"];
                let title_ok = p["title"].as_str().is_some_and(|t| !t.trim().is_empty() && t.chars().count() <= 300);
                if title_ok != ok {
                    return fail("capture-saves-when-preview-has-title", format!("{st} for {:?}; preview {p}; {after}", r["text"]));
                }
                if ok {
                    for f in ["kind", "title", "body", "labels", "due_on"] {
                        if after[f] != p[f] {
                            return fail("capture-saves-preview", format!("{f}: preview {} saved {} for {:?}", p[f], after[f], r["text"]));
                        }
                    }
                    if after["labels"].as_array().is_some_and(|l| l.len() > 20) {
                        return Err(Failure::known_bug("capture-skips-label-cap"));
                    }
                    if after["labels"].as_array().is_some_and(|l| l.len() > 20) {
                        return fail("capture-label-cap", format!("{} labels saved (POST /entries allows 20): {:?}", after["labels"].as_array().unwrap().len(), r["text"]));
                    }
                }
            }
            Act::Subscribe { .. } => {
                if st != 201 {
                    return fail("subscribe-accepted", format!("{st}: {after}"));
                }
                if let Some(before) = r["before"].as_object() {
                    if after["id"] != before["id"] || after["level"] != before["level"] {
                        return fail("resubscribe-keeps", format!("{:?} -> {after}", before));
                    }
                }
            }
            Act::Level { .. } if !ok || after["level"] != r["level"] => return fail("level-set", format!("{st}: {after}")),
            Act::Unsubscribe { .. } if st != 204 || r["gone"] != json!(true) => return fail("unsubscribe", format!("{st}: {after}")),
            Act::Tick => {
                let (q, n) = (r["quiet"].as_array().unwrap(), r["notes"].as_array().unwrap());
                if q.len() != n.len() {
                    return fail("one-note-per-quiet-agent", format!("{} quiet agents, {} open notes: {q:?} / {n:?}", q.len(), n.len()));
                }
                for p in r["sent"].as_array().into_iter().flatten() {
                    let level = p["level"].as_str().unwrap_or("?");
                    let urgent = p["entry"]["attention"] == json!("urgent");
                    let allowed = match level {
                        "all" => true,
                        "urgent" => urgent,
                        _ => false,
                    };
                    if !allowed {
                        return fail("push-levels", format!("pushed to a device at {level}: {}", p["entry"]));
                    }
                    if p["entry"]["asking"] != json!(true) {
                        return fail("push-only-asking", format!("{}", p["entry"]));
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn check(&self, w: &World<'_, ()>) -> Result<(), Failure> {
        let s = w.app::<Access>("access");
        let agents = s.live_agents();
        let live: Vec<i64> = s.agents.iter().filter(|a| a.live).map(|a| a.id).collect();
        let listed: Vec<i64> = agents.iter().filter_map(|a| a["id"].as_i64()).collect();
        let mut sorted = live.clone();
        sorted.sort();
        let mut l2 = listed.clone();
        l2.sort();
        if sorted != l2 {
            return fail("agents-listed", format!("live {live:?}, listed {listed:?}"));
        }
        let mut names = std::collections::HashSet::new();
        for a in &agents {
            if !names.insert(a["name"].clone()) {
                return fail("unique-live-names", format!("{a}"));
            }
            // Scorecard counts are counts of the same entries.
            let sc = s.api.get(&format!("/agents/{}/scorecard", a["id"]));
            let filed = sc["filed"].as_i64().unwrap_or(-1);
            for f in ["opened", "dismissed_unopened", "urgent"] {
                if sc[f].as_i64().unwrap_or(-1) > filed || sc[f].as_i64().unwrap_or(-1) < 0 {
                    return fail("scorecard-bounded", format!("{f} vs filed {filed}: {sc}"));
                }
            }
            if sc["opened"].as_i64().unwrap() + sc["dismissed_unopened"].as_i64().unwrap() > filed {
                return fail("scorecard-opened-or-dismissed", format!("{sc}"));
            }
            let mine = s.api.get("/entries?limit=200")["entries"].as_array().map(|e| e.iter().filter(|e| e["author"]["id"] == a["id"]).count() as i64).unwrap_or(-1);
            if mine != filed {
                return fail("scorecard-filed", format!("scorecard says {filed}, /entries by author id lists {mine}: {sc}"));
            }
        }
        Ok(())
    }
}
