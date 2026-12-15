//! Observations: what agents notice about my work. An agent writes a short claim it inferred,
//! with evidence, under a key of its own; posting the key again updates it and counts as
//! seeing it again. They never reach the feed. Every agent reads all of them, after my own
//! Context. My verdicts (confirm, correct, dismiss, adopt) are how I steer them. See
//! docs/observations.md.

use chrono::{DateTime, Duration, Utc};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::Serialize;

use crate::context::{self, AgentRef, Section};
use crate::error::ApiError;
use crate::markdown;

/// An unreviewed observation no run has reaffirmed for this long fades: agents stop reading it.
const FADES_AFTER_DAYS: i64 = 30;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Verdict {
    Confirmed,
    Corrected,
    Dismissed,
    Adopted,
}

impl Verdict {
    pub fn as_str(self) -> &'static str {
        match self {
            Verdict::Confirmed => "confirmed",
            Verdict::Corrected => "corrected",
            Verdict::Dismissed => "dismissed",
            Verdict::Adopted => "adopted",
        }
    }

    pub fn parse(s: &str) -> Option<Verdict> {
        [Verdict::Confirmed, Verdict::Corrected, Verdict::Dismissed, Verdict::Adopted]
            .into_iter()
            .find(|v| v.as_str() == s)
    }
}

#[derive(Debug, Serialize)]
pub struct Observation {
    pub id: i64,
    pub agent: AgentRef,
    pub key: String,
    pub section: Section,
    pub title: String,
    pub body: String,
    /// Sanitized HTML of the body, for the web app.
    pub body_html: String,
    /// The Context item it bears on.
    pub about_item_id: Option<i64>,
    pub seen_count: i64,
    pub last_seen_at: String,
    pub verdict: Option<Verdict>,
    pub verdict_note: Option<String>,
    pub verdict_at: Option<String>,
    pub adopted_item_id: Option<i64>,
    pub created_at: String,
    pub updated_at: String,
    /// Unreviewed and not reaffirmed for 30 days: agents no longer read it.
    pub faded: bool,
}

pub struct Input {
    pub key: String,
    pub section: Section,
    pub title: String,
    pub body: String,
    pub about_item_id: Option<i64>,
}

const SELECT: &str = "SELECT o.id, o.agent_id, a.name, a.color, o.key, o.section, o.title, o.body, o.about_item_id,
        o.seen_count, o.last_seen_at, o.verdict, o.verdict_note, o.verdict_at, o.adopted_item_id,
        o.created_at, o.updated_at
    FROM observations o JOIN agents a ON a.id = o.agent_id";

fn parse_time(at: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(at).map(|t| t.to_utc()).unwrap_or_default()
}

fn from_row(row: &Row, now: DateTime<Utc>) -> rusqlite::Result<Observation> {
    let section: String = row.get(5)?;
    let body: String = row.get(7)?;
    let last_seen_at: String = row.get(10)?;
    let verdict: Option<String> = row.get(11)?;
    let verdict = verdict.as_deref().and_then(Verdict::parse);
    Ok(Observation {
        id: row.get(0)?,
        agent: AgentRef { id: row.get(1)?, name: row.get(2)?, color: row.get(3)? },
        key: row.get(4)?,
        section: Section::parse(&section).unwrap_or(Section::Now),
        title: row.get(6)?,
        body_html: markdown::render(&body),
        body,
        about_item_id: row.get(8)?,
        seen_count: row.get(9)?,
        faded: verdict.is_none() && parse_time(&last_seen_at) + Duration::days(FADES_AFTER_DAYS) < now,
        last_seen_at,
        verdict,
        verdict_note: row.get(12)?,
        verdict_at: row.get(13)?,
        adopted_item_id: row.get(14)?,
        created_at: row.get(15)?,
        updated_at: row.get(16)?,
    })
}

pub fn get(conn: &Connection, now: &str, id: i64) -> Result<Observation, ApiError> {
    let at = parse_time(now);
    conn.query_row(&format!("{SELECT} WHERE o.id = ?1 AND o.withdrawn_at IS NULL"), params![id], |row| from_row(row, at))
        .optional()?
        .ok_or(ApiError::NotFound)
}

