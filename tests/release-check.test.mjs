// How a new server version checks the owner's collection before it serves anyone.
import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {accountCollections} from "../server/firestore-state.mjs";
import {prepareImport, stageImportTo} from "../server/firestore-import.mjs";
import {schemaVersion} from "../server/migrations.mjs";
import {checkRelease} from "../server/release-check.mjs";
import {createStore} from "../server/store.mjs";
import {atlas, withoutCatalog} from "./fixtures/collection.mjs";
import {memoryFirestore} from "./fixtures/memory-firestore.mjs";

const head = "bunnyGeoState/live";

// Sets the schema version of an open collection. A setting row is rewritten as well,
// because a save follows only changes to rows.
function setSchema(store, version) {
  if (version <= schemaVersion) withoutCatalog(store.db);
  store.db.exec(`PRAGMA user_version=${version}`);
  store.db.prepare("UPDATE settings SET data=data").run();
}

// An owner's collection of five atlas places, saved in Firestore, and a way to open it
// the way a fresh server instance does.
async function savedOwner(t) {
  const documents = memoryFirestore(), directory = mkdtempSync(path.join(tmpdir(), "bunny-geo-release-"));
  const original = createStore(":memory:", atlas.slice(0, 5));
  await stageImportTo(documents, prepareImport(original.exportData()));
  original.db.close();
  const opened = [];
  t.after(async () => { await Promise.all(opened.map(a => a.close())); rmSync(directory, {recursive:true, force:true}); });
  const instance = () => { const accounts = accountCollections(documents, directory); opened.push(accounts); return accounts; };
  await instance().run("owner", s => s.stats());
  return {documents, instance};
}

test("a new version reads an upgraded copy of the owner's collection once, and changes nothing", async t => {
  const {documents, instance} = await savedOwner(t);
  // An older release saved the collection at schema 14.
  await instance().run("owner", s => setSchema(s, 14));
  const saved = await documents.get(head);

  const accounts = instance(), reads = [];
  const getMany = documents.getMany;
  documents.getMany = async paths => { reads.push(...paths); return getMany(paths); };
  const read = await checkRelease(documents, accounts, "bunny-geo-web-00042-abc");
  assert.deepEqual(read, {schemaVersion, reviews:0, places:5});
  assert.deepEqual(await documents.get(head), saved, "the saved collection is unchanged");
  assert.equal(await checkRelease(documents, accounts, "bunny-geo-web-00042-abc"), null, "a version checks once");

  // The first request opens the checked file without downloading it again, then upgrades and saves it.
  reads.length = 0;
  assert.equal(await accounts.run("owner", s => s.health().schemaVersion), schemaVersion);
  assert.deepEqual(reads.filter(p => p.includes("/blocks/")), [], "no block is downloaded twice");
  assert.notEqual((await documents.get(head)).updateTime, saved.updateTime);
});

test("a version whose check fails records nothing", async t => {
  const {documents, instance} = await savedOwner(t);
  await instance().run("owner", s => setSchema(s, schemaVersion + 1));
  await assert.rejects(checkRelease(documents, instance(), "bunny-geo-web-00043-abc"), /newer than this app supports/);
  assert.equal(await documents.get("bunnyGeoReleaseChecks/bunny-geo-web-00043-abc"), undefined);
  await assert.rejects(checkRelease(documents, instance(), "../owner"), /Invalid Cloud Run revision/);
});
