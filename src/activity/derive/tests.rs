//! The derivation's rules, one case each, on small streams. The mornings that read like a
//! real day are in tests/activity.rs, through HTTP.

use super::*;
use crate::activity::{Ref, RefType};

const WEB: &str = "web/web-search@stack:search-v2";
const API: &str = "api/api-billing@fix-invoice";

fn at(time: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(&format!("2026-12-09T{time}Z")).unwrap().to_utc()
}

fn surface(app: &str, category: Category) -> Surface {
    Surface { app: app.into(), category, r: None }
}

#[derive(Default)]
struct Stream(Vec<Event>);

impl Stream {
    fn push(mut self, time: &str, thread: Option<&str>, signal: Signal) -> Stream {
        let id = format!("{:026}", self.0.len());
        self.0.push(Event { id, at: at(time), thread: thread.map(String::from), surface: None, agent_session: None, signal });
        self
    }

    fn focus(self, time: &str, thread: &str) -> Stream {
        self.push(time, Some(thread), Signal::Focus(surface("com.rex.app", Category::Terminal)))
    }

    fn app(self, time: &str, app: &str, category: Category) -> Stream {
        self.push(time, None, Signal::Focus(surface(app, category)))
    }

    fn slack(self, time: &str) -> Stream {
        self.app(time, "com.tinyspeck.slackmacgap", Category::Comms)
    }

    fn presence(self, time: &str, p: Presence) -> Stream {
        self.push(time, None, Signal::Presence(p))
    }

    fn agent(self, time: &str, thread: &str, state: AgentState) -> Stream {
        self.push(time, Some(thread), Signal::Agent(state))
    }

    /// An agent state from a named Claude session.
    fn session(mut self, time: &str, thread: &str, session: &str, state: AgentState) -> Stream {
        self = self.agent(time, thread, state);
        self.0.last_mut().unwrap().agent_session = Some(session.into());
        self
    }

    /// An action by a named Claude session.
    fn session_action(mut self, time: &str, thread: &str, session: &str, kind: ActionKind) -> Stream {
        self = self.action(time, thread, kind);
        self.0.last_mut().unwrap().agent_session = Some(session.into());
        self
    }

    fn action(self, time: &str, thread: &str, kind: ActionKind) -> Stream {
        self.push(time, Some(thread), Signal::Action(kind))
    }

    fn trigger(self, time: &str, n: Notification) -> Stream {
        self.push(time, None, Signal::Trigger(n))
    }

    /// Sorted as the store reads them.
    fn sorted(mut self) -> Vec<Event> {
        self.0.sort_by(|a, b| (a.at, &a.id).cmp(&(b.at, &b.id)));
        self.0
    }
}

fn morning(events: Stream) -> Derived {
    derive(&events.sorted(), &Range { from: at("00:00:00"), to: at("23:59:59") })
}

fn spans(d: &Derived) -> Vec<(Option<&str>, String, String)> {
    d.visits
        .iter()
        .map(|v| (v.thread.as_deref(), v.start.format("%H:%M:%S").to_string(), v.end.format("%H:%M:%S").to_string()))
        .collect()
}

#[test]
fn consecutive_focus_on_one_thread_merges_even_across_surfaces() {
    let d = morning(
        Stream::default()
            .focus("09:00:00", WEB)
            .push("09:02:00", Some(WEB), Signal::Focus(surface("com.apple.Safari", Category::Browser)))
            .focus("09:03:00", WEB)
            .focus("09:10:00", API),
    );
    assert_eq!(
        spans(&d),
        [(Some(WEB), "09:00:00".into(), "09:10:00".into()), (Some(API), "09:10:00".into(), "23:59:59".into())]
    );
}

#[test]
fn without_a_thread_the_same_app_and_ref_merge_and_another_ref_does_not() {
    let pr = |n: u32| Surface {
        app: "com.apple.Safari".into(),
        category: Category::Browser,
        r: Some(Ref { ty: RefType::Pr, id: format!("acme/web#{n}") }),
    };
    let d = morning(
        Stream::default()
            .push("09:00:00", None, Signal::Focus(pr(1)))
            .push("09:01:00", None, Signal::Focus(pr(1)))
            .push("09:02:00", None, Signal::Focus(pr(2)))
            .app("09:03:00", "com.apple.Safari", Category::Browser),
    );
    assert_eq!(d.visits.len(), 3, "pr 1 (merged), pr 2, Safari without a ref");
    assert_eq!(d.visits[0].end, at("09:02:00"));
    assert!(d.visits.iter().all(|v| v.quadrant.is_none()), "no thread, no quadrant");
}

