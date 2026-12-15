//! Turns `Authorization: Bearer <token>` into the actor making the request: me (the owner
//! key) or one of my agents (its own token). Wrong, missing and revoked tokens all get the
//! same 401. Failed attempts are rate-limited per client IP.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::extract::{ConnectInfo, FromRequestParts};
use axum::http::header::AUTHORIZATION;
use axum::http::request::Parts;
use rusqlite::{Connection, OptionalExtension, params};

use crate::AppState;
use crate::agents::AgentScope;
use crate::db::{Db, stamp};
use crate::error::ApiError;
use crate::keys;

const MAX_FAILURES: u32 = 10;
const WINDOW: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct FailureLimiter {
    failures: Mutex<HashMap<IpAddr, (Instant, u32)>>,
}

impl FailureLimiter {
    fn is_blocked(&self, ip: IpAddr) -> bool {
        let map = self.failures.lock().unwrap_or_else(|p| p.into_inner());
        matches!(map.get(&ip), Some((start, count)) if start.elapsed() < WINDOW && *count >= MAX_FAILURES)
    }

    fn record_failure(&self, ip: IpAddr) {
        let mut map = self.failures.lock().unwrap_or_else(|p| p.into_inner());
        if map.len() > 10_000 {
            map.retain(|_, (start, _)| start.elapsed() < WINDOW);
        }
        let entry = map.entry(ip).or_insert((Instant::now(), 0));
        if entry.0.elapsed() >= WINDOW {
            *entry = (Instant::now(), 0);
        }
        entry.1 += 1;
    }
}

/// Counts every request per client IP in a fixed window, for endpoints that anyone may call
/// (OAuth registration and tokens).
pub struct RequestLimiter {
    max: u32,
    window: Duration,
    hits: Mutex<HashMap<IpAddr, (Instant, u32)>>,
}

impl RequestLimiter {
    pub fn new(max: u32, window: Duration) -> RequestLimiter {
        RequestLimiter { max, window, hits: Mutex::default() }
    }

    /// Counts a request; false once the IP is over its budget for the window.
    pub fn allow(&self, ip: IpAddr) -> bool {
        let mut map = self.hits.lock().unwrap_or_else(|p| p.into_inner());
        if map.len() > 10_000 {
            map.retain(|_, (start, _)| start.elapsed() < self.window);
        }
        let entry = map.entry(ip).or_insert((Instant::now(), 0));
        if entry.0.elapsed() >= self.window {
            *entry = (Instant::now(), 0);
        }
        entry.1 += 1;
        entry.1 <= self.max
    }
}

/// The client's IP, as `client_ip` resolves it.
pub struct ClientIp(pub IpAddr);

impl FromRequestParts<AppState> for ClientIp {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        Ok(ClientIp(client_ip(parts, state)))
    }
}

/// Behind the tunnel every connection comes from cloudflared, so the real client is in
/// `CF-Connecting-IP`. That header is trusted only when the server is configured to sit
/// behind the tunnel, where nothing else can reach it.
fn client_ip(parts: &Parts, state: &AppState) -> IpAddr {
    if state.trust_forwarded {
        if let Some(ip) = parts
            .headers
            .get("cf-connecting-ip")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.trim().parse().ok())
        {
            return ip;
        }
    }
    parts
        .extensions
        .get::<ConnectInfo<SocketAddr>>()
        .map(|ConnectInfo(addr)| addr.ip())
        .unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED))
}

