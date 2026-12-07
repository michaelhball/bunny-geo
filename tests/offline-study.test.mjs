import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createStore} from "../server/store.mjs";
import {studyDay} from "../server/study-day.mjs";

const places = ["one", "two", "three", "four", "five"].map(id => ({
  id, name:id, kind:"country", region:"Test", geometry:{type:"Point", coordinates:[0,0]},
}));
function local(t, count = 5) {
  const dir = mkdtempSync(join(tmpdir(), "bunny-offline-")), path = join(dir, "test.sqlite");
  let time = new Date(2026, 9, 24, 23, 0), db;
  const reopen = () => {
    db?.db.close();
    db = createStore(path, places.slice(0, count), () => new Date(time));
    return db;
  };
  reopen().setSettings({modes:["identify"]});
  t.after(() => { db.db.close(); rmSync(dir, {recursive:true, force:true}); });
  return {store:db, reopen, now:() => new Date(time), advance:ms => {time = new Date(+time + ms);}};
}
function completion(question, start, end = new Date(+start + 5000)) {
  return {token:question.token, answer:{text:question.offlinePlace.name}, rating:3,
    startedAt:start.toISOString(), reviewedAt:end.toISOString(), elapsedMs:2000};
}

test("packs respect scheduled map eligibility and upload several actual study times after the day changes", t => {
  const {store:s, advance, now} = local(t);
  s.setSettings({newPerDay:3});
  const pack = s.offlinePack("trip");
  assert.equal(pack.questions.length,3);
  assert.equal(new Set(pack.questions.map(q=>q.card.id)).size,3);
  assert.equal(s.stats().reviews,0);
  assert.equal(s.queue().counts.new,3);
  const events = pack.questions.map(q => {
    assert.ok(q.offlinePlace.geometry);
    const event = completion(q, now());
    advance(7000);
    return event;
  });
  advance(86400000);
  assert.notEqual(studyDay(now()),pack.studyDay);
  for (const event of events) assert.deepEqual(s.syncOffline(event),{status:"applied"});
  assert.deepEqual(s.stats().history.map(r=>[r.day,r.count,r.introduced]),[[pack.studyDay,3,3]]);
  assert.equal(s.stats().today,0);
  assert.deepEqual(s.history().map(r=>r.at).reverse(),events.map(e=>e.reviewedAt));
  assert.equal(s.studyLog({}).items[0].checks[0].response_ms,2000);
  assert.equal(s.getCard(pack.questions[0].card.id).memory.last_review,events[0].reviewedAt);
  s.setSettings({modes:["term"], activeDeck:"vocabulary"});
  assert.deepEqual(s.offlinePack().questions,[]);
});

test("a conflicting offline attempt survives a newer web rating, reply loss, restart and backup restore", t => {
  const fixture = local(t,1), {store:s, now, advance} = fixture;
  const [q] = s.offlinePack().questions, event = completion(q, now());
  advance(20000);
  const web = s.question();
  assert.equal(web.card.id,q.card.id);
  s.check(web.token,{reveal:true});
  s.review(web.token,4);
  const webState = s.getCard(q.card.id);
  assert.deepEqual(s.syncOffline(event),{status:"conflict"});
  let reopened = fixture.reopen();
  assert.deepEqual(reopened.syncOffline(event),{status:"conflict"});
  assert.throws(()=>reopened.syncOffline({...event,rating:1}), {status:409});
  assert.deepEqual(reopened.getCard(q.card.id),webState);
  const summary = reopened.analytics({cardId:q.card.id});
  assert.equal(summary.summary.reviews,2);
  assert.equal(summary.summary.introduced,1);
  assert.deepEqual(summary.history.map(r=>[r.rating, r.previousRating]),[[3,null],[4,3]]);
  assert.equal(summary.history[0].offlineConflict,true);
  assert.equal(reopened.stats().today,2);
  const backup = reopened.exportData();
  reopened.restore(backup);
  assert.deepEqual(reopened.syncOffline(event),{status:"conflict"});
  const restoredCard = reopened.getCard(q.card.id);
  reopened.undo();
  assert.deepEqual(reopened.getCard(q.card.id),restoredCard);
  assert.equal(reopened.stats().reviews,1);
});

test("an applied upload may be replayed after restart but cannot be reused with a different answer", t => {
  const fixture = local(t,1), {store:s, now, advance} = fixture;
  const [q] = s.offlinePack().questions;
  const event = completion(q,now());
  assert.throws(()=>s.check(q.token,{reveal:true}),/offline review/);
  assert.throws(()=>s.syncOffline({...event, token:s.question().token}),{status:404});
  assert.throws(()=>s.syncOffline({...event, answer:{text:""}}), /Enter a name/);
  assert.equal(s.stats().reviews,0);
  advance(8000);
  assert.deepEqual(s.syncOffline(event),{status:"applied"});
  const reopened = fixture.reopen();
  assert.deepEqual(reopened.syncOffline(event),{status:"applied"});
  assert.throws(()=>reopened.syncOffline({...event, answer:{reveal:true}}),{status:409});
  assert.equal(reopened.getCard(q.card.id).reps,1);
  assert.equal(reopened.studyLog({cardId:q.card.id}).items.filter(a=>a.rating !== null).length,1);
});

