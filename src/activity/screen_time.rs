//! Screen Time spans imported from macOS's local Screen Time database (knowledgeC.db)
//! across synced devices (Mac, iPhone, iPad).
//!
//! Kept separate from `activity_events`: Screen Time reports completed intervals per device
//! that can overlap in time (e.g. picking up an iPhone while a Mac app stays focused), and
//! it carries bare website domains alongside app bundle ids.

use std::collections::BTreeMap;

use chrono::{DateTime, Duration, Utc};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{Category, FUTURE_SLACK, Ingested, MAX_BATCH, bad_item, is_bundle_id, resolve_range};
use crate::db::stamp;
use crate::error::ApiError;

/// Maximum duration of one Screen Time span (guards against corrupted timestamps).
const MAX_SPAN_DURATION: Duration = Duration::hours(24);

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
pub enum Device {
    #[serde(rename = "mac")]
    Mac,
    #[serde(rename = "iphone")]
    Iphone,
    #[serde(rename = "ipad")]
    Ipad,
    #[serde(rename = "other")]
    Other,
}

impl Device {
    pub const ALL: &'static [Device] = &[Device::Mac, Device::Iphone, Device::Ipad, Device::Other];

    pub fn as_str(self) -> &'static str {
        match self {
            Device::Mac => "mac",
            Device::Iphone => "iphone",
            Device::Ipad => "ipad",
            Device::Other => "other",
        }
    }

    pub fn parse(s: &str) -> Option<Device> {
        Self::ALL.iter().copied().find(|v| v.as_str() == s)
    }

    pub fn names() -> String {
        Self::ALL.iter().map(|v| v.as_str()).collect::<Vec<_>>().join(", ")
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
pub enum SpanKind {
    #[serde(rename = "app")]
    App,
    #[serde(rename = "web")]
    Web,
}

impl SpanKind {
    pub const ALL: &'static [SpanKind] = &[SpanKind::App, SpanKind::Web];

    pub fn as_str(self) -> &'static str {
        match self {
            SpanKind::App => "app",
            SpanKind::Web => "web",
        }
    }

    pub fn parse(s: &str) -> Option<SpanKind> {
        Self::ALL.iter().copied().find(|v| v.as_str() == s)
    }

    pub fn names() -> String {
        Self::ALL.iter().map(|v| v.as_str()).collect::<Vec<_>>().join(", ")
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScreenTimeBatch {
    #[serde(default)]
    spans: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawSpan {
    id: String,
    device: String,
    device_model: Option<String>,
    kind: String,
    target: String,
    category: String,
    start: String,
    end: String,
}

struct ParsedSpan {
    id: String,
    device: Device,
    device_model: Option<String>,
    kind: SpanKind,
    target: String,
    category: Category,
    start: DateTime<Utc>,
    end: DateTime<Utc>,
}

fn is_span_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 128 && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':'))
}

fn is_device_model(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, ',' | '.' | '-' | '_'))
}

/// Bare hostname/domain only (e.g. `github.com`, `sub.example.co.uk`): no scheme, path, query, or whitespace.
pub(crate) fn is_domain(s: &str) -> bool {
    if s.is_empty() || s.len() > 253 || !s.contains('.') {
        return false;
    }
    s.split('.').all(|label| {
        !label.is_empty()
            && label.len() <= 63
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    })
}

