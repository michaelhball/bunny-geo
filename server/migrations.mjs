import { readFileSync } from "node:fs";

export const migrations = [
  readFileSync(
    new URL("./migrations/001-initial.sql", import.meta.url),
    "utf8",
  ),
  readFileSync(
    new URL("./migrations/002-study-log.sql", import.meta.url),
    "utf8",
  ),
  readFileSync(
    new URL("./migrations/003-review-analysis-index.sql", import.meta.url),
    "utf8",
  ),
  readFileSync(
    new URL("./migrations/004-study-day.sql", import.meta.url),
    "utf8",
  ),
  readFileSync(new URL("./migrations/005-study-modes.sql", import.meta.url), "utf8"),
  readFileSync(new URL("./migrations/006-inland-lakes.sql", import.meta.url), "utf8"),
  readFileSync(new URL("./migrations/007-vocabulary.sql", import.meta.url), "utf8"),
  readFileSync(new URL("./migrations/008-city-populations.sql", import.meta.url), "utf8"),
  readFileSync(new URL("./migrations/009-country-outlines.sql", import.meta.url), "utf8"),
  readFileSync(new URL("./migrations/010-offline-reviews.sql", import.meta.url), "utf8"),
  readFileSync(new URL("./migrations/011-region-outlines.sql", import.meta.url), "utf8"),
  readFileSync(new URL("./migrations/012-melanesia-fact.sql", import.meta.url), "utf8"),
  readFileSync(new URL("./migrations/013-region-outlines.sql", import.meta.url), "utf8"),
  readFileSync(new URL("./migrations/014-continent-coastlines.sql", import.meta.url), "utf8"),
  readFileSync(new URL("./migrations/015-repairs.sql", import.meta.url), "utf8"),
  readFileSync(new URL("./migrations/016-any-card-mode.sql", import.meta.url), "utf8"),
  readFileSync(new URL("./migrations/017-review-days.sql", import.meta.url), "utf8"),
  readFileSync(new URL("./migrations/018-place-catalog.sql", import.meta.url), "utf8"),
  readFileSync(new URL("./migrations/019-indonesia-fact.sql", import.meta.url), "utf8"),
];
export const schemaVersion = migrations.length;
// Steps that repair places, settings or facts in place. Each changes only entries that
// still hold the old value. Restoring a backup runs the ones after the backup's schema
// version on the restored data, as an upgrade from that version would.
export const repairs = [6, 11, 12, 13, 14, 15, 19].map(step => ({step, sql:migrations[step - 1]}));

export function migrate(db, steps = migrations) {
  const current = db.prepare("PRAGMA user_version").get().user_version;
  if (current > steps.length) {
    throw Error(
      `Database schema ${current} is newer than this app supports (${steps.length}). Use a newer app version.`,
    );
  }
  if (current === steps.length) return current;
  db.exec("BEGIN IMMEDIATE");
  try {
    for (let i = current; i < steps.length; i++) {
      db.exec(steps[i]);
      db.exec(`PRAGMA user_version = ${i + 1}`);
    }
    db.exec("COMMIT");
    return steps.length;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