test("the open web question is retained as history when offline sync wins the scheduling race", t => {
  const fixture = local(t,1), {store:s, now, advance} = fixture;
  const web = s.question();
  s.check(web.token,{reveal:true});
  const [q] = s.offlinePack().questions;
  const event = completion(q, now());
  advance(10000);
  assert.equal(s.syncOffline(event).status,"applied");
  const card = s.getCard(q.card.id);
  assert.equal(s.review(web.token,1).offlineConflict,true);
  assert.deepEqual(s.getCard(q.card.id),card);
  const reopened = fixture.reopen();
  assert.equal(reopened.review(web.token,1).offlineConflict,true);
  assert.equal(reopened.stats().reviews,2);
  assert.equal(reopened.stats().history[0].introduced,1);
});

test("settings, changed geometry and paused cards can keep a rating as history without spending a quota", t => {
  const {store:s,now,advance} = local(t);
  s.setSettings({modes:["locate"]});
  const {questions} = s.offlinePack();
  assert.equal(questions.length,4);
  advance(10000);
  const submit = q => s.syncOffline({...completion(q,now(),now()),answer:{point:[0,0]},elapsedMs:0});
  s.updateCard(questions[0].card.id,{suspended:true});
  assert.equal(submit(questions[0]).status,"conflict");
  s.updatePlace(questions[1].card.id.split(":")[0],{geometry:{type:"MultiLineString",coordinates:[[[0,0],[1,1]]]}});
  assert.equal(submit(questions[1]).status,"conflict");
  s.setSettings({newPerDay:0});
  assert.equal(submit(questions[2]).status,"conflict");
  s.setSettings({newPerDay:1});
  assert.equal(submit(questions[3]).status,"applied");
  assert.equal(s.queue().counts.new,0);
  assert.deepEqual([s.stats().today,s.stats().history[0].introduced],[4,1]);
});

test("linked study checks locally and exchanges completed reviews and fresh questions in one retryable batch", t => {
  const {store:s, now, advance, reopen} = local(t);
  const initial = s.exchangeOffline({limit:4});
  assert.equal(initial.questions.length,4);
  assert.equal(initial.stats.today,0);
  const [a,b,c,d] = initial.questions;
  assert.equal(a.card.useAnswerGeometry,true);
  assert.equal(a.card.geometry,undefined);
  assert.equal(s.gradeDownloaded(a.card.mode,a.offlinePlace,{text:a.offlinePlace.name}).correct,true);
  assert.equal(a.feedback.intervals.length,4);
  // Place facts stay on the website.
  assert.ok(initial.questions.every(q => !Object.hasOwn(q.feedback,"placeFact")));
  const events = [a,b].map(q => {const e = completion(q,now()); advance(6000); return e;});
  const input = {events, held:[c.token,d.token], limit:4, shuffle:"phone"};
  const reply = s.exchangeOffline(input);
  assert.deepEqual(reply.receipts, events.map(e => ({token:e.token,status:"applied"})));
  assert.equal(reply.stats.today,2);
  assert.ok(reply.questions.length > 0);
  const ids = [c,d,...reply.questions].map(q => q.card.id);
  assert.equal(new Set(ids).size,ids.length);
  const restarted = reopen();
  assert.deepEqual(restarted.exchangeOffline(input).receipts,reply.receipts);
  assert.equal(restarted.stats().today,2);
  restarted.updateCard(d.card.id,{suspended:true});
  assert.ok(restarted.exchangeOffline({held:[d.token],limit:4}).invalid.includes(d.token));
  const pending = completion(c,now()); advance(6000);
  // A review that can never be accepted is set aside, and the rest of the batch still counts.
  assert.deepEqual(restarted.exchangeOffline({events:[pending,{...events[0],rating:4}]}).receipts, [
    {token:pending.token,status:"applied"},
    {token:events[0].token,status:"rejected",error:"This offline question already has a different rating or answer."},
  ]);
  assert.equal(restarted.stats().today,3);
});

test("linked study can check and rate a scheduled text-only card without a map", t => {
  const {store:s,now,advance} = local(t);
  s.setSettings({activeDeck:"vocabulary",modes:["term"]});
  const [q] = s.exchangeOffline({limit:1}).questions;
  assert.equal(q.card.mode,"term");
  assert.equal(s.gradeDownloaded(q.card.mode,q.offlinePlace,{text:q.offlinePlace.name}).correct,true);
  const event = completion(q,now()); advance(6000);
  assert.equal(s.exchangeOffline({events:[event]}).receipts[0].status,"applied");
});
