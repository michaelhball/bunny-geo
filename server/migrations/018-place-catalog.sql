-- Places move to the shared catalog file. The collection keeps which places it studies in
-- account_places. A place whose data is NULL reads from the catalog. Until the collection
-- next opens, every place keeps its own copy, and opening it compares each copy with the
-- catalog and drops the copies the catalog holds unchanged.
CREATE TABLE account_places (
  id TEXT PRIMARY KEY,
  -- The collection's own copy of the place and its archived flag, or NULL for the catalog's.
  data TEXT,
  archived INTEGER,
  -- The catalog shape the place's card versions follow (catalog.placeShape), for catalog places.
  shape TEXT
);
INSERT INTO account_places(id, data, archived) SELECT id, data, archived FROM places ORDER BY rowid;
CREATE TABLE new_cards (
  id TEXT PRIMARY KEY,
  place_id TEXT NOT NULL REFERENCES account_places(id),
  mode TEXT NOT NULL,
  memory TEXT NOT NULL,
  due INTEGER NOT NULL,
  state INTEGER NOT NULL,
  reps INTEGER NOT NULL DEFAULT 0,
  suspended INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 0
);
INSERT INTO new_cards(id, place_id, mode, memory, due, state, reps, suspended, version)
  SELECT id, place_id, mode, memory, due, state, reps, suspended, version FROM cards ORDER BY rowid;
DROP TABLE cards;
ALTER TABLE new_cards RENAME TO cards;
CREATE INDEX IF NOT EXISTS cards_due ON cards(state, due);
DROP TABLE places;
INSERT OR REPLACE INTO meta VALUES('catalog_pending', '1');
