// The deserts game: placing desert names on the map, rounds, and backups.
import test from "node:test";
import assert from "node:assert/strict";
import {createStore} from "../server/store.mjs";
import {studyRoute} from "../server/study-route.mjs";

test("a desert is placed when the tap lands on it, and overlapping deserts count", t => {
  const store = createStore(":memory:", []);
  t.after(() => store.db.close());
  const game = store.deserts;
  const {round, deserts, placed, total, bounds} = game.open();
  assert.equal(deserts.length, total);
  assert.ok(deserts.some(p => p.id === "desert-sahara" && p.name === "Sahara" && p.geometry && p.center));
  assert.deepEqual(placed, []);
  assert.equal(bounds.length, 4);
  const answer = (desertId, placeIds) => game.answer({round, desertId, placeIds});
  assert.equal(answer("desert-gobi-desert", ["desert-sahara"]).correct, false);
  // A tap in the Libyan Desert also lies in the Sahara.
  assert.equal(answer("desert-libyan-desert", ["desert-libyan-desert", "desert-sahara"]).correct, true);
  assert.equal(answer("desert-sahara", ["desert-libyan-desert", "desert-sahara"]).correct, true);
  assert.deepEqual(game.open().placed, ["desert-libyan-desert", "desert-sahara"]);
  assert.throws(() => answer("desert-nowhere", ["desert-sahara"]), /Pick/);
  assert.throws(() => answer("desert-sahara", []), /Tap/);
  assert.throws(() => game.answer({round:"old", desertId:"desert-sahara", placeIds:["desert-sahara"]}), /changed/);
  let last;
  for (const p of deserts) last = answer(p.id, [p.id]);
  assert.equal(last.complete, true);
  const next = game.restart({round});
  assert.notEqual(next.round, round);
  assert.deepEqual(game.open().placed, []);
});

test("a deserts round travels with a backup and leaves study unchanged", t => {
  const store = createStore(":memory:", []);
  const copy = createStore(":memory:", []);
  t.after(() => { store.db.close(); copy.db.close(); });
  assert.deepEqual(store.exportData().desertGame, []);
  const before = store.exportData();
  const {round} = store.deserts.open();
  store.deserts.answer({round, desertId:"desert-namib", placeIds:["desert-namib"]});
  const saved = store.exportData();
  for (const field of ["cards", "reviews", "studyLog", "settings"]) assert.deepEqual(saved[field], before[field]);
  assert.deepEqual(saved.desertGame, [{round, placed:["desert-namib"]}]);
  copy.restore(saved);
  assert.deepEqual(copy.deserts.open().placed, ["desert-namib"]);
  assert.throws(() => copy.restore({...saved, desertGame:[{round, placed:["desert-nowhere"]}]}), /deserts game/);
});

test("the deserts game is served on the website and not by the phone engine's collection", t => {
  const store = createStore(":memory:", []);
  t.after(() => store.db.close());
  const url = path => new URL("http://localhost" + path);
  const opened = studyRoute(store, url("/api/desert-game"), "GET", null);
  const placed = studyRoute(store, url("/api/desert-game/answer"), "POST",
    {round:opened.round, desertId:"desert-thar-desert", placeIds:["desert-thar-desert"]});
  assert.deepEqual(placed.placed, ["desert-thar-desert"]);
  assert.equal(studyRoute({...store, deserts:undefined}, url("/api/desert-game"), "GET", null), undefined);
});
