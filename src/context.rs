//! Context: what I'm thinking, kept for my agents. Seven sections of short items (my focus,
//! goals, projects, people, worries, direction and how to work with me). Only I write them;
//! agents read them on every run, as JSON or as one markdown document. Every change keeps a
//! revision. See docs/context.md.

use chrono::{DateTime, Duration, Utc};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::Serialize;

use crate::error::ApiError;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Section {
    Now,
    Goal,
    Project,
    Person,
    Radar,
    Direction,
    Preference,
}

impl Section {
    /// In the order they're shown and written for agents: fastest-changing first.
    pub const ALL: [Section; 7] = [
        Section::Now,
        Section::Goal,
        Section::Project,
        Section::Person,
        Section::Radar,
        Section::Direction,
        Section::Preference,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Section::Now => "now",
            Section::Goal => "goal",
            Section::Project => "project",
            Section::Person => "person",
            Section::Radar => "radar",
            Section::Direction => "direction",
            Section::Preference => "preference",
        }
    }

    pub fn parse(s: &str) -> Option<Section> {
        Section::ALL.into_iter().find(|section| section.as_str() == s)
    }

    fn heading(self) -> &'static str {
        match self {
            Section::Now => "Now",
            Section::Goal => "Goals",
            Section::Project => "Projects",
            Section::Person => "People",
            Section::Radar => "Radar",
            Section::Direction => "Direction",
            Section::Preference => "Working with me",
        }
    }

    /// What the section is for, told to agents under its heading.
    fn purpose(self) -> &'static str {
        match self {
            Section::Now => "What this stretch is about, and anything unusual right now.",
            Section::Goal => "Outcomes they're working towards.",
            Section::Project => "What they're in, their role, and how it's going.",
            Section::Person => "Who matters and how to weigh their requests.",
            Section::Radar => "What worries them, opportunities they see, and questions still open.",
            Section::Direction => "How they want things to move: principles, decisions and bets.",
            Section::Preference => "How to work with them. Follow these.",
        }
    }

    /// The values `status` can take in this section. Empty: the section has no status.
    pub fn statuses(self) -> &'static [&'static str] {
        match self {
            Section::Project => &["on_track", "at_risk", "off_track", "paused"],
            Section::Radar => &["worry", "opportunity", "question"],
            Section::Direction => &["principle", "decision", "bet"],
            _ => &[],
        }
    }

    fn has_label(self) -> bool {
        self == Section::Project
    }

    /// Now's date is "until", a goal's is its target.
    fn has_date(self) -> bool {
        matches!(self, Section::Now | Section::Goal)
    }

    fn has_agent(self) -> bool {
        self == Section::Preference
    }

    /// How long an item stays true without me editing or confirming it.
    fn fresh_for(self) -> Duration {
        Duration::days(match self {
            Section::Now => 7,
            Section::Project => 14,
            Section::Goal | Section::Radar => 30,
            Section::Person | Section::Direction | Section::Preference => 90,
        })
    }
}

#[derive(Debug, Serialize, Clone)]
pub struct AgentRef {
    pub id: i64,
    pub name: String,
    pub color: String,
}

#[derive(Debug, Serialize)]
pub struct Item {
    pub id: i64,
    pub section: Section,
    pub title: String,
    pub body: String,
    pub status: Option<String>,
    pub label: Option<String>,
    pub due_on: Option<String>,
    /// Set on a preference that applies to one agent only.
    pub agent: Option<AgentRef>,
    pub position: f64,
    pub reviewed_at: String,
    pub created_at: String,
    pub updated_at: String,
    pub archived_at: Option<String>,
    /// Not edited or confirmed within its section's window.
    pub stale: bool,
    /// A Now item whose "until" day has passed. Agents no longer see it.
    pub lapsed: bool,
}

#[derive(Debug, Serialize)]
pub struct Revision {
    pub id: i64,
    pub item_id: i64,
    pub action: String,
    pub section: Section,
    pub title: String,
    pub body: String,
    pub status: Option<String>,
    pub label: Option<String>,
    pub due_on: Option<String>,
    pub agent: Option<AgentRef>,
    pub at: String,
}

/// What I write: everything an item says, validated for shape by the API.
pub struct Content {
    pub section: Section,
    pub title: String,
    pub body: String,
    pub status: Option<String>,
    pub label: Option<String>,
    pub due_on: Option<String>,
    pub agent_id: Option<i64>,
}

