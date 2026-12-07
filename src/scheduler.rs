//! Background scheduler: settles ended snoozes, sends due urgent web pushes, and files
//! (or clears) quiet-agent system notes. Every step is idempotent. Whatever a pass changes
//! is published to open tabs (see `live`).

use std::time::Duration;

use crate::AppState;
use crate::db::stamp;
use crate::entries;
use crate::error::ApiError;
use crate::live::{Change, Topic};
use crate::push::{self, Delivery};

const INTERVAL: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct TickReport {
    pub pushes_claimed: usize,
    pub pushes_sent: usize,
    pub quiet_filed: usize,
    pub snoozes_ended: usize,
    pub quiet_cleared: usize,
}

/// Runs one full scheduler pass: claim & send due urgent pushes, then sync quiet agents.
/// Safe to call concurrently or repeatedly at the same instant.
pub async fn tick(state: &AppState) -> Result<TickReport, ApiError> {
    let now = stamp(state.clock.now());
    let claim_now = now.clone();
    let (snoozes_ended, payloads) = state.db.call(move |conn| entries::claim_due_pushes(conn, &claim_now)).await?;

    let mut pushes_sent = 0;
    if !payloads.is_empty() {
        let (vapid, subs) = state
            .db
            .call(|conn| Ok((push::ensure_vapid(conn)?, push::list_subscriptions(conn)?)))
            .await?;

        if subs.is_empty() {
            // Nothing else would show this: the entries are marked pushed all the same.
            let entry_ids: Vec<i64> = payloads.iter().map(|p| p.entry_id).collect();
            tracing::warn!(?entry_ids, "urgent entries not pushed: no device has push notifications on");
        }

        let mut gone_ids = Vec::new();
        for payload in &payloads {
            let sent_before = pushes_sent;
            for sub in &subs {
                if gone_ids.contains(&sub.id) {
                    continue;
                }
                match state.push.send(sub, &vapid, payload).await {
                    Delivery::Ok => {
                        pushes_sent += 1;
                        let id = sub.id;
                        let ok_now = now.clone();
                        let _ = state.db.call(move |conn| push::mark_ok(conn, id, &ok_now)).await;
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
                        tracing::warn!(sub_id = sub.id, entry_id = payload.entry_id, %err, "web push failed");
                    }
                }
            }
            if !subs.is_empty() {
                tracing::info!(
                    entry_id = payload.entry_id,
                    delivered = pushes_sent - sent_before,
                    devices = subs.len(),
                    "urgent push sent"
                );
            }
        }
    }

    let quiet_now = now.clone();
    let (quiet_filed, quiet_cleared) =
        state.db.call(move |conn| entries::sync_quiet_agents(conn, &quiet_now)).await?;

    // Open tabs show the ended snooze, the urgent entry and the quiet note now, not on focus.
    if snoozes_ended + payloads.len() + quiet_filed + quiet_cleared > 0 {
        let mut topics = vec![Topic::Entries];
        if quiet_filed + quiet_cleared > 0 {
            topics.push(Topic::Agents);
        }
        let entry = match payloads.as_slice() {
            [only] if snoozes_ended + quiet_filed + quiet_cleared == 0 => Some(only.entry_id),
            _ => None,
        };
        state.live.publish(Change { topics, entry, origin: None });
    }

    Ok(TickReport { pushes_claimed: payloads.len(), pushes_sent, quiet_filed, snoozes_ended, quiet_cleared })
}

/// Spawns the single background scheduler task. Runs every minute, and also immediately
/// whenever `state.wake_scheduler()` is called (e.g. an urgent entry is filed or re-raised,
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
