//! Server-side commands. The owner key can only be made or replaced here, never over HTTP.

use std::path::Path;

use anyhow::{Context, bail};
use rusqlite::params;

use crate::db::Db;
use crate::{keys, push};

/// Creates the owner key and VAPID key pair on a new install and returns the owner key.
/// Fails if one exists, so running it twice can't lock me out.
pub fn init(db: &Db) -> anyhow::Result<String> {
    let key = keys::generate();
    let inserted = db.blocking(|conn| {
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('owner_key_hash', ?1) ON CONFLICT (key) DO NOTHING",
            params![keys::hash(&key)],
        )
    })?;
    if inserted == 0 {
        bail!("already initialized; use `sidenote owner rekey` to replace the owner key");
    }
    db.blocking(push::ensure_vapid).map_err(|e| anyhow::anyhow!("generating VAPID keys: {e:?}"))?;
    Ok(key)
}

/// Replaces the owner key. The old key stops working on its next request.
pub fn rekey_owner(db: &Db) -> anyhow::Result<String> {
    let key = keys::generate();
    let changed = db.blocking(|conn| {
        conn.execute("UPDATE settings SET value = ?1 WHERE key = 'owner_key_hash'", params![keys::hash(&key)])
    })?;
    if changed == 0 {
        bail!("not initialized yet; run `sidenote init` first");
    }
    Ok(key)
}

/// Writes a consistent snapshot of the database with SQLite's online backup, then copies
/// the files folder next to it. Returns the backup folder.
pub fn backup(db: &Db, data_dir: &Path, out_dir: &Path) -> anyhow::Result<std::path::PathBuf> {
    backup_at(db, data_dir, out_dir, chrono::Utc::now())
}

pub fn backup_at(
    db: &Db,
    data_dir: &Path,
    out_dir: &Path,
    at: chrono::DateTime<chrono::Utc>,
) -> anyhow::Result<std::path::PathBuf> {
    let stamp = at.format("%Y%m%dT%H%M%SZ");
    let target = out_dir.join(format!("sidenote-{stamp}"));
    std::fs::create_dir_all(&target).with_context(|| format!("creating {}", target.display()))?;
    db.blocking(|conn| conn.backup(rusqlite::MAIN_DB, target.join("sidenote.db"), None::<fn(rusqlite::backup::Progress)>))?;
    let files = data_dir.join("files");
    if files.is_dir() {
        copy_dir(&files, &target.join("files"))?;
    }
    Ok(target)
}

/// Removes older `sidenote-*` backup directories under `backups_dir`, keeping the `keep` most recent.
pub fn prune_backups(backups_dir: &Path, keep: usize) -> anyhow::Result<usize> {
    if !backups_dir.is_dir() {
        return Ok(0);
    }
    let mut dirs: Vec<std::path::PathBuf> = std::fs::read_dir(backups_dir)?
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter(|e| e.file_name().to_str().is_some_and(|n| n.starts_with("sidenote-")))
        .map(|e| e.path())
        .collect();
    dirs.sort();
    if dirs.len() <= keep {
        return Ok(0);
    }
    let to_remove = dirs.len() - keep;
    let mut removed = 0;
    for dir in dirs.into_iter().take(to_remove) {
        std::fs::remove_dir_all(&dir)?;
        removed += 1;
    }
    Ok(removed)
}

fn copy_dir(from: &Path, to: &Path) -> anyhow::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let dest = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &dest)?;
        } else {
            std::fs::copy(entry.path(), dest)?;
        }
    }
    Ok(())
}

/// Full JSON export of the space (no token hashes or secrets).
pub fn export(conn: &rusqlite::Connection, now: &str) -> Result<serde_json::Value, crate::error::ApiError> {
    let tz = crate::settings::timezone(conn)?;
    let hours = crate::settings::day_hours(conn)?;
    let weekly_digest_enabled = crate::settings::weekly_digest_enabled(conn)?;
    let today = crate::settings::local_date(now, tz).format("%Y-%m-%d").to_string();

    let agents: Vec<serde_json::Value> = {
        let mut stmt = conn.prepare(
            "SELECT id, name, color, description, scope, expected_interval_minutes, last_seen_at, created_at, revoked_at
             FROM agents ORDER BY id",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, i64>(0)?,
                "name": row.get::<_, String>(1)?,
                "color": row.get::<_, String>(2)?,
                "description": row.get::<_, String>(3)?,
                "scope": row.get::<_, String>(4)?,
                "expected_interval_minutes": row.get::<_, Option<i64>>(5)?,
                "last_seen_at": row.get::<_, Option<String>>(6)?,
                "created_at": row.get::<_, String>(7)?,
                "revoked_at": row.get::<_, Option<String>>(8)?,
            }))
        })?;
        rows.collect::<Result<_, _>>()?
    };

    let labels = crate::entries::labels(conn)?;
    let entries = crate::entries::all_entries(conn, now)?;
    let entry_events = crate::entries::all_events(conn)?;
    let context_items = crate::context::list(conn, now, &today, true)?;
    let context_revisions = crate::context::all_revisions(conn)?;

    let observations: Vec<serde_json::Value> = {
        let mut stmt = conn.prepare(
            "SELECT o.id, o.agent_id, a.name, o.key, o.section, o.title, o.body, o.about_item_id,
                    o.seen_count, o.last_seen_at, o.verdict, o.verdict_note, o.verdict_at,
                    o.adopted_item_id, o.created_at, o.updated_at, o.withdrawn_at
             FROM observations o JOIN agents a ON a.id = o.agent_id
             ORDER BY o.id",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, i64>(0)?,
                "agent_id": row.get::<_, i64>(1)?,
                "agent_name": row.get::<_, String>(2)?,
                "key": row.get::<_, String>(3)?,
                "section": row.get::<_, String>(4)?,
                "title": row.get::<_, String>(5)?,
                "body": row.get::<_, String>(6)?,
                "about_item_id": row.get::<_, Option<i64>>(7)?,
                "seen_count": row.get::<_, i64>(8)?,
                "last_seen_at": row.get::<_, String>(9)?,
                "verdict": row.get::<_, Option<String>>(10)?,
                "verdict_note": row.get::<_, Option<String>>(11)?,
                "verdict_at": row.get::<_, Option<String>>(12)?,
                "adopted_item_id": row.get::<_, Option<i64>>(13)?,
                "created_at": row.get::<_, String>(14)?,
                "updated_at": row.get::<_, String>(15)?,
                "withdrawn_at": row.get::<_, Option<String>>(16)?,
            }))
        })?;
        rows.collect::<Result<_, _>>()?
    };

    Ok(serde_json::json!({
        "exported_at": now,
        "settings": {
            "timezone": tz.name(),
            "morning_hour": hours.morning,
            "evening_hour": hours.evening,
            "weekly_digest_enabled": weekly_digest_enabled,
        },
        "agents": agents,
        "labels": labels,
        "entries": entries,
        "entry_events": entry_events,
        "context_items": context_items,
        "context_revisions": context_revisions,
        "observations": observations,
    }))
}
