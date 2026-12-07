//! Web Push: VAPID keys, browser subscriptions, and RFC 8030 / 8188 / 8292 delivery.

use std::future::Future;
use std::pin::Pin;
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::{URL_SAFE, URL_SAFE_NO_PAD};
use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use web_push_native::jwt_simple::algorithms::{ECDSAP256PublicKeyLike, ES256KeyPair};
use web_push_native::p256::PublicKey;
use web_push_native::{Auth, WebPushBuilder};

pub use crate::entries::Level;
use crate::error::ApiError;

const DEFAULT_SUBJECT: &str = "mailto:push@sidenote.app";

/// How long a push service keeps trying to reach a device that is offline.
const TTL: Duration = Duration::from_secs(12 * 60 * 60);

/// Which pushes a device takes. Each device picks its own in Preferences.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DeviceLevel {
    /// Do not disturb: the device stays subscribed but gets nothing.
    Off,
    #[default]
    Urgent,
    /// Urgent entries, and every entry an agent files that asks for attention.
    All,
}

impl DeviceLevel {
    pub fn as_str(self) -> &'static str {
        match self {
            DeviceLevel::Off => "off",
            DeviceLevel::Urgent => "urgent",
            DeviceLevel::All => "all",
        }
    }

    fn parse(s: &str) -> rusqlite::Result<Self> {
        match s {
            "off" => Ok(DeviceLevel::Off),
            "urgent" => Ok(DeviceLevel::Urgent),
            "all" => Ok(DeviceLevel::All),
            other => Err(rusqlite::Error::InvalidColumnType(0, other.to_string(), rusqlite::types::Type::Text)),
        }
    }

    /// Whether a push for an entry asking at `level` goes to this device.
    pub fn takes(self, level: Level) -> bool {
        match self {
            DeviceLevel::Off => false,
            DeviceLevel::Urgent => level == Level::Urgent,
            DeviceLevel::All => level >= Level::Normal,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VapidKeys {
    pub public: String,
    pub private: String,
}

pub fn generate_vapid() -> VapidKeys {
    let kp = ES256KeyPair::generate();
    let private = URL_SAFE_NO_PAD.encode(kp.to_bytes());
    let public = URL_SAFE_NO_PAD.encode(kp.public_key().public_key().to_bytes_uncompressed());
    VapidKeys { public, private }
}

/// Returns the space's VAPID key pair, generating and storing one on first use so databases
/// initialized before web push was added keep working without re-init.
pub fn ensure_vapid(conn: &mut Connection) -> Result<VapidKeys, ApiError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let public: Option<String> =
        tx.query_row("SELECT value FROM settings WHERE key = 'vapid_public'", [], |r| r.get(0)).optional()?;
    let private: Option<String> =
        tx.query_row("SELECT value FROM settings WHERE key = 'vapid_private'", [], |r| r.get(0)).optional()?;
    let keys = match (public, private) {
        (Some(public), Some(private)) => VapidKeys { public, private },
        _ => {
            let generated = generate_vapid();
            tx.execute(
                "INSERT INTO settings (key, value) VALUES ('vapid_public', ?1)
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                params![generated.public],
            )?;
            tx.execute(
                "INSERT INTO settings (key, value) VALUES ('vapid_private', ?1)
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                params![generated.private],
            )?;
            generated
        }
    };
    tx.commit()?;
    Ok(keys)
}

#[derive(Clone, Debug, Serialize)]
pub struct Subscription {
    pub id: i64,
    pub endpoint: String,
    #[serde(skip_serializing)]
    pub p256dh: String,
    #[serde(skip_serializing)]
    pub auth: String,
    pub user_agent: String,
    pub level: DeviceLevel,
    pub created_at: String,
    pub last_ok_at: Option<String>,
}

pub struct SubscriptionInput {
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
    pub user_agent: String,
}

fn from_row(row: &Row) -> rusqlite::Result<Subscription> {
    Ok(Subscription {
        id: row.get(0)?,
        endpoint: row.get(1)?,
        p256dh: row.get(2)?,
        auth: row.get(3)?,
        user_agent: row.get(4)?,
        created_at: row.get(5)?,
        last_ok_at: row.get(6)?,
        level: DeviceLevel::parse(&row.get::<_, String>(7)?)?,
    })
}

/// Decodes URL-safe base64 with or without trailing `=` padding.
fn decode_b64url(raw: &str) -> Result<Vec<u8>, ApiError> {
    let trimmed = raw.trim();
    URL_SAFE_NO_PAD
        .decode(trimmed)
        .or_else(|_| URL_SAFE.decode(trimmed))
        .map_err(|_| ApiError::BadRequest("invalid base64url key".into()))
}

/// Validates subscription fields before storing so broken keys fail at subscribe time rather
/// than silently failing when an urgent entry arrives.
pub fn validate_subscription(input: &SubscriptionInput) -> Result<(), ApiError> {
    let uri: axum::http::Uri =
        input.endpoint.parse().map_err(|_| ApiError::BadRequest("endpoint must be a valid https URL".into()))?;
    if uri.scheme_str() != Some("https") || uri.host().is_none() || input.endpoint.len() > 2048 {
        return Err(ApiError::BadRequest("endpoint must be a valid https URL".into()));
    }
    let p256dh = decode_b64url(&input.p256dh)?;
    PublicKey::from_sec1_bytes(&p256dh)
        .map_err(|_| ApiError::BadRequest("p256dh must be a valid P-256 public key".into()))?;
    let auth = decode_b64url(&input.auth)?;
    if auth.len() != 16 {
        return Err(ApiError::BadRequest("auth must be 16 bytes".into()));
    }
    Ok(())
}

pub fn upsert_subscription(conn: &Connection, now: &str, input: SubscriptionInput) -> Result<Subscription, ApiError> {
    validate_subscription(&input)?;
    let ua: String = input.user_agent.trim().chars().take(300).collect();
    let sub = conn.query_row(
        "INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_agent, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (endpoint) DO UPDATE SET
             p256dh = excluded.p256dh,
             auth = excluded.auth,
             user_agent = excluded.user_agent
         RETURNING id, endpoint, p256dh, auth, user_agent, created_at, last_ok_at, level",
        params![input.endpoint.trim(), input.p256dh.trim(), input.auth.trim(), ua, now],
        from_row,
    )?;
    Ok(sub)
}

pub fn list_subscriptions(conn: &Connection) -> Result<Vec<Subscription>, ApiError> {
    let mut stmt = conn.prepare(
        "SELECT id, endpoint, p256dh, auth, user_agent, created_at, last_ok_at, level
         FROM push_subscriptions ORDER BY id",
    )?;
    let rows = stmt.query_map([], from_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn delete_subscription(conn: &Connection, id: i64) -> Result<(), ApiError> {
    let changed = conn.execute("DELETE FROM push_subscriptions WHERE id = ?1", params![id])?;
    if changed == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(())
}

pub fn set_level(conn: &Connection, id: i64, level: DeviceLevel) -> Result<Subscription, ApiError> {
    conn.query_row(
        "UPDATE push_subscriptions SET level = ?2 WHERE id = ?1
         RETURNING id, endpoint, p256dh, auth, user_agent, created_at, last_ok_at, level",
        params![id, level.as_str()],
        from_row,
    )
    .optional()?
    .ok_or(ApiError::NotFound)
}

pub fn remove_gone(conn: &Connection, id: i64) -> Result<(), ApiError> {
    conn.execute("DELETE FROM push_subscriptions WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn mark_ok(conn: &Connection, id: i64, now: &str) -> Result<(), ApiError> {
    conn.execute("UPDATE push_subscriptions SET last_ok_at = ?2 WHERE id = ?1", params![id, now])?;
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PushPayload {
    pub entry_id: i64,
    /// The level the entry asks at: decides which devices get it and how fast.
    pub level: Level,
    pub title: String,
    pub body: String,
    pub url: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Delivery {
    Ok,
    /// Push service answered 404 or 410: this subscription is dead and should be removed.
    Gone,
    Failed(String),
}

pub trait PushSender: Send + Sync {
    fn send<'a>(
        &'a self,
        sub: &'a Subscription,
        vapid: &'a VapidKeys,
        payload: &'a PushPayload,
    ) -> Pin<Box<dyn Future<Output = Delivery> + Send + 'a>>;
}

pub struct WebPushSender {
    client: reqwest::Client,
    subject: String,
}

impl Default for WebPushSender {
    fn default() -> Self {
        Self::new(DEFAULT_SUBJECT.to_string())
    }
}

impl WebPushSender {
    pub fn new(subject: String) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .expect("reqwest client builds");
        Self { client, subject }
    }
}

impl PushSender for WebPushSender {
    fn send<'a>(
        &'a self,
        sub: &'a Subscription,
        vapid: &'a VapidKeys,
        payload: &'a PushPayload,
    ) -> Pin<Box<dyn Future<Output = Delivery> + Send + 'a>> {
        Box::pin(async move {
            let built = match build_request(sub, vapid, &self.subject, payload) {
                Ok(req) => req,
                Err(e) => return Delivery::Failed(e),
            };
            let mut req = self.client.post(built.uri().to_string());
            for (name, value) in built.headers() {
                if let Ok(v) = value.to_str() {
                    req = req.header(name.as_str(), v);
                }
            }
            match req.body(built.into_body()).send().await {
                Ok(res) if res.status().is_success() => Delivery::Ok,
                Ok(res) if matches!(res.status().as_u16(), 404 | 410) => Delivery::Gone,
                Ok(res) => Delivery::Failed(format!("push service answered {}", res.status())),
                Err(e) => Delivery::Failed(e.to_string()),
            }
        })
    }
}

fn build_request(
    sub: &Subscription,
    vapid: &VapidKeys,
    subject: &str,
    payload: &PushPayload,
) -> Result<axum::http::Request<Vec<u8>>, String> {
    let priv_bytes = decode_b64url(&vapid.private).map_err(|_| "invalid vapid private key".to_string())?;
    let kp = ES256KeyPair::from_bytes(&priv_bytes).map_err(|e| format!("vapid key: {e}"))?;
    let p256dh = decode_b64url(&sub.p256dh).map_err(|_| "invalid p256dh".to_string())?;
    let ua_public = PublicKey::from_sec1_bytes(&p256dh).map_err(|e| format!("p256dh: {e}"))?;
    let auth_bytes = decode_b64url(&sub.auth).map_err(|_| "invalid auth".to_string())?;
    if auth_bytes.len() != 16 {
        return Err("auth must be 16 bytes".into());
    }
    let ua_auth = Auth::clone_from_slice(&auth_bytes);
    let uri = sub.endpoint.parse().map_err(|e| format!("endpoint: {e}"))?;
    let body = serde_json::to_vec(payload).map_err(|e| format!("payload json: {e}"))?;
    let mut req = WebPushBuilder::new(uri, ua_public, ua_auth)
        .with_valid_duration(TTL)
        .with_vapid(&kp, subject)
        .build(body)
        .map_err(|e| format!("encrypt/sign: {e}"))?;
    // RFC 8030 §5.3: without it a push service treats the push as `normal`, and a phone may
    // hold it back to save battery. Urgent entries are why push exists.
    let urgency = if payload.level == Level::Urgent { "high" } else { "normal" };
    req.headers_mut().insert("urgency", axum::http::HeaderValue::from_static(urgency));
    Ok(req)
}
