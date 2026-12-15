// The country outlines game: one outline at a time from a region, shown answers at the end of
// the round, restarts, and backups.
import test from "node:test";
import assert from "node:assert/strict";
import {createStore} from "../server/store.mjs";
import {studyRoute} from "../server/study-route.mjs";
import {atlas} from "./fixtures/collection.mjs";

test("a round names every country of its region once, and a shown answer comes back last", t => {
  const store = createStore(":memory:", atlas);
  t.after(() => store.db.close());
  const game = store.outlines, name = id => store.place(id).name;
  const regions = game.regions();
  assert.deepEqual(regions.map(r => r.id), ["world", "americas", "europe", "africa", "asia", "pacific"]);
  assert.equal(regions[0].total, regions.slice(1).reduce((sum, r) => sum + r.total, 0));
  let round = game.open("europe");
  assert.equal(round.named, 0);
  assert.equal(round.total, regions.find(r => r.id === "europe").total);
  assert.ok(round.current.outline.paths.length);
  const first = round.current.id;
  assert.equal(store.place(first).region, "Europe");
  // A wrong answer leaves the same country current.
  assert.deepEqual(game.answer("europe", {round:round.round, countryId:first, text:"Atlantis"}), {correct:false, spellingHint:false});
  assert.equal(game.open("europe").current.id, first);
  const shown = game.answer("europe", {round:round.round, countryId:first, reveal:true});
  assert.deepEqual([shown.revealed, shown.answer], [true, {id:first, name:name(first)}]);
  assert.notEqual(shown.current.id, first);
  assert.throws(() => game.answer("europe", {round:round.round, countryId:first, text:name(first)}), /changed/);
  const seen = [];
  round = shown;
  while (!round.complete) {
    const id = round.current.id;
    seen.push(id);
    round = game.answer("europe", {round:round.round, countryId:id, text:name(id)});
    assert.equal(round.correct, true);
  }
  assert.equal(seen.length, round.total);
  assert.equal(new Set(seen).size, seen.length);
  assert.equal(seen.at(-1), first);
  assert.deepEqual([round.named, round.current], [round.total, null]);
  // Other regions keep their own rounds.
  assert.equal(game.open("asia").named, 0);
  const next = game.restart("europe", {round:round.round});
  assert.notEqual(next.round, round.round);
  assert.equal(next.named, 0);
  assert.throws(() => game.restart("europe", {round:round.round}), /changed/);
  assert.throws(() => game.open("mars"), /Unknown/);
});

test("the round token sets the order, and a restart deals a new one", t => {
  const store = createStore(":memory:", atlas);
  t.after(() => store.db.close());
  const game = store.outlines;
  const order = region => {
    const ids = [];
    let round = game.open(region);
    while (!round.complete) {
      ids.push(round.current.id);
      round = game.answer(region, {round:round.round, countryId:round.current.id, text:store.place(round.current.id).name});
    }
    return {ids, round:round.round};
  };
  const first = order("africa");
  const again = order("africa");
  game.restart("africa", {round:first.round});
  const restarted = order("africa");
  assert.deepEqual([...first.ids].sort(), [...restarted.ids].sort());
  assert.notDeepEqual(first.ids, restarted.ids);
  assert.deepEqual(again.ids, []);
});

test("the outline game's routes, backups, and progress backups keep each region's round", t => {
  const store = createStore(":memory:", atlas);
  t.after(() => store.db.close());
  const route = (path, method = "GET", input) => studyRoute(store, new URL("http://local" + path), method, input);
  assert.equal(route("/api/outline-game").length, 6);
  const opened = route("/api/outline-game?region=nowhere");
  assert.equal(opened.region.id, "world");
  const {round, current} = route("/api/outline-game?region=pacific").game;
  const named = route("/api/outline-game/pacific/answer", "POST", {round, countryId:current.id, text:store.place(current.id).name});
  route("/api/outline-game/pacific/answer", "POST", {round, countryId:named.current.id, reveal:true});
  const saved = store.exportData().outlineGame;
  assert.deepEqual(saved, [{region:"pacific", round, named:[current.id], later:[named.current.id]}]);
  assert.deepEqual(store.progressBackup().outlineGame, saved);
  const copy = createStore(":memory:", atlas);
  t.after(() => copy.db.close());
  copy.restore(store.exportData());
  assert.deepEqual(copy.outlines.open("pacific"), store.outlines.open("pacific"));
  assert.throws(() => copy.outlines.restore([{region:"mars", round, named:[], later:[]}]), /Invalid outline game/);
});
