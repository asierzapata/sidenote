-- Screen Time spans imported from macOS's local Screen Time database (knowledgeC.db)
-- across synced devices (Mac, iPhone, iPad). Kept separate from activity_events because
-- devices can overlap in time and Screen Time reports completed spans (start..end) rather
-- than a single-focus live stream.

CREATE TABLE screen_time_spans (
    id           TEXT PRIMARY KEY,
    agent_id     INTEGER NOT NULL REFERENCES agents (id),
    device       TEXT NOT NULL CHECK (device IN ('mac', 'iphone', 'ipad', 'other')),
    device_model TEXT,
    kind         TEXT NOT NULL CHECK (kind IN ('app', 'web')),
    target       TEXT NOT NULL,
    category     TEXT NOT NULL CHECK (category IN ('terminal', 'browser', 'comms', 'editor', 'other')),
    start_at     TEXT NOT NULL,
    end_at       TEXT NOT NULL,
    received_at  TEXT NOT NULL,
    CHECK (end_at > start_at)
);
CREATE INDEX screen_time_spans_by_start ON screen_time_spans (start_at, end_at);
CREATE INDEX screen_time_spans_by_end ON screen_time_spans (end_at);
