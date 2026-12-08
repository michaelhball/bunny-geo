// The place catalog file: every place the app ships, from the default places and every
// optional pack. Each collection attaches it read-only as the schema "catalog" and keeps
// only which places it studies, plus its own copy of any place that differs from the
// catalog. The catalog is built from the repository's place data, so each server version
// and each app build carries its own.
import {createHash} from "node:crypto";
import {existsSync, mkdirSync, readFileSync, renameSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {DatabaseSync} from "node:sqlite";
import {everyPackPlace, placeRecord, placeShape} from "./catalog.mjs";

const root = new URL("../", import.meta.url);
// The files the catalog is built from. A change to any of them builds a new catalog.
const sources = [
  "data/places.json", "data/vocabulary.json", "server/catalog.mjs", "server/catalog-file.mjs",
  "server/geometry.mjs", "server/population.mjs", "server/city-populations.json", "server/cities.json",
  "server/city-regions.json", "server/us-states.json", "server/canada-provinces.json",
  "server/australia-states.json", "server/physical-places.json", "server/lake-places.json",
];

/** Writes the catalog to file. Columns before data let SQLite read them without the outline. */
export function buildCatalog(file) {
  rmSync(file, {force:true});
  const db = new DatabaseSync(file);
  try {
    db.exec(`CREATE TABLE places (
      id TEXT PRIMARY KEY, kind TEXT, region TEXT, country_code TEXT, polygon INTEGER,
      archived INTEGER NOT NULL, seed INTEGER NOT NULL, shape TEXT NOT NULL, data TEXT NOT NULL)`);
    db.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    db.exec("BEGIN");
    // A default place takes precedence over a pack place with the same ID, as in a collection.
    const add = db.prepare("INSERT OR IGNORE INTO places(id,archived,seed,shape,data) VALUES(?,?,?,?,?)");
    for (const input of JSON.parse(readFileSync(new URL("data/places.json", root), "utf8"))) {
      const p = placeRecord(input);
      add.run(p.id, p.archived ? 1 : 0, 1, placeShape(p), JSON.stringify(p));
    }
    for (const p of everyPackPlace()) add.run(p.id, 0, 0, placeShape(p), JSON.stringify(p));
    // The same expressions a collection uses on its own copies of places.
    db.exec(`UPDATE places SET kind=json_extract(data,'$.kind'), region=json_extract(data,'$.region'),
      country_code=json_extract(data,'$.countryCode'),
      polygon=json_extract(data,'$.geometry.type') IN ('Polygon','MultiPolygon')`);
    const rows = db.prepare("SELECT id, archived, data FROM places ORDER BY id").all();
    const revision = createHash("sha256").update(JSON.stringify(rows.map(r => [r.id, r.archived, r.data]))).digest("hex");
    db.prepare("INSERT INTO meta VALUES('revision',?)").run(revision);
    db.exec("COMMIT");
    db.exec("PRAGMA user_version=1");
    db.exec("VACUUM");
  } finally { db.close(); }
}

let located;
/** The catalog for this checkout, built on first use and kept under .cache/catalog. */
export function catalogFile() {
  if (located) return located;
  const hash = createHash("sha256");
  for (const source of sources) hash.update(source).update(readFileSync(new URL(source, root)));
  const name = `places-${hash.digest("hex").slice(0, 20)}.sqlite`;
  const cache = fileURLToPath(new URL(".cache/catalog/", root));
  for (const dir of [cache, path.join(tmpdir(), "bunny-geo-catalog")]) {
    const file = path.join(dir, name);
    if (existsSync(file)) return located = file;
    try {
      mkdirSync(dir, {recursive:true});
      const partial = `${file}.${process.pid}.partial`;
      buildCatalog(partial);
      renameSync(partial, file);
      return located = file;
    } catch (error) {
      if (error.code !== "EACCES" && error.code !== "EROFS") throw error;
    }
  }
  throw Error("No writable directory for the place catalog.");
}

/** Attaches the catalog read-only. A built catalog never changes, so SQLite need not lock it. */
export function attachCatalog(db, file = catalogFile()) {
  db.prepare("ATTACH DATABASE ? AS catalog").run(pathToFileURL(file).href + "?mode=ro&immutable=1");
}
