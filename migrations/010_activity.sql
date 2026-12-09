-- Where my attention goes: activity events sent by the Mac app, and the threads they point
-- at. Append-only; visits and metrics are derived on read and never stored.
-- See docs/activity.md. The CHECKs mirror the enums in src/activity/mod.rs.

-- One unit of work: a git worktree plus its PR stack (or branch). Upserted by key on ingest.
CREATE TABLE activity_threads (
    key            TEXT PRIMARY KEY,   -- <repo>/<worktree>@stack:<stack> or <repo>/<worktree>@<branch>, lowercased
    repo           TEXT NOT NULL,
    worktree       TEXT NOT NULL,
    branch         TEXT NOT NULL,
    stack          TEXT,
    rex_session    TEXT,
    first_seen_at  TEXT NOT NULL,
    last_seen_at   TEXT NOT NULL
);

CREATE TABLE activity_events (
    id                TEXT PRIMARY KEY,                                  -- ULID made on the Mac: the idempotency key
    agent_id          INTEGER NOT NULL REFERENCES agents (id),
    at                TEXT NOT NULL,                                     -- when it happened, UTC with milliseconds
    kind              TEXT NOT NULL CHECK (kind IN ('focus', 'presence', 'agent_state', 'action', 'trigger')),
    thread_key        TEXT REFERENCES activity_threads (key),
    surface_app       TEXT,
    surface_category  TEXT CHECK (surface_category IN ('terminal', 'browser', 'comms', 'editor', 'other')),
    ref_type          TEXT CHECK (ref_type IN ('rex_block', 'claude_session', 'pr')),
    ref_id            TEXT,
    state             TEXT,
    agent_session     TEXT,
    received_at       TEXT NOT NULL,
    CHECK (
        (kind = 'focus' AND state IS NULL)
        OR (kind = 'presence' AND state IN ('active', 'idle', 'locked', 'asleep', 'paused'))
        OR (kind = 'agent_state' AND state IN ('running', 'waiting_input', 'waiting_permission', 'done', 'ended'))
        OR (kind = 'action' AND state IN ('prompt_submitted', 'permission_granted', 'commit'))
        OR (kind = 'trigger' AND state IN ('notification:slack', 'notification:claude', 'notification:mail', 'notification:calendar', 'notification:other'))
    ),
    CHECK ((surface_app IS NULL) = (surface_category IS NULL)),
    CHECK (kind <> 'focus' OR surface_app IS NOT NULL),
    CHECK ((ref_type IS NULL) = (ref_id IS NULL)),
    CHECK (ref_type IS NULL OR surface_app IS NOT NULL)
);
CREATE INDEX activity_events_by_at ON activity_events (at, id);