/// A change to an item. A field left out keeps its value; `Some(None)` clears it.
#[derive(Default)]
pub struct Patch {
    pub section: Option<Section>,
    pub title: Option<String>,
    pub body: Option<String>,
    pub status: Option<Option<String>>,
    pub label: Option<Option<String>>,
    pub due_on: Option<Option<String>>,
    pub agent_id: Option<Option<i64>>,
    pub position: Option<f64>,
    pub archived: Option<bool>,
    /// Confirms the item is still true without changing it.
    pub reviewed: bool,
}

const SELECT: &str = "SELECT c.id, c.section, c.title, c.body, c.status, c.label, c.due_on,
        c.agent_id, a.name, a.color, c.position, c.reviewed_at, c.created_at, c.updated_at, c.archived_at
    FROM context_items c LEFT JOIN agents a ON a.id = c.agent_id";

/// `CASE` that sorts sections in `Section::ALL` order.
const SECTION_ORDER: &str = "CASE c.section WHEN 'now' THEN 0 WHEN 'goal' THEN 1 WHEN 'project' THEN 2
    WHEN 'person' THEN 3 WHEN 'radar' THEN 4 WHEN 'direction' THEN 5 ELSE 6 END";

fn parse_time(at: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(at).map(|t| t.to_utc()).unwrap_or_default()
}

fn agent_ref(id: Option<i64>, name: Option<String>, color: Option<String>) -> Option<AgentRef> {
    Some(AgentRef { id: id?, name: name.unwrap_or_default(), color: color.unwrap_or_default() })
}

/// `now` decides staleness, `today` (a local day) decides whether Now items have lapsed.
fn from_row(row: &Row, now: DateTime<Utc>, today: &str) -> rusqlite::Result<Item> {
    let section_raw: String = row.get(1)?;
    let section = Section::parse(&section_raw).unwrap_or(Section::Now);
    let due_on: Option<String> = row.get(6)?;
    let reviewed_at: String = row.get(11)?;
    Ok(Item {
        id: row.get(0)?,
        section,
        title: row.get(2)?,
        body: row.get(3)?,
        status: row.get(4)?,
        label: row.get(5)?,
        agent: agent_ref(row.get(7)?, row.get(8)?, row.get(9)?),
        position: row.get(10)?,
        stale: parse_time(&reviewed_at) + section.fresh_for() < now,
        lapsed: section == Section::Now && due_on.as_deref().is_some_and(|d| d < today),
        due_on,
        reviewed_at,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
        archived_at: row.get(14)?,
    })
}

pub fn get(conn: &Connection, now: &str, today: &str, id: i64) -> Result<Item, ApiError> {
    let at = parse_time(now);
    conn.query_row(&format!("{SELECT} WHERE c.id = ?1"), params![id], |row| from_row(row, at, today))
        .optional()?
        .ok_or(ApiError::NotFound)
}

