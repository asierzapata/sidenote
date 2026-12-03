-- Full text over titles and bodies, margin notes included (they are entries too). The
-- index follows the entries table through triggers; deleted entries stay indexed and are
-- left out when searching, so restoring one needs nothing here.
CREATE VIRTUAL TABLE search USING fts5(
    title, body,
    content = 'entries', content_rowid = 'id',
    tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER search_insert AFTER INSERT ON entries BEGIN
    INSERT INTO search (rowid, title, body) VALUES (new.id, new.title, new.body);
END;

CREATE TRIGGER search_update AFTER UPDATE OF title, body ON entries BEGIN
    INSERT INTO search (search, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
    INSERT INTO search (rowid, title, body) VALUES (new.id, new.title, new.body);
END;

CREATE TRIGGER search_delete AFTER DELETE ON entries BEGIN
    INSERT INTO search (search, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
END;

-- Entries written before this migration.
INSERT INTO search (search) VALUES ('rebuild');
