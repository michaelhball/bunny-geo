// The deserts and mountain ranges games: placing names on the map, rounds, and backups.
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

test("the deserts game's routes open the game and place a desert", t => {
  const store = createStore(":memory:", []);
  t.after(() => store.db.close());
  const url = path => new URL("http://localhost" + path);
  const opened = studyRoute(store, url("/api/desert-game"), "GET", null);
  const placed = studyRoute(store, url("/api/desert-game/answer"), "POST",
    {round:opened.round, desertId:"desert-thar-desert", placeIds:["desert-thar-desert"]});
  assert.deepEqual(placed.placed, ["desert-thar-desert"]);
});

test("a linking phone's placed deserts join the account's round", t => {
  const store = createStore(":memory:", []);
  t.after(() => store.db.close());
  const {round} = store.deserts.open();
  store.deserts.answer({round, desertId:"desert-namib", placeIds:["desert-namib"]});
  store.deserts.mergeSolved([{round:"phone", placed:["desert-sahara", "desert-namib"]}]);
  assert.deepEqual(store.deserts.open().placed, ["desert-namib", "desert-sahara"]);
  assert.equal(store.deserts.open().round, round);
  // A round with a desert this catalog lacks stays out.
  store.deserts.mergeSolved([{round:"phone", placed:["desert-nowhere"]}]);
  assert.deepEqual(store.deserts.open().placed, ["desert-namib", "desert-sahara"]);
});

test("a range is placed when the tap lands on it, and a range inside another counts", t => {
  const store = createStore(":memory:", []);
  t.after(() => store.db.close());
  const game = store.ranges;
  const {round, ranges, placed, total, bounds} = game.open();
  assert.equal(ranges.length, total);
  assert.equal(total, 36);
  assert.ok(ranges.some(p => p.id === "range-andes" && p.name === "Andes" && p.geometry && p.center));
  assert.deepEqual([placed, bounds], [[], [-180, -88, 180, 72]]);
  const answer = (rangeId, placeIds) => game.answer({round, rangeId, placeIds});
  assert.equal(answer("range-alps", ["range-andes"]).correct, false);
  // A tap on the Cordillera Blanca also lies in the Andes.
  assert.equal(answer("range-cordillera-blanca", ["range-cordillera-blanca", "range-andes"]).correct, true);
  assert.deepEqual(game.open().placed, ["range-cordillera-blanca"]);
  assert.throws(() => answer("desert-sahara", ["range-andes"]), /Pick a range/);
  assert.throws(() => answer("range-andes", ["desert-sahara"]), /Tap a range/);
  // The two games keep separate rounds.
  assert.deepEqual(store.deserts.open().placed, []);
  const saved = store.exportData();
  assert.deepEqual(saved.rangeGame, [{round, placed:["range-cordillera-blanca"]}]);
  assert.deepEqual(store.progressBackup().rangeGame, saved.rangeGame);
  const copy = createStore(":memory:", []);
  t.after(() => copy.db.close());
  copy.restore(saved);
  assert.deepEqual(copy.ranges.open().placed, ["range-cordillera-blanca"]);
  assert.throws(() => copy.restore({...saved, rangeGame:[{round, placed:["range-nowhere"]}]}), /ranges game/);
  const url = path => new URL("http://localhost" + path);
  assert.equal(studyRoute(store, url("/api/range-game"), "GET", null).total, 36);
  assert.deepEqual(studyRoute(store, url("/api/range-game/answer"), "POST", {round, rangeId:"range-alps", placeIds:["range-alps"]}).placed,
    ["range-cordillera-blanca", "range-alps"]);
});
