//! Finding things: entries with labels and margin notes are posted, edited, deleted and
//! restored, labels are renamed and merged, time passes, and the Mac app sends activity.
//! Checks that list paging, search (and the trash), label counts, days and the calendar
//! all describe the same entries, and that activity ingest is idempotent (src/entries.rs,
//! src/days.rs, src/activity, docs/design.md).

use std::collections::{BTreeSet, HashMap};

use axum::http::Method;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tear_host::{Choice, Failure, Host, HostCtx, Hosts, Sent, Test, TestInfo, World};

use crate::harness::{fail, no_500, Api};

const WORDS: [&str; 4] = ["alpha", "bravo", "charlie", "delta"];
const LABELS: [&str; 4] = ["red", "blue", "green", "teal"];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Act {
    Post { agent: bool, word: u8, labels: u8, task_due: bool },
    Note { entry: u8, word: u8 },
    Edit { entry: u8, word: u8, agent: bool },
    Delete { entry: u8 },
    Restore { entry: u8 },
    Rename { label: u8, to: u8 },
    Merge { label: u8, into: u8 },
    Snooze { entry: u8 },
    Advance { hours: u8 },
    Ingest { batch: u8 },
}

pub struct Catalog {
    api: Api,
    agent: String,
    /// Top-level entries, deleted or not.
    entries: Vec<i64>,
    /// Margin note id -> parent id.
    notes: HashMap<i64, i64>,
}

impl Catalog {
    fn pick(&self, i: u8) -> Option<i64> {
        (!self.entries.is_empty()).then(|| self.entries[i as usize % self.entries.len()])
    }
    fn label_id(&self, name: &str) -> Option<i64> {
        self.api.get("/labels")["labels"].as_array()?.iter().find(|l| l["name"] == json!(name))?["id"].as_i64()
    }
}

fn batch(n: u8) -> Value {
    let events: Vec<Value> = (0..3)
        .map(|i| {
            json!({
                "id": format!("01JF3Z8Q4M9X2V7K5N6P8R00{}{}", n % 3, i),
                "at": format!("2026-12-03T08:{:02}:00.000Z", n % 3 * 10 + i),
                "kind": "focus",
                "thread": null,
                "surface": { "app": "com.tinyspeck.slackmacgap", "category": "comms", "ref": null },
            })
        })
        .collect();
    json!({ "events": events })
}

pub struct CatalogHost;

impl Host for CatalogHost {
    type App = Catalog;
    type Action = Act;
    type Reply = Value;
    type Snap = Value;

    fn open(&self, _: &HostCtx) -> Result<Catalog, Failure> {
        let api = Api::open()?;
        let (_, agent) = api.agent("researcher", json!({}));
        Ok(Catalog { api, agent, entries: vec![], notes: HashMap::new() })
    }

