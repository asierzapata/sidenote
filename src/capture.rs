//! The capture grammar: one line of text becomes an entry. Parsed here, on the server, so
//! the web app, the `sn` command and anything later behave the same.
//!
//! | Text                               | Meaning                          |
//! |------------------------------------|----------------------------------|
//! | `[] call Lena`                     | a task; without `[]` it's a note |
//! | `! …` at the start, or `… !` at the end | asks for attention (`normal`) |
//! | `#work` anywhere                   | a label                          |
//! | `… today`, `tomorrow`, `fri`, `2026-12-10` at the end | due date, in my timezone |
//! | `[] … later` at the end           | puts the task in Later, unless it has `!` |
//! | `… today 6pm`, `tomorrow 9am`, `fri 14:30`, `2026-12-10 09:00`, `at 18:00`, `in 2h` | reminder at that time |
//!
//! Lines after the first are the body.

use chrono::{DateTime, Datelike, Days, Duration, NaiveDate, TimeZone, Utc, Weekday};
use chrono_tz::Tz;
use serde::Serialize;

use crate::db::stamp;
use crate::entries::{Kind, Level};
use crate::settings::DayHours;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum TokenKind {
    Task,
    Attention,
    Label,
    Due,
    Remind,
    Later,
}

/// A piece of the text the grammar consumed, so the web app can show it as a chip and
/// remove it from the text when the chip is removed.
#[derive(Debug, Serialize, PartialEq)]
pub struct Token {
    pub kind: TokenKind,
    pub text: String,
}

#[derive(Debug, Serialize)]
pub struct Parsed {
    pub kind: Kind,
    pub title: String,
    pub body: String,
    pub labels: Vec<String>,
    pub due_on: Option<String>,
    pub remind_at: Option<String>,
    pub later: bool,
    pub attention: Level,
    pub tokens: Vec<Token>,
}

pub fn parse(text: &str, now: DateTime<Utc>, tz: Tz, hours: DayHours) -> Parsed {
    let today = now.with_timezone(&tz).date_naive();
    let (first, body) = text.split_once('\n').unwrap_or((text, ""));
    let mut rest = first.trim();
    let mut kind = Kind::Note;
    let mut attention = Level::None;
    let mut tokens = Vec::new();

    // `[]` and `!` in either order at the start.
    loop {
        if let Some(after) = rest.strip_prefix("[]").filter(|_| kind == Kind::Note) {
            kind = Kind::Task;
            tokens.push(Token { kind: TokenKind::Task, text: "[]".into() });
            rest = after.trim_start();
        } else if let Some(after) = rest.strip_prefix('!').filter(|_| attention == Level::None) {
            attention = Level::Normal;
            tokens.push(Token { kind: TokenKind::Attention, text: "!".into() });
            rest = after.trim_start();
        } else {
            break;
        }
    }

    let mut words: Vec<&str> = Vec::new();
    let mut labels: Vec<String> = Vec::new();
    for word in rest.split_whitespace() {
        match label(word) {
            Some(name) => {
                tokens.push(Token { kind: TokenKind::Label, text: word.to_string() });
                if !labels.contains(&name) {
                    labels.push(name);
                }
            }
            None => words.push(word),
        }
    }

    // `!` as its own last word, before or after the date. `Happy birthday!` is just a title.
    let mut trailing_bang = |words: &mut Vec<&str>, tokens: &mut Vec<Token>| {
        if words.len() > 1 && words.last() == Some(&"!") {
            words.pop();
            if attention == Level::None {
                attention = Level::Normal;
                tokens.push(Token { kind: TokenKind::Attention, text: "!".into() });
            }
        }
    };
    trailing_bang(&mut words, &mut tokens);

    // Check trailing reminder expressions before date-only due expressions.
    // Never consume the entire title.
    let mut remind_at = None;
    let mut due_on = None;
    let mut later = false;
    if let Some((at, consumed)) = parse_trailing_remind(&words, now, today, tz, hours) {
        let start = words.len() - consumed;
        let token_text = words[start..].join(" ");
        words.truncate(start);
        tokens.push(Token { kind: TokenKind::Remind, text: token_text });
        remind_at = Some(at);
    } else if words.len() > 1 {
        if let Some(day) = due(words[words.len() - 1], today) {
            tokens.push(Token { kind: TokenKind::Due, text: words.pop().unwrap().to_string() });
            due_on = Some(day.format("%Y-%m-%d").to_string());
        } else if kind == Kind::Task
            && words[words.len() - 1].eq_ignore_ascii_case("later")
            // `!` asks for me now, so with it "later" is just a word.
            && words[words.len() - 2] != "!"
            && !tokens.iter().any(|t| t.kind == TokenKind::Attention)
        {
            tokens.push(Token { kind: TokenKind::Later, text: words.pop().unwrap().to_string() });
            later = true;
        }
    }

    trailing_bang(&mut words, &mut tokens);

    labels.sort();
    Parsed { kind, title: words.join(" "), body: body.trim().to_string(), labels, due_on, remind_at, later, attention, tokens }
}

