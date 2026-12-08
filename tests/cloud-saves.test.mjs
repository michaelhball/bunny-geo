// How the website saves an account's collection to Firestore when a save is too large for
// one commit, when a save is cut off halfway, and when a release adds migrations.
import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {cloudCollection, collectionSnapshots, downloadCollection, restoreSnapshot} from "../server/firestore-state.mjs";
import {schemaVersion} from "../server/migrations.mjs";
import {memoryFirestore} from "./fixtures/memory-firestore.mjs";
import {atlas, storedPlace, withoutCatalog} from "./fixtures/collection.mjs";
import {attachCatalog} from "../server/catalog-file.mjs";

const account = "a".repeat(64), head = "bunnyGeoAccounts/" + account;

// Records each commit's document paths, and can fail a chosen commit before it writes.
function recordedFirestore() {
  const store = memoryFirestore(), commits = [];
  let failAt = 0;
  return {
    ...store, commits,
    failCommit:n => { failAt = commits.length + n; },
    async commit(writes) {
      commits.push(writes.map(w => w.path));
      if (commits.length === failAt) throw Object.assign(Error("Connection lost"), {status:503});
      return store.commit(writes);
    },
  };
}

function workspace(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-cloud-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  return dir;
}

// Opens the collection the way another server instance would, and reads the filler table.
async function filler(documents, dir) {
  const reader = cloudCollection(documents, dir, account);
  try {
    return await reader.run(s => s.db.prepare("SELECT data FROM filler").all()
      .map(row => createHash("sha256").update(row.data).digest("hex")));
  } finally { await reader.close(); }
}

// Sorts the stored blocks into those the head or a kept snapshot uses, and the rest.
async function blockDocuments(documents) {
  const saved = (await documents.get(head)).fields;
  const layouts = [saved.layout.stringValue];
  for (const {name} of JSON.parse(saved.snapshots?.stringValue ?? "[]"))
    layouts.push((await documents.get(head + "/snapshots/" + name)).fields.layout.stringValue);
  const referenced = new Set(layouts.flatMap(layout => JSON.parse(layout).map(b => head + "/blocks/" + b.id)));
  const stored = documents.paths().filter(p => p.startsWith(head + "/blocks/"));
  return {referenced, unreferenced:stored.filter(p => !referenced.has(p))};
}

// About 6 MB that does not compress: more than one Firestore commit carries.
const large = 6_000_000;

test("a save too large for one commit stages its blocks in small commits, then changes the head once", async t => {
  const documents = recordedFirestore(), dir = workspace(t);
  const writer = cloudCollection(documents, dir, account, atlas.slice(0, 5));
  t.after(() => writer.close());
  const write = sql => writer.run(s => {
    s.db.exec("CREATE TABLE IF NOT EXISTS filler(data BLOB)");
    s.db.prepare(sql).run(large);
    return s.db.prepare("SELECT data FROM filler").all().map(row => createHash("sha256").update(row.data).digest("hex"));
  });

  for (const sql of ["INSERT INTO filler VALUES(randomblob(?))", "UPDATE filler SET data=randomblob(?)"]) {
    const from = documents.commits.length;
    const written = await write(sql);
    const commits = documents.commits.slice(from), heads = commits.filter(paths => paths.includes(head));
    assert.equal(heads.length, 1, "one commit changes the head");
    const staged = commits.slice(0, commits.indexOf(heads[0]));
    assert.ok(staged.length >= 2, `the blocks go ahead in ${staged.length} commits`);
    for (const paths of staged) assert.ok(paths.length <= 24 && paths.every(p => p.startsWith(head + "/blocks/")));
    assert.deepEqual(await filler(documents, dir), written);
    // Blocks that neither the new head nor a kept snapshot uses are deleted.
    assert.deepEqual((await blockDocuments(documents)).unreferenced, []);
  }
});

