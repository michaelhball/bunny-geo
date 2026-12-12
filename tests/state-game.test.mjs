// The US states game: naming states on the map, rounds, and backups.
import test from "node:test";
import assert from "node:assert/strict";
import {createStore} from "../server/store.mjs";
import {studyRoute} from "../server/study-route.mjs";

test("a selected state is named by typing its name, and every state can be named", t => {
  const store = createStore(":memory:", []);
  t.after(() => store.db.close());
  const game = store.states;
  const {round, states, solved, total, bounds, complete} = game.open();
  assert.equal(total, 50);
  assert.equal(states.length, total);
  assert.ok(["alaska", "hawaii", "us-state-tx"].every(id => states.some(p => p.id === id && p.geometry && p.center)));
  assert.deepEqual(solved, []);
  assert.equal(complete, false);
  assert.equal(bounds.length, 4);
  const answer = (stateId, text) => game.answer({round, stateId, text});
  assert.equal(answer("us-state-tx", "Oklahoma").correct, false);
  const typo = answer("us-state-tx", "Texs");
  assert.equal(typo.correct, false);
  assert.equal(typo.spellingHint, true);
  assert.equal(answer("us-state-tx", "texas").correct, true);
  assert.deepEqual(game.open().solved, [{id:"us-state-tx", name:"Texas"}]);
  assert.equal(game.remaining().remaining.length, 49);
  assert.throws(() => answer("us-state-zz", "Texas"), /Select a state/);
  assert.throws(() => answer("us-state-tx", " "), /Type/);
  assert.throws(() => game.answer({round:"old", stateId:"us-state-tx", text:"Texas"}), /changed/);
  const names = Object.fromEntries(game.remaining().remaining.map(p => [p.id, p.name]));
  let last;
  for (const [id, name] of Object.entries(names)) last = answer(id, name);
  assert.equal(last.complete, true);
  assert.deepEqual(game.remaining().remaining, []);
  const next = game.restart({round});
  assert.notEqual(next.round, round);
  assert.deepEqual(game.open().solved, []);
});

test("a US states round travels with a backup and leaves study unchanged", t => {
  const store = createStore(":memory:", []);
  const copy = createStore(":memory:", []);
  t.after(() => { store.db.close(); copy.db.close(); });
  assert.deepEqual(store.exportData().stateGame, []);
  const before = store.exportData();
  const {round} = store.states.open();
  store.states.answer({round, stateId:"hawaii", text:"Hawaii"});
  const saved = store.exportData();
  for (const field of ["cards", "reviews", "studyLog", "settings"]) assert.deepEqual(saved[field], before[field]);
  assert.deepEqual(saved.stateGame, [{round, solved:["hawaii"]}]);
  copy.restore(saved);
  assert.deepEqual(copy.states.open().solved, [{id:"hawaii", name:"Hawaii"}]);
  assert.throws(() => copy.restore({...saved, stateGame:[{round, solved:["us-state-zz"]}]}), /US states game/);
});

test("the US states game is served on the website and not by the phone engine's collection", t => {
  const store = createStore(":memory:", []);
  t.after(() => store.db.close());
  const url = path => new URL("http://localhost" + path);
  const opened = studyRoute(store, url("/api/state-game"), "GET", null);
  const named = studyRoute(store, url("/api/state-game/answer"), "POST", {round:opened.round, stateId:"us-state-ri", text:"Rhode Island"});
  assert.deepEqual(named.solved, [{id:"us-state-ri", name:"Rhode Island"}]);
  assert.equal(studyRoute(store, url("/api/state-game/remaining"), "GET", null).remaining.length, 49);
  assert.equal(studyRoute({...store, states:undefined}, url("/api/state-game"), "GET", null), undefined);
});
