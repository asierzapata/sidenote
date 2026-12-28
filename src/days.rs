//! Days: what happened on a day, what is due on it, what comes back from snooze, and the
//! month grid that marks which days have either. Days are local days in my timezone.

use std::collections::BTreeMap;

use chrono::NaiveDate;
use chrono_tz::Tz;
use rusqlite::{Connection, params};
use serde::Serialize;
use serde_json::Value;

use crate::entries::{Action, Author, Entry, Event, SELECT, author_from, stored_from_row, with_label};
use crate::error::ApiError;
use crate::settings::{self, Clock};

/// One line of a day: an event, or a burst of edits by one author on one entry folded
/// together. Events on margin notes show on the entry they belong to.
#[derive(Debug, Serialize)]
pub struct Happened {
    pub entry_id: i64,
    /// The entry's title now.
    pub title: String,
    /// The entry was deleted since, so there is nothing to open.
    pub deleted: bool,
    /// The event was on one of my margin notes on the entry.
    pub on_note: bool,
    pub actor: Author,
    pub action: Action,
    /// The last event's time.
    pub at: String,
    /// Oldest first; more than one when edits were folded.
    pub events: Vec<Event>,
}

#[derive(Debug, Serialize)]
pub struct Returning {
    /// When the snooze ends.
    pub at: String,
    pub entry: Entry,
}

#[derive(Debug, Serialize)]
pub struct Day {
    pub date: String,
    /// In order of time.
    pub happened: Vec<Happened>,
    /// Entries due that day, open ones first.
    pub due: Vec<Entry>,
    /// Snoozes that end that day and haven't yet: one that has ended is already in that
    /// day's feed.
    pub returning: Vec<Returning>,
}

/// A day, or only what carries `label`.
pub fn day(conn: &Connection, now: &str, clock: Clock, date: NaiveDate, label: Option<&str>) -> Result<Day, ApiError> {
    let (start, end) = settings::bounds(date, clock.tz);
    let day = date.format("%Y-%m-%d").to_string();

    let mut stmt = conn.prepare(&format!(
        "SELECT v.id, v.entry_id, v.actor_kind, v.agent_id, a.name, a.color, a.description, v.action, v.before, v.after, v.at,
                t.id, t.title, t.deleted_at IS NOT NULL, e.parent_id IS NOT NULL
         FROM entry_events v
         JOIN entries e ON e.id = v.entry_id
         JOIN entries t ON t.id = COALESCE(e.parent_id, e.id)
         LEFT JOIN agents a ON a.id = v.agent_id
         WHERE v.at >= ?1 AND v.at < ?2 AND {}
         ORDER BY v.at, v.id",
        with_label("t.id", 3)
    ))?;
    let json = |text: Option<String>| text.and_then(|t| serde_json::from_str::<Value>(&t).ok());
    let rows = stmt.query_map(params![start, end, label], |row| {
        let event = Event {
            id: row.get(0)?,
            entry_id: row.get(1)?,
            actor: author_from(&row.get::<_, String>(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?),
            action: Action::parse(&row.get::<_, String>(7)?)?,
            before: json(row.get(8)?),
            after: json(row.get(9)?),
            at: row.get(10)?,
        };
        Ok(Happened {
            entry_id: row.get(11)?,
            title: row.get(12)?,
            deleted: row.get(13)?,
            on_note: row.get(14)?,
            actor: event.actor.clone(),
            action: event.action,
            at: event.at.clone(),
            events: vec![event],
        })
    })?;

    let mut happened: Vec<Happened> = Vec::new();
    for row in rows {
        let row = row?;
        match happened.last_mut() {
            Some(last) if folds(&last.line(), &row.line()) => {
                last.at = row.at;
                last.events.extend(row.events);
            }
            _ => happened.push(row),
        }
    }

    let mut stmt = conn.prepare(&format!(
        "{SELECT} WHERE e.deleted_at IS NULL AND e.parent_id IS NULL AND e.later_at IS NULL AND e.due_on = ?1 AND {}
         ORDER BY e.done_at IS NOT NULL, e.id",
        with_label("e.id", 2)
    ))?;
    let due = stmt.query_map(params![day, label], stored_from_row)?.map(|r| r.map(|s| s.view(now, clock))).collect::<Result<_, _>>()?;

    let mut returning = Vec::new();
    let mut stmt = conn.prepare(&format!(
        "{SELECT} WHERE e.deleted_at IS NULL AND e.snoozed_until >= ?1 AND e.snoozed_until < ?2
           AND e.snoozed_until > ?3 AND {}
         ORDER BY e.snoozed_until, e.id",
        with_label("e.id", 4)
    ))?;
    for stored in stmt.query_map(params![start, end, now, label], stored_from_row)? {
        let stored = stored?;
        let at = stored.snoozed_until().unwrap_or_default().to_string();
        returning.push(Returning { at, entry: stored.view(now, clock) });
    }

    Ok(Day { date: day, happened, due, returning })
}

/// What decides whether two events read as one row: the day and the calendar fold alike.
struct Line<'a> {
    entry_id: i64,
    on_note: bool,
    actor: &'a Author,
    action: Action,
}

