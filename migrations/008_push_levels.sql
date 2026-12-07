-- Which pushes each device takes: nothing (do not disturb), urgent entries only, or every
-- entry an agent files that asks. Existing devices keep getting urgent pushes only.
ALTER TABLE push_subscriptions ADD COLUMN level TEXT NOT NULL DEFAULT 'urgent'
    CHECK (level IN ('off', 'urgent', 'all'));
