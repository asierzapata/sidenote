//! Destinations and deliveries: how entries leave the app.
//!
//! A destination is a place outside the app where an entry can reach me: a device that takes
//! pushes, a ticket printer. The app itself isn't one; it always has everything. When an
//! entry surfaces (filed, raised, back from a snooze, due), `route` creates a delivery for
//! every destination with a filter that matches it. `claim` hands due deliveries to the
//! scheduler, which sends them, and `finish` records what came of each.
//!
//! What sets one channel apart from another is in `Channel`: which length of an entry it
//! sends, how long a delivery is worth making, and what to do after a crash.

use chrono::{DateTime, Duration, Utc};
use rusqlite::{Connection, OptionalExtension, Row, Transaction, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::db::stamp;
use crate::entries::{self, Level, Surfacing};
use crate::error::ApiError;
use crate::printer::{self, Refusal};
use crate::push::{self, PushPayload, Subscription};
use crate::{keys, settings, ticket};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    /// A browser that takes web pushes. Sends the title. Set up from the device itself.
    Push,
    /// A ticket printer. Sends the title and the summary.
    Printer,
}

impl Channel {
    fn as_str(self) -> &'static str {
        match self {
            Channel::Push => "push",
            Channel::Printer => "printer",
        }
    }

    fn parse(s: &str) -> rusqlite::Result<Channel> {
        match s {
            "push" => Ok(Channel::Push),
            "printer" => Ok(Channel::Printer),
            other => Err(rusqlite::Error::InvalidColumnType(0, other.to_string(), rusqlite::types::Type::Text)),
        }
    }

    /// Whether an entry goes there only once, however often it surfaces. Paper stays.
    fn once(self) -> bool {
        self == Channel::Printer
    }

    /// How long after an entry surfaces it's still worth delivering.
    fn lifetime(self) -> Option<Duration> {
        match self {
            Channel::Push => None,
            Channel::Printer => Some(Duration::hours(4)),
        }
    }

    /// When to try again after `attempts` failures, or `None` to give up. A printer's
    /// computer can be off for hours, so there only the lifetime ends it.
    fn backoff(self, attempts: i64) -> Option<Duration> {
        let minutes = match (self, attempts) {
            (Channel::Push, 5..) => return None,
            (_, ..=1) => 1,
            (_, 2) => 5,
            (Channel::Push, 3) => 15,
            (Channel::Push, _) => 60,
            (Channel::Printer, _) => 10,
        };
        Some(Duration::minutes(minutes))
    }
}

/// What a destination receives: entries at `min_level` or above, with `label` if it's set.
/// `none` is everything.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Filter {
    pub min_level: Level,
    pub label: Option<String>,
}

