// A collection keeps which places it studies and reads each one from the place catalog the
// server and the apps ship, unless it keeps its own copy of the place.
import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, rmSync, statSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {isDeepStrictEqual} from "node:util";
import {catalogFile} from "../server/catalog-file.mjs";
import {catalogChanges, everyPackPlace} from "../server/catalog.mjs";
import {migrations, schemaVersion} from "../server/migrations.mjs";
import {studyRoute} from "../server/study-route.mjs";
import {createStore} from "../server/store.mjs";
import {atlas} from "./fixtures/collection.mjs";
import {serverAt} from "./fixtures/server-at.mjs";

// The last commit before the place catalog.
const beforeCatalog = "389d0fc2443295558a969b5d2e2cba1eb4155e88";

function workspace(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-catalog-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  return dir;
}

const ownCopies = db => db.prepare("SELECT id FROM main.account_places WHERE data IS NOT NULL ORDER BY id").all().map(r => r.id);

// Every read route the website and the apps call, as each runs on the server.
const reads = [
  "/api/study/overview", "/api/browse", "/api/stats", "/api/analytics", "/api/analytics?cardId=france:locate",
  "/api/settings", "/api/continent-game", "/api/continent-game?region=europe", "/api/populations", "/api/vocabulary",
  "/api/lake-review", "/api/places", "/api/places?archived=true&geometry=true", "/api/places/france",
  "/api/places/my-island", "/api/cards", "/api/cards?placeId=chad", "/api/queue", "/api/study/log", "/api/reviews",
];
// A reply without the maps, areas, card versions, desert fields and question words (prompt,
// answer label, and instructions) of places whose outline the catalog changed, which the upgrade
// gives the new outline, pin rule, and wording, and without the token of a question
// about such a place, which the card's version sets. A traced question (a river or range drawn as
// a line) also leaves out its instructions, check button label and tolerance, which the river and
// range grading sets. The collection's random shuffle decides whether the opening question is one
// of them. A river, range or desert leaves out its other names, which the upgrade adds.
const reshaped = new Set(catalogChanges.filter(change => change.shape).map(change => change.id));
const renamed = new Set(catalogChanges.filter(change => change.field === "aliases" && /^(river|range|desert)-/.test(change.id))
  .map(change => change.id));
function withoutNewMaps(value) {
  if (Array.isArray(value)) return value.map(withoutNewMaps);
  if (!value || typeof value !== "object") return value;
  const id = String(value.place_id ?? value.placeId ?? value.id ?? "").split(":")[0];
  const questionAbout = String(value.card?.id ?? "").split(":")[0];
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !(key === "token" && reshaped.has(questionAbout)))
    .filter(([key]) => !(value.trace === true && ["instructions", "check", "traceToleranceKm"].includes(key)))
    .filter(([key]) => !(key === "aliases" && renamed.has(id)))
    .filter(([key]) => !(reshaped.has(id) && ["geometry", "center", "outline", "version", "area", "source", "countries", "acceptedCountries", "pinRadiusKm", "prompt", "placeholder", "instructions"].includes(key)))
    .map(([key, item]) => [key, withoutNewMaps(item)]));
}
// The first place two replies differ, as its path and both values, shortened.
function firstDifference(before, after, at = "") {
  if (isDeepStrictEqual(before, after)) return null;
  if (before && after && typeof before === "object" && typeof after === "object")
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const found = firstDifference(before[key], after[key], `${at}.${key}`);
      if (found) return found;
    }
  const show = value => JSON.stringify(value)?.slice(0, 300);
  return `${at}: ${show(before)} became ${show(after)}`;
}
function replies(store, route) {
  const answers = {};
  for (const read of reads) {
    const url = new URL("http://local" + read);
    answers[read] = route(store, {pathname:url.pathname, searchParams:url.searchParams}, "GET");
  }
  answers.opening = store.previewOpening({startKey:"0".repeat(32), shuffle:"compare"});
  const {exportedAt, schemaVersion: version, ...backup} = store.exportData();
  answers.backup = backup;
  return answers;
}

