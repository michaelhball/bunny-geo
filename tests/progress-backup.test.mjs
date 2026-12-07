import test from "node:test";
import assert from "node:assert/strict";
import {gzipSync} from "node:zlib";
import {createStore} from "../server/store.mjs";
import {deviceReviewPage} from "../server/device-reviews.mjs";

const shape = {type:"Polygon", coordinates:[[[0,0],[10,0],[10,10],[0,10],[0,0]]]};
const country = id => ({id, name:id, kind:"country", region:"Test", info:"", aliases:[], tags:[], geometry:shape, center:[5,5]});
const seed = ["alpha", "bravo", "charlie", "delta", "echo"].map(country);

function phone(t, places = seed) {
  let now = Date.parse("2026-11-09T10:00:00Z");
  const s = createStore(":memory:", places, () => new Date(now));
  t.after(() => s.db.close());
  const rate = grade => {
    const q = s.question();
    now += 2000;
    s.check(q.token, {text:q.card.mode === "identify" ? "alpha" : "x"}, {elapsedMs:900});
    now += 1000;
    s.review(q.token, grade);
    return q;
  };
  return {s, rate, later: ms => { now += ms; }};
}

test("a progress backup restores schedules, ratings, history and uploads into a fresh catalog", t => {
  const {s, rate, later} = phone(t);
  s.setSettings({modes:["identify"], newPerDay:7});
  const first = rate(3);
  rate(4);
  later(86400000);
  rate(1);
  s.updateCard("echo:identify", {suspended:true});
  const backup = JSON.parse(JSON.stringify(s.progressBackup()));
  assert.equal(backup.reviews.length, 3);
  const untouched = s.db.prepare("SELECT id FROM cards WHERE reps=0 AND suspended=0 AND mode='identify'").get().id;
  assert.equal(backup.cards.some(c => c.id === untouched), false, "an untouched card stays out");

  const fresh = phone(t).s;
  assert.deepEqual(fresh.restoreProgress(backup), {cards:backup.cards.length, reviews:3, leftOut:{cards:0, reviews:0}});
  assert.equal(fresh.settings().newPerDay, 7);
  for (const {id} of backup.cards) assert.deepEqual(fresh.getCard(id).memory, s.getCard(id).memory, id);
  assert.equal(fresh.getCard("echo:identify").suspended, true);
  assert.deepEqual(fresh.history(), s.history());
  assert.deepEqual(fresh.studyLog({}), s.studyLog({}));
  // Linking the restored phone later uploads the same reviews, so the server recognises them.
  assert.deepEqual(deviceReviewPage(fresh.db, 0), deviceReviewPage(s.db, 0));
  assert.throws(() => fresh.restoreProgress(backup), /without ratings/);
  assert.equal(fresh.getCard(first.card.id).memory.reps > 0, true);
});

test("a progress backup leaves out cards and ratings for places the new catalog lacks", t => {
  const {s, rate} = phone(t);
  s.setSettings({modes:["identify"]});
  const rated = [rate(3), rate(3), rate(4)].map(q => q.card.id.split(":")[0]);
  const missing = rated[1];
  const smaller = phone(t, seed.filter(p => p.id !== missing)).s;
  const result = smaller.restoreProgress(JSON.parse(JSON.stringify(s.progressBackup())));
  assert.deepEqual(result.leftOut, {cards:1, reviews:1});
  assert.equal(result.reviews, 2);
  assert.equal(smaller.history().length, 2);
  assert.deepEqual(smaller.getCard(rated[2] + ":identify").memory, s.getCard(rated[2] + ":identify").memory);
});

test("a progress backup stays small: under 600 bytes per rating once compressed", t => {
  const {s, rate, later} = phone(t, Array.from({length:80}, (_, i) => country("place-" + i)));
  s.setSettings({modes:["identify"], newPerDay:500});
  for (let i = 0; i < 60; i++) { rate(1 + (i % 4)); later(600000); }
  const backup = s.progressBackup();
  const bytes = gzipSync(JSON.stringify(backup)).length;
  assert.ok(bytes / backup.reviews.length < 600, `${bytes} bytes for ${backup.reviews.length} ratings`);
});