impl Filter {
    fn takes(&self, s: &Surfacing) -> bool {
        s.level >= self.min_level && self.label.as_ref().is_none_or(|l| s.entry.labels.contains(l))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Working,
    /// The last attempts failed for a reason that passes on its own.
    Retrying,
    /// Something only I can fix; see `problem`.
    NeedsYou,
    Off,
}

/// A destination as the API shows it. The token is never here, only whether there is one.
#[derive(Clone, Debug, Serialize)]
pub struct Destination {
    pub id: i64,
    pub channel: Channel,
    pub name: String,
    pub enabled: bool,
    pub status: Status,
    pub problem: Option<String>,
    pub filters: Vec<Filter>,
    /// A push device's browser, and the address that identifies it.
    pub user_agent: Option<String>,
    pub endpoint: Option<String>,
    /// Where a printer is.
    pub address: Option<String>,
    pub has_token: bool,
    pub created_at: String,
    pub last_ok_at: Option<String>,
}

fn from_row(row: &Row) -> rusqlite::Result<Destination> {
    let enabled: bool = row.get(3)?;
    let problem: Option<String> = row.get(4)?;
    let config: Value = serde_json::from_str(&row.get::<_, String>(5)?).unwrap_or_default();
    let status = match (enabled, &problem, row.get(9)?) {
        (false, ..) => Status::Off,
        (true, Some(_), _) => Status::NeedsYou,
        (true, None, true) => Status::Retrying,
        (true, None, false) => Status::Working,
    };
    Ok(Destination {
        id: row.get(0)?,
        channel: Channel::parse(&row.get::<_, String>(1)?)?,
        name: row.get(2)?,
        enabled,
        status,
        problem,
        filters: Vec::new(),
        address: config["address"].as_str().map(str::to_string),
        has_token: row.get(6)?,
        created_at: row.get(7)?,
        last_ok_at: row.get(8)?,
        user_agent: row.get(10)?,
        endpoint: row.get(11)?,
    })
}

pub fn list(conn: &Connection) -> Result<Vec<Destination>, ApiError> {
    let mut destinations: Vec<Destination> = conn
        .prepare(
            "SELECT d.id, d.channel, d.name, d.enabled, d.problem, d.config, d.secret IS NOT NULL, d.created_at, d.last_ok_at,
                    EXISTS (SELECT 1 FROM deliveries v WHERE v.destination_id = d.id AND v.state = 'waiting' AND v.attempts > 0),
                    p.user_agent, p.endpoint
             FROM destinations d LEFT JOIN push_subscriptions p ON p.id = d.id ORDER BY d.id",
        )?
        .query_map([], from_row)?
        .collect::<Result<_, _>>()?;
    let mut filters = conn.prepare(
        "SELECT f.min_level, l.name FROM destination_filters f LEFT JOIN labels l ON l.id = f.label_id
         WHERE f.destination_id = ?1 ORDER BY f.id",
    )?;
    for d in &mut destinations {
        d.filters = filters
            .query_map([d.id], |r| Ok(Filter { min_level: Level::parse(&r.get::<_, String>(0)?)?, label: r.get(1)? }))?
            .collect::<Result<_, _>>()?;
    }
    Ok(destinations)
}

pub fn get(conn: &Connection, id: i64) -> Result<Destination, ApiError> {
    list(conn)?.into_iter().find(|d| d.id == id).ok_or(ApiError::NotFound)
}

fn immediate(conn: &mut Connection) -> Result<Transaction<'_>, ApiError> {
    Ok(conn.transaction_with_behavior(TransactionBehavior::Immediate)?)
}

fn time(at: &str) -> Result<DateTime<Utc>, ApiError> {
    Ok(DateTime::parse_from_rfc3339(at).map_err(|e| ApiError::Internal(e.into()))?.to_utc())
}

fn save_filters(tx: &Transaction, id: i64, filters: &[Filter]) -> Result<(), ApiError> {
    tx.execute("DELETE FROM destination_filters WHERE destination_id = ?1", [id])?;
    for f in filters {
        // A label nothing carries yet is fine: it's waiting for the agent that will use it.
        if let Some(label) = &f.label {
            tx.execute("INSERT OR IGNORE INTO labels (name) VALUES (?1)", [label])?;
        }
        tx.execute(
            "INSERT INTO destination_filters (destination_id, min_level, label_id)
             VALUES (?1, ?2, (SELECT id FROM labels WHERE name = ?3))",
            params![id, f.min_level.as_str(), f.label],
        )?;
    }
    Ok(())
}

/// A printer's address and token, and where Sidenote was when I entered them: its public
/// address, which the scheduler has no request to learn from.
pub struct NewConnection {
    pub address: Option<String>,
    pub token: Option<String>,
    pub link_base: Option<String>,
}

pub fn insert(
    tx: &Transaction,
    now: &str,
    channel: Channel,
    name: &str,
    config: Option<Value>,
    secret: Option<&str>,
    filters: &[Filter],
) -> Result<i64, ApiError> {
    let id = tx.query_row(
        "INSERT INTO destinations (channel, name, config, secret, active_since, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5) RETURNING id",
        params![channel.as_str(), name, config.unwrap_or_else(|| json!({})).to_string(), secret, now],
        |r| r.get(0),
    )?;
    save_filters(tx, id, filters)?;
    Ok(id)
}

pub fn create_printer(
    conn: &mut Connection,
    now: &str,
    name: &str,
    to: printer::Connection,
    link_base: Option<String>,
    filters: &[Filter],
) -> Result<Destination, ApiError> {
    let tx = immediate(conn)?;
    let config = json!({ "address": to.address, "link_base": link_base });
    let id = insert(&tx, now, Channel::Printer, name, Some(config), Some(&to.token), filters)?;
    let created = get(&tx, id)?;
    tx.commit()?;
    Ok(created)
}

#[derive(Default)]
pub struct Patch {
    pub name: Option<String>,
    pub enabled: Option<bool>,
    pub filters: Option<Vec<Filter>>,
    pub connection: Option<NewConnection>,
}