test("a collection from before the catalog answers every read the same after the upgrade, and keeps only its edited places", async t => {
  const dir = workspace(t), old = await serverAt(beforeCatalog);
  let now = Date.parse("2026-12-08T09:00:00Z");
  const clock = () => new Date(now);
  // The owner's website collection was restored from an export, so each of its places
  // carries its archived flag in its data as well.
  const exported = old.createStore(":memory:", atlas, clock);
  exported.setSettings({kinds:["country", "territory", "water", "region", "lake", "river", "desert"], cityCountries:["FR"],
    modes:["locate", "identify", "capital", "outline"]});
  for (const grade of [3, 1, 4, 3, 2]) {
    const q = exported.question({shuffle:"compare"});
    now += 4000; exported.check(q.token, {reveal:true});
    now += 2000; exported.review(q.token, grade);
  }
  exported.updatePlace("france", {info:"My own note."});
  exported.updatePlace("chad", {archived:true});
  exported.createPlace({id:"my-island", name:"My Island", kind:"territory", geometry:{type:"Point", coordinates:[1, 2]}});
  const file = path.join(dir, "owner.sqlite");
  const owner = old.createStore(file, [], clock);
  owner.restore(exported.exportData());
  exported.db.close();
  const before = replies(owner, old.studyRoute);
  assert.equal(owner.health().schemaVersion, migrations.findIndex(sql => sql.includes("CREATE TABLE account_places")));
  owner.db.close();
  const oldSize = statSync(file).size;

  const upgraded = createStore(file, [], clock);
  t.after(() => upgraded.db.close());
  assert.equal(upgraded.health().schemaVersion, schemaVersion);
  const after = replies(upgraded, studyRoute);
  // A reply field that a later version adds, such as a new game's backup section or the interval
  // rows for each place type, starts empty.
  for (const read of Object.keys(before)) {
    if (!before[read] || typeof before[read] !== "object" || Array.isArray(before[read])) continue;
    for (const [key, value] of Object.entries(after[read]))
      if (!(key in before[read]) && Array.isArray(value) && !value.length) delete after[read][key];
  }
  // A setting that a later version adds, such as the introduction's progress, starts at its default,
  // and the selected cards' learning and review counts, and tomorrow's reviews, are newer than the
  // collection.
  const withoutNewSettings = value => JSON.parse(JSON.stringify(value), function (key, v) {
    if (key === "seen" && "reviewsPerDay" in this && Array.isArray(v) && !v.length) return undefined;
    return key === "reviewsTomorrow" || ((key === "learning" || key === "review") && "unseen" in this) ? undefined : v;
  });
  // Comparing route by route keeps a failure's message short: the replies hold every outline.
  for (const read of Object.keys(before)) {
    const difference = firstDifference(withoutNewSettings(withoutNewMaps(before[read])), withoutNewSettings(withoutNewMaps(after[read])));
    assert.ok(!difference, `${read}${difference}`);
  }
  assert.deepEqual(ownCopies(upgraded.db), ["chad", "france", "my-island"]);
  // The cloud save reads the file after this checkpoint.
  upgraded.db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
  assert.ok(oldSize > 12_000_000 && statSync(file).size < 1_000_000, `${oldSize} bytes became ${statSync(file).size}`);
});

test("a backup holding the Gulf of California from before Sea of Cortez reads the catalog's place, which accepts it", t => {
  const backup = createStore(":memory:", atlas).exportData();
  backup.places.find(p => p.id === "gulf-of-california").aliases = ["Golfo de California"];
  const restored = createStore(":memory:", []);
  t.after(() => restored.db.close());
  restored.restore(backup);
  assert.ok(!ownCopies(restored.db).includes("gulf-of-california"));
  assert.deepEqual(restored.places().find(p => p.id === "gulf-of-california").aliases, ["Golfo de California", "Sea of Cortez"]);
});