fn parse_span(raw: RawSpan, now: DateTime<Utc>) -> Result<ParsedSpan, String> {
    if !is_span_id(&raw.id) {
        return Err(format!("id {:?} must be 1..=128 ASCII id characters", raw.id));
    }
    let device = Device::parse(&raw.device)
        .ok_or_else(|| format!("unknown device {:?} (one of {})", raw.device, Device::names()))?;
    let device_model = match raw.device_model {
        Some(m) => {
            if !is_device_model(&m) {
                return Err(format!("device_model {m:?} isn't a device model identifier"));
            }
            Some(m)
        }
        None => None,
    };
    let kind = SpanKind::parse(&raw.kind)
        .ok_or_else(|| format!("unknown kind {:?} (one of {})", raw.kind, SpanKind::names()))?;
    let target = match kind {
        SpanKind::App => {
            if !is_bundle_id(&raw.target) {
                return Err(format!("target {:?} isn't a bundle id", raw.target));
            }
            raw.target
        }
        SpanKind::Web => {
            let lower = raw.target.to_ascii_lowercase();
            if !is_domain(&lower) {
                return Err(format!("target {:?} isn't a bare domain (no paths, queries, or schemes)", raw.target));
            }
            lower
        }
    };
    let category = Category::parse(&raw.category)
        .ok_or_else(|| format!("unknown category {:?} (one of {})", raw.category, Category::names()))?;
    let start = DateTime::parse_from_rfc3339(&raw.start)
        .map_err(|_| format!("start {:?} isn't an RFC 3339 timestamp", raw.start))?
        .to_utc();
    let end = DateTime::parse_from_rfc3339(&raw.end)
        .map_err(|_| format!("end {:?} isn't an RFC 3339 timestamp", raw.end))?
        .to_utc();
    if end <= start {
        return Err("end must be after start".into());
    }
    if end > now + FUTURE_SLACK {
        return Err(format!("end {:?} is in the future", raw.end));
    }
    if end - start > MAX_SPAN_DURATION {
        return Err("span exceeds 24 hours".into());
    }
    Ok(ParsedSpan { id: raw.id, device, device_model, kind, target, category, start, end })
}

/// Stores a batch of Screen Time spans atomically. Duplicate ids are ignored.
pub fn ingest(conn: &mut Connection, now: &str, agent_id: i64, batch: ScreenTimeBatch) -> Result<Ingested, ApiError> {
    if batch.spans.len() > MAX_BATCH {
        return Err(ApiError::BadRequest(format!(
            "a batch takes at most {MAX_BATCH} spans, this one has {}",
            batch.spans.len()
        )));
    }
    let now_at = DateTime::parse_from_rfc3339(now).map(|t| t.to_utc()).unwrap_or_default();

    let mut spans = Vec::with_capacity(batch.spans.len());
    for (i, raw) in batch.spans.into_iter().enumerate() {
        let parsed = serde_json::from_value::<RawSpan>(raw)
            .map_err(|e| e.to_string())
            .and_then(|r| parse_span(r, now_at));
        match parsed {
            Ok(s) => spans.push(s),
            Err(reason) => return bad_item("spans", i, reason),
        }
    }

    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let mut accepted = 0;
    {
        let mut insert = tx.prepare(
            "INSERT OR IGNORE INTO screen_time_spans
                 (id, agent_id, device, device_model, kind, target, category, start_at, end_at, received_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        )?;
        for s in &spans {
            accepted += insert.execute(params![
                s.id,
                agent_id,
                s.device.as_str(),
                s.device_model,
                s.kind.as_str(),
                s.target,
                s.category.as_str(),
                stamp(s.start),
                stamp(s.end),
                now,
            ])?;
        }
    }
    tx.commit()?;
    Ok(Ingested { accepted, duplicates: spans.len() - accepted })
}

// ---------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------

#[derive(Serialize)]
pub struct ScreenTimeSpan {
    pub id: String,
    pub device: Device,
    pub device_model: Option<String>,
    pub kind: SpanKind,
    pub target: String,
    pub category: Category,
    pub start: String,
    pub end: String,
    pub seconds: i64,
}

#[derive(Serialize)]
pub struct DeviceTotal {
    pub device: Device,
    pub seconds: i64,
}

#[derive(Serialize)]
pub struct TargetTotal {
    pub kind: SpanKind,
    pub target: String,
    pub category: Category,
    pub device: Device,
    pub seconds: i64,
}

#[derive(Serialize)]
pub struct ScreenTimeSummary {
    pub total_seconds: i64,
    pub by_device: Vec<DeviceTotal>,
    pub by_target: Vec<TargetTotal>,
}

#[derive(Serialize)]
pub struct ScreenTime {
    pub from: String,
    pub to: String,
    pub spans: Vec<ScreenTimeSpan>,
    pub summary: ScreenTimeSummary,
}

fn corrupt(what: String) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, what.into())
}

