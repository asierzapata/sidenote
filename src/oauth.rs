//! OAuth 2.1 for chat apps that connect to `/mcp` (Gemini, ChatGPT, claude.ai). They can't
//! hold a pasted token, so they register themselves, send me to a consent page in the web
//! app, and get tokens that act as one of my agents. Approving a connection is choosing
//! (or creating) that agent, so everything a chat app writes carries an agent's name, its
//! history and its scorecard like any other agent's.
//!
//! What's supported is what MCP clients use: discovery (RFC 9728 and RFC 8414), dynamic
//! client registration (RFC 7591), the authorization code grant with PKCE S256 only, and
//! refresh tokens that rotate on every use. Codes, access tokens and refresh tokens are
//! random keys stored only as hashes, like every other key here.

use std::collections::HashMap;

use axum::Json;
use axum::extract::{Form, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::AppState;
use crate::agents;
use crate::api::{Body, agent_name};
use crate::auth::{ClientIp, Owner};
use crate::db::stamp;
use crate::error::ApiError;
use crate::keys;

/// How long an access token works before the client has to refresh it.
pub const ACCESS_TTL_SECONDS: i64 = 3600;
const CODE_TTL: &str = "+5 minutes";
/// Registration is open to anyone, as MCP clients expect, so the table is kept small.
const MAX_CLIENTS: i64 = 200;
const MAX_REDIRECT_URIS: usize = 10;

/// Where this server is, as the request reached it. `X-Forwarded-Proto` is believed only
/// behind the tunnel (`trust_forwarded`), where nothing else can set it; otherwise the
/// scheme is plain http. The host must look like a host, or it's `localhost`.
pub fn base_url(headers: &HeaderMap, trust_forwarded: bool) -> String {
    let header = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    let scheme = match header("x-forwarded-proto").filter(|_| trust_forwarded) {
        Some("https") => "https",
        _ => "http",
    };
    let host = header("host")
        .filter(|h| !h.is_empty() && h.len() <= 255 && h.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']')))
        .unwrap_or("localhost");
    format!("{scheme}://{host}")
}

/// Percent-encodes a query string component.
pub fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

// ---------------------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------------------

/// `/.well-known/oauth-protected-resource[/mcp]`: what `/mcp` is and who issues its tokens.
pub async fn protected_resource(State(state): State<AppState>, headers: HeaderMap) -> Json<Value> {
    let base = base_url(&headers, state.trust_forwarded);
    Json(json!({
        "resource": format!("{base}/mcp"),
        "authorization_servers": [base],
        "bearer_methods_supported": ["header"],
        "scopes_supported": ["sidenote"],
        "resource_name": "Sidenote",
    }))
}

/// `/.well-known/oauth-authorization-server` (and the OpenID path some clients try first).
pub async fn authorization_server(State(state): State<AppState>, headers: HeaderMap) -> Json<Value> {
    let base = base_url(&headers, state.trust_forwarded);
    Json(json!({
        "issuer": base,
        "authorization_endpoint": format!("{base}/oauth/authorize"),
        "token_endpoint": format!("{base}/oauth/token"),
        "registration_endpoint": format!("{base}/oauth/register"),
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none", "client_secret_basic", "client_secret_post"],
        "scopes_supported": ["sidenote"],
        "authorization_response_iss_parameter_supported": true,
    }))
}

// ---------------------------------------------------------------------------------------
// Errors in OAuth's own shape: `{ "error", "error_description" }`
// ---------------------------------------------------------------------------------------

#[derive(Debug)]
pub struct OAuthError {
    status: StatusCode,
    code: &'static str,
    description: String,
}

fn oauth_error(code: &'static str, description: impl Into<String>) -> OAuthError {
    let status = match code {
        "invalid_client" => StatusCode::UNAUTHORIZED,
        "temporarily_unavailable" => StatusCode::TOO_MANY_REQUESTS,
        _ => StatusCode::BAD_REQUEST,
    };
    OAuthError { status, code, description: description.into() }
}

impl IntoResponse for OAuthError {
    fn into_response(self) -> Response {
        (
            self.status,
            [(header::CACHE_CONTROL, "no-store")],
            Json(json!({ "error": self.code, "error_description": self.description })),
        )
            .into_response()
    }
}

