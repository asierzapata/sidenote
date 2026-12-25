# Sidenote over MCP: agents that live in a chat

Sidenote's agents were designed as scheduled jobs: a token in their secrets, `curl` against `/api/v1`, a run every hour or every morning. Agents that live in a chat (the Gemini app, ChatGPT, claude.ai) can't work that way. They can't keep a secret or run `curl`, but they can call tools on a remote MCP server, and they sign in to one with OAuth. So Sidenote serves MCP at `/mcp` and is its own OAuth server.

## Decisions

- **A chat app is one of my agents.** Approving a connection picks an agent or creates one (named after the app: `gemini`). Everything it writes carries that agent's name, colour, history and scorecard. Revert works, and revoking the agent disconnects the app. The permission table in [design.md](design.md) doesn't change.
- **Agent powers, plus capture.** In a chat I *am* the person asking ("add a task to call Lena on Friday"), so the chat agent also gets `capture`, which files a line in my capture grammar exactly as Home would, under the agent's name. `POST /capture` is now open to every agent for the same reason. Dismiss, snooze, read marks, delete, margin notes and Context stay mine.
- **What I dictate is born read.** An entry a chat agent captures at my request starts read (`read_at = now`), so Today doesn't show my own words as new. If the captured line starts or ends with `!`, it asks for attention and arrives unread like any raised entry. `create_entry` is unchanged: what an agent writes on its own initiative still arrives unread.
- **Context items have ids.** `GET /context.md` (`read_context`) prefixes every item with `[#12]`, the id to pass as `about_item_id` to `post_observation`.
- **One implementation.** Each tool is one `/api/v1` request made with the caller's own token, through the same router the web app uses (`src/mcp.rs`). Validation, permissions, history and live updates are never duplicated, and a tool can never do what the REST API wouldn't let that agent do.
- **Stateless Streamable HTTP.** Every `POST /mcp` is one JSON-RPC message answered with one JSON response. No sessions and no server-to-client stream (`GET /mcp` is 405). Sidenote never pushes to agents, so nothing needs one.
- **Plain schemas.** Tool input schemas avoid unions and `additionalProperties`, which some clients (Gemini's among them) reject. `update_entry` clears a due date with `"none"` rather than `null`.

## Connecting

1. The chat app calls `/mcp` without a token and gets `401` with `WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/mcp"`.
2. It reads `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-authorization-server` (also served at `/.well-known/openid-configuration`).
3. It registers itself at `POST /oauth/register` (RFC 7591). Redirect URIs must be https, or http on loopback. Public clients (`token_endpoint_auth_method: none`) prove themselves with PKCE alone; others get a secret. At most 200 clients are kept; registrations that never led to a connection are pruned after an hour when the table is full. Registration is limited to 20 per hour per IP and `/oauth/token` to 60 per minute per IP (`429`), so nobody can fill the table or hammer tokens. Behind the tunnel the IP is `CF-Connecting-IP`.
4. It sends me to `/oauth/authorize`, a page in the web app. If I'm signed out, the key screen sends me back after I sign in. The page checks the request with `GET /api/v1/oauth/request` (unknown client, an unregistered redirect URI or no PKCE S256 are shown as errors and never redirected) and asks which agent to connect as. **Connect** calls `POST /api/v1/oauth/approve`, which returns the redirect with a single-use code (5 minutes) plus `state` and `iss`. **Cancel** returns `error=access_denied`.
5. The app exchanges the code at `POST /oauth/token` (authorization code with PKCE S256) for an access token (1 hour) and a refresh token. Refreshing rotates both, and a used refresh token stops working.

Codes and tokens are random keys stored only as SHA-256 hashes (`migrations/009_oauth.sql`). An access token resolves to its agent in the same lookup as an agent's own token (`src/auth.rs`), so it moves `last_seen_at` and clears quiet-agent notes like any request. Revoking or rotating the agent deletes its grants and any pending codes. Expired codes are pruned on every registration and approval. The issuer and URLs in discovery come from `Host`, with the scheme from `X-Forwarded-Proto` only when the server runs with `--behind-tunnel`; otherwise it's `http`. On the Agents screen, "New agent" asks whether the agent lives in a machine (token) or in a chat (the connector URL and steps; the new agent appears when I approve it). A chat agent's row and inspector say which app it lives in, it has no cadence or token to rotate, and revoking it reads "Disconnect and revoke". ⌘K has "Connect a chat app".

A plain agent token in `Authorization: Bearer` also works on `/mcp`, for clients that can send a header (Gemini CLI, Claude Code). The owner key gets 403: MCP is for agents.

## Tools

| Tool | Request |
|---|---|
| `read_context` | `GET /context.md` |
| `get_day` | `GET /days/{date}`, `today` by default (new: `/days/today` resolves in my timezone) |
| `list_entries`, `search`, `get_entry`, `entry_history`, `list_labels` | the matching `GET` |
| `capture` | `POST /capture` |
| `create_entry`, `update_entry` | `POST /entries`, `PATCH /entries/{id}` |
| `list_observations`, `post_observation`, `withdraw_observation` | `/observations` |
| `activity_visits`, `activity_metrics`, `activity_threads` | `GET /activity/visits`, `/activity/metrics`, `/activity/threads` (reading only: the Mac app writes activity events over REST; visits also return `waits`, `away` and `runs` spans) |

Results are the API's JSON with `*_html` fields removed (models read the markdown), and entries carry a `url` to open them in Sidenote. API errors come back as tool results with `isError: true`, so the model can read and recover. `initialize` returns [agents/mcp.md](agents/mcp.md) as `instructions`, with the agent's name filled in: the filing contract rewritten for a chat, where the owner is the one talking.

## Connecting Gemini

In the Gemini app, add a custom connector with the URL `https://<your sidenote host>/mcp`. Gemini registers itself, opens the consent page, and comes back connected. The same URL works in ChatGPT (developer mode connectors) and claude.ai (custom connectors).

## Open questions

1. **Consent from Gemini's in-app browser.** If the browser Gemini opens for OAuth doesn't share storage with the installed Sidenote app, I'll have to paste my owner key there once. A short-lived "approve from another device" code would avoid that.
2. **Unverified against the real clients.** The flow is tested end to end with a scripted client. Gemini, ChatGPT and claude.ai each have their own quirks (registration fields, `resource` checks, scope handling), and the first real connection may need small fixes.
