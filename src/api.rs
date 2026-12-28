//! `/api/v1`. Request bodies are checked here and become store types; nothing below this
//! layer checks them again.

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, FromRequest, Path, Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::json;

use crate::AppState;
use crate::admin;
use crate::agents::{self, AgentPatch, AgentScope};
use crate::context::{self, Reader, Section};
use crate::observations::{self, Verdict};
use crate::days;
use crate::auth::{Actor, AnyCaller, Caller, Owner, WriteCaller};
use crate::db::stamp;
use crate::destinations::{self, Channel, Destination};
use crate::entries::{self, Content, Entry, Filter, Kind, Level, Patch, SearchScope};
use crate::error::ApiError;
use crate::markdown;
use crate::printer::{self, Refusal};
use crate::push::{self, PushPayload, SubscriptionInput};
use crate::{attachments, capture, settings};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/me", get(me).patch(patch_me))
        .route("/live", get(crate::live::stream))
        .route("/settings", axum::routing::patch(patch_settings))
        .route("/export", get(export_all))
        .route("/home", get(home))
        .route("/capture", post(capture))
        .route("/entries", get(list_entries).post(create_entry))
        .route("/entries/{id}", get(get_entry).patch(patch_entry).delete(delete_entry))
        .route("/entries/{id}/restore", post(restore_entry))
        .route("/entries/{id}/history", get(history))
        .route("/entries/{id}/notes", post(add_note))
        .route("/entries/{id}/read", post(read))
        .route("/entries/{id}/unread", post(unread))
        .route("/entries/{id}/dismiss", post(dismiss))
        .route("/entries/{id}/snooze", post(snooze))
        .route("/entries/{id}/changes-seen", post(changes_seen))
        .route("/events/{id}", get(get_event))
        .route("/events/{id}/revert", post(revert))
        .route("/search", get(search))
        .route(
            "/attachments",
            post(upload_attachment).layer(DefaultBodyLimit::max(attachments::MAX_ATTACHMENT_BYTES)),
        )
        .route("/attachments/{id}", get(get_attachment))
        .route("/days/{date}", get(day))
        .route("/calendar", get(calendar))
        .route("/labels", get(list_labels))
        .route("/labels/{id}", axum::routing::patch(rename_label).delete(delete_label))
        .route("/labels/{id}/merge", post(merge_label))
        .route("/agents", get(list_agents).post(create_agent))
        .route("/agents/{id}", axum::routing::patch(patch_agent).delete(revoke_agent))
        .route("/agents/{id}/rotate", post(rotate_agent))
        .route("/agents/{id}/scorecard", get(agent_scorecard))
        .route("/device-keys", get(list_device_keys).post(create_device_key))
        .route("/device-keys/{id}", axum::routing::delete(revoke_device_key))
        .route("/context", get(get_context))
        .route("/context.md", get(context_markdown))
        .route("/context/preview", get(context_preview))
        .route("/context/items", post(create_context_item))
        .route("/context/items/{id}", axum::routing::patch(patch_context_item))
        .route("/context/items/{id}/history", get(context_history))
        .route("/context/revisions/{id}/restore", post(restore_context_revision))
        .route("/observations", get(list_observations).post(post_observation))
        .route("/observations/{id}", axum::routing::delete(withdraw_observation))
        .route("/observations/{id}/verdict", post(observation_verdict))
        .route("/activity/events", post(post_activity_events))
        .route("/activity/visits", get(activity_visits))
        .route("/activity/metrics", get(activity_metrics))
        .route("/activity/threads", get(activity_threads))
        .route("/activity/screen-time", post(post_activity_screen_time).get(activity_screen_time))
        .route("/oauth/request", get(crate::oauth::request))
        .route("/oauth/approve", post(crate::oauth::approve))
        .route("/push/vapid-key", get(vapid_key))
        .route("/push/subscriptions", get(list_push_subscriptions).post(create_push_subscription))
        .route("/push/subscriptions/{id}", axum::routing::patch(patch_push_subscription).delete(delete_push_subscription))
        .route("/destinations", get(list_destinations).post(create_destination))
        .route("/destinations/{id}", axum::routing::patch(patch_destination).delete(delete_destination))
        .route("/destinations/{id}/deliveries", get(list_deliveries))
        .route("/destinations/{id}/check", post(check_destination))
        .route("/destinations/{id}/test", post(test_destination))
        .route("/docs/filing.md", get(|| markdown_doc(include_str!("../docs/agents/filing.md"))))
        .route("/docs/api.md", get(|| markdown_doc(include_str!("../docs/agents/api.md"))))
        .fallback(|| async { ApiError::NotFound })
}

async fn markdown_doc(text: &'static str) -> impl IntoResponse {
    ([(header::CONTENT_TYPE, "text/markdown; charset=utf-8")], text)
}

/// JSON body whose errors come back in the API's error shape.
pub struct Body<T>(pub T);

impl<S: Send + Sync, T: DeserializeOwned> FromRequest<S> for Body<T> {
    type Rejection = ApiError;

    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        match Json::<T>::from_request(req, state).await {
            Ok(Json(value)) => Ok(Body(value)),
            Err(rejection) => Err(ApiError::BadRequest(rejection.body_text())),
        }
    }
}

/// Tells a field that was sent as `null` apart from one that wasn't sent.
fn nullable<'de, T: Deserialize<'de>, D: Deserializer<'de>>(d: D) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

fn bad<T>(message: &str) -> Result<T, ApiError> {
    Err(ApiError::BadRequest(message.to_string()))
}

// ---------------------------------------------------------------------------------------
// Validation: raw input in, store types out
// ---------------------------------------------------------------------------------------

const MAX_BODY_BYTES: usize = 1_000_000;
/// What fits on a ticket or in a chat message.
const MAX_SUMMARY_CHARS: usize = 1000;

fn title(raw: String) -> Result<String, ApiError> {
    let title = raw.trim().to_string();
    if title.is_empty() || title.chars().count() > 300 {
        return bad("title must be 1 to 300 characters");
    }
    Ok(title)
}

/// Refused rather than cut when it's too long: only its author knows what to leave out.
fn summary(raw: String) -> Result<String, ApiError> {
    let summary = raw.trim().to_string();
    let length = summary.chars().count();
    if length > MAX_SUMMARY_CHARS {
        return bad(&format!("summary must be at most {MAX_SUMMARY_CHARS} characters; this one has {length}. Shorten it, or leave it out."));
    }
    Ok(summary)
}

fn body(raw: String) -> Result<String, ApiError> {
    if raw.len() > MAX_BODY_BYTES {
        return bad("body must be under 1 MB");
    }
    Ok(raw)
}

fn is_slug(s: &str, max: usize) -> bool {
    !s.is_empty()
        && s.len() <= max
        && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
}

