-- What an agent's scorecard counts that history alone can't tell: whether I ever opened an
-- entry (dismissing marks it read without opening it), and which event a revert undid.

ALTER TABLE entries ADD COLUMN opened_at TEXT;
ALTER TABLE entry_events ADD COLUMN reverts_event_id INTEGER REFERENCES entry_events (id);

-- Entries read before this migration: a read mark from before any dismiss was an opening.
UPDATE entries SET opened_at = read_at
WHERE read_at IS NOT NULL AND (dismissed_at IS NULL OR read_at < dismissed_at);
