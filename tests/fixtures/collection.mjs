// Collections for store tests: five made-up countries that share one square outline, a
// store whose clock the test moves, and the bundled atlas.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {attachCatalog} from "../../server/catalog-file.mjs";
import {placeViews} from "../../server/catalog.mjs";
import {migrate} from "../../server/migrations.mjs";
import {createStore} from "../../server/store.mjs";

/** The bundled seed, data/places.json. */
export const atlas = JSON.parse(readFileSync(new URL("../../data/places.json", import.meta.url), "utf8"));

/** A 10° square with its south-west corner at 0°, 0°: the outline every made-up place has. */
export const square = {type:"Polygon", coordinates:[[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]]};

/** Made-up countries named after their IDs. */
export const testPlaces = ["alpha", "bravo", "charlie", "delta", "echo"].map(id => ({
  id, name:id, kind:"country", region:"Test", info:"", aliases:[], tags:[], geometry:square, center:[5, 5],
}));

/** An in-memory collection of the first `count` made-up places. Its clock starts at 10:00 local time on 2026-11-09. */
export function openCollection(count = 5) {
  let now = new Date("2026-11-09T10:00:00");
  const store = createStore(":memory:", testPlaces.slice(0, count), () => new Date(now));
  return {
    store,
    setTime: (d) => (now = new Date(d)),
    advance: (ms) => (now = new Date(+now + ms)),
  };
}

/** Answers the current question correctly and rates it. */
export function answer(s, rating = 3) {
  const q = s.question();
  assert.ok(q.card);
  s.check(q.token, q.card.mode === "locate" ? {point:[5, 5]} : {text:q.card.id.split(":")[0]});
  return {q, result:s.review(q.token, rating)};
}

/**
 * Turns a collection back into the layout from before the place catalog (schema 17), which
 * kept every place in its own places table. The catalog must be attached. Tests use it to
 * write places as an older version stored them.
 */
export function withoutCatalog(db) {
  db.exec("PRAGMA foreign_keys=OFF");
  db.exec("BEGIN");
  db.exec("CREATE TABLE main.old_places (id TEXT PRIMARY KEY, data TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0)");
  db.exec(`INSERT INTO main.old_places SELECT a.id, coalesce(a.data, c.data), coalesce(a.archived, c.archived)
    FROM main.account_places a LEFT JOIN catalog.places c ON c.id=a.id ORDER BY a.rowid`);
  db.exec("DROP VIEW IF EXISTS temp.places");
  db.exec("DROP VIEW IF EXISTS temp.place_index");
  db.exec("ALTER TABLE main.old_places RENAME TO places");
  db.exec(`CREATE TABLE main.old_cards (id TEXT PRIMARY KEY, place_id TEXT NOT NULL REFERENCES places(id), mode TEXT NOT NULL,
    memory TEXT NOT NULL, due INTEGER NOT NULL, state INTEGER NOT NULL, reps INTEGER NOT NULL DEFAULT 0,
    suspended INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 0)`);
  db.exec("INSERT INTO main.old_cards SELECT * FROM main.cards ORDER BY rowid");
  db.exec("DROP TABLE main.cards");
  db.exec("ALTER TABLE main.old_cards RENAME TO cards");
  db.exec("CREATE INDEX cards_due ON cards(state, due)");
  db.exec("DROP TABLE main.account_places");
  db.exec("DELETE FROM meta WHERE key='catalog_pending'");
  db.exec("PRAGMA user_version=17");
  db.exec("COMMIT");
  db.exec("PRAGMA foreign_keys=ON");
}

/** Opens a collection file with the catalog attached, in the layout from before the place catalog. */
export function openWithoutCatalog(file) {
  const db = new DatabaseSync(file);
  attachCatalog(db);
  withoutCatalog(db);
  return db;
}

/** Brings an open collection to the current schema, as opening it does, and reads places through the catalog again. */
export function migrateOpen(db) {
  migrate(db);
  for (const sql of placeViews) db.exec(sql);
}

/** A place as a collection file stores it, in either layout. The catalog must be attached. */
export function storedPlace(db, id) {
  const split = db.prepare("SELECT 1 FROM main.sqlite_master WHERE name='account_places'").get();
  const row = split
    ? db.prepare("SELECT coalesce(a.data, c.data) AS data FROM main.account_places a LEFT JOIN catalog.places c ON c.id=a.id WHERE a.id=?").get(id)
    : db.prepare("SELECT data FROM main.places WHERE id=?").get(id);
  return row && JSON.parse(row.data);
}
