//! A chat app connecting end to end: discovery, registration, my consent, tokens, MCP tool
//! calls as the agent I approved, refresh, expiry and revocation.

use axum::Router;
use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::{DateTime, Duration, Utc};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sidenote::db::{Clock, Db};
use sidenote::{AppState, admin, app};
use tower::ServiceExt;

const REDIRECT: &str = "https://gemini.google.com/mcp/oauth/callback";
const VERIFIER: &str = "a-long-enough-pkce-code-verifier-for-the-tests-0123456789";

struct H {
    app: Router,
    clock: Clock,
    owner: String,
    db: Db,
}

struct Reply {
    status: StatusCode,
    headers: axum::http::HeaderMap,
    json: Value,
}

impl H {
    fn new() -> H {
        let db = Db::open_in_memory().unwrap();
        let owner = admin::init(&db).unwrap();
        let state = AppState::new(db.clone(), false);
        let clock = state.clock.clone();
        clock.set("2026-12-07T09:00:00Z".parse::<DateTime<Utc>>().unwrap());
        H { app: app(state), clock, owner, db }
    }

    async fn send(&self, req: Request<Body>) -> Reply {
        let res = self.app.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let headers = res.headers().clone();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        Reply { status, headers, json: serde_json::from_slice(&bytes).unwrap_or(Value::Null) }
    }

    async fn json(&self, method: Method, path: &str, token: Option<&str>, body: Option<Value>) -> Reply {
        let mut req = Request::builder().method(method).uri(path).header("host", "sidenote.test");
        if let Some(token) = token {
            req = req.header("authorization", format!("Bearer {token}"));
        }
        let req = match body {
            Some(b) => req.header("content-type", "application/json").body(Body::from(b.to_string())),
            None => req.body(Body::empty()),
        };
        self.send(req.unwrap()).await
    }

    async fn form(&self, path: &str, fields: &[(&str, &str)]) -> Reply {
        let body = fields.iter().map(|(k, v)| format!("{k}={}", enc(v))).collect::<Vec<_>>().join("&");
        let req = Request::builder()
            .method(Method::POST)
            .uri(path)
            .header("content-type", "application/x-www-form-urlencoded")
            .body(Body::from(body))
            .unwrap();
        self.send(req).await
    }

    async fn rpc(&self, token: &str, method: &str, params: Value) -> Reply {
        self.json(Method::POST, "/mcp", Some(token), Some(json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params })))
            .await
    }

    /// Calls a tool and returns its text, asserting it didn't fail.
    async fn tool(&self, token: &str, name: &str, args: Value) -> String {
        let r = self.rpc(token, "tools/call", json!({ "name": name, "arguments": args })).await;
        assert_eq!(r.status, StatusCode::OK, "{name}: {}", r.json);
        let result = &r.json["result"];
        assert_eq!(result["isError"], false, "{name}: {result}");
        result["content"][0]["text"].as_str().unwrap().to_string()
    }

    async fn register(&self, extra: Value) -> Value {
        let mut body = json!({ "client_name": "Gemini", "redirect_uris": [REDIRECT] });
        body.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        let r = self.json(Method::POST, "/oauth/register", None, Some(body)).await;
        assert_eq!(r.status, StatusCode::CREATED, "{}", r.json);
        r.json
    }

    /// What the client sent to /oauth/authorize, as the consent page passes it on.
    fn authorize_query(client_id: &str) -> Value {
        json!({
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": REDIRECT,
            "code_challenge": URL_SAFE_NO_PAD.encode(Sha256::digest(VERIFIER.as_bytes())),
            "code_challenge_method": "S256",
            "state": "xyz 1",
            "scope": "sidenote",
        })
    }

    /// Approves as me and returns the code from the redirect.
    async fn approve(&self, client_id: &str, agent: Value) -> String {
        let mut body = Self::authorize_query(client_id);
        body.as_object_mut().unwrap().extend(agent.as_object().unwrap().clone());
        let r = self.json(Method::POST, "/api/v1/oauth/approve", Some(&self.owner), Some(body)).await;
        assert_eq!(r.status, StatusCode::OK, "{}", r.json);
        let url = r.json["redirect_url"].as_str().unwrap();
        assert!(url.starts_with(&format!("{REDIRECT}?code=sn_")), "{url}");
        assert!(url.contains("&state=xyz%201&iss=http%3A%2F%2Fsidenote.test"), "{url}");
        url.split("code=").nth(1).unwrap().split('&').next().unwrap().to_string()
    }

    async fn exchange(&self, client_id: &str, code: &str) -> Reply {
        self.form(
            "/oauth/token",
            &[
                ("grant_type", "authorization_code"),
                ("code", code),
                ("redirect_uri", REDIRECT),
                ("client_id", client_id),
                ("code_verifier", VERIFIER),
            ],
        )
        .await
    }

    /// Registers, approves as a new agent called `name` and returns (client_id, tokens).
    async fn connect(&self, name: &str) -> (String, Value) {
        let client = self.register(json!({ "token_endpoint_auth_method": "none" })).await;
        let client_id = client["client_id"].as_str().unwrap().to_string();
        let code = self.approve(&client_id, json!({ "name": name })).await;
        let r = self.exchange(&client_id, &code).await;
        assert_eq!(r.status, StatusCode::OK, "{}", r.json);
        (client_id, r.json)
    }
}

