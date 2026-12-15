//! Entries, the one thing Sidenote keeps, and their history.
//!
//! Every change to an existing entry goes through `write`: it loads the entry, lets the
//! caller compute the new state, applies the attention rules, and saves the row, its
//! labels and one history event in the same transaction. New entries go through `insert`.
//! Nothing else writes `entries`, `entry_labels` or `entry_events`.

use chrono::{DateTime, Datelike, NaiveDate, Timelike};
use rusqlite::{Connection, OptionalExtension, Row, Transaction, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::auth::Actor;
use crate::db::stamp;
use crate::error::ApiError;
use crate::push::PushPayload;
use crate::settings::{self, Clock};

/// The local hour a task starts asking on its due day, like the "tomorrow morning" snooze.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Writer {
    Owner,
    Agent(i64),
    System,
}

impl From<Actor> for Writer {
    fn from(actor: Actor) -> Self {
        match actor {
            Actor::Owner | Actor::DeviceKey { .. } => Writer::Owner,
            Actor::Agent(id) => Writer::Agent(id),
        }
    }
}

impl Writer {
    fn columns(self) -> (&'static str, Option<i64>) {
        match self {
            Writer::Owner => ("owner", None),
            Writer::Agent(id) => ("agent", Some(id)),
            Writer::System => ("system", None),
        }
    }
}

macro_rules! sql_enum {
    ($ty:ident { $($variant:ident => $s:literal),* }) => {
        impl $ty {
            pub fn as_str(self) -> &'static str {
                match self { $($ty::$variant => $s),* }
            }
            pub(crate) fn parse(s: &str) -> rusqlite::Result<Self> {
                match s {
                    $($s => Ok($ty::$variant),)*
                    other => Err(rusqlite::Error::InvalidColumnType(0, other.to_string(), rusqlite::types::Type::Text)),
                }
            }
        }
    };
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Note,
    Task,
    Report,
}
sql_enum!(Kind { Note => "note", Task => "task", Report => "report" });

/// How much an entry asks for my attention. The order matters: a write breaks through a
/// dismiss or a snooze only by asking for more than the level I quieted.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    #[default]
    None,
    Normal,
    Urgent,
}
sql_enum!(Level { None => "none", Normal => "normal", Urgent => "urgent" });

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Created,
    Edited,
    Completed,
    Reopened,
    Raised,
    Dismissed,
    Snoozed,
    Reverted,
    Deleted,
    Restored,
}
sql_enum!(Action {
    Created => "created", Edited => "edited", Completed => "completed", Reopened => "reopened",
    Raised => "raised", Dismissed => "dismissed", Snoozed => "snoozed", Reverted => "reverted",
    Deleted => "deleted", Restored => "restored"
});

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Author {
    Owner,
    Agent { id: i64, name: String, color: String, description: String },
    System,
}

/// The fields of an entry that can change. History records every field here except the
/// two marked `skip`: reading and surfacing are about my feed, not about the entry, and
/// recording them would bury the history under "you opened it".
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct State {
    kind: Kind,
    title: String,
    body: String,
    labels: Vec<String>,
    due_on: Option<String>,
    done_at: Option<String>,
    /// The level agents set.
    attention: Level,
    /// The level I set. Kept apart so an agent's re-post can't undo my flag or reminder.
    owner_attention: Level,
    dismissed_at: Option<String>,
    snoozed_until: Option<String>,
    quiet_level: Option<Level>,
    key: Option<String>,
    deleted_at: Option<String>,
    #[serde(skip)]
    read_at: Option<String>,
    #[serde(skip)]
    surfaced_at: String,
    /// When I last acknowledged changes others made. See `changes_seen`.
    #[serde(skip)]
    changes_seen_at: Option<String>,
}

impl State {
    fn fresh(content: Content, key: Option<String>, writer: Writer, now: &str) -> State {
        State {
            kind: content.kind,
            title: content.title,
            body: content.body,
            labels: content.labels,
            due_on: content.due_on,
            done_at: None,
            attention: if writer == Writer::Owner { Level::None } else { content.attention },
            owner_attention: if writer == Writer::Owner { content.attention } else { Level::None },
            dismissed_at: None,
            snoozed_until: None,
            quiet_level: None,
            key,
            deleted_at: None,
            // What I write myself I have read.
            read_at: (writer == Writer::Owner).then(|| now.to_string()),
            surfaced_at: now.to_string(),
            changes_seen_at: (writer == Writer::Owner).then(|| now.to_string()),
        }
    }

    /// The level the entry asks at: the higher of the agents' and mine.
    fn level(&self) -> Level {
        self.attention.max(self.owner_attention)
    }

    /// Derived, never stored.
    fn asking(&self, now: &str) -> bool {
        self.level() != Level::None
            && self.done_at.is_none()
            && self.dismissed_at.is_none()
            && self.snoozed_until.as_deref().is_none_or(|until| until <= now)
            && self.deleted_at.is_none()
    }

    /// When an open task's due date starts it asking: my morning hour on the due day.
    fn due_from(&self, clock: Clock) -> Option<String> {
        if self.kind != Kind::Task || self.done_at.is_some() || self.deleted_at.is_some() {
            return None;
        }
        let date = NaiveDate::parse_from_str(self.due_on.as_deref()?, "%Y-%m-%d").ok()?;
        Some(settings::at_hour(date, clock.morning, clock.tz))
    }

    /// A due date is a snooze that ends on the due morning: from then the task asks at
    /// `normal` or more, until it's done, rescheduled, or I dismiss it or snooze it again.
    /// A dismiss from before the due morning doesn't count. Derived, never stored. Returns
    /// when it started asking.
    fn due_asking(&self, now: &str, clock: Clock) -> Option<String> {
        let from = self.due_from(clock)?;
        let started = from.as_str() <= now
            && self.dismissed_at.as_deref().is_none_or(|at| at < from.as_str())
            && self.snoozed_until.as_deref().is_none_or(|until| until <= now);
        started.then_some(from)
    }

    fn quieted(&self) -> bool {
        self.dismissed_at.is_some() || self.snoozed_until.is_some()
    }

    /// A snooze that has ended is no longer a snooze: the entry surfaced when it ended.
    /// Applied on every read and before every write, so nothing waits for a scheduler.
    fn settle_snooze(&mut self, now: &str) {
        if let Some(until) = self.snoozed_until.take_if(|until| until.as_str() <= now) {
            // Still dismissed: it stays quiet at the level it was dismissed at.
            if self.dismissed_at.is_none() {
                self.quiet_level = None;
            }
            if until > self.surfaced_at {
                self.surfaced_at = until;
            }
        }
    }
}

/// What a post says an entry is. A keyed re-post replaces all of it.
pub struct Content {
    pub kind: Kind,
    pub title: String,
    pub body: String,
    pub labels: Vec<String>,
    pub due_on: Option<String>,
    pub attention: Level,
}

/// An entry as the API shows it, with the derived fields worked out for `now`.
#[derive(Clone, Debug, Serialize)]
pub struct Entry {
    pub id: i64,
    pub kind: Kind,
    pub title: String,
    pub body: String,
    pub author: Author,
    pub key: Option<String>,
    pub parent_id: Option<i64>,
    pub labels: Vec<String>,
    pub due_on: Option<String>,
    pub done_at: Option<String>,
    /// The level the entry asks at: the higher of `agent_attention` and `owner_attention`.
    pub attention: Level,
    pub agent_attention: Level,
    pub owner_attention: Level,
    pub asking: bool,
    /// Asking because it's an open task whose due day has come.
    pub due_asking: bool,
    pub dismissed_at: Option<String>,
    pub snoozed_until: Option<String>,
    pub read_at: Option<String>,
    pub edited_since_read: bool,
    pub surfaced_at: String,
    pub created_at: String,
    pub updated_at: String,
    /// Only set on entries listed from the trash: every other read answers 404 for them.
    pub deleted_at: Option<String>,
}

pub(crate) struct Stored {
    id: i64,
    author: Author,
    parent_id: Option<i64>,
    created_at: String,
    updated_at: String,
    edited_since_read: bool,
    state: State,
}

impl Stored {
    pub(crate) fn snoozed_until(&self) -> Option<&str> {
        self.state.snoozed_until.as_deref()
    }

    pub(crate) fn view(self, now: &str, clock: Clock) -> Entry {
        let mut s = self.state;
        s.settle_snooze(now);
        let mut level = s.level();
        let due_from = s.due_asking(now, clock);
        let asking = s.asking(now) || due_from.is_some();
        if let Some(from) = &due_from {
            level = level.max(Level::Normal);
            if from > &s.surfaced_at {
                s.surfaced_at = from.clone();
            }
        }
        Entry {
            id: self.id,
            asking,
            due_asking: due_from.is_some(),
            kind: s.kind,
            title: s.title,
            body: s.body,
            author: self.author,
            key: s.key,
            parent_id: self.parent_id,
            labels: s.labels,
            due_on: s.due_on,
            done_at: s.done_at,
            attention: level,
            agent_attention: s.attention,
            owner_attention: s.owner_attention,
            dismissed_at: s.dismissed_at,
            snoozed_until: s.snoozed_until,
            read_at: s.read_at,
            edited_since_read: self.edited_since_read,
            surfaced_at: s.surfaced_at,
            created_at: self.created_at,
            updated_at: self.updated_at,
            deleted_at: s.deleted_at,
        }
    }
}