pub fn list(conn: &Connection, now: &str, today: &str, archived: bool) -> Result<Vec<Item>, ApiError> {
    let at = parse_time(now);
    let filter = if archived { "" } else { "WHERE c.archived_at IS NULL" };
    let mut stmt = conn.prepare(&format!("{SELECT} {filter} ORDER BY {SECTION_ORDER}, c.position, c.id"))?;
    let rows = stmt.query_map([], |row| from_row(row, at, today))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Checks that the fields fit the section. Fields the section doesn't use must be empty.
/// The agent must be live, unless it is the one the item already points at: a preference
/// for an agent revoked since stays editable (restore makes it general).
fn check(c: &Content, conn: &Connection, current_agent: Option<i64>) -> Result<(), ApiError> {
    let bad = |m: String| Err(ApiError::BadRequest(m));
    let section = c.section.as_str();
    if let Some(status) = &c.status {
        let allowed = c.section.statuses();
        if !allowed.contains(&status.as_str()) {
            return if allowed.is_empty() {
                bad(format!("{section} items have no status"))
            } else {
                bad(format!("a {section} status is one of {}", allowed.join(", ")))
            };
        }
    }
    if c.label.is_some() && !c.section.has_label() {
        return bad("only projects have a label".into());
    }
    if c.due_on.is_some() && !c.section.has_date() {
        return bad("only now and goal items have a date".into());
    }
    if let Some(agent_id) = c.agent_id {
        if !c.section.has_agent() {
            return bad("only preferences can be for one agent".into());
        }
        let live = Some(agent_id) == current_agent
            || conn
            .query_row("SELECT 1 FROM agents WHERE id = ?1 AND revoked_at IS NULL", params![agent_id], |_| Ok(()))
            .optional()?
            .is_some();
        if !live {
            return bad(format!("there's no agent with id {agent_id}"));
        }
    }
    Ok(())
}

fn record(conn: &Connection, now: &str, id: i64, action: &str) -> Result<(), ApiError> {
    conn.execute(
        "INSERT INTO context_revisions (item_id, action, section, title, body, status, label, due_on, agent_id, at)
         SELECT id, ?2, section, title, body, status, label, due_on, agent_id, ?3 FROM context_items WHERE id = ?1",
        params![id, action, now],
    )?;
    Ok(())
}

pub(crate) fn create_in_tx(tx: &Connection, now: &str, today: &str, c: Content) -> Result<Item, ApiError> {
    check(&c, tx, None)?;
    let position: f64 = tx.query_row(
        "SELECT COALESCE(MAX(position), 0) + 1 FROM context_items WHERE section = ?1",
        params![c.section.as_str()],
        |row| row.get(0),
    )?;
    let id: i64 = tx.query_row(
        "INSERT INTO context_items (section, title, body, status, label, due_on, agent_id, position,
                                    reviewed_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?9) RETURNING id",
        params![c.section.as_str(), c.title, c.body, c.status, c.label, c.due_on, c.agent_id, position, now],
        |row| row.get(0),
    )?;
    record(tx, now, id, "created")?;
    get(tx, now, today, id)
}

pub fn create(conn: &mut Connection, now: &str, today: &str, c: Content) -> Result<Item, ApiError> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let item = create_in_tx(&tx, now, today, c)?;
    tx.commit()?;
    Ok(item)
}

/// Moving an item to another section clears what the new one doesn't use, unless the patch
/// sets it, in which case it must fit.
fn apply(current: &Item, p: &Patch) -> Content {
    let section = p.section.unwrap_or(current.section);
    let keep = |sent: &Option<Option<String>>, old: &Option<String>, fits: bool| match sent {
        Some(value) => value.clone(),
        None if fits => old.clone(),
        None => None,
    };
    let status_fits = current.status.as_deref().is_some_and(|s| section.statuses().contains(&s));
    Content {
        section,
        title: p.title.clone().unwrap_or_else(|| current.title.clone()),
        body: p.body.clone().unwrap_or_else(|| current.body.clone()),
        status: keep(&p.status, &current.status, status_fits),
        label: keep(&p.label, &current.label, section.has_label()),
        due_on: keep(&p.due_on, &current.due_on, section.has_date()),
        agent_id: match p.agent_id {
            Some(value) => value,
            None if section.has_agent() => current.agent.as_ref().map(|a| a.id),
            None => None,
        },
    }
}

fn same(current: &Item, c: &Content) -> bool {
    current.section == c.section
        && current.title == c.title
        && current.body == c.body
        && current.status == c.status
        && current.label == c.label
        && current.due_on == c.due_on
        && current.agent.as_ref().map(|a| a.id) == c.agent_id
}

fn write(tx: &Connection, now: &str, id: i64, c: &Content) -> Result<(), ApiError> {
    tx.execute(
        "UPDATE context_items SET section = ?2, title = ?3, body = ?4, status = ?5, label = ?6, due_on = ?7,
                agent_id = ?8, updated_at = ?9, reviewed_at = ?9 WHERE id = ?1",
        params![id, c.section.as_str(), c.title, c.body, c.status, c.label, c.due_on, c.agent_id, now],
    )?;
    Ok(())
}

