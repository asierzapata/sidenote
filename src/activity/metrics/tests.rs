//! The numbers, on hand-made visits. Madrid is UTC+1 in December, so 23:30Z is 00:30 the
//! next local day.

use super::*;
use crate::activity::derive::{Away, Visit, Wait};
use crate::activity::{Category, Notification, Presence, Surface};

const WEB: &str = "web/web-search@stack:search-v2";
const API: &str = "api/api-billing@fix-invoice";
const MADRID: Tz = chrono_tz::Europe::Madrid;

fn at(day: u32, time: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(&format!("2026-12-{day:02}T{time}Z")).unwrap().to_utc()
}

fn visit(thread: Option<&str>, start: DateTime<Utc>, end: DateTime<Utc>, quadrant: Option<Quadrant>) -> Visit {
    Visit {
        thread: thread.map(String::from),
        surface: Surface { app: "com.rex.app".into(), category: Category::Terminal, r: None },
        start,
        end,
        seconds: (end - start).num_seconds(),
        clipped_start: false,
        asked: false,
        acted: vec![],
        quadrant,
        glance: false,
        triggered_by: None,
        interrupted: None,
    }
}

fn range() -> Range {
    Range { from: at(8, "00:00:00"), to: at(11, "00:00:00") }
}

fn run(d: &Derived, group_by: GroupBy) -> Metrics {
    compute(d, &range(), group_by, MADRID)
}

#[test]
fn time_is_split_at_local_midnight_and_the_visit_is_counted_where_it_began() {
    let d = Derived { visits: vec![visit(Some(WEB), at(9, "23:30:00"), at(10, "00:30:00"), Some(Quadrant::Polling))], ..Default::default() };
    let m = run(&d, GroupBy::Day);
    let by_day: Vec<_> = m.groups.iter().map(|g| (g.key.as_deref().unwrap(), g.active_seconds, g.visits.polling)).collect();
    // 23:30Z is 00:30 on the 10th in Madrid, so the visit is wholly the 10th, 01:30 local.
    assert_eq!(by_day, [("2026-12-10", 3600, 1)]);

    let d = Derived { visits: vec![visit(Some(WEB), at(9, "22:30:00"), at(9, "23:30:00"), Some(Quadrant::Polling))], ..Default::default() };
    let by_day: Vec<_> = run(&d, GroupBy::Day).groups.iter().map(|g| (g.key.clone().unwrap(), g.active_seconds, g.visits.polling)).collect();
    assert_eq!(by_day, [("2026-12-09".to_string(), 1800, 1), ("2026-12-10".to_string(), 1800, 0)], "half before midnight, half after");
}

#[test]
fn hours_are_my_local_hours() {
    let d = Derived { visits: vec![visit(Some(WEB), at(9, "09:45:00"), at(9, "10:15:00"), Some(Quadrant::Polling))], ..Default::default() };
    let hours: Vec<_> = run(&d, GroupBy::Hour).groups.iter().map(|g| (g.key.clone().unwrap(), g.active_seconds)).collect();
    assert_eq!(hours, [("2026-12-09T10".to_string(), 900), ("2026-12-09T11".to_string(), 900)]);
}

#[test]
fn threads_are_grouped_by_key_most_active_first_with_the_threadless_under_null() {
    let d = Derived {
        visits: vec![
            visit(Some(WEB), at(9, "09:00:00"), at(9, "09:10:00"), Some(Quadrant::Polling)),
            visit(Some(API), at(9, "09:10:00"), at(9, "09:50:00"), Some(Quadrant::SelfDirected)),
            visit(None, at(9, "09:50:00"), at(9, "09:55:00"), None),
        ],
        ..Default::default()
    };
    let m = run(&d, GroupBy::Thread);
    let keys: Vec<_> = m.groups.iter().map(|g| (g.key.as_deref(), g.active_seconds)).collect();
    assert_eq!(keys, [(Some(API), 2400), (Some(WEB), 600), (None, 300)]);
    assert_eq!(m.groups[2].visits.no_thread, 1);
    assert!(m.groups.iter().all(|g| g.unexplained_away_seconds.is_none()), "being away belongs to no thread");
    assert_eq!(m.total.active_seconds, 3300);
    assert_eq!(m.total.unexplained_away_seconds, Some(0));
}