#[test]
fn presence_other_than_active_ends_the_visit_and_attention_resumes_at_the_next_focus() {
    let d = morning(
        Stream::default()
            .focus("09:00:00", WEB)
            .presence("09:05:00", Presence::Idle)
            .presence("09:20:00", Presence::Active)
            .focus("09:22:00", WEB),
    );
    assert_eq!(
        spans(&d),
        [(Some(WEB), "09:00:00".into(), "09:05:00".into()), (Some(WEB), "09:22:00".into(), "23:59:59".into())],
        "the same thread after a break is a new visit, and the time between has no attention"
    );
    assert_eq!(d.away, [Away { presence: Presence::Idle, start: at("09:05:00"), end: at("09:20:00") }]);
}

#[test]
fn presence_active_alone_does_not_resume_attention() {
    let d = morning(Stream::default().focus("09:00:00", WEB).presence("09:05:00", Presence::Locked).presence("09:06:00", Presence::Active));
    assert_eq!(spans(&d), [(Some(WEB), "09:00:00".into(), "09:05:00".into())]);
}

#[test]
fn away_moves_from_one_state_to_the_next_and_a_focus_ends_it() {
    let d = morning(
        Stream::default()
            .presence("09:00:00", Presence::Idle)
            .presence("09:00:30", Presence::Idle)
            .presence("09:10:00", Presence::Locked)
            .focus("09:30:00", WEB),
    );
    assert_eq!(
        d.away,
        [
            Away { presence: Presence::Idle, start: at("09:00:00"), end: at("09:10:00") },
            Away { presence: Presence::Locked, start: at("09:10:00"), end: at("09:30:00") },
        ]
    );
}

#[test]
fn a_thread_that_asked_while_i_was_elsewhere_makes_the_next_visit_asked_and_ends_the_wait() {
    let d = morning(
        Stream::default()
            .focus("09:00:00", API)
            .agent("09:05:00", WEB, AgentState::Running)
            .agent("09:10:00", WEB, AgentState::WaitingPermission)
            .focus("09:25:00", WEB),
    );
    let v = &d.visits[1];
    assert!(v.asked);
    assert_eq!(v.quadrant, Some(Quadrant::Deferral));
    assert_eq!(d.waits, [Wait { thread: WEB.into(), start: at("09:10:00"), end: at("09:25:00") }]);
    assert!(!d.visits[0].asked, "the thread I was on never asked");
}

#[test]
fn a_thread_that_turns_waiting_while_i_am_on_it_is_not_asked_and_never_waited() {
    let d = morning(
        Stream::default()
            .focus("09:00:00", WEB)
            .agent("09:01:00", WEB, AgentState::Running)
            .agent("09:04:00", WEB, AgentState::Done)
            .focus("09:06:00", API)
            .focus("09:30:00", WEB),
    );
    assert!(!d.visits[0].asked);
    assert!(!d.visits[2].asked, "it finished in front of me: nothing to come back to");
    assert_eq!(d.visits[2].quadrant, Some(Quadrant::Polling));
    assert!(d.waits.is_empty());
}

#[test]
fn asking_twice_before_i_visit_counts_from_the_first_time() {
    let d = morning(
        Stream::default()
            .focus("09:00:00", API)
            .agent("09:01:00", WEB, AgentState::WaitingInput)
            .agent("09:02:00", WEB, AgentState::Running)
            .agent("09:03:00", WEB, AgentState::Done)
            .focus("09:10:00", WEB),
    );
    assert_eq!(d.waits, [Wait { thread: WEB.into(), start: at("09:01:00"), end: at("09:10:00") }]);
}

#[test]
fn seeing_a_thread_ask_and_leaving_it_does_not_make_the_next_visit_asked_again() {
    let d = morning(
        Stream::default()
            .focus("09:00:00", WEB)
            .agent("09:01:00", WEB, AgentState::WaitingInput)
            .focus("09:02:00", API)
            .agent("09:03:00", WEB, AgentState::WaitingInput)
            .focus("09:10:00", WEB),
    );
    assert!(!d.visits[2].asked, "waiting to waiting isn't a new ask");
}

#[test]
fn a_waiting_thread_i_never_visit_waits_until_the_end_of_the_range() {
    let d = morning(Stream::default().focus("09:00:00", API).agent("09:10:00", WEB, AgentState::Done));
    assert_eq!(d.waits, [Wait { thread: WEB.into(), start: at("09:10:00"), end: at("23:59:59") }]);
}

