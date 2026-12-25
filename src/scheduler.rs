//! Background scheduler: settles ended snoozes, delivers what surfaced to destinations, and files
//! (or clears) quiet-agent system notes. Every step is idempotent. Whatever a pass changes
//! is published to open tabs (see `live`).

use std::time::Duration;

use crate::AppState;
use crate::admin;
use crate::db::stamp;
use crate::destinations::{self, Channel, Job, Outcome, Parcel};
use crate::entries;
use crate::error::ApiError;
use crate::live::{Change, Topic};
use crate::printer::Refusal;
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
}

/// Runs one full scheduler pass: route what surfaced, make the deliveries now due, then sync
/// quiet agents. Safe to call concurrently or repeatedly at the same instant.
pub async fn tick(state: &AppState) -> Result<TickReport, ApiError> {
    pass(state, true).await
}

/// `printer: false` leaves tickets to their own loop.
async fn pass(state: &AppState, printer: bool) -> Result<TickReport, ApiError> {
    let now = stamp(state.clock.now());
    let routed = db(state, &now, |conn, now| {
        destinations::prune(conn, now)?;
        destinations::route(conn, now)
    })
    .await?;

    let pushes_sent = if printer {
        let (pushes, tickets) = futures_util::future::join(deliver(state, Channel::Push), deliver(state, Channel::Printer)).await;
        tickets?;
        pushes?
    } else {
        state.printer_wake.notify_one();
        deliver(state, Channel::Push).await?
    };

    let (quiet_filed, quiet_cleared) = db(state, &now, entries::sync_quiet_agents).await?;
    let backup_ran = maybe_backup(state, &now).await;

    // Open tabs show the ended snooze, the entry that asks and the quiet note now.
    if routed.snoozes_ended + routed.asking.len() + quiet_filed + quiet_cleared > 0 {
        let mut topics = vec![Topic::Entries];
        if quiet_filed + quiet_cleared > 0 {
            topics.push(Topic::Agents);
        }
        let entry = match routed.asking.as_slice() {
            [only] if routed.snoozes_ended + quiet_filed + quiet_cleared == 0 => Some(*only),
            _ => None,
        };
        state.live.publish(Change { topics, entry, origin: None });
    }

    Ok(TickReport {
        pushes_claimed: routed.asking.len(),
        pushes_sent,
        quiet_filed,
        snoozes_ended: routed.snoozes_ended,
        quiet_cleared,
        backup_ran,
    })
}

async fn db<R: Send + 'static>(
    state: &AppState,
    now: &str,
    f: impl FnOnce(&mut rusqlite::Connection, &str) -> Result<R, ApiError> + Send + 'static,
) -> Result<R, ApiError> {
    let now = now.to_string();
    state.db.call(move |conn| f(conn, &now)).await
}