fn enc(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn query(v: &Value) -> String {
    v.as_object().unwrap().iter().map(|(k, v)| format!("{k}={}", enc(v.as_str().unwrap()))).collect::<Vec<_>>().join("&")
}

#[tokio::test]
async fn an_unauthenticated_client_is_pointed_at_oauth() {
    let h = H::new();
    let r = h.rpc("nope", "initialize", json!({})).await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    assert_eq!(
        r.headers["www-authenticate"],
        "Bearer resource_metadata=\"http://sidenote.test/.well-known/oauth-protected-resource/mcp\""
    );

    let resource = h.json(Method::GET, "/.well-known/oauth-protected-resource/mcp", None, None).await.json;
    assert_eq!(resource["resource"], "http://sidenote.test/mcp");
    assert_eq!(resource["authorization_servers"], json!(["http://sidenote.test"]));

    let server = h.json(Method::GET, "/.well-known/oauth-authorization-server", None, None).await.json;
    assert_eq!(server["authorization_endpoint"], "http://sidenote.test/oauth/authorize");
    assert_eq!(server["token_endpoint"], "http://sidenote.test/oauth/token");
    assert_eq!(server["registration_endpoint"], "http://sidenote.test/oauth/register");
    assert_eq!(server["code_challenge_methods_supported"], json!(["S256"]));
}

#[tokio::test]
async fn a_chat_app_connects_as_the_agent_i_approve_and_files_through_tools() {
    let h = H::new();
    let client = h.register(json!({ "token_endpoint_auth_method": "none" })).await;
    let client_id = client["client_id"].as_str().unwrap();
    assert!(client.get("client_secret").is_none(), "public clients get no secret");

    // The consent page checks the request and learns what to show.
    let q = query(&H::authorize_query(client_id));
    let consent = h.json(Method::GET, &format!("/api/v1/oauth/request?{q}"), Some(&h.owner), None).await;
    assert_eq!(consent.status, StatusCode::OK, "{}", consent.json);
    assert_eq!(consent.json["client_name"], "Gemini");
    assert_eq!(consent.json["suggested_name"], "gemini");
    assert_eq!(consent.json["redirect_host"], "gemini.google.com");
    assert_eq!(
        consent.json["deny_url"],
        format!("{REDIRECT}?error=access_denied&state=xyz%201&iss=http%3A%2F%2Fsidenote.test")
    );

    let code = h.approve(client_id, json!({ "name": "gemini" })).await;
    let agents = h.json(Method::GET, "/api/v1/agents", Some(&h.owner), None).await.json;
    assert_eq!(agents["agents"][0]["connected_app"], "Gemini", "known from the moment I approve");
    let tokens = h.exchange(client_id, &code).await;
    assert_eq!(tokens.status, StatusCode::OK, "{}", tokens.json);
    assert_eq!(tokens.json["token_type"], "Bearer");
    assert_eq!(tokens.json["expires_in"], 3600);
    let access = tokens.json["access_token"].as_str().unwrap();
    let again = h.exchange(client_id, &code).await;
    assert_eq!((again.status, again.json["error"].as_str()), (StatusCode::BAD_REQUEST, Some("invalid_grant")), "a code works once");

    // The agent exists, and the Agents screen says which app it is.
    let agents = h.json(Method::GET, "/api/v1/agents", Some(&h.owner), None).await.json;
    assert_eq!(agents["agents"][0]["name"], "gemini");
    assert_eq!(agents["agents"][0]["connected_app"], "Gemini");

    let init = h.rpc(access, "initialize", json!({ "protocolVersion": "2025-06-18" })).await.json;
    assert_eq!(init["result"]["protocolVersion"], "2025-06-18");
    assert!(init["result"]["instructions"].as_str().unwrap().contains("as the agent \"gemini\""));
    let notified = h.json(Method::POST, "/mcp", Some(access), Some(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))).await;
    assert_eq!(notified.status, StatusCode::ACCEPTED);

    let tools = h.rpc(access, "tools/list", json!({})).await.json;
    let names: Vec<&str> = tools["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert!(names.contains(&"capture") && names.contains(&"read_context") && names.contains(&"update_entry"));

    // Capture files under the agent's name, with the owner's grammar.
    let filed: Value = serde_json::from_str(&h.tool(access, "capture", json!({ "text": "[] call Lena fri #sales" })).await).unwrap();
    assert_eq!(filed["kind"], "task");
    assert_eq!(filed["title"], "call Lena");
    assert_eq!(filed["labels"], json!(["sales"]));
    assert_eq!(filed["due_on"], "2026-12-11");
    assert_eq!(filed["author"]["name"], "gemini");
    let id = filed["id"].as_i64().unwrap();
    assert_eq!(filed["url"], format!("http://sidenote.test/entries/{id}"));

    let entry: Value = serde_json::from_str(&h.tool(access, "get_entry", json!({ "id": id })).await).unwrap();
    assert!(entry.get("body_html").is_none(), "models read markdown, not HTML");
    let day: Value = serde_json::from_str(&h.tool(access, "get_day", json!({})).await).unwrap();
    assert_eq!(day["date"], "2026-12-07");
    let done: Value = serde_json::from_str(&h.tool(access, "update_entry", json!({ "id": id, "done": true })).await).unwrap();
    assert!(done["done_at"].is_string());
    assert!(h.tool(access, "read_context", json!({})).await.starts_with('#'));

    // What an agent can't do comes back as a tool error, not a protocol error.
    let r = h.rpc(access, "tools/call", json!({ "name": "update_entry", "arguments": { "id": 999 } })).await.json;
    assert_eq!(r["result"]["isError"], true);
    let r = h.rpc(access, "tools/call", json!({ "name": "delete_everything", "arguments": {} })).await.json;
    assert_eq!(r["error"]["code"], -32602);
}

#[tokio::test]
async fn the_owner_key_and_other_agents_cant_approve_or_use_mcp() {
    let h = H::new();
    let agent = h.json(Method::POST, "/api/v1/agents", Some(&h.owner), Some(json!({ "name": "brief" }))).await.json;
    let agent_token = agent["token"].as_str().unwrap();
    let client = h.register(json!({ "token_endpoint_auth_method": "none" })).await;
    let mut body = H::authorize_query(client["client_id"].as_str().unwrap());
    body["name"] = json!("sneaky");
    let r = h.json(Method::POST, "/api/v1/oauth/approve", Some(agent_token), Some(body)).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);

    let r = h.rpc(&h.owner.clone(), "initialize", json!({})).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "MCP is for agents");
    // A plain agent token works on /mcp too, for clients that can send a header.
    let r = h.rpc(agent_token, "ping", json!({})).await;
    assert_eq!(r.json["result"], json!({}));
}