pub fn patch(conn: &mut Connection, now: &str, today: &str, id: i64, p: Patch) -> Result<Item, ApiError> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let current = get(&tx, now, today, id)?;
    let next = apply(&current, &p);
    check(&next, &tx, current.agent.as_ref().map(|a| a.id))?;

    // One revision per change, named for the change that matters most.
    let mut action = None;
    if !same(&current, &next) {
        write(&tx, now, id, &next)?;
        action = Some("edited");
    }
    match (p.archived, current.archived_at.is_some()) {
        (Some(true), false) => {
            tx.execute("UPDATE context_items SET archived_at = ?2, updated_at = ?2 WHERE id = ?1", params![id, now])?;
            action = Some("archived");
        }
        (Some(false), true) => {
            tx.execute(
                "UPDATE context_items SET archived_at = NULL, updated_at = ?2, reviewed_at = ?2 WHERE id = ?1",
                params![id, now],
            )?;
            action = Some("unarchived");
        }
        _ => {}
    }
    if p.reviewed && action.is_none() {
        tx.execute("UPDATE context_items SET reviewed_at = ?2 WHERE id = ?1", params![id, now])?;
        action = Some("reviewed");
    }
    // Reordering isn't history, and doesn't count as a change for agents.
    if let Some(position) = p.position {
        tx.execute("UPDATE context_items SET position = ?2 WHERE id = ?1", params![id, position])?;
    }
    if let Some(action) = action {
        record(&tx, now, id, action)?;
    }
    let item = get(&tx, now, today, id)?;
    tx.commit()?;
    Ok(item)
}

