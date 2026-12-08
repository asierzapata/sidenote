//! My agents: each has its own token, name and colour. Tokens are shown once and stored
//! only as a hash; revoking keeps the row so the agent's entries still show who wrote them.

use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};

use crate::error::ApiError;
use crate::keys;

const PALETTE: [&str; 7] = ["#2f5fa3", "#2f7d55", "#6b5ba8", "#a3562f", "#8a6d1f", "#2f7f87", "#a33f6b"];

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentScope {
    #[default]
    Write,
    Read,
}

impl AgentScope {
    pub fn as_str(self) -> &'static str {
        match self {
            AgentScope::Write => "write",
            AgentScope::Read => "read",
        }
    }

    pub fn parse(s: &str) -> AgentScope {
        match s {
            "read" => AgentScope::Read,
            _ => AgentScope::Write,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct Agent {
    pub id: i64,
    pub name: String,
    pub color: String,
    pub description: String,
    pub scope: AgentScope,
    pub expected_interval_minutes: Option<i64>,
    pub last_seen_at: Option<String>,
    pub created_at: String,
    /// Has gone longer than its expected interval without a request.
    pub quiet: bool,
    /// The chat app connected as this agent through OAuth, if any (the latest one).
    pub connected_app: Option<String>,
}

/// `?1` is now. An agent that has never been seen counts from when it was created.
const SELECT: &str = "SELECT id, name, color, description, scope, expected_interval_minutes, last_seen_at, created_at,
        expected_interval_minutes IS NOT NULL
        AND strftime('%Y-%m-%dT%H:%M:%fZ', COALESCE(last_seen_at, created_at),
                     '+' || expected_interval_minutes || ' minutes') < ?1,
        COALESCE(
            (SELECT c.name FROM oauth_grants g JOIN oauth_clients c ON c.id = g.client_id
             WHERE g.agent_id = agents.id ORDER BY g.id DESC LIMIT 1),
            -- Approved, and the app hasn't fetched its tokens yet.
            (SELECT c.name FROM oauth_codes o JOIN oauth_clients c ON c.id = o.client_id
             WHERE o.agent_id = agents.id AND o.expires_at > ?1 LIMIT 1))
    FROM agents";

fn from_row(row: &Row) -> rusqlite::Result<Agent> {
    let scope_raw: String = row.get(4)?;
    Ok(Agent {
        id: row.get(0)?,
        name: row.get(1)?,
        color: row.get(2)?,
        description: row.get(3)?,
        scope: AgentScope::parse(&scope_raw),
        expected_interval_minutes: row.get(5)?,
        last_seen_at: row.get(6)?,
        created_at: row.get(7)?,
        quiet: row.get(8)?,
        connected_app: row.get(9)?,
    })
}

pub(crate) fn get(conn: &Connection, now: &str, id: i64) -> Result<Agent, ApiError> {
    conn.query_row(&format!("{SELECT} WHERE id = ?2 AND revoked_at IS NULL"), params![now, id], from_row)
        .optional()?
        .ok_or(ApiError::NotFound)
}

pub fn list(conn: &Connection, now: &str) -> Result<Vec<Agent>, ApiError> {
    let mut stmt = conn.prepare(&format!("{SELECT} WHERE revoked_at IS NULL ORDER BY name"))?;
    let rows = stmt.query_map(params![now], from_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn ensure_name_free(conn: &Connection, name: &str, except: Option<i64>) -> Result<(), ApiError> {
    let taken = conn
        .query_row(
            "SELECT 1 FROM agents WHERE name = ?1 AND revoked_at IS NULL AND id IS NOT ?2",
            params![name, except],
            |_| Ok(()),
        )
        .optional()?
        .is_some();
    if taken {
        return Err(ApiError::BadRequest(format!("an agent called {name:?} already exists")));
    }
    Ok(())
}

/// Returns the agent and its token, which is never shown again.
pub fn create(
    conn: &mut Connection,
    now: &str,
    name: String,
    color: Option<String>,
    description: String,
    scope: AgentScope,
    expected_interval_minutes: Option<i64>,
) -> Result<(Agent, String), ApiError> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    ensure_name_free(&tx, &name, None)?;
    let color = match color {
        Some(color) => color,
        None => {
            let count: i64 = tx.query_row("SELECT COUNT(*) FROM agents", [], |row| row.get(0))?;
            PALETTE[count as usize % PALETTE.len()].to_string()
        }
    };
    let token = keys::generate();
    let id: i64 = tx.query_row(
        "INSERT INTO agents (name, color, description, scope, token_hash, expected_interval_minutes, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id",
        params![name, color, description, scope.as_str(), keys::hash(&token), expected_interval_minutes, now],
        |row| row.get(0),
    )?;
    let agent = get(&tx, now, id)?;
    tx.commit()?;
    Ok((agent, token))
}

#[derive(Default)]
pub struct AgentPatch {
    pub name: Option<String>,
    pub color: Option<String>,
    pub description: Option<String>,
    pub scope: Option<AgentScope>,
    /// `Some(None)` removes the interval.
    pub expected_interval_minutes: Option<Option<i64>>,
}

pub fn patch(conn: &mut Connection, now: &str, id: i64, p: AgentPatch) -> Result<Agent, ApiError> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let current = get(&tx, now, id)?;
    if let Some(name) = &p.name {
        ensure_name_free(&tx, name, Some(id))?;
    }
    tx.execute(
        "UPDATE agents SET name = ?2, color = ?3, description = ?4, scope = ?5, expected_interval_minutes = ?6 WHERE id = ?1",
        params![
            id,
            p.name.unwrap_or(current.name),
            p.color.unwrap_or(current.color),
            p.description.unwrap_or(current.description),
            p.scope.unwrap_or(current.scope).as_str(),
            p.expected_interval_minutes.unwrap_or(current.expected_interval_minutes)
        ],
    )?;
    let agent = get(&tx, now, id)?;
    tx.commit()?;
    Ok(agent)
}

/// A new token, returned with the agent's name; the old one stops working on its next request.
pub fn rotate(conn: &Connection, id: i64) -> Result<(String, String), ApiError> {
    let token = keys::generate();
    let name = conn
        .query_row(
            "UPDATE agents SET token_hash = ?2 WHERE id = ?1 AND revoked_at IS NULL RETURNING name",
            params![id, keys::hash(&token)],
            |row| row.get(0),
        )
        .optional()?
        .ok_or(ApiError::NotFound)?;
    // New credentials all round: a chat app connected as this agent has to connect again.
    conn.execute("DELETE FROM oauth_grants WHERE agent_id = ?1", params![id])?;
    conn.execute("DELETE FROM oauth_codes WHERE agent_id = ?1", params![id])?;
    Ok((name, token))
}

pub fn revoke(conn: &Connection, now: &str, id: i64) -> Result<(), ApiError> {
    let changed =
        conn.execute("UPDATE agents SET revoked_at = ?2 WHERE id = ?1 AND revoked_at IS NULL", params![id, now])?;
    if changed == 0 {
        return Err(ApiError::NotFound);
    }
    conn.execute("DELETE FROM oauth_grants WHERE agent_id = ?1", params![id])?;
    conn.execute("DELETE FROM oauth_codes WHERE agent_id = ?1", params![id])?;
    Ok(())
}

/// How an agent's entries have landed with me over the last 30 days. For me only: agents
/// never see it, so it stays my judgement and not a number they tune for.
#[derive(Debug, Serialize)]
pub struct Scorecard {
    pub since: String,
    /// Entries it filed, margin notes aside.
    pub filed: i64,
    /// Of those, ones I opened.
    pub opened: i64,
    /// Of those, ones I dismissed without ever opening.
    pub dismissed_unopened: i64,
    /// Entries it filed or raised as urgent.
    pub urgent: i64,
    /// Of the urgent ones, those I dismissed without opening.
    pub urgent_dismissed_unopened: i64,
    /// Its edits to entries, its own or anyone's.
    pub edits: i64,
    /// Its changes I reverted.
    pub reverted: i64,
}

pub fn scorecard(conn: &Connection, now: &str, id: i64) -> Result<Scorecard, ApiError> {
    get(conn, now, id)?;
    let since: String = conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', ?1, '-30 days')", params![now], |r| r.get(0))?;
    conn.query_row(
        "WITH filed AS (
             SELECT e.id, e.opened_at, e.dismissed_at,
                    EXISTS (SELECT 1 FROM entry_events v WHERE v.entry_id = e.id AND v.agent_id = ?1
                            AND json_extract(v.after, '$.attention') = 'urgent') AS urgent
             FROM entries e
             WHERE e.agent_id = ?1 AND e.parent_id IS NULL AND e.created_at >= ?2)
         SELECT
             (SELECT COUNT(*) FROM filed),
             (SELECT COUNT(*) FROM filed WHERE opened_at IS NOT NULL),
             (SELECT COUNT(*) FROM filed WHERE dismissed_at IS NOT NULL AND opened_at IS NULL),
             (SELECT COUNT(*) FROM filed WHERE urgent),
             (SELECT COUNT(*) FROM filed WHERE urgent AND dismissed_at IS NOT NULL AND opened_at IS NULL),
             (SELECT COUNT(*) FROM entry_events WHERE agent_id = ?1 AND action = 'edited' AND at >= ?2),
             (SELECT COUNT(*) FROM entry_events r JOIN entry_events v ON v.id = r.reverts_event_id
              WHERE r.action = 'reverted' AND r.at >= ?2 AND v.agent_id = ?1)",
        params![id, since],
        |r| {
            Ok(Scorecard {
                since: since.clone(),
                filed: r.get(0)?,
                opened: r.get(1)?,
                dismissed_unopened: r.get(2)?,
                urgent: r.get(3)?,
                urgent_dismissed_unopened: r.get(4)?,
                edits: r.get(5)?,
                reverted: r.get(6)?,
            })
        },
    )
    .map_err(Into::into)
}

// ---------------------------------------------------------------------------------------
// Capture-only device keys
// ---------------------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct DeviceKey {
    pub id: i64,
    pub name: String,
    pub scope: String,
    pub created_at: String,
    pub last_used_at: Option<String>,
}