#[test]
fn the_four_quadrants() {
    let d = morning(
        Stream::default()
            .focus("09:00:00", API)
            .agent("09:01:00", WEB, AgentState::Done)
            .agent("09:01:00", "x/x@a", AgentState::Done)
            .focus("09:05:00", WEB) // asked, acted
            .action("09:06:00", WEB, ActionKind::PromptSubmitted)
            .focus("09:10:00", "x/x@a") // asked, not acted
            .focus("09:15:00", API) // not asked, acted
            .action("09:16:00", API, ActionKind::Commit)
            .focus("09:20:00", "y/y@b"), // not asked, not acted
    );
    let q: Vec<_> = d.visits.iter().map(|v| v.quadrant.unwrap()).collect();
    assert_eq!(
        q,
        [Quadrant::Polling, Quadrant::Orchestration, Quadrant::Deferral, Quadrant::SelfDirected, Quadrant::Polling]
    );
}

#[test]
fn an_action_counts_only_inside_the_visit_on_its_own_thread() {
    let d = morning(
        Stream::default()
            .action("08:59:00", WEB, ActionKind::Commit) // before any visit
            .focus("09:00:00", WEB)
            .action("09:01:00", API, ActionKind::PromptSubmitted) // another thread, while I'm on WEB
            .action("09:02:00", WEB, ActionKind::PermissionGranted)
            .action("09:03:00", WEB, ActionKind::PermissionGranted)
            .focus("09:05:00", API)
            .action("09:06:00", WEB, ActionKind::Commit), // after I left WEB
    );
    assert_eq!(d.visits[0].acted, [ActionKind::PermissionGranted]);
    assert!(d.visits[1].acted.is_empty(), "both of its candidate actions fell outside its visit");
}

#[test]
fn a_trigger_in_the_thirty_seconds_before_a_matching_visit_explains_it() {
    let started = |trigger_at: &str, n: Notification| {
        morning(Stream::default().focus("09:00:00", WEB).trigger(trigger_at, n).slack("09:10:30")).visits[1].triggered_by
    };
    assert_eq!(started("09:10:00", Notification::Slack), Some(Notification::Slack), "30 s before is inside the window");
    assert_eq!(started("09:09:59", Notification::Slack), None, "31 s before is outside");
    assert_eq!(started("09:10:20", Notification::Mail), Some(Notification::Mail), "mail matches comms");
    assert_eq!(started("09:10:20", Notification::Calendar), None, "a calendar ping doesn't explain Slack");
    assert_eq!(started("09:10:20", Notification::Other), None, "other names no destination");
    // The ping came after the switch: it explains nothing.
    let late = morning(Stream::default().focus("09:00:00", WEB).slack("09:10:00").trigger("09:10:05", Notification::Slack));
    assert_eq!(late.visits[1].triggered_by, None);
}

#[test]
fn the_most_recent_matching_trigger_wins_and_a_claude_notification_leads_to_a_thread() {
    let d = morning(
        Stream::default()
            .focus("09:00:00", API)
            .trigger("09:10:00", Notification::Mail)
            .trigger("09:10:10", Notification::Slack)
            .trigger("09:10:15", Notification::Calendar)
            .slack("09:10:20")
            .trigger("09:20:00", Notification::Claude)
            .focus("09:20:05", WEB)
            .trigger("09:30:00", Notification::Slack)
            .focus("09:30:05", API),
    );
    assert_eq!(d.visits[1].triggered_by, Some(Notification::Slack));
    assert_eq!(d.visits[2].triggered_by, Some(Notification::Claude));
    assert_eq!(d.visits[3].triggered_by, None, "Slack's ping doesn't lead to a thread");
}

#[test]
fn a_claude_notification_leads_to_the_claude_desktop_app_with_or_without_a_known_session() {
    let desktop = "com.anthropic.claudefordesktop";
    let on_session = Surface {
        app: desktop.into(),
        category: Category::Other,
        r: Some(Ref { ty: RefType::ClaudeSession, id: "3f2b8c1e-1111-4222-8333-444455556666".into() }),
    };
    let d = morning(
        Stream::default()
            .focus("09:00:00", API)
            .trigger("09:10:00", Notification::Claude)
            .app("09:10:05", desktop, Category::Other)
            .focus("09:20:00", API)
            .trigger("09:30:00", Notification::Claude)
            .push("09:30:05", None, Signal::Focus(on_session))
            .focus("09:40:00", API)
            .trigger("09:50:00", Notification::Claude)
            .slack("09:50:05"),
    );
    assert_eq!(d.visits[1].triggered_by, Some(Notification::Claude), "the app, session unknown");
    assert_eq!(d.visits[3].triggered_by, Some(Notification::Claude), "a session on screen");
    assert_eq!(d.visits[5].triggered_by, None, "Claude's ping doesn't explain Slack");
}

