import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {accountCollections} from "../server/firestore-state.mjs";
import {prepareImport, stageImport} from "../server/firestore-import.mjs";
import {createStore} from "../server/store.mjs";
import {memoryFirestore} from "./fixtures/memory-firestore.mjs";

test("two accounts share catalog updates and persist independent reviews, attempts, settings and games", async t => {
  const directory = mkdtempSync(join(tmpdir(),"bunny-account-test-"));
  const documents = memoryFirestore();
  const original = createStore(":memory:", [{
    id:"alpha",name:"Alpha",kind:"country",region:"Europe",info:"A shared fact.",
    geometry:{type:"Polygon",coordinates:[[[0,0],[1,0],[0,1],[0,0]]]},
  }]);
  original.setSettings({modes:["identify"],newPerDay:29});
  const old = original.question();
  original.check(old.token,{text:"Alpha"});
  original.review(old.token,3);
  original.updateCard("alpha:locate",{suspended:true});
  original.continents.answer("europe",{round:"first",countryId:"alpha",text:"Alpha"});
  const imported = prepareImport(original.exportData());
  original.db.close();
  await stageImport({get:async p=>(await documents.get(p))?.fields,
    create:async (path,fields)=>documents.commit([{path,fields,condition:{exists:false}}])}, imported);
  let accounts = accountCollections(documents,directory);
  t.after(async () => {await accounts.close();rmSync(directory,{recursive:true,force:true});});
  const guestId = "b".repeat(64);
  const owner = fn => accounts.run("owner",fn);
  const guest = fn => accounts.run(guestId,fn);
  const baseline = await owner(s=>s.exportData());
  const head = await documents.get("bunnyGeoState/live");
  const fresh = await guest(s=>s.exportData());
  assert.deepEqual(fresh.places,baseline.places);
  assert.deepEqual(fresh.cards.map(c=>c.id).sort(),baseline.cards.map(c=>c.id).sort());
  assert.equal(fresh.settings.newPerDay,15);
  assert.deepEqual(fresh.reviews,[]);
  assert.deepEqual(fresh.studyLog,{attempts:[],checks:[]});
  assert.deepEqual(fresh.continentGame,[]);
  assert.ok(fresh.cards.every(c=>!c.suspended && c.reps===0 && c.state===0));
  await assert.rejects(guest(s=>s.review(old.token,1)));
  await guest(s=>s.setSettings({newPerDay:7,modes:["identify"]}));
  const q = await guest(s=>s.question());
  await guest(s=>s.check(q.token,{text:"Alpha"}));
  await guest(s=>s.review(q.token,4));
  const game = await guest(s=>s.continents.restart("europe",{round:"first"}));
  await assert.rejects(owner(s=>s.review(q.token,4)));
  await accounts.close();
  accounts = accountCollections(documents,directory);
  assert.equal((await guest(s=>s.stats())).reviews,1);
  assert.equal((await guest(s=>s.history()))[0].grade,4);
  assert.equal((await guest(s=>s.analytics({}))).summary.reviews,1);
  assert.equal((await guest(s=>s.settings())).newPerDay,7);
  assert.equal((await guest(s=>s.continents.open("europe"))).round,game.round);
  const after = await owner(s=>s.exportData());
  assert.deepEqual({...after,exportedAt:baseline.exportedAt},baseline);
  assert.deepEqual(await documents.get("bunnyGeoState/live"),head);
  await owner(s=>s.updatePlace("alpha",{info:"Edited shared fact."}));
  assert.equal((await guest(s=>s.place("alpha"))).info,"Edited shared fact.");
  assert.equal((await guest(s=>s.history()))[0].grade,4);
});
