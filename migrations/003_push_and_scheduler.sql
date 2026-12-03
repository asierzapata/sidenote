CREATE TABLE push_subscriptions (
    id          INTEGER PRIMARY KEY,
    endpoint    TEXT NOT NULL UNIQUE,
    p256dh      TEXT NOT NULL,
    auth        TEXT NOT NULL,
    user_agent  TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    last_ok_at  TEXT
);

-- Records the surfaced_at timestamp for which a web push has already been claimed/sent,
-- so repeated or concurrent scheduler runs never double-push.
ALTER TABLE entries ADD COLUMN pushed_surfaced_at TEXT;

-- Points to the active system entry filed for an agent's current quiet spell, or NULL
-- while the agent is healthy. Prevents filing one entry per minute.
ALTER TABLE agents ADD COLUMN quiet_entry_id INTEGER REFERENCES entries (id);
