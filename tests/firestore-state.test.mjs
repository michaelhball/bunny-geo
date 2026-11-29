import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {cloudCollection} from "../server/firestore-state.mjs";
import {stageImport,prepareImport} from "../server/firestore-import.mjs";
import {createStore} from "../server/store.mjs";

test("hosted study survives restart, competing writers and a lost commit acknowledgement", async () => {
  const docs=new Map();
  let revision=0,loseAck=false;
  const documents={
    get:async path=>docs.get(path),
    async commit(changes) {
      for (const {path,condition} of changes) {
        if (condition?.exists===false && docs.has(path)) throw Error("Already exists");
        if (condition?.updateTime && docs.get(path)?.updateTime!==condition.updateTime) throw Error("Concurrent change");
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
    await second.run(s=>s.check(q.token,{text:"Alpha"},{checkId:"phone"}));
    await first.run(s=>s.stats());
    loseAck=true;
    await assert.rejects(first.run(s=>s.review(q.token,3)),/Connection lost/);
    await second.run(s=>s.review(q.token,3));
    assert.equal(await first.run(s=>s.stats().reviews),1);
    let unblock, entered;
    const gate=new Promise(r=>unblock=r), ready=new Promise(r=>entered=r);
    const stale=first.run(async s=>{s.setSettings({newPerDay:22});entered();await gate;});
    await ready;
    await second.run(s=>s.setSettings({newPerDay:12}));
    unblock();
    await assert.rejects(stale,/Concurrent change/);
    assert.equal(await first.run(s=>s.settings().newPerDay),12);
  } finally {
    await first.close();await second.close();rmSync(dir,{recursive:true});
  }
});
