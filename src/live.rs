//! Live updates: a server-sent event stream that tells open tabs what changed, so they
//! refetch it instead of waiting for focus.
//!
//! The stream carries no data, only which parts of the space changed (`entries`, `agents`,
//! `context`, `labels`, `settings`, `destinations`, `activity`) and, when one entry changed, its id. Every
//! successful write through the API publishes, and so does the scheduler when a snooze
//! ends, an entry asks, a delivery finishes or a quiet agent is flagged or comes back. A tab sends its
//! own id with each write (`X-Sidenote-Client`) and the stream echoes it as `origin`, so the
//! tab that made a change can skip the refetch it already did in place.
//!
//! Owner only: agents read shared state on their own schedule (see docs/design.md).

use std::convert::Infallible;
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{Method, header};
use axum::middleware::Next;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use futures_util::Stream;
use serde::Serialize;
use tokio::sync::{broadcast, watch};

use crate::AppState;
use crate::auth::Owner;

/// The header a tab sends with its writes.
pub const CLIENT_HEADER: &str = "x-sidenote-client";

/// Well under Cloudflare's 100 s idle timeout, and often enough for a tab to notice a dead
/// connection (it reconnects after 45 s of silence).
const KEEP_ALIVE: Duration = Duration::from_secs(20);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Topic {
    Entries,
    Agents,
    Context,
    Labels,
    Settings,
    Destinations,
    Activity,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Change {
    pub topics: Vec<Topic>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entry: Option<i64>,
    /// The tab that made the change, if it said so. `None` for agents and the scheduler.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
}

/// Marks a successful write response as one that changed nothing (a capture preview, a
/// keyed repost with the same content), so it isn't published.
#[derive(Clone, Copy)]
pub struct Unchanged;

#[derive(Clone)]
pub struct Live {
    tx: broadcast::Sender<Change>,
    closing: watch::Sender<bool>,
}

impl Default for Live {
    fn default() -> Live {
        Live { tx: broadcast::channel(256).0, closing: watch::channel(false).0 }
    }
}

impl Live {
    pub fn publish(&self, change: Change) {
        // No open tab is not an error.
        let _ = self.tx.send(change);
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Change> {
        self.tx.subscribe()
    }

    /// Ends every open stream, so a graceful shutdown doesn't wait on them forever.
    pub fn close(&self) {
        let _ = self.closing.send(true);
    }
}

/// `GET /live`: the stream. Sends `ready` first, then `change` events, and
/// `resync` if it fell behind (the tab refetches everything).
pub async fn stream(Owner(_): Owner, State(state): State<AppState>) -> impl IntoResponse {
    let rx = state.live.subscribe();
    let closing = state.live.closing.subscribe();
    let sse = Sse::new(events(rx, closing)).keep_alive(KeepAlive::new().interval(KEEP_ALIVE));
    // Tells nginx-style proxies not to buffer the stream.
    ([(header::HeaderName::from_static("x-accel-buffering"), "no")], sse)
}

fn events(
    rx: broadcast::Receiver<Change>,
    closing: watch::Receiver<bool>,
) -> impl Stream<Item = Result<Event, Infallible>> {
    let ready = futures_util::stream::once(async { Ok(Event::default().event("ready").data("{}")) });
    let changes = futures_util::stream::unfold((rx, closing), |(mut rx, mut closing)| async move {
        if *closing.borrow() {
            return None;
        }
        let event = tokio::select! {
            _ = closing.changed() => return None,
            received = rx.recv() => match received {
                Ok(change) => Event::default().event("change").json_data(&change).unwrap_or_default(),
                Err(broadcast::error::RecvError::Lagged(_)) => Event::default().event("resync").data("{}"),
                Err(broadcast::error::RecvError::Closed) => return None,
            },
        };
        Some((Ok(event), (rx, closing)))
    });
    futures_util::StreamExt::chain(ready, changes)
}

/// A tab id: short and plain, so it can be echoed back safely.
fn client_id(raw: &str) -> Option<String> {
    let ok = !raw.is_empty()
        && raw.len() <= 64
        && raw.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    ok.then(|| raw.to_string())
}

/// What a write to `path` (under `/api/v1`) changes.
fn topics_for(method: &Method, path: &str) -> Option<(Vec<Topic>, Option<i64>)> {
    let path = path.strip_prefix("/api/v1").unwrap_or(path);
    let mut parts = path.trim_start_matches('/').split('/');
    let first = parts.next()?;
    let second = parts.next();
    let third = parts.next();
    let topics = match first {
        "capture" => vec![Topic::Entries, Topic::Labels],
        "events" => vec![Topic::Entries],
        "entries" => {
            let entry_id = second.and_then(|s| s.parse().ok());
            let mut topics = vec![Topic::Entries];
            if (second.is_none() && *method == Method::POST)
                || (entry_id.is_some() && third.is_none() && *method == Method::PATCH)
            {
                topics.push(Topic::Labels);
            }
            return Some((topics, entry_id));
        }
        "labels" => vec![Topic::Labels],
        // Approving a chat app can create an agent.
        "agents" | "oauth" => vec![Topic::Agents],
        "context" | "observations" => vec![Topic::Context],
        "settings" | "device-keys" => vec![Topic::Settings],
        "push" => vec![Topic::Destinations],
        // A filter can name a label nothing carries yet.
        "destinations" => vec![Topic::Destinations, Topic::Labels],
        "activity" => vec![Topic::Activity],
        _ => return None,
    };
    Some((topics, None))
}

/// Publishes every successful write the API answers. Reads never publish.
pub async fn publish_writes(State(state): State<AppState>, req: Request<Body>, next: Next) -> Response {
    let method = req.method().clone();
    if matches!(method, Method::GET | Method::HEAD | Method::OPTIONS) {
        return next.run(req).await;
    }
    let path = req.uri().path().to_string();
    let origin = req.headers().get(CLIENT_HEADER).and_then(|v| v.to_str().ok()).and_then(client_id);
    let res = next.run(req).await;
    if res.status().is_success()
        && res.extensions().get::<Unchanged>().is_none()
        && let Some((topics, entry)) = topics_for(&method, &path)
    {
        state.live.publish(Change { topics, entry, origin });
    }
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_map_to_what_they_change() {
        assert_eq!(topics_for(&Method::POST, "/entries/12/dismiss"), Some((vec![Topic::Entries], Some(12))));
        assert_eq!(topics_for(&Method::POST, "/api/v1/entries"), Some((vec![Topic::Entries, Topic::Labels], None)));
        assert_eq!(topics_for(&Method::PATCH, "/entries/12"), Some((vec![Topic::Entries, Topic::Labels], Some(12))));
        assert_eq!(topics_for(&Method::POST, "/capture"), Some((vec![Topic::Entries, Topic::Labels], None)));
        assert_eq!(topics_for(&Method::POST, "/events/4/revert"), Some((vec![Topic::Entries], None)));
        assert_eq!(topics_for(&Method::POST, "/observations/3/verdict"), Some((vec![Topic::Context], None)));
        assert_eq!(topics_for(&Method::POST, "/labels/2/merge"), Some((vec![Topic::Labels], None)));
        assert_eq!(topics_for(&Method::POST, "/activity/events"), Some((vec![Topic::Activity], None)));
        assert_eq!(topics_for(&Method::PATCH, "/push/subscriptions/2"), Some((vec![Topic::Destinations], None)));
        assert_eq!(topics_for(&Method::PATCH, "/destinations/2"), Some((vec![Topic::Destinations, Topic::Labels], None)));
        assert_eq!(topics_for(&Method::POST, "/nope"), None);
    }

    #[test]
    fn client_ids_are_short_and_plain() {
        assert_eq!(client_id("tab-1_a").as_deref(), Some("tab-1_a"));
        assert_eq!(client_id(""), None);
        assert_eq!(client_id("a\nb"), None);
        assert_eq!(client_id(&"x".repeat(65)), None);
    }
}