/// SQL that holds when the entry in `column` carries the label in parameter `param`, or
/// when that parameter is null (no filter).
pub(crate) fn with_label(column: &str, param: u8) -> String {
    format!(
        "(?{param} IS NULL OR EXISTS (SELECT 1 FROM entry_labels el JOIN labels l ON l.id = el.label_id
                                     WHERE el.entry_id = {column} AND l.name = ?{param}))"
    )
}

pub(crate) const SELECT: &str = "SELECT e.id, e.author_kind, e.agent_id, a.name, a.color, a.description, e.parent_id, e.created_at, e.updated_at,
        EXISTS (SELECT 1 FROM entry_events v WHERE v.entry_id = e.id AND v.actor_kind = 'agent'
                AND v.action IN ('edited', 'completed', 'reopened') AND v.at > e.read_at),
        e.kind, e.title, e.body,
        (SELECT group_concat(l.name, ' ') FROM entry_labels el JOIN labels l ON l.id = el.label_id
         WHERE el.entry_id = e.id),
        e.due_on, e.done_at, e.attention, e.dismissed_at, e.snoozed_until, e.quiet_level, e.key,
        e.deleted_at, e.read_at, e.surfaced_at, e.owner_attention, e.changes_seen_at
    FROM entries e LEFT JOIN agents a ON a.id = e.agent_id";

pub(crate) fn author_from(
    kind: &str,
    id: Option<i64>,
    name: Option<String>,
    color: Option<String>,
    description: Option<String>,
) -> Author {
    match (kind, id) {
        ("agent", Some(id)) => Author::Agent {
            id,
            name: name.unwrap_or_default(),
            color: color.unwrap_or_default(),
            description: description.unwrap_or_default(),
        },
        ("system", _) => Author::System,
        _ => Author::Owner,
    }
}

pub(crate) fn stored_from_row(row: &Row) -> rusqlite::Result<Stored> {
    let mut labels: Vec<String> =
        row.get::<_, Option<String>>(13)?.map(|l| l.split(' ').map(str::to_string).collect()).unwrap_or_default();
    labels.sort();
    Ok(Stored {
        id: row.get(0)?,
        author: author_from(&row.get::<_, String>(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?),
        parent_id: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
        edited_since_read: row.get(9)?,
        state: State {
            kind: Kind::parse(&row.get::<_, String>(10)?)?,
            title: row.get(11)?,
            body: row.get(12)?,
            labels,
            due_on: row.get(14)?,
            done_at: row.get(15)?,
            attention: Level::parse(&row.get::<_, String>(16)?)?,
            dismissed_at: row.get(17)?,
            snoozed_until: row.get(18)?,
            quiet_level: row.get::<_, Option<String>>(19)?.map(|l| Level::parse(&l)).transpose()?,
            key: row.get(20)?,
            deleted_at: row.get(21)?,
            read_at: row.get(22)?,
            surfaced_at: row.get(23)?,
            owner_attention: Level::parse(&row.get::<_, String>(24)?)?,
            changes_seen_at: row.get(25)?,
        },
    })
}

/// Any entry, deleted or not.
fn load(conn: &Connection, id: i64) -> Result<Stored, ApiError> {
    conn.query_row(&format!("{SELECT} WHERE e.id = ?1"), params![id], stored_from_row)
        .optional()?
        .ok_or(ApiError::NotFound)
}

/// An entry that isn't deleted. Deleted entries answer 404 everywhere but restore.
fn load_live(conn: &Connection, id: i64) -> Result<Stored, ApiError> {
    let stored = load(conn, id)?;
    if stored.state.deleted_at.is_some() {
        return Err(ApiError::NotFound);
    }
    Ok(stored)
}

// ---------------------------------------------------------------------------------------
// The write path
// ---------------------------------------------------------------------------------------

/// The only way an existing entry changes. `change` gets the current state, with any ended
/// snooze already settled, and returns the state it wants. Then the attention rules run:
///
/// - A quieted entry (dismissed or snoozed) stays quiet unless the new level is above the
///   level I quieted, or the write sends `reraise`.
/// - An entry that starts asking, or asks for more, is raised: it surfaces now and, when
///   an agent raised it, becomes unread.
///
/// A write that changes nothing writes nothing. One that changes only my reading writes
/// the row without an event or a new `updated_at`.
fn write(
    tx: &Transaction,
    id: i64,
    writer: Writer,
    now: &str,
    reraise: bool,
    action: Option<Action>,
    change: impl FnOnce(&State) -> Result<State, ApiError>,
) -> Result<(), ApiError> {
    let stored = load(tx, id)?.state;
    let mut old = stored.clone();
    old.settle_snooze(now);

    let mut new = change(&old)?;
    if new.kind != Kind::Task {
        new.done_at = None;
    }
    let quiet_level = new.quiet_level.unwrap_or(Level::None);
    if new.quieted() && new.level() != Level::None && (reraise || new.level() > quiet_level) {
        new.dismissed_at = None;
        new.snoozed_until = None;
        new.quiet_level = None;
    }
    let raised = new.asking(now) && (!old.asking(now) || new.level() > old.level() || reraise);
    if raised {
        new.surfaced_at = now.to_string();
        if writer != Writer::Owner {
            new.read_at = None;
        }
    }

    let (before, after) = diff(&old, &new);
    if before.is_empty() {
        if new != stored || raised {
            save_row(tx, id, &new, None, raised)?;
        }
        return Ok(());
    }
    save_row(tx, id, &new, Some(now), raised)?;
    if old.labels != new.labels {
        save_labels(tx, id, &new.labels)?;
    }
    let action = action.unwrap_or_else(|| classify(&old, &new, raised));
    record(tx, id, writer, action, Some(before), Some(after), now)
}

fn insert(tx: &Transaction, writer: Writer, now: &str, state: State, parent_id: Option<i64>) -> Result<i64, ApiError> {
    let (author_kind, agent_id) = writer.columns();
    let id: i64 = tx.query_row(
        "INSERT INTO entries (kind, title, body, author_kind, agent_id, key, parent_id, due_on, attention,
                              owner_attention, snoozed_until, quiet_level, read_at, surfaced_at, created_at, updated_at, changes_seen_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15, ?16)
         RETURNING id",
        params![
            state.kind.as_str(),
            state.title,
            state.body,
            author_kind,
            agent_id,
            state.key,
            parent_id,
            state.due_on,
            state.attention.as_str(),
            state.owner_attention.as_str(),
            state.snoozed_until,
            state.quiet_level.map(Level::as_str),
            state.read_at,
            state.surfaced_at,
            now,
            state.changes_seen_at
        ],
        |row| row.get(0),
    )?;
    save_labels(tx, id, &state.labels)?;
    let Value::Object(after) = serde_json::to_value(&state).expect("State serializes") else {
        unreachable!("State is a struct")
    };
    record(tx, id, writer, Action::Created, None, Some(after), now)?;
    Ok(id)
}

/// The fields that differ, as `before` and `after` objects.
fn diff(old: &State, new: &State) -> (Map<String, Value>, Map<String, Value>) {
    let (Value::Object(old), Value::Object(new)) =
        (serde_json::to_value(old).expect("State serializes"), serde_json::to_value(new).expect("State serializes"))
    else {
        unreachable!("State is a struct")
    };
    let mut before = Map::new();
    let mut after = Map::new();
    for (field, was) in old {
        let is = &new[&field];
        if &was != is {
            after.insert(field.clone(), is.clone());
            before.insert(field, was);
        }
    }
    (before, after)
}

/// One write can change several things; the event is named after the one that matters most.
fn classify(old: &State, new: &State, raised: bool) -> Action {
    if old.deleted_at.is_none() && new.deleted_at.is_some() {
        Action::Deleted
    } else if old.deleted_at.is_some() && new.deleted_at.is_none() {
        Action::Restored
    } else if old.done_at.is_none() && new.done_at.is_some() {
        Action::Completed
    } else if old.done_at.is_some() && new.done_at.is_none() && new.kind == Kind::Task {
        Action::Reopened
    } else if raised {
        Action::Raised
    } else if old.dismissed_at.is_none() && new.dismissed_at.is_some() {
        Action::Dismissed
    } else if new.snoozed_until.is_some() && old.snoozed_until != new.snoozed_until {
        Action::Snoozed
    } else {
        Action::Edited
    }
}

fn save_row(
    tx: &Transaction,
    id: i64,
    s: &State,
    updated_at: Option<&str>,
    clear_push: bool,
) -> Result<(), ApiError> {
    tx.execute(
        "UPDATE entries SET kind = ?2, title = ?3, body = ?4, due_on = ?5, done_at = ?6, attention = ?7,
                dismissed_at = ?8, snoozed_until = ?9, quiet_level = ?10, key = ?11, deleted_at = ?12,
                read_at = ?13, surfaced_at = ?14, updated_at = COALESCE(?15, updated_at),
                owner_attention = ?16,
                pushed_surfaced_at = CASE WHEN ?17 THEN NULL ELSE pushed_surfaced_at END,
                changes_seen_at = ?18
         WHERE id = ?1",
        params![
            id,
            s.kind.as_str(),
            s.title,
            s.body,
            s.due_on,
            s.done_at,
            s.attention.as_str(),
            s.dismissed_at,
            s.snoozed_until,
            s.quiet_level.map(Level::as_str),
            s.key,
            s.deleted_at,
            s.read_at,
            s.surfaced_at,
            updated_at,
            s.owner_attention.as_str(),
            clear_push,
            s.changes_seen_at
        ],
    )?;
    Ok(())
}