test("a backup holding the Rocky Mountains from before their other names reads the catalog's place, which accepts Rockies", t => {
  const source = createStore(":memory:", atlas);
  source.setSettings({kinds:["country", "range"]});
  const backup = source.exportData();
  source.db.close();
  backup.places.find(p => p.id === "range-rocky-mountains").aliases = [];
  const restored = createStore(":memory:", []);
  t.after(() => restored.db.close());
  restored.restore(backup);
  assert.ok(!ownCopies(restored.db).includes("range-rocky-mountains"));
  assert.deepEqual(restored.places().find(p => p.id === "range-rocky-mountains").aliases, ["Rockies"]);
});

test("a new collection reads every place from the catalog and is small", t => {
  const dir = workspace(t), file = path.join(dir, "new.sqlite");
  const s = createStore(file, atlas);
  t.after(() => s.db.close());
  s.setSettings({kinds:["country", "usState", "lake", "river", "range", "desert"], cityCountries:["FR", "JP"],
    modes:["locate", "identify", "population"]});
  assert.deepEqual(ownCopies(s.db), []);
  assert.ok(s.places().length > 1000);
  s.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  assert.ok(statSync(file).size < 1_500_000, `${statSync(file).size} bytes`);
});

test("an edited place keeps its own copy, and a catalog outline change gives a catalog place's cards a new version", t => {
  const dir = workspace(t), file = path.join(dir, "edits.sqlite");
  let s = createStore(file, atlas);
  s.updatePlace("france", {info:"My own note."});
  const version = id => s.db.prepare("SELECT max(version) AS v FROM cards WHERE place_id=?").get(id).v;
  const spain = version("spain"), france = version("france");
  // Spain's cards follow the outline an earlier catalog had.
  s.db.prepare("UPDATE account_places SET shape='earlier' WHERE id='spain'").run();
  s.db.close();
  s = createStore(file);
  t.after(() => s.db.close());
  assert.equal(version("spain"), spain + 1);
  assert.equal(version("france"), france);
  assert.equal(s.place("france").info, "My own note.");
  assert.deepEqual(ownCopies(s.db), ["france"]);
  // Editing a place back to the catalog's version drops the copy.
  s.updatePlace("france", {info:atlas.find(p => p.id === "france").info});
  assert.deepEqual(ownCopies(s.db), []);
});

test("a collection that studies a place the catalog lacks does not open", t => {
  const dir = workspace(t), file = path.join(dir, "missing.sqlite");
  const s = createStore(file, atlas.slice(0, 3));
  s.db.prepare("INSERT INTO account_places(id) VALUES('no-such-place')").run();
  s.db.close();
  assert.throws(() => createStore(file), /The place catalog lacks 1 places this collection studies/);
});

test("the catalog holds every default place and every place a pack adds", () => {
  const db = new DatabaseSync(catalogFile(), {readOnly:true});
  try {
    const ids = new Set(db.prepare("SELECT id FROM places").all().map(r => r.id));
    for (const p of [...atlas, ...everyPackPlace()]) assert.ok(ids.has(p.id), p.id);
    assert.equal(db.prepare("SELECT count(*) AS n FROM places WHERE seed=1").get().n, new Set(atlas.map(p => p.id)).size);
  } finally { db.close(); }
});

// Two pieces of one outline that share an edge, such as the North and South Pacific along the
// equator, show that edge as a line across the place. Countries made of several atlas units
// draw only their outer edges on the website, and lakes keep the atlas's own pieces.
test("no ocean or sea outline has pieces that share an edge", () => {
  const db = new DatabaseSync(catalogFile(), {readOnly:true});
  try {
    const shared = [];
    for (const {id, data} of db.prepare("SELECT id, data FROM places WHERE polygon=1 AND kind='water'").all()) {
      const {geometry} = JSON.parse(data);
      const pieces = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
      const owners = new Map();
      pieces.forEach((piece, index) => {
        for (const ring of piece) for (let i = 1; i < ring.length; i++) {
          const edge = [String(ring[i - 1]), String(ring[i])].sort().join(" ");
          if (owners.has(edge) && owners.get(edge) !== index) { shared.push(id); return; }
          owners.set(edge, index);
        }
      });
    }
    assert.deepEqual([...new Set(shared)], []);
  } finally { db.close(); }
});