impl From<ApiError> for OAuthError {
    fn from(e: ApiError) -> Self {
        match e {
            ApiError::BadRequest(m) => oauth_error("invalid_request", m),
            other => {
                let res = other.into_response();
                OAuthError { status: res.status(), code: "server_error", description: "something went wrong".into() }
            }
        }
    }
}

impl From<rusqlite::Error> for OAuthError {
    fn from(e: rusqlite::Error) -> Self {
        ApiError::from(e).into()
    }
}

// ---------------------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------------------

struct Client {
    id: i64,
    secret_hash: Option<String>,
    name: String,
    redirect_uris: Vec<String>,
}

fn client(conn: &Connection, client_id: &str) -> Result<Option<Client>, ApiError> {
    let row = conn
        .query_row(
            "SELECT id, secret_hash, name, redirect_uris FROM oauth_clients WHERE client_id = ?1",
            params![client_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get::<_, String>(3)?)),
        )
        .optional()?;
    Ok(row.map(|(id, secret_hash, name, uris)| Client {
        id,
        secret_hash,
        name,
        redirect_uris: serde_json::from_str(&uris).unwrap_or_default(),
    }))
}

/// A redirect URI a client may register: https anywhere, or http on this machine's loopback
/// for desktop clients. Exact match later, so no wildcards and no fragments.
fn redirect_uri_ok(uri: &str) -> bool {
    if uri.len() > 2000 || uri.contains('#') || uri.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    let host_start = if let Some(rest) = uri.strip_prefix("https://") {
        rest
    } else if let Some(rest) = uri.strip_prefix("http://") {
        let host = rest.split(['/', '?']).next().unwrap_or("");
        let host = host.rsplit_once(':').filter(|(h, port)| !h.is_empty() && port.chars().all(|c| c.is_ascii_digit()));
        let host = host.map_or(rest.split(['/', '?']).next().unwrap_or(""), |(h, _)| h);
        if !matches!(host, "localhost" | "127.0.0.1" | "[::1]") {
            return false;
        }
        rest
    } else {
        return false;
    };
    let host = host_start.split(['/', '?']).next().unwrap_or("");
    !host.is_empty() && !host.contains('@')
}

#[derive(Deserialize)]
pub struct Registration {
    #[serde(default)]
    redirect_uris: Vec<String>,
    client_name: Option<String>,
    token_endpoint_auth_method: Option<String>,
}

/// `POST /oauth/register`: anyone can register a client; only I can approve one.
pub async fn register(State(state): State<AppState>, ClientIp(ip): ClientIp, body: axum::body::Bytes) -> Result<Response, OAuthError> {
    if !state.register_limiter.allow(ip) {
        return Err(oauth_error("temporarily_unavailable", "too many registrations from this address; try again later"));
    }
    let reg: Registration =
        serde_json::from_slice(&body).map_err(|e| oauth_error("invalid_client_metadata", e.to_string()))?;
    if reg.redirect_uris.is_empty() || reg.redirect_uris.len() > MAX_REDIRECT_URIS {
        return Err(oauth_error("invalid_redirect_uri", "send 1 to 10 redirect_uris"));
    }
    if let Some(bad) = reg.redirect_uris.iter().find(|u| !redirect_uri_ok(u)) {
        return Err(oauth_error("invalid_redirect_uri", format!("{bad:?} must be https, or http on localhost")));
    }
    let name = reg
        .client_name
        .map(|n| n.trim().chars().filter(|c| !c.is_control()).take(100).collect::<String>())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| "Chat app".to_string());
    let method = reg.token_endpoint_auth_method.unwrap_or_else(|| "client_secret_basic".to_string());
    let public = match method.as_str() {
        "none" => true,
        "client_secret_basic" | "client_secret_post" => false,
        _ => return Err(oauth_error("invalid_client_metadata", "token_endpoint_auth_method must be none, client_secret_basic or client_secret_post")),
    };
    let client_id = format!("snc_{}", &keys::generate()[3..27]);
    let secret = (!public).then(keys::generate);
    let now = state.clock.now();
    let (stored_id, stored_secret, uris, stored_name) =
        (client_id.clone(), secret.as_deref().map(keys::hash), reg.redirect_uris.clone(), name.clone());
    state
        .db
        .call(move |conn| {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            // Codes nobody exchanged in time would otherwise keep their clients alive forever.
            tx.execute("DELETE FROM oauth_codes WHERE expires_at <= ?1", params![stamp(now)])?;
            let count: i64 = tx.query_row("SELECT COUNT(*) FROM oauth_clients", [], |r| r.get(0))?;
            if count >= MAX_CLIENTS {
                // Make room by forgetting registrations that never led to a connection.
                tx.execute(
                    "DELETE FROM oauth_clients
                     WHERE created_at < ?1
                       AND id NOT IN (SELECT client_id FROM oauth_grants)
                       AND id NOT IN (SELECT client_id FROM oauth_codes)",
                    params![stamp(now - chrono::Duration::hours(1))],
                )?;
                let count: i64 = tx.query_row("SELECT COUNT(*) FROM oauth_clients", [], |r| r.get(0))?;
                if count >= MAX_CLIENTS {
                    return Err(ApiError::BadRequest("too many registered clients; try again in an hour".into()));
                }
            }
            tx.execute(
                "INSERT INTO oauth_clients (client_id, secret_hash, name, redirect_uris, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![stored_id, stored_secret, stored_name, serde_json::to_string(&uris).unwrap(), stamp(now)],
            )?;
            tx.commit()?;
            Ok(())
        })
        .await?;
    let mut out = json!({
        "client_id": client_id,
        "client_id_issued_at": now.timestamp(),
        "client_name": name,
        "redirect_uris": reg.redirect_uris,
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "token_endpoint_auth_method": method,
    });
    if let Some(secret) = secret {
        out["client_secret"] = json!(secret);
        out["client_secret_expires_at"] = json!(0);
    }
    Ok((StatusCode::CREATED, [(header::CACHE_CONTROL, "no-store")], Json(out)).into_response())
}