#[test]
fn a_triggered_switch_away_from_a_thread_is_an_interruption_of_that_thread() {
    let d = morning(
        Stream::default()
            .focus("09:00:00", WEB)
            .trigger("09:10:00", Notification::Slack)
            .slack("09:10:05")
            .focus("09:12:00", WEB)
            .slack("09:20:00")
            .presence("09:25:00", Presence::Idle)
            .trigger("09:40:00", Notification::Slack)
            .slack("09:40:05"),
    );
    assert_eq!(d.visits[1].interrupted.as_deref(), Some(WEB));
    assert_eq!(d.visits[2].interrupted, None, "coming back isn't triggered");
    assert_eq!(d.visits[3].interrupted, None, "I left the thread myself: not triggered");
    assert_eq!(d.visits[4].interrupted, None, "I wasn't on a thread when it pinged");
}

#[test]
fn under_ten_seconds_without_an_action_is_a_glance() {
    let d = morning(
        Stream::default()
            .focus("09:00:00", WEB)
            .focus("09:00:09", API) // 9 s
            .action("09:00:12", API, ActionKind::Commit)
            .focus("09:00:15", WEB) // 6 s but acted
            .focus("09:00:25", API) // exactly 10 s
            .focus("09:00:40", WEB),
    );
    let g: Vec<_> = d.visits.iter().map(|v| v.glance).collect();
    assert_eq!(g, [true, false, false, false, false]);
}

#[test]
fn concurrency_counts_threads_running_or_waiting_until_they_are_done() {
    let d = morning(
        Stream::default()
            .agent("09:00:00", WEB, AgentState::Running)
            .agent("09:05:00", API, AgentState::Running)
            .agent("09:10:00", WEB, AgentState::WaitingInput)
            .agent("09:20:00", WEB, AgentState::Done)
            .agent("09:20:00", API, AgentState::Done),
    );
    assert_eq!(
        d.concurrency,
        [(at("00:00:00"), 0), (at("09:00:00"), 1), (at("09:05:00"), 2), (at("09:10:00"), 2), (at("09:20:00"), 0)],
        "two changes at the same instant leave one step"
    );
}

#[test]
fn a_visit_crossing_the_start_of_the_range_keeps_its_verdicts_and_shows_only_its_part() {
    let events = Stream::default()
        .focus("08:00:00", API)
        .agent("08:30:00", WEB, AgentState::Done)
        .focus("08:59:57", WEB) // started 3 s before the range, lasts until 09:30
        .action("09:10:00", WEB, ActionKind::PromptSubmitted)
        .focus("09:30:00", API)
        .sorted();
    let d = derive(&events, &Range { from: at("09:00:00"), to: at("10:00:00") });
    let v = &d.visits[0];
    assert_eq!((v.start, v.end, v.seconds), (at("09:00:00"), at("09:30:00"), 1800));
    assert!(v.clipped_start);
    assert!(v.asked, "asked at 08:30, before the range");
    assert_eq!(v.quadrant, Some(Quadrant::Orchestration));
    assert!(!v.glance, "3 s of it are inside, 33 minutes of it happened");
    assert_eq!(d.waits, [], "the wait ended at 08:59:57, before the range");
}

#[test]
fn a_visit_crossing_the_end_of_the_range_is_cut_there() {
    let events = Stream::default().focus("09:50:00", WEB).focus("10:20:00", API).sorted();
    let d = derive(&events, &Range { from: at("09:00:00"), to: at("10:00:00") });
    assert_eq!(d.visits.len(), 1, "the visit that begins after the range isn't in it");
    assert_eq!((d.visits[0].end, d.visits[0].seconds), (at("10:00:00"), 600));
    assert!(!d.visits[0].clipped_start);
}

#[test]
fn a_visit_with_no_end_runs_to_the_end_of_the_range() {
    let events = Stream::default().focus("09:50:00", WEB).sorted();
    let d = derive(&events, &Range { from: at("09:00:00"), to: at("10:00:00") });
    assert_eq!(d.visits[0].end, at("10:00:00"));
}

