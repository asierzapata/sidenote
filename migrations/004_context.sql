-- What I'm thinking, for my agents: focus, goals, projects, people, worries, direction and
-- how to work with me. Only I write it; agents read it on every run. See docs/context.md.

CREATE TABLE context_items (
    id           INTEGER PRIMARY KEY,
    section      TEXT NOT NULL CHECK (section IN ('now', 'goal', 'project', 'person', 'radar', 'direction', 'preference')),
    title        TEXT NOT NULL,
    body         TEXT NOT NULL DEFAULT '',
    status       TEXT,                              -- health for projects, kind for radar and direction
    label        TEXT,                              -- a project's label, by name
    due_on       TEXT,                              -- until (now) or target (goal), a day in my timezone
    agent_id     INTEGER REFERENCES agents (id),    -- a preference for one agent only
    position     REAL NOT NULL,
    reviewed_at  TEXT NOT NULL,                     -- last edited or confirmed still true
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    archived_at  TEXT,
    CHECK (agent_id IS NULL OR section = 'preference')
);
CREATE INDEX context_items_by_section ON context_items (section, position);

-- The item as it stood after each change, so history can show and restore any version.
CREATE TABLE context_revisions (
    id        INTEGER PRIMARY KEY,
    item_id   INTEGER NOT NULL REFERENCES context_items (id),
    action    TEXT NOT NULL CHECK (action IN ('created', 'edited', 'reviewed', 'archived', 'unarchived', 'reverted')),
    section   TEXT NOT NULL,
    title     TEXT NOT NULL,
    body      TEXT NOT NULL,
    status    TEXT,
    label     TEXT,
    due_on    TEXT,
    agent_id  INTEGER,
    at        TEXT NOT NULL
);
CREATE INDEX context_revisions_by_item ON context_revisions (item_id, id);