    fn act(&self, c: &mut Catalog, a: Act, _: &HostCtx) -> Result<Value, Failure> {
        let owner = c.api.owner.clone();
        let skip = json!({ "status": 0 });
        Ok(match a {
            Act::Post { agent, word, labels, task_due } => {
                let labels: Vec<&str> = (0..3).filter(|b| labels & (1 << b) != 0).map(|b| LABELS[b]).collect();
                let w = WORDS[word as usize % 4];
                let mut body = json!({ "kind": "report", "title": format!("{w} report"), "body": format!("about {}", WORDS[(word as usize + 1) % 4]), "labels": labels });
                if task_due {
                    body["kind"] = json!("task");
                    body["due_on"] = json!(&c.api.now()[..10]);
                }
                let token = if agent { c.agent.clone() } else { owner };
                let (st, v) = c.api.call(Method::POST, "/entries", Some(&token), Some(body));
                if st == 201 {
                    c.entries.push(v["id"].as_i64().unwrap());
                }
                json!({ "status": st, "after": v })
            }
            Act::Note { entry, word } => {
                let Some(id) = c.pick(entry) else { return Ok(skip) };
                let (st, v) = c.api.call(Method::POST, &format!("/entries/{id}/notes"), Some(&owner), Some(json!({ "body": format!("margin {}", WORDS[word as usize % 4]) })));
                if st == 201 {
                    c.notes.insert(v["id"].as_i64().unwrap(), id);
                }
                json!({ "status": st, "after": v, "expect_ok": c.api.get(&format!("/entries/{id}"))["id"] == json!(id) })
            }
            Act::Edit { entry, word, agent } => {
                let Some(id) = c.pick(entry) else { return Ok(skip) };
                let token = if agent { c.agent.clone() } else { owner };
                let (st, v) = c.api.call(Method::PATCH, &format!("/entries/{id}"), Some(&token), Some(json!({ "title": format!("{} edited", WORDS[word as usize % 4]) })));
                json!({ "status": st, "after": v })
            }
            Act::Delete { entry } => {
                let Some(id) = c.pick(entry) else { return Ok(skip) };
                let (st, v) = c.api.call(Method::DELETE, &format!("/entries/{id}"), Some(&owner), None);
                json!({ "status": st, "after": v })
            }
            Act::Restore { entry } => {
                let Some(id) = c.pick(entry) else { return Ok(skip) };
                let (st, v) = c.api.call(Method::POST, &format!("/entries/{id}/restore"), Some(&owner), None);
                json!({ "status": st, "after": v })
            }
            Act::Snooze { entry } => {
                let Some(id) = c.pick(entry) else { return Ok(skip) };
                let until = (c.api.clock.now() + chrono::Duration::hours(3)).format("%Y-%m-%dT%H:%M:%SZ").to_string();
                let (st, v) = c.api.call(Method::POST, &format!("/entries/{id}/snooze"), Some(&owner), Some(json!({ "until": until })));
                json!({ "status": st, "after": v })
            }
            Act::Rename { label, to } => {
                let Some(id) = c.label_id(LABELS[label as usize % 4]) else { return Ok(skip) };
                let to = LABELS[to as usize % 4];
                let taken = c.label_id(to).is_some_and(|other| other != id);
                let before = c.api.get("/labels");
                let (st, v) = c.api.call(Method::PATCH, &format!("/labels/{id}"), Some(&owner), Some(json!({ "name": to })));
                json!({ "status": st, "after": v, "taken": taken, "before": before })
            }
            Act::Merge { label, into } => {
                let (Some(from), Some(to)) = (c.label_id(LABELS[label as usize % 4]), c.label_id(LABELS[into as usize % 4])) else { return Ok(skip) };
                if from == to {
                    return Ok(skip);
                }
                let carriers = |c: &Catalog, name: &str| -> BTreeSet<i64> {
                    c.api.get("/entries?limit=200")["entries"].as_array().into_iter().flatten()
                        .filter(|e| e["labels"].as_array().is_some_and(|l| l.contains(&json!(name))))
                        .filter_map(|e| e["id"].as_i64()).collect()
                };
                let union: BTreeSet<i64> = carriers(c, LABELS[label as usize % 4]).union(&carriers(c, LABELS[into as usize % 4])).copied().collect();
                let (st, v) = c.api.call(Method::POST, &format!("/labels/{from}/merge"), Some(&owner), Some(json!({ "into": to })));
                let now: BTreeSet<i64> = carriers(c, LABELS[into as usize % 4]);
                json!({ "status": st, "after": v, "union": union, "now": now, "gone": c.label_id(LABELS[label as usize % 4]).is_none() })
            }
            Act::Advance { hours } => {
                c.api.advance(hours as i64 * 60);
                json!({ "status": 200 })
            }
            Act::Ingest { batch: n } => {
                let b = batch(n);
                let (st, v) = c.api.call(Method::POST, "/activity/events", Some(&c.agent.clone()), Some(b.clone()));
                let (st2, v2) = c.api.call(Method::POST, "/activity/events", Some(&c.agent.clone()), Some(b));
                json!({ "status": st, "after": v, "again": { "status": st2, "after": v2 } })
            }
        })
    }
}