fn label(word: &str) -> Option<String> {
    let name = word.strip_prefix('#')?.to_lowercase();
    let ok = !name.is_empty()
        && name.len() <= 32
        && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_');
    ok.then_some(name)
}

/// `today`, `tomorrow`, a weekday (the next one, today included), or an ISO day.
fn due(word: &str, today: NaiveDate) -> Option<NaiveDate> {
    let word = word.to_lowercase();
    match word.as_str() {
        "today" => return Some(today),
        "tomorrow" => return today.checked_add_days(Days::new(1)),
        _ => {}
    }
    if let Ok(day) = NaiveDate::parse_from_str(&word, "%Y-%m-%d") {
        return Some(day);
    }
    let weekday = match word.as_str() {
        "mon" | "monday" => Weekday::Mon,
        "tue" | "tues" | "tuesday" => Weekday::Tue,
        "wed" | "wednesday" => Weekday::Wed,
        "thu" | "thurs" | "thursday" => Weekday::Thu,
        "fri" | "friday" => Weekday::Fri,
        "sat" | "saturday" => Weekday::Sat,
        "sun" | "sunday" => Weekday::Sun,
        _ => return None,
    };
    let ahead = (7 + weekday.num_days_from_monday() - today.weekday().num_days_from_monday()) % 7;
    today.checked_add_days(Days::new(ahead.into()))
}

/// Parses a trailing time expression into `(utc_rfc3339, words_consumed)`.
/// Always leaves at least one word for the title.
fn parse_trailing_remind(
    words: &[&str],
    now: DateTime<Utc>,
    today: NaiveDate,
    tz: Tz,
    hours: DayHours,
) -> Option<(String, usize)> {
    let len = words.len();

    // `<day> at <time>` (3 words, leaving >= 1 title word)
    if len > 3 && words[len - 2].eq_ignore_ascii_case("at") {
        if let (Some(day), Some((h, m))) = (due(words[len - 3], today), parse_time(words[len - 1], hours)) {
            return Some((local_datetime_utc(day, h, m, tz), 3));
        }
    }

    if len > 2 {
        let w1 = words[len - 2];
        let w2 = words[len - 1];

        // `in <duration>` (e.g. `in 2h`, `in 30m`, `in 1h30m`, `in 1d`)
        if w1.eq_ignore_ascii_case("in") {
            if let Some(dur) = parse_duration(w2) {
                return Some((stamp(now + dur), 2));
            }
        }

        // `at <time>` (today in owner tz, or tomorrow if already past)
        if w1.eq_ignore_ascii_case("at") {
            if let Some((h, m)) = parse_time(w2, hours) {
                let candidate = local_datetime_dt(today, h, m, tz);
                let target = if candidate <= now {
                    today.checked_add_days(Days::new(1)).map(|d| local_datetime_dt(d, h, m, tz)).unwrap_or(candidate)
                } else {
                    candidate
                };
                return Some((stamp(target), 2));
            }
        }

        // `<day> <time>` (e.g. `today 6pm`, `tomorrow 9am`, `fri 14:30`, `2026-12-10 09:00`)
        if let (Some(day), Some((h, m))) = (due(w1, today), parse_time(w2, hours)) {
            return Some((local_datetime_utc(day, h, m, tz), 2));
        }
    }

    None
}

