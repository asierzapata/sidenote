//! My agents: each has its own token, name and colour. Tokens are shown once and stored
//! only as a hash; revoking keeps the row so the agent's entries still show who wrote them.

use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::Serialize;

use crate::error::ApiError;
use crate::keys;

const PALETTE: [&str; 7] = ["#2f5fa3", "#2f7d55", "#6b5ba8", "#a3562f", "#8a6d1f", "#2f7f87", "#a33f6b"];

#[derive(Debug, Serialize)]
pub struct Agent {
    pub id: i64,
    pub name: String,
    pub color: String,
    pub expected_interval_minutes: Option<i64>,
    pub last_seen_at: Option<String>,
    pub created_at: String,
    /// Has gone longer than its expected interval without a request.
    pub quiet: bool,
}

/// `?1` is now. An agent that has never been seen counts from when it was created.
const SELECT: &str = "SELECT id, name, color, expected_interval_minutes, last_seen_at, created_at,
        expected_interval_minutes IS NOT NULL
        AND strftime('%Y-%m-%dT%H:%M:%fZ', COALESCE(last_seen_at, created_at),
                     '+' || expected_interval_minutes || ' minutes') < ?1
    FROM agents";

fn from_row(row: &Row) -> rusqlite::Result<Agent> {
    Ok(Agent {
        id: row.get(0)?,
        name: row.get(1)?,
        color: row.get(2)?,
        expected_interval_minutes: row.get(3)?,
        last_seen_at: row.get(4)?,
        created_at: row.get(5)?,
        quiet: row.get(6)?,
    })
}

fn get(conn: &Connection, now: &str, id: i64) -> Result<Agent, ApiError> {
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
        "INSERT INTO agents (name, color, token_hash, expected_interval_minutes, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id",
        params![name, color, keys::hash(&token), expected_interval_minutes, now],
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
        "UPDATE agents SET name = ?2, color = ?3, expected_interval_minutes = ?4 WHERE id = ?1",
        params![
            id,
            p.name.unwrap_or(current.name),
            p.color.unwrap_or(current.color),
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
    Ok((name, token))
}

pub fn revoke(conn: &Connection, now: &str, id: i64) -> Result<(), ApiError> {
    let changed =
        conn.execute("UPDATE agents SET revoked_at = ?2 WHERE id = ?1 AND revoked_at IS NULL", params![id, now])?;
    if changed == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(())
}
