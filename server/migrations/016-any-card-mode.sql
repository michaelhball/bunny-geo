-- The study log accepts any card mode, so a new kind of card needs no schema change.
-- The app checks modes against its own list when it restores a backup.
ALTER TABLE study_checks RENAME TO old_checks;
ALTER TABLE study_attempts RENAME TO old_attempts;
DROP INDEX study_attempts_card;
DROP INDEX study_attempts_started;
CREATE TABLE IF NOT EXISTS study_attempts (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL,
  place_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  practice INTEGER NOT NULL CHECK(practice IN (0, 1)),
  started_at TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  review_id TEXT UNIQUE REFERENCES reviews(id),
  rating INTEGER CHECK(rating BETWEEN 1 AND 4),
  rated_at TEXT
);
CREATE INDEX IF NOT EXISTS study_attempts_card ON study_attempts(card_id, started_at);
CREATE INDEX IF NOT EXISTS study_attempts_started ON study_attempts(started_at);
CREATE TABLE IF NOT EXISTS study_checks (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES study_attempts(id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL CHECK(sequence > 0),
  at TEXT NOT NULL,
  answer TEXT NOT NULL,
  result TEXT NOT NULL,
  response_ms INTEGER NOT NULL CHECK(response_ms >= 0),
  UNIQUE(attempt_id, sequence)
);
INSERT INTO study_attempts SELECT * FROM old_attempts;
INSERT INTO study_checks SELECT * FROM old_checks;
DROP TABLE old_checks;
DROP TABLE old_attempts;