/// Makes every delivery now due on a channel, and returns how many arrived. Destinations
/// don't wait for each other; one destination gets its deliveries in order.
async fn deliver(state: &AppState, channel: Channel) -> Result<usize, ApiError> {
    let now = stamp(state.clock.now());
    let jobs = db(state, &now, move |conn, now| destinations::claim(conn, now, channel)).await?;
    if jobs.is_empty() {
        return Ok(0);
    }
    let vapid = &state.db.call(push::ensure_vapid).await?;
    let mut by_destination: Vec<Vec<Job>> = Vec::new();
    for job in jobs {
        match by_destination.iter_mut().find(|jobs| jobs[0].destination_id == job.destination_id) {
            Some(jobs) => jobs.push(job),
            None => by_destination.push(vec![job]),
        }
    }
    let now = &now;
    let sent = futures_util::future::join_all(by_destination.into_iter().map(|jobs| async move {
        let mut sent = 0;
        // Once a printer can't be reached or won't let us in, asking again for the next
        // ticket only takes longer.
        let mut printer_down: Option<Refusal> = None;
        for job in jobs {
            let (id, destination_id, entry_id) = (job.id, job.destination_id, job.entry_id);
            let outcome = match job.parcel {
                Parcel::Push(sub, payload) => match state.push.send(&sub, vapid, &payload).await {
                    Delivery::Ok => Outcome::Sent(None),
                    Delivery::Failed(error) => Outcome::Retry(error),
                    Delivery::Gone => {
                        tracing::warn!(
                            destination_id,
                            device = %sub.user_agent,
                            "push device removed: the push service says it no longer exists"
                        );
                        db(state, now, move |conn, now| destinations::delete(conn, now, destination_id)).await?;
                        state.live.publish(Change { topics: vec![Topic::Destinations], entry: None, origin: None });
                        break;
                    }
                },
                Parcel::Ticket { to, key, body } => {
                    let printed = match &printer_down {
                        Some(refusal) => Err(refusal.clone()),
                        None => state.printer.print(&to, &key, &body).await,
                    };
                    if let Err(refusal) = &printed
                        && !matches!(refusal, Refusal::Rejected(_))
                    {
                        printer_down = Some(refusal.clone());
                    }
                    match printed {
                        Ok(id) => Outcome::Sent(Some(id)),
                        Err(Refusal::Unreachable(error)) => Outcome::Retry(error),
                        Err(Refusal::Busy(error)) => Outcome::RetryLater(error, 30),
                        Err(Refusal::NeedsOwner(problem)) => Outcome::NeedsOwner(problem),
                        Err(Refusal::Rejected(error)) => Outcome::Failed(error),
                    }
                }
            };
            let (arrived, error) = match &outcome {
                Outcome::Sent(_) => (true, String::new()),
                Outcome::Retry(e) | Outcome::RetryLater(e, _) | Outcome::Failed(e) | Outcome::NeedsOwner(e) => (false, e.clone()),
            };
            let over = db(state, now, move |conn, now| destinations::finish(conn, now, id, channel, outcome)).await?;
            match (arrived, over) {
                (true, _) => {
                    sent += 1;
                    tracing::info!(destination_id, entry_id, ?channel, "delivered");
                }
                (false, false) => tracing::warn!(destination_id, entry_id, ?channel, %error, "delivery failed, will retry"),
                (false, true) => tracing::error!(destination_id, entry_id, ?channel, %error, "delivery failed, giving up"),
            }
        }
        if matches!(printer_down, Some(Refusal::NeedsOwner(_))) {
            // It filed a note, which should reach my other destinations now.
            state.live.publish(Change { topics: vec![Topic::Entries], entry: None, origin: None });
            state.wake_scheduler();
        }
        Ok::<_, ApiError>(sent)
    }))
    .await;
    if channel == Channel::Printer {
        state.live.publish(Change { topics: vec![Topic::Destinations], entry: None, origin: None });
    }
    sent.into_iter().sum()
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

/// Spawns the background work: a pass every minute, and also immediately whenever
/// `state.wake_scheduler()` is called (e.g. an entry starts asking, or a quiet agent checks
/// back in). Tickets have a loop of their own, because a printer's computer that is off
/// takes a while to say so and pushes shouldn't wait for it.
pub fn spawn(state: AppState) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        if let Err(err) = recover(&state).await {
            tracing::error!(?err, "couldn't settle interrupted deliveries");
        }
        let printing = state.clone();
        tokio::spawn(async move {
            loop {
                printing.printer_wake.notified().await;
                match deliver(&printing, Channel::Printer).await {
                    Ok(_) => {}
                    Err(err) => tracing::error!(?err, "printing failed"),
                }
            }
        });
        let mut interval = tokio::time::interval(INTERVAL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                _ = interval.tick() => {}
                _ = state.scheduler_wake.notified() => {}
            }
            if let Err(err) = pass(&state, false).await {
                tracing::error!(?err, "scheduler pass failed");
            }
        }
    })
}

/// Settles deliveries a previous run was in the middle of. Only safe before the first pass.
pub async fn recover(state: &AppState) -> Result<(), ApiError> {
    db(state, &stamp(state.clock.now()), |conn, now| destinations::recover(conn, now)).await
}