/// A whole word of `text`, as full-text search splits it.
fn has_word(text: &str, w: &str) -> bool {
    text.split(|ch: char| !ch.is_alphanumeric()).any(|t| t.eq_ignore_ascii_case(w))
}

pub struct CatalogTest;

impl Test for CatalogTest {
    type State = ();
    type Action = Act;

    fn info(&self) -> TestInfo {
        TestInfo {
            id: "catalog".to_owned(),
            description: Some("Paging, search, labels, margin notes, days, calendar and activity ingest".to_owned()),
            max_steps: Some(16),
            bug: None,
            services: None,
            hosts: vec!["catalog".to_owned()],
            concurrency: None,
            allow_pending: None,
            processes: None,
        }
    }

    fn hosts(&self) -> Hosts {
        Hosts::new().host("catalog", CatalogHost)
    }

    fn state(&self) {}

    fn choices(&self, w: &World<'_, ()>) -> Vec<Choice<Act>> {
        let c = w.app::<Catalog>("catalog");
        let mut v = vec![];
        for word in 0..4 {
            for labels in [0u8, 1, 3, 6] {
                v.push(Choice::exact(Act::Post { agent: word % 2 == 0, word, labels, task_due: false }));
            }
        }
        v.push(Choice::exact(Act::Post { agent: false, word: 0, labels: 1, task_due: true }).weight(2));
        v.push(Choice::exact(Act::Advance { hours: 5 }).weight(2));
        v.push(Choice::exact(Act::Advance { hours: 24 }).weight(2));
        for batch in 0..2 {
            v.push(Choice::exact(Act::Ingest { batch }));
        }
        for label in 0..4 {
            for to in 0..4 {
                v.push(Choice::exact(Act::Rename { label, to }));
                v.push(Choice::exact(Act::Merge { label, into: to }));
            }
        }
        if !c.entries.is_empty() {
            for entry in 0..3 {
                v.push(Choice::exact(Act::Note { entry, word: entry + 2 }).weight(2));
                v.push(Choice::exact(Act::Edit { entry, word: 3, agent: true }).weight(2));
                v.push(Choice::exact(Act::Edit { entry, word: 2, agent: false }));
                v.push(Choice::exact(Act::Delete { entry }).weight(2));
                v.push(Choice::exact(Act::Restore { entry }));
                v.push(Choice::exact(Act::Snooze { entry }));
            }
        }
        v
    }