/// Parses `14:30`, `09:00`, `6pm`, `9am`, `6:30pm`, `morning`, `evening`.
fn parse_time(word: &str, hours: DayHours) -> Option<(u32, u32)> {
    let w = word.to_ascii_lowercase();
    match w.as_str() {
        "morning" => return Some((hours.morning, 0)),
        "evening" => return Some((hours.evening, 0)),
        _ => {}
    }
    if let Some(rest) = w.strip_suffix("am").or_else(|| w.strip_suffix("pm")) {
        let is_pm = w.ends_with("pm");
        let (h_str, m_str) = match rest.split_once(':') {
            Some((h, m)) => (h, m),
            None => (rest, "0"),
        };
        if h_str.is_empty() || m_str.is_empty() || (rest.contains(':') && m_str.len() != 2) {
            return None;
        }
        let h: u32 = h_str.parse().ok()?;
        let m: u32 = m_str.parse().ok()?;
        if !(1..=12).contains(&h) || m > 59 {
            return None;
        }
        let hour24 = match (h, is_pm) {
            (12, false) => 0,
            (12, true) => 12,
            (h, false) => h,
            (h, true) => h + 12,
        };
        return Some((hour24, m));
    }
    if let Some((h_str, m_str)) = w.split_once(':') {
        if h_str.is_empty() || m_str.len() != 2 {
            return None;
        }
        let h: u32 = h_str.parse().ok()?;
        let m: u32 = m_str.parse().ok()?;
        if h <= 23 && m <= 59 {
            return Some((h, m));
        }
    }
    None
}

/// Parses relative durations like `30m`, `2h`, `1h30m`, `1d`.
fn parse_duration(word: &str) -> Option<Duration> {
    let w = word.to_ascii_lowercase();
    if let Some((h_part, m_part)) = w.split_once('h') {
        let h: i64 = h_part.parse().ok()?;
        if h <= 0 || h > 24 * 365 {
            return None;
        }
        if m_part.is_empty() || m_part == "r" || m_part == "rs" {
            return Some(Duration::hours(h));
        }
        let m_str = m_part.strip_suffix("mins").or_else(|| m_part.strip_suffix("min")).or_else(|| m_part.strip_suffix('m'))?;
        let m: i64 = m_str.parse().ok()?;
        if (0..60).contains(&m) {
            return Some(Duration::hours(h) + Duration::minutes(m));
        }
        return None;
    }
    if let Some(m_str) = w.strip_suffix("mins").or_else(|| w.strip_suffix("min")).or_else(|| w.strip_suffix('m')) {
        let m: i64 = m_str.parse().ok()?;
        if m > 0 && m <= 60 * 24 * 365 {
            return Some(Duration::minutes(m));
        }
    }
    if let Some(d_str) = w.strip_suffix('d') {
        let d: i64 = d_str.parse().ok()?;
        if d > 0 && d <= 365 {
            return Some(Duration::days(d));
        }
    }
    None
}

fn local_datetime_dt(date: NaiveDate, hour: u32, min: u32, tz: Tz) -> DateTime<Utc> {
    let local = date.and_hms_opt(hour, min, 0).expect("valid hour and minute");
    let at = tz
        .from_local_datetime(&local)
        .earliest()
        .or_else(|| tz.from_local_datetime(&(local + Duration::hours(1))).earliest())
        .expect("a day has a valid local datetime");
    at.to_utc()
}