/// `#Work` and `work` are the same label. Duplicates collapse; order doesn't matter.
fn labels(raw: Vec<String>) -> Result<Vec<String>, ApiError> {
    let mut out = Vec::with_capacity(raw.len());
    for label in raw {
        let label = label.trim().trim_start_matches('#').to_lowercase();
        if !is_slug(&label, 32) {
            return bad("labels must be 1 to 32 characters of a-z, 0-9, - and _");
        }
        out.push(label);
    }
    out.sort();
    out.dedup();
    if out.len() > 20 {
        return bad("an entry can have at most 20 labels");
    }
    Ok(out)
}

fn due_on(raw: String) -> Result<String, ApiError> {
    let raw = raw.trim();
    match chrono::NaiveDate::parse_from_str(raw, "%Y-%m-%d") {
        Ok(day) => Ok(day.format("%Y-%m-%d").to_string()),
        Err(_) => bad("due_on must be a day like 2026-12-05"),
    }
}

fn key(raw: String) -> Result<String, ApiError> {
    let key = raw.trim().to_string();
    if key.is_empty() || key.len() > 128 || !key.chars().all(|c| c.is_ascii_graphic()) {
        return bad("key must be 1 to 128 printable characters without spaces");
    }
    Ok(key)
}

// ---------------------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------------------

