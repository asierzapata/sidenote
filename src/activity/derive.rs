//! Visits from activity events: the one pure function, and every constant of its rules.
//! No database in here. See "Deriving visits" in docs/activity.md; the comments number the
//! steps.
//!
//! The events are sorted by `(at, id)` and start early enough to say what had the screen
//! and what each agent was doing when the range begins (`LOOKBACK`). Visits are derived
//! over all of them, with their real start and end, and only then clipped to the range, so
//! a visit that crosses the boundary keeps the verdict it earned (asked, glance) and shows
//! only its part inside.

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Duration, Utc};
use serde::Serialize;

use super::{ActionKind, AgentState, Category, Event, Notification, Presence, Ref, RefType, Signal, Surface};

/// A `trigger` this close before a visit starts, matching where it went, explains the visit.
pub const TRIGGER_WINDOW: Duration = Duration::seconds(30);
/// A visit shorter than this with no action is transit: the screen passed through on the way
/// somewhere else (a space hop, a wrong shortcut). It isn't a visit; its time goes to the one
/// before, which joins the one after when that's the same place.
pub const TRANSIT_BELOW: Duration = Duration::seconds(2);
/// A visit shorter than this with no action is a glance.
pub const GLANCE_BELOW: Duration = Duration::seconds(10);
/// How far before a range to read events, to know the state the range starts in. An agent
/// that asked me more than this long ago and was never visited since doesn't count as asked.
pub const LOOKBACK: Duration = Duration::days(7);
/// A session with no activity event carrying its `agent_session` for this long is treated as
/// ended, at its last event plus this. Claude Code doesn't always get to send `SessionEnd`.
pub const STALE_AFTER: Duration = Duration::hours(12);

/// The bundle ids or sites a Claude notification goes to when it isn't a thread: the web app and
/// the desktop app (whose sessions the Mac collector reports as `claude_session` when it can).
const CLAUDE_APPS: [&str; 2] = ["claude.ai", "com.anthropic.claudefordesktop"];

#[derive(Clone, Copy, Debug)]
pub struct Range {
    pub from: DateTime<Utc>,
    pub to: DateTime<Utc>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Quadrant {
    /// Asked and acted.
    Orchestration,
    /// Asked, and I didn't act.
    Deferral,
    /// Not asked, and I acted.
    SelfDirected,
    /// Not asked, and I didn't act.
    Polling,
}

impl Quadrant {
    fn of(asked: bool, acted: bool) -> Quadrant {
        match (asked, acted) {
            (true, true) => Quadrant::Orchestration,
            (true, false) => Quadrant::Deferral,
            (false, true) => Quadrant::SelfDirected,
            (false, false) => Quadrant::Polling,
        }
    }
}

/// Times go out as every Sidenote timestamp does: UTC with milliseconds.
fn stamped<S: serde::Serializer>(at: &DateTime<Utc>, s: S) -> Result<S::Ok, S::Error> {
    s.serialize_str(&crate::db::stamp(*at))
}

/// A stretch of attention on one thread, or on one surface when there's no thread. `start`
/// and `end` are clipped to the range; the verdicts were reached on the whole visit, as far
/// as the events given show it: one that runs past the events' end is cut at the range's end.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Visit {
    pub thread: Option<String>,
    /// Where the visit began.
    pub surface: Surface,
    #[serde(serialize_with = "stamped")]
    pub start: DateTime<Utc>,
    #[serde(serialize_with = "stamped")]
    pub end: DateTime<Utc>,
    pub seconds: i64,
    /// It began before the range, so counts leave it to the range it began in.
    pub clipped_start: bool,
    pub asked: bool,
    /// The kinds of action I took during it, in the order they first happened.
    pub acted: Vec<ActionKind>,
    /// Thread visits only.
    pub quadrant: Option<Quadrant>,
    pub glance: bool,
    pub triggered_by: Option<Notification>,
    /// Set when this triggered visit took me off a thread: the thread I left.
    pub interrupted: Option<String>,
}

/// A thread asked me something and I hadn't come back to it yet.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Wait {
    pub thread: String,
    #[serde(serialize_with = "stamped")]
    pub start: DateTime<Utc>,
    #[serde(serialize_with = "stamped")]
    pub end: DateTime<Utc>,
}