#[tokio::test]
async fn bad_authorization_requests_are_refused_on_the_page_not_redirected() {
    let h = H::new();
    let client = h.register(json!({ "token_endpoint_auth_method": "none" })).await;
    let client_id = client["client_id"].as_str().unwrap();
    for (field, value) in [
        ("client_id", "snc_unknown"),
        ("redirect_uri", "https://evil.example/cb"),
        ("code_challenge_method", "plain"),
        ("response_type", "token"),
    ] {
        let mut q = H::authorize_query(client_id);
        q[field] = json!(value);
        let r = h.json(Method::GET, &format!("/api/v1/oauth/request?{}", query(&q)), Some(&h.owner), None).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{field}");
    }

    let r = h.json(Method::POST, "/oauth/register", None, Some(json!({ "redirect_uris": ["http://evil.example/cb"] }))).await;
    assert_eq!((r.status, r.json["error"].as_str()), (StatusCode::BAD_REQUEST, Some("invalid_redirect_uri")));
}

#[tokio::test]
async fn codes_need_the_right_verifier_and_expire() {
    let h = H::new();
    let client = h.register(json!({ "token_endpoint_auth_method": "none" })).await;
    let client_id = client["client_id"].as_str().unwrap();

    let code = h.approve(client_id, json!({ "name": "gemini" })).await;
    let r = h
        .form(
            "/oauth/token",
            &[("grant_type", "authorization_code"), ("code", &code), ("client_id", client_id), ("code_verifier", &"x".repeat(50))],
        )
        .await;
    assert_eq!(r.json["error"], "invalid_grant");

    let agents = h.json(Method::GET, "/api/v1/agents", Some(&h.owner), None).await.json;
    let gemini = agents["agents"][0]["id"].as_i64().unwrap();
    let code = h.approve(client_id, json!({ "agent_id": gemini })).await;
    h.clock.set(h.clock.now() + Duration::minutes(6));
    assert_eq!(h.exchange(client_id, &code).await.json["error"], "invalid_grant");
}