fn device_key_from_row(row: &Row) -> rusqlite::Result<DeviceKey> {
    Ok(DeviceKey {
        id: row.get(0)?,
        name: row.get(1)?,
        scope: row.get(2)?,
        created_at: row.get(3)?,
        last_used_at: row.get(4)?,
    })
}

pub fn get_device_key(conn: &Connection, id: i64) -> Result<DeviceKey, ApiError> {
    conn.query_row(
        "SELECT id, name, scope, created_at, last_used_at FROM device_keys WHERE id = ?1 AND revoked_at IS NULL",
        params![id],
        device_key_from_row,
    )
    .optional()?
    .ok_or(ApiError::NotFound)
}

pub fn list_device_keys(conn: &Connection) -> Result<Vec<DeviceKey>, ApiError> {
    let mut stmt = conn.prepare(
        "SELECT id, name, scope, created_at, last_used_at FROM device_keys WHERE revoked_at IS NULL ORDER BY created_at DESC, id DESC",
    )?;
    let rows = stmt.query_map([], device_key_from_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn create_device_key(conn: &Connection, now: &str, name: String) -> Result<(DeviceKey, String), ApiError> {
    let token = keys::generate_capture();
    let key = conn.query_row(
        "INSERT INTO device_keys (name, token_hash, scope, created_at)
         VALUES (?1, ?2, 'capture', ?3)
         RETURNING id, name, scope, created_at, last_used_at",
        params![name, keys::hash(&token), now],
        device_key_from_row,
    )?;
    Ok((key, token))
}

pub fn revoke_device_key(conn: &Connection, now: &str, id: i64) -> Result<(), ApiError> {
    let changed = conn.execute(
        "UPDATE device_keys SET revoked_at = ?2 WHERE id = ?1 AND revoked_at IS NULL",
        params![id, now],
    )?;
    if changed == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(())
}