test("a large save cut off halfway leaves the previous collection in place", async t => {
  const documents = recordedFirestore(), dir = workspace(t);
  const writer = cloudCollection(documents, dir, account, atlas.slice(0, 5));
  t.after(() => writer.close());
  await writer.run(s => { s.db.exec("CREATE TABLE filler(data BLOB)"); s.db.prepare("INSERT INTO filler VALUES(randomblob(?))").run(large); });
  const saved = await filler(documents, dir), version = (await documents.get(head)).updateTime;

  documents.failCommit(2);
  await assert.rejects(writer.run(s => s.db.prepare("UPDATE filler SET data=randomblob(?)").run(large)), /Connection lost/);
  assert.equal((await documents.get(head)).updateTime, version);
  assert.deepEqual(await filler(documents, dir), saved);
  // The blocks staged before the cut are unreferenced; the head still finds all of its own.
  const {referenced, unreferenced} = await blockDocuments(documents);
  assert.ok(unreferenced.length > 0);
  for (const p of referenced) assert.ok(await documents.get(p), p);

  // The next save starts from the saved head and goes through.
  await writer.run(s => s.db.prepare("UPDATE filler SET data=randomblob(?)").run(large));
  assert.notDeepEqual(await filler(documents, dir), saved);
});

test("a copy that finds a newer save downloads only the blocks that changed, also after its own save is refused", async t => {
  const documents = recordedFirestore(), dir = workspace(t), reads = [];
  const getMany = documents.getMany;
  documents.getMany = async paths => { reads.push(...paths); return getMany(paths); };
  const writer = cloudCollection(documents, dir, account, atlas.slice(0, 5));
  const reader = cloudCollection(documents, dir, account);
  t.after(() => Promise.all([writer.close(), reader.close()]));
  await writer.run(s => { s.db.exec("CREATE TABLE filler(data BLOB)"); s.db.prepare("INSERT INTO filler VALUES(randomblob(?))").run(2_000_000); });
  const saved = JSON.parse((await documents.get(head)).fields.layout.stringValue).length;
  await reader.run(s => s.stats());
  assert.equal(reads.length, saved, "the first open downloads every block");

  reads.length = 0;
  await writer.run(s => s.setSettings({newPerDay:21}));
  assert.equal(await reader.run(s => s.settings().newPerDay), 21);
  assert.ok(reads.length >= 1 && reads.length <= 3, `the reopen downloads ${reads.length} of ${saved} blocks`);

  reads.length = 0;
  await writer.run(s => s.setSettings({newPerDay:22}));
  await reader.run(s => s.setSettings({newPerDay:23}), {conditionalWrite:true});
  assert.equal(await writer.run(s => s.settings().newPerDay), 23, "the refused save runs again on the newer save");
  assert.ok(reads.length >= 1 && reads.length <= 6, `the two reopens download ${reads.length} of ${saved} blocks`);
  assert.equal((await writer.run(s => s.db.prepare("SELECT length(data) AS n FROM filler").get())).n, 2_000_000);
});

