-- One person's space: no space_id anywhere. Timestamps are UTC RFC 3339 with
-- milliseconds ('2026-12-03T08:30:00.000Z'), so comparing the text compares the time.

CREATE TABLE settings (
    key    TEXT PRIMARY KEY,   -- owner_key_hash
    value  TEXT NOT NULL
);

CREATE TABLE agents (
    id                         INTEGER PRIMARY KEY,
    name                       TEXT NOT NULL,
    color                      TEXT NOT NULL,
    token_hash                 TEXT NOT NULL UNIQUE,
    expected_interval_minutes  INTEGER CHECK (expected_interval_minutes > 0),
    last_seen_at               TEXT,
    created_at                 TEXT NOT NULL,
    revoked_at                 TEXT
);
-- A revoked agent's name can be reused; its entries keep pointing at the old row.
CREATE UNIQUE INDEX agents_by_live_name ON agents (name) WHERE revoked_at IS NULL;

CREATE TABLE entries (
    id             INTEGER PRIMARY KEY,
    kind           TEXT NOT NULL CHECK (kind IN ('note', 'task', 'report')),
    title          TEXT NOT NULL,
    body           TEXT NOT NULL DEFAULT '',
    author_kind    TEXT NOT NULL CHECK (author_kind IN ('owner', 'agent', 'system')),
    agent_id       INTEGER REFERENCES agents (id),
    key            TEXT,
    parent_id      INTEGER REFERENCES entries (id),   -- set on margin notes
    due_on         TEXT,
    done_at        TEXT,
    attention        TEXT NOT NULL DEFAULT 'none' CHECK (attention IN ('none', 'normal', 'urgent')),        -- set by agents
    owner_attention  TEXT NOT NULL DEFAULT 'none' CHECK (owner_attention IN ('none', 'normal', 'urgent')),  -- set by me
    dismissed_at   TEXT,
    snoozed_until  TEXT,
    quiet_level    TEXT CHECK (quiet_level IN ('normal', 'urgent')),   -- the level I dismissed or snoozed
    read_at        TEXT,
    surfaced_at    TEXT NOT NULL,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    deleted_at     TEXT,
    CHECK ((author_kind = 'agent') = (agent_id IS NOT NULL)),
    CHECK (key IS NULL OR agent_id IS NOT NULL),
    CHECK (done_at IS NULL OR kind = 'task'),
    CHECK ((dismissed_at IS NULL AND snoozed_until IS NULL) = (quiet_level IS NULL))
);
-- Keys are unique per agent among live entries, so deleting an entry frees its key.
CREATE UNIQUE INDEX entries_by_key ON entries (agent_id, key) WHERE key IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX entries_by_surfaced ON entries (surfaced_at) WHERE deleted_at IS NULL AND parent_id IS NULL;
CREATE INDEX entries_by_parent ON entries (parent_id) WHERE parent_id IS NOT NULL;

CREATE TABLE labels (
    id    INTEGER PRIMARY KEY,
    name  TEXT NOT NULL UNIQUE
);

CREATE TABLE entry_labels (
    entry_id  INTEGER NOT NULL REFERENCES entries (id),
    label_id  INTEGER NOT NULL REFERENCES labels (id),
    PRIMARY KEY (entry_id, label_id)
);
CREATE INDEX entry_labels_by_label ON entry_labels (label_id);

-- Written only by entries::write and entries::insert, in the same transaction as the change.
CREATE TABLE entry_events (
    id          INTEGER PRIMARY KEY,
    entry_id    INTEGER NOT NULL REFERENCES entries (id),
    actor_kind  TEXT NOT NULL CHECK (actor_kind IN ('owner', 'agent', 'system')),
    agent_id    INTEGER REFERENCES agents (id),
    action      TEXT NOT NULL CHECK (action IN ('created', 'edited', 'completed', 'reopened', 'raised',
                                                'dismissed', 'snoozed', 'reverted', 'deleted', 'restored')),
    before      TEXT,   -- JSON object of the changed fields, null for created
    after       TEXT,
    at          TEXT NOT NULL
);
CREATE INDEX entry_events_by_entry ON entry_events (entry_id, id);
CREATE INDEX entry_events_by_time ON entry_events (at);
