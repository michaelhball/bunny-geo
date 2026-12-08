// The collection: saved progress, undo, place edits, restarts, backups and repairs.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createStore } from "../server/store.mjs";
import { checkAnswer } from "../server/answers.mjs";
import { atlas, testPlaces, openCollection, answer, withoutCatalog } from "./fixtures/collection.mjs";

test("practice and checks leave progress unchanged; duplicate ratings are idempotent", () => {
  const { store: s } = openCollection();
  const before = s.exportData();
  const q = s.question({ practice: true, placeId: "alpha", mode: "locate" });
  s.check(q.token, { point: [5, 5] });
  s.review(q.token, 3);
  const afterPractice = s.exportData();
  assert.deepEqual(afterPractice.cards, before.cards);
  assert.deepEqual(afterPractice.reviews, before.reviews);
  assert.equal(afterPractice.studyLog.attempts[0].practice, 1);
  const { q: scheduled } = answer(s);
  s.review(scheduled.token, 4);
  assert.equal(s.stats().reviews, 1);
  s.db.close();
});

test("concurrent questions cannot overwrite newer card state", () => {
  const { store: s } = openCollection();
  const a = s.question(),
    b = s.question();
  s.check(a.token, { reveal: true });
  s.check(b.token, { reveal: true });
  s.review(a.token, 1);
  assert.throws(() => s.review(b.token, 3), /another session/);
  s.db.close();
});

test("undo restores memory and daily allowance and preserves an audit record", () => {
  const { store: s } = openCollection();
  const q = s.question();
  const before = s.getCard(q.card.id);
  s.check(q.token, { reveal: true });
  s.review(q.token, 3);
  s.undo();
  const restored = s.getCard(q.card.id);
  assert.deepEqual(restored.memory, before.memory);
  assert.equal(s.stats().today, 0);
  assert.equal(s.history()[0].undone, 1);
  assert.ok(restored.version > before.version);
  s.db.close();
});

test("place edits preserve scheduling, archive is reversible, and pause excludes scheduled study", () => {
  const { store: s } = openCollection(1);
  const { q } = answer(s, 4);
  const memory = s.getCard(q.card.id).memory;
  s.updatePlace("alpha", { name: "Renamed", aliases: ["Other name"] });
  assert.deepEqual(s.getCard(q.card.id).memory, memory);
  s.updatePlace("alpha", { archived: true });
  assert.equal(s.question().card, null);
  s.updatePlace("alpha", { archived: false });
  s.updateCard("alpha:locate", { suspended: true });
  s.updateCard("alpha:identify", { suspended: true });
  assert.equal(s.queue().next, undefined);
  s.db.close();
});

test("export/restore roundtrips progress and fails atomically for invalid geometry", () => {
  const { store: s } = openCollection();
  const { q } = answer(s, 3);
  const data = s.exportData();
  const restored = createStore(":memory:");
  restored.restore(data);
  assert.equal(restored.stats().reviews, 1);
  assert.equal(restored.places().length, 5);
  assert.deepEqual(
    restored.getCard(q.card.id).memory,
    s.getCard(q.card.id).memory,
  );
  const bad = structuredClone(data);
  bad.places[0].geometry.coordinates[0][0] = [999, 0];
  assert.throws(() => restored.restore(bad));
  assert.equal(restored.stats().reviews, 1);
  s.db.close();
  restored.db.close();
});