// ---------------------------------------------------------------------------------------
// Consent: the web app's /oauth/authorize page asks these two, as me
// ---------------------------------------------------------------------------------------

/// The authorization request as the client sent it to `/oauth/authorize`.
#[derive(Deserialize)]
pub struct AuthorizeRequest {
    response_type: Option<String>,
    client_id: Option<String>,
    redirect_uri: Option<String>,
    code_challenge: Option<String>,
    code_challenge_method: Option<String>,
    state: Option<String>,
    // Sent by clients, not needed: there is one resource and one scope.
    #[allow(dead_code)]
    scope: Option<String>,
    #[allow(dead_code)]
    resource: Option<String>,
}

struct Checked {
    client: Client,
    redirect_uri: String,
    code_challenge: String,
    state: Option<String>,
}

/// Errors here are shown on the consent page and never sent to the redirect URI: until the
/// client and its redirect URI check out, there's nowhere safe to send them.
fn check(conn: &Connection, req: AuthorizeRequest) -> Result<Checked, ApiError> {
    let bad = |m: &str| Err(ApiError::BadRequest(m.to_string()));
    let Some(client) = client(conn, req.client_id.as_deref().unwrap_or(""))? else {
        return bad("This app isn't registered with Sidenote. Start connecting again from the app.");
    };
    let Some(redirect_uri) = req.redirect_uri.filter(|u| client.redirect_uris.contains(u)) else {
        return bad("The app sent a return address it didn't register, so Sidenote won't send you there.");
    };
    if req.response_type.as_deref() != Some("code") {
        return bad("The app asked for an unsupported response_type; only code is supported.");
    }
    if req.code_challenge_method.as_deref() != Some("S256") {
        return bad("The app didn't use PKCE with S256, which Sidenote requires.");
    }
    let code_challenge = req.code_challenge.unwrap_or_default();
    if !(43..=128).contains(&code_challenge.len())
        || !code_challenge.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return bad("The app sent an invalid code_challenge.");
    }
    if req.state.as_ref().is_some_and(|s| s.len() > 2000) {
        return bad("The app sent a state that's too long.");
    }
    Ok(Checked { client, redirect_uri, code_challenge, state: req.state })
}

fn redirect_with(redirect_uri: &str, params: &[(&str, &str)]) -> String {
    let mut url = redirect_uri.to_string();
    let mut sep = if url.contains('?') { '&' } else { '?' };
    for (k, v) in params {
        url.push(sep);
        url.push_str(k);
        url.push('=');
        url.push_str(&encode(v));
        sep = '&';
    }
    url
}

