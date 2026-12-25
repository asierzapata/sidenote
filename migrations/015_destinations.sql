-- Destinations: the places outside the app an entry can reach me (a device that takes
-- pushes, a ticket printer), and one delivery per entry and destination. They replace the
-- level on each push subscription and the push retry queue.
--
-- `channel` says what kind of place it is. What each channel needs lives in `config` (JSON,
-- safe to show me) and `secret` (never answered by the API, exported or logged); a push
-- device keeps its keys in push_subscriptions.
CREATE TABLE destinations (
    id               INTEGER PRIMARY KEY,
    channel          TEXT NOT NULL,
    -- Empty for a device I haven't named: the web app names it after its browser.
    name             TEXT NOT NULL DEFAULT '',
    enabled          INTEGER NOT NULL DEFAULT 1,
    config           TEXT NOT NULL DEFAULT '{}',
    secret           TEXT,
    -- When it was last switched on or its filters last changed. Nothing that surfaced
    -- earlier is sent, so turning a device up to everything doesn't replay old entries.
    active_since     TEXT NOT NULL,
    created_at       TEXT NOT NULL,
    last_ok_at       TEXT,
    -- Why it needs me (a refused token, a wrong address). Nothing is sent until it's fixed.
    problem          TEXT,
    problem_entry_id INTEGER REFERENCES entries (id) ON DELETE SET NULL
);

-- A destination takes an entry that matches any of its filters, once.
CREATE TABLE destination_filters (
    id             INTEGER PRIMARY KEY,
    destination_id INTEGER NOT NULL REFERENCES destinations (id) ON DELETE CASCADE,
    min_level      TEXT NOT NULL CHECK (min_level IN ('none', 'normal', 'urgent')),
    label_id       INTEGER REFERENCES labels (id)
);
CREATE INDEX destination_filters_by_destination ON destination_filters (destination_id);

CREATE TABLE deliveries (
    id              INTEGER PRIMARY KEY,
    destination_id  INTEGER NOT NULL REFERENCES destinations (id) ON DELETE CASCADE,
    entry_id        INTEGER NOT NULL REFERENCES entries (id) ON DELETE CASCADE,
    -- The surfacing it belongs to: dropped if the entry has since surfaced again or gone quiet.
    surfaced_at     TEXT NOT NULL,
    state           TEXT NOT NULL CHECK (state IN ('waiting', 'sending', 'sent', 'failed', 'dropped')),
    attempts        INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT NOT NULL,
    expires_at      TEXT,
    -- What was sent, saved before the first attempt, for channels that must repeat it exactly.
    payload         TEXT,
    remote_id       TEXT,
    error           TEXT,
    created_at      TEXT NOT NULL,
    finished_at     TEXT
);
CREATE INDEX deliveries_by_entry ON deliveries (entry_id, destination_id);
CREATE INDEX deliveries_by_destination ON deliveries (destination_id, id);
CREATE INDEX deliveries_open ON deliveries (next_attempt_at) WHERE state IN ('waiting', 'sending');

-- Devices become destinations, keeping their ids. `off` was a level; now it's a switch.
INSERT INTO destinations (id, channel, enabled, active_since, created_at, last_ok_at)
SELECT id, 'push', level != 'off', created_at, created_at, last_ok_at FROM push_subscriptions;
INSERT INTO destination_filters (destination_id, min_level)
SELECT id, CASE level WHEN 'all' THEN 'normal' ELSE 'urgent' END FROM push_subscriptions;

INSERT INTO deliveries (destination_id, entry_id, surfaced_at, state, attempts, next_attempt_at, created_at)
SELECT subscription_id, entry_id, surfaced_at, 'waiting', attempts, retry_at, surfaced_at FROM push_retries;
DROP TABLE push_retries;

CREATE TABLE push_devices (
    id         INTEGER PRIMARY KEY REFERENCES destinations (id) ON DELETE CASCADE,
    endpoint   TEXT NOT NULL UNIQUE,
    p256dh     TEXT NOT NULL,
    auth       TEXT NOT NULL,
    user_agent TEXT NOT NULL DEFAULT ''
);
INSERT INTO push_devices (id, endpoint, p256dh, auth, user_agent)
SELECT id, endpoint, p256dh, auth, user_agent FROM push_subscriptions;
DROP TABLE push_subscriptions;
ALTER TABLE push_devices RENAME TO push_subscriptions;

-- The surfacing that was last routed to destinations, whatever they are.
ALTER TABLE entries RENAME COLUMN pushed_surfaced_at TO routed_surfaced_at;
-- Entries that never asked weren't looked at before. They have surfaced already.
UPDATE entries SET routed_surfaced_at = surfaced_at
WHERE routed_surfaced_at IS NULL AND attention = 'none' AND owner_attention = 'none';

-- The middle length of an entry, for places with little room: a ticket, a chat message.
ALTER TABLE entries ADD COLUMN summary TEXT NOT NULL DEFAULT '';

DROP TRIGGER search_insert;
DROP TRIGGER search_update;
DROP TRIGGER search_delete;
DROP TABLE search;
CREATE VIRTUAL TABLE search USING fts5(
    title, summary, body,
    content = 'entries', content_rowid = 'id',
    tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TRIGGER search_insert AFTER INSERT ON entries BEGIN
    INSERT INTO search (rowid, title, summary, body) VALUES (new.id, new.title, new.summary, new.body);
END;
CREATE TRIGGER search_update AFTER UPDATE OF title, summary, body ON entries BEGIN
    INSERT INTO search (search, rowid, title, summary, body) VALUES ('delete', old.id, old.title, old.summary, old.body);
    INSERT INTO search (rowid, title, summary, body) VALUES (new.id, new.title, new.summary, new.body);
END;
CREATE TRIGGER search_delete AFTER DELETE ON entries BEGIN
    INSERT INTO search (search, rowid, title, summary, body) VALUES ('delete', old.id, old.title, old.summary, old.body);
END;
INSERT INTO search (search) VALUES ('rebuild');

-- A due date now brings back any entry, not only a task. Notes whose day passed before this
-- stay quiet rather than all coming back at once.
UPDATE entries SET dismissed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), quiet_level = 'normal'
WHERE kind != 'task' AND parent_id IS NULL AND due_on < date('now')
  AND dismissed_at IS NULL AND snoozed_until IS NULL
  AND attention = 'none' AND owner_attention = 'none';

-- The weekly look-back is gone.
DELETE FROM settings WHERE key IN ('weekly_digest_enabled', 'last_weekly_digest_week');