/// A stretch during which a thread had at least one agent session running (not waiting,
/// not done).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Run {
    pub thread: String,
    #[serde(serialize_with = "stamped")]
    pub start: DateTime<Utc>,
    #[serde(serialize_with = "stamped")]
    pub end: DateTime<Utc>,
}

/// I wasn't at the machine: idle, locked, asleep, or paused.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Away {
    pub presence: Presence,
    #[serde(serialize_with = "stamped")]
    pub start: DateTime<Utc>,
    #[serde(serialize_with = "stamped")]
    pub end: DateTime<Utc>,
}

#[derive(Debug, Default, PartialEq)]
pub struct Derived {
    pub visits: Vec<Visit>,
    pub waits: Vec<Wait>,
    pub away: Vec<Away>,
    pub runs: Vec<Run>,
    /// Threads whose agent is running or waiting, from each moment on. Starts at the
    /// range's start.
    pub concurrency: Vec<(DateTime<Utc>, u32)>,
}

/// What a visit is "of": the thread, or the surface when there's none.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Identity {
    Thread(String),
    Surface(String, Option<Ref>),
}

/// A visit before clipping.
struct Raw {
    identity: Identity,
    thread: Option<String>,
    surface: Surface,
    start: DateTime<Utc>,
    end: DateTime<Utc>,
    asked: bool,
}

/// One agent session: what it's doing, and whether it asked me something I haven't come back
/// to. An agent state with no `agent_session` is one session per thread.
struct Session {
    thread: String,
    state: AgentState,
    /// Its latest event of any kind that carries its `agent_session` (staleness runs from it).
    last: DateTime<Utc>,
    /// It turned to waiting and I haven't visited the thread since.
    unseen: bool,
    /// No `agent_session` to watch for events on, so staleness can't be told.
    stale_exempt: bool,
}

#[derive(Default)]
struct ThreadState {
    /// When the thread became asked (its first unseen session), until the last one is
    /// visited or ends.
    asked_since: Option<DateTime<Utc>>,
}

fn session_key(e: &Event, thread: &str) -> String {
    match &e.agent_session {
        Some(s) => format!("session:{s}"),
        None => format!("thread:{thread}"),
    }
}

#[derive(Default)]
struct Fold {
    open: Option<Raw>,
    visits: Vec<Raw>,
    sessions: HashMap<String, Session>,
    threads: HashMap<String, ThreadState>,
    waits: Vec<Wait>,
    away_now: Option<(Presence, DateTime<Utc>)>,
    away: Vec<Away>,
    /// Threads with a running session, since when.
    running_since: HashMap<String, DateTime<Utc>>,
    runs: Vec<Run>,
    concurrency: Vec<(DateTime<Utc>, u32)>,
}

impl Fold {
    fn close_visit(&mut self, at: DateTime<Utc>) {
        if let Some(mut open) = self.open.take() {
            open.end = at.max(open.start);
            self.visits.push(open);
        }
    }

    fn end_away(&mut self, at: DateTime<Utc>) {
        if let Some((presence, start)) = self.away_now.take() {
            self.away.push(Away { presence, start, end: at.max(start) });
        }
    }

    /// 8. Threads with a live session, from `at` on. Two changes at one instant leave one step.
    fn count_concurrency(&mut self, at: DateTime<Utc>) {
        let live: HashSet<&String> = self.sessions.values().filter(|s| s.state.is_live()).map(|s| &s.thread).collect();
        let live = live.len() as u32;
        match self.concurrency.last_mut() {
            Some(last) if last.0 == at => last.1 = live,
            _ => self.concurrency.push((at, live)),
        }
    }

    /// Open a run for each thread that just got a running session, close those that lost
    /// theirs.
    fn track_runs(&mut self, at: DateTime<Utc>) {
        let running: HashSet<&String> = self.sessions.values().filter(|s| s.state == AgentState::Running).map(|s| &s.thread).collect();
        let stopped: Vec<String> = self.running_since.keys().filter(|t| !running.contains(t)).cloned().collect();
        let started: Vec<String> = running.into_iter().filter(|t| !self.running_since.contains_key(*t)).cloned().collect();
        for thread in stopped {
            if let Some(start) = self.running_since.remove(&thread) {
                self.runs.push(Run { thread, start, end: at.max(start) });
            }
        }
        for thread in started {
            self.running_since.insert(thread, at);
        }
    }

