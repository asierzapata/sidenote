//! Numbers computed from visits, waits and time away: pure, no database. Every figure an
//! agent reports about my attention comes from here, never from its own arithmetic.
//! See "Reading it" in docs/activity.md.
//!
//! Time is clipped to the range and, for `day` and `hour`, split at local boundaries in my
//! timezone. Counts (visits, glances, interruptions) go to the group a visit *began* in,
//! and a visit that began before the range isn't counted, so adjacent ranges never count
//! the same visit twice.

use std::collections::BTreeMap;

use chrono::{DateTime, Duration, Timelike, Utc};
use chrono_tz::Tz;
use serde::Serialize;

use super::derive::{Derived, Quadrant, Range};
use crate::db::stamp;
use crate::settings;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GroupBy {
    Day,
    Hour,
    Thread,
    /// One group for the whole range, for the totals.
    Total,
}

impl GroupBy {
    fn name(self) -> &'static str {
        match self {
            GroupBy::Day => "day",
            GroupBy::Hour => "hour",
            GroupBy::Thread => "thread",
            GroupBy::Total => "total",
        }
    }
}

#[derive(Debug, Default, Serialize, PartialEq, Eq)]
pub struct VisitCounts {
    pub orchestration: u32,
    pub deferral: u32,
    pub self_directed: u32,
    pub polling: u32,
    /// Visits to a surface with no thread, which have no quadrant.
    pub no_thread: u32,
}

#[derive(Debug, Default, Serialize, PartialEq, Eq)]
pub struct Waiting {
    pub total_seconds: i64,
    pub worst_seconds: i64,
}

