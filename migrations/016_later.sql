-- When a task was put aside, for as long as it's in Later. A task is dismissed, snoozed or in
-- Later, never two at once. History records moves as edits of this field.
ALTER TABLE entries ADD COLUMN later_at TEXT CHECK (
    later_at IS NULL
    OR (kind = 'task' AND done_at IS NULL AND dismissed_at IS NULL AND snoozed_until IS NULL)
);