    fn act(&self, w: &mut World<'_, ()>, a: Act) -> Result<(), Failure> {
        w.send("catalog", a);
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
            Act::Post { .. } if !ok => return fail("post-accepted", format!("{st}: {after}")),
            Act::Note { .. } if ok != (r["expect_ok"] == json!(true)) => {
                return fail("note-on-live-entry", format!("{st}: {after}"));
            }
            Act::Rename { .. } => {
                let want = !r["taken"].as_bool().unwrap();
                if ok != want {
                    return fail("rename-label", format!("{st} (taken: {}): {after}", r["taken"]));
                }
                if ok {
                    let before = r["before"]["labels"].as_array().unwrap();
                    let was = before.iter().find(|l| l["id"] == after["id"]).unwrap();
                    if was["count"] != after["count"] {
                        return fail("rename-keeps-count", format!("{was} -> {after}"));
                    }
                }
            }
            Act::Merge { .. } => {
                if !ok || r["gone"] != json!(true) || r["union"] != r["now"] {
                    return fail("merge-moves-everything", format!("{st}: carriers of both {} vs of the merged label {}, source gone: {}", r["union"], r["now"], r["gone"]));
                }
                if after["count"].as_u64() != r["now"].as_array().map(|a| a.len() as u64) {
                    return fail("merge-count", format!("{after} vs {}", r["now"]));
                }
            }
            Act::Ingest { .. } => {
                let again = &r["again"]["after"];
                if !ok || after["accepted"].as_u64().unwrap_or(0) + after["duplicates"].as_u64().unwrap_or(0) != 3 {
                    return fail("ingest-accounts", format!("{st}: {after}"));
                }
                if again["accepted"] != json!(0) || again["duplicates"] != json!(3) {
                    return fail("ingest-idempotent", format!("resend: {again}"));
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn check(&self, w: &World<'_, ()>) -> Result<(), Failure> {
        let c = w.app::<Catalog>("catalog");
        let all: Vec<Value> = c.api.get("/entries?limit=200")["entries"].as_array().cloned().unwrap_or_default();
        let live: BTreeSet<i64> = all.iter().filter_map(|e| e["id"].as_i64()).collect();
        let expected_live: BTreeSet<i64> = c.entries.iter().copied().filter(|id| c.api.get(&format!("/entries/{id}"))["id"] == json!(id)).collect();
        if live != expected_live {
            return fail("list-is-live-top-level", format!("listed {live:?}, live {expected_live:?}"));
        }

        // Paging two at a time returns each entry once, newest first.
        let mut paged = vec![];
        let mut cursor: Option<i64> = None;
        for _ in 0..100 {
            let q = cursor.map_or("/entries?limit=2".to_string(), |cu| format!("/entries?limit=2&cursor={cu}"));
            let page = c.api.get(&q);
            let ids: Vec<i64> = page["entries"].as_array().into_iter().flatten().filter_map(|e| e["id"].as_i64()).collect();
            if ids.len() > 2 {
                return fail("page-size", format!("{ids:?}"));
            }
            paged.extend(ids.iter().copied());
            match page["next_cursor"].as_i64() {
                Some(n) if ids.last() == Some(&n) => cursor = Some(n),
                Some(n) => return fail("next-cursor-is-last", format!("{n} after {ids:?}")),
                None => break,
            }
        }
        if !paged.windows(2).all(|p| p[0] > p[1]) || paged.iter().copied().collect::<BTreeSet<_>>() != live || paged.len() != live.len() {
            return fail("paging-covers-once", format!("paged {paged:?}, live {live:?}"));
        }

        // Search finds exactly the entries whose title, body or a live margin note has the word.
        let notes_of = |id: i64| -> Vec<String> {
            c.notes.iter().filter(|(_, p)| **p == id).filter_map(|(n, _)| {
                let v = c.api.get(&format!("/entries/{id}"));
                v["notes"].as_array()?.iter().find(|x| x["id"] == json!(n)).and_then(|x| x["body"].as_str().map(str::to_string))
            }).collect()
        };
        let trash: Vec<Value> = c.api.get("/search?deleted=true&limit=200")["entries"].as_array().cloned().unwrap_or_default();
        for w in WORDS {
            let found: BTreeSet<i64> = c.api.get(&format!("/search?q={w}&limit=200"))["entries"].as_array().into_iter().flatten().filter_map(|e| e["id"].as_i64()).collect();
            let want: BTreeSet<i64> = all.iter().filter(|e| {
                has_word(e["title"].as_str().unwrap_or(""), w) || has_word(e["body"].as_str().unwrap_or(""), w)
                    || notes_of(e["id"].as_i64().unwrap()).iter().any(|n| has_word(n, w))
            }).filter_map(|e| e["id"].as_i64()).collect();
            for variant in [format!("{w}%20."), format!("{w}."), format!("%22{w}%22")] {
                let other: BTreeSet<i64> = c.api.get(&format!("/search?q={variant}&limit=200"))["entries"].as_array().into_iter().flatten().filter_map(|e| e["id"].as_i64()).collect();
                if other != found {
                    return fail("search-ignores-punctuation", format!("q={variant}: {other:?}, q={w}: {found:?}"));
                }
            }
            if found != want {
                return fail("search-finds-words", format!("q={w}: found {found:?}, expected {want:?}"));
            }
            let in_trash: BTreeSet<i64> = c.api.get(&format!("/search?q={w}&deleted=true&limit=200"))["entries"].as_array().into_iter().flatten().filter_map(|e| e["id"].as_i64()).collect();
            let trash_want: BTreeSet<i64> = trash.iter().filter(|e| has_word(e["title"].as_str().unwrap_or(""), w) || has_word(e["body"].as_str().unwrap_or(""), w)).filter_map(|e| e["id"].as_i64()).collect();
            if !trash_want.is_subset(&in_trash) || in_trash.iter().any(|id| live.contains(id)) {
                return fail("trash-search", format!("q={w}: found {in_trash:?}, expected at least {trash_want:?}, none of {live:?}"));
            }
        }
        for e in &trash {
            if e["deleted_at"].is_null() || live.contains(&e["id"].as_i64().unwrap()) {
                return fail("trash-is-deleted", format!("{e}"));
            }
        }

        // Label counts are the live entries carrying each label.
        let labels = c.api.get("/labels")["labels"].as_array().cloned().unwrap_or_default();
        let mut names = BTreeSet::new();
        for l in &labels {
            let name = l["name"].as_str().unwrap();
            names.insert(name.to_string());
            let carrying = all.iter().filter(|e| e["labels"].as_array().is_some_and(|ls| ls.contains(&json!(name)))).count() as u64;
            if l["count"].as_u64() != Some(carrying) {
                return fail("label-count", format!("{l}: {carrying} live entries carry it"));
            }
        }
        for e in &all {
            let ls: Vec<&str> = e["labels"].as_array().unwrap().iter().filter_map(|l| l.as_str()).collect();
            if !ls.windows(2).all(|p| p[0] < p[1]) || ls.iter().any(|l| !names.contains(*l)) {
                return fail("entry-labels-sorted-and-known", format!("{e}"));
            }
        }

        // Days: every event of a live entry that day is on it exactly once, within its bounds;
        // the calendar's counts and rings agree with the days.
        let today = c.api.now()[..10].to_string();
        let month = &today[..7];
        let cal = c.api.get(&format!("/calendar?month={month}"));
        let mut history_by_day: HashMap<String, BTreeSet<i64>> = HashMap::new();
        for id in live.iter().copied().chain(c.notes.keys().copied().filter(|n| live.contains(&c.notes[n]))) {
            for ev in c.api.get(&format!("/entries/{id}/history"))["events"].as_array().into_iter().flatten() {
                history_by_day.entry(ev["at"].as_str().unwrap()[..10].to_string()).or_default().insert(ev["id"].as_i64().unwrap());
            }
        }
        for (date, want) in &history_by_day {
            let day = c.api.get(&format!("/days/{date}"));
            let mut seen = vec![];
            for row in day["happened"].as_array().into_iter().flatten() {
                for ev in row["events"].as_array().into_iter().flatten() {
                    if !ev["at"].as_str().unwrap().starts_with(date.as_str()) {
                        return fail("day-bounds", format!("{date}: {ev}"));
                    }
                    seen.push(ev["id"].as_i64().unwrap());
                }
            }
            let seen_set: BTreeSet<i64> = seen.iter().copied().collect();
            if seen_set.len() != seen.len() || !want.is_subset(&seen_set) {
                return fail("day-has-every-event-once", format!("{date}: rows have {seen:?}, history has {want:?}"));
            }
            if date.starts_with(month) {
                let cell = &cal["days"][date.as_str()];
                if cell["happened"].as_u64() != Some(day["happened"].as_array().map_or(0, |a| a.len() as u64)) {
                    return fail("calendar-counts-days", format!("{date}: calendar {cell}, day has {} rows", day["happened"].as_array().map_or(0, |a| a.len())));
                }
            }
        }
        if let Some(days) = cal["days"].as_object() {
            for (date, cell) in days {
                let day = c.api.get(&format!("/days/{date}"));
                let open_due = day["due"].as_array().into_iter().flatten().any(|e| e["done_at"].is_null());
                let returning = day["returning"].as_array().is_some_and(|r| !r.is_empty());
                if cell["ahead"] != json!(open_due || returning) {
                    return fail("calendar-ahead", format!("{date}: {cell} but due open {open_due}, returning {returning}"));
                }
            }
        }
        Ok(())
    }
}
