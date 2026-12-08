-- Each study day's rating totals for the stats page. Triggers on reviews keep the totals in
-- step with every rating, undo, import and restore, so the stats page reads one row per day.
-- A migration that rebuilds the reviews table drops these triggers and must create them again.
CREATE TABLE IF NOT EXISTS review_days (
  day TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  recalled INTEGER NOT NULL,
  introduced INTEGER NOT NULL
) WITHOUT ROWID;
DELETE FROM review_days;
INSERT INTO review_days SELECT day, count(*), sum(grade>1), sum(is_new) FROM reviews WHERE undone=0 GROUP BY day;
CREATE TRIGGER IF NOT EXISTS review_days_insert AFTER INSERT ON reviews WHEN NEW.undone=0 BEGIN
  INSERT INTO review_days VALUES (NEW.day, 1, NEW.grade>1, NEW.is_new)
    ON CONFLICT(day) DO UPDATE SET count=count+1, recalled=recalled+excluded.recalled,
      introduced=introduced+excluded.introduced;
END;
CREATE TRIGGER IF NOT EXISTS review_days_delete AFTER DELETE ON reviews WHEN OLD.undone=0 BEGIN
  UPDATE review_days SET count=count-1, recalled=recalled-(OLD.grade>1), introduced=introduced-OLD.is_new
    WHERE day=OLD.day;
  DELETE FROM review_days WHERE day=OLD.day AND count=0;
END;
CREATE TRIGGER IF NOT EXISTS review_days_update AFTER UPDATE OF day, grade, is_new, undone ON reviews BEGIN
  UPDATE review_days SET count=count-1, recalled=recalled-(OLD.grade>1), introduced=introduced-OLD.is_new
    WHERE day=OLD.day AND OLD.undone=0;
  DELETE FROM review_days WHERE day=OLD.day AND count=0;
  INSERT INTO review_days SELECT NEW.day, 1, NEW.grade>1, NEW.is_new WHERE NEW.undone=0
    ON CONFLICT(day) DO UPDATE SET count=count+1, recalled=recalled+excluded.recalled,
      introduced=introduced+excluded.introduced;
END;
