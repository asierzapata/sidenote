-- When I last acknowledged an entry's changes by others. Reading moves `read_at` but not
-- this, so "what changed since you read it" survives until I say I've seen it.
ALTER TABLE entries ADD COLUMN changes_seen_at TEXT;
UPDATE entries SET changes_seen_at = read_at;
