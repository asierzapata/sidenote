//! Background scheduler: settles ended snoozes, sends due web pushes, and files
//! (or clears) quiet-agent system notes. Every step is idempotent. Whatever a pass changes
//! is published to open tabs (see `live`).

use std::time::Duration;

use crate::AppState;
use crate::admin;
use crate::db::stamp;
use crate::entries::{self, Level};
use crate::error::ApiError;
use crate::live::{Change, Topic};
use crate::push::{self, Delivery};
use crate::settings;

const INTERVAL: Duration = Duration::from_secs(60);
const BACKUP_KEEP: usize = 7;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct TickReport {
    pub pushes_claimed: usize,
    pub pushes_sent: usize,
    pub quiet_filed: usize,
    pub snoozes_ended: usize,
    pub quiet_cleared: usize,
    pub backup_ran: bool,
    pub weekly_digest_filed: bool,
}

/// Runs one full scheduler pass: claim & send due pushes, then sync quiet agents.
/// Safe to call concurrently or repeatedly at the same instant.
pub async fn tick(state: &AppState) -> Result<TickReport, ApiError> {
    let now = stamp(state.clock.now());
    let claim_now = now.clone();
    let (snoozes_ended, payloads) = state.db.call(move |conn| entries::claim_due_pushes(conn, &claim_now)).await?;

    let retries = state.db.call({
        let now = now.clone();
        move |conn| entries::claim_push_retries(conn, &now)
    })
    .await?;

    let mut pushes_sent = 0;
    if !payloads.is_empty() || !retries.is_empty() {
        let (vapid, subs) = state
            .db
            .call(|conn| Ok((push::ensure_vapid(conn)?, push::list_subscriptions(conn)?)))
            .await?;

        // Deliveries to make: each new push to every device that takes it, then the retries.
        let mut jobs: Vec<(&push::PushPayload, &push::Subscription, i64)> = Vec::new();
        for payload in &payloads {
            // Each device takes only the levels it chose. A surfacing no device takes is still
            // claimed: switching a device to All later doesn't replay old entries.
            let targets: Vec<_> = subs.iter().filter(|sub| sub.level.takes(payload.level)).collect();
            if targets.is_empty() && payload.level == Level::Urgent {
                // Nothing else would show this: the entry is marked pushed all the same.
                tracing::warn!(
                    entry_id = payload.entry_id,
                    devices = subs.len(),
                    "urgent entry not pushed: no device takes urgent pushes"
                );
            }
            jobs.extend(targets.into_iter().map(|sub| (payload, sub, 0)));
        }
        for retry in &retries {
            if let Some(sub) = subs.iter().find(|s| s.id == retry.subscription_id && s.level.takes(retry.payload.level)) {
                jobs.push((&retry.payload, sub, retry.attempts));
            }
        }

        let mut gone_ids = Vec::new();
        for (payload, sub, attempts) in jobs {
            if gone_ids.contains(&sub.id) {
                continue;
            }
            match state.push.send(sub, &vapid, payload).await {
                Delivery::Ok => {
                    pushes_sent += 1;
                    let id = sub.id;
                    let ok_now = now.clone();
                    let _ = state.db.call(move |conn| push::mark_ok(conn, id, &ok_now)).await;
                    tracing::info!(entry_id = payload.entry_id, sub_id = sub.id, level = payload.level.as_str(), "push sent");
                }
                Delivery::Gone => {
                    tracing::warn!(
                        sub_id = sub.id,
                        device = %sub.user_agent,
                        "push subscription removed: the push service says it no longer exists"
                    );
                    gone_ids.push(sub.id);
                    let id = sub.id;
                    let _ = state.db.call(move |conn| push::remove_gone(conn, id)).await;
                }
                Delivery::Failed(err) => {
                    let (entry_id, sub_id, failed, retry_now) = (payload.entry_id, sub.id, attempts + 1, now.clone());
                    let queued = state
                        .db
                        .call(move |conn| entries::schedule_push_retry(conn, entry_id, sub_id, failed, &retry_now))
                        .await
                        .unwrap_or(false);
                    if queued {
                        tracing::warn!(sub_id, entry_id, attempt = failed, %err, "web push failed, will retry");
                    } else {
                        tracing::error!(sub_id, entry_id, attempt = failed, %err, "web push failed, giving up");
                    }
                }
            }
        }
    }

    let quiet_now = now.clone();
    let (quiet_filed, quiet_cleared) =
        state.db.call(move |conn| entries::sync_quiet_agents(conn, &quiet_now)).await?;

    let digest_now = now.clone();
    let weekly_digest_filed =
        state.db.call(move |conn| entries::maybe_file_weekly_digest(conn, &digest_now)).await?;

    let backup_ran = maybe_backup(state, &now).await;

    // Open tabs show the ended snooze, the urgent entry, the quiet note, and the weekly digest now.
    let digest_count = usize::from(weekly_digest_filed);
    if snoozes_ended + payloads.len() + quiet_filed + quiet_cleared + digest_count > 0 {
        let mut topics = vec![Topic::Entries];
        if quiet_filed + quiet_cleared > 0 {
            topics.push(Topic::Agents);
        }
        let entry = match payloads.as_slice() {
            [only] if snoozes_ended + quiet_filed + quiet_cleared + digest_count == 0 => Some(only.entry_id),
            _ => None,
        };
        state.live.publish(Change { topics, entry, origin: None });
    }

    Ok(TickReport {
        pushes_claimed: payloads.len(),
        pushes_sent,
        quiet_filed,
        snoozes_ended,
        quiet_cleared,
        backup_ran,
        weekly_digest_filed,
    })
}

async fn maybe_backup(state: &AppState, now: &str) -> bool {
    let Some(data_dir) = state.data_dir.clone() else {
        return false;
    };
    let now_dt = state.clock.now();
    let last = match state.db.call(|conn| settings::last_backup_at(conn)).await {
        Ok(last) => last,
        Err(err) => {
            tracing::error!(?err, "failed to read last_backup_at");
            return false;
        }
    };
    let due = match last.as_deref().and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok()) {
        Some(prev) => now_dt - prev.to_utc() >= chrono::Duration::hours(24),
        None => true,
    };
    if !due {
        return false;
    }
    let db = state.db.clone();
    let backups_dir = data_dir.join("backups");
    let res = tokio::task::spawn_blocking(move || -> anyhow::Result<std::path::PathBuf> {
        let target = admin::backup_at(&db, &data_dir, &backups_dir, now_dt)?;
        admin::prune_backups(&backups_dir, BACKUP_KEEP)?;
        Ok(target)
    })
    .await;
    match res {
        Ok(Ok(target)) => {
            let stamp_now = now.to_string();
            if let Err(err) = state.db.call(move |conn| settings::set_last_backup_at(conn, &stamp_now)).await {
                tracing::error!(?err, "failed to record last_backup_at");
            }
            tracing::info!(path = %target.display(), "daily backup completed");
            true
        }
        Ok(Err(err)) => {
            tracing::error!(?err, "daily backup failed");
            false
        }
        Err(err) => {
            tracing::error!(?err, "daily backup task panicked");
            false
        }
    }
}

/// Spawns the single background scheduler task. Runs every minute, and also immediately
/// whenever `state.wake_scheduler()` is called (e.g. an entry starts asking,
/// or a quiet agent checks back in).
pub fn spawn(state: AppState) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(INTERVAL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                _ = interval.tick() => {}
                _ = state.scheduler_wake.notified() => {}
            }
            if let Err(err) = tick(&state).await {
                tracing::error!(?err, "scheduler tick failed");
            }
        }
    })
}