pub fn patch(conn: &mut Connection, now: &str, id: i64, p: Patch) -> Result<Destination, ApiError> {
    let tx = immediate(conn)?;
    let old = get(&tx, id)?;
    if let Some(name) = &p.name {
        if name.is_empty() && old.channel != Channel::Push {
            return Err(ApiError::BadRequest("name can't be empty".into()));
        }
        tx.execute("UPDATE destinations SET name = ?2 WHERE id = ?1", params![id, name])?;
    }
    if let Some(new) = p.connection {
        if old.channel != Channel::Printer {
            return Err(ApiError::BadRequest("only a printer has an address and a token".into()));
        }
        let address = new.address.or_else(|| old.address.clone());
        // Otherwise whoever answers at the new address would be handed the old token.
        if address != old.address && new.token.is_none() {
            return Err(ApiError::BadRequest("enter the token again to change the address".into()));
        }
        tx.execute(
            "UPDATE destinations SET config = ?2, secret = COALESCE(?3, secret) WHERE id = ?1",
            params![id, json!({ "address": address, "link_base": new.link_base }).to_string(), new.token],
        )?;
        clear_problem(&tx, now, id)?;
    }
    let filters_changed = p.filters.as_ref().is_some_and(|f| *f != old.filters);
    if let Some(filters) = p.filters.filter(|_| filters_changed) {
        save_filters(&tx, id, &filters)?;
    }
    let enabled = p.enabled.unwrap_or(old.enabled);
    if filters_changed || (enabled && !old.enabled) {
        tx.execute("UPDATE destinations SET active_since = ?2 WHERE id = ?1", params![id, now])?;
    }
    if enabled != old.enabled {
        tx.execute("UPDATE destinations SET enabled = ?2 WHERE id = ?1", params![id, enabled])?;
        if !enabled {
            tx.execute(
                "UPDATE deliveries SET state = 'dropped', error = 'Turned off before it was sent.', payload = NULL, finished_at = ?2
                 WHERE destination_id = ?1 AND state = 'waiting'",
                params![id, now],
            )?;
            settle_problem_note(&tx, now, id)?;
        }
    }
    let patched = get(&tx, id)?;
    tx.commit()?;
    Ok(patched)
}

pub fn delete(conn: &mut Connection, now: &str, id: i64) -> Result<(), ApiError> {
    let tx = immediate(conn)?;
    settle_problem_note(&tx, now, id)?;
    if tx.execute("DELETE FROM destinations WHERE id = ?1", [id])? == 0 {
        return Err(ApiError::NotFound);
    }
    tx.commit()?;
    Ok(())
}

fn settle_problem_note(tx: &Transaction, now: &str, id: i64) -> Result<(), ApiError> {
    let note: Option<i64> = tx
        .query_row("SELECT problem_entry_id FROM destinations WHERE id = ?1", [id], |r| r.get(0))
        .optional()?
        .flatten();
    if let Some(note) = note {
        entries::settle_system_note(tx, now, note)?;
        tx.execute("UPDATE destinations SET problem_entry_id = NULL WHERE id = ?1", [id])?;
    }
    Ok(())
}

/// It works again: what was held back can go now.
fn clear_problem(tx: &Transaction, now: &str, id: i64) -> Result<(), ApiError> {
    settle_problem_note(tx, now, id)?;
    tx.execute("UPDATE destinations SET problem = NULL WHERE id = ?1", [id])?;
    tx.execute("UPDATE deliveries SET next_attempt_at = ?2 WHERE destination_id = ?1 AND state = 'waiting'", params![id, now])?;
    Ok(())
}

/// Records what a check or a test I asked for found. I'm looking at it, so no note is filed.
pub fn record_check(conn: &mut Connection, now: &str, id: i64, result: &Result<String, Refusal>) -> Result<(), ApiError> {
    let tx = immediate(conn)?;
    match result {
        Ok(_) => {
            clear_problem(&tx, now, id)?;
            tx.execute("UPDATE destinations SET last_ok_at = ?2 WHERE id = ?1", params![id, now])?;
        }
        Err(Refusal::NeedsOwner(problem)) => {
            tx.execute("UPDATE destinations SET problem = ?2 WHERE id = ?1", params![id, problem])?;
        }
        Err(_) => {}
    }
    tx.commit()?;
    Ok(())
}

