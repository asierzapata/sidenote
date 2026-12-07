-- Chat apps (Gemini, ChatGPT, claude.ai) connect to /mcp with OAuth instead of a pasted
-- token. A client registers itself, I approve it in the web app as one of my agents, and
-- the tokens it gets act as that agent. See docs/mcp.md.

CREATE TABLE oauth_clients (
    id            INTEGER PRIMARY KEY,
    client_id     TEXT NOT NULL UNIQUE,
    secret_hash   TEXT,                 -- NULL for public clients, which prove themselves with PKCE alone
    name          TEXT NOT NULL,
    redirect_uris TEXT NOT NULL,        -- JSON array of exact URIs
    created_at    TEXT NOT NULL
);

-- An approval waiting to be exchanged: single use, short-lived.
CREATE TABLE oauth_codes (
    code_hash      TEXT PRIMARY KEY,
    client_id      INTEGER NOT NULL REFERENCES oauth_clients (id),
    agent_id       INTEGER NOT NULL REFERENCES agents (id),
    redirect_uri   TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    expires_at     TEXT NOT NULL
);

-- A connected chat app: its current access and refresh tokens, both stored as hashes.
-- Refreshing replaces both. Rotating or revoking the agent deletes its grants.
CREATE TABLE oauth_grants (
    id                INTEGER PRIMARY KEY,
    client_id         INTEGER NOT NULL REFERENCES oauth_clients (id),
    agent_id          INTEGER NOT NULL REFERENCES agents (id),
    access_hash       TEXT NOT NULL UNIQUE,
    access_expires_at TEXT NOT NULL,
    refresh_hash      TEXT NOT NULL UNIQUE,
    created_at        TEXT NOT NULL,
    refreshed_at      TEXT
);
CREATE INDEX oauth_grants_by_agent ON oauth_grants (agent_id);