test("each day's first save keeps the collection it replaces for 14 days, and a restore brings one back", async t => {
  const documents = recordedFirestore(), dir = workspace(t);
  let now = new Date("2026-12-01T09:00:00Z");
  const writer = cloudCollection(documents, dir, account, atlas.slice(0, 5), () => now);
  const reader = cloudCollection(documents, dir, account);
  t.after(() => Promise.all([writer.close(), reader.close()]));
  const setDaily = n => writer.run(s => s.setSettings({newPerDay:n}));
  const daily = () => reader.run(s => s.settings().newPerDay);
  const names = async () => (await collectionSnapshots(documents, account)).map(s => s.name);

  await setDaily(11);
  assert.deepEqual(await names(), [], "a new collection has nothing to keep");
  await setDaily(12);
  await setDaily(13);
  assert.deepEqual(await names(), ["daily-2026-12-01"], "one snapshot a day");
  now = new Date("2026-12-02T09:00:00Z");
  await setDaily(14);
  assert.deepEqual(await names(), ["daily-2026-12-01", "daily-2026-12-02"]);
  assert.deepEqual((await blockDocuments(documents)).unreferenced, []);

  const undo = await restoreSnapshot(documents, account, "daily-2026-12-01", now);
  assert.equal(await daily(), 11, "the collection as the day's first save found it");
  assert.equal(await writer.run(s => s.settings().newPerDay), 11, "an open copy reloads the restored state");
  await assert.rejects(restoreSnapshot(documents, account, undo, now), /already/);
  await restoreSnapshot(documents, account, undo, new Date(+now + 60_000));
  assert.equal(await daily(), 14, "a restore can itself be undone");
  await assert.rejects(restoreSnapshot(documents, account, "daily-2026-11-30"), /no snapshot named daily-2026-11-30/);

  now = new Date("2026-12-16T10:00:00Z");
  await setDaily(15);
  assert.deepEqual(await names(), ["daily-2026-12-16"], "snapshots older than 14 days are dropped");
  assert.deepEqual((await blockDocuments(documents)).unreferenced, [], "with the blocks only they used");
  assert.deepEqual(documents.paths().filter(p => p.startsWith(head + "/snapshots/")), [head + "/snapshots/daily-2026-12-16"]);
  assert.equal(await daily(), 15);
});

test("the first open after a release with new migrations saves the migrated collection before it answers", async t => {
  const documents = recordedFirestore(), dir = workspace(t);
  const celtic = atlas.find(p => p.id === "celtic-sea"), marker = {type:"Point", coordinates:[-7.5, 50]};
  // An older release saved the Celtic Sea as a marker and the city country as one value, at schema 14.
  const older = cloudCollection(documents, dir, account, [celtic]);
  await older.run(s => {
    withoutCatalog(s.db);
    s.db.prepare("UPDATE places SET data=? WHERE id='celtic-sea'")
      .run(JSON.stringify({...celtic, geometry:marker, approximate:true, source:"Approximate study location (self-graded)"}));
    const settings = JSON.parse(s.db.prepare("SELECT data FROM settings").get().data);
    delete settings.cityCountries;
    s.db.prepare("UPDATE settings SET data=?").run(JSON.stringify({...settings, cityCountry:"FR"}));
    s.db.exec("PRAGMA user_version=14");
  });
  await older.close();
  // Reads the schema version and the Celtic Sea's outline type of the head, or of a snapshot.
  const schemaOf = async snapshot => {
    const file = path.join(dir, "head.sqlite");
    writeFileSync(file, (await downloadCollection(documents, account, snapshot)).bytes);
    const db = new DatabaseSync(file, {readOnly:true});
    attachCatalog(db);
    try {
      return {schema:db.prepare("PRAGMA user_version").get().user_version, celtic:storedPlace(db, "celtic-sea").geometry.type};
    } finally { db.close(); }
  };
  assert.deepEqual(await schemaOf(), {schema:14, celtic:"Point"});

  const current = cloudCollection(documents, dir, account);
  t.after(() => current.close());
  const before = documents.commits.length;
  const seen = await current.run(s => ({commits:documents.commits.length - before, cityCountries:s.settings().cityCountries}));
  assert.equal(seen.commits, 1, "the migrated collection is saved before the request runs");
  assert.deepEqual(seen.cityCountries, ["FR"]);
  assert.deepEqual(await schemaOf(), {schema:schemaVersion, celtic:celtic.geometry.type});
  const kept = (await collectionSnapshots(documents, account)).map(s => s.name);
  assert.ok(kept.includes("before-schema-v" + schemaVersion), kept.join());
  assert.deepEqual(await schemaOf(await documents.get(head + "/snapshots/before-schema-v" + schemaVersion)),
    {schema:14, celtic:"Point"}, "the collection as it was before the upgrade is kept");

  // Another instance opens the migrated head without saving again.
  const after = documents.commits.length;
  const another = cloudCollection(documents, dir, account);
  await another.run(s => s.stats());
  await another.close();
  assert.equal(documents.commits.length, after);
});