fn save_labels(tx: &Transaction, id: i64, labels: &[String]) -> Result<(), ApiError> {
    tx.execute("DELETE FROM entry_labels WHERE entry_id = ?1", params![id])?;
    for name in labels {
        tx.execute("INSERT OR IGNORE INTO labels (name) VALUES (?1)", params![name])?;
        tx.execute(
            "INSERT INTO entry_labels (entry_id, label_id) SELECT ?1, id FROM labels WHERE name = ?2",
            params![id, name],
        )?;
    }
    Ok(())
}

fn record(
    tx: &Transaction,
    entry_id: i64,
    writer: Writer,
    action: Action,
    before: Option<Map<String, Value>>,
    after: Option<Map<String, Value>>,
    now: &str,
) -> Result<(), ApiError> {
    let (actor_kind, agent_id) = writer.columns();
    tx.execute(
        "INSERT INTO entry_events (entry_id, actor_kind, agent_id, action, before, after, at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            entry_id,
            actor_kind,
            agent_id,
            action.as_str(),
            before.map(|b| Value::Object(b).to_string()),
            after.map(|a| Value::Object(a).to_string()),
            now
        ],
    )?;
    Ok(())
}

fn immediate(conn: &mut Connection) -> Result<Transaction<'_>, ApiError> {
    Ok(conn.transaction_with_behavior(TransactionBehavior::Immediate)?)
}

fn finish(tx: Transaction, id: i64, now: &str) -> Result<Entry, ApiError> {
    let entry = load(&tx, id)?.view(now, settings::clock(&tx)?);
    tx.commit()?;
    Ok(entry)
}

// ---------------------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------------------

/// Creates an entry. With a key (agents only), updates the agent's live entry with that key
/// instead, replacing its content. Returns the entry and whether it was created.
pub fn create(
    conn: &mut Connection,
    actor: Actor,
    now: &str,
    content: Content,
    key: Option<String>,
    reraise: bool,
) -> Result<(Entry, bool), ApiError> {
    create_with(conn, actor, now, content, key, reraise, false, None)
}

/// What I asked an agent to jot down: born read unless it asks for attention, so Today
/// doesn't show my own dictation as something new. If `remind_at` is in the future, the
/// entry is snoozed until that time and will surface as a reminder then.
pub fn create_captured(
    conn: &mut Connection,
    actor: Actor,
    now: &str,
    content: Content,
    remind_at: Option<String>,
) -> Result<Entry, ApiError> {
    let remind_at = remind_at.filter(|until| until.as_str() > now);
    let born_read = content.attention == Level::None && remind_at.is_none();
    Ok(create_with(conn, actor, now, content, None, false, born_read, remind_at)?.0)
}

fn create_with(
    conn: &mut Connection,
    actor: Actor,
    now: &str,
    content: Content,
    key: Option<String>,
    reraise: bool,
    born_read: bool,
    remind_at: Option<String>,
) -> Result<(Entry, bool), ApiError> {
    let tx = immediate(conn)?;
    let existing: Option<i64> = match (&key, actor) {
        (None, _) => None,
        (Some(_), Actor::Owner | Actor::DeviceKey { .. }) => {
            return Err(ApiError::BadRequest("key is for agents; your own entries don't need one".into()));
        }
        (Some(key), Actor::Agent(agent_id)) => tx
            .query_row(
                "SELECT id FROM entries WHERE agent_id = ?1 AND key = ?2 AND deleted_at IS NULL",
                params![agent_id, key],
                |row| row.get(0),
            )
            .optional()?,
    };
    let (id, created) = match existing {
        Some(id) => {
            write(&tx, id, actor.into(), now, reraise, None, |old| {
                Ok(State {
                    kind: content.kind,
                    title: content.title,
                    body: content.body,
                    labels: content.labels,
                    due_on: content.due_on,
                    attention: content.attention,
                    ..old.clone()
                })
            })?;
            (id, false)
        }
        None => {
            let mut state = State::fresh(content, key, actor.into(), now);
            if born_read {
                state.read_at = Some(now.to_string());
                state.changes_seen_at = Some(now.to_string());
            }
            if let Some(until) = remind_at {
                match actor {
                    Actor::Owner | Actor::DeviceKey { .. } => state.owner_attention = state.owner_attention.max(Level::Normal),
                    Actor::Agent(_) => state.attention = state.attention.max(Level::Normal),
                }
                state.snoozed_until = Some(until);
                state.quiet_level = Some(state.level().max(Level::Normal));
            }
            (insert(&tx, actor.into(), now, state, None)?, true)
        }
    };
    Ok((finish(tx, id, now)?, created))
}

/// A partial edit. `due_on: Some(None)` clears the due date.
#[derive(Default)]
pub struct Patch {
    pub kind: Option<Kind>,
    pub title: Option<String>,
    pub body: Option<String>,
    pub labels: Option<Vec<String>>,
    pub due_on: Option<Option<String>>,
    pub attention: Option<Level>,
    pub done: Option<bool>,
    pub reraise: bool,
}

pub fn patch(conn: &mut Connection, actor: Actor, now: &str, id: i64, p: Patch) -> Result<Entry, ApiError> {
    let tx = immediate(conn)?;
    let current = load_live(&tx, id)?;
    if current.parent_id.is_some() {
        if actor != Actor::Owner {
            return Err(ApiError::Forbidden);
        }
        let only_body = p.kind.is_none()
            && p.title.is_none()
            && p.labels.is_none()
            && p.due_on.is_none()
            && p.attention.is_none()
            && p.done.is_none();
        if !only_body {
            return Err(ApiError::BadRequest("a margin note only has a body".into()));
        }
    }
    // When I flag something myself, I mean it, even if I dismissed it earlier.
    let i_raise = actor == Actor::Owner && p.attention.is_some_and(|level| level > current.state.level());
    write(&tx, id, actor.into(), now, p.reraise || i_raise, None, |old| {
        let mut s = old.clone();
        if let Some(kind) = p.kind {
            s.kind = kind;
        }
        if let Some(title) = p.title {
            s.title = title;
        }
        if let Some(body) = p.body {
            s.body = body;
        }
        if let Some(labels) = p.labels {
            s.labels = labels;
        }
        if let Some(due_on) = p.due_on {
            s.due_on = due_on;
        }
        match (p.attention, actor) {
            (Some(level), Actor::Owner | Actor::DeviceKey { .. }) => s.owner_attention = level,
            (Some(level), Actor::Agent(_)) => s.attention = level,
            (None, _) => {}
        }
        if let Some(done) = p.done {
            if s.kind != Kind::Task {
                return Err(ApiError::BadRequest("only tasks can be done".into()));
            }
            s.done_at = match (done, s.done_at.take()) {
                (true, Some(at)) => Some(at),
                (true, None) => Some(now.to_string()),
                (false, _) => None,
            };
        }
        Ok(s)
    })?;
    finish(tx, id, now)
}

/// A margin note: my note on an entry, which agents can read but never write.
pub fn add_note(conn: &mut Connection, now: &str, parent_id: i64, body: String) -> Result<Entry, ApiError> {
    let tx = immediate(conn)?;
    if load_live(&tx, parent_id)?.parent_id.is_some() {
        return Err(ApiError::BadRequest("margin notes go on entries, not on other margin notes".into()));
    }
    let content =
        Content { kind: Kind::Note, title: String::new(), body, labels: vec![], due_on: None, attention: Level::None };
    let id = insert(&tx, Writer::Owner, now, State::fresh(content, None, Writer::Owner, now), Some(parent_id))?;
    finish(tx, id, now)
}

pub fn set_read(conn: &mut Connection, now: &str, id: i64, read: bool) -> Result<Entry, ApiError> {
    let tx = immediate(conn)?;
    let current = load_live(&tx, id)?;
    let seen = if read { seen_after_reading(&tx, id, &current.state, now)? } else { current.state.changes_seen_at.clone() };
    write(&tx, id, Writer::Owner, now, false, None, |old| {
        Ok(State { read_at: read.then(|| now.to_string()), changes_seen_at: seen, ..old.clone() })
    })?;
    if read {
        tx.execute("UPDATE entries SET opened_at = COALESCE(opened_at, ?2) WHERE id = ?1", params![id, now])?;
    }
    finish(tx, id, now)
}

/// Stops an entry asking until something asks for more. Safe to repeat; always marks it read.
pub fn dismiss(conn: &mut Connection, now: &str, id: i64) -> Result<Entry, ApiError> {
    let tx = immediate(conn)?;
    let current = load_live(&tx, id)?;
    let seen = seen_after_reading(&tx, id, &current.state, now)?;
    let clock = settings::clock(&tx)?;
    write(&tx, id, Writer::Owner, now, false, None, |old| {
        let mut s = State { read_at: Some(now.to_string()), changes_seen_at: seen, ..old.clone() };
        let due = s.due_asking(now, clock).is_some();
        if (s.level() != Level::None && s.dismissed_at.is_none()) || due {
            s.dismissed_at = Some(now.to_string());
            s.snoozed_until = None;
            // A due task asks at least at normal, so that's the level it was quieted at.
            s.quiet_level = Some(if due { s.level().max(Level::Normal) } else { s.level() });
        }
        Ok(s)
    })?;
    finish(tx, id, now)
}