fn suggested_name(client_name: &str) -> String {
    let mut name = String::new();
    for c in client_name.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            name.push(c);
        } else if !name.ends_with('-') && !name.is_empty() {
            name.push('-');
        }
    }
    let name: String = name.trim_end_matches('-').chars().take(32).collect();
    let name = name.trim_end_matches('-').to_string();
    agent_name(name).unwrap_or_else(|_| "chat".to_string())
}

#[derive(Serialize)]
pub struct Consent {
    client_name: String,
    /// Where approving or denying sends me, so the page can say so.
    redirect_host: String,
    suggested_name: String,
    deny_url: String,
}

/// `GET /api/v1/oauth/request?<the authorize query>`: checks the request, for the consent page.
pub async fn request(State(state): State<AppState>, Owner(caller): Owner, headers: HeaderMap, Query(req): Query<AuthorizeRequest>) -> Result<Json<Consent>, ApiError> {
    let checked = caller.call(move |conn, _, _| check(conn, req)).await?;
    let issuer = base_url(&headers, state.trust_forwarded);
    let mut deny = vec![("error", "access_denied")];
    if let Some(state) = &checked.state {
        deny.push(("state", state));
    }
    deny.push(("iss", &issuer));
    let redirect_host = checked
        .redirect_uri
        .split("://")
        .nth(1)
        .and_then(|rest| rest.split(['/', '?']).next())
        .unwrap_or("")
        .to_string();
    Ok(Json(Consent {
        suggested_name: suggested_name(&checked.client.name),
        deny_url: redirect_with(&checked.redirect_uri, &deny),
        client_name: checked.client.name,
        redirect_host,
    }))
}

/// `POST /api/v1/oauth/approve`: the authorize query plus either `agent_id` (connect as an
/// agent I already have) or `name` (create one). Returns where to send the browser.
pub async fn approve(State(state): State<AppState>, Owner(caller): Owner, headers: HeaderMap, Body(input): Body<HashMap<String, Value>>) -> Result<Json<Value>, ApiError> {
    let text = |k: &str| input.get(k).and_then(|v| v.as_str()).map(str::to_string);
    let req = AuthorizeRequest {
        response_type: text("response_type"),
        client_id: text("client_id"),
        redirect_uri: text("redirect_uri"),
        code_challenge: text("code_challenge"),
        code_challenge_method: text("code_challenge_method"),
        state: text("state"),
        scope: None,
        resource: None,
    };
    let agent_id = input.get("agent_id").and_then(|v| v.as_i64());
    let name = match (agent_id, text("name")) {
        (Some(_), _) => None,
        (None, Some(name)) => Some(agent_name(name)?),
        (None, None) => return Err(ApiError::BadRequest("send agent_id or name".into())),
    };
    let code = keys::generate();
    let code_hash = keys::hash(&code);
    let checked = caller
        .call(move |conn, _, now| {
            let checked = check(conn, req)?;
            let agent_id = match name {
                // A new agent's own token is never shown: the chat app gets OAuth tokens instead.
                Some(name) => agents::create(conn, now, name, None, String::new(), agents::AgentScope::Write, None)?.0.id,
                None => agents::get(conn, now, agent_id.unwrap_or_default())?.id,
            };
            finish(conn, now, checked, agent_id, code_hash)
        })
        .await?;
    let issuer = base_url(&headers, state.trust_forwarded);
    let mut params = vec![("code", code.as_str())];
    if let Some(state) = &checked.1 {
        params.push(("state", state));
    }
    params.push(("iss", &issuer));
    Ok(Json(json!({ "redirect_url": redirect_with(&checked.0, &params) })))
}

/// Stores the code; returns the redirect URI and state to send back.
fn finish(conn: &Connection, now: &str, checked: Checked, agent_id: i64, code_hash: String) -> Result<(String, Option<String>), ApiError> {
    conn.execute("DELETE FROM oauth_codes WHERE expires_at <= ?1", params![now])?;
    conn.execute(
        "INSERT INTO oauth_codes (code_hash, client_id, agent_id, redirect_uri, code_challenge, expires_at)
         VALUES (?1, ?2, ?3, ?4, ?5, strftime('%Y-%m-%dT%H:%M:%fZ', ?6, ?7))",
        params![code_hash, checked.client.id, agent_id, checked.redirect_uri, checked.code_challenge, now, CODE_TTL],
    )?;
    Ok((checked.redirect_uri, checked.state))
}