    /// Session states changed at `at`: update what's derived from them (8, and runs).
    fn sessions_changed(&mut self, at: DateTime<Utc>) {
        self.count_concurrency(at);
        self.track_runs(at);
    }

    /// A session ends: it stops counting toward concurrency, and toward asked unless
    /// another session of the thread is still unseen.
    fn end_session(&mut self, key: &str, at: DateTime<Utc>) {
        let Some(gone) = self.sessions.remove(key) else { return };
        if !self.sessions.values().any(|s| s.thread == gone.thread && s.unseen)
            && let Some(since) = self.threads.entry(gone.thread.clone()).or_default().asked_since.take()
        {
            self.waits.push(Wait { thread: gone.thread, start: since, end: at.max(since) });
        }
        self.sessions_changed(at);
    }

    /// Sessions silent for `STALE_AFTER` before `now` ended at their last event plus that.
    fn expire_stale(&mut self, now: DateTime<Utc>) {
        loop {
            let next = self
                .sessions
                .iter()
                .filter(|(_, s)| !s.stale_exempt)
                .map(|(k, s)| (s.last + STALE_AFTER, k))
                .filter(|(at, _)| *at <= now)
                .min();
            let Some((at, key)) = next else { return };
            let key = key.clone();
            self.end_session(&key, at);
        }
    }

    fn step(&mut self, e: &Event) {
        self.expire_stale(e.at);
        if let Some(session) = &e.agent_session
            && let Some(s) = self.sessions.get_mut(&format!("session:{session}"))
        {
            s.last = s.last.max(e.at);
        }
        match &e.signal {
            // 1. A focus sets what has the screen, and attention resumes.
            // 2. The same identity as the visit in progress merges into it.
            Signal::Focus(surface) => {
                self.end_away(e.at);
                let identity = match &e.thread {
                    Some(t) => Identity::Thread(t.clone()),
                    None => Identity::Surface(surface.app.clone(), surface.r.clone()),
                };
                if self.open.as_ref().is_some_and(|o| o.identity == identity) {
                    return;
                }
                self.close_visit(e.at);
                // 3. Asked: the thread's agent turned to waiting since my previous visit
                // there ended. Starting a visit is what answers it, and ends the wait (7).
                let mut asked = false;
                if let Some(thread) = &e.thread {
                    for s in self.sessions.values_mut().filter(|s| &s.thread == thread) {
                        s.unseen = false;
                    }
                    let state = self.threads.entry(thread.clone()).or_default();
                    if let Some(since) = state.asked_since.take() {
                        asked = true;
                        self.waits.push(Wait { thread: thread.clone(), start: since, end: e.at.max(since) });
                    }
                }
                self.open = Some(Raw { identity, thread: e.thread.clone(), surface: surface.clone(), start: e.at, end: e.at, asked });
            }
            // 1. Anything but active ends the visit. Attention resumes at the next focus.
            Signal::Presence(Presence::Active) => self.end_away(e.at),
            Signal::Presence(p) => {
                self.close_visit(e.at);
                if self.away_now.is_some_and(|(q, _)| q == *p) {
                    return;
                }
                self.end_away(e.at);
                self.away_now = Some((*p, e.at));
            }
            // 2. Agent state is per session. `ended` removes it.
            Signal::Agent(state) => {
                let Some(thread) = &e.thread else { return };
                let key = session_key(e, thread);
                if *state == AgentState::Ended {
                    self.end_session(&key, e.at);
                    return;
                }
                if self.sessions.get(&key).is_some_and(|s| &s.thread != thread) {
                    self.end_session(&key, e.at); // it moved to another thread
                }
                let on_it = self.open.as_ref().is_some_and(|o| o.thread.as_ref() == Some(thread));
                let stale_exempt = e.agent_session.is_none();
                let s = self.sessions.entry(key).or_insert_with(|| Session {
                    thread: thread.clone(),
                    state: AgentState::Running,
                    last: e.at,
                    unseen: false,
                    stale_exempt,
                });
                let was_waiting = s.state.is_waiting();
                s.state = *state;
                s.last = e.at;
                // It asks only when it turns to waiting, and not when I'm already looking
                // at it: I saw it ask, so there's nothing to come back to.
                if state.is_waiting() && !was_waiting && !on_it && !s.unseen {
                    s.unseen = true;
                    let t = self.threads.entry(thread.clone()).or_default();
                    t.asked_since.get_or_insert(e.at);
                }
                self.sessions_changed(e.at);
            }
            // 4 and 5 look at actions and triggers against the finished visits.
            Signal::Action(_) | Signal::Trigger(_) => {}
        }
    }
}

