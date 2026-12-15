-- A push that failed transiently (not 404/410) waits here to be retried, per device, so
-- retrying never re-sends to devices that already got it. `surfaced_at` is the surfacing the
-- push belongs to: a retry is dropped if the entry has since been re-raised or quieted.
CREATE TABLE push_retries (
    entry_id        INTEGER NOT NULL REFERENCES entries (id) ON DELETE CASCADE,
    subscription_id INTEGER NOT NULL REFERENCES push_subscriptions (id) ON DELETE CASCADE,
    surfaced_at     TEXT NOT NULL,
    attempts        INTEGER NOT NULL,
    retry_at        TEXT NOT NULL,
    PRIMARY KEY (entry_id, subscription_id)
);
