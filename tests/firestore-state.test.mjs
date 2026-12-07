import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {cloudCollection,firestoreDocuments} from "../server/firestore-state.mjs";
import {stageImport,prepareImport} from "../server/firestore-import.mjs";
import {createStore} from "../server/store.mjs";

test("batch reads restore manifest order and leave missing blocks detectable", async t => {
  const root = "projects/test-geo/databases/(default)/documents";
  const docs = firestoreDocuments("test-geo", async () => "test");
  t.mock.method(globalThis, "fetch", async (url,options) => {
    assert.equal(url, "https://firestore.googleapis.com/v1/"+root+":batchGet");
    assert.deepEqual(JSON.parse(options.body).documents, ["a","b","c"].map(p=>root+"/"+p));
    return Response.json([{found:{name:root+"/c"}},{missing:root+"/b"},{found:{name:root+"/a"}}]);
  });
  assert.deepEqual((await docs.getMany(["a","b","c"])).map(doc=>doc?.name),[root+"/a",undefined,root+"/c"]);
});

test("hosted study survives restart, competing writers and a lost commit acknowledgement", async () => {
  const docs=new Map();
  let revision=0,loseAck=false,headReads=0,refuse=0;
  const warm = {conditionalWrite:true};
  const documents={
    get:async path=>{if(path==="bunnyGeoState/live")headReads++;return docs.get(path);},
    getMany:async paths=>paths.map(path=>docs.get(path)),
    async commit(changes) {
      const conflict = message => Object.assign(Error(message),{status:503,conflict:true});
      if (refuse>0 && changes.some(c=>c.condition)) {refuse--;throw conflict("Concurrent change");}
      for (const {path,condition} of changes) {
        if (condition?.exists===false && docs.has(path)) throw conflict("Already exists");
        if (condition?.updateTime && docs.get(path)?.updateTime!==condition.updateTime) throw conflict("Concurrent change");
      }
      const updateTime=String(++revision);
      const result=changes.map(({path,fields})=>{
        if (fields) docs.set(path,{fields,updateTime}); else docs.delete(path);
        return {updateTime};
      });
      if (loseAck) {loseAck=false;throw Error("Connection lost after commit");}
      return result;
    },
  };
  const seed=[{id:"alpha",name:"Alpha",kind:"country",region:"Europe",tags:[],aliases:[],info:"",
    geometry:{type:"Point",coordinates:[1,1]},center:[1,1]}];
  const original=createStore(":memory:",seed);
  original.setSettings({modes:["identify"]});
  const snapshot=prepareImport(original.exportData());
  original.db.close();
  await stageImport({get:async p=>docs.get(p)?.fields,create:async(p,fields)=>{
    await documents.commit([{path:p,fields,condition:{exists:false}}]);return true;
  }},snapshot);
  const dir=mkdtempSync(join(tmpdir(),"geo-cloud-test-"));
  const first=cloudCollection(documents,dir), second=cloudCollection(documents,dir);
  try {
    const q=await first.run(s=>s.question());
    const before = headReads;
    const savedRevision = revision;
    await first.run(s=>s.upcoming(q.token,"session"),{preview:true});
    assert.equal(headReads,before,"a warm speculative prompt batch needs no Firestore read");
    assert.equal(revision,savedRevision,"prefetch must not create an attempt or commit");
    await first.run(s=>s.check(q.token,{text:"Alpha"},{checkId:"first"}),warm);
    assert.equal(headReads,before,"a warm committed check needs no manifest read");
    await second.run(s=>s.check(q.token,{text:"Alpha"},{checkId:"phone"}),warm);
    await first.run(s=>s.check(q.token,{text:"Alpha"},{checkId:"desktop"}),warm);
    assert.equal(await second.run(s=>s.studyLog({}).items[0].checks.length),3,"a competing write reloads and retries once");
    await first.run(s=>s.stats());
    loseAck=true;
    await assert.rejects(first.run(s=>s.review(q.token,3),warm),/Connection lost/);
    await second.run(s=>s.review(q.token,3),warm);
    assert.equal(await first.run(s=>s.stats().reviews),1);
    let unblock, entered;
    const gate=new Promise(r=>unblock=r), ready=new Promise(r=>entered=r);
    const stale=first.run(async s=>{s.setSettings({newPerDay:22});entered();await gate;});
    await ready;
    await second.run(s=>s.setSettings({newPerDay:12}));
    unblock();
    await stale;
    assert.equal(await second.run(s=>s.settings().newPerDay),22,"a refused save runs once more on the current collection");
    refuse=1;
    await first.run(s=>s.setSettings({newPerDay:15}));
    assert.equal(await second.run(s=>s.settings().newPerDay),15);
    refuse=2;
    await assert.rejects(first.run(s=>s.setSettings({newPerDay:16})),{status:503,conflict:true});
    assert.equal(await second.run(s=>s.settings().newPerDay),15,"a second refusal is reported, not retried");
    refuse=0;
    await first.run(s=>s.createPlace({...seed[0],id:"beta",name:"Beta"}));
    const [download] = (await first.run(s=>s.offlinePack())).questions;
    const timestamp = new Date().toISOString();
    const event = {token:download.token,answer:{text:"Beta"},rating:4,elapsedMs:0,startedAt:timestamp,reviewedAt:timestamp};
    loseAck=true;
    await assert.rejects(first.run(s=>s.syncOffline(event),warm),/Connection lost/);
    assert.deepEqual(await second.run(s=>s.syncOffline(event),warm),{status:"applied"});
    assert.equal(await first.run(s=>s.stats().reviews),2);
    assert.equal(await first.run(s=>s.getCard(download.card.id).reps),1);
  } finally {
    await first.close();await second.close();rmSync(dir,{recursive:true});
  }
});