// ---------------------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------------------

/// The client's id and secret, from HTTP Basic or the form.
fn client_credentials(headers: &HeaderMap, form: &HashMap<String, String>) -> (Option<String>, Option<String>) {
    let basic = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Basic "))
        .and_then(|b| STANDARD.decode(b.trim()).ok())
        .and_then(|b| String::from_utf8(b).ok())
        .and_then(|s| s.split_once(':').map(|(id, secret)| (url_decode(id), url_decode(secret))));
    match basic {
        Some((id, secret)) => (Some(id), Some(secret)),
        None => (form.get("client_id").cloned(), form.get("client_secret").cloned()),
    }
}

fn url_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                match u8::from_str_radix(std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or(""), 16) {
                    Ok(b) => {
                        out.push(b);
                        i += 3;
                        continue;
                    }
                    Err(_) => out.push(b'%'),
                }
            }
            b'+' => out.push(b' '),
            b => out.push(b),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn authenticate(conn: &Connection, headers: &HeaderMap, form: &HashMap<String, String>) -> Result<Client, OAuthError> {
    let (id, secret) = client_credentials(headers, form);
    let Some(client) = client(conn, id.as_deref().unwrap_or(""))? else {
        return Err(oauth_error("invalid_client", "unknown client"));
    };
    if let Some(hash) = &client.secret_hash
        && secret.as_deref().map(keys::hash).as_ref() != Some(hash)
    {
        return Err(oauth_error("invalid_client", "wrong or missing client secret"));
    }
    Ok(client)
}

fn pkce_ok(verifier: &str, challenge: &str) -> bool {
    (43..=128).contains(&verifier.len()) && URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes())) == challenge
}

fn issue(conn: &Connection, now: &str, client_id: i64, agent_id: i64, grant: Option<i64>) -> Result<Value, OAuthError> {
    let (access, refresh) = (keys::generate(), keys::generate());
    let expires = format!("+{ACCESS_TTL_SECONDS} seconds");
    match grant {
        None => conn.execute(
            "INSERT INTO oauth_grants (client_id, agent_id, access_hash, access_expires_at, refresh_hash, created_at)
             VALUES (?1, ?2, ?3, strftime('%Y-%m-%dT%H:%M:%fZ', ?5, ?6), ?4, ?5)",
            params![client_id, agent_id, keys::hash(&access), keys::hash(&refresh), now, expires],
        )?,
        Some(id) => conn.execute(
            "UPDATE oauth_grants SET access_hash = ?2, refresh_hash = ?3,
                 access_expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', ?4, ?5), refreshed_at = ?4
             WHERE id = ?1",
            params![id, keys::hash(&access), keys::hash(&refresh), now, expires],
        )?,
    };
    Ok(json!({
        "access_token": access,
        "token_type": "Bearer",
        "expires_in": ACCESS_TTL_SECONDS,
        "refresh_token": refresh,
        "scope": "sidenote",
    }))
}

/// `POST /oauth/token`, form-encoded: `authorization_code` and `refresh_token` grants.
pub async fn token(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    headers: HeaderMap,
    Form(form): Form<HashMap<String, String>>,
) -> Result<Response, OAuthError> {
    if !state.token_limiter.allow(ip) {
        return Err(oauth_error("temporarily_unavailable", "too many token requests from this address; slow down"));
    }
    let now = stamp(state.clock.now());
    let issued = state
        .db
        .call(move |conn| Ok(exchange(conn, &now, &headers, &form)))
        .await??;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(issued)).into_response())
}