impl Happened {
    fn line(&self) -> Line<'_> {
        Line { entry_id: self.entry_id, on_note: self.on_note, actor: &self.actor, action: self.action }
    }
}

/// Back-to-back edits by the same author to the same entry read as one change.
fn folds(last: &Line, next: &Line) -> bool {
    last.action == Action::Edited
        && next.action == Action::Edited
        && !last.on_note
        && !next.on_note
        && last.entry_id == next.entry_id
        && last.actor == next.actor
}

#[derive(Debug, Default, Serialize)]
pub struct Mark {
    /// How many rows that day's Happened has: events, with edits in a row folded.
    pub happened: u32,
    /// Who wrote or changed something that day, in order of their first change.
    pub actors: Vec<Author>,
    /// Something not done yet is due, or a snooze ends, that day.
    pub ahead: bool,
}

/// The days of a month that have something, keyed by `2026-12-03`.
/// Marks for every day of a month, or only for what carries `label`.
pub fn calendar(
    conn: &Connection,
    now: &str,
    tz: Tz,
    first: NaiveDate,
    label: Option<&str>,
) -> Result<BTreeMap<String, Mark>, ApiError> {
    let next = first.checked_add_months(chrono::Months::new(1)).ok_or_else(|| ApiError::BadRequest("month out of range".into()))?;
    let (start, _) = settings::bounds(first, tz);
    let (end, _) = settings::bounds(next, tz);
    let key = |d: NaiveDate| d.format("%Y-%m-%d").to_string();
    let mut days: BTreeMap<String, Mark> = BTreeMap::new();

    let mut stmt = conn.prepare(&format!(
        "SELECT v.at, COALESCE(e.parent_id, e.id), e.parent_id IS NOT NULL, v.actor_kind, v.agent_id, a.name, a.color, a.description, v.action
         FROM entry_events v
         JOIN entries e ON e.id = v.entry_id
         LEFT JOIN agents a ON a.id = v.agent_id
         WHERE v.at >= ?1 AND v.at < ?2 AND {}
         ORDER BY v.at, v.id",
        with_label("COALESCE(e.parent_id, e.id)", 3)
    ))?;
    let rows = stmt.query_map(params![start, end, label], |row| {
        let actor = author_from(&row.get::<_, String>(3)?, row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?);
        Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?, row.get::<_, bool>(2)?, actor, Action::parse(&row.get::<_, String>(8)?)?))
    })?;
    // The last row of each day so far, to fold edits the way the day itself does.
    let mut last: BTreeMap<String, (i64, bool, Author, Action)> = BTreeMap::new();
    for row in rows {
        let (at, entry_id, on_note, actor, action) = row?;
        let day = key(settings::local_date(&at, tz));
        let next = Line { entry_id, on_note, actor: &actor, action };
        let folded = last.get(&day).is_some_and(|(id, note, who, act)| {
            folds(&Line { entry_id: *id, on_note: *note, actor: who, action: *act }, &next)
        });
        let mark = days.entry(day.clone()).or_default();
        if !folded {
            mark.happened += 1;
        }
        if !mark.actors.contains(&actor) {
            mark.actors.push(actor.clone());
        }
        last.insert(day, (entry_id, on_note, actor, action));
    }

    let mut stmt = conn.prepare(&format!(
        "SELECT e.due_on FROM entries e WHERE e.deleted_at IS NULL AND e.parent_id IS NULL
           AND e.done_at IS NULL AND e.later_at IS NULL AND e.due_on >= ?1 AND e.due_on < ?2 AND {}",
        with_label("e.id", 3)
    ))?;
    for due in stmt.query_map(params![key(first), key(next), label], |row| row.get::<_, String>(0))? {
        days.entry(due?).or_default().ahead = true;
    }

    let mut stmt = conn.prepare(&format!(
        "SELECT e.snoozed_until FROM entries e WHERE e.deleted_at IS NULL AND e.snoozed_until > ?1
           AND e.snoozed_until >= ?2 AND e.snoozed_until < ?3 AND {}",
        with_label("e.id", 4)
    ))?;
    for until in stmt.query_map(params![now, start, end, label], |row| row.get::<_, String>(0))? {
        days.entry(key(settings::local_date(&until?, tz))).or_default().ahead = true;
    }
    Ok(days)
}