test("SQLite survives restart, and a restore is not overwritten by seed data", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-test-")),
    file = path.join(dir, "test.sqlite");
  try {
    let s = createStore(file, testPlaces);
    answer(s, 3);
    s.setSettings({ newPerDay: 8 });
    const nextId = s.question().card.id;
    s.db.close();
    s = createStore(file, testPlaces);
    assert.equal(s.stats().reviews, 1);
    assert.equal(s.settings().newPerDay, 8);
    assert.equal(
      s.question().card.id,
      nextId,
      "Refreshing/restarting preserves the next shuffled new card.",
    );
    const data = s.exportData();
    data.places = [];
    data.cards = [];
    data.reviews = [];
    data.studyLog = { attempts: [], checks: [] };
    s.restore(data);
    s.db.close();
    s = createStore(file, testPlaces);
    assert.equal(s.places().length, 0);
    s.db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("regions are opt-in and retain progress when toggled", () => {
  const s = createStore(":memory:", [{ ...testPlaces[0], kind: "region" }]);
  assert.equal(s.question().card,null);
  s.setSettings({kinds:["region"]});
  const q = s.question();
  assert.ok(q.card);
  s.check(q.token, { reveal: true });
  s.review(q.token, 4);
  assert.equal(s.getCard(q.card.id).reps, 1);
  s.setSettings({ kinds: ["country"], burySiblings: false });
  assert.equal(s.question().card, null);
  s.setSettings({ kinds: ["region"] });
  assert.ok(
    s.question().card,
    "Re-enabling regions includes the reverse card.",
  );
  s.db.close();
});

test("filters, validation, and custom point locations work through the store", () => {
  const { store: s } = openCollection();
  assert.throws(() => s.setSettings({ modes: [] }));
  assert.throws(() => s.setSettings({ retention: 1 }));
  assert.throws(() => s.setSettings({ newPerDay: -1 }));
  s.setSettings({ regions: ["Elsewhere"] });
  assert.equal(s.question().card, null);
  const p = s.createPlace({
    id: "baikal",
    name: "Lake Baikal",
    kind: "water",
    geometry: { type: "Point", coordinates: [108, 53.5] },
  });
  assert.equal(p.approximate, true);
  assert.equal(s.cards().filter((c) => c.place_id === p.id).length, 2);
  assert.equal(checkAnswer(p, "locate", { point: [100, 50] }).correct, null);
  s.db.close();
});

test("an original Celtic Sea marker upgrades without losing study history or personal edits", () => {
  const ref = atlas.find(p => p.id === "celtic-sea");
  const db = createStore(":memory:", [ref]);
  try {
    db.setSettings({kinds:["water"]});
    const marker = {type:"Point", coordinates:[-7.5,50]};
    db.updatePlace(ref.id, {geometry:marker, approximate:true, source:"Approximate study location (self-graded)", info:"My note"});
    const {q} = answer(db);
    // A backup made before the repair step, which still holds the marker.
    const previous = {...db.exportData(), schemaVersion:14};
    db.restore(previous);
    assert.deepEqual(db.place(ref.id).geometry, ref.geometry);
    assert.equal(db.place(ref.id).info, "My note");
    assert.equal(db.stats().reviews, 1);
    assert.deepEqual(db.getCard(q.card.id).memory, previous.cards.find(c => c.id === q.card.id).memory);
    previous.places[0].geometry = {type:"Point", coordinates:[-8,50]};
    db.restore(previous);
    assert.deepEqual(db.place(ref.id).geometry, previous.places[0].geometry);
  } finally { db.db.close(); }
});

test("an open question survives restarts before and after checking and rating", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-resume-"));
  const file = path.join(dir, "test.sqlite");
  let store = createStore(file, testPlaces);
  try {
    const { token } = store.question();
    store.db.close();
    store = createStore(file);
    store.check(token, { reveal: true });
    store.db.close();
    store = createStore(file);
    const saved = store.review(token, 1);
    store.db.close();
    store = createStore(file);
    assert.deepEqual(store.review(token, 1).card, saved.card);
    assert.equal(store.stats().reviews, 1);
  } finally {
    store.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an upgrade and a restored older backup get the same repairs, and edited entries stay as they are", () => {
  const legacyNote = "A Greek trading ship survived intact more than two kilometres beneath the Black Sea. The deep water lacks oxygen, allowing even ancient wood to survive.";
  const celtic = atlas.find(p => p.id === "celtic-sea"), marker = {type:"Point", coordinates:[-7.5, 50]};
  const old = {
    "black-sea": {...atlas.find(p => p.id === "black-sea"), info:"Personal note. " + legacyNote},
    "celtic-sea": {...celtic, geometry:marker, approximate:true, source:"Approximate study location (self-graded)"},
    "aral-sea": {...atlas.find(p => p.id === "aral-sea"), kind:"water"},
    "vocab-old": {id:"vocab-old", name:"Old", kind:"vocabulary", region:"Words", info:"A word.", aliases:[], tags:[],
      geometry:null, center:null, source:"Migs Geo vocabulary"},
  };
  const edited = {...atlas.find(p => p.id === "gulf-of-california"), info:"My own note."};
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-repairs-"));
  const read = (s, id) => JSON.parse(s.db.prepare("SELECT data FROM places WHERE id=?").get(id).data);
  // An upgrade from schema 14 runs step 15 only. A restore of a schema 5 backup runs every repair step.
  const expectRepaired = (s, everyStep) => {
    assert.equal(read(s, "black-sea").info, "Personal note.");
    assert.deepEqual(read(s, "celtic-sea").geometry, celtic.geometry);
    assert.equal(read(s, "celtic-sea").approximate, false);
    assert.equal(read(s, "aral-sea").kind, everyStep ? "lake" : "water");
    assert.equal(read(s, "vocab-old").source, "bunnygeo vocabulary");
    assert.equal(read(s, "gulf-of-california").info, "My own note.");
    assert.deepEqual(JSON.parse(s.db.prepare("SELECT data FROM settings").get().data).cityCountries, ["FR"]);
  };
  try {
    const file = path.join(dir, "collection.sqlite");
    let s = createStore(file, [...Object.values(old), edited]);
    const card = s.db.prepare("SELECT version FROM cards WHERE place_id='celtic-sea' LIMIT 1").get().version;
    // Write the entries and settings as an older version stored them, at schema 14.
    withoutCatalog(s.db);
    for (const p of Object.values(old)) s.db.prepare("UPDATE places SET data=? WHERE id=?").run(JSON.stringify(p), p.id);
    const settings = JSON.parse(s.db.prepare("SELECT data FROM settings").get().data);
    delete settings.cityCountries;
    s.db.prepare("UPDATE settings SET data=?").run(JSON.stringify({...settings, cityCountry:"FR"}));
    const backup = {...s.exportData(), schemaVersion:5, settings:{...settings, cityCountry:"FR"}};
    s.db.exec("PRAGMA user_version=14");
    s.db.close();
    s = createStore(file);
    expectRepaired(s, false);
    assert.equal(s.db.prepare("SELECT version FROM cards WHERE place_id='celtic-sea' LIMIT 1").get().version, card + 1);
    assert.deepEqual(s.settings().cityCountries, ["FR"]);
    s.db.close();
    const restored = createStore(":memory:");
    restored.restore(backup);
    expectRepaired(restored, true);
    restored.db.close();
    // A backup from after step 6 keeps a lake that was set back to water on purpose.
    const recent = createStore(":memory:");
    recent.restore({...backup, schemaVersion:14});
    assert.equal(read(recent, "aral-sea").kind, "water");
    assert.equal(read(recent, "black-sea").info, "Personal note.");
    recent.db.close();
  } finally {
    rmSync(dir, {recursive:true, force:true});
  }
});
