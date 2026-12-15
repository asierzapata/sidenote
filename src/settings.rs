//! Settings that belong to the space rather than to a client.

use chrono::{DateTime, Days, NaiveDate, TimeZone, Utc};
use chrono_tz::Tz;
use rusqlite::{Connection, OptionalExtension, params};

use crate::db::stamp;
use crate::entries::Today;
use crate::error::ApiError;

/// My timezone, which decides what "today" and "fri" mean. UTC until a client sets it.
pub fn timezone(conn: &Connection) -> Result<Tz, ApiError> {
    let name: Option<String> =
        conn.query_row("SELECT value FROM settings WHERE key = 'timezone'", [], |row| row.get(0)).optional()?;
    Ok(name.and_then(|n| n.parse().ok()).unwrap_or(Tz::UTC))
}

pub fn set_timezone(conn: &Connection, tz: Tz) -> Result<(), ApiError> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES ('timezone', ?1) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        params![tz.name()],
    )?;
    Ok(())
}

/// The hour my day starts and the hour my evening starts, my time: a due task asks from
/// the morning hour, and snooze offers "this evening" and "tomorrow morning" at them.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
pub struct DayHours {
    pub morning: u32,
    pub evening: u32,
}

impl Default for DayHours {
    fn default() -> Self {
        DayHours { morning: 8, evening: 18 }
    }
}

pub fn day_hours(conn: &Connection) -> Result<DayHours, ApiError> {
    let hour = |key: &str| -> Result<Option<u32>, ApiError> {
        let value: Option<String> =
            conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| row.get(0)).optional()?;
        Ok(value.and_then(|v| v.parse().ok()).filter(|h| *h < 24))
    };
    let default = DayHours::default();
    Ok(DayHours {
        morning: hour("morning_hour")?.unwrap_or(default.morning),
        evening: hour("evening_hour")?.unwrap_or(default.evening),
    })
}

pub fn set_day_hours(conn: &Connection, hours: DayHours) -> Result<(), ApiError> {
    for (key, value) in [("morning_hour", hours.morning), ("evening_hour", hours.evening)] {
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            params![key, value.to_string()],
        )?;
    }
    Ok(())
}

pub fn weekly_digest_enabled(conn: &Connection) -> Result<bool, ApiError> {
    let value: Option<String> = conn
        .query_row("SELECT value FROM settings WHERE key = 'weekly_digest_enabled'", [], |row| row.get(0))
        .optional()?;
    Ok(value.as_deref() == Some("true"))
}

pub fn set_weekly_digest_enabled(conn: &Connection, enabled: bool) -> Result<(), ApiError> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES ('weekly_digest_enabled', ?1) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        params![if enabled { "true" } else { "false" }],
    )?;
    Ok(())
}

pub fn last_backup_at(conn: &Connection) -> Result<Option<String>, ApiError> {
    Ok(conn
        .query_row("SELECT value FROM settings WHERE key = 'last_backup_at'", [], |row| row.get(0))
        .optional()?)
}

pub fn set_last_backup_at(conn: &Connection, at: &str) -> Result<(), ApiError> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES ('last_backup_at', ?1) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        params![at],
    )?;
    Ok(())
}

pub fn last_weekly_digest_week(conn: &Connection) -> Result<Option<String>, ApiError> {
    Ok(conn
        .query_row("SELECT value FROM settings WHERE key = 'last_weekly_digest_week'", [], |row| row.get(0))
        .optional()?)
}

pub fn set_last_weekly_digest_week(conn: &Connection, week: &str) -> Result<(), ApiError> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES ('last_weekly_digest_week', ?1) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        params![week],
    )?;
    Ok(())
}

/// What turns a stored entry into what it means now: my timezone and my morning.
#[derive(Clone, Copy, Debug)]
pub struct Clock {
    pub tz: Tz,
    pub morning: u32,
}

pub fn clock(conn: &Connection) -> Result<Clock, ApiError> {
    Ok(Clock { tz: timezone(conn)?, morning: day_hours(conn)?.morning })
}

pub fn local_date(now: &str, tz: Tz) -> NaiveDate {
    parse(now).with_timezone(&tz).date_naive()
}

pub fn today(now: &str, tz: Tz) -> Today {
    let date = local_date(now, tz);
    let week_end_date = date.checked_add_days(Days::new(7)).expect("dates this close are in range");
    Today {
        start: midnight(date, tz),
        week_end: midnight(week_end_date, tz),
        date: date.format("%Y-%m-%d").to_string(),
        week_end_date: week_end_date.format("%Y-%m-%d").to_string(),
    }
}

/// A local day as a UTC range: its midnight, and the next day's.
pub fn bounds(date: NaiveDate, tz: Tz) -> (String, String) {
    let next = date.checked_add_days(Days::new(1)).expect("a day after this one exists");
    (midnight(date, tz), midnight(next, tz))
}

/// The first instant of a local day, in UTC. A day that starts inside a DST gap starts at
/// the earliest time that exists.
fn midnight(date: NaiveDate, tz: Tz) -> String {
    at_hour(date, 0, tz)
}

/// A whole local hour of a day, in UTC. An hour inside a DST gap moves to the next one.
pub fn at_hour(date: NaiveDate, hour: u32, tz: Tz) -> String {
    let local = date.and_hms_opt(hour, 0, 0).expect("hours are 0-23");
    let at = tz
        .from_local_datetime(&local)
        .earliest()
        .or_else(|| tz.from_local_datetime(&(local + chrono::Duration::hours(1))).earliest())
        .expect("a day has an hour that exists");
    stamp(at.to_utc())
}

fn parse(now: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(now).expect("now is a stamp").to_utc()
}
