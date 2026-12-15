import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { createStore } from "../server/store.mjs";
import { migrate, migrations, schemaVersion } from "../server/migrations.mjs";
import { migrateOpen, withoutCatalog } from "./fixtures/collection.mjs";
import { sha256Hex } from "../server/digest.mjs";

// The steps up to the one that moved places to the catalog, which later steps never touch.
const beforeCatalog = migrations.slice(0, migrations.findIndex(sql => sql.includes("CREATE TABLE account_places")));

test("fresh SQLite databases are initialized and migration reruns preserve data", () => {
  const s = createStore(":memory:");
  assert.equal(s.health().schemaVersion, schemaVersion);
  s.setSettings({ newPerDay: 27 });
  migrate(s.db);
  assert.equal(s.settings().newPerDay, 27);
  assert.equal(
    s.db.prepare("PRAGMA integrity_check").get().integrity_check,
    "ok",
  );
  assert.equal(s.db.prepare("PRAGMA foreign_key_check").all().length, 0);
  s.db.close();
});

test("pre-versioned databases adopt migrations without losing settings", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(migrations[0]);
  db.prepare("INSERT INTO settings VALUES(1,?)").run('{"newPerDay":23}');
  migrate(db);
  assert.equal(
    db.prepare("PRAGMA user_version").get().user_version,
    schemaVersion,
  );
  assert.equal(
    db.prepare("SELECT data FROM settings").get().data,
    '{"newPerDay":23}',
  );
  db.close();
});

test("a failed migration rolls back both schema changes and the version", () => {
  const db = new DatabaseSync(":memory:");
  migrate(db);
  assert.throws(() =>
    migrate(db, [
      ...migrations,
      "CREATE TABLE incomplete(id INTEGER); INSERT INTO missing_table VALUES(1);",
    ]),
  );
  assert.equal(
    db.prepare("SELECT name FROM sqlite_master WHERE name='incomplete'").get(),
    undefined,
  );
  assert.equal(
    db.prepare("PRAGMA user_version").get().user_version,
    schemaVersion,
  );
  db.close();
});

test("v1 collections migrate with review history and scheduling intact", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-v1-"));
  try {
    const original = createStore(":memory:", [
      {
        id: "test",
        name: "Test",
        kind: "country",
        geometry: { type: "Point", coordinates: [1, 2] },
      },
    ]);
    const q = original.question();
    original.check(q.token, { reveal: true });
    original.review(q.token, 1);
    const backup = original.exportData();
    original.db.close();
    const file = path.join(dir, "geography.sqlite"),
      legacy = new DatabaseSync(file);
    legacy.exec(migrations[0]);
    legacy.exec("PRAGMA user_version=1");
    legacy
      .prepare("INSERT INTO settings VALUES(1,?)")
      .run(JSON.stringify(backup.settings));
    legacy.prepare("INSERT INTO meta VALUES('seeded','1')").run();
    for (const p of backup.places)
      legacy
        .prepare("INSERT INTO places VALUES(?,?,?)")
        .run(p.id, JSON.stringify(p), 0);
    for (const c of backup.cards)
      legacy
        .prepare("INSERT INTO cards VALUES(?,?,?,?,?,?,?,?,?)")
        .run(
          c.id,
          c.place_id,
          c.mode,
          JSON.stringify(c.memory),
          c.due,
          c.state,
          c.reps,
          0,
          c.version,
        );
    for (const r of backup.reviews)
      legacy
        .prepare("INSERT INTO reviews VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(
          r.id,
          r.card_id,
          r.place_id,
          r.at,
          r.day,
          r.grade,
          r.correct,
          r.is_new,
          r.before_card,
          r.after_card,
          r.duration_ms,
          r.undone,
        );
    legacy.close();
    const migrated = createStore(file);
    assert.equal(migrated.health().schemaVersion, schemaVersion);
    assert.deepEqual(migrated.exportData().reviews, backup.reviews);
    assert.deepEqual(migrated.cards(), backup.cards);
    assert.equal(
      migrated.studyLog().total,
      0,
      "Legacy first-answer data must stay unknown.",
    );
    assert.ok(
      readdirSync(path.join(dir, "backups")).some((f) =>
        f.includes(`before-schema-v${schemaVersion}`),
      ),
    );
    migrated.db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("opening a newer database with an older app fails explicitly", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`PRAGMA user_version = ${schemaVersion + 1}`);
  assert.throws(() => migrate(db), /newer than this app supports/);
  db.close();
});