/// How to reach a printer, token included. Only for sending: never answered by the API.
pub fn printer_connection(conn: &Connection, id: i64) -> Result<printer::Connection, ApiError> {
    let (channel, config, secret): (String, String, Option<String>) = conn
        .query_row("SELECT channel, config, secret FROM destinations WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()?
        .ok_or(ApiError::NotFound)?;
    if Channel::parse(&channel)? != Channel::Printer {
        return Err(ApiError::BadRequest("only a printer has a connection to check".into()));
    }
    let config: Value = serde_json::from_str(&config).unwrap_or_default();
    Ok(printer::Connection {
        address: config["address"].as_str().unwrap_or_default().to_string(),
        token: secret.unwrap_or_default(),
    })
}

// ---------------------------------------------------------------------------------------
// Deliveries
// ---------------------------------------------------------------------------------------

/// A delivery as the destination's page shows it.
#[derive(Debug, Serialize)]
pub struct Delivery {
    pub id: i64,
    pub entry_id: i64,
    pub title: String,
    pub state: String,
    pub attempts: i64,
    pub next_attempt_at: Option<String>,
    pub error: Option<String>,
    pub created_at: String,
    pub finished_at: Option<String>,
}

/// A destination's latest deliveries, newest first.
pub fn deliveries(conn: &Connection, id: i64) -> Result<Vec<Delivery>, ApiError> {
    get(conn, id)?;
    let mut stmt = conn.prepare(
        "SELECT v.id, v.entry_id, e.title, v.state, v.attempts,
                CASE WHEN v.state = 'waiting' THEN v.next_attempt_at END, v.error, v.created_at, v.finished_at
         FROM deliveries v JOIN entries e ON e.id = v.entry_id
         WHERE v.destination_id = ?1 AND e.deleted_at IS NULL ORDER BY v.id DESC LIMIT 20",
    )?;
    let rows = stmt.query_map([id], |r| {
        Ok(Delivery {
            id: r.get(0)?,
            entry_id: r.get(1)?,
            title: r.get(2)?,
            state: r.get(3)?,
            attempts: r.get(4)?,
            next_attempt_at: r.get(5)?,
            error: r.get(6)?,
            created_at: r.get(7)?,
            finished_at: r.get(8)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[derive(Debug, Default)]
pub struct Routed {
    pub snoozes_ended: usize,
    /// Entries that surfaced asking for me.
    pub asking: Vec<i64>,
}

/// Creates the deliveries for everything that surfaced since the last time. One transaction,
/// so a surfacing is routed exactly once.
pub fn route(conn: &mut Connection, now: &str) -> Result<Routed, ApiError> {
    let tx = immediate(conn)?;
    let mut routed = Routed { snoozes_ended: entries::settle_snoozes(&tx, now)?, asking: Vec::new() };
    let surfaced = entries::take_surfacings(&tx, now)?;
    if !surfaced.is_empty() {
        let mut targets = Vec::new();
        for d in list(&tx)?.into_iter().filter(|d| d.enabled) {
            let since: String = tx.query_row("SELECT active_since FROM destinations WHERE id = ?1", [d.id], |r| r.get(0))?;
            targets.push((d, since));
        }
        for s in &surfaced {
            if s.level > Level::None {
                routed.asking.push(s.entry.id);
            }
            // A new surfacing starts over: what waits for the previous one is stale.
            let at = &s.entry.surfaced_at;
            let mut reached = false;
            for (d, since) in &targets {
                if !d.filters.iter().any(|f| f.takes(s)) || at < since {
                    continue;
                }
                reached = true;
                if d.channel.once() {
                    // Already printed, or on its way: that one stands for this surfacing too.
                    let kept = tx.execute(
                        "UPDATE deliveries SET surfaced_at = ?3
                         WHERE destination_id = ?1 AND entry_id = ?2 AND state IN ('waiting', 'sending', 'sent')",
                        params![d.id, s.entry.id, at],
                    )?;
                    if kept > 0 {
                        continue;
                    }
                }
                tx.execute(
                    "UPDATE deliveries SET state = 'dropped', error = 'It came up again before this was sent.', finished_at = ?3
                     WHERE destination_id = ?1 AND entry_id = ?2 AND state = 'waiting'",
                    params![d.id, s.entry.id, now],
                )?;
                let expires_at = d.channel.lifetime().map(|l| Ok::<_, ApiError>(stamp(time(at)? + l))).transpose()?;
                tx.execute(
                    "INSERT INTO deliveries (destination_id, entry_id, surfaced_at, state, next_attempt_at, expires_at, created_at)
                     VALUES (?1, ?2, ?3, 'waiting', ?4, ?5, ?4)",
                    params![d.id, s.entry.id, at, now, expires_at],
                )?;
            }
            if !reached && s.level == Level::Urgent {
                tracing::warn!(entry_id = s.entry.id, destinations = targets.len(), "urgent entry reached no destination: none takes it");
            }
        }
    }
    tx.commit()?;
    Ok(routed)
}

pub enum Parcel {
    Push(Box<Subscription>, PushPayload),
    /// `key` and `body` are the same on every attempt, so a retry never prints twice.
    Ticket { to: printer::Connection, key: String, body: String },
}

/// A delivery to make now.
pub struct Job {
    pub id: i64,
    pub destination_id: i64,
    pub entry_id: i64,
    pub parcel: Parcel,
}

/// Takes the deliveries now due on `channel`, so concurrent passes don't both send them.
/// Ones that no longer make sense are dropped: the entry was dealt with or surfaced again,
/// the destination stopped taking it, or it's too late.
pub fn claim(conn: &mut Connection, now: &str, channel: Channel) -> Result<Vec<Job>, ApiError> {
    let tx = immediate(conn)?;
    tx.execute(
        "UPDATE deliveries SET state = 'dropped', payload = NULL, finished_at = ?1,
                error = 'Not sent in time.' || COALESCE(' ' || error, '')
         WHERE state = 'waiting' AND expires_at <= ?1",
        params![now],
    )?;
    type Due = (i64, i64, i64, String, Option<String>, Option<String>);
    let due: Vec<Due> = tx
        .prepare(
            "SELECT v.id, v.destination_id, v.entry_id, v.surfaced_at, v.payload, v.expires_at
             FROM deliveries v JOIN destinations d ON d.id = v.destination_id
             WHERE v.state = 'waiting' AND v.next_attempt_at <= ?1 AND d.channel = ?2 AND d.enabled AND d.problem IS NULL
             ORDER BY v.next_attempt_at, v.id",
        )?
        .query_map(params![now, channel.as_str()], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))?
        .collect::<Result<_, _>>()?;
    let mut jobs = Vec::new();
    for (id, destination_id, entry_id, surfaced_at, payload, expires_at) in due {
        let destination = get(&tx, destination_id)?;
        let current = entries::still_surfaced(&tx, entry_id, &surfaced_at, now)?;
        let Some(s) = current.filter(|s| destination.filters.iter().any(|f| f.takes(s))) else {
            tx.execute(
                "UPDATE deliveries SET state = 'dropped', payload = NULL, finished_at = ?2,
                        error = 'No longer needed: the entry changed or was dealt with first.' WHERE id = ?1",
                params![id, now],
            )?;
            continue;
        };
        let parcel = match channel {
            Channel::Push => Parcel::Push(
                Box::new(push::subscription(&tx, destination_id)?),
                PushPayload {
                    entry_id,
                    level: s.level,
                    title: s.entry.title.clone(),
                    body: entries::preview(&s.entry, s.level),
                    url: format!("/entries/{entry_id}"),
                },
            ),
            Channel::Printer => {
                let saved = match payload {
                    Some(saved) => saved,
                    None => {
                        let config: String =
                            tx.query_row("SELECT config FROM destinations WHERE id = ?1", [destination_id], |r| r.get(0))?;
                        let config: Value = serde_json::from_str(&config).unwrap_or_default();
                        let body = ticket::for_entry(
                            &s.entry,
                            config["link_base"].as_str(),
                            settings::timezone(&tx)?,
                            expires_at.as_deref().unwrap_or(now),
                        );
                        let saved = json!({ "key": keys::generate_ticket(), "body": body.to_string() }).to_string();
                        tx.execute("UPDATE deliveries SET payload = ?2 WHERE id = ?1", params![id, saved])?;
                        saved
                    }
                };
                let saved: Value = serde_json::from_str(&saved).map_err(|e| ApiError::Internal(e.into()))?;
                Parcel::Ticket {
                    to: printer_connection(&tx, destination_id)?,
                    key: saved["key"].as_str().unwrap_or_default().to_string(),
                    body: saved["body"].as_str().unwrap_or_default().to_string(),
                }
            }
        };
        tx.execute("UPDATE deliveries SET state = 'sending' WHERE id = ?1", [id])?;
        jobs.push(Job { id, destination_id, entry_id, parcel });
    }
    tx.commit()?;
    Ok(jobs)
}

pub enum Outcome {
    /// Taken, with the other side's id for it.
    Sent(Option<String>),
    Retry(String),
    /// Like `Retry`, after at least this many minutes.
    RetryLater(String, i64),
    Failed(String),
    /// Held until I fix the destination.
    NeedsOwner(String),
}

/// Records what came of a delivery. Returns whether it's over.
pub fn finish(conn: &mut Connection, now: &str, id: i64, channel: Channel, outcome: Outcome) -> Result<bool, ApiError> {
    let tx = immediate(conn)?;
    let row: Option<(i64, i64)> = tx
        .query_row("SELECT destination_id, attempts FROM deliveries WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    // Removed while it was being sent.
    let Some((destination_id, attempts)) = row else { return Ok(true) };
    let attempts = attempts + 1;
    let end = |state: &str, error: Option<&str>, remote_id: Option<&str>| {
        tx.execute(
            "UPDATE deliveries SET state = ?2, attempts = ?3, error = ?4, remote_id = ?5, payload = NULL, finished_at = ?6 WHERE id = ?1",
            params![id, state, attempts, error, remote_id, now],
        )
    };
    let wait = |error: &str, next: DateTime<Utc>| {
        tx.execute(
            "UPDATE deliveries SET state = 'waiting', attempts = ?2, error = ?3, next_attempt_at = ?4 WHERE id = ?1",
            params![id, attempts, error, stamp(next)],
        )
    };
    let over = match outcome {
        Outcome::Sent(remote_id) => {
            end("sent", None, remote_id.as_deref())?;
            tx.execute("UPDATE destinations SET last_ok_at = ?2 WHERE id = ?1", params![destination_id, now])?;
            true
        }
        Outcome::Failed(error) => {
            end("failed", Some(&error), None)?;
            true
        }
        Outcome::Retry(error) => match channel.backoff(attempts) {
            Some(after) => {
                wait(&error, time(now)? + after)?;
                false
            }
            None => {
                end("failed", Some(&error), None)?;
                true
            }
        },
        Outcome::RetryLater(error, minutes) => {
            wait(&error, time(now)? + Duration::minutes(minutes))?;
            false
        }
        Outcome::NeedsOwner(problem) => {
            wait(&problem, time(now)?)?;
            let (name, known): (String, bool) = tx.query_row(
                "SELECT name, problem IS NOT NULL FROM destinations WHERE id = ?1",
                [destination_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if !known {
                let note = entries::file_system_note(&tx, now, format!("{name} needs you"), problem.clone())?;
                tx.execute(
                    "UPDATE destinations SET problem = ?2, problem_entry_id = ?3 WHERE id = ?1",
                    params![destination_id, problem, note],
                )?;
            }
            false
        }
    };
    tx.commit()?;
    Ok(over)
}

/// Run once at startup: settles deliveries that were being sent when Sidenote stopped. A
/// ticket goes out again, since the printer knows it by its key. A push may already have
/// arrived and has no such key, so it isn't repeated.
pub fn recover(conn: &Connection, now: &str) -> Result<(), ApiError> {
    conn.execute(
        "UPDATE deliveries SET state = 'waiting', next_attempt_at = ?1
         WHERE state = 'sending' AND destination_id IN (SELECT id FROM destinations WHERE channel = 'printer')",
        params![now],
    )?;
    conn.execute(
        "UPDATE deliveries SET state = 'failed', error = 'Sidenote restarted while sending it.', finished_at = ?1 WHERE state = 'sending'",
        params![now],
    )?;
    Ok(())
}

/// Forgets deliveries that ended over a month ago. What was printed stays on record: that's
/// how an old entry coming back isn't printed again.
pub fn prune(conn: &Connection, now: &str) -> Result<(), ApiError> {
    conn.execute(
        "DELETE FROM deliveries WHERE finished_at < ?1
           AND (state != 'sent' OR destination_id NOT IN (SELECT id FROM destinations WHERE channel = 'printer'))",
        params![stamp(time(now)? - Duration::days(30))],
    )?;
    Ok(())
}