#[derive(Default)]
pub struct Filter {
    /// `Some(None)`: only unreviewed ones.
    pub verdict: Option<Option<Verdict>>,
    pub agent: Option<String>,
}

/// Newest understanding first: by the last run that reaffirmed it.
pub fn list(conn: &Connection, now: &str, f: &Filter) -> Result<Vec<Observation>, ApiError> {
    let at = parse_time(now);
    let verdict = f.verdict.map(|v| v.map_or("none", Verdict::as_str));
    let mut stmt = conn.prepare(&format!(
        "{SELECT} WHERE o.withdrawn_at IS NULL
           AND (?1 IS NULL OR COALESCE(o.verdict, 'none') = ?1)
           AND (?2 IS NULL OR a.name = ?2)
         ORDER BY o.last_seen_at DESC, o.id DESC"
    ))?;
    let rows = stmt.query_map(params![verdict, f.agent], |row| from_row(row, at))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn check_about(conn: &Connection, about: Option<i64>) -> Result<(), ApiError> {
    let Some(id) = about else { return Ok(()) };
    let exists = conn.query_row("SELECT 1 FROM context_items WHERE id = ?1", params![id], |_| Ok(())).optional()?;
    match exists {
        Some(()) => Ok(()),
        None => Err(ApiError::BadRequest(format!("there's no context item with id {id}"))),
    }
}

/// Creates the agent's observation, or updates the one with this key and counts it as seen
/// again. My verdict always stays. Returns whether it was new.
pub fn upsert(conn: &mut Connection, now: &str, agent_id: i64, input: Input) -> Result<(Observation, bool), ApiError> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    check_about(&tx, input.about_item_id)?;
    let existing: Option<(i64, String, String, String, Option<i64>)> = tx
        .query_row(
            "SELECT id, section, title, body, about_item_id FROM observations
             WHERE agent_id = ?1 AND key = ?2 AND withdrawn_at IS NULL",
            params![agent_id, input.key],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
        )
        .optional()?;
    let (id, created) = match existing {
        Some((id, section, title, body, about)) => {
            let changed = section != input.section.as_str()
                || title != input.title
                || body != input.body
                || about != input.about_item_id;
            tx.execute(
                "UPDATE observations SET section = ?2, title = ?3, body = ?4, about_item_id = ?5,
                        seen_count = seen_count + 1, last_seen_at = ?6,
                        updated_at = CASE WHEN ?7 THEN ?6 ELSE updated_at END
                 WHERE id = ?1",
                params![id, input.section.as_str(), input.title, input.body, input.about_item_id, now, changed],
            )?;
            (id, false)
        }
        None => {
            let id = tx.query_row(
                "INSERT INTO observations (agent_id, key, section, title, body, about_item_id, last_seen_at, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?7) RETURNING id",
                params![agent_id, input.key, input.section.as_str(), input.title, input.body, input.about_item_id, now],
                |row| row.get(0),
            )?;
            (id, true)
        }
    };
    let observation = get(&tx, now, id)?;
    tx.commit()?;
    Ok((observation, created))
}

/// An agent takes back its own observation. Its key is free again.
pub fn withdraw(conn: &Connection, now: &str, agent_id: i64, id: i64) -> Result<(), ApiError> {
    let owner: Option<i64> = conn
        .query_row("SELECT agent_id FROM observations WHERE id = ?1 AND withdrawn_at IS NULL", params![id], |row| row.get(0))
        .optional()?;
    match owner {
        None => Err(ApiError::NotFound),
        Some(owner) if owner != agent_id => Err(ApiError::Forbidden),
        Some(_) => {
            conn.execute("UPDATE observations SET withdrawn_at = ?2 WHERE id = ?1", params![id, now])?;
            Ok(())
        }
    }
}

