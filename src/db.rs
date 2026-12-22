//! The database connection and the clock every request reads the time from.

use std::path::Path;
use std::sync::{Arc, Mutex};

use chrono::{DateTime, Utc};
use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};

use crate::error::ApiError;

fn migrations() -> Migrations<'static> {
    Migrations::new(vec![
        M::up(include_str!("../migrations/001_init.sql")),
        M::up(include_str!("../migrations/002_search.sql")),
        M::up(include_str!("../migrations/003_push_and_scheduler.sql")),
        M::up(include_str!("../migrations/004_changes_seen.sql")),
        M::up(include_str!("../migrations/005_context.sql")),
        M::up(include_str!("../migrations/006_observations.sql")),
        M::up(include_str!("../migrations/007_scorecards.sql")),
        M::up(include_str!("../migrations/008_push_levels.sql")),
        M::up(include_str!("../migrations/009_oauth.sql")),
        M::up(include_str!("../migrations/010_activity.sql")),
        M::up(include_str!("../migrations/011_push_retries.sql")),
        M::up(include_str!("../migrations/012_tokens_and_agents.sql")),
        M::up(include_str!("../migrations/013_attachments.sql")),
        M::up(include_str!("../migrations/014_screen_time.sql")),
    ])
}

/// One connection behind a mutex. SQLite serializes writes anyway, and one person plus a
/// few agents never needs a read pool. Every call runs on tokio's blocking pool.
#[derive(Clone)]
pub struct Db {
    conn: Arc<Mutex<Connection>>,
}

impl Db {
    pub fn open(path: &Path) -> anyhow::Result<Db> {
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        Self::init(conn)
    }

    pub fn open_in_memory() -> anyhow::Result<Db> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(mut conn: Connection) -> anyhow::Result<Db> {
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        migrations().to_latest(&mut conn)?;
        Ok(Db { conn: Arc::new(Mutex::new(conn)) })
    }

    /// Runs `f` with the connection on the blocking pool.
    pub async fn call<R, F>(&self, f: F) -> Result<R, ApiError>
    where
        R: Send + 'static,
        F: FnOnce(&mut Connection) -> Result<R, ApiError> + Send + 'static,
    {
        let conn = self.conn.clone();
        tokio::task::spawn_blocking(move || {
            let mut guard = conn.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            f(&mut guard)
        })
        .await
        .map_err(|e| ApiError::Internal(e.into()))?
    }

    /// For the CLI, which has no runtime.
    pub fn blocking<R>(&self, f: impl FnOnce(&mut Connection) -> R) -> R {
        let mut guard = self.conn.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        f(&mut guard)
    }
}

/// The current time. Tests stop it at a fixed instant to see a snooze end.
#[derive(Clone, Default)]
pub struct Clock(Arc<Mutex<Option<DateTime<Utc>>>>);

impl Clock {
    pub fn now(&self) -> DateTime<Utc> {
        self.0.lock().unwrap_or_else(|p| p.into_inner()).unwrap_or_else(Utc::now)
    }

    pub fn set(&self, at: DateTime<Utc>) {
        *self.0.lock().unwrap_or_else(|p| p.into_inner()) = Some(at);
    }
}

/// The one timestamp format in the database: UTC with milliseconds, fixed width, so text
/// order is time order.
pub fn stamp(at: DateTime<Utc>) -> String {
    at.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}