#[tokio::test]
async fn refresh_rotates_and_access_expires_and_revoking_disconnects() {
    let h = H::new();
    let (client_id, tokens) = h.connect("gemini").await;
    let (access, refresh) = (tokens["access_token"].as_str().unwrap(), tokens["refresh_token"].as_str().unwrap());

    h.clock.set(h.clock.now() + Duration::minutes(61));
    assert_eq!(h.rpc(access, "ping", json!({})).await.status, StatusCode::UNAUTHORIZED, "access tokens expire");

    let refreshed = h.form("/oauth/token", &[("grant_type", "refresh_token"), ("refresh_token", refresh), ("client_id", &client_id)]).await;
    assert_eq!(refreshed.status, StatusCode::OK, "{}", refreshed.json);
    let new_access = refreshed.json["access_token"].as_str().unwrap();
    assert_eq!(h.rpc(new_access, "ping", json!({})).await.status, StatusCode::OK);
    let reused = h.form("/oauth/token", &[("grant_type", "refresh_token"), ("refresh_token", refresh), ("client_id", &client_id)]).await;
    assert_eq!(reused.json["error"], "invalid_grant", "refresh tokens rotate");

    let agents = h.json(Method::GET, "/api/v1/agents", Some(&h.owner), None).await.json;
    let id = agents["agents"][0]["id"].as_i64().unwrap();
    h.json(Method::DELETE, &format!("/api/v1/agents/{id}"), Some(&h.owner), None).await;
    assert_eq!(h.rpc(new_access, "ping", json!({})).await.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn confidential_clients_must_send_their_secret() {
    let h = H::new();
    let client = h.register(json!({})).await;
    let (client_id, secret) = (client["client_id"].as_str().unwrap(), client["client_secret"].as_str().unwrap());
    assert_eq!(client["token_endpoint_auth_method"], "client_secret_basic");

    let code = h.approve(client_id, json!({ "name": "chatgpt" })).await;
    let r = h.exchange(client_id, &code).await;
    assert_eq!((r.status, r.json["error"].as_str()), (StatusCode::UNAUTHORIZED, Some("invalid_client")));

    let code = h.approve(client_id, json!({ "agent_id": 1 })).await;
    let basic = base64::engine::general_purpose::STANDARD.encode(format!("{client_id}:{secret}"));
    let req = Request::builder()
        .method(Method::POST)
        .uri("/oauth/token")
        .header("content-type", "application/x-www-form-urlencoded")
        .header("authorization", format!("Basic {basic}"))
        .body(Body::from(format!(
            "grant_type=authorization_code&code={code}&redirect_uri={}&code_verifier={VERIFIER}",
            enc(REDIRECT)
        )))
        .unwrap();
    let r = h.send(req).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.json);
}

fn count(h: &H, table: &str) -> i64 {
    let sql = format!("SELECT COUNT(*) FROM {table}");
    h.db.blocking(|conn| conn.query_row(&sql, [], |r| r.get(0)).unwrap())
}

#[tokio::test]
async fn an_agent_discovers_context_item_ids_for_observations() {
    let h = H::new();
    let created = h
        .json(
            Method::POST,
            "/api/v1/context/items",
            Some(&h.owner),
            Some(json!({ "section": "goal", "title": "Ship Projections before February" })),
        )
        .await;
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.json);
    let item = created.json["id"].as_i64().unwrap();
    let (_, tokens) = h.connect("gemini").await;
    let access = tokens["access_token"].as_str().unwrap();

    let context = h.tool(access, "read_context", json!({})).await;
    assert!(context.contains(&format!("- [#{item}] **Ship Projections before February**")), "{context}");

    let posted: Value = serde_json::from_str(
        &h.tool(
            access,
            "post_observation",
            json!({ "key": "k", "section": "goal", "title": "Slipping", "about_item_id": item }),
        )
        .await,
    )
    .unwrap();
    assert_eq!(posted["about_item_id"], item);
}