#[test]
fn visits_glances_and_interruptions_are_counted_for_the_right_group() {
    let mut slack = visit(None, at(9, "09:10:00"), at(9, "09:12:00"), None);
    slack.triggered_by = Some(Notification::Slack);
    slack.interrupted = Some(WEB.into());
    let mut glance = visit(Some(API), at(9, "09:12:00"), at(9, "09:12:05"), Some(Quadrant::Deferral));
    glance.glance = true;
    let d = Derived {
        visits: vec![
            visit(Some(WEB), at(9, "09:00:00"), at(9, "09:10:00"), Some(Quadrant::Orchestration)),
            slack,
            glance,
        ],
        ..Default::default()
    };
    let by_thread = run(&d, GroupBy::Thread);
    let web = by_thread.groups.iter().find(|g| g.key.as_deref() == Some(WEB)).unwrap();
    assert_eq!((web.interruptions, web.visits.orchestration), (1, 1), "the interruption belongs to the thread that was left");
    let api = by_thread.groups.iter().find(|g| g.key.as_deref() == Some(API)).unwrap();
    assert_eq!((api.glances, api.visits.deferral, api.interruptions), (1, 1, 0));
    let total = run(&d, GroupBy::Day).total;
    assert_eq!((total.interruptions, total.glances), (1, 1));
}

#[test]
fn a_visit_that_began_before_the_range_has_time_but_isnt_counted() {
    let mut v = visit(Some(WEB), at(8, "00:00:00"), at(8, "00:10:00"), Some(Quadrant::Polling));
    v.clipped_start = true;
    v.glance = true;
    let m = run(&Derived { visits: vec![v], ..Default::default() }, GroupBy::Total);
    assert_eq!((m.total.active_seconds, m.total.visits.polling, m.total.glances), (600, 0, 0));
}

#[test]
fn waiting_has_a_total_and_a_worst_and_is_cut_at_day_boundaries() {
    let d = Derived {
        waits: vec![
            Wait { thread: WEB.into(), start: at(9, "09:00:00"), end: at(9, "09:10:00") },
            Wait { thread: WEB.into(), start: at(9, "10:00:00"), end: at(9, "10:30:00") },
            Wait { thread: API.into(), start: at(9, "22:30:00"), end: at(9, "23:30:00") },
        ],
        ..Default::default()
    };
    let by_thread = run(&d, GroupBy::Thread);
    let web = by_thread.groups.iter().find(|g| g.key.as_deref() == Some(WEB)).unwrap();
    assert_eq!((web.waiting_on_me.total_seconds, web.waiting_on_me.worst_seconds), (2400, 1800));
    let days = run(&d, GroupBy::Day);
    let waits: Vec<_> = days.groups.iter().map(|g| (g.key.clone().unwrap(), g.waiting_on_me.total_seconds)).collect();
    assert_eq!(waits, [("2026-12-09".to_string(), 2400 + 1800), ("2026-12-10".to_string(), 1800)]);
}

#[test]
fn concurrency_is_averaged_over_the_time_at_the_machine() {
    let d = Derived {
        visits: vec![visit(Some(WEB), at(9, "09:00:00"), at(9, "09:20:00"), Some(Quadrant::Polling))],
        // 2 agents for the first 5 minutes, 3 for the next 5, none after: and 4 while I was away.
        concurrency: vec![(at(8, "00:00:00"), 4), (at(9, "09:00:00"), 2), (at(9, "09:05:00"), 3), (at(9, "09:10:00"), 0)],
        ..Default::default()
    };
    let c = run(&d, GroupBy::Total).total.concurrency;
    assert_eq!(c.peak, 3, "the 4 was before I sat down");
    assert_eq!(c.mean, 1.25, "(2*5 + 3*5 + 0*10) / 20 minutes");
}

#[test]
fn the_longest_span_is_the_longest_visit_to_one_thread() {
    let d = Derived {
        visits: vec![
            visit(Some(WEB), at(9, "09:00:00"), at(9, "09:25:00"), Some(Quadrant::Polling)),
            visit(Some(API), at(9, "09:25:00"), at(9, "09:30:00"), Some(Quadrant::Polling)),
            visit(None, at(9, "09:30:00"), at(9, "10:30:00"), None),
        ],
        ..Default::default()
    };
    assert_eq!(run(&d, GroupBy::Total).total.longest_span_seconds, 1500, "an hour in Slack is no thread's span");
}

#[test]
fn only_idle_time_is_unexplained_away() {
    let away = |p, from: &str, to: &str| Away { presence: p, start: at(9, from), end: at(9, to) };
    let d = Derived {
        away: vec![
            away(Presence::Idle, "09:00:00", "09:10:00"),
            away(Presence::Paused, "09:10:00", "09:40:00"),
            away(Presence::Locked, "09:40:00", "10:00:00"),
            away(Presence::Asleep, "10:00:00", "11:00:00"),
        ],
        ..Default::default()
    };
    assert_eq!(run(&d, GroupBy::Day).total.unexplained_away_seconds, Some(600));
}

#[test]
fn an_empty_range_has_no_groups_and_a_zero_total() {
    let m = run(&Derived::default(), GroupBy::Day);
    assert!(m.groups.is_empty());
    assert_eq!((m.total.active_seconds, m.total.concurrency.mean), (0, 0.0));
}
