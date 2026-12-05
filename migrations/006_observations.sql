-- What agents notice about my work: claims they infer from what they read, kept per agent
-- by key, outside the feed. I confirm, correct, dismiss or adopt them. See docs/observations.md.

CREATE TABLE observations (
    id               INTEGER PRIMARY KEY,
    agent_id         INTEGER NOT NULL REFERENCES agents (id),
    key              TEXT NOT NULL,
    section          TEXT NOT NULL CHECK (section IN ('now', 'goal', 'project', 'person', 'radar', 'direction', 'preference')),
    title            TEXT NOT NULL,
    body             TEXT NOT NULL DEFAULT '',
    about_item_id    INTEGER REFERENCES context_items (id),   -- the Context line it bears on
    seen_count       INTEGER NOT NULL DEFAULT 1,
    last_seen_at     TEXT NOT NULL,                           -- last run that reaffirmed it
    verdict          TEXT CHECK (verdict IN ('confirmed', 'corrected', 'dismissed', 'adopted')),
    verdict_note     TEXT,                                    -- my correction
    verdict_at       TEXT,
    adopted_item_id  INTEGER REFERENCES context_items (id),
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL,                           -- last change to what it says
    withdrawn_at     TEXT,                                    -- the agent took it back
    CHECK ((verdict = 'corrected') = (verdict_note IS NOT NULL)),
    CHECK ((verdict IS NULL) = (verdict_at IS NULL))
);
-- One understanding per agent and key; a withdrawn observation frees its key.
CREATE UNIQUE INDEX observations_by_key ON observations (agent_id, key) WHERE withdrawn_at IS NULL;