fn local_datetime_utc(date: NaiveDate, hour: u32, min: u32, tz: Tz) -> String {
    stamp(local_datetime_dt(date, hour, min, tz))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Thursday 2026-12-03 09:00:00Z.
    fn now() -> DateTime<Utc> {
        DateTime::parse_from_rfc3339("2026-12-03T09:00:00Z").unwrap().to_utc()
    }

    fn parse_utc(text: &str) -> Parsed {
        parse(text, now(), Tz::UTC, DayHours::default())
    }

    #[test]
    fn a_plain_line_is_a_note() {
        let p = parse_utc("Idea for the brief");
        assert_eq!((p.kind, p.title.as_str(), p.attention), (Kind::Note, "Idea for the brief", Level::None));
        assert!(p.tokens.is_empty());
        assert_eq!(p.remind_at, None);
    }

    #[test]
    fn brackets_and_bang_in_either_order() {
        for text in ["! [] call Lena", "[] ! call Lena", "[]call Lena !"] {
            let p = parse_utc(text);
            assert_eq!(p.kind, Kind::Task, "{text}");
        }
        assert_eq!(parse_utc("! [] call Lena").attention, Level::Normal);
        assert_eq!(parse_utc("Happy birthday!").attention, Level::None, "only as its own word");
        assert_eq!(parse_utc("!").title, "", "a leading ! alone has no title");
        for text in ["[]call Lena !", "[] call Lena fri !", "[] call Lena ! fri", "! [] call Lena !", "[] call Lena ! #work"] {
            let p = parse_utc(text);
            assert_eq!((p.title.as_str(), p.attention), ("call Lena", Level::Normal), "{text}");
            assert_eq!(p.tokens.iter().filter(|t| t.kind == TokenKind::Attention).count(), 1, "{text}");
        }
    }

    #[test]
    fn labels_anywhere_leave_the_title() {
        let p = parse_utc("[] review #Work PR #work #home");
        assert_eq!(p.title, "review PR");
        assert_eq!(p.labels, ["home", "work"]);
        assert_eq!(parse_utc("issue #42 again #").title, "issue again #", "a bare # stays");
    }

    #[test]
    fn due_words_resolve_from_today() {
        let due = |text: &str| parse_utc(text).due_on;
        assert_eq!(due("call Lena today").as_deref(), Some("2026-12-03"));
        assert_eq!(due("call Lena tomorrow").as_deref(), Some("2026-12-04"));
        assert_eq!(due("call Lena fri").as_deref(), Some("2026-12-04"));
        assert_eq!(due("call Lena thu").as_deref(), Some("2026-12-03"), "today's weekday is today");
        assert_eq!(due("call Lena Monday").as_deref(), Some("2026-12-07"));
        assert_eq!(due("call Lena 2026-12-10").as_deref(), Some("2026-12-10"));
        assert_eq!(due("friday"), None, "never the whole title");
        assert_eq!(due("fri call Lena"), None, "only at the end");
    }

    #[test]
    fn later_as_the_last_word_puts_a_task_aside() {
        let p = parse_utc("[] learning harness Later #learning");
        assert_eq!((p.title.as_str(), p.later), ("learning harness", true));
        assert!(p.tokens.contains(&Token { kind: TokenKind::Later, text: "Later".into() }));

        for (text, title) in [
            ("read this later", "read this later"),
            ("[] later", "later"),
            ("[] later call Lena", "later call Lena"),
            ("[] call Lena later fri", "call Lena later"),
            ("! [] call Lena later", "call Lena later"),
            ("[] call Lena later !", "call Lena later"),
            ("[] call Lena ! later", "call Lena ! later"),
        ] {
            let p = parse_utc(text);
            assert_eq!((p.title.as_str(), p.later), (title, false), "{text}");
        }
    }

    #[test]
    fn later_lines_are_the_body() {
        let p = parse_utc("[] book flights fri\nLeave after 18:00\nAisle seat");
        assert_eq!(p.title, "book flights");
        assert_eq!(p.body, "Leave after 18:00\nAisle seat");
    }

    #[test]
    fn trailing_time_expressions_resolve_to_remind_at() {
        let madrid: Tz = "Europe/Madrid".parse().unwrap(); // UTC+1 in Dec
        let p = parse("call Lena today 6pm", now(), madrid, DayHours::default());
        assert_eq!(p.title, "call Lena");
        assert_eq!(p.due_on, None);
        assert_eq!(p.remind_at.as_deref(), Some("2026-12-03T17:00:00.000Z"));
        assert!(p.tokens.contains(&Token { kind: TokenKind::Remind, text: "today 6pm".into() }));

        let p = parse("[] check deploy tomorrow 9am", now(), madrid, DayHours::default());
        assert_eq!(p.title, "check deploy");
        assert_eq!(p.remind_at.as_deref(), Some("2026-12-04T08:00:00.000Z"));

        let p = parse("sync with Lena fri 14:30", now(), Tz::UTC, DayHours::default());
        assert_eq!(p.title, "sync with Lena");
        assert_eq!(p.remind_at.as_deref(), Some("2026-12-04T14:30:00.000Z"));

        let p = parse("submit form 2026-12-10 09:00", now(), Tz::UTC, DayHours::default());
        assert_eq!(p.title, "submit form");
        assert_eq!(p.remind_at.as_deref(), Some("2026-12-10T09:00:00.000Z"));

        let p = parse("take medicine at 18:00", now(), Tz::UTC, DayHours::default());
        assert_eq!(p.title, "take medicine");
        assert_eq!(p.remind_at.as_deref(), Some("2026-12-03T18:00:00.000Z"));

        // Past time today rolls to tomorrow.
        let p = parse("morning standup at 08:00", now(), Tz::UTC, DayHours::default());
        assert_eq!(p.title, "morning standup");
        assert_eq!(p.remind_at.as_deref(), Some("2026-12-04T08:00:00.000Z"));

        let p = parse("check build in 2h", now(), Tz::UTC, DayHours::default());
        assert_eq!(p.title, "check build");
        assert_eq!(p.remind_at.as_deref(), Some("2026-12-03T11:00:00.000Z"));

        // Never consume the entire title.
        let p = parse("tomorrow 9am", now(), Tz::UTC, DayHours::default());
        assert_eq!(p.remind_at, None);
    }
}