/// Whether a trigger is about where I went. A thread is where Claude's notifications lead;
/// `notification:other` names no destination, so it explains nothing.
fn leads_to(n: Notification, visit: &Raw) -> bool {
    let app = visit.surface.app.to_lowercase();
    let claude_session = visit.surface.r.as_ref().is_some_and(|r| r.ty == RefType::ClaudeSession);
    match (&visit.identity, n) {
        (Identity::Thread(_), Notification::Claude) => true,
        (Identity::Thread(_), _) => false,
        (_, Notification::Claude) => CLAUDE_APPS.contains(&app.as_str()) || claude_session,
        (_, Notification::Slack) => app.contains("slack") || visit.surface.category == Category::Comms,
        (_, Notification::Mail) => app.contains("mail") || visit.surface.category == Category::Comms,
        (_, Notification::Calendar) => app.contains("calendar") || app.contains("ical"),
        (_, Notification::Other) => false,
    }
}

/// The parts of a wait that fall outside every `away` span (sorted, apart).
fn present_only(wait: &Wait, away: &[Away]) -> Vec<Wait> {
    let mut parts = Vec::new();
    let mut from = wait.start;
    for a in away {
        if a.end <= from {
            continue;
        }
        if a.start >= wait.end {
            break;
        }
        if a.start > from {
            parts.push(Wait { thread: wait.thread.clone(), start: from, end: a.start });
        }
        from = from.max(a.end);
    }
    if from < wait.end {
        parts.push(Wait { thread: wait.thread.clone(), start: from, end: wait.end });
    }
    parts
}

/// Visits, waits, runs, time away and concurrency for `range`, from events sorted by `(at, id)`.
/// A visit still going when the events end runs to the range's end.
/// 4. The kinds of action taken on the visit's thread during it, in the order they first happened.
fn acted_in(v: &Raw, actions: &[(&Event, ActionKind)]) -> Vec<ActionKind> {
    let mut acted: Vec<ActionKind> = Vec::new();
    if let Some(thread) = &v.thread {
        for (e, kind) in actions {
            if e.thread.as_ref() == Some(thread) && v.start <= e.at && e.at <= v.end && !acted.contains(kind) {
                acted.push(*kind);
            }
        }
    }
    acted
}

/// 2b. Drops transit (`TRANSIT_BELOW`). Its time goes to the visit right before it, and that
/// visit joins the next one when it's the same place, so A, a blip, A is one visit. The visit
/// still going at `end` stays: it may only have just begun.
fn settle(raw: Vec<Raw>, actions: &[(&Event, ActionKind)], end: DateTime<Utc>) -> Vec<Raw> {
    let mut out: Vec<Raw> = Vec::with_capacity(raw.len());
    for v in raw {
        let transit = v.end - v.start < TRANSIT_BELOW && v.end < end && acted_in(&v, actions).is_empty();
        let prev = out.last_mut().filter(|p| p.end == v.start);
        match prev {
            Some(p) if transit => p.end = v.end,
            Some(p) if p.identity == v.identity => {
                p.end = v.end;
                p.asked |= v.asked;
            }
            _ if transit => {}
            _ => out.push(v),
        }
    }
    out
}