pub(crate) fn bearer(parts: &Parts) -> Option<&str> {
    let value = parts.headers.get(AUTHORIZATION)?.to_str().ok()?;
    let key = value.strip_prefix("Bearer ")?.trim();
    (!key.is_empty()).then_some(key)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Actor {
    Owner,
    Agent(i64),
    DeviceKey { id: i64 },
}

/// Resolves a token hash. An agent's `last_seen_at` moves on every request it makes, and a
/// device key's `last_used_at` moves on every request it makes.
/// Returns the actor, its agent scope (Write for Owner/DeviceKey), and whether an agent was
/// previously flagged quiet (so the scheduler can clear its quiet-agent note right away).
fn resolve(conn: &Connection, token_hash: &str, now: &str) -> Result<Option<(Actor, AgentScope, bool)>, ApiError> {
    let owner: Option<String> = conn
        .query_row("SELECT value FROM settings WHERE key = 'owner_key_hash'", [], |row| row.get(0))
        .optional()?;
    if owner.as_deref() == Some(token_hash) {
        return Ok(Some((Actor::Owner, AgentScope::Write, false)));
    }
    let agent: Option<(i64, Option<i64>, String)> = conn
        .query_row(
            // Its own token, or the access token of a chat app connected as it (see oauth.rs).
            "UPDATE agents SET last_seen_at = ?2
             WHERE revoked_at IS NULL
               AND (token_hash = ?1
                    OR id = (SELECT agent_id FROM oauth_grants WHERE access_hash = ?1 AND access_expires_at > ?2))
             RETURNING id, quiet_entry_id, scope",
            params![token_hash, now],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;
    if let Some((id, quiet, scope)) = agent {
        return Ok(Some((Actor::Agent(id), AgentScope::parse(&scope), quiet.is_some())));
    }
    let device_key: Option<i64> = conn
        .query_row(
            "UPDATE device_keys SET last_used_at = ?2
             WHERE revoked_at IS NULL AND token_hash = ?1
             RETURNING id",
            params![token_hash, now],
            |row| row.get(0),
        )
        .optional()?;
    Ok(device_key.map(|id| (Actor::DeviceKey { id }, AgentScope::Write, false)))
}

/// An authenticated request: who is asking, and the time it arrived. Every store function
/// gets both from here, never from the request body.
///
/// Rejects capture-only device keys with 403; routes that allow device keys use `AnyCaller`.
pub struct Caller {
    db: Db,
    pub actor: Actor,
    pub scope: AgentScope,
    now: String,
    wake: std::sync::Arc<tokio::sync::Notify>,
}

impl Caller {
    pub async fn call<R, F>(&self, f: F) -> Result<R, ApiError>
    where
        R: Send + 'static,
        F: FnOnce(&mut Connection, Actor, &str) -> Result<R, ApiError> + Send + 'static,
    {
        let (actor, now) = (self.actor, self.now.clone());
        self.db.call(move |conn| f(conn, actor, &now)).await
    }

    pub fn wake_scheduler(&self) {
        self.wake.notify_one();
    }

    /// When the request arrived, as stored.
    pub fn now(&self) -> &str {
        &self.now
    }
}

/// Any valid token, including capture-only device keys. Used only on `GET /me` and `POST /capture`.
pub struct AnyCaller(pub Caller);

impl FromRequestParts<AppState> for AnyCaller {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let ip = client_ip(parts, state);
        if state.limiter.is_blocked(ip) {
            return Err(ApiError::TooManyRequests);
        }
        let Some(token) = bearer(parts) else {
            return Err(ApiError::Unauthorized);
        };
        let token_hash = keys::hash(token);
        let now = stamp(state.clock.now());
        let lookup_now = now.clone();
        match state.db.call(move |conn| resolve(conn, &token_hash, &lookup_now)).await? {
            Some((actor, scope, was_quiet)) => {
                if was_quiet {
                    state.wake_scheduler();
                }
                Ok(AnyCaller(Caller { db: state.db.clone(), actor, scope, now, wake: state.scheduler_wake.clone() }))
            }
            None => {
                state.limiter.record_failure(ip);
                Err(ApiError::Unauthorized)
            }
        }
    }
}

impl FromRequestParts<AppState> for Caller {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let AnyCaller(caller) = AnyCaller::from_request_parts(parts, state).await?;
        match caller.actor {
            Actor::DeviceKey { .. } => Err(ApiError::Forbidden),
            _ => Ok(caller),
        }
    }
}

/// A request allowed to write: owner or write-scoped agent. Read-only agents and device keys get 403.
pub struct WriteCaller(pub Caller);

impl FromRequestParts<AppState> for WriteCaller {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let caller = Caller::from_request_parts(parts, state).await?;
        if matches!(caller.actor, Actor::Agent(_)) && caller.scope == AgentScope::Read {
            return Err(ApiError::Forbidden);
        }
        Ok(WriteCaller(caller))
    }
}

/// A request made with the owner key. Agent tokens and device keys get 403.
pub struct Owner(pub Caller);

impl FromRequestParts<AppState> for Owner {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let caller = Caller::from_request_parts(parts, state).await?;
        match caller.actor {
            Actor::Owner => Ok(Owner(caller)),
            Actor::Agent(_) | Actor::DeviceKey { .. } => Err(ApiError::Forbidden),
        }
    }
}