#[test]
fn a_wait_that_began_before_the_range_and_ends_inside_is_clipped_to_it() {
    let events =
        Stream::default().focus("08:00:00", API).agent("08:30:00", WEB, AgentState::WaitingInput).focus("09:10:00", WEB).sorted();
    let d = derive(&events, &Range { from: at("09:00:00"), to: at("10:00:00") });
    assert_eq!(d.waits, [Wait { thread: WEB.into(), start: at("09:00:00"), end: at("09:10:00") }]);
}

#[test]
fn agents_already_running_when_the_range_begins_start_its_concurrency() {
    let events = Stream::default()
        .agent("08:00:00", WEB, AgentState::Running)
        .agent("08:10:00", API, AgentState::WaitingInput)
        .agent("09:30:00", API, AgentState::Done)
        .sorted();
    let d = derive(&events, &Range { from: at("09:00:00"), to: at("10:00:00") });
    assert_eq!(d.concurrency, [(at("09:00:00"), 2), (at("09:30:00"), 1)]);
}

const A: &str = "11111111-1111-4111-8111-111111111111";
const B: &str = "22222222-2222-4222-8222-222222222222";

fn wait(thread: &str, from: &str, to: &str) -> Wait {
    Wait { thread: thread.into(), start: at(from), end: at(to) }
}

#[test]
fn a_session_that_finished_and_then_ended_stops_waiting_at_the_end() {
    let d = morning(
        Stream::default()
            .focus("09:00:00", API)
            .session("09:01:00", WEB, A, AgentState::Done)
            .session("09:10:00", WEB, A, AgentState::Ended)
            .focus("09:30:00", WEB),
    );
    assert_eq!(d.waits, [wait(WEB, "09:01:00", "09:10:00")]);
    assert!(!d.visits[1].asked, "nothing is waiting any more when I get there");
    assert_eq!(d.visits[1].quadrant, Some(Quadrant::Polling));
}

#[test]
fn an_ended_session_nobody_visits_stops_waiting_at_the_end_not_at_the_end_of_the_range() {
    let d = morning(Stream::default().focus("09:00:00", API).session("09:01:00", WEB, A, AgentState::Done).session("09:10:00", WEB, A, AgentState::Ended));
    assert_eq!(d.waits, [wait(WEB, "09:01:00", "09:10:00")]);
}

#[test]
fn a_thread_is_asked_when_any_of_its_sessions_waits_and_counts_once_for_concurrency() {
    let d = derive(
        &Stream::default()
            .focus("09:00:00", API)
            .session("09:01:00", WEB, A, AgentState::Running)
            .session("09:02:00", WEB, B, AgentState::Running)
            .session("09:05:00", WEB, B, AgentState::WaitingInput) // A still runs
            .focus("09:10:00", WEB)
            .sorted(),
        &Range { from: at("00:00:00"), to: at("10:00:00") },
    );
    assert!(d.visits[1].asked);
    assert_eq!(d.waits, [wait(WEB, "09:05:00", "09:10:00")]);
    assert_eq!(
        d.concurrency,
        [(at("00:00:00"), 0), (at("09:01:00"), 1), (at("09:02:00"), 1), (at("09:05:00"), 1)],
        "two live sessions on one thread are one thread"
    );
}

#[test]
fn a_running_session_does_not_hide_a_waiting_one_and_does_not_end_the_wait() {
    // Per-thread "latest state wins" would read the later `running` and drop the ask.
    let d = morning(
        Stream::default()
            .focus("09:00:00", API)
            .session("09:01:00", WEB, A, AgentState::WaitingPermission)
            .session("09:02:00", WEB, B, AgentState::Running)
            .focus("09:10:00", WEB),
    );
    assert!(d.visits[1].asked);
    assert_eq!(d.waits, [wait(WEB, "09:01:00", "09:10:00")]);
}

#[test]
fn the_wait_goes_on_while_another_session_of_the_thread_is_still_unvisited() {
    let d = morning(
        Stream::default()
            .focus("09:00:00", API)
            .session("09:01:00", WEB, A, AgentState::Done)
            .session("09:05:00", WEB, B, AgentState::WaitingInput)
            .session("09:10:00", WEB, A, AgentState::Ended) // B is still waiting
            .session("09:20:00", WEB, B, AgentState::Ended)
            .focus("09:30:00", WEB),
    );
    assert_eq!(d.waits, [wait(WEB, "09:01:00", "09:20:00")]);
}