/// Silences an entry until `until`. An entry that wasn't asking becomes a reminder: it
/// asks at `until`.
pub fn snooze(conn: &mut Connection, now: &str, id: i64, until: String) -> Result<Entry, ApiError> {
    if until.as_str() <= now {
        return Err(ApiError::BadRequest("until must be in the future".into()));
    }
    let tx = immediate(conn)?;
    load_live(&tx, id)?;
    let clock = settings::clock(&tx)?;
    write(&tx, id, Writer::Owner, now, false, None, |old| {
        // Snoozing something that wasn't asking sets my own level, so it asks at `until`.
        // A task asking because it's due needs none: when the snooze ends, it's still due.
        let reminder = old.level() == Level::None && old.due_asking(now, clock).is_none();
        let owner_attention = if reminder { Level::Normal } else { old.owner_attention };
        let quiet_level = old.level().max(owner_attention).max(Level::Normal);
        Ok(State {
            owner_attention,
            dismissed_at: None,
            snoozed_until: Some(until),
            quiet_level: Some(quiet_level),
            ..old.clone()
        })
    })?;
    finish(tx, id, now)
}

/// Reading an entry doesn't acknowledge changes others made since I last saw it: those
/// stay to be looked at. With nothing waiting, reading moves the mark to now.
fn seen_after_reading(conn: &Connection, id: i64, s: &State, now: &str) -> Result<Option<String>, ApiError> {
    match &s.changes_seen_at {
        Some(seen) if !unseen_event_ids(conn, id, seen)?.is_empty() => Ok(Some(seen.clone())),
        _ => Ok(Some(now.to_string())),
    }
}

/// I've looked at what changed: the entry stops showing changes until the next one.
pub fn changes_seen(conn: &mut Connection, now: &str, id: i64) -> Result<Entry, ApiError> {
    let tx = immediate(conn)?;
    load_live(&tx, id)?;
    write(&tx, id, Writer::Owner, now, false, None, |old| {
        Ok(State { changes_seen_at: Some(now.to_string()), ..old.clone() })
    })?;
    finish(tx, id, now)
}

pub fn delete(conn: &mut Connection, now: &str, id: i64) -> Result<(), ApiError> {
    let tx = immediate(conn)?;
    load_live(&tx, id)?;
    write(&tx, id, Writer::Owner, now, false, None, |old| {
        Ok(State { deleted_at: Some(now.to_string()), ..old.clone() })
    })?;
    tx.commit()?;
    Ok(())
}

/// Brings a deleted entry back. If the agent has since used its key for a live entry, the
/// restored one comes back without it.
pub fn restore(conn: &mut Connection, now: &str, id: i64) -> Result<Entry, ApiError> {
    let tx = immediate(conn)?;
    let current = load(&tx, id)?;
    let key_taken = match (&current.state.key, &current.author) {
        (Some(key), Author::Agent { id: agent_id, .. }) => tx
            .query_row(
                "SELECT 1 FROM entries WHERE agent_id = ?1 AND key = ?2 AND deleted_at IS NULL AND id != ?3",
                params![agent_id, key, id],
                |_| Ok(()),
            )
            .optional()?
            .is_some(),
        _ => false,
    };
    write(&tx, id, Writer::Owner, now, false, None, |old| {
        let key = if key_taken { None } else { old.key.clone() };
        Ok(State { deleted_at: None, key, ..old.clone() })
    })?;
    finish(tx, id, now)
}

