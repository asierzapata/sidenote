//! Activity: where my attention goes. A Mac app sends activity events (what has the screen,
//! whether I'm at the machine, what my agents are doing, what I did, what pinged me);
//! Sidenote keeps them as sent and derives visits and metrics on read, so a rule change
//! recomputes all history. See docs/activity.md.
//!
//! - this file: the domain types, ingest (raw JSON in, typed values out, one transaction)
//!   and the reads that load events and call the derivation.
//! - `derive.rs`: the one pure function from events to visits, and every rule constant.
//! - `metrics.rs`: pure numbers computed from visits.
//!
//! The schema has no free-text field except the Rex session name. Every id and ref is
//! checked against its known pattern here, so the privacy line is the contract's.

pub mod derive;
pub mod metrics;
pub mod screen_time;

use std::collections::HashSet;

use chrono::{DateTime, Duration, Utc};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::db::stamp;
use crate::error::ApiError;
use crate::settings;

/// An enum that is a closed set of words in the contract: its text is what's stored, sent
/// and returned.
macro_rules! string_enum {
    ($(#[$meta:meta])* $name:ident { $($variant:ident => $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
        pub enum $name { $(#[serde(rename = $text)] $variant),+ }

        impl $name {
            pub const ALL: &'static [$name] = &[$($name::$variant),+];

            pub fn as_str(self) -> &'static str {
                match self { $($name::$variant => $text),+ }
            }

            pub fn parse(s: &str) -> Option<$name> {
                Self::ALL.iter().copied().find(|v| v.as_str() == s)
            }

            /// For error messages: `a, b, c`.
            pub fn names() -> String {
                Self::ALL.iter().map(|v| v.as_str()).collect::<Vec<_>>().join(", ")
            }
        }
    };
}

string_enum!(Category { Terminal => "terminal", Browser => "browser", Comms => "comms", Editor => "editor", Other => "other" });
string_enum!(RefType { RexBlock => "rex_block", ClaudeSession => "claude_session", Pr => "pr" });
string_enum!(Presence { Active => "active", Idle => "idle", Locked => "locked", Asleep => "asleep", Paused => "paused" });
string_enum!(AgentState {
    Running => "running",
    WaitingInput => "waiting_input",
    WaitingPermission => "waiting_permission",
    Done => "done",
    Ended => "ended",
});
string_enum!(ActionKind { PromptSubmitted => "prompt_submitted", PermissionGranted => "permission_granted", Commit => "commit" });
string_enum!(Notification {
    Slack => "notification:slack",
    Claude => "notification:claude",
    Mail => "notification:mail",
    Calendar => "notification:calendar",
    Other => "notification:other",
});

impl AgentState {
    /// The session is waiting for me (the states that make a thread "asked").
    pub fn is_waiting(self) -> bool {
        matches!(self, AgentState::WaitingInput | AgentState::WaitingPermission | AgentState::Done)
    }

    /// Counts toward concurrency: running, or waiting but not finished. `ended` removes the
    /// session, so it is never a state a session is in.
    pub fn is_live(self) -> bool {
        matches!(self, AgentState::Running | AgentState::WaitingInput | AgentState::WaitingPermission)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Ref {
    #[serde(rename = "type")]
    pub ty: RefType,
    pub id: String,
}

/// What has the screen: an app, plus a ref inside it when known.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Surface {
    pub app: String,
    pub category: Category,
    #[serde(rename = "ref")]
    pub r: Option<Ref>,
}

/// What happened. A focus carries its surface; the other kinds carry their state.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Signal {
    Focus(Surface),
    Presence(Presence),
    Agent(AgentState),
    Action(ActionKind),
    Trigger(Notification),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Event {
    pub id: String,
    pub at: DateTime<Utc>,
    pub thread: Option<String>,
    /// Only on kinds other than focus (a focus's surface is in its signal).
    pub surface: Option<Surface>,
    pub agent_session: Option<String>,
    pub signal: Signal,
}

impl Signal {
    fn kind(&self) -> &'static str {
        match self {
            Signal::Focus(_) => "focus",
            Signal::Presence(_) => "presence",
            Signal::Agent(_) => "agent_state",
            Signal::Action(_) => "action",
            Signal::Trigger(_) => "trigger",
        }
    }

    fn state(&self) -> Option<&'static str> {
        match self {
            Signal::Focus(_) => None,
            Signal::Presence(s) => Some(s.as_str()),
            Signal::Agent(s) => Some(s.as_str()),
            Signal::Action(s) => Some(s.as_str()),
            Signal::Trigger(s) => Some(s.as_str()),
        }
    }

    /// The kind and state words, and the surface a focus needs, as typed values. Used by
    /// ingest on what the Mac sent and by reads on what's stored.
    fn from_parts(kind: &str, state: Option<&str>, surface: Option<&Surface>) -> Result<Signal, String> {
        fn state_of<T>(kind: &str, state: Option<&str>, parse: fn(&str) -> Option<T>, names: String) -> Result<T, String> {
            let state = state.ok_or_else(|| format!("{kind} needs a state ({names})"))?;
            parse(state).ok_or_else(|| format!("unknown {kind} state {state:?} (one of {names})"))
        }
        match kind {
            "focus" => {
                if state.is_some() {
                    return Err("focus takes no state".into());
                }
                Ok(Signal::Focus(surface.cloned().ok_or("focus needs a surface")?))
            }
            "presence" => Ok(Signal::Presence(state_of(kind, state, Presence::parse, Presence::names())?)),
            "agent_state" => Ok(Signal::Agent(state_of(kind, state, AgentState::parse, AgentState::names())?)),
            "action" => Ok(Signal::Action(state_of(kind, state, ActionKind::parse, ActionKind::names())?)),
            "trigger" => Ok(Signal::Trigger(state_of(kind, state, Notification::parse, Notification::names())?)),
            other => Err(format!("unknown kind {other:?} (one of focus, presence, agent_state, action, trigger)")),
        }
    }
}

// ---------------------------------------------------------------------------------------
// Ingest: raw JSON in, typed values out
// ---------------------------------------------------------------------------------------

/// The most activity events one batch may carry.
pub const MAX_BATCH: usize = 1000;
/// An event dated further ahead than this is a broken clock, not a late event.
pub(crate) const FUTURE_SLACK: Duration = Duration::minutes(10);

/// A batch as it arrives. The items stay raw JSON until `ingest` checks them one by one, so
/// a rejection can say which item and why.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Batch {
    #[serde(default)]
    threads: Vec<Value>,
    #[serde(default)]
    events: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawThread {
    key: String,
    repo: String,
    worktree: String,
    branch: String,
    stack: Option<String>,
    rex_session: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawEvent {
    id: String,
    at: String,
    kind: String,
    thread: Option<String>,
    surface: Option<RawSurface>,
    state: Option<String>,
    agent_session: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawSurface {
    app: String,
    category: String,
    #[serde(rename = "ref")]
    r: Option<RawRef>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawRef {
    #[serde(rename = "type")]
    ty: String,
    id: String,
}

struct Thread {
    key: String,
    repo: String,
    worktree: String,
    branch: String,
    stack: Option<String>,
    rex_session: Option<String>,
}

pub(crate) fn bad_item<T>(what: &str, index: usize, reason: impl std::fmt::Display) -> Result<T, ApiError> {
    Err(ApiError::BadRequest(format!("{what}[{index}]: {reason}")))
}

/// Plain text a person typed (a repo, a branch, the Rex session name): short, one line.
fn text(field: &str, value: String, max: usize) -> Result<String, String> {
    if value.trim().is_empty() || value.chars().count() > max || value.chars().any(char::is_control) {
        return Err(format!("{field} must be 1 to {max} characters on one line"));
    }
    Ok(value)
}

/// `<repo>/<worktree>@stack:<stack>`, or `<repo>/<worktree>@<branch>` outside a stack.
fn thread_key(repo: &str, worktree: &str, branch: &str, stack: Option<&str>) -> String {
    let at = stack.map_or_else(|| branch.to_string(), |s| format!("stack:{s}"));
    format!("{repo}/{worktree}@{at}").to_lowercase()
}

fn thread(raw: RawThread) -> Result<Thread, String> {
    let repo = text("repo", raw.repo, 200)?;
    let worktree = text("worktree", raw.worktree, 200)?;
    let branch = text("branch", raw.branch, 200)?;
    let stack = raw.stack.map(|s| text("stack", s, 200)).transpose()?;
    let rex_session = raw.rex_session.map(|s| text("rex_session", s, 200)).transpose()?;
    let expected = thread_key(&repo, &worktree, &branch, stack.as_deref());
    if raw.key != expected {
        return Err(format!("key {:?} doesn't match its repo, worktree and stack or branch: expected {expected:?}", raw.key));
    }
    Ok(Thread { key: raw.key, repo, worktree, branch, stack, rex_session })
}

fn is_uuid(s: &str) -> bool {
    s.len() == 36
        && s.char_indices().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { c == '-' } else { c.is_ascii_hexdigit() })
}

/// A ULID: 26 characters of Crockford base32, the first at most 7 (48 bits of time).
fn is_ulid(s: &str) -> bool {
    s.len() == 26
        && s.chars().all(|c| "0123456789ABCDEFGHJKMNPQRSTVWXYZ".contains(c))
        && s.as_bytes()[0] <= b'7'
}

/// `<owner>/<repo>#<n>`.
fn is_pr(s: &str) -> bool {
    let Some((name, number)) = s.split_once('#') else { return false };
    let Some((owner, repo)) = name.split_once('/') else { return false };
    let plain = |part: &str, max: usize, extra: &[char]| {
        !part.is_empty() && part.len() <= max && part.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(&c))
    };
    plain(owner, 39, &['-'])
        && plain(repo, 100, &['-', '_', '.'])
        && !number.is_empty()
        && number.len() <= 9
        && !number.starts_with('0')
        && number.chars().all(|c| c.is_ascii_digit())
}

pub(crate) fn is_bundle_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 128 && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

fn surface(raw: RawSurface) -> Result<Surface, String> {
    if !is_bundle_id(&raw.app) {
        return Err(format!("surface.app {:?} isn't a bundle id (letters, digits, . - _)", raw.app));
    }
    let category = Category::parse(&raw.category)
        .ok_or_else(|| format!("unknown surface.category {:?} (one of {})", raw.category, Category::names()))?;
    let r = raw
        .r
        .map(|r| {
            let ty = RefType::parse(&r.ty)
                .ok_or_else(|| format!("unknown ref.type {:?} (one of {})", r.ty, RefType::names()))?;
            let ok = match ty {
                RefType::RexBlock => r.id.strip_prefix("block:").is_some_and(is_uuid),
                RefType::ClaudeSession => is_uuid(&r.id),
                RefType::Pr => is_pr(&r.id),
            };
            if !ok {
                let pattern = match ty {
                    RefType::RexBlock => "block:<uuid>",
                    RefType::ClaudeSession => "<uuid>",
                    RefType::Pr => "<owner>/<repo>#<n>",
                };
                return Err(format!("ref.id {:?} doesn't match {pattern} for {}", r.id, r.ty));
            }
            Ok(Ref { ty, id: r.id })
        })
        .transpose()?;
    Ok(Surface { app: raw.app, category, r })
}

fn event(raw: RawEvent, now: DateTime<Utc>) -> Result<Event, String> {
    if !is_ulid(&raw.id) {
        return Err(format!("id {:?} isn't a ULID", raw.id));
    }
    let at = DateTime::parse_from_rfc3339(&raw.at)
        .map_err(|_| format!("at {:?} isn't an RFC 3339 timestamp", raw.at))?
        .to_utc();
    if at > now + FUTURE_SLACK {
        return Err(format!("at {:?} is in the future", raw.at));
    }
    if let Some(session) = &raw.agent_session
        && !is_uuid(session)
    {
        return Err(format!("agent_session {session:?} isn't a uuid"));
    }
    let surface = raw.surface.map(surface).transpose()?;
    let signal = Signal::from_parts(&raw.kind, raw.state.as_deref(), surface.as_ref())?;
    let surface = if matches!(signal, Signal::Focus(_)) { None } else { surface };
    Ok(Event { id: raw.id, at, thread: raw.thread, surface, agent_session: raw.agent_session, signal })
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Ingested {
    pub accepted: usize,
    pub duplicates: usize,
}

/// Stores a batch: all of it or none of it. A resent event (same id) is ignored and counted
/// as a duplicate, so retrying after a lost answer is safe.
pub fn ingest(conn: &mut Connection, now: &str, agent_id: i64, batch: Batch) -> Result<Ingested, ApiError> {
    if batch.events.len() > MAX_BATCH {
        return Err(ApiError::BadRequest(format!("a batch takes at most {MAX_BATCH} events, this one has {}", batch.events.len())));
    }
    let now_at = DateTime::parse_from_rfc3339(now).map(|t| t.to_utc()).unwrap_or_default();

    let mut threads = Vec::with_capacity(batch.threads.len());
    for (i, raw) in batch.threads.into_iter().enumerate() {
        let parsed = serde_json::from_value::<RawThread>(raw).map_err(|e| e.to_string()).and_then(thread);
        match parsed {
            Ok(t) => threads.push(t),
            Err(reason) => return bad_item("threads", i, reason),
        }
    }
    let mut events = Vec::with_capacity(batch.events.len());
    for (i, raw) in batch.events.into_iter().enumerate() {
        let parsed = serde_json::from_value::<RawEvent>(raw).map_err(|e| e.to_string()).and_then(|r| event(r, now_at));
        match parsed {
            Ok(e) => events.push(e),
            Err(reason) => return bad_item("events", i, reason),
        }
    }

    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    // Every thread an event names is in this batch or already stored. Checked before any
    // write, so the batch that fails here has changed nothing.
    let in_batch: HashSet<&str> = threads.iter().map(|t| t.key.as_str()).collect();
    for (i, e) in events.iter().enumerate() {
        let Some(key) = e.thread.as_deref() else { continue };
        if in_batch.contains(key) {
            continue;
        }
        let known = tx.query_row("SELECT 1 FROM activity_threads WHERE key = ?1", params![key], |_| Ok(())).optional()?;
        if known.is_none() {
            return bad_item("events", i, format!("unknown thread {key:?}: send it in this batch's threads first"));
        }
    }

    for t in &threads {
        tx.execute(
            "INSERT INTO activity_threads (key, repo, worktree, branch, stack, rex_session, first_seen_at, last_seen_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
             ON CONFLICT (key) DO UPDATE SET repo = excluded.repo, worktree = excluded.worktree,
                 branch = excluded.branch, stack = excluded.stack, rex_session = COALESCE(excluded.rex_session, activity_threads.rex_session),
                 last_seen_at = excluded.last_seen_at",
            params![t.key, t.repo, t.worktree, t.branch, t.stack, t.rex_session, now],
        )?;
    }
    let mut accepted = 0;
    {
        let mut insert = tx.prepare(
            "INSERT OR IGNORE INTO activity_events
                 (id, agent_id, at, kind, thread_key, surface_app, surface_category, ref_type, ref_id, state, agent_session, received_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        )?;
        for e in &events {
            let surface = match &e.signal {
                Signal::Focus(s) => Some(s),
                _ => e.surface.as_ref(),
            };
            accepted += insert.execute(params![
                e.id,
                agent_id,
                stamp(e.at),
                e.signal.kind(),
                e.thread,
                surface.map(|s| s.app.as_str()),
                surface.map(|s| s.category.as_str()),
                surface.and_then(|s| s.r.as_ref()).map(|r| r.ty.as_str()),
                surface.and_then(|s| s.r.as_ref()).map(|r| r.id.as_str()),
                e.signal.state(),
                e.agent_session,
                now,
            ])?;
        }
    }
    tx.commit()?;
    Ok(Ingested { accepted, duplicates: events.len() - accepted })
}

// ---------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------

fn corrupt(what: String) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, what.into())
}

fn event_from_row(row: &Row) -> rusqlite::Result<Event> {
    let (app, category, ref_type, ref_id): (Option<String>, Option<String>, Option<String>, Option<String>) =
        (row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?);
    let surface = match (app, category) {
        (Some(app), Some(category)) => Some(Surface {
            app,
            category: Category::parse(&category).ok_or_else(|| corrupt(format!("category {category}")))?,
            r: match (ref_type, ref_id) {
                (Some(ty), Some(id)) => {
                    Some(Ref { ty: RefType::parse(&ty).ok_or_else(|| corrupt(format!("ref type {ty}")))?, id })
                }
                _ => None,
            },
        }),
        _ => None,
    };
    let kind: String = row.get(2)?;
    let state: Option<String> = row.get(8)?;
    let signal = Signal::from_parts(&kind, state.as_deref(), surface.as_ref()).map_err(corrupt)?;
    let at: String = row.get(1)?;
    Ok(Event {
        id: row.get(0)?,
        at: DateTime::parse_from_rfc3339(&at).map_err(|e| corrupt(e.to_string()))?.to_utc(),
        thread: row.get(3)?,
        surface: if matches!(signal, Signal::Focus(_)) { None } else { surface },
        agent_session: row.get(9)?,
        signal,
    })
}

/// The events visits in `range` depend on: its own, and the stretch before it that says
/// what had the screen and what each agent was doing, oldest first.
fn load_events(conn: &Connection, range: &derive::Range) -> Result<Vec<Event>, ApiError> {
    let mut stmt = conn.prepare(
        "SELECT id, at, kind, thread_key, surface_app, surface_category, ref_type, ref_id, state, agent_session
         FROM activity_events WHERE at >= ?1 AND at < ?2 ORDER BY at, id",
    )?;
    let rows = stmt.query_map(params![stamp(range.from - derive::LOOKBACK), stamp(range.to)], event_from_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// The most a single read covers, so one call can't ask for years of events.
const MAX_RANGE: Duration = Duration::days(92);

/// `from` and `to` as moments. Each is a timestamp or a day in my timezone: a `from` day
/// starts at its midnight and a `to` day ends at its end, so `from=2026-12-08&to=2026-12-08`
/// is that day. Without them: from the start of today, to now. Never later than now.
pub(crate) fn resolve_range(conn: &Connection, now: &str, from: Option<&str>, to: Option<&str>) -> Result<(derive::Range, chrono_tz::Tz), ApiError> {
    let tz = settings::timezone(conn)?;
    let now_at = DateTime::parse_from_rfc3339(now).map(|t| t.to_utc()).unwrap_or_default();
    let bound = |raw: &str, name: &str, end: bool| -> Result<DateTime<Utc>, ApiError> {
        if let Ok(t) = DateTime::parse_from_rfc3339(raw) {
            return Ok(t.to_utc());
        }
        let day = chrono::NaiveDate::parse_from_str(raw, "%Y-%m-%d")
            .map_err(|_| ApiError::BadRequest(format!("{name} must be a day like 2026-12-08 or a timestamp, not {raw:?}")))?;
        let (start, next) = settings::bounds(day, tz);
        let stamp = if end { next } else { start };
        Ok(DateTime::parse_from_rfc3339(&stamp).map_err(|e| ApiError::Internal(e.into()))?.to_utc())
    };
    let from = match from {
        Some(raw) => bound(raw, "from", false)?,
        None => bound(&settings::local_date(now, tz).format("%Y-%m-%d").to_string(), "from", false)?,
    };
    let requested_to = to.map(|raw| bound(raw, "to", true)).transpose()?.unwrap_or(now_at);
    if requested_to <= from {
        return Err(ApiError::BadRequest("to must be after from".into()));
    }
    if requested_to - from > MAX_RANGE {
        return Err(ApiError::BadRequest("a read covers at most 92 days".into()));
    }
    Ok((derive::Range { from, to: requested_to.min(now_at).max(from) }, tz))
}

#[derive(Serialize)]
pub struct Visits {
    pub from: String,
    pub to: String,
    pub visits: Vec<derive::Visit>,
    /// Stretches a thread's agent waited on me, while I was at the machine.
    pub waits: Vec<derive::Wait>,
    /// Stretches I wasn't at the machine. Not filtered by `thread`.
    pub away: Vec<derive::Away>,
    /// Stretches a thread had an agent session running.
    pub runs: Vec<derive::Run>,
}

pub fn visits(conn: &Connection, now: &str, from: Option<&str>, to: Option<&str>, thread: Option<&str>) -> Result<Visits, ApiError> {
    let (range, _) = resolve_range(conn, now, from, to)?;
    let events = load_events(conn, &range)?;
    let derive::Derived { mut visits, mut waits, away, mut runs, .. } = derive::derive(&events, &range);
    if let Some(key) = thread {
        visits.retain(|v| v.thread.as_deref() == Some(key));
        waits.retain(|w| w.thread == key);
        runs.retain(|r| r.thread == key);
    }
    Ok(Visits { from: stamp(range.from), to: stamp(range.to), visits, waits, away, runs })
}

pub fn metrics(conn: &Connection, now: &str, from: Option<&str>, to: Option<&str>, group_by: Option<&str>) -> Result<metrics::Metrics, ApiError> {
    let group_by = match group_by.unwrap_or("day") {
        "day" => metrics::GroupBy::Day,
        "hour" => metrics::GroupBy::Hour,
        "thread" => metrics::GroupBy::Thread,
        other => return Err(ApiError::BadRequest(format!("group_by is one of day, hour, thread, not {other:?}"))),
    };
    let (range, tz) = resolve_range(conn, now, from, to)?;
    let events = load_events(conn, &range)?;
    let derived = derive::derive(&events, &range);
    Ok(metrics::compute(&derived, &range, group_by, tz))
}

#[derive(Serialize)]
pub struct ThreadInfo {
    pub key: String,
    pub repo: String,
    pub worktree: String,
    pub branch: String,
    pub stack: Option<String>,
    pub rex_session: Option<String>,
    /// The label of the Context project whose label is this thread's repo, when one is.
    pub label: Option<String>,
    pub first_seen_at: String,
    pub last_seen_at: String,
}

/// Most recently seen first. The Context link is by name only: a project's `label` equal
/// to the thread's repo (ignoring case). Context items carry no repo field.
pub fn threads(conn: &Connection) -> Result<Vec<ThreadInfo>, ApiError> {
    let mut stmt = conn.prepare(
        "SELECT t.key, t.repo, t.worktree, t.branch, t.stack, t.rex_session, t.first_seen_at, t.last_seen_at,
                (SELECT c.label FROM context_items c
                 WHERE c.section = 'project' AND c.archived_at IS NULL AND lower(c.label) = lower(t.repo)
                 ORDER BY c.position LIMIT 1)
         FROM activity_threads t ORDER BY t.last_seen_at DESC, t.key",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(ThreadInfo {
            key: row.get(0)?,
            repo: row.get(1)?,
            worktree: row.get(2)?,
            branch: row.get(3)?,
            stack: row.get(4)?,
            rex_session: row.get(5)?,
            first_seen_at: row.get(6)?,
            last_seen_at: row.get(7)?,
            label: row.get(8)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    /// The CHECKs in migrations/010_activity.sql list the same words as the enums.
    #[test]
    fn the_schema_accepts_every_word_of_every_enum_and_nothing_else() {
        let db = Db::open_in_memory().unwrap();
        db.blocking(|conn| {
            conn.execute("INSERT INTO agents (id, name, color, token_hash, created_at) VALUES (1, 'mac', '#000', 'h', 'x')", [])
                .unwrap();
            let insert = |kind: &str, state: Option<&str>, category: Option<&str>, ref_type: Option<&str>| {
                conn.execute(
                    "INSERT INTO activity_events (id, agent_id, at, kind, surface_app, surface_category, ref_type, ref_id, state, received_at)
                     VALUES (hex(randomblob(8)), 1, 'x', ?1, CASE WHEN ?2 IS NULL THEN NULL ELSE 'app' END, ?2, ?3, CASE WHEN ?3 IS NULL THEN NULL ELSE 'x' END, ?4, 'x')",
                    params![kind, category, ref_type, state],
                )
            };
            for c in Category::ALL {
                assert!(insert("focus", None, Some(c.as_str()), None).is_ok(), "{c:?}");
            }
            for r in RefType::ALL {
                assert!(insert("focus", None, Some("other"), Some(r.as_str())).is_ok(), "{r:?}");
            }
            for s in Presence::ALL {
                assert!(insert("presence", Some(s.as_str()), None, None).is_ok(), "{s:?}");
            }
            for s in AgentState::ALL {
                assert!(insert("agent_state", Some(s.as_str()), None, None).is_ok(), "{s:?}");
            }
            for s in ActionKind::ALL {
                assert!(insert("action", Some(s.as_str()), None, None).is_ok(), "{s:?}");
            }
            for s in Notification::ALL {
                assert!(insert("trigger", Some(s.as_str()), None, None).is_ok(), "{s:?}");
            }
            assert!(insert("focus", Some("idle"), Some("other"), None).is_err(), "a focus has no state");
            assert!(insert("presence", Some("running"), None, None).is_err(), "a state of another kind");
            assert!(insert("scroll", None, None, None).is_err());
            assert!(insert("focus", None, Some("games"), None).is_err());
        });
    }

    #[test]
    fn ids_and_refs_match_their_patterns() {
        assert!(is_ulid("01JF3Z8Q4M9X2V7K5N6P8R0T1W"));
        assert!(!is_ulid("01jf3z8q4m9x2v7k5n6p8r0t1w"), "uppercase only");
        assert!(!is_ulid("01JF…"));
        assert!(!is_ulid("81JF3Z8Q4M9X2V7K5N6P8R0T1W"), "past the ULID time range");
        assert!(is_uuid("0f8fad5b-d9cb-469f-a165-70867728950e"));
        assert!(!is_uuid("0f8fad5bd9cb469fa16570867728950e"));
        assert!(is_pr("edpuzzle/edpuzzle-web#1234"));
        assert!(!is_pr("edpuzzle/edpuzzle-web"));
        assert!(!is_pr("edpuzzle/edpuzzle-web#0"));
        assert!(!is_pr("Fix the login bug #12"));
        assert!(is_bundle_id("com.tinyspeck.slackmacgap"));
        assert!(!is_bundle_id("Slack | #general - Edpuzzle"));
    }

    #[test]
    fn a_thread_key_is_its_parts_lowercased() {
        assert_eq!(thread_key("Web", "web-search", "b-3", Some("search-v2")), "web/web-search@stack:search-v2");
        assert_eq!(thread_key("web", "web-search", "Fix-1", None), "web/web-search@fix-1");
    }
}
