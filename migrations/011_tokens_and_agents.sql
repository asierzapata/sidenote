ALTER TABLE agents ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE agents ADD COLUMN scope TEXT NOT NULL DEFAULT 'write' CHECK(scope IN ('write', 'read'));

CREATE TABLE device_keys (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    scope TEXT NOT NULL DEFAULT 'capture' CHECK(scope IN ('capture')),
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    revoked_at TEXT
);
