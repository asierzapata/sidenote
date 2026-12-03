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
    let stamp = chrono::Utc::now().format("%Y%m%dT%H%M%SZ");
    let target = out_dir.join(format!("sidenote-{stamp}"));
    std::fs::create_dir_all(&target).with_context(|| format!("creating {}", target.display()))?;
    db.blocking(|conn| conn.backup(rusqlite::MAIN_DB, target.join("sidenote.db"), None::<fn(rusqlite::backup::Progress)>))?;
    let files = data_dir.join("files");
    if files.is_dir() {
        copy_dir(&files, &target.join("files"))?;
    }
    Ok(target)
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
