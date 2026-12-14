import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createStore} from "../server/store.mjs";
import {deviceReviewPage} from "../server/device-reviews.mjs";

function setup(t) {
  let now = Date.parse("2026-07-14T09:00:00Z");
  const place = {id:"test",name:"Test",region:"World",kind:"country",geometry:{type:"Point",coordinates:[1,1]}};
  const store = () => {
    const s = createStore(":memory:",[place],()=>new Date(now));
    t.after(()=>s.db.close());
    return s;
  };
  const phone=store(), cloud=store(), other=store(), profile=randomUUID();
  phone.setSettings({modes:["identify"],newPerDay:9});
  const save = (s,grade) => {
    const q=s.question();
    now += 1000;
    s.check(q.token,{text:"Test"},{elapsedMs:800});
    now += 1000;
    s.review(q.token,grade);
    return q;
  };
  const link = () => cloud.linkDevice({profile,settings:phone.settings()});
  const upload = () => cloud.importDeviceReviews({profile,events:deviceReviewPage(phone.db,0).events});
  return {phone, cloud, other, profile, save, link, upload, store};
}

test("linking adopts untouched settings, imports offline FSRS history once and survives a lost receipt and backup restore",t=>{
  const {phone,cloud,other,profile,save,link,upload,store}=setup(t);
  const q=save(phone,3);
  save(phone,4);
  // The website has reported its time zone; the account still counts as untouched and keeps it.
  // The phone here schedules in the test process's zone, so the account takes the same zone.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  cloud.setSettings({timeZone:zone});
  link();
  assert.equal(cloud.settings().newPerDay,9);
  assert.equal(cloud.settings().timeZone,zone);
  const ack=upload();
  assert.deepEqual(ack.receipts.map(r=>r.status),["applied","applied"]);
  assert.deepEqual(upload(),ack);
  assert.deepEqual(cloud.getCard(q.card.id).memory,phone.getCard(q.card.id).memory);
  assert.deepEqual(cloud.history(),phone.history());
  assert.deepEqual(cloud.analytics().summary,phone.analytics().summary);
  assert.equal(other.stats().reviews,0);
  const restored=store();
  restored.restore(cloud.exportData());
  const {events}=deviceReviewPage(phone.db,0);
  assert.deepEqual(restored.importDeviceReviews({profile,events}),ack);
  const cursor=deviceReviewPage(phone.db,0).cursor;
  assert.equal(deviceReviewPage(phone.db,cursor).events.length,0);
  assert.deepEqual(cloud.importDeviceReviews({profile,events:[{...events[0],grade:1}]}).receipts,
    [{id:events[0].id,status:"rejected",error:"This review ID was already used for a different event."}]);
  assert.equal(cloud.history().length,2);
  assert.throws(()=>other.importDeviceReviews({profile,events}),/Link the device/);
});

test("linking adopts a phone's settings on an account that has only seen the introduction, and keeps that progress",t=>{
  const {cloud,link}=setup(t);
  cloud.setSettings({seen:["welcome"]});
  link();
  assert.equal(cloud.settings().newPerDay,9);
  assert.deepEqual(cloud.settings().seen,["welcome"]);
});

test("a phone's change to one setting leaves the account's introduction progress alone",t=>{
  const {cloud}=setup(t);
  cloud.setSettings({seen:["welcome","hint:ratings"]});
  cloud.setSettings({newPerDay:4});
  assert.deepEqual(cloud.settings().seen,["welcome","hint:ratings"]);
  assert.throws(()=>cloud.setSettings({seen:["Not a part"]}),/Invalid introduction progress/);
});

test("independent phones and web keep real reviews, settings and a single schedule for the shared starting card",t=>{
  const {phone,cloud,save,link,upload}=setup(t);
  cloud.setSettings({modes:["identify"],newPerDay:25});
  const q=save(cloud,4), before=cloud.getCard(q.card.id);
  save(phone,3);save(phone,4);link();
  assert.deepEqual(upload().receipts.map(r=>r.status),["conflict","conflict"]);
  assert.deepEqual(cloud.getCard(q.card.id),before);
  assert.equal(cloud.settings().newPerDay,25);
  assert.equal(cloud.stats().today,3);
  assert.equal(cloud.stats().history[0].introduced,1);
});

test("a review the server can never accept is set aside while the rest of its batch imports",t=>{
  const {phone,cloud,profile,save,link}=setup(t);
  link();
  const q=cloud.question();cloud.check(q.token,{reveal:true});
  save(phone,4);
  const {events}=deviceReviewPage(phone.db,0);
  const unknown={...events[0],id:randomUUID(),cardId:"atlantis:identify",parent:null};
  const reply=cloud.importDeviceReviews({profile,events:[{...events[0],id:"invalid"},unknown,...events]});
  assert.deepEqual(reply.receipts,[
    {id:"invalid",status:"rejected",error:"Invalid device review."},
    {id:unknown.id,status:"rejected",error:"Unknown card."},
    {id:events[0].id,status:"applied"},
  ]);
  assert.equal(cloud.stats().reviews,1);
  assert.equal(cloud.review(q.token,3).offlineConflict,true);
  assert.equal(cloud.stats().reviews,2);
});

test("a review dated in the phone's future fails its batch until that time has passed",t=>{
  const {phone,cloud,profile,save,link}=setup(t);
  link();
  save(phone,4);
  const {events}=deviceReviewPage(phone.db,0);
  const ahead={...events[0],at:new Date(Date.parse(events[0].at)+3600000).toISOString()};
  assert.throws(()=>cloud.importDeviceReviews({profile,events:[ahead]}),{status:409,retry:true});
  assert.equal(cloud.stats().reviews,0);
});

test("previously disabled optional decks import from public card templates",t=>{
  const {phone,cloud,profile,link}=setup(t);
  cloud.setSettings({newPerDay:10});
  phone.setSettings({modes:["term"],activeDeck:"vocabulary"});
  const q=phone.question();phone.check(q.token,{reveal:true});phone.review(q.token,3);
  link();
  const {events}=deviceReviewPage(phone.db,0);
  assert.equal(cloud.importDeviceReviews({profile,events}).receipts[0].status,"applied");
  assert.equal(cloud.getCard(q.card.id).reps,1);
  assert.equal(cloud.settings().activeDeck,"geography");
});