/// Writes back the fields an event changed, as they were before it, as a new change by me.
/// Fields the event didn't touch stay as they are now.
pub fn revert(conn: &mut Connection, now: &str, event_id: i64) -> Result<Entry, ApiError> {
    let tx = immediate(conn)?;
    let (entry_id, action, before): (i64, String, Option<String>) = tx
        .query_row(
            "SELECT entry_id, action, before FROM entry_events WHERE id = ?1",
            params![event_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?
        .ok_or(ApiError::NotFound)?;
    match action.as_str() {
        "created" => return Err(ApiError::BadRequest("a creation can't be reverted; delete the entry instead".into())),
        "deleted" | "restored" => return Err(ApiError::BadRequest("use delete or restore instead".into())),
        _ => {}
    }
    load_live(&tx, entry_id)?;
    let last_event: i64 = tx.query_row("SELECT COALESCE(MAX(id), 0) FROM entry_events", [], |row| row.get(0))?;
    let before: Map<String, Value> = serde_json::from_str(before.as_deref().unwrap_or("{}"))
        .map_err(|e| ApiError::Internal(e.into()))?;
    let brings_back_snooze = before.get("snoozed_until").is_some_and(|v| !v.is_null());
    write(&tx, entry_id, Writer::Owner, now, false, Some(Action::Reverted), |old| {
        let Value::Object(mut fields) = serde_json::to_value(old).expect("State serializes") else {
            unreachable!("State is a struct")
        };
        for (field, value) in before {
            if field != "key" && field != "deleted_at" {
                fields.insert(field, value);
            }
        }
        let reverted: State =
            serde_json::from_value(Value::Object(fields)).map_err(|e| ApiError::Internal(e.into()))?;
        let mut s = State {
            read_at: old.read_at.clone(),
            surfaced_at: old.surfaced_at.clone(),
            changes_seen_at: old.changes_seen_at.clone(),
            ..reverted
        };
        // The event wrote only the quiet fields it changed, so put them back as one
        // consistent set: a snooze that has ended is no snooze, an entry is dismissed or
        // snoozed but not both (the one this revert brings back wins), and it remembers the
        // level it was quieted at exactly while it is quiet.
        if s.snoozed_until.as_deref().is_some_and(|until| until <= now) {
            s.snoozed_until = None;
        }
        if s.dismissed_at.is_some() && s.snoozed_until.is_some() {
            if brings_back_snooze {
                s.dismissed_at = None;
            } else {
                s.snoozed_until = None;
            }
        }
        s.quiet_level = if s.quieted() {
            s.quiet_level.or(old.quiet_level).or(Some(s.level().max(Level::Normal)))
        } else {
            None
        };
        Ok(s)
    })?;
    tx.execute(
        "UPDATE entry_events SET reverts_event_id = ?1 WHERE id > ?2 AND entry_id = ?3 AND action = 'reverted'",
        params![event_id, last_event, entry_id],
    )?;
    finish(tx, entry_id, now)
}

// ---------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------

pub fn get(conn: &Connection, now: &str, id: i64, include_deleted: bool) -> Result<Entry, ApiError> {
    let stored = if include_deleted { load(conn, id)? } else { load_live(conn, id)? };
    Ok(stored.view(now, settings::clock(conn)?))
}

#[derive(Clone, Debug, Serialize)]
pub struct EntryRef {
    pub id: i64,
    pub title: String,
    pub kind: Kind,
    pub author: Author,
    pub created_at: String,
}

fn mentions_entry(body: &str, id: i64) -> bool {
    let ref_token = format!("[[#{id}]]");
    if body.contains(&ref_token) {
        return true;
    }
    let path_prefix = format!("/entries/{id}");
    let mut rest = body;
    while let Some(pos) = rest.find(&path_prefix) {
        let after = &rest[pos + path_prefix.len()..];
        if !after.as_bytes().first().is_some_and(|b| b.is_ascii_digit()) {
            return true;
        }
        rest = after;
    }
    false
}

/// Live, non-deleted, non-margin entries (other than `id`) whose body links to `id`.
pub fn mentioned_in(conn: &Connection, id: i64) -> Result<Vec<EntryRef>, ApiError> {
    let ref_like = format!("%[[#{id}]]%");
    let path_like = format!("%/entries/{id}%");
    let mut stmt = conn.prepare(
        "SELECT e.id, e.title, e.kind, e.author_kind, e.agent_id, a.name, a.color, a.description, e.created_at, e.body
         FROM entries e
         LEFT JOIN agents a ON a.id = e.agent_id
         WHERE e.deleted_at IS NULL
           AND e.parent_id IS NULL
           AND e.id != ?1
           AND (e.body LIKE ?2 OR e.body LIKE ?3)
         ORDER BY e.id DESC",
    )?;
    let rows = stmt.query_map(params![id, ref_like, path_like], |row| {
        let body: String = row.get(9)?;
        Ok((
            EntryRef {
                id: row.get(0)?,
                title: row.get(1)?,
                kind: Kind::parse(&row.get::<_, String>(2)?)?,
                author: author_from(&row.get::<_, String>(3)?, row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?),
                created_at: row.get(8)?,
            },
            body,
        ))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (entry_ref, body) = row?;
        if mentions_entry(&body, id) {
            out.push(entry_ref);
        }
    }
    Ok(out)
}

pub fn notes(conn: &Connection, now: &str, parent_id: i64) -> Result<Vec<Entry>, ApiError> {
    let clock = settings::clock(conn)?;
    let mut stmt = conn.prepare(&format!("{SELECT} WHERE e.parent_id = ?1 AND e.deleted_at IS NULL ORDER BY e.id"))?;
    let rows = stmt.query_map(params![parent_id], stored_from_row)?;
    Ok(rows.map(|r| r.map(|s| s.view(now, clock))).collect::<Result<_, _>>()?)
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Filter {
    pub kind: Option<Kind>,
    pub label: Option<String>,
    /// `owner`, `system`, or an agent's name.
    pub author: Option<String>,
    /// Tasks only: open (true) or done (false).
    pub open: Option<bool>,
    /// The `next_cursor` of the previous page.
    pub cursor: Option<i64>,
    pub limit: Option<u32>,
    /// The trash instead of live entries. Owner only; never from the query string.
    #[serde(skip)]
    pub deleted: bool,
}

#[derive(Debug, Serialize)]
pub struct Page {
    pub entries: Vec<Entry>,
    pub next_cursor: Option<i64>,
}

/// Entries newest first, without margin notes.
pub fn list(conn: &Connection, now: &str, filter: &Filter) -> Result<Page, ApiError> {
    let clock = settings::clock(conn)?;
    let limit = filter.limit.unwrap_or(50).clamp(1, 200);
    let mut stmt = conn.prepare(&format!(
        "{SELECT}
         WHERE (e.deleted_at IS NOT NULL) = ?7 AND e.parent_id IS NULL
           AND (?1 IS NULL OR e.kind = ?1)
           AND (?2 IS NULL OR EXISTS (SELECT 1 FROM entry_labels el JOIN labels l ON l.id = el.label_id
                                      WHERE el.entry_id = e.id AND l.name = ?2))
           AND (?3 IS NULL OR (CASE e.author_kind WHEN 'agent' THEN a.name ELSE e.author_kind END) = ?3)
           AND (?4 IS NULL OR (e.kind = 'task' AND (e.done_at IS NULL) = ?4))
           AND (?5 IS NULL OR e.id < ?5)
         ORDER BY e.id DESC
         LIMIT ?6"
    ))?;
    let rows = stmt.query_map(
        params![filter.kind.map(Kind::as_str), filter.label, filter.author, filter.open, filter.cursor, limit + 1, filter.deleted],
        stored_from_row,
    )?;
    let mut entries: Vec<Entry> = rows.map(|r| r.map(|s| s.view(now, clock))).collect::<Result<_, _>>()?;
    let next_cursor = if entries.len() > limit as usize {
        entries.truncate(limit as usize);
        entries.last().map(|e| e.id)
    } else {
        None
    };
    Ok(Page { entries, next_cursor })
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SearchScope {
    #[default]
    All,
    Asking,
    Open,
    Unread,
    Deleted,
}

/// What to look for: words matched as prefixes of whole words, every one required.
#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SearchQuery {
    pub q: Option<String>,
    pub kind: Option<Kind>,
    pub label: Option<String>,
    /// `owner`, `system`, or an agent's name.
    pub author: Option<String>,
    pub scope: Option<SearchScope>,
    /// Inclusive start date (`YYYY-MM-DD`) in owner timezone on `created_at` / `surfaced_at`.
    pub from: Option<String>,
    /// Inclusive end date (`YYYY-MM-DD`) in owner timezone on `created_at` / `surfaced_at`.
    pub to: Option<String>,
    /// Integer offset cursor for pagination.
    pub cursor: Option<i64>,
    pub limit: Option<u32>,
    /// Search the trash: deleted entries, newest first. Owner only.
    #[serde(default)]
    pub deleted: bool,
}

impl SearchQuery {
    pub fn effective_scope(&self) -> SearchScope {
        if self.deleted { SearchScope::Deleted } else { self.scope.unwrap_or(SearchScope::All) }
    }
}

/// Turns what I typed into an FTS5 query that can't be a syntax error: each word quoted,
/// the last one also matching as a prefix so results follow the typing.
fn fts_query(q: &str) -> Option<String> {
    let words: Vec<String> = q
        .split_whitespace()
        .map(|w| w.replace('"', ""))
        .filter(|w| !w.is_empty())
        .map(|w| format!("\"{w}\""))
        .collect();
    let last = words.len().checked_sub(1)?;
    Some(words.iter().enumerate().map(|(i, w)| if i == last { format!("{w}*") } else { w.clone() }).collect::<Vec<_>>().join(" "))
}

/// Entries whose title or body, or one of whose margin notes, matches; best match first.
/// Without words, the newest entries that pass the filters.
pub fn search(conn: &Connection, now: &str, query: &SearchQuery) -> Result<Page, ApiError> {
    let clock = settings::clock(conn)?;
    let limit = query.limit.unwrap_or(50).clamp(1, 200) as usize;
    let offset = match query.cursor {
        Some(c) if c < 0 => return Err(ApiError::BadRequest("cursor must be non-negative".into())),
        Some(c) => c as usize,
        None => 0,
    };
    let scope = query.effective_scope();
    let deleted = scope == SearchScope::Deleted;

    let from_start = query
        .from
        .as_deref()
        .map(|raw| {
            NaiveDate::parse_from_str(raw.trim(), "%Y-%m-%d")
                .map(|d| settings::bounds(d, clock.tz).0)
                .map_err(|_| ApiError::BadRequest("from must be a day like 2026-12-03".into()))
        })
        .transpose()?;
    let to_end = query
        .to
        .as_deref()
        .map(|raw| {
            NaiveDate::parse_from_str(raw.trim(), "%Y-%m-%d")
                .map(|d| settings::bounds(d, clock.tz).1)
                .map_err(|_| ApiError::BadRequest("to must be a day like 2026-12-03".into()))
        })
        .transpose()?;

    let scope_sql = match scope {
        SearchScope::Open => "AND e.kind = 'task' AND e.done_at IS NULL",
        SearchScope::Unread => "AND e.read_at IS NULL",
        SearchScope::All | SearchScope::Asking | SearchScope::Deleted => "",
    };

    let in_range = |ts: &str| {
        from_start.as_deref().is_none_or(|s| ts >= s) && to_end.as_deref().is_none_or(|e| ts < e)
    };
    let matches_post_filter = |entry: &Entry| {
        if scope == SearchScope::Asking && !entry.asking {
            return false;
        }
        if (from_start.is_some() || to_end.is_some()) && !(in_range(&entry.created_at) || in_range(&entry.surfaced_at)) {
            return false;
        }
        true
    };

    let mut entries = Vec::with_capacity(limit + 1);
    let mut seen = 0usize;

    if let Some(fts) = query.q.as_deref().and_then(fts_query) {
        let mut stmt = conn.prepare(&format!(
            "WITH hits AS (
                 SELECT COALESCE(h.parent_id, h.id) AS top, MIN(search.rank) AS rank
                 FROM search JOIN entries h ON h.id = search.rowid
                 WHERE search MATCH ?1 AND (h.deleted_at IS NULL OR (?5 AND h.parent_id IS NULL))
                 GROUP BY top)
             {SELECT} JOIN hits ON hits.top = e.id
             WHERE (e.deleted_at IS NOT NULL) = ?5
               AND e.parent_id IS NULL
               AND (?2 IS NULL OR e.kind = ?2)
               AND (?3 IS NULL OR EXISTS (SELECT 1 FROM entry_labels el JOIN labels l ON l.id = el.label_id
                                          WHERE el.entry_id = e.id AND l.name = ?3))
               AND (?4 IS NULL OR (CASE e.author_kind WHEN 'agent' THEN a.name ELSE e.author_kind END) = ?4)
               {scope_sql}
             ORDER BY hits.rank, e.id DESC"
        ))?;
        let rows = stmt.query_map(
            params![fts, query.kind.map(Kind::as_str), query.label, query.author, deleted],
            stored_from_row,
        )?;
        for row in rows {
            let entry = row?.view(now, clock);
            if !matches_post_filter(&entry) {
                continue;
            }
            if seen < offset {
                seen += 1;
                continue;
            }
            entries.push(entry);
            if entries.len() > limit {
                break;
            }
        }
    } else {
        let mut stmt = conn.prepare(&format!(
            "{SELECT}
             WHERE (e.deleted_at IS NOT NULL) = ?4
               AND e.parent_id IS NULL
               AND (?1 IS NULL OR e.kind = ?1)
               AND (?2 IS NULL OR EXISTS (SELECT 1 FROM entry_labels el JOIN labels l ON l.id = el.label_id
                                          WHERE el.entry_id = e.id AND l.name = ?2))
               AND (?3 IS NULL OR (CASE e.author_kind WHEN 'agent' THEN a.name ELSE e.author_kind END) = ?3)
               {scope_sql}
             ORDER BY e.id DESC"
        ))?;
        let rows = stmt.query_map(
            params![query.kind.map(Kind::as_str), query.label, query.author, deleted],
            stored_from_row,
        )?;
        for row in rows {
            let entry = row?.view(now, clock);
            if !matches_post_filter(&entry) {
                continue;
            }
            if seen < offset {
                seen += 1;
                continue;
            }
            entries.push(entry);
            if entries.len() > limit {
                break;
            }
        }
    }

    let next_cursor = if entries.len() > limit {
        entries.truncate(limit);
        Some((offset + limit) as i64)
    } else {
        None
    };
    Ok(Page { entries, next_cursor })
}

#[derive(Debug, Serialize)]
pub struct Event {
    pub id: i64,
    pub entry_id: i64,
    pub actor: Author,
    pub action: Action,
    pub before: Option<Value>,
    pub after: Option<Value>,
    pub at: String,
}

const EVENT_SELECT: &str = "SELECT v.id, v.entry_id, v.actor_kind, v.agent_id, a.name, a.color, a.description, v.action, v.before, v.after, v.at
     FROM entry_events v LEFT JOIN agents a ON a.id = v.agent_id";

fn event_from_row(row: &Row) -> rusqlite::Result<Event> {
    let json = |text: Option<String>| text.and_then(|t| serde_json::from_str(&t).ok());
    Ok(Event {
        id: row.get(0)?,
        entry_id: row.get(1)?,
        actor: author_from(&row.get::<_, String>(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?),
        action: Action::parse(&row.get::<_, String>(7)?)?,
        before: json(row.get(8)?),
        after: json(row.get(9)?),
        at: row.get(10)?,
    })
}

/// Every entry (including margin notes and deleted), oldest first, for export.
pub fn all_entries(conn: &Connection, now: &str) -> Result<Vec<Entry>, ApiError> {
    let clock = settings::clock(conn)?;
    let mut stmt = conn.prepare(&format!("{SELECT} ORDER BY e.id"))?;
    let rows = stmt.query_map([], stored_from_row)?.map(|r| r.map(|s| s.view(now, clock)));
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Every event across all entries, oldest first, for export.
pub fn all_events(conn: &Connection) -> Result<Vec<Event>, ApiError> {
    let mut stmt = conn.prepare(&format!("{EVENT_SELECT} ORDER BY v.id"))?;
    let rows = stmt.query_map([], event_from_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// An entry's history, oldest first.
pub fn history(conn: &Connection, id: i64) -> Result<Vec<Event>, ApiError> {
    load_live(conn, id)?;
    let mut stmt = conn.prepare(&format!("{EVENT_SELECT} WHERE v.entry_id = ?1 ORDER BY v.id"))?;
    let rows = stmt.query_map(params![id], event_from_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// One event of a live entry.
pub fn event(conn: &Connection, event_id: i64) -> Result<Event, ApiError> {
    let event = conn
        .query_row(&format!("{EVENT_SELECT} WHERE v.id = ?1"), params![event_id], event_from_row)
        .optional()?
        .ok_or(ApiError::NotFound)?;
    load_live(conn, event.entry_id)?;
    Ok(event)
}

/// Changes by agents or Sidenote after `since`: edits, completions, raises and reverts of
/// theirs, not their creating it.
fn unseen_event_ids(conn: &Connection, id: i64, since: &str) -> Result<Vec<i64>, ApiError> {
    let mut stmt = conn.prepare(
        "SELECT id FROM entry_events WHERE entry_id = ?1 AND actor_kind != 'owner' AND at > ?2
           AND action NOT IN ('created', 'deleted', 'restored') ORDER BY id",
    )?;
    let rows = stmt.query_map(params![id, since], |row| row.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// What others changed since I last acknowledged it: their events, and the fields that
/// differ from the entry as it was then (`before`, with history's field names).
#[derive(Debug, Serialize)]
pub struct Unseen {
    pub since: String,
    pub events: Vec<i64>,
    pub before: Map<String, Value>,
}

pub fn unseen(conn: &Connection, id: i64) -> Result<Option<Unseen>, ApiError> {
    let stored = load_live(conn, id)?;
    let Some(since) = stored.state.changes_seen_at.clone() else { return Ok(None) };
    let events = unseen_event_ids(conn, id, &since)?;
    if events.is_empty() {
        return Ok(None);
    }
    let Value::Object(now) = serde_json::to_value(&stored.state).expect("State serializes") else {
        unreachable!("State is a struct")
    };
    // Walk every change since then backwards, mine included, to get the entry as I saw it.
    let mut then = now.clone();
    let mut stmt = conn.prepare("SELECT before FROM entry_events WHERE entry_id = ?1 AND at > ?2 ORDER BY id DESC")?;
    let befores = stmt.query_map(params![id, since], |row| row.get::<_, Option<String>>(0))?;
    for before in befores {
        if let Some(Value::Object(fields)) = before?.and_then(|t| serde_json::from_str(&t).ok()) {
            then.extend(fields);
        }
    }
    let shown = ["kind", "title", "body", "labels", "due_on", "done_at", "attention", "owner_attention"];
    let before = then.into_iter().filter(|(field, was)| shown.contains(&field.as_str()) && now.get(field) != Some(was)).collect();
    Ok(Some(Unseen { since, events, before }))
}

#[derive(Debug, Serialize)]
pub struct Label {
    pub id: i64,
    pub name: String,
    /// Live entries carrying it.
    pub count: i64,
}

pub fn labels(conn: &Connection) -> Result<Vec<Label>, ApiError> {
    let mut stmt = conn.prepare(
        "SELECT l.id, l.name, COUNT(e.id) FROM labels l
         LEFT JOIN entry_labels el ON el.label_id = l.id
         LEFT JOIN entries e ON e.id = el.entry_id AND e.deleted_at IS NULL
         GROUP BY l.id ORDER BY l.name",
    )?;
    let rows = stmt.query_map([], |row| Ok(Label { id: row.get(0)?, name: row.get(1)?, count: row.get(2)? }))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn label(conn: &Connection, id: i64) -> Result<Label, ApiError> {
    conn.query_row(
        "SELECT l.id, l.name, COUNT(e.id) FROM labels l
         LEFT JOIN entry_labels el ON el.label_id = l.id
         LEFT JOIN entries e ON e.id = el.entry_id AND e.deleted_at IS NULL
         WHERE l.id = ?1 GROUP BY l.id",
        params![id],
        |row| Ok(Label { id: row.get(0)?, name: row.get(1)?, count: row.get(2)? }),
    )
    .optional()?
    .ok_or(ApiError::NotFound)
}

/// Renames a label on every entry that carries it. Entry history doesn't record it: the
/// entries didn't change, the word for them did.
pub fn rename_label(conn: &mut Connection, id: i64, name: &str) -> Result<Label, ApiError> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    label(&tx, id)?;
    let taken: Option<i64> =
        tx.query_row("SELECT id FROM labels WHERE name = ?1 AND id != ?2", params![name, id], |row| row.get(0)).optional()?;
    if taken.is_some() {
        return Err(ApiError::BadRequest(format!("a label called {name:?} already exists; merge into it instead")));
    }
    tx.execute("UPDATE labels SET name = ?2 WHERE id = ?1", params![id, name])?;
    let renamed = label(&tx, id)?;
    tx.commit()?;
    Ok(renamed)
}

/// Moves every entry from one label to another and removes the first. An entry that had
/// both keeps one.
pub fn merge_label(conn: &mut Connection, id: i64, into: i64) -> Result<Label, ApiError> {
    if id == into {
        return Err(ApiError::BadRequest("a label can't be merged into itself".into()));
    }
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    label(&tx, id)?;
    label(&tx, into)?;
    tx.execute(
        "INSERT OR IGNORE INTO entry_labels (entry_id, label_id) SELECT entry_id, ?2 FROM entry_labels WHERE label_id = ?1",
        params![id, into],
    )?;
    tx.execute("DELETE FROM entry_labels WHERE label_id = ?1", params![id])?;
    tx.execute("DELETE FROM labels WHERE id = ?1", params![id])?;
    let merged = label(&tx, into)?;
    tx.commit()?;
    Ok(merged)
}

/// Deletes a label if no entries reference it; otherwise returns 409 Conflict.
pub fn delete_label(conn: &mut Connection, id: i64) -> Result<(), ApiError> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    label(&tx, id)?;
    let count: i64 =
        tx.query_row("SELECT COUNT(*) FROM entry_labels WHERE label_id = ?1", params![id], |row| row.get(0))?;
    if count > 0 {
        return Err(ApiError::Conflict(format!("label is still used by {count} entries")));
    }
    tx.execute("DELETE FROM labels WHERE id = ?1", params![id])?;
    tx.commit()?;
    Ok(())
}

// ---------------------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------------------

/// The bounds of Home, as UTC stamps worked out from my timezone.
pub struct Today {
    /// Local midnight today.
    pub start: String,
    /// Local midnight a week from today: the end of "Coming up".
    pub week_end: String,
    pub date: String,
    pub week_end_date: String,
}

#[derive(Debug, Serialize)]
pub struct Home {
    /// What surfaced today, plus anything still asking from earlier, newest first.
    pub feed: Vec<Entry>,
    /// Open tasks, soonest due first, then tasks done today.
    pub tasks: Vec<Entry>,
    /// Snoozes ending and tasks falling due in the next week, soonest first.
    pub upcoming: Vec<Entry>,
}

/// Everything on Home, or only what carries `label`.
pub fn home(conn: &Connection, now: &str, today: &Today, label: Option<&str>) -> Result<Home, ApiError> {
    let clock = settings::clock(conn)?;
    // A loose filter in SQL; the rules themselves are State::asking, applied in Rust.
    let mut stmt = conn.prepare(&format!(
        "{SELECT}
         WHERE e.deleted_at IS NULL AND e.parent_id IS NULL
           AND (e.surfaced_at >= ?1 OR e.snoozed_until >= ?1 OR e.due_on IS NOT NULL
                OR (e.kind = 'task' AND (e.done_at IS NULL OR e.done_at >= ?1))
                OR (e.dismissed_at IS NULL AND (e.attention != 'none' OR e.owner_attention != 'none')))
           AND {}",
        with_label("e.id", 2)
    ))?;
    let entries: Vec<Entry> =
        stmt.query_map(params![today.start, label], stored_from_row)?.map(|r| r.map(|s| s.view(now, clock))).collect::<Result<_, _>>()?;

    let surfaced_today = |e: &Entry| e.surfaced_at.as_str() >= today.start.as_str();
    let mut feed: Vec<Entry> = entries
        .iter()
        .filter(|e| e.asking || (surfaced_today(e) && (e.kind != Kind::Task || e.attention != Level::None)))
        .cloned()
        .collect();
    feed.sort_by(|a, b| b.surfaced_at.cmp(&a.surfaced_at).then(b.id.cmp(&a.id)));

    let mut tasks: Vec<Entry> = entries
        .iter()
        .filter(|e| e.kind == Kind::Task && e.done_at.as_deref().is_none_or(|d| d >= today.start.as_str()))
        .cloned()
        .collect();
    let due = |e: &Entry| e.due_on.clone().unwrap_or_else(|| "9999".into());
    tasks.sort_by(|a, b| {
        a.done_at.is_some().cmp(&b.done_at.is_some()).then(due(a).cmp(&due(b))).then(a.id.cmp(&b.id))
    });

    // Sorted by when each comes up: the snooze's end, or the due day.
    let mut upcoming: Vec<(String, Entry)> = entries
        .into_iter()
        .filter_map(|e| {
            let at = match (&e.snoozed_until, &e.due_on) {
                (Some(until), _) if until.as_str() < today.week_end.as_str() => until.clone(),
                (None, Some(day))
                    if e.kind == Kind::Task
                        && e.done_at.is_none()
                        && day.as_str() > today.date.as_str()
                        && day.as_str() < today.week_end_date.as_str() =>
                {
                    day.clone()
                }
                _ => return None,
            };
            Some((at, e))
        })
        .collect();
    upcoming.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.id.cmp(&b.1.id)));

    Ok(Home { feed, tasks, upcoming: upcoming.into_iter().map(|(_, e)| e).collect() })
}

// ---------------------------------------------------------------------------------------
// Scheduler work: settling snoozes, claiming urgent pushes, and quiet-agent alerts
// ---------------------------------------------------------------------------------------

/// Settles ended snoozes, then atomically claims every entry whose current surfacing is due
/// a push and hasn't had one: urgent entries, and normal entries raised by an agent or the
/// system. Claiming before HTTP delivery guarantees at-most-once pushes across concurrent
/// wakeups and restarts; failed deliveries are queued per device by `schedule_push_retry`.
///
/// Whether an entry asks, and when it surfaced, are worked out exactly as the API shows
/// them, so a due morning surfaces a task here as it does on Home.
pub fn claim_due_pushes(conn: &mut Connection, now: &str) -> Result<(usize, Vec<PushPayload>), ApiError> {
    let tx = immediate(conn)?;
    let settled = tx.execute(
        "UPDATE entries
         SET surfaced_at = CASE WHEN snoozed_until > surfaced_at THEN snoozed_until ELSE surfaced_at END,
             snoozed_until = NULL,
             quiet_level = CASE WHEN dismissed_at IS NULL THEN NULL ELSE quiet_level END
         WHERE snoozed_until IS NOT NULL AND snoozed_until <= ?1",
        params![now],
    )?;

    // A loose filter in SQL: anything with a level that could be asking. The rules are
    // State::asking and the due date, applied by `view`.
    let candidates: Vec<(i64, Option<String>)> = {
        let mut stmt = tx.prepare(
            "SELECT id, pushed_surfaced_at FROM entries
             WHERE deleted_at IS NULL AND parent_id IS NULL AND done_at IS NULL
               AND (attention != 'none' OR owner_attention != 'none')",
        )?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect::<Result<_, _>>()?
    };
    let clock = settings::clock(&tx)?;
    let mut due = Vec::new();
    for (id, pushed) in candidates {
        let entry = load(&tx, id)?.view(now, clock);
        // Urgent entries push whoever wrote them. A normal entry pushes when someone other than me
        // raised it (an agent, or the system for a quiet agent), including an agent raising my own
        // entry: capturing my own task shouldn't ping my phone. A due date makes a task ask on
        // Home, but doesn't raise the level it pushes at.
        let level = entry.agent_attention.max(entry.owner_attention);
        let non_owner_normal = entry.agent_attention == Level::Normal
            || (matches!(entry.author, Author::Agent { .. }) && entry.owner_attention == Level::Normal);
        let pushes = level == Level::Urgent || non_owner_normal;
        if entry.asking && pushes && pushed.as_deref().is_none_or(|p| p < entry.surfaced_at.as_str()) {
            due.push((id, entry.surfaced_at));
        }
    }
    due.sort_by(|a, b| a.1.cmp(&b.1).then(a.0.cmp(&b.0)));

    // Which devices get each push is decided at send time, so a surfacing is claimed once
    // whatever the devices are set to.
    let mut payloads = Vec::with_capacity(due.len());
    for (id, surfaced_at) in due {
        tx.execute("UPDATE entries SET pushed_surfaced_at = ?2 WHERE id = ?1", params![id, surfaced_at])?;
        // A new surfacing starts over: retries for the previous one are stale.
        tx.execute("DELETE FROM push_retries WHERE entry_id = ?1", params![id])?;
        if let Some(payload) = push_payload(&tx, id)? {
            payloads.push(payload);
        }
    }

    tx.commit()?;
    Ok((settled, payloads))
}

/// The push for an entry as it stands now: urgent if anyone asks at urgent, else normal.
fn push_payload(conn: &Connection, id: i64) -> Result<Option<PushPayload>, ApiError> {
    Ok(conn
        .query_row(
            "SELECT e.title, e.body, e.author_kind, a.name,
                    (e.attention = 'urgent' OR e.owner_attention = 'urgent')
             FROM entries e LEFT JOIN agents a ON a.id = e.agent_id
             WHERE e.id = ?1 AND e.deleted_at IS NULL",
            params![id],
            |row| {
                let (title, body, author_kind, agent_name, urgent): (String, String, String, Option<String>, bool) =
                    (row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?);
                Ok(PushPayload {
                    entry_id: id,
                    level: if urgent { Level::Urgent } else { Level::Normal },
                    title,
                    body: push_preview(&author_kind, agent_name.as_deref(), &body, urgent),
                    url: format!("/entries/{id}"),
                })
            },
        )
        .optional()?)
}

/// Delivery attempts per device before a transient failure is given up on.
pub const MAX_PUSH_ATTEMPTS: i64 = 5;

/// Minutes to wait after the given number of failed attempts.
fn push_backoff_minutes(attempts: i64) -> i64 {
    match attempts {
        1 => 1,
        2 => 5,
        3 => 15,
        _ => 60,
    }
}

/// Queues a retry for one device after a transient failure, `attempts` being how many
/// deliveries have now failed. Returns false once the attempt limit is reached.
pub fn schedule_push_retry(
    conn: &Connection,
    entry_id: i64,
    subscription_id: i64,
    attempts: i64,
    now: &str,
) -> Result<bool, ApiError> {
    if attempts >= MAX_PUSH_ATTEMPTS {
        return Ok(false);
    }
    let retry_at = stamp(
        DateTime::parse_from_rfc3339(now).map_err(|e| ApiError::Internal(e.into()))?.to_utc()
            + chrono::Duration::minutes(push_backoff_minutes(attempts)),
    );
    conn.execute(
        "INSERT INTO push_retries (entry_id, subscription_id, surfaced_at, attempts, retry_at)
         SELECT id, ?2, pushed_surfaced_at, ?3, ?4 FROM entries WHERE id = ?1 AND pushed_surfaced_at IS NOT NULL
         ON CONFLICT (entry_id, subscription_id) DO UPDATE SET
             surfaced_at = excluded.surfaced_at, attempts = excluded.attempts, retry_at = excluded.retry_at",
        params![entry_id, subscription_id, attempts, retry_at],
    )?;
    Ok(true)
}

/// A retry that is due: send `payload` to `subscription_id`, `attempts` having failed so far.
pub struct PushRetry {
    pub subscription_id: i64,
    pub attempts: i64,
    pub payload: PushPayload,
}

/// Takes the retries now due off the queue (so concurrent ticks don't both send them). Ones
/// whose entry has since been done, dismissed, snoozed, deleted or re-surfaced are dropped.
pub fn claim_push_retries(conn: &mut Connection, now: &str) -> Result<Vec<PushRetry>, ApiError> {
    let tx = immediate(conn)?;
    let rows: Vec<(i64, i64, String, i64)> = {
        let mut stmt = tx.prepare(
            "SELECT entry_id, subscription_id, surfaced_at, attempts FROM push_retries
             WHERE retry_at <= ?1 ORDER BY retry_at, entry_id, subscription_id",
        )?;
        let rows = stmt.query_map(params![now], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
        rows.collect::<Result<_, _>>()?
    };
    let mut retries = Vec::new();
    for (entry_id, subscription_id, surfaced_at, attempts) in rows {
        tx.execute(
            "DELETE FROM push_retries WHERE entry_id = ?1 AND subscription_id = ?2",
            params![entry_id, subscription_id],
        )?;
        let current: bool = tx.query_row(
            "SELECT deleted_at IS NULL AND done_at IS NULL AND dismissed_at IS NULL AND snoozed_until IS NULL
                    AND pushed_surfaced_at = ?2
             FROM entries WHERE id = ?1",
            params![entry_id, surfaced_at],
            |r| r.get(0),
        )?;
        if !current {
            continue;
        }
        if let Some(payload) = push_payload(&tx, entry_id)? {
            retries.push(PushRetry { subscription_id, attempts, payload });
        }
    }
    tx.commit()?;
    Ok(retries)
}

fn push_preview(author_kind: &str, agent_name: Option<&str>, body: &str, urgent: bool) -> String {
    let who = match author_kind {
        "agent" => agent_name.unwrap_or("Agent"),
        "system" => "Sidenote",
        _ if urgent => "Urgent",
        _ => "Due",
    };
    let line = body
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(|l| l.trim_start_matches(['#', '>', '-', '*', ' ']).trim())
        .filter(|l| !l.is_empty());
    match line {
        Some(text) => {
            let mut snippet: String = text.chars().take(140).collect();
            if text.chars().count() > 140 {
                snippet.push('…');
            }
            format!("{who}: {snippet}")
        }
        None => who.to_string(),
    }
}

/// Files one system note per quiet spell for agents that missed their expected interval,
/// and lowers the note's attention back to `none` once the agent returns (or its interval
/// is removed or it is revoked). Returns the number of new system notes filed.
/// Returns how many notes were filed and how many were cleared.
pub fn sync_quiet_agents(conn: &mut Connection, now: &str) -> Result<(usize, usize), ApiError> {
    let tx = immediate(conn)?;
    let rows: Vec<(i64, String, Option<i64>, Option<String>, String, Option<i64>, bool, bool)> = {
        let mut stmt = tx.prepare(
            "SELECT id, name, expected_interval_minutes, last_seen_at, created_at, quiet_entry_id,
                    revoked_at IS NULL,
                    revoked_at IS NULL
                    AND expected_interval_minutes IS NOT NULL
                    AND strftime('%Y-%m-%dT%H:%M:%fZ', COALESCE(last_seen_at, created_at),
                                 '+' || expected_interval_minutes || ' minutes') < ?1
             FROM agents
             WHERE (expected_interval_minutes IS NOT NULL AND revoked_at IS NULL)
                OR quiet_entry_id IS NOT NULL
             ORDER BY id",
        )?;
        let iter = stmt.query_map(params![now], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?))
        })?;
        iter.collect::<Result<_, _>>()?
    };

    let (mut filed, mut cleared) = (0, 0);
    for (agent_id, name, interval_mins, last_seen_at, created_at, quiet_entry_id, is_active, is_quiet) in rows {
        if is_quiet && quiet_entry_id.is_none() {
            let since = last_seen_at.as_deref().unwrap_or(&created_at);
            let elapsed = format_elapsed(since, now);
            let expected = format_interval(interval_mins.unwrap_or(60));
            let body = match &last_seen_at {
                Some(_) => format!("Expected to check in at least every {expected}. Last seen {elapsed} ago."),
                None => format!("Expected to check in at least every {expected}. It hasn't checked in since it was created {elapsed} ago."),
            };
            let content = Content {
                kind: Kind::Note,
                title: format!("{name} hasn't run in {elapsed}"),
                body,
                labels: vec![],
                due_on: None,
                attention: Level::Normal,
            };
            let entry_id = insert(&tx, Writer::System, now, State::fresh(content, None, Writer::System, now), None)?;
            tx.execute("UPDATE agents SET quiet_entry_id = ?2 WHERE id = ?1", params![agent_id, entry_id])?;
            filed += 1;
        } else if !is_quiet {
            if let Some(entry_id) = quiet_entry_id {
                tx.execute("UPDATE agents SET quiet_entry_id = NULL WHERE id = ?1", params![agent_id])?;
                cleared += 1;
                if let Ok(stored) = load(&tx, entry_id) {
                    if stored.state.deleted_at.is_none() && stored.state.attention != Level::None {
                        let returned = is_active && interval_mins.is_some();
                        let back_note = if returned {
                            let tz = settings::timezone(&tx)?;
                            DateTime::parse_from_rfc3339(now)
                                .ok()
                                .map(|dt| format!("\n\nBack at {}", dt.to_utc().with_timezone(&tz).format("%H:%M")))
                        } else {
                            None
                        };
                        write(&tx, entry_id, Writer::System, now, false, None, |old| {
                            let body = match &back_note {
                                Some(note) => format!("{}{note}", old.body),
                                None => old.body.clone(),
                            };
                            Ok(State { attention: Level::None, body, ..old.clone() })
                        })?;
                    }
                }
            }
        }
    }

    tx.commit()?;
    Ok((filed, cleared))
}

/// Opt-in weekly look-back: when `weekly_digest_enabled` is true, on Sunday at or after
/// `evening_hour` in the owner's timezone, files one `system` `report` entry summarizing
/// the last 7 days if one hasn't already been filed for this ISO week.
pub fn maybe_file_weekly_digest(conn: &mut Connection, now: &str) -> Result<bool, ApiError> {
    let tx = immediate(conn)?;
    if !settings::weekly_digest_enabled(&tx)? {
        return Ok(false);
    }
    let tz = settings::timezone(&tx)?;
    let hours = settings::day_hours(&tx)?;
    let now_dt = DateTime::parse_from_rfc3339(now)
        .map_err(|e| ApiError::Internal(e.into()))?
        .to_utc();
    let local = now_dt.with_timezone(&tz);
    if local.weekday() != chrono::Weekday::Sun || local.hour() < hours.evening {
        return Ok(false);
    }
    let week = local.format("%G-W%V").to_string();
    if settings::last_weekly_digest_week(&tx)?.as_deref() == Some(week.as_str()) {
        return Ok(false);
    }

    let since = stamp(now_dt - chrono::Duration::days(7));
    let today_str = local.format("%Y-%m-%d").to_string();

    // 1. Tasks completed in the last 7 days.
    let completed_tasks: Vec<String> = {
        let mut stmt = tx.prepare(
            "SELECT title FROM entries
             WHERE kind = 'task' AND parent_id IS NULL AND deleted_at IS NULL
               AND done_at IS NOT NULL AND done_at >= ?1
             ORDER BY done_at DESC, id DESC",
        )?;
        let rows = stmt.query_map(params![since], |r| r.get(0))?;
        rows.collect::<Result<_, _>>()?
    };

    // 2. Entries filed per agent in the last 7 days.
    let agent_counts: Vec<(String, i64)> = {
        let mut stmt = tx.prepare(
            "SELECT a.name, COUNT(*) FROM entries e
             JOIN agents a ON a.id = e.agent_id
             WHERE e.author_kind = 'agent' AND e.parent_id IS NULL AND e.deleted_at IS NULL
               AND e.created_at >= ?1
             GROUP BY a.id, a.name
             ORDER BY COUNT(*) DESC, a.name",
        )?;
        let rows = stmt.query_map(params![since], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<Result<_, _>>()?
    };

    // 3. Stale Context items.
    let stale_context: Vec<crate::context::Item> = crate::context::list(&tx, now, &today_str, false)?
        .into_iter()
        .filter(|i| i.stale && !i.lapsed)
        .collect();

    // 4. Unreviewed Observations.
    let unreviewed_obs: Vec<crate::observations::Observation> = crate::observations::list(
        &tx,
        now,
        &crate::observations::Filter { verdict: Some(None), agent: None },
    )?
    .into_iter()
    .filter(|o| !o.faded)
    .collect();

    let mut body = String::new();
    body.push_str(&format!("## Tasks completed ({})\n\n", completed_tasks.len()));
    if completed_tasks.is_empty() {
        body.push_str("None in the last 7 days.\n");
    } else {
        for title in &completed_tasks {
            body.push_str(&format!("- {title}\n"));
        }
    }

    body.push_str("\n## Entries filed by agents\n\n");
    if agent_counts.is_empty() {
        body.push_str("No agent entries in the last 7 days.\n");
    } else {
        for (name, count) in &agent_counts {
            body.push_str(&format!("- **{name}**: {count}\n"));
        }
    }

    body.push_str(&format!("\n## Stale Context items ({})\n\n", stale_context.len()));
    if stale_context.is_empty() {
        body.push_str("Everything in Context is fresh.\n");
    } else {
        for item in &stale_context {
            body.push_str(&format!("- [{}] {}\n", item.section.as_str(), item.title));
        }
    }

    body.push_str(&format!("\n## Unreviewed Observations ({})\n\n", unreviewed_obs.len()));
    if unreviewed_obs.is_empty() {
        body.push_str("No unreviewed observations.\n");
    } else {
        for obs in &unreviewed_obs {
            body.push_str(&format!("- **{}** ({})\n", obs.title, obs.agent.name));
        }
    }

    let content = Content {
        kind: Kind::Report,
        title: format!("Week in Sidenote · {today_str}"),
        body,
        labels: vec![],
        due_on: None,
        attention: Level::Normal,
    };
    insert(&tx, Writer::System, now, State::fresh(content, None, Writer::System, now), None)?;
    settings::set_last_weekly_digest_week(&tx, &week)?;
    tx.commit()?;
    Ok(true)
}

fn format_elapsed(since: &str, now: &str) -> String {
    let mins = match (DateTime::parse_from_rfc3339(since), DateTime::parse_from_rfc3339(now)) {
        (Ok(a), Ok(b)) => (b.to_utc() - a.to_utc()).num_minutes().max(1),
        _ => 1,
    };
    if mins < 60 {
        format!("{mins}m")
    } else if mins < 48 * 60 {
        format!("{}h", mins / 60)
    } else {
        format!("{}d", mins / (24 * 60))
    }
}

fn format_interval(mins: i64) -> String {
    match mins {
        60 => "hour".into(),
        1440 => "day".into(),
        10080 => "week".into(),
        m if m % 1440 == 0 => format!("{} days", m / 1440),
        m if m % 60 == 0 => format!("{} hours", m / 60),
        m => format!("{m} minutes"),
    }
}
