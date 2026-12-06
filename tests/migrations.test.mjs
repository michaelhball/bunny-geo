import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { createStore } from "../server/store.mjs";
import { migrate, migrations, schemaVersion } from "../server/migrations.mjs";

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
    original.db.exec(migrations[6]);
    original.db.exec("PRAGMA user_version=7");
    migrate(original.db);
    const after = original.exportData();
    for (const field of ["studyLog","reviews","cards","settings"])
      assert.deepEqual(after[field], before[field]);
    assert.deepEqual(original.db.prepare("PRAGMA foreign_key_check").all(),[]);
  } finally { original.db.close(); }
});

test("unedited region outlines upgrade in place and keep study history; edited outlines stay", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-outlines-"));
  try {
    const update = migrations.find(sql => sql.includes("outline_updates"));
    const scratch = new DatabaseSync(":memory:");
    scratch.exec(update.slice(0, update.indexOf("-- New card versions")));
    const previous = scratch.prepare("SELECT id, previous FROM outline_updates").all();
    scratch.close();
    const atlas = JSON.parse(readFileSync(new URL("../data/places.json", import.meta.url), "utf8"));
    const file = path.join(dir, "geography.sqlite");
    const store = createStore(file, atlas);
    const q = store.question();
    store.check(q.token, { reveal: true });
    store.review(q.token, 3);
    const edited = { type: "Polygon", coordinates: [[[-150, -10], [-140, -10], [-140, 0], [-150, 0], [-150, -10]]] };
    const rewind = store.db.prepare("UPDATE places SET data=json_set(data,'$.geometry',json(?)) WHERE id=?");
    for (const { id, previous: geometry } of previous) if (id !== "polynesia") rewind.run(geometry, id);
    rewind.run(JSON.stringify(edited), "polynesia");
    const versions = () => Object.fromEntries(store.db.prepare(
      "SELECT place_id, max(version) AS v FROM cards WHERE place_id IN ('melanesia','polynesia') GROUP BY place_id").all()
      .map(r => [r.place_id, r.v]));
    const before = versions(), cards = store.db.prepare("SELECT id, memory, due FROM cards ORDER BY id").all();
    store.db.exec(`PRAGMA user_version=${schemaVersion - 1}`);
    store.db.close();

    const upgraded = createStore(file, atlas);
    try {
      for (const id of ["melanesia", "micronesia", "oceania", "denmark-strait"]) {
        const place = upgraded.place(id), seed = atlas.find(p => p.id === id);
        assert.deepEqual(place.geometry, seed.geometry, id);
        assert.equal(place.source, seed.source, id);
        assert.equal(place.approximate, false, id);
      }
      assert.deepEqual(upgraded.place("polynesia").geometry, edited);
      assert.equal(upgraded.stats().reviews, 1);
      assert.deepEqual(upgraded.db.prepare("SELECT id, memory, due FROM cards ORDER BY id").all(), cards);
      const after = Object.fromEntries(upgraded.db.prepare(
        "SELECT place_id, max(version) AS v FROM cards WHERE place_id IN ('melanesia','polynesia') GROUP BY place_id").all()
        .map(r => [r.place_id, r.v]));
      assert.equal(after.melanesia, before.melanesia + 1);
      assert.equal(after.polynesia, before.polynesia);
    } finally { upgraded.db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the original Oceania marker upgrades to the region outline", () => {
  const update = migrations.find(sql => sql.includes("outline_updates"));
  const db = new DatabaseSync(":memory:");
  migrate(db, migrations.slice(0, schemaVersion - 1));
  const marker = { id: "oceania", name: "Oceania", kind: "region", approximate: true,
    source: "Approximate study location (self-graded)", geometry: { type: "Point", coordinates: [155, -18] }, center: [155, -18] };
  db.prepare("INSERT INTO places VALUES(?,?,0)").run("oceania", JSON.stringify(marker));
  migrate(db);
  const place = JSON.parse(db.prepare("SELECT data FROM places WHERE id='oceania'").get().data);
  assert.equal(place.approximate, false);
  assert.equal(place.geometry.type, "MultiPolygon");
  assert.ok(update.includes(place.source));
  db.close();
});
