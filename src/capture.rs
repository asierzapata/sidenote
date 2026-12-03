//! The capture grammar: one line of text becomes an entry. Parsed here, on the server, so
//! the web app, the `sn` command and anything later behave the same.
//!
//! | Text                               | Meaning                          |
//! |------------------------------------|----------------------------------|
//! | `[] call Lena`                     | a task; without `[]` it's a note |
//! | `! …` at the start                 | asks for attention (`normal`)    |
//! | `#work` anywhere                   | a label                          |
//! | `… today`, `tomorrow`, `fri`, `2026-12-10` at the end | due date, in my timezone |
//!
//! Lines after the first are the body.

use chrono::{Datelike, Days, NaiveDate, Weekday};
use serde::Serialize;

use crate::entries::{Kind, Level};

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum TokenKind {
    Task,
    Attention,
    Label,
    Due,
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
    pub attention: Level,
    pub tokens: Vec<Token>,
}

pub fn parse(text: &str, today: NaiveDate) -> Parsed {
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

    // A due word only counts at the end, and never as the whole title.
    let mut due_on = None;
    if words.len() > 1 {
        if let Some(day) = due(words[words.len() - 1], today) {
            tokens.push(Token { kind: TokenKind::Due, text: words.pop().unwrap().to_string() });
            due_on = Some(day.format("%Y-%m-%d").to_string());
        }
    }

    labels.sort();
    Parsed { kind, title: words.join(" "), body: body.trim().to_string(), labels, due_on, attention, tokens }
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

#[cfg(test)]
mod tests {
    use super::*;

    // A Thursday.
    fn today() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, 3).unwrap()
    }

    #[test]
    fn a_plain_line_is_a_note() {
        let p = parse("Idea for the brief", today());
        assert_eq!((p.kind, p.title.as_str(), p.attention), (Kind::Note, "Idea for the brief", Level::None));
        assert!(p.tokens.is_empty());
    }

    #[test]
    fn brackets_and_bang_in_either_order() {
        for text in ["! [] call Lena", "[] ! call Lena", "[]call Lena !"] {
            let p = parse(text, today());
            assert_eq!(p.kind, Kind::Task, "{text}");
        }
        assert_eq!(parse("! [] call Lena", today()).attention, Level::Normal);
        assert_eq!(parse("[]call Lena !", today()).attention, Level::None, "! only counts at the start");
    }

    #[test]
    fn labels_anywhere_leave_the_title() {
        let p = parse("[] review #Work PR #work #home", today());
        assert_eq!(p.title, "review PR");
        assert_eq!(p.labels, ["home", "work"]);
        assert_eq!(parse("issue #42 again #", today()).title, "issue again #", "a bare # stays");
    }

    #[test]
    fn due_words_resolve_from_today() {
        let due = |text: &str| parse(text, today()).due_on;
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
    fn later_lines_are_the_body() {
        let p = parse("[] book flights fri\nLeave after 18:00\nAisle seat", today());
        assert_eq!(p.title, "book flights");
        assert_eq!(p.body, "Leave after 18:00\nAisle seat");
    }
}
