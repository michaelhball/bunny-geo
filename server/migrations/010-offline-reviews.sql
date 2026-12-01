-- History-only attempts contribute to recall statistics without consuming a
-- scheduling allowance or creating another FSRS step for the same card.
CREATE TABLE IF NOT EXISTS offline_review_conflicts (
  review_id TEXT PRIMARY KEY REFERENCES reviews(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS reviews_card_time ON reviews(card_id, at);