/// My verdict, or `None` to take it back. Adopting copies the observation into my Context
/// as a line of my own.
pub fn set_verdict(
    conn: &mut Connection,
    now: &str,
    today: &str,
    id: i64,
    verdict: Option<Verdict>,
    note: Option<String>,
) -> Result<Observation, ApiError> {
    let note = note.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    match (verdict, &note) {
        (Some(Verdict::Corrected), None) => {
            return Err(ApiError::BadRequest("a correction needs a note saying what's actually true".into()));
        }
        (Some(Verdict::Corrected), Some(_)) => {}
        (_, Some(_)) => return Err(ApiError::BadRequest("only a correction takes a note".into())),
        _ => {}
    }
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let current = get(&tx, now, id)?;
    let adopted = if verdict == Some(Verdict::Adopted) {
        match current.adopted_item_id {
            Some(item) => Some(item),
            None => {
                let content = context::Content {
                    section: current.section,
                    title: current.title.clone(),
                    body: current.body.clone(),
                    status: None,
                    label: None,
                    due_on: None,
                    agent_id: None,
                };
                Some(context::create_in_tx(&tx, now, today, content)?.id)
            }
        }
    } else {
        current.adopted_item_id
    };
    tx.execute(
        "UPDATE observations SET verdict = ?2, verdict_note = ?3, verdict_at = ?4, adopted_item_id = ?5 WHERE id = ?1",
        params![id, verdict.map(Verdict::as_str), note, verdict.map(|_| now), adopted],
    )?;
    let updated = get(&tx, now, id)?;
    tx.commit()?;
    Ok(updated)
}

fn day(at: &str) -> &str {
    at.get(0..10).unwrap_or(at)
}

fn bold(title: &str) -> String {
    format!("**{}**", title.replace('*', "\\*"))
}

fn indented(out: &mut String, text: &str) {
    let text = text.trim();
    if text.is_empty() {
        return;
    }
    out.push('\n');
    for line in text.lines() {
        if line.trim().is_empty() {
            out.push('\n');
        } else {
            out.push_str(&format!("  {line}\n"));
        }
    }
}

/// The part of `/context.md` agents wrote: confirmed observations, then unconfirmed ones,
/// then what my owner corrected or dismissed. Empty when there's nothing to say.
pub fn markdown_part(conn: &Connection, now: &str) -> Result<String, ApiError> {
    let all = list(conn, now, &Filter::default())?;
    let confirmed: Vec<&Observation> = all.iter().filter(|o| o.verdict == Some(Verdict::Confirmed)).collect();
    let open: Vec<&Observation> = all.iter().filter(|o| o.verdict.is_none() && !o.faded).collect();
    let refused: Vec<&Observation> = all
        .iter()
        .filter(|o| matches!(o.verdict, Some(Verdict::Corrected | Verdict::Dismissed)))
        .collect();
    if confirmed.is_empty() && open.is_empty() && refused.is_empty() {
        return Ok(String::new());
    }

    let mut out = String::from(
        "\n## What agents have noticed\n\n_Inferred by agents, not written by your owner. Their own words above come \
         first. Confirmed ones are nearly as strong; unconfirmed ones are hints to weigh, not facts._\n",
    );
    let write = |out: &mut String, o: &Observation, strength: &str| {
        out.push_str(&format!(
            "- {} ({strength}, {}, {}, seen {}× since {}, last {})\n",
            bold(&o.title),
            o.section.as_str(),
            o.agent.name,
            o.seen_count,
            day(&o.created_at),
            day(&o.last_seen_at),
        ));
        indented(out, &o.body);
    };
    if !confirmed.is_empty() {
        out.push_str("\n### Confirmed by your owner\n\n");
        for o in confirmed {
            write(&mut out, o, "confirmed");
        }
    }
    if !open.is_empty() {
        out.push_str("\n### Not yet reviewed\n\n");
        for o in open {
            write(&mut out, o, "unconfirmed");
        }
    }
    if !refused.is_empty() {
        out.push_str("\n### Don't assume these\n\n_Your owner corrected or dismissed them. Never assert them again._\n\n");
        for o in refused {
            match (&o.verdict, &o.verdict_note) {
                (Some(Verdict::Corrected), Some(note)) => {
                    out.push_str(&format!("- Not true: {} ({}). Your owner says: {}\n", bold(&o.title), o.agent.name, note.trim()));
                }
                _ => out.push_str(&format!("- Not useful: {} ({})\n", bold(&o.title), o.agent.name)),
            }
        }
    }
    Ok(out)
}
