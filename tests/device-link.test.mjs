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
  link();
  assert.equal(cloud.settings().newPerDay,9);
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
  assert.throws(()=>cloud.importDeviceReviews({profile,events:[{...events[0],grade:1}]}),{status:409});
  assert.equal(cloud.history().length,2);
  assert.throws(()=>other.importDeviceReviews({profile,events}),/Link the device/);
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

test("device import is atomic and a checked web prompt can finish after the device wins",t=>{
  const {phone,cloud,profile,save,link,upload}=setup(t);
  link();
  const q=cloud.question();cloud.check(q.token,{reveal:true});
  save(phone,4);
  const {events}=deviceReviewPage(phone.db,0);
  assert.throws(()=>cloud.importDeviceReviews({profile,events:[...events,{...events[0],id:"invalid"}]}));
  assert.equal(cloud.stats().reviews,0);
  upload();
  assert.equal(cloud.review(q.token,3).offlineConflict,true);
  assert.equal(cloud.stats().reviews,2);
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