#[tokio::test]
async fn what_the_owner_dictates_to_a_chat_agent_is_born_read_unless_it_asks_for_attention() {
    let h = H::new();
    let (_, tokens) = h.connect("gemini").await;
    let access = tokens["access_token"].as_str().unwrap();
    let capture = |text: &'static str| {
        let h = &h;
        async move { serde_json::from_str::<Value>(&h.tool(access, "capture", json!({ "text": text })).await).unwrap() }
    };
    assert!(capture("[] call Lena fri").await["read_at"].is_string(), "dictation starts read");
    assert!(capture("! [] call Lena now").await["read_at"].is_null(), "! raises it, so it arrives unread");
    let report: Value = serde_json::from_str(&h.tool(access, "create_entry", json!({ "kind": "note", "title": "Found it" })).await).unwrap();
    assert!(report["read_at"].is_null(), "what an agent writes on its own is still unread");
}

#[tokio::test]
async fn registration_and_tokens_are_rate_limited_per_ip() {
    let h = H::new();
    for _ in 0..20 {
        h.register(json!({ "token_endpoint_auth_method": "none" })).await;
    }
    let body = json!({ "redirect_uris": [REDIRECT] });
    let r = h.json(Method::POST, "/oauth/register", None, Some(body)).await;
    assert_eq!((r.status, r.json["error"].as_str()), (StatusCode::TOO_MANY_REQUESTS, Some("temporarily_unavailable")));
    assert_eq!(count(&h, "oauth_clients"), 20);

    for _ in 0..60 {
        let r = h.form("/oauth/token", &[("grant_type", "refresh_token"), ("refresh_token", "x"), ("client_id", "snc_nope")]).await;
        assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    }
    let r = h.form("/oauth/token", &[("grant_type", "refresh_token"), ("refresh_token", "x"), ("client_id", "snc_nope")]).await;
    assert_eq!(r.status, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn expired_codes_are_pruned_and_stop_pinning_clients() {
    let h = H::new();
    let client = h.register(json!({ "token_endpoint_auth_method": "none" })).await;
    h.approve(client["client_id"].as_str().unwrap(), json!({ "name": "gemini" })).await;
    assert_eq!(count(&h, "oauth_codes"), 1);

    h.clock.set(h.clock.now() + Duration::minutes(6));
    h.register(json!({ "token_endpoint_auth_method": "none" })).await;
    assert_eq!(count(&h, "oauth_codes"), 0, "the expired code is gone");
}

#[tokio::test]
async fn rotating_or_revoking_an_agent_invalidates_its_pending_codes() {
    let h = H::new();
    for action in ["rotate", "revoke"] {
        let agent = h.json(Method::POST, "/api/v1/agents", Some(&h.owner), Some(json!({ "name": action }))).await.json;
        let agent_id = agent["agent"]["id"].as_i64().unwrap();
        let client = h.register(json!({ "token_endpoint_auth_method": "none" })).await;
        let client_id = client["client_id"].as_str().unwrap();
        let code = h.approve(client_id, json!({ "agent_id": agent_id })).await;
        assert_eq!(count(&h, "oauth_codes"), 1);
        let r = if action == "rotate" {
            h.json(Method::POST, &format!("/api/v1/agents/{agent_id}/rotate"), Some(&h.owner), None).await
        } else {
            h.json(Method::DELETE, &format!("/api/v1/agents/{agent_id}"), Some(&h.owner), None).await
        };
        assert!(r.status.is_success(), "{action}: {}", r.json);
        assert_eq!(count(&h, "oauth_codes"), 0, "{action}");
        assert_eq!(h.exchange(client_id, &code).await.json["error"], "invalid_grant", "{action}");
    }
}

#[tokio::test]
async fn forwarded_proto_is_ignored_unless_behind_the_tunnel() {
    let h = H::new();
    let req = |h: &H| {
        let _ = h;
        Request::builder()
            .uri("/.well-known/oauth-authorization-server")
            .header("host", "sidenote.test")
            .header("x-forwarded-proto", "https")
            .body(Body::empty())
            .unwrap()
    };
    assert_eq!(h.send(req(&h)).await.json["issuer"], "http://sidenote.test");

    let db = Db::open_in_memory().unwrap();
    admin::init(&db).unwrap();
    let tunnel = H { app: app(AppState::new(db.clone(), true)), clock: Clock::default(), owner: String::new(), db };
    assert_eq!(tunnel.send(req(&tunnel)).await.json["issuer"], "https://sidenote.test");
}

#[tokio::test]
async fn read_only_agent_cannot_call_write_tools_and_device_key_is_forbidden_on_mcp() {
    let h = H::new();
    let created = h
        .json(Method::POST, "/api/v1/agents", Some(&h.owner), Some(json!({ "name": "ro-mcp", "scope": "read" })))
        .await
        .json;
    let ro_token = created["token"].as_str().unwrap().to_string();

    // Read tool succeeds.
    let entries_text = h.tool(&ro_token, "list_entries", json!({})).await;
    assert!(entries_text.contains("entries"), "{entries_text}");

    // Write tools return isError: true with 403.
    for (tool, args) in [
        ("create_entry", json!({ "kind": "note", "title": "Blocked" })),
        ("capture", json!({ "text": "Blocked" })),
        ("post_observation", json!({ "key": "k", "section": "goal", "title": "Blocked" })),
    ] {
        let r = h.rpc(&ro_token, "tools/call", json!({ "name": tool, "arguments": args })).await;
        assert_eq!(r.status, StatusCode::OK, "{tool}");
        assert_eq!(r.json["result"]["isError"], true, "{tool}: {}", r.json);
        assert!(r.json["result"]["content"][0]["text"].as_str().unwrap().contains("403"), "{tool}: {}", r.json);
    }

    // Capture-only device key gets 403 on /mcp.
    let dk = h
        .json(Method::POST, "/api/v1/device-keys", Some(&h.owner), Some(json!({ "name": "Phone" })))
        .await
        .json;
    let dk_token = dk["token"].as_str().unwrap();
    let r = h.rpc(dk_token, "ping", json!({})).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn a_chat_agent_reads_activity_through_tools_and_cant_write_it() {
    let h = H::new();
    let token = |name: &'static str| {
        let h = &h;
        async move {
            let r = h.json(Method::POST, "/api/v1/agents", Some(&h.owner), Some(json!({ "name": name }))).await;
            r.json["token"].as_str().unwrap().to_string()
        }
    };
    let mac = token("time-tracker").await;
    let chat = token("daily-brief").await;
    let thread = "web/web-search@stack:search-v2";
    let sent = h
        .json(
            Method::POST,
            "/api/v1/activity/events",
            Some(&mac),
            Some(json!({
                "threads": [{ "key": thread, "repo": "web", "worktree": "web-search", "branch": "b-3", "stack": "search-v2" }],
                "events": [
                    { "id": "01JF3Z8Q4M9X2V7K5N6P8R0001", "at": "2026-12-07T08:00:00.000Z", "kind": "focus", "thread": thread,
                      "surface": { "app": "com.rex.app", "category": "terminal", "ref": null } },
                    { "id": "01JF3Z8Q4M9X2V7K5N6P8R0002", "at": "2026-12-07T08:30:00.000Z", "kind": "presence", "state": "locked" }
                ]
            })),
        )
        .await;
    assert_eq!(sent.status, StatusCode::OK, "{}", sent.json);

    let visits: Value = serde_json::from_str(&h.tool(&chat, "activity_visits", json!({ "from": "2026-12-07", "thread": thread, "stray": 1 })).await).unwrap();
    assert_eq!(visits["visits"][0]["seconds"], 1800);
    assert_eq!(visits["visits"][0]["quadrant"], "polling");
    let metrics: Value = serde_json::from_str(&h.tool(&chat, "activity_metrics", json!({ "from": "2026-12-07", "to": "2026-12-07", "group_by": "thread" })).await).unwrap();
    assert_eq!(metrics["groups"][0]["key"], thread);
    assert_eq!(metrics["groups"][0]["active_seconds"], 1800);
    let threads: Value = serde_json::from_str(&h.tool(&chat, "activity_threads", json!({})).await).unwrap();
    assert_eq!(threads["threads"][0]["stack"], "search-v2");

    // There's no tool to write activity; the REST route is the Mac app's.
    let r = h.rpc(&chat, "tools/call", json!({ "name": "activity_events", "arguments": {} })).await;
    assert_eq!(r.json["error"]["code"], -32602);
}