fn exchange(conn: &mut Connection, now: &str, headers: &HeaderMap, form: &HashMap<String, String>) -> Result<Value, OAuthError> {
    let field = |k: &str| form.get(k).map(String::as_str).unwrap_or("");
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let client = authenticate(&tx, headers, form)?;
    let issued = match field("grant_type") {
        "authorization_code" => {
            // Taken out whatever happens next: a code works once.
            let code: Option<(i64, i64, String, String, String)> = tx
                .query_row(
                    "DELETE FROM oauth_codes WHERE code_hash = ?1
                     RETURNING client_id, agent_id, redirect_uri, code_challenge, expires_at",
                    params![keys::hash(field("code"))],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .optional()?;
            let Some((client_id, agent_id, redirect_uri, challenge, expires_at)) = code else {
                return Err(oauth_error("invalid_grant", "unknown or used code"));
            };
            if client_id != client.id || expires_at.as_str() <= now {
                tx.commit()?;
                return Err(oauth_error("invalid_grant", "the code expired or belongs to another client"));
            }
            if form.get("redirect_uri").is_some_and(|u| *u != redirect_uri) {
                tx.commit()?;
                return Err(oauth_error("invalid_grant", "redirect_uri doesn't match the authorization request"));
            }
            if !pkce_ok(field("code_verifier"), &challenge) {
                tx.commit()?;
                return Err(oauth_error("invalid_grant", "code_verifier doesn't match the code_challenge"));
            }
            if !agent_live(&tx, agent_id)? {
                tx.commit()?;
                return Err(oauth_error("invalid_grant", "the agent this code was for has been revoked"));
            }
            issue(&tx, now, client.id, agent_id, None)?
        }
        "refresh_token" => {
            let grant: Option<(i64, i64)> = tx
                .query_row(
                    "SELECT id, agent_id FROM oauth_grants WHERE refresh_hash = ?1 AND client_id = ?2",
                    params![keys::hash(field("refresh_token")), client.id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            let Some((grant_id, agent_id)) = grant.filter(|(_, agent)| agent_live(&tx, *agent).unwrap_or(false)) else {
                return Err(oauth_error("invalid_grant", "unknown refresh token; connect again"));
            };
            issue(&tx, now, client.id, agent_id, Some(grant_id))?
        }
        _ => return Err(oauth_error("unsupported_grant_type", "use authorization_code or refresh_token")),
    };
    tx.commit()?;
    Ok(issued)
}

fn agent_live(conn: &Connection, id: i64) -> Result<bool, ApiError> {
    Ok(conn
        .query_row("SELECT 1 FROM agents WHERE id = ?1 AND revoked_at IS NULL", params![id], |_| Ok(()))
        .optional()?
        .is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redirect_uris_are_https_or_loopback() {
        assert!(redirect_uri_ok("https://gemini.google.com/oauth/callback"));
        assert!(redirect_uri_ok("https://claude.ai/api/mcp/auth_callback"));
        assert!(redirect_uri_ok("http://localhost:6274/oauth/callback"));
        assert!(redirect_uri_ok("http://127.0.0.1/cb"));
        assert!(!redirect_uri_ok("http://evil.example/cb"));
        assert!(!redirect_uri_ok("http://localhost.evil.example/cb"));
        assert!(!redirect_uri_ok("https://a.example/cb#x"));
        assert!(!redirect_uri_ok("https://user@a.example/cb"));
        assert!(!redirect_uri_ok("javascript:alert(1)"));
        assert!(!redirect_uri_ok("https:///nohost"));
    }

    #[test]
    fn names_from_client_names() {
        assert_eq!(suggested_name("Gemini"), "gemini");
        assert_eq!(suggested_name("Claude (claude.ai)"), "claude-claude-ai");
        assert_eq!(suggested_name("ChatGPT"), "chatgpt");
        assert_eq!(suggested_name("!!!"), "chat");
        assert_eq!(suggested_name("Sidenote"), "chat");
    }

    #[test]
    fn query_components_round_trip() {
        assert_eq!(encode("a b&c=d/é"), "a%20b%26c%3Dd%2F%C3%A9");
        assert_eq!(url_decode("a%20b%26c+d"), "a b&c d");
        assert_eq!(url_decode("100%"), "100%");
    }

    #[test]
    fn pkce_s256() {
        let verifier = "dBjftJeZ4CVP-mJ92K9ZJvBe3qHnPnEMd6Nm7r4RTQ0";
        assert!(pkce_ok(verifier, "QoG-u_RdlNWrsJZ2ViaHmpDk1Q3J3USOEmJBB3cCmbk"));
        assert!(!pkce_ok(verifier, "QoG-u_RdlNWrsJZ2ViaHmpDk1Q3J3USOEmJBB3cCmbm"));
        assert!(!pkce_ok("short", "QoG-u_RdlNWrsJZ2ViaHmpDk1Q3J3USOEmJBB3cCmbk"));
    }
}