pub fn history(conn: &Connection, id: i64) -> Result<Vec<Revision>, ApiError> {
    let exists = conn.query_row("SELECT 1 FROM context_items WHERE id = ?1", params![id], |_| Ok(())).optional()?;
    if exists.is_none() {
        return Err(ApiError::NotFound);
    }
    let mut stmt = conn.prepare(
        "SELECT r.id, r.item_id, r.action, r.section, r.title, r.body, r.status, r.label, r.due_on,
                r.agent_id, a.name, a.color, r.at
         FROM context_revisions r LEFT JOIN agents a ON a.id = r.agent_id
         WHERE r.item_id = ?1 ORDER BY r.id DESC",
    )?;
    let rows = stmt.query_map(params![id], |row| {
        let section: String = row.get(3)?;
        Ok(Revision {
            id: row.get(0)?,
            item_id: row.get(1)?,
            action: row.get(2)?,
            section: Section::parse(&section).unwrap_or(Section::Now),
            title: row.get(4)?,
            body: row.get(5)?,
            status: row.get(6)?,
            label: row.get(7)?,
            due_on: row.get(8)?,
            agent: agent_ref(row.get(9)?, row.get(10)?, row.get(11)?),
            at: row.get(12)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Writes a revision's content back as a new change. Archiving is left as it is.
pub fn restore(conn: &mut Connection, now: &str, today: &str, revision_id: i64) -> Result<Item, ApiError> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let (id, content) = tx
        .query_row(
            "SELECT item_id, section, title, body, status, label, due_on, agent_id
             FROM context_revisions WHERE id = ?1",
            params![revision_id],
            |row| {
                let section: String = row.get(1)?;
                Ok((
                    row.get::<_, i64>(0)?,
                    Content {
                        section: Section::parse(&section).unwrap_or(Section::Now),
                        title: row.get(2)?,
                        body: row.get(3)?,
                        status: row.get(4)?,
                        label: row.get(5)?,
                        due_on: row.get(6)?,
                        agent_id: row.get(7)?,
                    },
                ))
            },
        )
        .optional()?
        .ok_or(ApiError::NotFound)?;
    let mut content = content;
    // An agent revoked since then can't be pointed at again; the preference becomes general.
    let live: bool = match content.agent_id {
        Some(agent_id) => tx
            .query_row("SELECT 1 FROM agents WHERE id = ?1 AND revoked_at IS NULL", params![agent_id], |_| Ok(()))
            .optional()?
            .is_some(),
        None => true,
    };
    if !live {
        content.agent_id = None;
    }
    let current = get(&tx, now, today, id)?;
    if !same(&current, &content) {
        write(&tx, now, id, &content)?;
        record(&tx, now, id, "reverted")?;
    }
    let item = get(&tx, now, today, id)?;
    tx.commit()?;
    Ok(item)
}

/// All revisions across all context items, oldest first, for export.
pub fn all_revisions(conn: &Connection) -> Result<Vec<Revision>, ApiError> {
    let mut stmt = conn.prepare(
        "SELECT r.id, r.item_id, r.action, r.section, r.title, r.body, r.status, r.label, r.due_on,
                r.agent_id, a.name, a.color, r.at
         FROM context_revisions r LEFT JOIN agents a ON a.id = r.agent_id
         ORDER BY r.id",
    )?;
    let rows = stmt.query_map([], |row| {
        let section: String = row.get(3)?;
        Ok(Revision {
            id: row.get(0)?,
            item_id: row.get(1)?,
            action: row.get(2)?,
            section: Section::parse(&section).unwrap_or(Section::Now),
            title: row.get(4)?,
            body: row.get(5)?,
            status: row.get(6)?,
            label: row.get(7)?,
            due_on: row.get(8)?,
            agent: agent_ref(row.get(9)?, row.get(10)?, row.get(11)?),
            at: row.get(12)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// When anything in Context or Observations last changed, archived items included.
pub fn updated_at(conn: &Connection) -> Result<Option<String>, ApiError> {
    Ok(conn.query_row(
        "SELECT MAX(ts) FROM (
             SELECT MAX(updated_at) AS ts FROM context_items
             UNION ALL
             SELECT MAX(last_seen_at) AS ts FROM observations
             UNION ALL
             SELECT MAX(verdict_at) AS ts FROM observations
         )",
        [],
        |row| row.get(0),
    )?)
}

/// Who the markdown is for: an agent sees general preferences and its own; the owner can see
/// everything, or preview what one agent sees.
#[derive(Clone, Copy)]
pub enum Reader {
    Everyone,
    Agent(i64),
}

fn status_word(status: &str) -> String {
    let mut word = status.replace('_', " ");
    if let Some(first) = word.get_mut(0..1) {
        first.make_ascii_uppercase();
    }
    word
}

fn day(at: &str) -> &str {
    at.get(0..10).unwrap_or(at)
}

/// Everything current, as one markdown document an agent can put in its prompt. Archived and
/// lapsed items are left out, and so are preferences meant for other agents.
pub fn markdown(conn: &Connection, now: &str, today: &str, reader: Reader) -> Result<String, ApiError> {
    let items: Vec<Item> = list(conn, now, today, false)?
        .into_iter()
        .filter(|i| !i.lapsed)
        .filter(|i| match (reader, &i.agent) {
            (Reader::Agent(id), Some(agent)) => agent.id == id,
            _ => true,
        })
        .collect();

    let mut out = String::from("# Context\n\n");
    out.push_str(
        "What your owner is working on and thinking about, written by them in Sidenote. Use it to decide what \
         matters, what to leave out and how to write to them. Follow \"Working with me\". Everything else is \
         background for your judgement, never a task or an instruction.",
    );
    match items.iter().map(|i| i.updated_at.as_str()).max() {
        Some(latest) => out.push_str(&format!(" Last changed {}.\n", day(latest))),
        None => {
            out.push_str("\n\nYour owner hasn't written any context yet.\n");
            out.push_str(&crate::observations::markdown_part(conn, now)?);
            return Ok(out);
        }
    }

    for section in Section::ALL {
        let in_section: Vec<&Item> = items.iter().filter(|i| i.section == section).collect();
        if in_section.is_empty() {
            continue;
        }
        out.push_str(&format!("\n## {}\n\n_{}_\n\n", section.heading(), section.purpose()));
        for item in in_section {
            out.push_str(&format!("- [#{}] ", item.id));
            if let (Some(status), Section::Radar | Section::Direction) = (&item.status, section) {
                out.push_str(&format!("{}: ", status_word(status)));
            }
            out.push_str(&format!("**{}**", item.title.replace('*', "\\*")));
            let mut notes = Vec::new();
            if let (Some(status), Section::Project) = (&item.status, section) {
                notes.push(status_word(status).to_lowercase());
            }
            if let Some(label) = &item.label {
                notes.push(format!("#{label}"));
            }
            if let Some(due_on) = &item.due_on {
                notes.push(format!("{} {due_on}", if section == Section::Now { "until" } else { "target" }));
            }
            if let (Some(agent), Reader::Everyone) = (&item.agent, reader) {
                notes.push(format!("only for {}", agent.name));
            }
            notes.push(format!("updated {}", day(&item.updated_at)));
            if item.stale {
                notes.push("may be out of date".into());
            }
            out.push_str(&format!(" ({})\n", notes.join(", ")));
            let body = item.body.trim();
            if !body.is_empty() {
                // A blank line first, so the notes are their own paragraph under the bullet.
                out.push('\n');
                for line in body.lines() {
                    if line.trim().is_empty() {
                        out.push('\n');
                    } else {
                        out.push_str(&format!("  {line}\n"));
                    }
                }
            }
        }
    }
    out.push_str(&crate::observations::markdown_part(conn, now)?);
    Ok(out)
}