pub fn derive(events: &[Event], range: &Range) -> Derived {
    debug_assert!(events.windows(2).all(|w| (w[0].at, &w[0].id) <= (w[1].at, &w[1].id)), "events must be sorted");
    let mut fold = Fold::default();
    for e in events {
        fold.step(e);
    }
    let end = events.last().map_or(range.to, |e| e.at.max(range.to));
    fold.expire_stale(end);
    fold.close_visit(end);
    fold.end_away(end);
    for (thread, state) in &fold.threads {
        if let Some(since) = state.asked_since {
            fold.waits.push(Wait { thread: thread.clone(), start: since, end: end.max(since) });
        }
    }
    for (thread, start) in std::mem::take(&mut fold.running_since) {
        fold.runs.push(Run { thread, start, end: end.max(start) });
    }
    let Fold { visits: raw, waits, away, runs, concurrency, .. } = fold;
    // 7. Waiting on me counts only while I'm at the machine: cut out the time away.
    let mut waits: Vec<Wait> = waits.iter().flat_map(|w| present_only(w, &away)).collect();

    // 4. Acted, 5. triggered, 6. glance, against each whole visit.
    let actions: Vec<(&Event, ActionKind)> =
        events.iter().filter_map(|e| if let Signal::Action(a) = e.signal { Some((e, a)) } else { None }).collect();
    let triggers: Vec<(DateTime<Utc>, Notification)> =
        events.iter().filter_map(|e| if let Signal::Trigger(n) = e.signal { Some((e.at, n)) } else { None }).collect();

    let raw = settle(raw, &actions, end);

    let mut visits: Vec<Visit> = Vec::new();
    for (i, v) in raw.iter().enumerate() {
        let acted = acted_in(v, &actions);
        let after = triggers.partition_point(|(at, _)| *at <= v.start);
        let triggered_by = triggers[..after]
            .iter()
            .rev()
            .take_while(|(at, _)| v.start - *at <= TRIGGER_WINDOW)
            .find(|(_, n)| leads_to(*n, v))
            .map(|(_, n)| *n);
        let interrupted = match (i.checked_sub(1).map(|p| &raw[p]), triggered_by) {
            (Some(prev), Some(_)) if prev.end == v.start => prev.thread.clone(),
            _ => None,
        };
        let glance = v.end - v.start < GLANCE_BELOW && acted.is_empty();
        visits.push(Visit {
            thread: v.thread.clone(),
            surface: v.surface.clone(),
            start: v.start,
            end: v.end,
            seconds: 0,
            clipped_start: false,
            asked: v.asked,
            quadrant: v.thread.as_ref().map(|_| Quadrant::of(v.asked, !acted.is_empty())),
            acted,
            glance,
            triggered_by,
            interrupted,
        });
    }

    // Clip to the range.
    let overlaps = |start: DateTime<Utc>, end: DateTime<Utc>| {
        (end > range.from && start < range.to) || (start == end && range.from <= start && start < range.to)
    };
    visits.retain(|v| overlaps(v.start, v.end));
    for v in &mut visits {
        v.clipped_start = v.start < range.from;
        v.start = v.start.max(range.from);
        v.end = v.end.min(range.to);
        v.seconds = (v.end - v.start).num_seconds();
    }
    // Clip the waits.
    waits.retain(|w| w.end.min(range.to) > w.start.max(range.from));
    for w in &mut waits {
        w.start = w.start.max(range.from);
        w.end = w.end.min(range.to);
    }
    waits.sort_by(|a, b| (a.start, &a.thread).cmp(&(b.start, &b.thread)));
    let mut runs = runs;
    runs.retain(|r| r.end.min(range.to) > r.start.max(range.from));
    for r in &mut runs {
        r.start = r.start.max(range.from);
        r.end = r.end.min(range.to);
    }
    runs.sort_by(|a, b| (a.start, &a.thread).cmp(&(b.start, &b.thread)));
    let mut away: Vec<Away> = away.into_iter().filter(|a| a.end.min(range.to) > a.start.max(range.from)).collect();
    for a in &mut away {
        a.start = a.start.max(range.from);
        a.end = a.end.min(range.to);
    }
    // 8. Concurrency, from the range's start.
    let before = concurrency.partition_point(|(at, _)| *at <= range.from);
    let mut steps = vec![(range.from, before.checked_sub(1).map_or(0, |i| concurrency[i].1))];
    steps.extend(concurrency[before..].iter().filter(|(at, _)| *at < range.to).copied());

    Derived { visits, waits, away, runs, concurrency: steps }
}

#[cfg(test)]
mod tests;
