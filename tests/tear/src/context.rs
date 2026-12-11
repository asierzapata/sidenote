//! Context and observations: I write and reorder context items, archive, confirm and
//! restore them, while agents post, repost and withdraw observations I give verdicts on,
//! and agents can be revoked. Checks the revision rules, the derived `stale` and `lapsed`,
//! what context.md shows, and the observation key contract (docs/context.md,
//! docs/observations.md, src/context.rs, src/observations.rs).

use axum::http::Method;
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tear_host::{Choice, Failure, Host, HostCtx, Hosts, Sent, Test, TestInfo, World};

use crate::harness::{fail, no_500, Api, T0};

const SECTIONS: [&str; 7] = ["now", "goal", "project", "person", "radar", "direction", "preference"];

/// How long an item stays true without a change or a confirmation, per section.
fn window_days(section: &str) -> i64 {
    match section {
        "now" => 7,
        "project" => 14,
        "goal" | "radar" => 30,
        _ => 90,
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Act {
    Create { section: u8, title: u8, due: Option<u8>, agent: Option<u8> },
    Edit { item: u8, title: u8 },
    Move { item: u8, section: u8 },
    Status { item: u8, status: u8 },
    Archive { item: u8, archived: bool },
    Review { item: u8 },
    Position { item: u8, position: i8 },
    Restore { item: u8, nth: u8 },
    Observe { agent: u8, key: u8, title: u8, about: Option<u8> },
    Withdraw { agent: u8, obs: u8 },
    Verdict { obs: u8, verdict: u8 },
    Revoke { agent: u8 },
    Advance { days: u8 },
}

pub struct Ctx {
    api: Api,
    agents: Vec<(i64, String)>,
    items: Vec<i64>,
    /// Observation ids, withdrawn ones included.
    obs: Vec<i64>,
    /// A counter that makes every title unique, so context.md can be searched for one.
    n: u32,
    revoked: Vec<i64>,
}

impl Ctx {
    fn pick(v: &[i64], i: u8) -> Option<i64> {
        (!v.is_empty()).then(|| v[i as usize % v.len()])
    }
    fn item(&self, id: i64) -> Option<Value> {
        let all = self.api.get("/context?archived=true");
        all["items"].as_array()?.iter().find(|i| i["id"] == json!(id)).cloned()
    }
    fn revisions(&self, id: i64) -> Vec<Value> {
        self.api.get(&format!("/context/items/{id}/history"))["revisions"].as_array().cloned().unwrap_or_default()
    }
    fn observation(&self, id: i64) -> Option<Value> {
        let all = self.api.get("/observations");
        all["observations"].as_array()?.iter().find(|o| o["id"] == json!(id)).cloned()
    }
    fn title(&mut self, base: u8) -> String {
        self.n += 1;
        format!("c{base}x{}q", self.n)
    }
    fn owner(&self) -> String {
        self.api.owner.clone()
    }
}

fn day(offset: u8) -> String {
    let t0: DateTime<Utc> = T0.parse().unwrap();
    (t0 + Duration::days(offset as i64)).format("%Y-%m-%d").to_string()
}

pub struct CtxHost;

impl Host for CtxHost {
    type App = Ctx;
    type Action = Act;
    type Reply = Value;
    type Snap = Value;

    fn open(&self, _: &HostCtx) -> Result<Ctx, Failure> {
        let api = Api::open()?;
        let agents = vec![api.agent("researcher", json!({})), api.agent("monitor", json!({}))];
        Ok(Ctx { api, agents, items: vec![], obs: vec![], n: 0, revoked: vec![] })
    }

    fn act(&self, c: &mut Ctx, a: Act, _: &HostCtx) -> Result<Value, Failure> {
        let owner = c.owner();
        let patch = |c: &Ctx, id: i64, body: Value| {
            let before = c.item(id);
            let revs = c.revisions(id).len();
            let (st, after) = c.api.call(Method::PATCH, &format!("/context/items/{id}"), Some(&owner), Some(body.clone()));
            json!({ "status": st, "body": body, "before": before, "after": after, "revs_before": revs, "revs_after": c.revisions(id).len(), "now": c.api.now() })
        };
        Ok(match a {
            Act::Create { section, title, due, agent } => {
                let section = SECTIONS[section as usize % 7];
                let mut body = json!({ "section": section, "title": c.title(title) });
                if let (Some(d), true) = (due, section == "now" || section == "goal") {
                    body["due_on"] = json!(day(d));
                }
                if let (Some(ag), "preference") = (agent, section) {
                    body["agent_id"] = json!(c.agents[ag as usize % c.agents.len()].0);
                }
                let (st, v) = c.api.call(Method::POST, "/context/items", Some(&owner), Some(body.clone()));
                if st == 201 {
                    c.items.push(v["id"].as_i64().unwrap());
                }
                let for_revoked = body["agent_id"].as_i64().is_some_and(|a| c.revoked.contains(&a));
                json!({ "status": st, "body": body, "after": v, "for_revoked": for_revoked })
            }
            Act::Edit { item, title } => match Ctx::pick(&c.items, item) {
                None => json!({ "status": 0 }),
                Some(id) => {
                    let t = c.title(title);
                    patch(c, id, json!({ "title": t }))
                }
            },
            Act::Move { item, section } => match Ctx::pick(&c.items, item) {
                None => json!({ "status": 0 }),
                Some(id) => patch(c, id, json!({ "section": SECTIONS[section as usize % 7] })),
            },
            Act::Status { item, status } => match Ctx::pick(&c.items, item) {
                None => json!({ "status": 0 }),
                Some(id) => {
                    let section = c.item(id).map(|i| i["section"].as_str().unwrap_or("").to_string()).unwrap_or_default();
                    let options: &[&str] = match section.as_str() {
                        "project" => &["on_track", "at_risk", "off_track", "paused"],
                        "radar" => &["worry", "opportunity", "question"],
                        "direction" => &["principle", "decision", "bet"],
                        _ => return Ok(json!({ "status": 0 })),
                    };
                    patch(c, id, json!({ "status": options[status as usize % options.len()] }))
                }
            },
            Act::Archive { item, archived } => match Ctx::pick(&c.items, item) {
                None => json!({ "status": 0 }),
                Some(id) => patch(c, id, json!({ "archived": archived })),
            },
            Act::Review { item } => match Ctx::pick(&c.items, item) {
                None => json!({ "status": 0 }),
                Some(id) => patch(c, id, json!({ "reviewed": true })),
            },
            Act::Position { item, position } => match Ctx::pick(&c.items, item) {
                None => json!({ "status": 0 }),
                Some(id) => patch(c, id, json!({ "position": position as f64 })),
            },
            Act::Restore { item, nth } => match Ctx::pick(&c.items, item) {
                None => json!({ "status": 0 }),
                Some(id) => {
                    let revs = c.revisions(id);
                    let rev = revs[nth as usize % revs.len()].clone();
                    let before = c.item(id);
                    let (st, after) = c.api.call(Method::POST, &format!("/context/revisions/{}/restore", rev["id"]), Some(&owner), None);
                    json!({ "status": st, "rev": rev, "before": before, "after": after, "revs_before": revs.len(), "revs_after": c.revisions(id).len() })
                }
            },
            Act::Observe { agent, key, title, about } => {
                let (_, token) = c.agents[agent as usize % c.agents.len()].clone();
                let t = c.title(title);
                let mut body = json!({ "key": format!("k{key}"), "section": "radar", "title": format!("o{t}") });
                if let Some(id) = about.and_then(|i| Ctx::pick(&c.items, i)) {
                    body["about_item_id"] = json!(id);
                }
                // The observation this key names now, if any, to compare with.
                let listed = c.api.get("/observations");
                let agent_id = c.agents[agent as usize % c.agents.len()].0;
                let before = listed["observations"].as_array().into_iter().flatten()
                    .find(|o| o["agent"]["id"] == json!(agent_id) && o["key"] == body["key"]).cloned();
                let (st, after) = c.api.call(Method::POST, "/observations", Some(&token), Some(body.clone()));
                if st == 201 {
                    c.obs.push(after["id"].as_i64().unwrap());
                }
                json!({ "status": st, "body": body, "before": before, "after": after })
            }
            Act::Withdraw { agent, obs } => match Ctx::pick(&c.obs, obs) {
                None => json!({ "status": 0 }),
                Some(id) => {
                    let (agent_id, token) = c.agents[agent as usize % c.agents.len()].clone();
                    let before = c.observation(id);
                    let (st, v) = c.api.call(Method::DELETE, &format!("/observations/{id}"), Some(&token), None);
                    json!({ "status": st, "before": before, "after": v, "agent_id": agent_id, "listed_after": c.observation(id) })
                }
            },
            Act::Verdict { obs, verdict } => match Ctx::pick(&c.obs, obs) {
                None => json!({ "status": 0 }),
                Some(id) => {
                    let verdict = ["confirmed", "corrected", "dismissed", "adopted", "none"][verdict as usize % 5];
                    let mut body = json!({ "verdict": verdict });
                    if verdict == "corrected" {
                        body["note"] = json!("not quite");
                    }
                    let before = c.observation(id);
                    let (st, after) = c.api.call(Method::POST, &format!("/observations/{id}/verdict"), Some(&owner), Some(body.clone()));
                    let adopted = after["adopted_item_id"].as_i64().and_then(|i| c.item(i));
                    if let Some(i) = after["adopted_item_id"].as_i64() {
                        if !c.items.contains(&i) {
                            c.items.push(i);
                        }
                    }
                    json!({ "status": st, "body": body, "before": before, "after": after, "adopted": adopted })
                }
            },
            Act::Revoke { agent } => {
                let (id, _) = c.agents[agent as usize % c.agents.len()].clone();
                let (st, v) = c.api.call(Method::DELETE, &format!("/agents/{id}"), Some(&owner), None);
                if st == 204 {
                    c.revoked.push(id);
                }
                json!({ "status": st, "after": v })
            }
            Act::Advance { days } => {
                c.api.advance(days as i64 * 24 * 60);
                json!({ "status": 200 })
            }
        })
    }
}

/// Item fields that are content: what a revision records and restore writes back.
const CONTENT: [&str; 6] = ["section", "title", "body", "status", "label", "due_on"];

fn content_differs(a: &Value, b: &Value) -> bool {
    CONTENT.iter().any(|f| a[*f] != b[*f]) || a["agent"]["id"] != b["agent"]["id"]
}

pub struct ContextTest;

impl Test for ContextTest {
    type State = ();
    type Action = Act;

    fn info(&self) -> TestInfo {
        TestInfo {
            id: "context".to_owned(),
            description: Some("Context items, revisions, context.md and observations".to_owned()),
            max_steps: Some(16),
            bug: None,
            services: None,
            hosts: vec!["ctx".to_owned()],
            concurrency: None,
            allow_pending: None,
            processes: None,
        }
    }

    fn hosts(&self) -> Hosts {
        Hosts::new().host("ctx", CtxHost)
    }

    fn state(&self) {}

    fn choices(&self, w: &World<'_, ()>) -> Vec<Choice<Act>> {
        let c = w.app::<Ctx>("ctx");
        let mut v = vec![];
        for section in 0..7 {
            v.push(Choice::exact(Act::Create { section, title: 0, due: Some(0), agent: None }).weight(2));
        }
        v.push(Choice::exact(Act::Create { section: 6, title: 1, due: None, agent: Some(0) }).weight(3));
        v.push(Choice::exact(Act::Create { section: 0, title: 1, due: Some(2), agent: None }));
        v.push(Choice::exact(Act::Advance { days: 1 }).weight(2));
        v.push(Choice::exact(Act::Advance { days: 8 }).weight(2));
        v.push(Choice::exact(Act::Advance { days: 31 }));
        v.push(Choice::exact(Act::Revoke { agent: 0 }));
        for agent in 0..2 {
            for key in 0..2 {
                v.push(Choice::exact(Act::Observe { agent, key, title: 0, about: None }).weight(2));
                v.push(Choice::exact(Act::Observe { agent, key, title: 1, about: Some(0) }));
            }
        }
        if !c.obs.is_empty() {
            for obs in 0..2 {
                for verdict in 0..5 {
                    v.push(Choice::exact(Act::Verdict { obs, verdict }));
                }
                v.push(Choice::exact(Act::Withdraw { agent: obs, obs }).weight(2));
            }
        }
        if !c.items.is_empty() {
            for item in 0..3 {
                v.push(Choice::exact(Act::Edit { item, title: 1 }).weight(2));
                v.push(Choice::exact(Act::Move { item, section: item + 1 }));
                v.push(Choice::exact(Act::Status { item, status: item }));
                v.push(Choice::exact(Act::Archive { item, archived: true }));
                v.push(Choice::exact(Act::Archive { item, archived: false }));
                v.push(Choice::exact(Act::Review { item }).weight(2));
                v.push(Choice::exact(Act::Position { item, position: -1 }));
                for nth in 0..3 {
                    v.push(Choice::exact(Act::Restore { item, nth }));
                }
            }
        }
        v
    }

    fn act(&self, w: &mut World<'_, ()>, a: Act) -> Result<(), Failure> {
        w.send("ctx", a);
        Ok(())
    }

    fn reply(&self, _: &mut World<'_, ()>, sent: &Sent, r: Value) -> Result<(), Failure> {
        let a: Act = sent.decode()?;
        let st = r["status"].as_u64().unwrap_or(0);
        no_500(&format!("{a:?}"), st, &r["after"])?;
        let ok = (200..300).contains(&st);
        let after = &r["after"];
        match &a {
            Act::Create { .. } if !ok && r["for_revoked"] == json!(true) && st == 400 => {}
            Act::Create { .. } if !ok => return fail("create-accepted", format!("{st}: {} for {}", after, r["body"])),
            Act::Edit { .. } | Act::Move { .. } | Act::Status { .. } | Act::Archive { .. } | Act::Review { .. } | Act::Position { .. } => {
                if st == 0 {
                    return Ok(());
                }
                if st == 400 && after["error"]["message"].as_str().is_some_and(|m| m.starts_with("there's no agent")) {
                    // PATCH re-validates the whole item, so a preference for an agent revoked
                    // since can't be edited, archived or confirmed any more.
                    return Err(Failure::known_bug("patch-preference-of-revoked-agent"));
                }
                if !ok {
                    // A valid patch to an item that exists is accepted.
                    return fail("patch-accepted", format!("{st}: {after} for {} on {}", r["body"], r["before"]));
                }
                let before = &r["before"];
                let added = r["revs_after"].as_u64().unwrap() as i64 - r["revs_before"].as_u64().unwrap() as i64;
                let changed = content_differs(before, after) || before["archived_at"].is_null() != after["archived_at"].is_null();
                let reviewed_only = matches!(a, Act::Review { .. }) && !changed;
                if changed && added != 1 {
                    return fail("one-revision-per-change", format!("{added} revisions for {} ({before} -> {after})", r["body"]));
                }
                if !changed && added != 0 && !reviewed_only {
                    return fail("no-revision-for-nothing", format!("{added} revisions for {}", r["body"]));
                }
                if matches!(a, Act::Position { .. }) && after["updated_at"] != before["updated_at"] {
                    return fail("reorder-isnt-a-change", format!("{before} -> {after}"));
                }
                if reviewed_only {
                    if after["updated_at"] != before["updated_at"] {
                        return fail("confirming-isnt-a-change", format!("{before} -> {after}"));
                    }
                    if after["reviewed_at"] != r["now"] || after["stale"] != json!(false) {
                        return fail("review-freshens", format!("now {}: {after}", r["now"]));
                    }
                }
                if matches!(a, Act::Edit { .. }) && after["title"] != r["body"]["title"] {
                    return fail("edit-applies", format!("{after}"));
                }
            }
            Act::Restore { .. } if st != 0 => {
                if !ok {
                    return fail("restore-accepted", format!("{st}: {after} restoring {}", r["rev"]));
                }
                let rev = &r["rev"];
                for f in ["section", "title", "body", "status", "label", "due_on"] {
                    if after[f] != rev[f] {
                        return fail("restore-restores", format!("{f}: {} vs revision {}", after[f], rev[f]));
                    }
                }
                let added = r["revs_after"].as_u64().unwrap() - r["revs_before"].as_u64().unwrap();
                let differed = content_differs(&r["before"], after);
                if added != differed as u64 {
                    return fail("restore-revision", format!("{added} revisions, content differed: {differed}"));
                }
                if after["archived_at"].is_null() != r["before"]["archived_at"].is_null() {
                    return fail("restore-keeps-archiving", format!("{} -> {after}", r["before"]));
                }
            }
            Act::Observe { .. } => {
                if st == 401 {
                    return Ok(()); // a revoked agent
                }
                if !ok {
                    return fail("observe-accepted", format!("{st}: {after} for {}", r["body"]));
                }
                match r["before"].as_object() {
                    Some(_) => {
                        let before = &r["before"];
                        if st != 200 || after["id"] != before["id"] {
                            return fail("repost-updates", format!("{st}: {before} -> {after}"));
                        }
                        if after["seen_count"].as_i64() != before["seen_count"].as_i64().map(|n| n + 1) {
                            return fail("repost-counts", format!("{before} -> {after}"));
                        }
                        for f in ["verdict", "verdict_note", "adopted_item_id"] {
                            if after[f] != before[f] {
                                return fail("verdict-stays", format!("{f}: {before} -> {after}"));
                            }
                        }
                        if after["faded"] != json!(false) {
                            return fail("repost-unfades", format!("{after}"));
                        }
                    }
                    None => {
                        if st != 201 || after["seen_count"] != json!(1) || !after["verdict"].is_null() {
                            return fail("new-observation", format!("{st}: {after}"));
                        }
                    }
                }
            }
            Act::Withdraw { .. } if st != 0 => {
                let before = &r["before"];
                let mine = before["agent"]["id"] == r["agent_id"];
                let want = if before.is_null() { 404 } else if mine { 204 } else { 403 };
                if st == 401 {
                    return Ok(()); // a revoked agent
                }
                if st != want {
                    return fail("withdraw-status", format!("{st}, expected {want}: {before}"));
                }
                if st == 204 && !r["listed_after"].is_null() {
                    return fail("withdraw-hides", format!("{}", r["listed_after"]));
                }
            }
            Act::Verdict { .. } if st != 0 => {
                if r["before"].is_null() {
                    if st != 404 {
                        return fail("verdict-on-withdrawn", format!("{st}: {after}"));
                    }
                    return Ok(());
                }
                if !ok {
                    return fail("verdict-accepted", format!("{st}: {after} for {}", r["body"]));
                }
                let v = r["body"]["verdict"].as_str().unwrap();
                let want = if v == "none" { Value::Null } else { json!(v) };
                if after["verdict"] != want || after["verdict_at"].is_null() != want.is_null() {
                    return fail("verdict-set", format!("{after}"));
                }
                if (after["verdict"] == json!("corrected")) != !after["verdict_note"].is_null() {
                    return fail("note-only-when-corrected", format!("{after}"));
                }
                if v == "adopted" && r["before"]["adopted_item_id"].is_null() {
                    let item = &r["adopted"];
                    if item.is_null() || item["title"] != after["title"] || item["section"] != after["section"] {
                        return fail("adopt-creates-item", format!("{after} -> {item}"));
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn check(&self, w: &World<'_, ()>) -> Result<(), Failure> {
        let c = w.app::<Ctx>("ctx");
        let now = c.api.now();
        let now_t: DateTime<Utc> = now.parse().unwrap();
        let today = &now[..10];
        let all = c.api.get("/context?archived=true");
        let md = c.api.raw(Method::GET, "/context.md", Some(&c.owner()), None).1;
        let md = md.as_str().unwrap_or("").to_string();
        let mut latest: Option<String> = None;
        for item in all["items"].as_array().into_iter().flatten() {
            let section = item["section"].as_str().unwrap_or("");
            let reviewed: DateTime<Utc> = item["reviewed_at"].as_str().unwrap().parse().unwrap();
            let stale = reviewed + Duration::days(window_days(section)) < now_t;
            if item["stale"] != json!(stale) {
                return fail("stale-derived", format!("now {now}: {item}"));
            }
            let lapsed = section == "now" && item["due_on"].as_str().is_some_and(|d| d < today);
            if item["lapsed"] != json!(lapsed) {
                return fail("lapsed-derived", format!("today {today}: {item}"));
            }
            let title = item["title"].as_str().unwrap();
            let shown = md.contains(&format!("{title}\n")) || md.contains(&format!("{title} ")) || md.contains(&format!("{title}*")) || md.contains(&format!("{title}:")) || md.contains(&format!("{title}.")) || md.contains(title);
            let hidden = !item["archived_at"].is_null() || lapsed;
            if hidden && shown {
                let obs = c.api.get("/observations");
                let reverdicted = obs["observations"].as_array().into_iter().flatten()
                    .any(|o| o["adopted_item_id"] == item["id"] && o["verdict"] != json!("adopted"));
                if reverdicted {
                    // Changing the verdict on an adopted observation keeps it linked to its copy
                    // but shows the claim again, so archiving my line doesn't take it away.
                    return Err(Failure::known_bug("adopted-observation-reverdicted"));
                }
            }
            if hidden && shown {
                return fail("md-hides-archived-and-lapsed", format!("{item} is in context.md"));
            }
            if !hidden && !shown {
                return fail("md-shows-live", format!("{item} is missing from context.md:\n{md}"));
            }
            if !hidden {
                let u = item["updated_at"].as_str().unwrap().to_string();
                if latest.as_ref().is_none_or(|l| &u > l) {
                    latest = Some(u);
                }
            }
            // The revision list ends at the item as it is now.
            let revs = c.revisions(item["id"].as_i64().unwrap());
            if let Some(last) = revs.first() {
                for f in CONTENT {
                    if last[f] != item[f] {
                        return fail("last-revision-is-current", format!("{f}: item {} vs revision {}", item[f], last[f]));
                    }
                }
            }
        }
        // Observations: the listing never shows a withdrawn one, and one live per (agent, key).
        let mut seen = std::collections::HashSet::new();
        for o in c.api.get("/observations")["observations"].as_array().into_iter().flatten() {
            if !seen.insert((o["agent"]["id"].as_i64(), o["key"].as_str().map(str::to_string))) {
                return fail("one-observation-per-key", format!("{o}"));
            }
            let last: DateTime<Utc> = o["last_seen_at"].as_str().unwrap().parse().unwrap();
            let faded = o["verdict"].is_null() && last + Duration::days(30) < now_t;
            if o["faded"] != json!(faded) {
                return fail("faded-derived", format!("now {now}: {o}"));
            }
        }
        Ok(())
    }
}
