// Upgrades collections that earlier releases created to the current build, on the phone
// and on the server, and restores an earlier release's web backup into the current catalog.
// Each release's engine is built from its own commit (scripts/build-release-engine.mjs)
// and cached under .cache/release-engines, so the old databases are real, not imitations.
import test, {before, after} from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createStore} from "../server/store.mjs";
import {buildPhoneEngine, installCollection, loadPhoneEngine, migrateCollection, openPhone} from "./fixtures/phone-engine.mjs";
import {catalogDifferences, catalogOf} from "../scripts/compare-catalogs.mjs";
import {DatabaseSync} from "node:sqlite";

const sameCatalog = {placesOnlyInFirst:[], placesOnlyInSecond:[], changedPlaces:[], cardsOnlyInFirst:[], cardsOnlyInSecond:[]};

const root = fileURLToPath(new URL("../", import.meta.url));
// The oldest supported release and the newest published one.
const releases = [
  {version:"0.0.21", commit:"f948c642f8462e508345d8a298bf7357d9b9c951"},
  {version:"0.0.23", commit:"24e7bee1b4762ba7a2399a80c71df06b80315219"},
];

function releaseEngine({commit}) {
  const out = path.join(root, ".cache/release-engines", commit);
  if (!existsSync(path.join(out, "backup.json")))
    execFileSync(process.execPath, ["scripts/build-release-engine.mjs", commit, out], {cwd:root, stdio:"pipe"});
  return {...loadPhoneEngine(out), backup:JSON.parse(readFileSync(path.join(out, "backup.json"), "utf8"))};
}

let out, current, dir;
before(() => {
  out = mkdtempSync(path.join(tmpdir(), "bunny-geo-current-"));
  dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-upgrade-"));
  current = buildPhoneEngine(out);
});
after(() => { rmSync(out, {recursive:true, force:true}); rmSync(dir, {recursive:true, force:true}); });

const placeName = (phone, cardId) =>
  phone.db.prepare("SELECT json_extract(data,'$.name') AS name FROM places WHERE id=?").get(cardId.split(":")[0]).name;

// Everything a collection must keep through an upgrade.
function progress(db) {
  const rows = sql => db.prepare(sql).all();
  return {
    cards:rows("SELECT id,memory,due,state,reps,suspended FROM cards ORDER BY id"),
    reviews:rows("SELECT * FROM reviews ORDER BY rowid"),
    attempts:rows("SELECT id,card_id,review_id,rating,rated_at,started_at FROM study_attempts ORDER BY rowid"),
    checks:rows("SELECT * FROM study_checks ORDER BY rowid"),
    settings:JSON.parse(db.prepare("SELECT data FROM settings").get().data),
  };
}

for (const release of releases) {
  test(`a phone collection from ${release.version} upgrades with its cards, ratings, schedules, settings and pending uploads`, t => {
    const old = releaseEngine(release);
    const file = installCollection(old, path.join(dir, release.version + ".sqlite"));
    let phone = openPhone(old, file);
    phone.call("settings", "PATCH", {newPerDay:9});
    for (const grade of [3, 4, 1, 3, 2]) {
      const q = phone.call("study/next", "POST", {shuffle:"phone", offline:true});
      const answer = q.card.mode === "identify" ? {text:placeName(phone, q.card.id)} : {reveal:true};
      phone.call("study/check", "POST", {token:q.token, answer, elapsedMs:900});
      phone.call("study/rate", "POST", {token:q.token, rating:grade});
    }
    const pending = phone.call("device/reviews", "GET", {cursor:0});
    const before = progress(phone.db), history = phone.call("stats").history;
    phone.close();
    const serverCopy = path.join(dir, release.version + "-server.sqlite");
    copyFileSync(file, serverCopy);

    migrateCollection(current, file);
    phone = openPhone(current, file);
    t.after(() => phone.close());
    const after = progress(phone.db);
    const kept = new Map(after.cards.map(c => [c.id, c]));
    for (const card of before.cards) assert.deepEqual(kept.get(card.id), card, card.id);
    assert.deepEqual(after.reviews, before.reviews);
    assert.deepEqual(after.attempts, before.attempts);
    assert.deepEqual(after.checks, before.checks);
    for (const [key, value] of Object.entries(before.settings)) assert.deepEqual(after.settings[key], value, key);
    assert.deepEqual(phone.call("stats").history, history);
    assert.deepEqual(phone.call("device/reviews", "GET", {cursor:0}), pending);
    const q = phone.call("study/next", "POST", {shuffle:"phone", offline:true});
    phone.call("device/check", "POST", {token:q.token, answer:{reveal:true}, elapsedMs:500, displayMap:true});
    phone.call("study/rate", "POST", {token:q.token, rating:3});
    assert.equal(phone.call("stats").reviews, before.reviews.length + 1);
    // An upgraded collection ends with exactly the catalog a fresh install ships.
    const shipped = new DatabaseSync(current.catalog, {readOnly:true});
    t.after(() => shipped.close());
    assert.deepEqual(catalogDifferences(catalogOf(phone.db), catalogOf(shipped)), sameCatalog);

    // The server opens the same file with its own migrations.
    const server = createStore(serverCopy);
    t.after(() => server.db.close());
    const upgraded = progress(server.db);
    assert.deepEqual(upgraded.reviews, before.reviews);
    for (const card of before.cards) assert.deepEqual(upgraded.cards.find(c => c.id === card.id), card, card.id);
    assert.deepEqual(catalogDifferences(catalogOf(server.db), catalogOf(shipped)), sameCatalog);
  });

  test(`a web backup from ${release.version} restores into the current catalog`, t => {
    const {backup} = releaseEngine(release);
    const store = createStore(":memory:", JSON.parse(readFileSync(path.join(root, "data/places.json"), "utf8")));
    t.after(() => store.db.close());
    store.restore(backup);
    assert.equal(store.history().length, backup.reviews.length);
    assert.equal(store.settings().newPerDay, 12);
    for (const card of backup.cards.filter(c => c.memory.reps > 0))
      assert.deepEqual(store.getCard(card.id).memory, card.memory, card.id);
    assert.ok(store.question().card, "the restored collection studies on");
  });
}