#[test]
fn ended_removes_the_session_from_concurrency_at_that_moment() {
    let d = morning(
        Stream::default()
            .session("09:00:00", WEB, A, AgentState::Running)
            .session("09:01:00", WEB, B, AgentState::Running)
            .session("09:10:00", WEB, A, AgentState::Ended)
            .session("09:20:00", WEB, B, AgentState::Ended),
    );
    let counts: Vec<u32> = d.concurrency.iter().map(|c| c.1).collect();
    assert_eq!(counts, [0, 1, 1, 1, 0], "the thread stays live until its last session ends");
    assert_eq!(d.concurrency.last().unwrap().0, at("09:20:00"));
}

#[test]
fn ending_a_session_that_never_started_changes_nothing() {
    let d = morning(Stream::default().session("09:00:00", WEB, A, AgentState::Ended));
    assert_eq!(d.concurrency, [(at("00:00:00"), 0)]);
    assert!(d.waits.is_empty());
}

#[test]
fn a_silent_session_ends_twelve_hours_after_its_last_event() {
    let events = Stream::default()
        .focus("08:00:00", API)
        .session("08:30:00", WEB, A, AgentState::Running)
        .session("09:00:00", WEB, A, AgentState::Done)
        .sorted();
    let d = derive(&events, &Range { from: at("00:00:00"), to: at("23:59:59") });
    assert_eq!(d.waits, [wait(WEB, "09:00:00", "21:00:00")]);
    assert_eq!(d.concurrency.last(), Some(&(at("21:00:00"), 0)));
    assert_eq!(STALE_AFTER, Duration::hours(12));
}

#[test]
fn an_event_of_any_kind_carrying_the_session_keeps_it_alive() {
    let events = Stream::default()
        .focus("08:00:00", API)
        .session("09:00:00", WEB, A, AgentState::Done)
        .session_action("20:00:00", WEB, A, ActionKind::PromptSubmitted)
        .sorted();
    let d = derive(&events, &Range { from: at("00:00:00"), to: at("23:59:59") });
    assert_eq!(d.waits, [wait(WEB, "09:00:00", "23:59:59")], "its last event was 20:00: stale only at 08:00 tomorrow");
}

#[test]
fn staleness_counts_from_the_last_event_of_that_session_only() {
    // B's events at 20:00 don't keep A alive: A goes stale at 21:00 and the thread stays live on B.
    let events = Stream::default().session("09:00:00", WEB, A, AgentState::Running).session("20:00:00", API, B, AgentState::Running).sorted();
    let d = derive(&events, &Range { from: at("00:00:00"), to: at("23:59:59") });
    assert_eq!(
        d.concurrency,
        [(at("00:00:00"), 0), (at("09:00:00"), 1), (at("20:00:00"), 2), (at("21:00:00"), 1)]
    );
}

#[test]
fn waiting_pauses_across_a_gap_where_i_am_not_at_the_machine_and_resumes() {
    for away in [Presence::Idle, Presence::Locked, Presence::Asleep, Presence::Paused] {
        let d = morning(
            Stream::default()
                .focus("09:00:00", API)
                .session("09:01:00", WEB, A, AgentState::Done)
                .presence("09:10:00", away)
                .presence("09:40:00", Presence::Active)
                .focus("09:45:00", WEB),
        );
        assert_eq!(d.waits, [wait(WEB, "09:01:00", "09:10:00"), wait(WEB, "09:40:00", "09:45:00")], "{away:?}");
        assert!(d.visits.iter().any(|v| v.asked), "being away doesn't undo the ask: {away:?}");
    }
}

#[test]
fn a_thread_that_asked_while_i_was_away_waits_only_from_when_i_am_back() {
    let d = morning(
        Stream::default()
            .focus("09:00:00", API)
            .presence("09:05:00", Presence::Locked)
            .session("09:10:00", WEB, A, AgentState::Done)
            .presence("09:30:00", Presence::Active)
            .focus("09:31:00", WEB),
    );
    assert_eq!(d.waits, [wait(WEB, "09:30:00", "09:31:00")]);
}

#[test]
fn a_wait_wholly_inside_a_gap_away_is_nothing() {
    let d = morning(
        Stream::default()
            .focus("09:00:00", API)
            .presence("09:05:00", Presence::Idle)
            .session("09:10:00", WEB, A, AgentState::Done)
            .session("09:20:00", WEB, A, AgentState::Ended),
    );
    assert!(d.waits.is_empty());
}
