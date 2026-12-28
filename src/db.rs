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
        M::up(include_str!("../migrations/015_destinations.sql")),
        M::up(include_str!("../migrations/016_later.sql")),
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::destinations::{self, Channel, Outcome, Parcel};
    use crate::{entries, push, scheduler};

    const NOW: &str = "2026-12-20T09:00:00.000Z";

    /// A database as it was before destinations: three devices on different levels, one entry
    /// already pushed, one waiting to be retried, and one that surfaced but wasn't looked at.
    fn before_destinations() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", "ON").unwrap();
        migrations().to_version(&mut conn, 14).unwrap();
        conn.execute_batch(
            "INSERT INTO agents (id, name, color, token_hash, created_at) VALUES (1, 'monitor', '#000000', 'h', '2026-12-01T00:00:00.000Z');
             INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, user_agent, created_at, last_ok_at, level) VALUES
               (3, 'https://p/off', 'k', 'a', 'iPhone', '2026-12-01T00:00:00.000Z', NULL, 'off'),
               (5, 'https://p/urgent', 'k', 'a', 'Mac', '2026-12-01T00:00:00.000Z', '2026-12-19T00:00:00.000Z', 'urgent'),
               (9, 'https://p/all', 'k', 'a', 'iPad', '2026-12-01T00:00:00.000Z', NULL, 'all');
             INSERT INTO entries (id, kind, title, body, author_kind, agent_id, attention, surfaced_at, created_at, updated_at, pushed_surfaced_at, due_on) VALUES
               (1, 'report', 'Pushed', '', 'agent', 1, 'urgent', '2026-12-19T00:00:00.000Z', '2026-12-19T00:00:00.000Z', '2026-12-19T00:00:00.000Z', '2026-12-19T00:00:00.000Z', NULL),
               (2, 'report', 'Retrying', 'haystack', 'agent', 1, 'urgent', '2026-12-20T08:00:00.000Z', '2026-12-20T08:00:00.000Z', '2026-12-20T08:00:00.000Z', '2026-12-20T08:00:00.000Z', NULL),
               (3, 'report', 'Fresh', '', 'agent', 1, 'normal', '2026-12-20T08:59:00.000Z', '2026-12-20T08:59:00.000Z', '2026-12-20T08:59:00.000Z', NULL, NULL),
               (4, 'report', 'Quiet', '', 'agent', 1, 'none', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z', NULL, NULL),
               (5, 'note', 'Long gone', '', 'owner', NULL, 'none', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z', NULL, '2020-01-05');
             INSERT INTO push_retries VALUES (2, 5, '2026-12-20T08:00:00.000Z', 2, '2026-12-20T09:00:00.000Z');",
        )
        .unwrap();
        conn
    }

    #[test]
    fn devices_retries_and_what_was_pushed_survive_the_move_to_destinations() {
        let mut conn = before_destinations();
        migrations().to_latest(&mut conn).unwrap();
        let broken: i64 = conn.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| r.get(0)).unwrap();
        assert_eq!(broken, 0);

        let subs = push::list_subscriptions(&conn).unwrap();
        let levels: Vec<_> = subs.iter().map(|s| (s.id, s.level)).collect();
        assert_eq!(levels, [(3, push::DeviceLevel::Off), (5, push::DeviceLevel::Urgent), (9, push::DeviceLevel::All)]);
        assert_eq!(subs[1].last_ok_at.as_deref(), Some("2026-12-19T00:00:00.000Z"));

        assert_eq!(destinations::route(&mut conn, NOW).unwrap().asking, [3], "only what hadn't been looked at");
        let jobs = destinations::claim(&mut conn, NOW, Channel::Push).unwrap();
        let sends: Vec<_> = jobs.iter().map(|j| (j.destination_id, j.entry_id)).collect();
        assert_eq!(sends, [(5, 2), (9, 3)], "the waiting retry, and the fresh entry where it's taken");
        // It had failed twice, so three more failures end it.
        for (minute, over) in [(1, false), (2, false), (3, true)] {
            let retry = Outcome::Retry("503".into());
            assert_eq!(destinations::finish(&mut conn, NOW, jobs[0].id, Channel::Push, retry).unwrap(), over, "{minute}");
        }

        let entry = entries::get(&conn, NOW, 5, false).unwrap();
        assert!(!entry.asking, "a note whose day passed years ago doesn't come back");
        let hits: i64 = conn.query_row("SELECT count(*) FROM search WHERE search MATCH 'haystack'", [], |r| r.get(0)).unwrap();
        assert_eq!(hits, 1);
    }

    #[tokio::test]
    async fn after_a_crash_a_ticket_goes_out_again_and_a_push_does_not() {
        let mut conn = before_destinations();
        migrations().to_latest(&mut conn).unwrap();
        let everything = [destinations::Filter { min_level: entries::Level::Normal, label: None }];
        let to = crate::printer::Connection { address: "http://p".into(), token: "t".into() };
        destinations::create_printer(&mut conn, "2026-12-20T08:00:00.000Z", "Kitchen", to, None, &everything).unwrap();
        destinations::route(&mut conn, NOW).unwrap();
        let key = |jobs: &[destinations::Job]| match &jobs[0].parcel {
            Parcel::Ticket { key, body, .. } => (key.clone(), body.clone()),
            Parcel::Push(..) => panic!("not a ticket"),
        };
        assert_eq!(destinations::claim(&mut conn, NOW, Channel::Push).unwrap().len(), 2);
        let first = destinations::claim(&mut conn, NOW, Channel::Printer).unwrap();
        assert!(destinations::claim(&mut conn, NOW, Channel::Printer).unwrap().is_empty(), "claimed once");

        // Sidenote stops here, and starts again on the same database.
        let state = crate::AppState::new(Db { conn: Arc::new(Mutex::new(conn)) }, false);
        state.clock.set(DateTime::parse_from_rfc3339(NOW).unwrap().to_utc());
        scheduler::recover(&state).await.unwrap();
        let (pushes, tickets) = state
            .db
            .call(|conn| Ok((destinations::claim(conn, NOW, Channel::Push)?, destinations::claim(conn, NOW, Channel::Printer)?)))
            .await
            .unwrap();
        assert!(pushes.is_empty());
        assert_eq!(tickets.len(), 1);
        assert_eq!(key(&tickets), key(&first));
    }
}
