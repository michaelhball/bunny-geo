import test from "node:test";
import assert from "node:assert/strict";
import {prepareImport, stageImport} from "../server/firestore-import.mjs";
import {createStore} from "../server/store.mjs";
import {gunzipSync} from "node:zlib";

test("initial Firestore copy resumes after interruption and refuses to replace existing progress", async () => {
  const db = createStore(":memory:");
  const backup = db.exportData();
  db.db.close();
  const copy = prepareImport(backup), docs = new Map();
  const store = {
    get: async key => docs.get(key),
    create: async (key,fields) => { if (docs.has(key)) return false; docs.set(key,fields); return true; },
  };
  const path = "bunnyGeoMigrations/initial";
  let fail = true;
  await assert.rejects(stageImport({...store, get: async k => {
    if (k.includes("/chunks/") && fail) {fail = false; throw Error("offline");} return store.get(k);
  }}, copy), /offline/);
  assert.equal(docs.has(path), false);
  await stageImport(store, copy);
  await stageImport(store, prepareImport({...backup,exportedAt:new Date().toISOString()}));
  assert.equal(docs.size, copy.chunks.length+1);
  const packed = copy.chunks.map((_,i) => Buffer.from(docs.get(path+"/chunks/"+copy.sha256+"-"+i).payload.bytesValue,"base64"));
  assert.deepEqual({...JSON.parse(gunzipSync(Buffer.concat(packed))),exportedAt:backup.exportedAt},backup);
  await assert.rejects(stageImport(store,prepareImport({...backup,settings:{...backup.settings,newPerDay:999}})),/different initial/);
  await assert.rejects(stageImport({...store,get:async k=>k===path?docs.get(k):{payload:{bytesValue:"AA=="}}},copy),/differs/);
});