pub fn read(
    conn: &Connection,
    now: &str,
    from: Option<&str>,
    to: Option<&str>,
    device: Option<&str>,
) -> Result<ScreenTime, ApiError> {
    let device_filter = match device {
        Some(raw) => Some(
            Device::parse(raw)
                .ok_or_else(|| ApiError::BadRequest(format!("unknown device {raw:?} (one of {})", Device::names())))?,
        ),
        None => None,
    };
    let (range, _) = resolve_range(conn, now, from, to)?;
    let from_s = stamp(range.from);
    let to_s = stamp(range.to);

    let sql = if device_filter.is_some() {
        "SELECT id, device, device_model, kind, target, category, start_at, end_at
         FROM screen_time_spans
         WHERE end_at > ?1 AND start_at < ?2 AND device = ?3
         ORDER BY start_at, id"
    } else {
        "SELECT id, device, device_model, kind, target, category, start_at, end_at
         FROM screen_time_spans
         WHERE end_at > ?1 AND start_at < ?2
         ORDER BY start_at, id"
    };

    let mut stmt = conn.prepare(sql)?;
    let map_row = |row: &rusqlite::Row| -> rusqlite::Result<Option<ScreenTimeSpan>> {
        let id: String = row.get(0)?;
        let device_s: String = row.get(1)?;
        let device_model: Option<String> = row.get(2)?;
        let kind_s: String = row.get(3)?;
        let target: String = row.get(4)?;
        let cat_s: String = row.get(5)?;
        let start_s: String = row.get(6)?;
        let end_s: String = row.get(7)?;

        let device = Device::parse(&device_s).ok_or_else(|| corrupt(format!("device {device_s}")))?;
        let kind = SpanKind::parse(&kind_s).ok_or_else(|| corrupt(format!("kind {kind_s}")))?;
        let category = Category::parse(&cat_s).ok_or_else(|| corrupt(format!("category {cat_s}")))?;
        let start = DateTime::parse_from_rfc3339(&start_s).map_err(|e| corrupt(e.to_string()))?.to_utc();
        let end = DateTime::parse_from_rfc3339(&end_s).map_err(|e| corrupt(e.to_string()))?.to_utc();

        let clipped_start = start.max(range.from);
        let clipped_end = end.min(range.to);
        if clipped_end <= clipped_start {
            return Ok(None);
        }
        let seconds = (clipped_end - clipped_start).num_seconds();
        if seconds <= 0 {
            return Ok(None);
        }
        Ok(Some(ScreenTimeSpan {
            id,
            device,
            device_model,
            kind,
            target,
            category,
            start: stamp(clipped_start),
            end: stamp(clipped_end),
            seconds,
        }))
    };

    let raw_spans: Vec<Option<ScreenTimeSpan>> = if let Some(d) = device_filter {
        stmt.query_map(params![&from_s, &to_s, d.as_str()], map_row)?.collect::<Result<_, _>>()?
    } else {
        stmt.query_map(params![&from_s, &to_s], map_row)?.collect::<Result<_, _>>()?
    };
    let spans: Vec<ScreenTimeSpan> = raw_spans.into_iter().flatten().collect();

    // Summarize: app spans count toward device & total time; web spans are included in
    // `by_target` so domains are visible without double-counting browser time in `by_device`.
    let mut by_device_map: BTreeMap<Device, i64> = BTreeMap::new();
    let mut by_target_map: BTreeMap<(SpanKind, String, Category, Device), i64> = BTreeMap::new();
    for s in &spans {
        if s.kind == SpanKind::App {
            *by_device_map.entry(s.device).or_insert(0) += s.seconds;
        }
        *by_target_map.entry((s.kind, s.target.clone(), s.category, s.device)).or_insert(0) += s.seconds;
    }

    let mut by_device: Vec<DeviceTotal> = by_device_map
        .into_iter()
        .map(|(device, seconds)| DeviceTotal { device, seconds })
        .collect();
    by_device.sort_by(|a, b| b.seconds.cmp(&a.seconds).then_with(|| a.device.cmp(&b.device)));

    let total_seconds = by_device.iter().map(|d| d.seconds).sum();

    let mut by_target: Vec<TargetTotal> = by_target_map
        .into_iter()
        .map(|((kind, target, category, device), seconds)| TargetTotal { kind, target, category, device, seconds })
        .collect();
    by_target.sort_by(|a, b| b.seconds.cmp(&a.seconds).then_with(|| a.target.cmp(&b.target)));

    Ok(ScreenTime {
        from: from_s,
        to: to_s,
        spans,
        summary: ScreenTimeSummary { total_seconds, by_device, by_target },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;
    use serde_json::json;

    #[test]
    fn domain_validation_rejects_urls_and_accepts_hosts() {
        assert!(is_domain("github.com"));
        assert!(is_domain("docs.rs"));
        assert!(is_domain("sub.example-site.co.uk"));
        assert!(!is_domain("https://github.com"));
        assert!(!is_domain("github.com/org/repo"));
        assert!(!is_domain("localhost"));
        assert!(!is_domain("-bad.com"));
        assert!(!is_domain("bad-.com"));
        assert!(!is_domain("github.com?q=1"));
        assert!(!is_domain("GitHub.com"));
    }

    #[test]
    fn ingest_and_read_screen_time_roundtrip() {
        let db = Db::open_in_memory().unwrap();
        let now = "2026-12-09T18:00:00.000Z";
        db.blocking(|conn| {
            conn.execute(
                "INSERT INTO agents (id, name, color, token_hash, created_at) VALUES (1, 'mac', '#000', 'h', 'x')",
                [],
            )
            .unwrap();
            let batch: ScreenTimeBatch = serde_json::from_value(json!({
                "spans": [
                    {
                        "id": "st:1",
                        "device": "iphone",
                        "device_model": "iPhone16,2",
                        "kind": "app",
                        "target": "com.apple.MobileSMS",
                        "category": "comms",
                        "start": "2026-12-09T10:00:00.000Z",
                        "end": "2026-12-09T10:15:00.000Z"
                    },
                    {
                        "id": "st:2",
                        "device": "mac",
                        "device_model": "Mac15,6",
                        "kind": "web",
                        "target": "GitHub.com",
                        "category": "browser",
                        "start": "2026-12-09T10:05:00.000Z",
                        "end": "2026-12-09T10:25:00.000Z"
                    }
                ]
            }))
            .unwrap();
            let res = ingest(conn, now, 1, batch).unwrap();
            assert_eq!(res, Ingested { accepted: 2, duplicates: 0 });

            // Resending the same batch counts as duplicates.
            let dup: ScreenTimeBatch = serde_json::from_value(json!({
                "spans": [{
                    "id": "st:1",
                    "device": "iphone",
                    "kind": "app",
                    "target": "com.apple.MobileSMS",
                    "category": "comms",
                    "start": "2026-12-09T10:00:00.000Z",
                    "end": "2026-12-09T10:15:00.000Z"
                }]
            }))
            .unwrap();
            assert_eq!(ingest(conn, now, 1, dup).unwrap(), Ingested { accepted: 0, duplicates: 1 });

            // Read all devices
            let out = read(conn, now, Some("2026-12-09T09:00:00.000Z"), Some("2026-12-09T12:00:00.000Z"), None).unwrap();
            assert_eq!(out.spans.len(), 2);
            assert_eq!(out.spans[1].target, "github.com");
            assert_eq!(out.summary.total_seconds, 900); // only app span counts toward device total
            assert_eq!(out.summary.by_target.len(), 2);

            // Filter by device
            let iphone = read(conn, now, Some("2026-12-09T09:00:00.000Z"), Some("2026-12-09T12:00:00.000Z"), Some("iphone")).unwrap();
            assert_eq!(iphone.spans.len(), 1);
            assert_eq!(iphone.spans[0].device, Device::Iphone);
        });
    }

    #[test]
    fn rejects_url_paths_and_bad_ranges() {
        let db = Db::open_in_memory().unwrap();
        let now = "2026-12-09T18:00:00.000Z";
        db.blocking(|conn| {
            conn.execute(
                "INSERT INTO agents (id, name, color, token_hash, created_at) VALUES (1, 'mac', '#000', 'h', 'x')",
                [],
            )
            .unwrap();
            let bad_url: ScreenTimeBatch = serde_json::from_value(json!({
                "spans": [{
                    "id": "st:bad",
                    "device": "mac",
                    "kind": "web",
                    "target": "github.com/secret/repo",
                    "category": "browser",
                    "start": "2026-12-09T10:00:00.000Z",
                    "end": "2026-12-09T10:05:00.000Z"
                }]
            }))
            .unwrap();
            assert!(ingest(conn, now, 1, bad_url).is_err());
        });
    }
}