async fn me(AnyCaller(caller): AnyCaller) -> Result<Json<serde_json::Value>, ApiError> {
    match caller.actor {
        Actor::Owner => {
            let (timezone, hours, last_backup_at) = caller
                .call(|conn, _, _| {
                    Ok((
                        settings::timezone(conn)?,
                        settings::day_hours(conn)?,
                        settings::last_backup_at(conn)?,
                    ))
                })
                .await?;
            Ok(Json(json!({
                "kind": "owner",
                "timezone": timezone.name(),
                "morning_hour": hours.morning,
                "evening_hour": hours.evening,
                "last_backup_at": last_backup_at,
            })))
        }
        Actor::Agent(id) => {
            let agent = caller.call(move |conn, _, now| agents::get(conn, now, id)).await?;
            Ok(Json(json!({
                "kind": "agent",
                "id": agent.id,
                "name": agent.name,
                "color": agent.color,
                "description": agent.description,
                "scope": agent.scope,
            })))
        }
        Actor::DeviceKey { id } => {
            let key = caller.call(move |conn, _, _| agents::get_device_key(conn, id)).await?;
            Ok(Json(json!({
                "kind": "device_key",
                "id": key.id,
                "name": key.name,
                "scope": key.scope,
            })))
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MePatchInput {
    description: String,
}

async fn patch_me(
    WriteCaller(caller): WriteCaller,
    Body(input): Body<MePatchInput>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let Actor::Agent(id) = caller.actor else {
        return bad("only agents have a description");
    };
    let desc = agent_description(input.description)?;
    let patch = AgentPatch { description: Some(desc), ..Default::default() };
    let agent = caller.call(move |conn, _, now| agents::patch(conn, now, id, patch)).await?;
    Ok(Json(json!({
        "kind": "agent",
        "id": agent.id,
        "name": agent.name,
        "color": agent.color,
        "description": agent.description,
        "scope": agent.scope,
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SettingsInput {
    timezone: Option<String>,
    morning_hour: Option<u32>,
    evening_hour: Option<u32>,
}

async fn patch_settings(Owner(caller): Owner, Body(input): Body<SettingsInput>) -> Result<StatusCode, ApiError> {
    // Everything is checked before anything is saved: a refused request changes nothing.
    let tz = match input.timezone {
        Some(name) => match name.trim().parse::<chrono_tz::Tz>() {
            Ok(tz) => Some(tz),
            Err(_) => return bad("timezone must be an IANA name like Europe/Madrid"),
        },
        None => None,
    };
    if input.morning_hour.into_iter().chain(input.evening_hour).any(|h| h > 23) {
        return bad("morning_hour and evening_hour are hours from 0 to 23");
    }
    caller
        .call(move |conn, _, _| {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            if input.morning_hour.is_some() || input.evening_hour.is_some() {
                let old = settings::day_hours(&tx)?;
                let hours = settings::DayHours {
                    morning: input.morning_hour.unwrap_or(old.morning),
                    evening: input.evening_hour.unwrap_or(old.evening),
                };
                if hours.morning >= hours.evening {
                    return bad("morning_hour must come before evening_hour");
                }
                settings::set_day_hours(&tx, hours)?;
            }
            if let Some(tz) = tz {
                settings::set_timezone(&tx, tz)?;
            }
            tx.commit()?;
            Ok(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn export_all(Owner(caller): Owner) -> Result<Json<serde_json::Value>, ApiError> {
    Ok(Json(caller.call(|conn, _, now| admin::export(conn, now)).await?))
}

#[derive(Serialize)]
struct HomeView {
    /// Today's date in my timezone.
    date: String,
    #[serde(flatten)]
    home: entries::Home,
    agents: Vec<agents::Agent>,
}

/// `?label=work` narrows Home, Days and the calendar to what carries it.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LabelFilter {
    label: Option<String>,
}

async fn home(Owner(caller): Owner, Query(f): Query<LabelFilter>) -> Result<Json<HomeView>, ApiError> {
    let view = caller
        .call(move |conn, _, now| {
            let today = settings::today(now, settings::timezone(conn)?);
            let home = entries::home(conn, now, &today, f.label.as_deref())?;
            Ok(HomeView { home, agents: agents::list(conn, now)?, date: today.date })
        })
        .await?;
    Ok(Json(view))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CaptureInput {
    text: String,
    /// Parse without saving, for the chips under the capture line.
    #[serde(default)]
    dry_run: bool,
    /// Labels to add to what the text names: the label Home is filtered by.
    #[serde(default)]
    labels: Vec<String>,
}

async fn capture(AnyCaller(caller): AnyCaller, Body(input): Body<CaptureInput>) -> Result<axum::response::Response, ApiError> {
    if matches!(caller.actor, Actor::Agent(_)) && caller.scope == AgentScope::Read {
        return Err(ApiError::Forbidden);
    }
    let text = body(input.text)?;
    let dry_run = input.dry_run;
    let extra = labels(input.labels)?;
    let parsed = caller
        .call(move |conn, _, now| {
            let dt = chrono::DateTime::parse_from_rfc3339(now)
                .map_err(|e| ApiError::Internal(e.into()))?
                .to_utc();
            let tz = settings::timezone(conn)?;
            let hours = settings::day_hours(conn)?;
            Ok(capture::parse(&text, dt, tz, hours))
        })
        .await?;
    if dry_run {
        let mut res = Json(parsed).into_response();
        res.extensions_mut().insert(crate::live::Unchanged);
        return Ok(res);
    }
    let mut all = parsed.labels;
    all.extend(extra);
    // The same rules as a post's labels, the 20-label cap included.
    let all = labels(all)?;
    let remind_at = parsed.remind_at;
    let later = parsed.later;
    let content = Content {
        kind: parsed.kind,
        title: title(parsed.title)?,
        summary: String::new(),
        body: parsed.body,
        labels: all,
        due_on: parsed.due_on,
        attention: parsed.attention,
    };
    let entry = caller.call(move |conn, actor, now| entries::create_captured(conn, actor, now, content, remind_at, later)).await?;
    if entry.asking {
        caller.wake_scheduler();
    }
    Ok((StatusCode::CREATED, Json(entry)).into_response())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EntryInput {
    kind: Kind,
    title: String,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    labels: Vec<String>,
    due_on: Option<String>,
    #[serde(default)]
    attention: Level,
    key: Option<String>,
    #[serde(default)]
    reraise: bool,
}

async fn create_entry(WriteCaller(caller): WriteCaller, Body(input): Body<EntryInput>) -> Result<impl IntoResponse, ApiError> {
    let content = Content {
        kind: input.kind,
        title: title(input.title)?,
        summary: summary(input.summary)?,
        body: body(input.body)?,
        labels: labels(input.labels)?,
        due_on: input.due_on.map(due_on).transpose()?,
        attention: input.attention,
    };
    let key = input.key.map(key).transpose()?;
    let reraise = input.reraise;
    let (entry, created) =
        caller.call(move |conn, actor, now| entries::create(conn, actor, now, content, key, reraise)).await?;
    // Where it goes is the scheduler's call. An agent's entry can have somewhere to go
    // without asking for me, such as a brief that's printed.
    if entry.asking || (created && caller.actor != Actor::Owner) {
        caller.wake_scheduler();
    }
    let mut res = (if created { StatusCode::CREATED } else { StatusCode::OK }, Json(&entry)).into_response();
    // A repost that changes nothing doesn't move `updated_at`: nothing to tell open tabs.
    if !created && entry.updated_at.as_str() != caller.now() {
        res.extensions_mut().insert(crate::live::Unchanged);
    }
    Ok(res)
}

async fn list_entries(caller: Caller, Query(filter): Query<Filter>) -> Result<Json<entries::Page>, ApiError> {
    Ok(Json(caller.call(move |conn, _, now| entries::list(conn, now, &filter)).await?))
}

#[derive(Serialize)]
struct Rendered {
    #[serde(flatten)]
    entry: Entry,
    summary_html: String,
    body_html: String,
}

impl From<Entry> for Rendered {
    fn from(entry: Entry) -> Rendered {
        Rendered { summary_html: markdown::render(&entry.summary), body_html: markdown::render(&entry.body), entry }
    }
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    entry: Rendered,
    notes: Vec<Rendered>,
    unseen_changes: Option<UnseenChanges>,
    mentioned_in: Vec<entries::EntryRef>,
}

/// What changed since I last looked, with the body as it was rendered the way the entry is.
#[derive(Serialize)]
struct UnseenChanges {
    #[serde(flatten)]
    unseen: entries::Unseen,
    before_body_html: Option<String>,
}

/// The body field of an event's `before` or `after`, rendered.
fn body_html(fields: &Option<serde_json::Value>) -> Option<String> {
    fields.as_ref()?.get("body")?.as_str().map(markdown::render)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EntryQuery {
    #[serde(default)]
    include_deleted: bool,
}

async fn get_entry(
    caller: Caller,
    Path(id): Path<i64>,
    Query(q): Query<EntryQuery>,
) -> Result<Json<Detail>, ApiError> {
    let include_deleted = q.include_deleted && caller.actor == Actor::Owner;
    let (entry, notes, unseen, mentioned_in) = caller
        .call(move |conn, _, now| {
            let entry = entries::get(conn, now, id, include_deleted)?;
            let notes = entries::notes(conn, now, id)?;
            let unseen = if entry.deleted_at.is_none() { entries::unseen(conn, id)? } else { None };
            let mentioned_in = entries::mentioned_in(conn, id)?;
            Ok((entry, notes, unseen, mentioned_in))
        })
        .await?;
    let unseen_changes = unseen.map(|unseen| UnseenChanges {
        before_body_html: unseen.before.get("body").and_then(|b| b.as_str()).map(markdown::render),
        unseen,
    });
    Ok(Json(Detail {
        entry: entry.into(),
        notes: notes.into_iter().map(Rendered::from).collect(),
        unseen_changes,
        mentioned_in,
    }))
}

#[derive(Serialize)]
struct EventDetail {
    #[serde(flatten)]
    event: entries::Event,
    before_body_html: Option<String>,
    after_body_html: Option<String>,
}

async fn get_event(caller: Caller, Path(id): Path<i64>) -> Result<Json<EventDetail>, ApiError> {
    let event = caller.call(move |conn, _, _| entries::event(conn, id)).await?;
    Ok(Json(EventDetail { before_body_html: body_html(&event.before), after_body_html: body_html(&event.after), event }))
}

async fn changes_seen(Owner(caller): Owner, Path(id): Path<i64>) -> Result<Json<Entry>, ApiError> {
    Ok(Json(caller.call(move |conn, _, now| entries::changes_seen(conn, now, id)).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PatchInput {
    kind: Option<Kind>,
    title: Option<String>,
    summary: Option<String>,
    body: Option<String>,
    labels: Option<Vec<String>>,
    #[serde(default, deserialize_with = "nullable")]
    due_on: Option<Option<String>>,
    attention: Option<Level>,
    done: Option<bool>,
    later: Option<bool>,
    #[serde(default)]
    reraise: bool,
}

async fn patch_entry(WriteCaller(caller): WriteCaller, Path(id): Path<i64>, Body(input): Body<PatchInput>) -> Result<Json<Entry>, ApiError> {
    let patch = Patch {
        kind: input.kind,
        title: input.title.map(title).transpose()?,
        summary: input.summary.map(summary).transpose()?,
        body: input.body.map(body).transpose()?,
        labels: input.labels.map(labels).transpose()?,
        due_on: input.due_on.map(|d| d.map(due_on).transpose()).transpose()?,
        attention: input.attention,
        done: input.done,
        later: input.later,
        reraise: input.reraise,
    };
    let entry = caller.call(move |conn, actor, now| entries::patch(conn, actor, now, id, patch)).await?;
    // Where it goes is the scheduler's call.
    if entry.asking {
        caller.wake_scheduler();
    }
    Ok(Json(entry))
}

async fn delete_entry(Owner(caller): Owner, Path(id): Path<i64>) -> Result<StatusCode, ApiError> {
    caller.call(move |conn, _, now| entries::delete(conn, now, id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn restore_entry(Owner(caller): Owner, Path(id): Path<i64>) -> Result<Json<Entry>, ApiError> {
    Ok(Json(caller.call(move |conn, _, now| entries::restore(conn, now, id)).await?))
}

async fn history(caller: Caller, Path(id): Path<i64>) -> Result<Json<serde_json::Value>, ApiError> {
    let events = caller.call(move |conn, _, _| entries::history(conn, id)).await?;
    Ok(Json(json!({ "events": events })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NoteInput {
    body: String,
}

async fn add_note(Owner(caller): Owner, Path(id): Path<i64>, Body(input): Body<NoteInput>) -> Result<impl IntoResponse, ApiError> {
    let text = body(input.body.trim().to_string())?;
    if text.is_empty() {
        return bad("body can't be empty");
    }
    let note = caller.call(move |conn, _, now| entries::add_note(conn, now, id, text)).await?;
    Ok((StatusCode::CREATED, Json(Rendered::from(note))))
}

async fn read(Owner(caller): Owner, Path(id): Path<i64>) -> Result<Json<Entry>, ApiError> {
    Ok(Json(caller.call(move |conn, _, now| entries::set_read(conn, now, id, true)).await?))
}

async fn unread(Owner(caller): Owner, Path(id): Path<i64>) -> Result<Json<Entry>, ApiError> {
    Ok(Json(caller.call(move |conn, _, now| entries::set_read(conn, now, id, false)).await?))
}

async fn dismiss(Owner(caller): Owner, Path(id): Path<i64>) -> Result<Json<Entry>, ApiError> {
    Ok(Json(caller.call(move |conn, _, now| entries::dismiss(conn, now, id)).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SnoozeInput {
    until: String,
}

async fn snooze(Owner(caller): Owner, Path(id): Path<i64>, Body(input): Body<SnoozeInput>) -> Result<Json<Entry>, ApiError> {
    let Ok(until) = chrono::DateTime::parse_from_rfc3339(input.until.trim()) else {
        return bad("until must be an RFC 3339 time like 2026-12-04T08:00:00+01:00");
    };
    let until = stamp(until.to_utc());
    Ok(Json(caller.call(move |conn, _, now| entries::snooze(conn, now, id, until)).await?))
}

async fn revert(Owner(caller): Owner, Path(id): Path<i64>) -> Result<Json<Entry>, ApiError> {
    Ok(Json(caller.call(move |conn, _, now| entries::revert(conn, now, id)).await?))
}

fn date(raw: &str) -> Result<chrono::NaiveDate, ApiError> {
    chrono::NaiveDate::parse_from_str(raw, "%Y-%m-%d").or_else(|_| bad("dates look like 2026-12-03"))
}

/// `/days/today` is today in my timezone, for agents that don't know it.
async fn day(caller: Caller, Path(raw): Path<String>, Query(f): Query<LabelFilter>) -> Result<Json<days::Day>, ApiError> {
    let date = if raw == "today" { None } else { Some(date(&raw)?) };
    let day = caller
        .call(move |conn, _, now| {
            let clock = settings::clock(conn)?;
            let date = date.unwrap_or_else(|| settings::local_date(now, clock.tz));
            days::day(conn, now, clock, date, f.label.as_deref())
        })
        .await?;
    Ok(Json(day))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CalendarQuery {
    month: String,
    label: Option<String>,
}

async fn calendar(caller: Caller, Query(q): Query<CalendarQuery>) -> Result<Json<serde_json::Value>, ApiError> {
    let first = date(&format!("{}-01", q.month)).or_else(|_| bad("months look like 2026-12"))?;
    let days = caller
        .call(move |conn, _, now| days::calendar(conn, now, settings::timezone(conn)?, first, q.label.as_deref()))
        .await?;
    Ok(Json(json!({ "month": q.month, "days": days })))
}

async fn search(caller: Caller, Query(query): Query<entries::SearchQuery>) -> Result<Json<entries::Page>, ApiError> {
    let page = caller
        .call(move |conn, actor, now| {
            if query.effective_scope() == SearchScope::Deleted && actor != Actor::Owner {
                return Err(ApiError::Forbidden);
            }
            entries::search(conn, now, &query)
        })
        .await?;
    Ok(Json(page))
}

async fn upload_attachment(
    State(state): State<AppState>,
    WriteCaller(caller): WriteCaller,
    headers: HeaderMap,
    bytes: Bytes,
) -> Result<impl IntoResponse, ApiError> {
    let mime = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let filename = headers
        .get("x-filename")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let files_dir = state.files_dir.clone();
    let attachment = caller
        .call(move |conn, _, now| attachments::save(conn, &files_dir, now, &mime, filename.as_deref(), &bytes))
        .await?;
    Ok((StatusCode::CREATED, Json(attachment)))
}

async fn get_attachment(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
    let files_dir = state.files_dir.clone();
    let (mime_type, bytes) = state.db.call(move |conn| attachments::load(conn, &files_dir, &id)).await?;
    let content_type = HeaderValue::from_str(&mime_type).unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream"));
    Ok((
        [
            (header::CONTENT_TYPE, content_type),
            (header::CONTENT_DISPOSITION, HeaderValue::from_static("inline")),
            (header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff")),
            (header::CACHE_CONTROL, HeaderValue::from_static("private, max-age=31536000, immutable")),
        ],
        bytes,
    ))
}

async fn list_labels(caller: Caller) -> Result<Json<serde_json::Value>, ApiError> {
    let labels = caller.call(|conn, _, _| entries::labels(conn)).await?;
    Ok(Json(json!({ "labels": labels })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LabelRename {
    name: String,
}

async fn rename_label(
    Owner(caller): Owner,
    Path(id): Path<i64>,
    Body(input): Body<LabelRename>,
) -> Result<Json<entries::Label>, ApiError> {
    let name = labels(vec![input.name])?.remove(0);
    Ok(Json(caller.call(move |conn, _, _| entries::rename_label(conn, id, &name)).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LabelMerge {
    into: i64,
}

async fn merge_label(
    Owner(caller): Owner,
    Path(id): Path<i64>,
    Body(input): Body<LabelMerge>,
) -> Result<Json<entries::Label>, ApiError> {
    Ok(Json(caller.call(move |conn, _, _| entries::merge_label(conn, id, input.into)).await?))
}

async fn delete_label(Owner(caller): Owner, Path(id): Path<i64>) -> Result<StatusCode, ApiError> {
    caller.call(move |conn, _, _| entries::delete_label(conn, id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

// ---------------------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------------------

const RESERVED_NAMES: [&str; 4] = ["owner", "system", "sidenote", "you"];

pub(crate) fn agent_name(raw: String) -> Result<String, ApiError> {
    let name = raw.trim().to_string();
    if !is_slug(&name, 32) || RESERVED_NAMES.contains(&name.as_str()) {
        return bad("an agent name must be 1 to 32 characters of a-z, 0-9, - and _, and not owner, system, sidenote or you");
    }
    Ok(name)
}

fn color(raw: String) -> Result<String, ApiError> {
    let color = raw.trim().to_lowercase();
    let hex = color.strip_prefix('#').unwrap_or("");
    if hex.len() != 6 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return bad("color must look like #2f5fa3");
    }
    Ok(color)
}

fn interval(minutes: i64) -> Result<i64, ApiError> {
    if !(1..=43_200).contains(&minutes) {
        return bad("expected_interval_minutes must be between 1 and 43200 (30 days)");
    }
    Ok(minutes)
}

fn agent_description(raw: String) -> Result<String, ApiError> {
    let desc = raw.trim().to_string();
    if desc.chars().count() > 200 {
        return bad("description must be at most 200 characters");
    }
    Ok(desc)
}

fn device_key_name(raw: String) -> Result<String, ApiError> {
    let name = raw.trim().to_string();
    if name.is_empty() || name.chars().count() > 64 {
        return bad("name must be 1 to 64 characters");
    }
    Ok(name)
}

async fn list_agents(Owner(caller): Owner) -> Result<Json<serde_json::Value>, ApiError> {
    let agents = caller.call(|conn, _, now| agents::list(conn, now)).await?;
    Ok(Json(json!({ "agents": agents })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AgentInput {
    name: String,
    color: Option<String>,
    description: Option<String>,
    scope: Option<AgentScope>,
    expected_interval_minutes: Option<i64>,
}

/// The prompt I paste into an agent to set it up: where Sidenote is, its token, the filing
/// guide and the API reference, all in one message. Built here so every client hands out the same text.
fn setup_instructions(headers: &HeaderMap, trust_forwarded: bool, name: &str, token: &str) -> String {
    let url = crate::oauth::base_url(headers, trust_forwarded);
    let setup = include_str!("../docs/agents/setup.md").replace("{{url}}", &url).replace("{{token}}", token).replace("{{name}}", name);
    // Self-contained: the agent never has to fetch the guides to follow them.
    [setup.as_str(), include_str!("../docs/agents/filing.md"), "\n---\n\n", include_str!("../docs/agents/api.md")].concat()
}

async fn create_agent(
    State(state): State<AppState>,
    Owner(caller): Owner,
    headers: HeaderMap,
    Body(input): Body<AgentInput>,
) -> Result<impl IntoResponse, ApiError> {
    let name = agent_name(input.name)?;
    let color = input.color.map(color).transpose()?;
    let description = input.description.map(agent_description).transpose()?.unwrap_or_default();
    let scope = input.scope.unwrap_or(AgentScope::Write);
    let minutes = input.expected_interval_minutes.map(interval).transpose()?;
    let (agent, token) = caller
        .call(move |conn, _, now| agents::create(conn, now, name, color, description, scope, minutes))
        .await?;
    let instructions = setup_instructions(&headers, state.trust_forwarded, &agent.name, &token);
    Ok((StatusCode::CREATED, Json(json!({ "agent": agent, "token": token, "instructions": instructions }))))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AgentPatchInput {
    name: Option<String>,
    color: Option<String>,
    description: Option<String>,
    scope: Option<AgentScope>,
    #[serde(default, deserialize_with = "nullable")]
    expected_interval_minutes: Option<Option<i64>>,
}

async fn patch_agent(
    Owner(caller): Owner,
    Path(id): Path<i64>,
    Body(input): Body<AgentPatchInput>,
) -> Result<Json<agents::Agent>, ApiError> {
    let patch = AgentPatch {
        name: input.name.map(agent_name).transpose()?,
        color: input.color.map(color).transpose()?,
        description: input.description.map(agent_description).transpose()?,
        scope: input.scope,
        expected_interval_minutes: input.expected_interval_minutes.map(|m| m.map(interval).transpose()).transpose()?,
    };
    let agent = caller.call(move |conn, _, now| agents::patch(conn, now, id, patch)).await?;
    caller.wake_scheduler();
    Ok(Json(agent))
}

async fn agent_scorecard(Owner(caller): Owner, Path(id): Path<i64>) -> Result<Json<agents::Scorecard>, ApiError> {
    Ok(Json(caller.call(move |conn, _, now| agents::scorecard(conn, now, id)).await?))
}

async fn rotate_agent(
    State(state): State<AppState>,
    Owner(caller): Owner,
    headers: HeaderMap,
    Path(id): Path<i64>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (name, token) = caller.call(move |conn, _, _| agents::rotate(conn, id)).await?;
    let instructions = setup_instructions(&headers, state.trust_forwarded, &name, &token);
    Ok(Json(json!({ "token": token, "instructions": instructions })))
}

async fn revoke_agent(Owner(caller): Owner, Path(id): Path<i64>) -> Result<StatusCode, ApiError> {
    caller.call(move |conn, _, now| agents::revoke(conn, now, id)).await?;
    caller.wake_scheduler();
    Ok(StatusCode::NO_CONTENT)
}

async fn list_device_keys(Owner(caller): Owner) -> Result<Json<serde_json::Value>, ApiError> {
    let keys = caller.call(|conn, _, _| agents::list_device_keys(conn)).await?;
    Ok(Json(json!({ "device_keys": keys })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeviceKeyInput {
    name: String,
}

async fn create_device_key(
    Owner(caller): Owner,
    Body(input): Body<DeviceKeyInput>,
) -> Result<impl IntoResponse, ApiError> {
    let name = device_key_name(input.name)?;
    let (key, token) = caller.call(move |conn, _, now| agents::create_device_key(conn, now, name)).await?;
    Ok((StatusCode::CREATED, Json(json!({ "key": key, "token": token }))))
}

async fn revoke_device_key(Owner(caller): Owner, Path(id): Path<i64>) -> Result<StatusCode, ApiError> {
    caller.call(move |conn, _, now| agents::revoke_device_key(conn, now, id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

// ---------------------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------------------

/// Today's date in my timezone, which decides when a Now item lapses.
fn local_today(conn: &rusqlite::Connection, now: &str) -> Result<String, ApiError> {
    Ok(settings::local_date(now, settings::timezone(conn)?).format("%Y-%m-%d").to_string())
}

fn section(raw: &str) -> Result<Section, ApiError> {
    Section::parse(raw.trim())
        .ok_or_else(|| ApiError::BadRequest("section is one of now, goal, project, person, radar, direction, preference".into()))
}

fn context_status(raw: String) -> Result<String, ApiError> {
    let status = raw.trim().to_lowercase();
    if !is_slug(&status, 32) {
        return bad("status must be a word like at_risk");
    }
    Ok(status)
}

fn context_label(raw: String) -> Result<String, ApiError> {
    Ok(labels(vec![raw])?.remove(0))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ContextQuery {
    #[serde(default)]
    archived: bool,
}

async fn get_context(caller: Caller, Query(q): Query<ContextQuery>) -> Result<Json<serde_json::Value>, ApiError> {
    let (items, updated_at, observations) = caller
        .call(move |conn, _, now| {
            let today = local_today(conn, now)?;
            Ok((
                context::list(conn, now, &today, q.archived)?,
                context::updated_at(conn)?,
                observations::list(conn, now, &observations::Filter::default())?,
            ))
        })
        .await?;
    Ok(Json(json!({ "items": items, "updated_at": updated_at, "observations": observations })))
}

/// The document an agent puts in its prompt: what it should see, and nothing for other agents.
async fn context_markdown(caller: Caller) -> Result<impl IntoResponse, ApiError> {
    let reader = match caller.actor {
        Actor::Owner => Reader::Everyone,
        Actor::Agent(id) => Reader::Agent(id),
        Actor::DeviceKey { .. } => return Err(ApiError::Forbidden),
    };
    let text = caller
        .call(move |conn, _, now| {
            let today = local_today(conn, now)?;
            context::markdown(conn, now, &today, reader)
        })
        .await?;
    Ok(([(header::CONTENT_TYPE, "text/markdown; charset=utf-8")], text))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PreviewQuery {
    agent: Option<i64>,
}

/// What one agent (or every agent) reads, rendered, for the "As agents read it" view.
async fn context_preview(Owner(caller): Owner, Query(q): Query<PreviewQuery>) -> Result<Json<serde_json::Value>, ApiError> {
    let reader = q.agent.map_or(Reader::Everyone, Reader::Agent);
    let text = caller
        .call(move |conn, _, now| {
            let today = local_today(conn, now)?;
            context::markdown(conn, now, &today, reader)
        })
        .await?;
    let html = markdown::render(&text);
    Ok(Json(json!({ "markdown": text, "html": html })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ContextItemInput {
    section: String,
    title: String,
    #[serde(default)]
    body: String,
    status: Option<String>,
    label: Option<String>,
    due_on: Option<String>,
    agent_id: Option<i64>,
}

async fn create_context_item(
    Owner(caller): Owner,
    Body(input): Body<ContextItemInput>,
) -> Result<impl IntoResponse, ApiError> {
    let content = context::Content {
        section: section(&input.section)?,
        title: title(input.title)?,
        body: body(input.body)?,
        status: input.status.map(context_status).transpose()?,
        label: input.label.map(context_label).transpose()?,
        due_on: input.due_on.map(due_on).transpose()?,
        agent_id: input.agent_id,
    };
    let item = caller
        .call(move |conn, _, now| {
            let today = local_today(conn, now)?;
            context::create(conn, now, &today, content)
        })
        .await?;
    Ok((StatusCode::CREATED, Json(item)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ContextItemPatch {
    section: Option<String>,
    title: Option<String>,
    body: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    status: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    label: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    due_on: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    agent_id: Option<Option<i64>>,
    position: Option<f64>,
    archived: Option<bool>,
    #[serde(default)]
    reviewed: bool,
}

async fn patch_context_item(
    Owner(caller): Owner,
    Path(id): Path<i64>,
    Body(input): Body<ContextItemPatch>,
) -> Result<Json<context::Item>, ApiError> {
    if input.position.is_some_and(|p| !p.is_finite()) {
        return bad("position must be a number");
    }
    let patch = context::Patch {
        section: input.section.as_deref().map(section).transpose()?,
        title: input.title.map(title).transpose()?,
        body: input.body.map(body).transpose()?,
        status: input.status.map(|s| s.map(context_status).transpose()).transpose()?,
        label: input.label.map(|l| l.map(context_label).transpose()).transpose()?,
        due_on: input.due_on.map(|d| d.map(due_on).transpose()).transpose()?,
        agent_id: input.agent_id,
        position: input.position,
        archived: input.archived,
        reviewed: input.reviewed,
    };
    let item = caller
        .call(move |conn, _, now| {
            let today = local_today(conn, now)?;
            context::patch(conn, now, &today, id, patch)
        })
        .await?;
    Ok(Json(item))
}

async fn context_history(caller: Caller, Path(id): Path<i64>) -> Result<Json<serde_json::Value>, ApiError> {
    let revisions = caller.call(move |conn, _, _| context::history(conn, id)).await?;
    Ok(Json(json!({ "revisions": revisions })))
}

async fn restore_context_revision(Owner(caller): Owner, Path(id): Path<i64>) -> Result<Json<context::Item>, ApiError> {
    let item = caller
        .call(move |conn, _, now| {
            let today = local_today(conn, now)?;
            context::restore(conn, now, &today, id)
        })
        .await?;
    Ok(Json(item))
}

// ---------------------------------------------------------------------------------------
// Observations
// ---------------------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ObservationQuery {
    /// `confirmed`, `corrected`, `dismissed`, `adopted`, or `none` for unreviewed ones.
    verdict: Option<String>,
    agent: Option<String>,
}

fn verdict(raw: &str) -> Result<Option<Verdict>, ApiError> {
    match raw.trim() {
        "none" => Ok(None),
        v => Verdict::parse(v)
            .map(Some)
            .ok_or_else(|| ApiError::BadRequest("verdict is one of confirmed, corrected, dismissed, adopted, none".into())),
    }
}

async fn list_observations(caller: Caller, Query(q): Query<ObservationQuery>) -> Result<Json<serde_json::Value>, ApiError> {
    let filter = observations::Filter { verdict: q.verdict.as_deref().map(verdict).transpose()?, agent: q.agent };
    let list = caller.call(move |conn, _, now| observations::list(conn, now, &filter)).await?;
    Ok(Json(json!({ "observations": list })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ObservationInput {
    key: String,
    section: String,
    title: String,
    #[serde(default)]
    body: String,
    about_item_id: Option<i64>,
}

/// Agents only: what I think goes in my own Context.
async fn post_observation(WriteCaller(caller): WriteCaller, Body(input): Body<ObservationInput>) -> Result<impl IntoResponse, ApiError> {
    let Actor::Agent(agent_id) = caller.actor else {
        return bad("only agents write observations; write your own lines in Context");
    };
    let input = observations::Input {
        key: key(input.key)?,
        section: section(&input.section)?,
        title: title(input.title)?,
        body: body(input.body)?,
        about_item_id: input.about_item_id,
    };
    let (observation, created) = caller.call(move |conn, _, now| observations::upsert(conn, now, agent_id, input)).await?;
    Ok((if created { StatusCode::CREATED } else { StatusCode::OK }, Json(observation)))
}

async fn withdraw_observation(WriteCaller(caller): WriteCaller, Path(id): Path<i64>) -> Result<StatusCode, ApiError> {
    let Actor::Agent(agent_id) = caller.actor else {
        return bad("only the agent that wrote an observation can withdraw it; dismiss it instead");
    };
    caller.call(move |conn, _, now| observations::withdraw(conn, now, agent_id, id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct VerdictInput {
    verdict: String,
    note: Option<String>,
}

async fn observation_verdict(
    Owner(caller): Owner,
    Path(id): Path<i64>,
    Body(input): Body<VerdictInput>,
) -> Result<Json<observations::Observation>, ApiError> {
    let verdict = verdict(&input.verdict)?;
    if input.note.as_ref().is_some_and(|n| n.len() > 2_000) {
        return bad("a correction must be under 2,000 characters");
    }
    let observation = caller
        .call(move |conn, _, now| {
            let today = local_today(conn, now)?;
            observations::set_verdict(conn, now, &today, id, verdict, input.note)
        })
        .await?;
    Ok(Json(observation))
}

// ---------------------------------------------------------------------------------------
// Activity
// ---------------------------------------------------------------------------------------

/// The Mac app, as an ordinary agent, sends its activity events here.
async fn post_activity_events(caller: Caller, Body(batch): Body<crate::activity::Batch>) -> Result<axum::response::Response, ApiError> {
    let Actor::Agent(agent_id) = caller.actor else {
        return Err(ApiError::Forbidden);
    };
    let ingested = caller.call(move |conn, _, now| crate::activity::ingest(conn, now, agent_id, batch)).await?;
    let mut res = Json(&ingested).into_response();
    if ingested.accepted == 0 {
        res.extensions_mut().insert(crate::live::Unchanged);
    }
    Ok(res)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ActivityVisitsQuery {
    from: Option<String>,
    to: Option<String>,
    thread: Option<String>,
}

async fn activity_visits(caller: Caller, Query(q): Query<ActivityVisitsQuery>) -> Result<Json<crate::activity::Visits>, ApiError> {
    let visits = caller
        .call(move |conn, _, now| crate::activity::visits(conn, now, q.from.as_deref(), q.to.as_deref(), q.thread.as_deref()))
        .await?;
    Ok(Json(visits))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ActivityMetricsQuery {
    from: Option<String>,
    to: Option<String>,
    group_by: Option<String>,
}

async fn activity_metrics(caller: Caller, Query(q): Query<ActivityMetricsQuery>) -> Result<Json<crate::activity::metrics::Metrics>, ApiError> {
    let metrics = caller
        .call(move |conn, _, now| crate::activity::metrics(conn, now, q.from.as_deref(), q.to.as_deref(), q.group_by.as_deref()))
        .await?;
    Ok(Json(metrics))
}

async fn activity_threads(caller: Caller) -> Result<Json<serde_json::Value>, ApiError> {
    let threads = caller.call(|conn, _, _| crate::activity::threads(conn)).await?;
    Ok(Json(json!({ "threads": threads })))
}

async fn post_activity_screen_time(
    caller: Caller,
    Body(batch): Body<crate::activity::screen_time::ScreenTimeBatch>,
) -> Result<axum::response::Response, ApiError> {
    let Actor::Agent(agent_id) = caller.actor else {
        return Err(ApiError::Forbidden);
    };
    let ingested = caller
        .call(move |conn, _, now| crate::activity::screen_time::ingest(conn, now, agent_id, batch))
        .await?;
    let mut res = Json(&ingested).into_response();
    if ingested.accepted == 0 {
        res.extensions_mut().insert(crate::live::Unchanged);
    }
    Ok(res)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ActivityScreenTimeQuery {
    from: Option<String>,
    to: Option<String>,
    device: Option<String>,
}

async fn activity_screen_time(
    caller: Caller,
    Query(q): Query<ActivityScreenTimeQuery>,
) -> Result<Json<crate::activity::screen_time::ScreenTime>, ApiError> {
    let data = caller
        .call(move |conn, _, now| {
            crate::activity::screen_time::read(conn, now, q.from.as_deref(), q.to.as_deref(), q.device.as_deref())
        })
        .await?;
    Ok(Json(data))
}

// ---------------------------------------------------------------------------------------
// Push subscriptions
// ---------------------------------------------------------------------------------------

async fn vapid_key(Owner(caller): Owner) -> Result<Json<serde_json::Value>, ApiError> {
    let keys = caller.call(|conn, _, _| push::ensure_vapid(conn)).await?;
    Ok(Json(json!({ "public_key": keys.public })))
}

async fn list_push_subscriptions(Owner(caller): Owner) -> Result<Json<serde_json::Value>, ApiError> {
    let subscriptions = caller.call(|conn, _, _| push::list_subscriptions(conn)).await?;
    Ok(Json(json!({ "subscriptions": subscriptions })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PushSubscriptionInput {
    endpoint: String,
    p256dh: String,
    auth: String,
    user_agent: Option<String>,
}

async fn create_push_subscription(
    Owner(caller): Owner,
    headers: HeaderMap,
    Body(input): Body<PushSubscriptionInput>,
) -> Result<impl IntoResponse, ApiError> {
    let ua = input.user_agent.unwrap_or_else(|| {
        headers.get(header::USER_AGENT).and_then(|v| v.to_str().ok()).unwrap_or("").to_string()
    });
    let sub = caller
        .call(move |conn, _, now| {
            push::upsert_subscription(
                conn,
                now,
                SubscriptionInput { endpoint: input.endpoint, p256dh: input.p256dh, auth: input.auth, user_agent: ua },
            )
        })
        .await?;
    Ok((StatusCode::CREATED, Json(sub)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PushSubscriptionPatch {
    level: push::DeviceLevel,
}

async fn patch_push_subscription(
    Owner(caller): Owner,
    Path(id): Path<i64>,
    Body(input): Body<PushSubscriptionPatch>,
) -> Result<Json<push::Subscription>, ApiError> {
    Ok(Json(caller.call(move |conn, _, now| push::set_level(conn, now, id, input.level)).await?))
}

async fn delete_push_subscription(Owner(caller): Owner, Path(id): Path<i64>) -> Result<StatusCode, ApiError> {
    caller.call(move |conn, _, now| push::delete_subscription(conn, now, id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

// ---------------------------------------------------------------------------------------
// Destinations. All owner only: an agent never learns where its entries go.
// ---------------------------------------------------------------------------------------

async fn list_destinations(Owner(caller): Owner) -> Result<Json<serde_json::Value>, ApiError> {
    let destinations = caller.call(|conn, _, _| destinations::list(conn)).await?;
    Ok(Json(json!({ "destinations": destinations })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FilterInput {
    min_level: Level,
    label: Option<String>,
}

fn filters(raw: Vec<FilterInput>) -> Result<Vec<destinations::Filter>, ApiError> {
    if raw.is_empty() || raw.len() > 10 {
        return bad("a destination needs 1 to 10 filters");
    }
    raw.into_iter()
        .map(|f| {
            let label = f.label.map(|l| labels(vec![l])).transpose()?.and_then(|mut l| l.pop());
            Ok(destinations::Filter { min_level: f.min_level, label })
        })
        .collect()
}

fn destination_name(raw: String) -> Result<String, ApiError> {
    let name = raw.trim().to_string();
    if name.chars().count() > 60 {
        return bad("name must be at most 60 characters");
    }
    Ok(name)
}

/// Checked here so a bad one is never quoted back.
fn printer_token(raw: String) -> Result<String, ApiError> {
    let token = raw.trim().to_string();
    if token.is_empty() || token.len() > 500 || !token.chars().all(|c| c.is_ascii_graphic()) {
        return bad("token must be 1 to 500 characters without spaces");
    }
    Ok(token)
}

fn printer_address(raw: String) -> Result<String, ApiError> {
    printer::address(&raw).or_else(bad)
}

/// Where the QR code on a ticket leads: this server as I reached it, if that's an address a
/// phone could open.
fn link_base(state: &AppState, headers: &HeaderMap) -> Option<String> {
    Some(crate::oauth::base_url(headers, state.trust_forwarded)).filter(|url| url.starts_with("https://"))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DestinationInput {
    channel: Channel,
    name: String,
    address: String,
    token: String,
    filters: Vec<FilterInput>,
}

async fn create_destination(
    State(state): State<AppState>,
    Owner(caller): Owner,
    headers: HeaderMap,
    Body(input): Body<DestinationInput>,
) -> Result<impl IntoResponse, ApiError> {
    if input.channel == Channel::Push {
        return bad("a device is added from the device itself, with POST /push/subscriptions");
    }
    let name = destination_name(input.name)?;
    if name.is_empty() {
        return bad("name can't be empty");
    }
    let to = printer::Connection { address: printer_address(input.address)?, token: printer_token(input.token)? };
    let filters = filters(input.filters)?;
    let link_base = link_base(&state, &headers);
    let created =
        caller.call(move |conn, _, now| destinations::create_printer(conn, now, &name, to, link_base, &filters)).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DestinationPatchInput {
    name: Option<String>,
    enabled: Option<bool>,
    filters: Option<Vec<FilterInput>>,
    address: Option<String>,
    token: Option<String>,
}

async fn patch_destination(
    State(state): State<AppState>,
    Owner(caller): Owner,
    headers: HeaderMap,
    Path(id): Path<i64>,
    Body(input): Body<DestinationPatchInput>,
) -> Result<Json<Destination>, ApiError> {
    let connection = (input.address.is_some() || input.token.is_some())
        .then(|| {
            Ok::<_, ApiError>(destinations::NewConnection {
                address: input.address.map(printer_address).transpose()?,
                token: input.token.map(printer_token).transpose()?,
                link_base: link_base(&state, &headers),
            })
        })
        .transpose()?;
    let patch = destinations::Patch {
        name: input.name.map(destination_name).transpose()?,
        enabled: input.enabled,
        filters: input.filters.map(filters).transpose()?,
        connection,
    };
    let patched = caller.call(move |conn, _, now| destinations::patch(conn, now, id, patch)).await?;
    // Something may have been waiting for the new token.
    caller.wake_scheduler();
    Ok(Json(patched))
}

async fn delete_destination(Owner(caller): Owner, Path(id): Path<i64>) -> Result<StatusCode, ApiError> {
    caller.call(move |conn, _, now| destinations::delete(conn, now, id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn list_deliveries(Owner(caller): Owner, Path(id): Path<i64>) -> Result<Json<serde_json::Value>, ApiError> {
    let deliveries = caller.call(move |conn, _, _| destinations::deliveries(conn, id)).await?;
    Ok(Json(json!({ "deliveries": deliveries })))
}

/// What a check or a test found, in words for me. It's `200` either way: the request worked.
async fn checked(caller: &Caller, id: i64, result: Result<String, Refusal>) -> Result<Json<serde_json::Value>, ApiError> {
    let answer = match &result {
        Ok(message) => json!({ "ok": true, "message": message }),
        Err(refusal) => json!({ "ok": false, "message": refusal.message() }),
    };
    caller.call(move |conn, _, now| destinations::record_check(conn, now, id, &result)).await?;
    caller.wake_scheduler();
    Ok(Json(answer))
}

/// Whether a printer can be reached and lets Sidenote in. Prints nothing.
async fn check_destination(
    State(state): State<AppState>,
    Owner(caller): Owner,
    Path(id): Path<i64>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let to = caller.call(move |conn, _, _| destinations::printer_connection(conn, id)).await?;
    let result = state.printer.check(&to).await;
    checked(&caller, id, result).await
}

/// Sends something harmless there: a notification, or a printed ticket.
async fn test_destination(
    State(state): State<AppState>,
    Owner(caller): Owner,
    Path(id): Path<i64>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let destination = caller.call(move |conn, _, _| destinations::get(conn, id)).await?;
    let result = match destination.channel {
        Channel::Push => {
            let (vapid, sub) = caller.call(move |conn, _, _| Ok((push::ensure_vapid(conn)?, push::subscription(conn, id)?))).await?;
            let payload = PushPayload {
                entry_id: 0,
                level: Level::Urgent,
                title: "Sidenote can reach this device".into(),
                body: "This is a test.".into(),
                url: "/destinations".into(),
            };
            match state.push.send(&sub, &vapid, &payload).await {
                push::Delivery::Ok => Ok("Sent. It should show on the device now.".into()),
                push::Delivery::Gone => Err(Refusal::Rejected(
                    "This device no longer takes notifications from Sidenote. Turn them on again from the device.".into(),
                )),
                push::Delivery::Failed(_) => Err(Refusal::Unreachable("The notification service didn't take it. Try again in a minute.".into())),
            }
        }
        Channel::Printer => {
            let to = caller.call(move |conn, _, _| destinations::printer_connection(conn, id)).await?;
            let expires = stamp(state.clock.now() + chrono::Duration::minutes(10));
            let ticket = crate::ticket::test(&destination.name, &expires).to_string();
            state
                .printer
                .print(&to, &crate::keys::generate_ticket(), &ticket)
                .await
                .map(|_| "Sent. It prints as soon as the printer is ready.".into())
        }
    };
    checked(&caller, id, result).await
}