test("adopting an existing on-disk database keeps a pre-migration snapshot", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-migrate-"));
  try {
    const file = path.join(dir, "geography.sqlite");
    let s = createStore(file);
    s.setSettings({ newPerDay: 31 });
    withoutCatalog(s.db);
    s.db.exec("PRAGMA user_version=0");
    s.db.close();
    s = createStore(file);
    assert.equal(s.settings().newPerDay, 31);
    assert.equal(s.health().schemaVersion, schemaVersion);
    const backup = readdirSync(path.join(dir, "backups")).find((f) =>
      f.includes(`before-schema-v${schemaVersion}`),
    );
    assert.ok(backup);
    s.db.close();
    const snapshot = new DatabaseSync(path.join(dir, "backups", backup), {
      readOnly: true,
    });
    assert.equal(snapshot.prepare("PRAGMA user_version").get().user_version, 0);
    assert.equal(
      JSON.parse(snapshot.prepare("SELECT data FROM settings").get().data)
        .newPerDay,
      31,
    );
    snapshot.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the population-mode migration preserves rated and open attempts with their checks", () => {
  const original = createStore(":memory:", [{id:"sample",name:"Sample",kind:"country",geometry:{type:"Point",coordinates:[1,2]}}]);
  try {
    const q = original.question();
    original.check(q.token, {reveal:true});
    original.review(q.token, 3);
    const open = original.question({practice:true,placeId:"sample"});
    original.check(open.token,{reveal:true});
    const before = original.exportData();
    // Rebuild the log under the actual previous mode constraint, retaining its rows.
    withoutCatalog(original.db);
    original.db.exec(migrations[6]);
    original.db.exec("PRAGMA user_version=7");
    migrateOpen(original.db);
    const after = original.exportData();
    for (const field of ["studyLog","reviews","cards","settings"])
      assert.deepEqual(after[field], before[field]);
    assert.deepEqual(original.db.prepare("PRAGMA foreign_key_check").all(),[]);
  } finally { original.db.close(); }
});