#[derive(Debug, Default, Serialize, PartialEq)]
pub struct Concurrency {
    /// The most threads with a running or waiting agent at once while I was at the machine.
    pub peak: u32,
    /// Averaged over the time I was at the machine.
    pub mean: f64,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Group {
    /// The day (`2026-12-09`), the hour (`2026-12-09T09`) or the thread key, my time. Null
    /// for visits with no thread in a thread grouping, and for the total.
    pub key: Option<String>,
    /// Time with something on the screen.
    pub active_seconds: i64,
    pub visits: VisitCounts,
    pub glances: u32,
    /// Triggered switches away from a thread (counted for the thread I left).
    pub interruptions: u32,
    /// Changes of place: a visit somewhere else (another thread or app) starting within
    /// `SWITCH_GAP` of the previous one ending. Counted for the visit switched to.
    pub switches: u32,
    pub waiting_on_me: Waiting,
    pub concurrency: Concurrency,
    /// The longest single visit to one thread.
    pub longest_span_seconds: i64,
    /// Idle time that wasn't a pause, locked screen or sleep. Null by thread: being away
    /// belongs to no thread.
    pub unexplained_away_seconds: Option<i64>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Metrics {
    pub from: String,
    pub to: String,
    pub group_by: &'static str,
    pub groups: Vec<Group>,
    pub total: Group,
}

/// A visit that starts this soon after the previous one ends, somewhere else, is a
/// switch. A longer gap means I stepped away, and coming back isn't switching.
pub const SWITCH_GAP: Duration = Duration::seconds(60);

#[derive(Default)]
struct Acc {
    active_ms: i64,
    visits: VisitCounts,
    glances: u32,
    interruptions: u32,
    switches: u32,
    wait_ms: i64,
    worst_wait_ms: i64,
    /// Concurrency times milliseconds, over the time at the machine.
    concurrency_ms: i64,
    peak: u32,
    longest_ms: i64,
    away_ms: i64,
}

/// A group's key and the part of `start..end` that falls in it.
type Piece = (Option<String>, DateTime<Utc>, DateTime<Utc>);

/// The end of the local day or hour `at` is in.
fn next_boundary(group_by: GroupBy, at: DateTime<Utc>, tz: Tz) -> DateTime<Utc> {
    let local = at.with_timezone(&tz);
    match group_by {
        GroupBy::Hour => {
            let into = Duration::seconds(i64::from(local.minute() * 60 + local.second()))
                + Duration::nanoseconds(i64::from(local.nanosecond()));
            at + Duration::hours(1) - into
        }
        _ => {
            let (_, next) = settings::bounds(local.date_naive(), tz);
            DateTime::parse_from_rfc3339(&next).expect("a stamp").to_utc()
        }
    }
}

fn key_at(group_by: GroupBy, at: DateTime<Utc>, thread: Option<&str>, tz: Tz) -> Option<String> {
    let local = at.with_timezone(&tz);
    match group_by {
        GroupBy::Day => Some(local.format("%Y-%m-%d").to_string()),
        GroupBy::Hour => Some(local.format("%Y-%m-%dT%H").to_string()),
        GroupBy::Thread => thread.map(str::to_string),
        GroupBy::Total => None,
    }
}

/// `start..end` cut at local day or hour boundaries (not at all by thread), each part under
/// its group's key.
fn pieces(group_by: GroupBy, start: DateTime<Utc>, end: DateTime<Utc>, thread: Option<&str>, tz: Tz) -> Vec<Piece> {
    if !matches!(group_by, GroupBy::Day | GroupBy::Hour) {
        return vec![(key_at(group_by, start, thread, tz), start, end)];
    }
    let mut out = Vec::new();
    let mut from = start;
    while from < end {
        let to = next_boundary(group_by, from, tz).min(end);
        out.push((key_at(group_by, from, None, tz), from, to));
        from = to;
    }
    out
}

/// Concurrency over `start..end`: the sum of count times milliseconds, and the highest count.
fn concurrency_over(steps: &[(DateTime<Utc>, u32)], start: DateTime<Utc>, end: DateTime<Utc>) -> (i64, u32) {
    let first = steps.partition_point(|(at, _)| *at <= start).saturating_sub(1);
    let (mut weighted, mut peak) = (0, 0);
    for (i, (at, count)) in steps.iter().enumerate().skip(first) {
        let from = (*at).max(start);
        let to = steps.get(i + 1).map_or(end, |(next, _)| (*next).min(end));
        if from >= end {
            break;
        }
        if to > from {
            weighted += i64::from(*count) * (to - from).num_milliseconds();
            peak = peak.max(*count);
        }
    }
    (weighted, peak)
}

impl Acc {
    fn into_group(self, key: Option<String>, away: bool) -> Group {
        Group {
            key,
            active_seconds: (self.active_ms + 500) / 1000,
            visits: self.visits,
            glances: self.glances,
            interruptions: self.interruptions,
            switches: self.switches,
            waiting_on_me: Waiting { total_seconds: (self.wait_ms + 500) / 1000, worst_seconds: (self.worst_wait_ms + 500) / 1000 },
            concurrency: Concurrency {
                peak: self.peak,
                mean: if self.active_ms == 0 { 0.0 } else { (self.concurrency_ms as f64 / self.active_ms as f64 * 100.0).round() / 100.0 },
            },
            longest_span_seconds: (self.longest_ms + 500) / 1000,
            unexplained_away_seconds: away.then_some((self.away_ms + 500) / 1000),
        }
    }
}

fn accumulate(d: &Derived, group_by: GroupBy, tz: Tz) -> BTreeMap<Option<String>, Acc> {
    let mut groups: BTreeMap<Option<String>, Acc> = BTreeMap::new();
    let place = |v: &super::derive::Visit| v.thread.clone().unwrap_or_else(|| v.surface.app.clone());
    for (i, v) in d.visits.iter().enumerate() {
        let thread = v.thread.as_deref();
        for (key, start, end) in pieces(group_by, v.start, v.end, thread, tz) {
            let acc = groups.entry(key).or_default();
            let ms = (end - start).num_milliseconds();
            acc.active_ms += ms;
            if thread.is_some() {
                acc.longest_ms = acc.longest_ms.max(ms);
            }
            let (weighted, peak) = concurrency_over(&d.concurrency, start, end);
            acc.concurrency_ms += weighted;
            acc.peak = acc.peak.max(peak);
        }
        if v.clipped_start {
            continue;
        }
        let acc = groups.entry(key_at(group_by, v.start, thread, tz)).or_default();
        match v.quadrant {
            Some(Quadrant::Orchestration) => acc.visits.orchestration += 1,
            Some(Quadrant::Deferral) => acc.visits.deferral += 1,
            Some(Quadrant::SelfDirected) => acc.visits.self_directed += 1,
            Some(Quadrant::Polling) => acc.visits.polling += 1,
            None => acc.visits.no_thread += 1,
        }
        if v.glance {
            acc.glances += 1;
        }
        if let Some(prev) = i.checked_sub(1).map(|p| &d.visits[p])
            && v.start - prev.end < SWITCH_GAP
            && place(prev) != place(v)
        {
            acc.switches += 1;
        }
        if let Some(left) = &v.interrupted {
            groups.entry(key_at(group_by, v.start, Some(left), tz)).or_default().interruptions += 1;
        }
    }
    for w in &d.waits {
        for (key, start, end) in pieces(group_by, w.start, w.end, Some(&w.thread), tz) {
            let acc = groups.entry(key).or_default();
            let ms = (end - start).num_milliseconds();
            acc.wait_ms += ms;
            acc.worst_wait_ms = acc.worst_wait_ms.max(ms);
        }
    }
    if group_by != GroupBy::Thread {
        for a in d.away.iter().filter(|a| a.presence == super::Presence::Idle) {
            for (key, start, end) in pieces(group_by, a.start, a.end, None, tz) {
                groups.entry(key).or_default().away_ms += (end - start).num_milliseconds();
            }
        }
    }
    groups
}

pub fn compute(d: &Derived, range: &Range, group_by: GroupBy, tz: Tz) -> Metrics {
    let away = group_by != GroupBy::Thread;
    let mut groups: Vec<Group> = accumulate(d, group_by, tz).into_iter().map(|(key, acc)| acc.into_group(key, away)).collect();
    if group_by == GroupBy::Thread {
        groups.sort_by(|a, b| b.active_seconds.cmp(&a.active_seconds).then_with(|| a.key.cmp(&b.key)));
    }
    let total = accumulate(d, GroupBy::Total, tz).remove(&None).unwrap_or_default().into_group(None, true);
    Metrics { from: stamp(range.from), to: stamp(range.to), group_by: group_by.name(), groups, total }
}

#[cfg(test)]
mod tests;