// Each outline migration replaces the outlines it lists and leaves later migrations nothing to change.
const outlineSteps = migrations.flatMap((sql, step) => sql.includes("outline_updates") ? [step] : []);
function checkOutlineUpgrade(step, editedId) {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-outlines-"));
  try {
    const update = migrations[step];
    const scratch = new DatabaseSync(":memory:");
    scratch.exec(update.slice(0, update.indexOf("-- New card versions")));
    const previous = scratch.prepare("SELECT id, previous FROM outline_updates").all();
    scratch.close();
    const replaced = previous.map(row => row.id).filter(id => id !== editedId);
    const atlas = JSON.parse(readFileSync(new URL("../data/places.json", import.meta.url), "utf8"));
    const file = path.join(dir, "geography.sqlite");
    const store = createStore(file, atlas);
    const q = store.question();
    store.check(q.token, { reveal: true });
    store.review(q.token, 3);
    const edited = { type: "Polygon", coordinates: [[[-150, -10], [-140, -10], [-140, 0], [-150, 0], [-150, -10]]] };
    withoutCatalog(store.db);
    const rewind = store.db.prepare("UPDATE places SET data=json_set(data,'$.geometry',json(?)) WHERE id=?");
    for (const { id, previous: geometry } of previous) if (id !== editedId) rewind.run(geometry, id);
    rewind.run(JSON.stringify(edited), editedId);
    const versions = db => Object.fromEntries(db.prepare(
      `SELECT place_id, max(version) AS v FROM cards WHERE place_id IN (${previous.map(() => "?").join(",")}) GROUP BY place_id`)
      .all(...previous.map(row => row.id)).map(r => [r.place_id, r.v]));
    const before = versions(store.db), cards = store.db.prepare("SELECT id, memory, due FROM cards ORDER BY id").all();
    store.db.exec(`PRAGMA user_version=${step}`);
    store.db.close();

    const upgraded = createStore(file, atlas);
    try {
      for (const id of replaced) {
        const place = upgraded.place(id), seed = atlas.find(p => p.id === id);
        assert.deepEqual(place.geometry, seed.geometry, id);
        assert.equal(place.source, seed.source, id);
        assert.equal(place.approximate, false, id);
      }
      assert.deepEqual(upgraded.place(editedId).geometry, edited);
      assert.equal(upgraded.stats().reviews, 1);
      assert.deepEqual(upgraded.db.prepare("SELECT id, memory, due FROM cards ORDER BY id").all(), cards);
      const after = versions(upgraded.db);
      // A later outline migration can replace the same place again.
      for (const id of replaced) assert.ok(after[id] > before[id], id);
      assert.equal(after[editedId], before[editedId]);
    } finally { upgraded.db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
test("unedited Pacific region outlines upgrade in place and keep study history; edited outlines stay", () => {
  checkOutlineUpgrade(outlineSteps[0], "polynesia");
});
test("unedited Scandinavia and continent outlines upgrade in place and keep study history; edited outlines stay", () => {
  assert.ok(migrations[outlineSteps[1]].includes("'scandinavia'"));
  checkOutlineUpgrade(outlineSteps[1], "africa");
});
test("continent outlines from migration 013 gain the land their coarse coastlines cut off", () => {
  assert.ok(migrations[outlineSteps[2]].includes("Yucatán"));
  checkOutlineUpgrade(outlineSteps[2], "south-america");
});

const originalMelanesiaFact = "The island of New Guinea runs across a boundary on regional maps. Its eastern part is Papua New Guinea in Melanesia, while the western part belongs to Indonesia in Southeast Asia.";
test("the Melanesia fact upgrades from its original wording and keeps a changed fact", () => {
  const step = migrations.findIndex(sql => sql.includes("fact-review/melanesia"));
  const facts = JSON.parse(readFileSync(new URL("../data/approved-facts.json", import.meta.url), "utf8"));
  assert.notEqual(facts.melanesia.text, originalMelanesiaFact);
  const changed = "Melanesia is a subregion of Oceania.";
  for (const [published, expected] of [[originalMelanesiaFact, facts.melanesia], [changed, {text:changed, source:"https://example.org/"}]]) {
    const db = new DatabaseSync(":memory:");
    migrate(db, migrations.slice(0, step));
    const row = {revision:3, choice:"option", comment:"", hold:false, published:{text:published, source:"https://example.org/"}};
    db.prepare("INSERT INTO meta(key,value) VALUES(?,?)").run("fact-review/melanesia", JSON.stringify(row));
    migrate(db);
    const upgraded = JSON.parse(db.prepare("SELECT value FROM meta WHERE key='fact-review/melanesia'").get().value);
    assert.deepEqual(upgraded, {...row, published:expected});
    db.close();
  }
});

test("a published fact in feet upgrades to metres, a changed fact stays, and the choice follows its option", () => {
  const step = migrations.findIndex(sql => sql.includes("fact-review/us-state-nh"));
  const facts = JSON.parse(readFileSync(new URL("../data/approved-facts.json", import.meta.url), "utf8"));
  const fact = facts["us-state-nh"], choice = text => sha256Hex(JSON.stringify([text, fact.source])).slice(0, 24);
  const feet = "An instrument on Mount Washington recorded a 231 mph wind gust in 1934. The summit is only 6,288 feet high.";
  assert.match(fact.text, /372 kilometres per hour.*1,917 metres/);
  const changed = {text:"Mount Washington is in the White Mountains.", source:fact.source};
  for (const [published, expected] of [[{text:feet, source:fact.source}, fact], [changed, changed]]) {
    const db = new DatabaseSync(":memory:");
    migrate(db, migrations.slice(0, step));
    const row = {revision:2, choice:choice(feet), comment:"", hold:false, published};
    db.prepare("INSERT INTO meta(key,value) VALUES(?,?)").run("fact-review/us-state-nh", JSON.stringify(row));
    migrate(db);
    const upgraded = JSON.parse(db.prepare("SELECT value FROM meta WHERE key='fact-review/us-state-nh'").get().value);
    assert.deepEqual(upgraded, {...row, choice:choice(fact.text), published:expected});
    db.close();
  }
});

test("the original Oceania marker upgrades to the region outline", () => {
  const update = migrations[outlineSteps[0]];
  const db = new DatabaseSync(":memory:");
  migrate(db, migrations.slice(0, outlineSteps[0]));
  const marker = { id: "oceania", name: "Oceania", kind: "region", approximate: true,
    source: "Approximate study location (self-graded)", geometry: { type: "Point", coordinates: [155, -18] }, center: [155, -18] };
  db.prepare("INSERT INTO places VALUES(?,?,0)").run("oceania", JSON.stringify(marker));
  migrate(db, beforeCatalog);
  const place = JSON.parse(db.prepare("SELECT data FROM places WHERE id='oceania'").get().data);
  assert.equal(place.approximate, false);
  assert.equal(place.geometry.type, "MultiPolygon");
  assert.ok(update.includes(place.source));
  db.close();
});

test("the study log accepts a card mode added after the last schema change, and the upgrade keeps every attempt and check", () => {
  const original = createStore(":memory:", [{id:"sample",name:"Sample",kind:"country",geometry:{type:"Point",coordinates:[1,2]}}]);
  try {
    const q = original.question();
    original.check(q.token, {reveal:true});
    original.review(q.token, 3);
    const open = original.question({practice:true,placeId:"sample"});
    original.check(open.token,{reveal:true});
    const before = original.exportData();
    // Rebuild the log under the last fixed list of modes, keeping its rows.
    withoutCatalog(original.db);
    original.db.exec(migrations[8]);
    original.db.exec("PRAGMA user_version=15");
    migrateOpen(original.db);
    for (const field of ["studyLog","reviews","cards","settings"])
      assert.deepEqual(original.exportData()[field], before[field]);
    assert.deepEqual(original.db.prepare("PRAGMA foreign_key_check").all(),[]);
    original.db.prepare(`INSERT INTO study_attempts (id, card_id, place_id, mode, practice, started_at, snapshot)
      VALUES ('later', 'sample:later', 'sample', 'later', 1, '2026-12-08T10:00:00.000Z', '{}')`).run();
  } finally { original.db.close(); }
});

test("each day's rating totals follow ratings, undos, restores, and the upgrade that adds them", () => {
  let now = new Date("2026-12-01T10:00:00Z");
  const seed = ["alpha", "bravo", "charlie"].map((id, i) =>
    ({id, name:id, kind:"country", geometry:{type:"Point", coordinates:[i, i]}}));
  const s = createStore(":memory:", seed, () => now);
  const rows = (store, sql) => store.db.prepare(sql).all();
  const matches = store => assert.deepEqual(
    rows(store, "SELECT day,count,recalled,introduced FROM review_days ORDER BY day"),
    rows(store, `SELECT day,count(*) AS count,sum(grade>1) AS recalled,sum(is_new) AS introduced
      FROM reviews WHERE undone=0 GROUP BY day ORDER BY day`));
  try {
    for (const [day, grades] of [[0, [3, 1, 4]], [1, [3, 2]], [2, [1]]]) {
      now = new Date(Date.parse("2026-12-01T10:00:00Z") + day * 86400000);
      for (const grade of grades) {
        const q = s.question();
        s.check(q.token, {reveal:true});
        s.review(q.token, grade);
        now = new Date(+now + 60000);
      }
    }
    s.undo();
    matches(s);
    assert.equal(rows(s, "SELECT * FROM review_days").length, 2, "undoing a day's only rating removes the day");
    assert.deepEqual(s.stats().history.map(d => d.count), [2, 3]);

    const restored = createStore(":memory:", [], () => now);
    restored.restore(s.exportData());
    matches(restored);
    assert.equal(rows(restored, "SELECT * FROM review_days").length, 2);
    restored.db.close();

    // A collection at schema 16 with ratings gains its totals on upgrade.
    for (const name of ["review_days_insert", "review_days_delete", "review_days_update"]) s.db.exec(`DROP TRIGGER ${name}`);
    s.db.exec("DROP TABLE review_days");
    withoutCatalog(s.db);
    s.db.exec("PRAGMA user_version=16");
    migrateOpen(s.db);
    matches(s);
    assert.equal(rows(s, "SELECT * FROM review_days").length, 2);
  } finally { s.db.close(); }
});
