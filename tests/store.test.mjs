import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createStore,
  checkAnswer,
  validateGeometry,
} from "../server/store.mjs";
const shape = {
  type: "Polygon",
  coordinates: [
    [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [0, 0],
    ],
  ],
};
const seed = ["alpha", "bravo", "charlie", "delta", "echo"].map((id) => ({
  id,
  name: id,
  kind: "country",
  region: "Test",
  info: "",
  aliases: [],
  tags: [],
  geometry: shape,
  center: [5, 5],
}));
function setup(count = 5) {
  let now = new Date("2026-11-09T10:00:00");
  const store = createStore(
    ":memory:",
    seed.slice(0, count),
    () => new Date(now),
  );
  return {
    store,
    setTime: (d) => (now = new Date(d)),
    advance: (ms) => (now = new Date(+now + ms)),
  };
}
function answer(s, rating = 3) {
  const q = s.question();
  assert.ok(q.card);
  s.check(
    q.token,
    q.card.mode === "locate"
      ? { point: [5, 5] }
      : { text: q.card.id.split(":")[0] },
  );
  return { q, result: s.review(q.token, rating) };
}

test("the opening and its four successors are read-only and follow the live queue for every grade", () => {
  const startKey = "ab".repeat(16), shuffle = "opening test";
  for (const grade of [1,2,3,4]) {
    const {store:s} = setup();
    try {
      s.setSettings({modes:["identify"]});
      const first = s.previewOpening({startKey,shuffle});
      const batch = s.upcoming(first.token,shuffle,4,false,[],startKey);
      assert.equal(batch.length,4);
      assert.equal(s.studyLog({}).total,0);
      assert.throws(() => s.check(first.token,{reveal:true}),/expired/);
      let actual = s.question({startKey,shuffle});
      assert.deepEqual(actual,first);
      assert.deepEqual(s.question({startKey,shuffle}),actual);
      assert.equal(s.studyLog({}).total,1);
      for (const candidate of batch) {
        s.check(actual.token,{reveal:true});
        actual = s.advance(actual.token,grade,shuffle).next;
        assert.equal(actual.token,candidate.token);
        assert.deepEqual(actual.card,candidate.card);
      }
      assert.equal(s.stats().reviews,4);
    } finally {s.db.close();}
  }
});

test("starting or refilling an opening preview rechecks suspensions and the empty queue", () => {
  const {store:s} = setup(2), options = {startKey:"12".repeat(16), shuffle:"one"};
  try {
    s.setSettings({modes:["identify"]});
    const preview = s.previewOpening(options);
    s.updateCard(preview.card.id,{suspended:true});
    assert.deepEqual(s.upcoming(preview.token,options.shuffle,4,false,[],options.startKey),[]);
    const actual = s.question(options);
    assert.notEqual(actual.card.id,preview.card.id);
    assert.notEqual(actual.token,preview.token);
    s.updateCard(actual.card.id,{suspended:true});
    assert.equal(s.question(options).card,null);
    assert.equal(s.previewOpening(options).card,null);
    assert.equal(s.studyLog({}).total,1);
  } finally {s.db.close();}
});

test("Start rechecks an opening preview if a new study day begins before the click", () => {
  const {store, setTime} = setup(3);
  const options = {startKey:"cd".repeat(16), shuffle:"overnight"};
  try {
    store.setSettings({modes:["identify"], newPerDay:1});
    setTime("2026-11-10T03:59:50");
    const {q} = answer(store, 1);
    const preview = store.previewOpening(options);
    assert.equal(preview.card.id, q.card.id);
    setTime("2026-11-10T04:00:01");
    const first = store.question(options);
    assert.equal(first.card.state, 0);
    assert.notEqual(first.card.id, preview.card.id);
    assert.notEqual(first.token, preview.token);
    assert.throws(() => store.check(preview.token, {reveal:true}), /expired/);
    assert.equal(store.stats().today, 0);
  } finally { store.db.close(); }
});

test("a prepared ordinary question is read-only and matches the live scheduler for all four grades", () => {
  for (const grade of [1,2,3,4]) {
    const {store:s} = setup();
    try {
      s.setSettings({modes:["identify"]});
      const q = s.question({shuffle:"session"});
      const checked = s.check(q.token,{reveal:true},{previewShuffle:"session",questionGeometryVersion:q.card.version});
      assert.equal(checked.reuseQuestionGeometry,true);
      assert.equal(checked.place.geometry,undefined);
      assert.ok(checked.prepared.card.geometry);
      assert.equal(s.stats().reviews,0);
      assert.equal(s.studyLog({}).total,1);
      assert.throws(()=>s.check(checked.prepared.token,{reveal:true}),/expired/);
      const saved = s.advance(q.token,grade,"session");
      assert.deepEqual(saved.next.card,checked.prepared.card);
      assert.equal(saved.next.token,checked.prepared.token);
      assert.equal(s.stats().reviews,1);
    } finally {s.db.close();}
  }
});
test("a locate result reuses an offline outline only while its card version matches", () => {
  const {store:s} = setup(1);
  try {
    s.setSettings({modes:["locate"]});
    const q = s.question({offline:true});
    const answer = {point:[5,5]};
    const options = {checkId:"pin", questionGeometryVersion:q.card.version};
    assert.deepEqual(q.offlinePlace.geometry,shape);
    assert.deepEqual(s.upcoming(q.token,"session",0,true), {prompts:[],pinGeometry:{version:q.card.version,geometry:shape}});
    assert.deepEqual(s.check(q.token,answer,{checkId:"pin"}).place.geometry,shape);
    const cached = s.check(q.token,answer,options);
    assert.equal(cached.correct,true);
    assert.equal(cached.reuseQuestionGeometry,true);
    assert.equal(cached.place.geometry,undefined);
    const replacement = {type:"Point",coordinates:[5,5]};
    s.updatePlace("alpha",{geometry:replacement});
    assert.deepEqual(s.upcoming(q.token,"session",0,true), {prompts:[]});
    const edited = s.check(q.token,answer,options);
    assert.equal(edited.reuseQuestionGeometry,undefined);
    assert.deepEqual(edited.place.geometry,replacement);
  } finally { s.db.close(); }
});
test("misplaced pins respect polygon boundaries, holes and edits to disjoint islands", () => {
  const {store:s} = setup(2);
  try {
    const square = (x,y,w) => [[x,y],[x+w,y],[x+w,y+w],[x,y+w],[x,y]];
    s.updatePlace("bravo",{geometry:{type:"MultiPolygon",coordinates:[
      [square(40,40,8),square(42,42,2)], [square(-170,30,2)],
    ]}});
    const q=s.question({practice:true,placeId:"alpha",mode:"locate"});
    const at = point => s.check(q.token,{point}).message.includes("bravo");
    assert.ok(at([40,40]));
    assert.ok(at([-169,31]));
    assert.equal(at([43,43]),false);
    assert.equal(at([-160,31]),false);
    s.updatePlace("bravo",{geometry:{type:"Polygon",coordinates:[square(-160,30,2)]}});
    assert.equal(at([-169,31]),false);
    assert.ok(at([-159,31]));
  } finally { s.db.close(); }
});
test("the four-prompt buffer is read-only and follows mixed grades without duplicating questions", () => {
  const {store:s} = setup();
  try {
    s.setSettings({modes:["identify"]});
    let q=s.question({shuffle:"session"});
    const batch=s.upcoming(q.token,"session");
    assert.deepEqual(s.upcoming(q.token,"session",1),batch.slice(0,1));
    assert.equal(batch.length,4);
    const held = [batch[0].token, batch[1].token];
    assert.deepEqual(s.upcoming(q.token,"session",4,false,held), [
      ...held.map(token => ({token})), ...batch.slice(2),
    ]);
    assert.equal(new Set(batch.map(p=>p.card.id)).size,4);
    assert.equal(s.studyLog({}).total,1);
    for (const [i,prepared] of batch.entries()) {
      const checked=s.check(q.token,{reveal:true},{previewShuffle:"session",preparedToken:prepared.token});
      assert.equal(checked.preparedToken,prepared.token);
      assert.equal(checked.prepared,undefined);
      q=s.advance(q.token,i+1,"session").next;
      assert.deepEqual(q.card,prepared.card);
    }
    assert.equal(s.stats().reviews,4);
    assert.equal(s.studyLog({}).total,5);
  } finally {s.db.close();}
});
test("batch pin outlines use the exact current versions without starting or checking a card", () => {
  const {store:s} = setup();
  try {
    s.setSettings({modes:["locate"]});
    const q=s.question(), batch=s.upcoming(q.token,"session");
    const cards=batch.map(({card}) => ({id:card.id,version:card.version}));
    assert.equal(cards.length,4);
    const edited = s.getCard(cards[0].id);
    s.updatePlace(edited.place_id,{geometry:{type:"Point",coordinates:[1,2]}});
    const outlines = s.pinOutlines(cards);
    assert.deepEqual(outlines, cards.slice(1).map(card => ({...card,geometry:shape})));
    assert.deepEqual(s.pinOutlines([{id:"missing:locate",version:0}]),[]);
    assert.throws(() => s.pinOutlines([...cards,cards[0]]), /up to four/);
    assert.equal(s.studyLog({}).total,1);
    assert.equal(s.stats().reviews,0);
  } finally {s.db.close();}
});
test("repeats that come due between check and rating follow the prepared card", () => {
  let reshuffled = 0;
  for (const shuffle of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
    const {store:s, advance} = setup(5);
    try {
      s.setSettings({modes:["identify"], newPerDay:5});
      for (let i = 0; i < 5; i++) {
        const q = s.question({shuffle});
        s.check(q.token, {reveal:true});
        s.review(q.token, 1);
        advance(1000);
      }
      // Two of the five one-minute repeats are due at the check; three more come due before the rating.
      advance(56 * 1000);
      const q = s.question({shuffle});
      const {prepared} = s.check(q.token, {reveal:true}, {previewShuffle:shuffle});
      advance(5 * 1000);
      if (s.queue(shuffle, [s.getCard(q.card.id)]).next.id !== prepared.card.id) reshuffled++;
      const saved = s.advance(q.token, 3, shuffle);
      assert.equal(saved.next.token, prepared.token);
      s.check(saved.next.token, {reveal:true});
      const after = s.advance(saved.next.token, 3, shuffle).next;
      assert.ok(![q.card.id, prepared.card.id].includes(after.card.id));
    } finally {s.db.close();}
  }
  assert.ok(reshuffled > 0, "a live reshuffle would have replaced the prepared card for some order");
});
test("a paused preview is replaced and a lone learning card waits for its real grade", () => {
  const {store:s} = setup(2);
  try {
    s.setSettings({modes:["identify"]});
    const q=s.question(), preview=s.check(q.token,{reveal:true},{previewShuffle:"session"}).prepared;
    s.updateCard(preview.card.id,{suspended:true});
    const next=s.advance(q.token,1,"session").next;
    assert.notEqual(next.token,preview.token);
    assert.equal(next.card.id,q.card.id);
    assert.equal(s.check(next.token,{reveal:true},{previewShuffle:"session"}).prepared,undefined);
  } finally {s.db.close();}
});
test("learning steps, next-day reviews, and daily new limits persist in the queue", () => {
  const { store: s, advance, setTime } = setup(2);
  s.setSettings({ newPerDay: 1, modes: ["locate"] });
  const { q } = answer(s, 3);
  assert.equal(s.getCard(q.card.id).state, 1);
  assert.equal(s.queue().counts.new, 0);
  assert.equal(s.question().card.id, q.card.id);
  advance(10 * 60 * 1000);
  assert.equal(s.queue().counts.learning, 1);
  answer(s, 3);
  assert.equal(s.getCard(q.card.id).state, 2);
  assert.equal(s.stats().today, 2);
  setTime("2026-11-10T04:00:00");
  assert.equal(s.queue().counts.new, 1);
  s.db.close();
});
test("short learning steps can finish immediately without altering stored due dates", () => {
  const { store: s } = setup(1);
  const { q } = answer(s, 1);
  const scheduled = s.getCard(q.card.id);
  assert.ok(scheduled.due > +new Date("2026-11-09T10:00:00"));
  assert.equal(s.question().card.id, q.card.id);
  assert.equal(s.queue().counts.learning, 1);
  assert.deepEqual(
    s.getCard(q.card.id),
    scheduled,
    "Reading an early repeat must not reschedule it.",
  );
  answer(s, 3);
  assert.equal(s.getCard(q.card.id).state, 1);
  assert.equal(s.question().card.id, q.card.id);
  answer(s, 3);
  assert.equal(s.getCard(q.card.id).state, 2);
  assert.equal(
    s.question().card,
    null,
    "Graduated reviews remain scheduled for a later day.",
  );
  assert.equal(s.stats().history[0].introduced, 1);
  assert.equal(s.stats().reviews, 3);
  s.db.close();
});

test("new and due cards take priority over early learning repeats", () => {
  const { store: s, setTime } = setup(3);
  s.setSettings({ modes: ["locate"] });
  const old = answer(s, 4).q.card.id;
  s.updateCard(old, { due: "2026-11-10T10:00:00" });
  setTime("2026-11-10T10:00:00");
  const learning = answer(s, 1).q.card.id;
  assert.equal(s.question().card.state, 0);
  answer(s, 4);
  assert.equal(s.question().card.id, old);
  answer(s, 4);
  assert.equal(s.question().card.id, learning);
  s.db.close();
});

test("daily review limit preserves deferred cards and resets at local 4am", () => {
  const { store: s, setTime } = setup(4);
  assert.equal(s.settings().reviewsPerDay, 150);
  assert.deepEqual(s.settings().kinds, ["country"]);
  s.setSettings({ modes: ["locate"], reviewsPerDay: 2 });
  const old = Array.from({ length: 3 }, () => answer(s, 4).q.card.id);
  for (const id of old) s.updateCard(id, { due: "2026-11-10T10:00:00" });
  s.setSettings({ newPerDay: 1 });
  setTime("2026-11-10T10:00:00");
  assert.equal(s.queue().counts.review, 2);
  assert.equal(s.queue().reviewLimit.deferred, 1);
  assert.equal(answer(s, 4).q.card.state, 0, "New cards still come first.");
  assert.equal(s.queue().reviewLimit.remaining, 2, "New cards use their own limit.");
  answer(s, 4);
  answer(s, 4);
  assert.equal(s.queue().counts.review, 0);
  assert.equal(s.question().card, null);
  assert.equal(s.question().reviewLimit.deferred, 1);
  const deferred = old.find(id => s.getCard(id).due === +new Date("2026-11-10T10:00:00"));
  assert.ok(deferred, "Deferred cards must not be rescheduled.");
  const saved = s.exportData();
  const restored = createStore(":memory:", [], () => new Date("2026-11-11T03:59:59"));
  restored.restore(saved);
  assert.equal(restored.queue().reviewLimit.remaining, 0);
  assert.equal(restored.question().card, null);
  restored.db.close();
  s.undo();
  assert.equal(s.queue().reviewLimit.remaining, 1, "Undo returns the allowance.");
  answer(s, 4);
  setTime("2026-11-11T03:59:59.999");
  assert.equal(s.queue().reviewLimit.remaining, 0);
  setTime("2026-11-11T04:00:00");
  assert.equal(s.queue().reviewLimit.remaining, 2);
  assert.equal(s.queue().counts.review, 1);
  assert.equal(s.queue().next.id, deferred);
  s.db.close();
});

test("a forgotten review can finish relearning after the daily review limit", () => {
  const { store: s, setTime } = setup(2);
  s.setSettings({ modes: ["locate"], reviewsPerDay: 1 });
  const old = Array.from({ length: 2 }, () => answer(s, 4).q.card.id);
  for (const id of old) s.updateCard(id, { due: "2026-11-10T10:00:00" });
  setTime("2026-11-10T10:00:00");
  const missed = answer(s, 1).q.card.id;
  assert.equal(s.queue().reviewLimit.reviewed, 1);
  assert.equal(s.queue().counts.review, 0);
  assert.equal(s.queue().counts.learning, 1);
  assert.equal(s.queue().next.id, missed);
  answer(s, 3);
  assert.equal(s.queue().reviewLimit.reviewed, 1);
  assert.equal(s.question().card, null);
  s.setSettings({ reviewsPerDay: 2 });
  assert.equal(s.queue().counts.review, 1, "Raising the limit releases deferred reviews.");
  const q = s.question();
  s.check(q.token, { reveal: true });
  s.setSettings({ reviewsPerDay: 1 });
  assert.throws(() => s.review(q.token, 3), /Daily review limit/);
  s.db.close();
});

test("older settings and backups default to 200 reviews without changing other settings", () => {
  const { store: s } = setup();
  const legacy = { ...s.settings(), newPerDay: 7 };
  delete legacy.reviewsPerDay;
  s.db.prepare("UPDATE settings SET data=?").run(JSON.stringify(legacy));
  assert.equal(s.settings().reviewsPerDay, 200);
  assert.equal(s.settings().newPerDay, 7);
  const backup = s.exportData();
  delete backup.settings.reviewsPerDay;
  s.restore(backup);
  assert.equal(s.settings().reviewsPerDay, 200);
  assert.equal(s.settings().newPerDay, 7);
  for (const reviewsPerDay of [-1, 1.5, 5001, null])
    assert.throws(() => s.setSettings({ reviewsPerDay }), /Reviews per day/);
  s.db.close();
});

test("early learning is bounded and respects paused cards and filters", () => {
  const { store: s } = setup(1);
  const id = answer(s, 1).q.card.id;
  s.updateCard(id, { due: "2026-11-11T10:00:00" });
  assert.equal(s.question().card, null);
  s.updateCard(id, { due: "2026-11-09T10:10:00", suspended: true });
  assert.equal(s.question().card, null);
  s.updateCard(id, { suspended: false });
  s.setSettings({ kinds: ["water"] });
  assert.equal(s.question().card, null);
  s.setSettings({ kinds: ["country"], newPerDay: 0 });
  assert.equal(s.question().card.id, id);
  s.db.close();
});

test("early repeats stay stable across reads and separate consecutive places", () => {
  const { store: s, advance } = setup();
  s.setSettings({ modes: ["locate"] });
  let previous;
  for (let i = 0; i < 5; i++) previous = answer(s, 1).q.card.id;
  for (let i = 0; i < 12; i++) {
    const q = s.question();
    assert.notEqual(q.card.id, previous);
    assert.equal(s.question().card.id, q.card.id);
    s.check(q.token, { reveal: true });
    s.review(q.token, 1);
    previous = q.card.id;
    advance(1000);
  }
  s.db.close();
});

test("Again schedules a short repeat; reviews still run when new limit is zero", () => {
  const { store: s, advance } = setup();
  const { q } = answer(s, 1);
  s.setSettings({ newPerDay: 0 });
  advance(60 * 1000);
  assert.equal(s.queue().next.id, q.card.id);
  assert.equal(s.queue().counts.learning, 1);
  s.db.close();
});
test("opposite directions are buried for today without suppressing learning repeats", () => {
  const { store: s, advance, setTime } = setup(1);
  const { q } = answer(s, 3);
  assert.equal(s.queue().counts.new, 0);
  advance(600000);
  assert.equal(s.queue().next.id, q.card.id);
  answer(s, 3);
  setTime("2026-11-10T10:00:00");
  assert.equal(s.queue().counts.new, 1);
  s.db.close();
});
test("practice and checks leave progress unchanged; duplicate ratings are idempotent", () => {
  const { store: s } = setup();
  const before = s.exportData();
  const q = s.question({ practice: true, placeId: "alpha", mode: "locate" });
  s.check(q.token, { point: [5, 5] });
  s.review(q.token, 3);
  const afterPractice = s.exportData();
  assert.deepEqual(afterPractice.cards, before.cards);
  assert.deepEqual(afterPractice.reviews, before.reviews);
  assert.equal(afterPractice.studyLog.attempts[0].practice, 1);
  const { q: scheduled } = answer(s);
  s.review(scheduled.token, 4);
  assert.equal(s.stats().reviews, 1);
  s.db.close();
});
test("concurrent questions cannot overwrite newer card state", () => {
  const { store: s } = setup();
  const a = s.question(),
    b = s.question();
  s.check(a.token, { reveal: true });
  s.check(b.token, { reveal: true });
  s.review(a.token, 1);
  assert.throws(() => s.review(b.token, 3), /another session/);
  s.db.close();
});
test("undo restores memory and daily allowance and preserves an audit record", () => {
  const { store: s } = setup();
  const q = s.question();
  const before = s.getCard(q.card.id);
  s.check(q.token, { reveal: true });
  s.review(q.token, 3);
  s.undo();
  const restored = s.getCard(q.card.id);
  assert.deepEqual(restored.memory, before.memory);
  assert.equal(s.stats().today, 0);
  assert.equal(s.history()[0].undone, 1);
  assert.ok(restored.version > before.version);
  s.db.close();
});
test("place edits preserve scheduling, archive is reversible, and pause excludes scheduled study", () => {
  const { store: s } = setup(1);
  const { q } = answer(s, 4);
  const memory = s.getCard(q.card.id).memory;
  s.updatePlace("alpha", { name: "Renamed", aliases: ["Other name"] });
  assert.deepEqual(s.getCard(q.card.id).memory, memory);
  s.updatePlace("alpha", { archived: true });
  assert.equal(s.question().card, null);
  s.updatePlace("alpha", { archived: false });
  s.updateCard("alpha:locate", { suspended: true });
  s.updateCard("alpha:identify", { suspended: true });
  assert.equal(s.queue().next, undefined);
  s.db.close();
});
test("export/restore roundtrips progress and fails atomically for invalid geometry", () => {
  const { store: s } = setup();
  const { q } = answer(s, 3);
  const data = s.exportData();
  const restored = createStore(":memory:");
  restored.restore(data);
  assert.equal(restored.stats().reviews, 1);
  assert.equal(restored.places().length, 5);
  assert.deepEqual(
    restored.getCard(q.card.id).memory,
    s.getCard(q.card.id).memory,
  );
  const bad = structuredClone(data);
  bad.places[0].geometry.coordinates[0][0] = [999, 0];
  assert.throws(() => restored.restore(bad));
  assert.equal(restored.stats().reviews, 1);
  s.db.close();
  restored.db.close();
});
test("SQLite survives restart, and a restore is not overwritten by seed data", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-test-")),
    file = path.join(dir, "test.sqlite");
  try {
    let s = createStore(file, seed);
    answer(s, 3);
    s.setSettings({ newPerDay: 8 });
    const nextId = s.question().card.id;
    s.db.close();
    s = createStore(file, seed);
    assert.equal(s.stats().reviews, 1);
    assert.equal(s.settings().newPerDay, 8);
    assert.equal(
      s.question().card.id,
      nextId,
      "Refreshing/restarting preserves the next shuffled new card.",
    );
    const data = s.exportData();
    data.places = [];
    data.cards = [];
    data.reviews = [];
    data.studyLog = { attempts: [], checks: [] };
    s.restore(data);
    s.db.close();
    s = createStore(file, seed);
    assert.equal(s.places().length, 0);
    s.db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("regions are opt-in and retain progress when toggled", () => {
  const s = createStore(":memory:", [{ ...seed[0], kind: "region" }]);
  assert.equal(s.question().card,null);
  s.setSettings({kinds:["region"]});
  const q = s.question();
  assert.ok(q.card);
  s.check(q.token, { reveal: true });
  s.review(q.token, 4);
  assert.equal(s.getCard(q.card.id).reps, 1);
  s.setSettings({ kinds: ["country"], burySiblings: false });
  assert.equal(s.question().card, null);
  s.setSettings({ kinds: ["region"] });
  assert.ok(
    s.question().card,
    "Re-enabling regions includes the reverse card.",
  );
  s.db.close();
});

test("filters, validation, and custom point locations work through the store", () => {
  const { store: s } = setup();
  assert.throws(() => s.setSettings({ modes: [] }));
  assert.throws(() => s.setSettings({ retention: 1 }));
  assert.throws(() => s.setSettings({ newPerDay: -1 }));
  s.setSettings({ regions: ["Elsewhere"] });
  assert.equal(s.question().card, null);
  const p = s.createPlace({
    id: "baikal",
    name: "Lake Baikal",
    kind: "water",
    geometry: { type: "Point", coordinates: [108, 53.5] },
  });
  assert.equal(p.approximate, true);
  assert.equal(s.cards().filter((c) => c.place_id === p.id).length, 2);
  assert.equal(checkAnswer(p, "locate", { point: [100, 50] }).correct, null);
  s.db.close();
});
test("typing accepts case/accents/aliases but does not accept a different place", () => {
  const p = { ...seed[0], name: "Curaçao", aliases: ["Curacao"] };
  assert.equal(checkAnswer(p, "identify", { text: "CURACAO" }).correct, true);
  assert.equal(checkAnswer(p, "identify", { text: "Cuba" }).correct, false);
  assert.equal(checkAnswer(p, "locate", { point: [5, 5] }).correct, true);
  assert.equal(checkAnswer(p, "locate", { point: [15, 5] }).correct, false);
  assert.throws(() =>
    validateGeometry({
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [1, 0],
          [1, 1],
        ],
      ],
    }),
  );
});
test("typed place names accept an ampersand for and", () => {
  const kitts = atlas.find(place => place.id === "saint-kitts-and-nevis");
  assert.equal(checkAnswer(kitts, "identify", {text:"Saint Kitts & Nevis"}).correct, true);
  assert.equal(checkAnswer(kitts, "identify", {text:"Saint Kitts & Tobago"}).correct, false);
  const trinidad = atlas.find(place => place.id === "trinidad-and-tobago");
  assert.equal(checkAnswer(trinidad, "identify", {text:"Trinidad&Tobago"}).correct, true);
});
test("regional spellings match in typed names, aliases and geography terms", () => {
  const place = { ...seed[0], name: "Grey Harbour", aliases: ["Centre Island"] };
  for (const text of ["Gray Harbor", "Grey Harbor", "Center Island"])
    assert.equal(checkAnswer(place, "identify", {text}).correct, true, text);
  assert.equal(checkAnswer({...place, name:"Gray Harbor"}, "outline", {text:"Grey Harbour"}).correct, true);
  assert.equal(checkAnswer({...place, kind:"lake", name:"Lake Gray"}, "identify", {text:"Grey Lake"}).correct, true);
  assert.equal(checkAnswer({...place, name:"Greyton"}, "identify", {text:"Grayton"}).correct, false);
  assert.equal(checkAnswer({...place, name:"Savannah"}, "identify", {text:"Savanna"}).correct, false);
  for (const [name,text] of [["dyke","dike"],["savanna","savannah"],["fjord","fiord"],["veld","veldt"]])
    assert.equal(checkAnswer({...place, kind:"vocabulary", name}, "term", {text}).correct, true, text);
});
test("study identifies a close spelling and distinguishes a different known place", t => {
  const places = atlas.filter(p => ["caribbean-sea","iran","iraq"].includes(p.id));
  const store = createStore(":memory:", places);
  t.after(() => store.db.close());
  function check(placeId, answer) {
    const q = store.question({practice:true, placeId, mode:"identify"});
    return store.check(q.token, answer);
  }
  const close = check("caribbean-sea",{text:"Caribbaean Sea"});
  assert.equal(close.correct,false);
  assert.equal(close.spellingHint,true);
  assert.equal(close.place.name,"Caribbean Sea");
  assert.equal(check("caribbean-sea",{text:"Caribbean Sea"}).correct,true);
  assert.equal(check("caribbean-sea",{reveal:true}).spellingHint,undefined);
  const other = check("iran",{text:"Iraq"});
  assert.equal(other.correct,false);
  assert.equal(other.spellingHint,undefined);
});
test("the article in the two Congo republic names is optional", () => {
  const republic = atlas.find(p => p.id === "republic-of-the-congo");
  const democratic = atlas.find(p => p.id === "democratic-republic-of-the-congo");
  for (const [place, other, answer] of [
    [republic, democratic, "The Republic of Congo"],
    [democratic, republic, "Democratic Republic of Congo"],
  ]) {
    assert.equal(checkAnswer(place, "identify", {text:answer}).correct, true);
    assert.equal(checkAnswer(other, "identify", {text:answer}).correct, false);
    assert.equal(checkAnswer(place, "identify", {text:"Congo"}).correct, false);
  }
});
test("available new cards come before the shuffled due reviews", () => {
  const { store: s, setTime } = setup();
  s.setSettings({ modes: ["locate"], burySiblings: false });
  for (let i = 0; i < 4; i++) answer(s, 4);
  const studied = s.cards().filter((c) => c.reps > 0);
  for (const c of studied) s.updateCard(c.id, { due: "2026-11-10T10:00:00" });
  s.updateCard(studied[1].id, { due: "2026-11-09T10:00:00" });
  setTime("2026-11-11T10:00:00");
  assert.equal(s.queue().next.state, 0);
  answer(s, 4);
  const nextDue = s.queue().next.id;
  assert.ok(studied.some((c) => c.id === nextDue));
  assert.equal(
    s.queue().next.id,
    nextDue,
    "Queue reads preserve the daily shuffled order.",
  );
  assert.equal(s.queue().next.state, 2);
  s.db.close();
});

test("new cards precede due learning repeats until the daily allowance is used", () => {
  const { store: s, advance } = setup();
  const { q } = answer(s, 1);
  advance(60000);
  assert.equal(s.queue().counts.learning, 1);
  assert.equal(s.question().card.state, 0);
  s.setSettings({ newPerDay: 1 });
  assert.equal(s.queue().counts.new, 0);
  assert.equal(s.question().card.id, q.card.id);
  s.db.close();
});

test("new cards mix directions independently of names, without long one-way runs", () => {
  const sameInitial = Array.from({ length: 30 }, (_, i) => ({
    ...seed[0],
    id: `alpha-${i}`,
    name: `alpha-${i}`,
  }));
  const s = createStore(
    ":memory:",
    sameInitial,
    () => new Date("2026-11-09T10:00:00"),
  );
  const directions = [],
    seen = new Set();
  for (let i = 0; i < 15; i++) {
    const q = s.question();
    assert.equal(
      q.card.id,
      s.question().card.id,
      "Queue reads must not reshuffle the current card.",
    );
    assert.equal(q.card.state, 0);
    const place = q.card.id.split(":")[0];
    assert.ok(!seen.has(place));
    seen.add(place);
    directions.push(q.card.mode);
    if (i >= 2)
      assert.ok(
        !(
          directions[i] === directions[i - 1] &&
          directions[i] === directions[i - 2]
        ),
        "Mix directions when both are available.",
      );
    s.check(q.token, { reveal: true });
    s.review(q.token, 4);
  }
  assert.equal(new Set(directions).size, 2);
  assert.equal(s.queue().counts.new, 0);
  assert.equal(s.question().card, null);
  s.db.close();
});

test("direction mixing respects a single enabled mode", () => {
  const { store: s } = setup();
  s.setSettings({ modes: ["identify"] });
  for (let i = 0; i < 5; i++)
    assert.equal(answer(s, 4).q.card.mode, "identify");
  assert.equal(s.question().card, null);
  s.db.close();
});

test("due reviews also mix directions, while respecting which cards are due", () => {
  const { store: s, setTime } = setup();
  s.setSettings({ newPerDay: 20, burySiblings: false });
  for (let i = 0; i < 10; i++) answer(s, 4);
  const dueCards = s.cards();
  for (const c of dueCards) s.updateCard(c.id, { due: "2026-11-10T10:00:00" });
  setTime("2026-11-11T10:00:00");
  const first = s.question({shuffle: "first-page"}).card.id;
  assert.equal(s.question({shuffle: "first-page"}).card.id, first);
  assert.ok(Array.from({length: 32}, (_, i) => s.question({shuffle: String(i)}).card.id).some(id => id !== first));
  const remaining = new Map(dueCards.map((c) => [c.id, c.mode])),
    modes = [];
  for (let i = 0; i < 10; i++) {
    const q = s.question();
    assert.equal(q.card.state, 2);
    assert.ok(remaining.has(q.card.id));
    const last = modes.slice(-2);
    if (
      last.length === 2 &&
      last[0] === last[1] &&
      [...remaining.values()].some((mode) => mode !== last[0])
    )
      assert.notEqual(q.card.mode, last[0]);
    remaining.delete(q.card.id);
    modes.push(q.card.mode);
    s.check(q.token, { reveal: true });
    s.review(q.token, 4);
  }
  assert.equal(s.question().card, null);
  assert.equal(new Set(modes).size, 2);
  s.db.close();
});

const atlas = JSON.parse(
  readFileSync(new URL("../data/places.json", import.meta.url)),
);
test("all bundled places have usable geometry and unique independent IDs", () => {
  assert.equal(atlas.length, 321);
  assert.equal(new Set(atlas.map((p) => p.id)).size, atlas.length);
  for (const p of atlas) validateGeometry(p.geometry);
  assert.deepEqual(atlas.filter(p => p.approximate).map(p => p.id), ["bering-strait"]);
});
test("Celtic Sea grades the sea area, excluding land and adjoining waters", () => {
  const sea = atlas.find(p => p.id === "celtic-sea");
  for (const point of [[-7.5,50], [-10.8,50.4], [-7,48.25]])
    assert.equal(checkAnswer(sea, "locate", {point}).correct, true, String(point));
  for (const point of [
    [-8.47,51.90], [-5.07,50.27], [-4.49,48.39], // Cork, Truro, Brest
    [-5.086,48.464], // Ushant, an island inside the sea
    [-5,53.35], [-3.6,51.2], [-2.2,49.7], [-5,46], // Irish Sea, Bristol Channel, English Channel, Biscay
  ]) assert.equal(checkAnswer(sea, "locate", {point}).correct, false, String(point));
});
test("an original Celtic Sea marker upgrades without losing study history or personal edits", () => {
  const ref = atlas.find(p => p.id === "celtic-sea");
  const db = createStore(":memory:", [ref]);
  try {
    db.setSettings({kinds:["water"]});
    const marker = {type:"Point", coordinates:[-7.5,50]};
    db.updatePlace(ref.id, {geometry:marker, approximate:true, source:"Approximate study location (self-graded)", info:"My note"});
    const {q} = answer(db);
    // A backup made before the repair step, which still holds the marker.
    const previous = {...db.exportData(), schemaVersion:14};
    db.restore(previous);
    assert.deepEqual(db.place(ref.id).geometry, ref.geometry);
    assert.equal(db.place(ref.id).info, "My note");
    assert.equal(db.stats().reviews, 1);
    assert.deepEqual(db.getCard(q.card.id).memory, previous.cards.find(c => c.id === q.card.id).memory);
    previous.places[0].geometry = {type:"Point", coordinates:[-8,50]};
    db.restore(previous);
    assert.deepEqual(db.place(ref.id).geometry, previous.places[0].geometry);
  } finally { db.db.close(); }
});
test("Oceania covers its land and intervening ocean on both sides of the date line", () => {
  const p = atlas.find((p) => p.id === "oceania");
  assert.equal(p.geometry.type, "MultiPolygon");
  assert.equal(p.approximate, false);
  for (const [point, expected] of [
    [[134, -25], true], // Australia
    [[115.86, -31.95], true], // Perth
    [[147.33, -42.88], true], // Tasmania
    [[174.78, -41.29], true], // Wellington
    [[168.35, -46.41], true], // Southern New Zealand
    [[162, -32.5], true], // Tasman Sea, east of Australia
    [[147.18, -9.48], true], // Papua New Guinea
    [[171.38, 7.09], true], // Marshall Islands
    [[-157.86, 21.31], true], // Hawaii
    [[-149.56, -17.55], true], // Tahiti
    [[-109.35, -27.12], true], // Easter Island
    [[179.9, -20], true], [[-179.9, -20], true], // Date-line seam
    [[106.85, -6.2], false], // Jakarta
    [[120.98, 14.6], false], // Manila
    [[139.69, 35.68], false], // Tokyo
    [[-70.67, -33.45], false], // Chile
    [[0, 0], false], // No accidental polygon across the rest of the world
    [[125.5, -9], false], [[121.5, -8.6], false], // Timor, Flores
    [[128, 1], false], [[129.5, -3.1], false], [[131.3, -7.6], false], // Halmahera, Seram, Tanimbar
    [[-177.37, 28.2], true], [[166.1, -50.7], true], [[158.9, -54.6], true], // Midway, Auckland Islands, Macquarie
  ]) assert.equal(checkAnswer(p, "locate", { point }).correct, expected, point.join(","));
});
test("Pacific regions cover their own islands and meet halfway between neighbours", () => {
  const regions = ["melanesia", "micronesia", "polynesia"].map(id => atlas.find(p => p.id === id));
  for (const [point, expected] of [
    [[147.18, -9.48], "melanesia"], [[140.7, -2.5], "melanesia"], [[134.4, -6.2], "melanesia"], // Port Moresby, Jayapura, Aru
    [[142.22, -10.58], "melanesia"], [[178.44, -18.14], "melanesia"], [[-178.8, -18], "melanesia"], // Torres Strait, Suva, Lau
    [[177.07, -12.5], "melanesia"], [[166.44, -22.27], "melanesia"], // Rotuma, Nouméa
    [[134.48, 7.34], "micronesia"], [[144.79, 13.44], "micronesia"], [[173, 1.45], "micronesia"], // Palau, Guam, Tarawa
    [[166.93, -0.53], "micronesia"], [[166.63, 19.3], "micronesia"], // Nauru, Wake
    [[-157.86, 21.31], "polynesia"], [[-178.3, 28.4], "polynesia"], [[-149.56, -17.55], "polynesia"], // Honolulu, Kure, Tahiti
    [[174.78, -41.29], "polynesia"], [[169.15, -52.55], "polynesia"], [[-176.5, -44], "polynesia"], // Wellington, Campbell, Chatham
    [[179.2, -8.52], "polynesia"], [[-176.2, -13.3], "polynesia"], [[-157.4, 1.87], "polynesia"], // Funafuti, Wallis, Kiritimati
    [[-109.37, -27.12], "polynesia"], [[-105.36, -26.47], "polynesia"], // Easter Island, Sala y Gómez
    [[128, 1], null], [[129.5, -3.1], null], [[132.7, -5.6], null], [[125.5, -9], null], // Halmahera, Seram, Kai, Timor
    [[167.95, -29.03], null], [[151.2, -33.87], null], [[-109.21, 10.3], null], // Norfolk, Sydney, Clipperton
  ]) {
    const found = regions.filter(p => checkAnswer(p, "locate", {point}).correct).map(p => p.id);
    assert.deepEqual(found, expected ? [expected] : [], point.join(","));
  }
});
test("continents cover their islands and Central America, and Scandinavia is Denmark, Norway, and Sweden", () => {
  const places = ["europe", "asia", "africa", "north-america", "south-america", "scandinavia"].map(id => atlas.find(p => p.id === id));
  for (const [point, expected] of [
    [[-0.13, 51.51], ["europe"]], [[-7.94, 53.42], ["europe"]], [[-19, 64.7], ["europe"]], // London, Athlone, inland Iceland
    [[16, 78.6], ["europe"]], [[-25.5, 37.78], ["europe"]], [[55, 73.5], ["europe"]], // Spitsbergen, São Miguel, Novaya Zemlya
    [[12.08, 55.64], ["europe", "scandinavia"]], [[10.75, 59.91], ["europe", "scandinavia"]], [[17.64, 59.86], ["europe", "scandinavia"]], // Roskilde, Oslo, Uppsala
    [[25.73, 66.5], ["europe"]], [[23.76, 61.5], ["europe"]], // Rovaniemi and Tampere lie outside Scandinavia
    [[107.6, -6.9], ["asia"]], [[121, 15.5], ["asia"]], [[80.63, 7.29], ["asia"]], // Bandung, Luzon, Kandy
    [[142.73, 46.96], ["asia"]], [[125.9, -8.8], ["asia"]], [[33.36, 35.17], ["asia"]], // Sakhalin, Timor-Leste, Nicosia
    [[47.52, -18.91], ["africa"]], [[-15.6, 27.95], ["africa"]], [[-23.6, 15.05], ["africa"]], // Antananarivo, Gran Canaria, Santiago (Cape Verde)
    [[-90.51, 14.63], ["north-america"]], [[-80.4, 8.4], ["north-america"]], [[-79, 22], ["north-america"]], // Guatemala City, Panama, Cuba
    [[-89.62, 20.97], ["north-america"]], [[-92.6, 16.7], ["north-america"]], [[-49.5, -1], ["south-america"]], // Mérida, Chiapas, Marajó
    [[-77.3, 18.15], ["north-america"]], [[-61.3, 10.45], ["north-america"]], [[-166.6, 53.85], ["north-america"]], // Jamaica, Trinidad, Unalaska
    [[-58.8, -51.7], ["south-america"]], [[-91.1, -0.8], ["south-america"]], // East Falkland, Isabela (Galápagos)
    [[147.18, -9.48], []], [[140.7, -2.5], []], [[-157.86, 21.31], []], // Port Moresby, Jayapura, and Honolulu stay in Oceania
  ]) {
    const found = places.filter(p => checkAnswer(p, "locate", {point}).correct).map(p => p.id);
    assert.deepEqual(found, expected, point.join(","));
  }
});
test("Denmark Strait covers the water between the IHO limit and Bjargtangar", () => {
  const strait = atlas.find(p => p.id === "denmark-strait");
  for (const [point, expected] of [
    [[-27, 67], true], [[-25.5, 66.6], true], [[-31.5, 67.9], true], // Mid-strait and both sides
    [[-27, 68.3], false], // Greenland Sea, north of Straumnes to Cape Nansen
    [[-28, 65.5], false], // Irminger Sea, south of the Bjargtangar line
    [[-22.5, 66.2], false], [[-30, 69.5], false], // Iceland and Greenland
  ]) assert.equal(checkAnswer(strait, "locate", {point}).correct, expected, point.join(","));
});
test("Balkan Peninsula is a regional outline and accepts its common name", () => {
  const p = atlas.find((p) => p.id === "balkan-peninsula");
  assert.equal(p.geometry.type, "MultiPolygon");
  assert.equal(p.approximate, false);
  assert.equal(p.small, false);
  assert.equal(checkAnswer(p, "identify", { text: "Balkans" }).correct, true);
  assert.equal(checkAnswer(p, "identify", { text: "Bulgaria" }).correct, false);
  for (const [point, expected] of [
    [[23.32, 42.7], true], // Sofia
    [[20.46, 44.7], true], // Serbia, south of Belgrade
    [[19.82, 41.33], true], // Tirana
    [[23.73, 37.98], true], // Athens
    [[26.55, 41.67], true], // Edirne, European Turkey
    [[26.1, 44.43], false], // Bucharest, north of the Danube
    [[32.85, 39.93], false], // Ankara, outside the peninsula
    [[12.5, 41.9], false], // Rome
  ]) assert.equal(checkAnswer(p, "locate", { point }).correct, expected, point.join(","));
});
test("representative map matches include constituent countries, territories, islands, water, and the date line", () => {
  const samples = [
    ["England", [-1, 52], true],
    ["England", [-4, 57], false],
    ["United Kingdom", [-4, 57], true],
    ["Serbia", [19.83, 45.27], true],
    ["Belgium", [4.35, 50.85], true],
    ["Bosnia and Herzegovina", [17.19, 44.77], true],
    ["Bali", [115.2, -8.4], true],
    ["Java", [110, -7], true],
    ["Hispaniola", [-72.34, 18.55], true], // Port-au-Prince, Haiti
    ["Hispaniola", [-69.92, 18.49], true], // Santo Domingo, Dominican Republic
    ["Hispaniola", [-72.81, 20.06], false], // Tortuga, offshore Haiti
    ["Hispaniola", [-68.70, 18.15], false], // Saona, offshore Dominican Republic
    ["French Guiana", [-53, 4], true],
    ["Mediterranean Sea", [12, 35], true],
    ["Mediterranean Sea", [12.5, 41.9], false],
    ["Pacific Ocean", [-150, 0], true],
    ["Pacific Ocean", [160, 0], true],
    ["North America", [-100, 40], true],
  ];
  for (const [name, point, expected] of samples)
    assert.equal(
      checkAnswer(
        atlas.find((p) => p.name === name),
        "locate",
        { point },
      ).correct,
      expected,
      name,
    );
});

test("an open question survives restarts before and after checking and rating", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-resume-"));
  const file = path.join(dir, "test.sqlite");
  let store = createStore(file, seed);
  try {
    const { token } = store.question();
    store.db.close();
    store = createStore(file);
    store.check(token, { reveal: true });
    store.db.close();
    store = createStore(file);
    const saved = store.review(token, 1);
    store.db.close();
    store = createStore(file);
    assert.deepEqual(store.review(token, 1).card, saved.card);
    assert.equal(store.stats().reviews, 1);
  } finally {
    store.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("optional directions are isolated by deck and round-trip with ratings", () => {
  const store = createStore(":memory:", atlas.filter(p => p.id === "france"));
  assert.equal(store.cards().length, 2);
  for (const mode of ["capital","fromCapital","flag","fromFlag"]) {
    const flags = ["flag","fromFlag"].includes(mode);
    store.setSettings({modes:[mode], activeDeck:flags ? "flags" : "capitals", burySiblings:false});
    const q = store.question();
    assert.equal(q.card.mode,mode);
    const text = mode === "capital" ? "Paris" : "France";
    assert.ok(store.check(q.token,{text:mode === "flag" ? "france" : text}).correct);
    store.review(q.token,4);
  }
  const copy = createStore(":memory:");
  copy.restore(store.exportData());
  assert.equal(copy.history().length,4);
  assert.equal(copy.cards().length,6);
  copy.db.close();
  store.db.close();
});

test("capitals use their own daily allowance and keep their schedule when disabled", () => {
  const store = createStore(":memory:", atlas.filter(p => p.id === "france"));
  try {
    const modes = ["locate", "capital"];
    store.setSettings({modes, newPerDay:1});
    const map = store.question();
    assert.equal(map.card.mode, "locate");
    store.check(map.token, {reveal:true});
    store.review(map.token, 4);
    store.setSettings({activeDeck:"capitals", kinds:["water"]});
    const capital = store.question();
    assert.equal(capital.card.mode, "capital");
    assert.ok(store.check(capital.token, {text:"Paris"}).correct);
    store.review(capital.token, 4);
    const memory = store.getCard(capital.card.id).memory;
    assert.equal(store.setSettings({modes:["locate"]}).activeDeck, "geography");
    store.setSettings({modes, activeDeck:"capitals"});
    assert.deepEqual(store.getCard(capital.card.id).memory, memory);
    assert.equal(store.queue().counts.new, 0);
  } finally { store.db.close(); }
});

test("rivers opt in to traced and named cards and preserve submitted paths", () => {
  const s = createStore(":memory:", seed);
  assert.ok(!s.settings().kinds.includes("river"));
  s.setSettings({kinds:["river"],modes:["locate"]});
  const q = s.question();
  assert.ok(q.card.trace);
  const path = [[8,48],[14,47],[25,45]];
  assert.equal(s.check(q.token,{path}).correct,null);
  s.review(q.token,3);
  const backup = s.exportData();
  assert.deepEqual(JSON.parse(backup.studyLog.checks[0].answer),{path});
  s.restore(backup);
  s.setSettings({kinds:["range"],modes:["identify"]});
  assert.ok(["Polygon","MultiPolygon"].includes(s.question().card.geometry.type));
  s.db.close();
});

test("city packs switch countries without losing city progress", () => {
  const s = createStore(":memory:", []);
  assert.equal(s.settings().cityCountry,"");
  s.setSettings({cityCountry:"NZ",modes:["locate"]});
  const q = s.question(), place = s.place(q.card.id.split(":")[0]);
  assert.equal(place.countryCode,"NZ");
  assert.equal(s.check(q.token,{point:place.center}).correct,true);
  s.review(q.token,4);
  s.setSettings({cityCountry:"DE"});
  assert.equal(s.place(s.question().card.id.split(":")[0]).countryCode,"DE");
  s.setSettings({cityCountry:""});
  assert.equal(s.question().card,null);
  s.restore(s.exportData());
  assert.equal(s.getCard(q.card.id).reps,1);
  s.db.close();
});

test("unseen counts selected directions after the daily allowance is exhausted", () => {
  const {store} = setup(2);
  try {
    store.setSettings({newPerDay:1, burySiblings:true});
    assert.deepEqual(store.stats().studyPool, {places:2, cards:4, unseen:4, byKind:[{kind:"country", cards:4, unseen:4}]});
    const q = store.question();
    store.check(q.token, {reveal:true}, {previewShuffle:"test"});
    assert.equal(store.stats().studyPool.unseen, 4);
    store.review(q.token, 1);
    const stats = store.stats();
    assert.equal(stats.counts.new, 0);
    assert.deepEqual(stats.studyPool, {places:2, cards:4, unseen:3, byKind:[{kind:"country", cards:4, unseen:3}]});
    store.setSettings({modes:[q.card.mode]});
    assert.deepEqual(store.stats().studyPool, {places:2, cards:2, unseen:1, byKind:[{kind:"country", cards:2, unseen:1}]});
    const other = store.cards().find(c => c.mode === q.card.mode && c.id !== q.card.id);
    store.updateCard(other.id, {suspended:true});
    assert.deepEqual(store.stats().studyPool, {places:1, cards:1, unseen:0, byKind:[{kind:"country", cards:1, unseen:0}]});
    store.undo();
    assert.equal(store.stats().studyPool.unseen, 1);
  } finally {
    store.db.close();
  }
});

test("multiple city countries share the geography queue and round-trip through backups", () => {
  const s = createStore(":memory:", []);
  try {
    const activeCities = () => s.editorial.list().filter(p => p.studying && p.id.startsWith("city-"));
    assert.deepEqual(s.settings().cityCountries, []);
    s.setSettings({cityCountries:["NZ","DE","NZ"]});
    assert.deepEqual(s.settings().cityCountries, ["NZ","DE"]);
    assert.equal(s.settings().cityCountry, "NZ");
    assert.equal(activeCities().length, 20);
    assert.deepEqual(new Set(activeCities().map(p => s.place(p.id).countryCode)), new Set(["NZ","DE"]));
    assert.equal(s.cards().length, 40);
    assert.throws(() => s.setSettings({cityCountries:["NZ","XX"]}), /country codes/);
    s.restore(s.exportData());
    assert.equal(activeCities().length, 20);
    s.setSettings({cityCountries:["DE"]});
    assert.equal(activeCities().length, 10);
    assert.deepEqual(s.stats().studyPool, {places:10, cards:20, unseen:20, byKind:[{kind:"city", cards:20, unseen:20}]});
    assert.ok(activeCities().every(p => s.place(p.id).countryCode === "DE"));
    const legacy = s.exportData();
    delete legacy.settings.cityCountries;
    s.restore(legacy);
    assert.deepEqual(s.settings().cityCountries, ["DE"]);
    s.setSettings({cityCountries:[]});
    assert.equal(s.question().card, null);
    assert.deepEqual(s.stats().studyPool, {places:0, cards:0, unseen:0, byKind:[]});
    assert.equal(s.cards().length, 40);
  } finally {
    s.db.close();
  }
});

test("desert cards check interior pins and keep their schedule when switched off", () => {
  const store = createStore(":memory:", []);
  try {
    store.setSettings({ kinds: ["desert"], modes: ["locate"] });
    const desert = store.place("desert-sahara");
    const { token } = store.question({ practice: true, placeId: desert.id, mode: "locate" });
    assert.equal(store.check(token, { point: [10, 23] }).correct, true);
    assert.equal(store.check(token, { point: [2, 49] }).correct, false);

    const scheduled = store.question();
    store.check(scheduled.token, { reveal: true });
    store.review(scheduled.token, 3);
    const card = store.getCard(scheduled.card.id);
    store.setSettings({ kinds: ["country"] });
    assert.equal(store.question().card, null);
    store.setSettings({ kinds: ["desert"] });
    assert.deepEqual(store.getCard(card.id), card);
    assert.equal(store.cards().length, 2 * store.places().length);
  } finally {
    store.db.close();
  }
});

test("enabling inland lakes adds both directions, matches the atlas and preserves existing reviews", () => {
  const store = createStore(":memory:", atlas);
  try {
    const original = store.question();
    store.check(original.token, { reveal: true });
    store.review(original.token, 3);
    const reviewed = store.getCard(original.card.id);
    const initialCount = store.cards().length;
    assert.ok(!store.settings().kinds.includes("lake"));
    store.setSettings({ kinds: ["lake"] });
    const lakes = store.places().filter(p => p.kind === "lake");
    assert.equal(lakes.length, 515);
    assert.equal(store.cards().length, initialCount + 2 * 511);
    assert.deepEqual(store.getCard(reviewed.id), reviewed);
    const world = JSON.parse(readFileSync(new URL("../public/data/world.json", import.meta.url)));
    const polygons = new Set(world.lakes.flatMap(b => b.geometry.coordinates.map(p => JSON.stringify(p))));
    for (const lake of lakes.filter(p => p.id.startsWith("lake-"))) {
      validateGeometry(lake.geometry);
      assert.ok(lake.geometry.coordinates.every(p => polygons.has(JSON.stringify(p))), lake.name);
      for (const mode of ["locate", "identify"]) assert.ok(store.getCard(lake.id + ":" + mode));
    }
    for (const name of ["Dead Sea", "Sea of Galilee", "Aral Sea", "Caspian Sea"])
      assert.equal(store.places().filter(p => p.name === name).length, 1);
    const taupo = lakes.find(p => p.name === "Lake Taupo");
    assert.equal(taupo.region, "Oceania");
    for (const text of ["Lake Taupō", "Taupo"])
      assert.equal(checkAnswer(taupo, "identify", { text }).correct, true);
    const baikal = lakes.find(p => p.name === "Lake Baikal");
    assert.equal(checkAnswer(baikal, "identify", { text: "Baikal" }).correct, true);
    assert.equal(checkAnswer(baikal, "locate", { point: [108, 53.5] }).correct, true);
    assert.equal(checkAnswer(baikal, "locate", { point: [0, 0] }).correct, false);
    const lakeCard = store.question();
    assert.equal(lakeCard.card.kind, "lake");
    store.check(lakeCard.token, { reveal: true });
    store.review(lakeCard.token, 3);
    const saved = store.getCard(lakeCard.card.id);
    store.setSettings({ kinds: ["country"] });
    store.setSettings({ kinds: ["lake"] });
    assert.deepEqual(store.getCard(saved.id), saved);
    store.restore(store.exportData());
    assert.deepEqual(store.getCard(saved.id).memory, saved.memory);
  } finally {
    store.db.close();
  }
});

test("approved place facts appear only after correct checks", () => {
  const place = atlas.find(p => p.id === "black-sea");
  const facts = JSON.parse(readFileSync(new URL("../data/approved-facts.json", import.meta.url)));
  const fact = facts[place.id];
  const store = createStore(":memory:", [place]);
  try {
    const q = store.question({practice:true, placeId:place.id, mode:"identify"});
    assert.equal(q.card.placeFact, undefined);
    for (const answer of [{text:"Baltic Sea"}, {reveal:true}]) assert.equal(store.check(q.token, answer).placeFact, undefined);
    assert.deepEqual(store.check(q.token, {text:"Black Sea"}).placeFact, fact);
  } finally {
    store.db.close();
  }
});

test("an upgrade and a restored older backup get the same repairs, and edited entries stay as they are", () => {
  const legacyNote = "A Greek trading ship survived intact more than two kilometres beneath the Black Sea. The deep water lacks oxygen, allowing even ancient wood to survive.";
  const celtic = atlas.find(p => p.id === "celtic-sea"), marker = {type:"Point", coordinates:[-7.5, 50]};
  const old = {
    "black-sea": {...atlas.find(p => p.id === "black-sea"), info:"Personal note. " + legacyNote},
    "celtic-sea": {...celtic, geometry:marker, approximate:true, source:"Approximate study location (self-graded)"},
    "aral-sea": {...atlas.find(p => p.id === "aral-sea"), kind:"water"},
    "vocab-old": {id:"vocab-old", name:"Old", kind:"vocabulary", region:"Words", info:"A word.", aliases:[], tags:[],
      geometry:null, center:null, source:"Migs Geo vocabulary"},
  };
  const edited = {...atlas.find(p => p.id === "gulf-of-california"), info:"My own note."};
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-repairs-"));
  const read = (s, id) => JSON.parse(s.db.prepare("SELECT data FROM places WHERE id=?").get(id).data);
  // An upgrade from schema 14 runs step 15 only. A restore of a schema 5 backup runs every repair step.
  const expectRepaired = (s, everyStep) => {
    assert.equal(read(s, "black-sea").info, "Personal note.");
    assert.deepEqual(read(s, "celtic-sea").geometry, celtic.geometry);
    assert.equal(read(s, "celtic-sea").approximate, false);
    assert.equal(read(s, "aral-sea").kind, everyStep ? "lake" : "water");
    assert.equal(read(s, "vocab-old").source, "bunnygeo vocabulary");
    assert.equal(read(s, "gulf-of-california").info, "My own note.");
    assert.deepEqual(JSON.parse(s.db.prepare("SELECT data FROM settings").get().data).cityCountries, ["FR"]);
  };
  try {
    const file = path.join(dir, "collection.sqlite");
    let s = createStore(file, [...Object.values(old), edited]);
    const card = s.db.prepare("SELECT version FROM cards WHERE place_id='celtic-sea' LIMIT 1").get().version;
    // Write the entries and settings as an older version stored them, at schema 14.
    for (const p of Object.values(old)) s.db.prepare("UPDATE places SET data=? WHERE id=?").run(JSON.stringify(p), p.id);
    const settings = JSON.parse(s.db.prepare("SELECT data FROM settings").get().data);
    delete settings.cityCountries;
    s.db.prepare("UPDATE settings SET data=?").run(JSON.stringify({...settings, cityCountry:"FR"}));
    const backup = {...s.exportData(), schemaVersion:5, settings:{...settings, cityCountry:"FR"}};
    s.db.exec("PRAGMA user_version=14");
    s.db.close();
    s = createStore(file);
    expectRepaired(s, false);
    assert.equal(s.db.prepare("SELECT version FROM cards WHERE place_id='celtic-sea' LIMIT 1").get().version, card + 1);
    assert.deepEqual(s.settings().cityCountries, ["FR"]);
    s.db.close();
    const restored = createStore(":memory:");
    restored.restore(backup);
    expectRepaired(restored, true);
    restored.db.close();
    // A backup from after step 6 keeps a lake that was set back to water on purpose.
    const recent = createStore(":memory:");
    recent.restore({...backup, schemaVersion:14});
    assert.equal(read(recent, "aral-sea").kind, "water");
    assert.equal(read(recent, "black-sea").info, "Personal note.");
    recent.db.close();
  } finally {
    rmSync(dir, {recursive:true, force:true});
  }
});

test("lake names accept the geographic term on either end", () => {
  const lake = {name:"Lake Hammar",kind:"lake",aliases:[]};
  for (const text of ["Hammar Lake","The lake Hammar","Hammar"])
    assert.equal(checkAnswer(lake,"identify",{text}).correct,true);
  assert.equal(checkAnswer({...lake,name:"Hammar Lake"},"identify",{text:"Lake Hammar"}).correct,true);
  for (const text of ["Lake Hammer","Lake","Lake Huron"])
    assert.equal(checkAnswer(lake,"identify",{text}).correct,false);
});

test("fact drafts, follow-ups and publication are independent of schedules", () => {
  const s=createStore(":memory:",atlas);
  try {
    const review=s.editorial, item=review.list().find(p=>p.id==="aral-sea");
    assert.ok(item.options.length >= 3);
    const alternative=item.options.find(o=>o.id!==item.choice);
    const fields={choice:alternative.id,comment:"Please shorten",hold:true};
    review.save(item.id,{...fields,revision:0});
    assert.throws(()=>review.save(item.id,{...fields,revision:0}),/changed/);
    assert.deepEqual(review.publish().applied,[]);
    review.save(item.id,{...fields,hold:false,revision:1});
    assert.deepEqual(review.current(item.id),item.current);
    assert.deepEqual(review.publish().applied,[item.id]);
    assert.deepEqual(review.publish().applied,[]);
    // A collection pass may publish while the reviewer is typing in the same tab.
    review.save(item.id,{...fields,hold:false,revision:2,comment:"Shorten the last line"});
    assert.equal(review.current(item.id).text,alternative.text);
    assert.throws(()=>review.save(item.id,{...fields,revision:2}),/changed/);
    const saved=s.exportData();s.restore(saved);
    assert.deepEqual(s.editorial.backup(),saved.factReview);
    const q=s.question({practice:true,placeId:item.id,mode:"identify"});
    assert.equal(s.check(q.token,{text:"Aral Sea"}).placeFact.text,alternative.text);
  } finally {s.db.close()}
});

test("a lake cutoff partitions scheduled cards and preserves small-lake reviews", () => {
  const s=createStore(":memory:",[]);
  try{
    s.setSettings({kinds:["lake"],modes:["locate"]});
    const q=s.question();s.check(q.token,{reveal:true});s.review(q.token,3);
    const card=s.getCard(q.card.id),index=s.lakeReview();
    assert.equal(index.cutoff,0);assert.ok(index.lakes.every(l=>Number.isFinite(l.area)&&l.area>0));
    s.setSettings({lakeCutoffKm2:1000000});
    assert.equal(s.question().card,null);
    s.setSettings({kinds:["smallLake"]});assert.ok(s.question().card);
    const pool = s.stats().studyPool;
    assert.deepEqual(pool.byKind, [{kind:"smallLake", cards:pool.cards, unseen:pool.cards - 1}]);
    assert.deepEqual(s.getCard(card.id),card);
    const largest=Math.max(...index.lakes.map(l=>l.area));
    s.setSettings({lakeMinimumKm2:largest});
    assert.equal(s.question().card.id,index.lakes.find(l=>l.area===largest).id+":locate");
    s.setSettings({lakeMinimumKm2:largest+1});assert.equal(s.question().card,null);
    assert.deepEqual(s.getCard(card.id),card);
    assert.throws(()=>s.setSettings({lakeMinimumKm2:1000001}),/minimum/);
    s.setSettings({lakeCutoffKm2:0,lakeMinimumKm2:0});assert.equal(s.question().card,null);
  }finally{s.db.close()}
});

test("fact review includes custom places before candidates exist", () => {
  const s=createStore(":memory:",seed);
  try {
    const review=s.editorial;
    assert.deepEqual(review.list().find(p=>p.id==="alpha").options,[]);
    assert.equal(review.list().find(p=>p.id==="alpha").studying,true);
    s.setSettings({kinds:["water"]});
    assert.equal(review.list().find(p=>p.id==="alpha").studying,false);
    const draft={revision:0,choice:null,comment:"Research the name",hold:true};
    review.save("alpha",draft);
    assert.equal(review.list().find(p=>p.id==="alpha").comment,draft.comment);
    assert.throws(()=>review.save("bravo",{...draft,choice:"invented"}),/Unknown candidate/);
    assert.throws(()=>review.save("unknown",draft),/Unknown fact review place/);
    assert.deepEqual(review.publish().applied,[]);
  } finally {s.db.close()}
});

test("considering a fourth candidate preserves the choice until an explicit switch and publication", () => {
  const s=createStore(":memory:",atlas);
  try {
    const review=s.editorial;
    const item=()=>review.list().find(p=>p.id==="aral-sea");
    const [first,,,alternative]=item().options;
    const save=fields=>review.save(item().id,{revision:item().revision,choice:item().choice,comment:"",hold:false,...fields});
    save({choice:first.id});
    review.publish();
    assert.equal(item().reviewedAlternative,null);
    assert.throws(()=>save({reviewedAlternative:first.id}),/alternative has changed/);
    save({reviewedAlternative:alternative.id});
    save({comment:"Keep for now"});
    s.restore(s.exportData());
    assert.equal(item().reviewedAlternative,alternative.id);
    assert.equal(item().choice,first.id);
    assert.deepEqual(review.publish().applied,[]);
    save({choice:alternative.id,reviewedAlternative:alternative.id});
    assert.equal(item().current.text,first.text);
    assert.deepEqual(review.publish().applied,[item().id]);
    assert.equal(item().current.text,alternative.text);
  } finally {s.db.close()}
});

test("requests for new suggestions survive reloads until the whole shortlist changes", () => {
  const s=createStore(":memory:",atlas);
  try {
    const review=s.editorial, id="aral-sea";
    const item=()=>review.list().find(p=>p.id===id);
    const ids=item().options.map(o=>o.id);
    const fields={choice:null,comment:"Please try again",hold:false};
    review.save(id,{...fields,revision:0,seenOptions:ids});
    assert.equal(item().awaitingSuggestions,true);
    const backup=s.exportData();
    s.restore(backup);
    assert.equal(item().awaitingSuggestions,true);
    const oldIds=ids.map((_,i)=>String(i).padStart(24,"0"));
    review.save(id,{...fields,revision:1,requestNewOptions:true,seenOptions:[ids[1],...oldIds.slice(1)]});
    assert.equal(item().awaitingSuggestions,true);
    review.save(id,{...fields,revision:2,requestNewOptions:true,seenOptions:oldIds});
    assert.equal(item().newSuggestions,true);
    assert.equal(item().hold,false);
    review.save(id,{...fields,revision:3,choice:ids[0]});
    assert.deepEqual(review.publish().applied,[id]);
    assert.equal(item().comment,fields.comment);
    review.save(id,{...fields,revision:item().revision,hold:true});
    assert.equal(item().awaitingSuggestions,true);
  } finally { s.db.close(); }
});

test("vocabulary uses a separate optional queue and retains reviewed words across restore", () => {
  const {store} = setup();
  const restored = setup().store;
  try {
    const glossary = store.vocabulary();
    assert.match(glossary.find(w => w.term === "peat").definition, /plant/i);
    assert.equal(new Set(glossary.map(w => w.id)).size, glossary.length);
    assert.ok(store.cards().every(c => !c.place_id.startsWith("vocab-")));
    store.setSettings({modes:["identify","term"], newPerDay:1});
    assert.equal(store.question().card.kind, "country");
    store.setSettings({activeDeck:"vocabulary", regions:["elsewhere"]});
    const q = store.question();
    const word = store.place(store.getCard(q.card.id).place_id);
    assert.equal(q.card.definition, word.info);
    assert.equal(q.card.name, null);
    assert.equal(store.check(q.token,{text:word.name}).correct, true);
    store.review(q.token,4);
    assert.equal(store.queue().counts.new, 0);
    store.setSettings({modes:["identify","define"]});
    const pick = store.question({practice:true, placeId:"vocab-peat", mode:"define"});
    const definition = store.place("vocab-peat").info;
    assert.equal(pick.card.name,"peat");
    assert.equal(new Set(pick.card.definitions).size,4);
    assert.ok(pick.card.definitions.includes(definition));
    assert.equal(store.check(pick.token,{text:pick.card.definitions.find(x => x !== definition)}).correct,false);
    assert.equal(store.check(pick.token,{text:definition}).correct,true);
    store.review(pick.token,3);
    store.setSettings({modes:["identify"],regions:[]});
    assert.equal(store.settings().activeDeck,"geography");
    assert.equal(store.queue().counts.new,1);
    restored.restore(store.exportData());
    assert.deepEqual(restored.getCard(q.card.id).memory,store.getCard(q.card.id).memory);
    assert.equal(restored.review(q.token,4).card.id,q.card.id);
    store.updatePlace("vocab-peat",{info:"Waterlogged plant remains."});
    store.setSettings({modes:["identify","term"]});
    assert.equal(store.vocabulary().find(w => w.term === "peat").definition,"Waterlogged plant remains.");
  } finally {
    store.db.close();
    restored.db.close();
  }
});

test("restoring an older vocabulary deck adds missing words and keeps its study history", () => {
  const {store} = setup();
  try {
    store.setSettings({modes:["term"],activeDeck:"vocabulary"});
    store.updatePlace("vocab-peat", {info:"My own definition for peat."});
    store.updateCard("vocab-alluvial:term", {suspended:true});
    const q = store.question();
    store.check(q.token, {text:store.place(store.getCard(q.card.id).place_id).name});
    store.review(q.token, 3);
    const backup = store.exportData();
    backup.places = backup.places.filter(p => p.id !== "vocab-alluvial");
    backup.cards = backup.cards.filter(c => c.place_id !== "vocab-alluvial");
    store.restore(backup);
    const updated = store.exportData();
    assert.equal(updated.reviews.length, 1);
    assert.deepEqual(updated.settings, backup.settings);
    assert.deepEqual(updated.reviews, backup.reviews);
    for (const card of backup.cards) {
      // Restoring increments versions to invalidate outstanding attempts.
      assert.deepEqual(store.getCard(card.id), {...card, version:card.version + 1});
    }
    assert.equal(store.place("vocab-peat").info, "My own definition for peat.");
    assert.equal(store.getCard("vocab-alluvial:term").reps, 0);
    assert.equal(store.getCard("vocab-alluvial:define").reps, 0);
  } finally { store.db.close(); }
});

test("vocabulary examples keep the typed answer hidden until check or reveal", () => {
  const {store} = setup();
  try {
    const words = store.vocabulary();
    for (const word of words) {
      assert.ok(word.example.includes(word.term), word.term);
      assert.doesNotMatch(word.example, /\{term\}|____/);
    }
    const {id:placeId, term, example, definition} = words.find(w => w.term === "alluvial");
    store.setSettings({modes:["term","define"], activeDeck:"vocabulary"});
    const {card, token} = store.question({practice:true, placeId, mode:"term"});
    assert.equal(card.example, example.replace(term, "____"));
    assert.ok(!card.example.includes(term));
    for (const answer of [{text:"loess"}, {text:term}, {reveal:true}]) {
      assert.equal(store.check(token, answer).example, example);
    }
    const choose = store.question({practice:true, placeId, mode:"define"});
    assert.equal(choose.card.example, example);
    assert.ok(choose.card.definitions.includes(definition));
    assert.equal(store.check(choose.token, {text:definition}).example, example);
    store.setSettings({modes:["term"]});
    const [downloaded] = store.exchangeOffline({limit:1}).questions;
    assert.equal(downloaded.card.example.replace("____", downloaded.offlinePlace.name), downloaded.feedback.example);
    store.updatePlace(placeId, {name:"My custom term"});
    assert.equal(store.vocabulary().find(w => w.id === placeId).example, undefined);
  } finally { store.db.close(); }
});

test("all river fact choices are available before their cards are enabled", () => {
  const {store} = setup();
  try {
    const rivers = store.editorial.list().filter(p => p.id.startsWith("river-"));
    assert.equal(rivers.length,45);
    assert.ok(rivers.every(r => !r.studying && r.options.length >= 3 && r.options.every(o => o.text && o.source.startsWith("https://"))));
    const river = rivers.find(r => r.id === "river-murray");
    const alternative = river.options.find(o=>o.id!==river.choice);
    store.editorial.save(river.id,{revision:river.revision,choice:alternative.id,comment:"",hold:false});
    assert.deepEqual(store.editorial.publish().applied,[river.id]);
    store.setSettings({kinds:["river"],modes:["identify"]});
    const q = store.question({practice:true, placeId:river.id,mode:"identify"});
    assert.equal(store.check(q.token,{text:river.name}).placeFact.text,alternative.text);
  } finally {
    store.db.close();
  }
});

test("US states are optional and share Alaska and Hawaii's original card histories", () => {
  const s = createStore(":memory:", atlas);
  try {
    const original = s.settings();
    const studied = () => s.editorial.list().filter(p => p.studying);
    const before = studied().length;
    assert.ok(!original.kinds.includes("usState"));
    assert.ok(!s.cards().some(c => c.place_id.startsWith("us-state-")));
    s.updateCard("alaska:identify", {suspended:true});
    const alaska = s.getCard("alaska:identify");
    s.setSettings({kinds:[...original.kinds,"usState"]});
    assert.equal(studied().length, before + 50);
    assert.deepEqual(s.getCard("alaska:identify"), alaska);
    s.setSettings({kinds:["usState"]});
    assert.equal(studied().length, 50);
    assert.deepEqual(s.stats().studyPool.byKind, [{kind:"usState", cards:99, unseen:99}]);
    const ids = new Set(studied().map(p => p.id));
    assert.equal(s.cards().filter(c => ids.has(c.place_id)).length, 100);
    for (const placeId of ["alaska","hawaii","us-state-ga","us-state-ri"]) {
      const q = s.question({practice:true,placeId,mode:"identify"});
      assert.equal(q.card.kind,"usState");
      assert.ok(q.card.geometry);
      assert.equal(q.card.name,null);
      assert.equal(s.check(q.token,{text:s.place(placeId).name}).correct,true);
    }
    const q = s.question({practice:true,placeId:"us-state-ga",mode:"locate"});
    assert.equal(q.card.name,"Georgia");
    assert.equal(q.card.geometry,null);
    assert.equal(s.check(q.token,{point:[-84.39,33.75]}).correct,true);
    const wrong = s.check(q.token,{point:[-86.8,33.52]});
    assert.equal(wrong.correct,false);
    assert.match(wrong.message,/Alabama/);
    const scheduled = s.question();
    assert.equal(scheduled.card.kind,"usState");
    s.check(scheduled.token,{reveal:true});
    s.review(scheduled.token,3);
    const memory = s.getCard(scheduled.card.id).memory;
    s.restore(s.exportData());
    s.setSettings({kinds:original.kinds});
    assert.equal(studied().length,before);
    s.setSettings({kinds:["usState"]});
    assert.deepEqual(s.getCard(scheduled.card.id).memory,memory);
    assert.equal(studied().length,50);
  } finally {
    s.db.close();
  }
});

test("Canadian and Australian subdivision packs are independent and preserve reviews", () => {
  const s = createStore(":memory:", []);
  try {
    const packs = ["canadaProvince", "australiaState"];
    assert.ok(packs.every(k => !s.settings().kinds.includes(k)));
    const active = () => s.editorial.list().filter(p => p.studying);
    const cases = [
      ["canadaProvince",13,"ca-province-on",[-75.69,45.42],[-73.57,45.5],"Quebec"],
      ["australiaState",8,"au-state-act",[149.13,-35.28],[151.21,-33.87],"New South Wales"],
    ];
    for (const [kind,count,id,inside,outside,other] of cases) {
      s.setSettings({kinds:[kind]});
      assert.equal(active().length,count);
      const q = s.question({practice:true,placeId:id,mode:"locate"});
      assert.equal(q.card.kind,kind);
      assert.equal(q.card.geometry,null);
      const [w,south,e,north] = q.card.mapBounds;
      assert.ok(inside[0]>w && inside[0]<e && inside[1]>south && inside[1]<north);
      assert.equal(s.check(q.token,{point:inside}).correct,true);
      assert.equal(s.check(q.token,{point:outside}).message,"Your pin is in "+other+".");
      const card = s.question({practice:true,placeId:id,mode:"identify"});
      assert.equal(card.card.name,null);
      assert.deepEqual(card.card.mapBounds,q.card.mapBounds);
      assert.equal(s.check(card.token,{text:s.place(id).name}).correct,true);
      const scheduled=s.question();
      s.check(scheduled.token,{reveal:true});
      s.review(scheduled.token,3);
    }
    s.setSettings({kinds:packs});
    assert.equal(active().length,21);
    s.restore(s.exportData());
    assert.equal(s.cards().filter(c=>c.reps>0).length,2);
    s.setSettings({kinds:["country"]});
    assert.equal(active().length,0);
    s.setSettings({kinds:["usState",...packs]});
    assert.equal(active().length,71);
    assert.equal(s.cards().length,142);
  } finally {s.db.close();}
});

test("city population estimates are opt-in, approximate and isolated from map schedules", () => {
  const {store} = setup();
  const copy = createStore(":memory:");
  try {
    const city = store.populations().find(p => p.name === "Christchurch");
    const id = city.id + ":population";
    assert.equal(city.people, 419200);
    assert.equal(store.populations().length, 245);
    assert.ok(!store.cards().some(c => c.mode === "population"));
    store.setSettings({modes:["identify","population"]});
    assert.equal(store.question().card.mode,"identify");
    store.setSettings({activeDeck:"populations", regions:["elsewhere"]});
    const q = store.question();
    assert.equal(q.card.mode,"population");
    assert.ok(q.card.country && q.card.area && q.card.year);
    assert.ok(!("people" in q.card || "population" in q.card));
    const pick = store.question({practice:true,placeId:city.id});
    for (const text of ["420,000", "420k", "0.42 million", "314400", "524000"])
      assert.equal(store.check(pick.token,{text}).correct,true);
    for (const text of ["314399","524001","4.2M"])
      assert.equal(store.check(pick.token,{text}).correct,false);
    for (const text of ["4,2k","4e5","", "-420","12m people??"])
      assert.throws(()=>store.check(pick.token,{text}),/population/);
    const shown = store.check(pick.token,{reveal:true}).population;
    assert.match(shown.cue,/twice the population of Wellington/);
    assert.equal(shown.source,city.source);
    assert.equal(shown.label,"420,000");
    store.check(q.token,{reveal:true});
    const saved = store.review(q.token,3).card;
    store.setSettings({modes:["identify"]});
    assert.equal(store.settings().activeDeck,"geography");
    store.setSettings({modes:["identify","population"],activeDeck:"populations"});
    copy.restore(store.exportData());
    assert.deepEqual(copy.getCard(saved.id).memory,saved.memory);
    assert.equal(copy.populations().length,245);
    assert.throws(()=>copy.updatePlace(city.id,{population:{people:-4}}),/population/);
    assert.equal(copy.cards().filter(c=>c.place_id===city.id).length,1);
    assert.equal(copy.getCard(id).mode,"population");
  } finally {store.db.close();copy.db.close();}
});

test("country outlines are optional, accept country aliases, and keep their own schedule", () => {
  const {store} = setup(1);
  const copy = createStore(":memory:");
  try {
    store.updatePlace("alpha", {aliases:["Another name"]});
    store.createPlace({...seed[1], kind:"water"});
    store.createPlace({...seed[2], geometry:{type:"Point", coordinates:[5,5]}});
    assert.ok(!store.cards().some(c => c.mode === "outline"));
    store.setSettings({modes:["identify","outline"]});
    assert.equal(store.question().card.mode,"identify");
    store.setSettings({activeDeck:"outlines", kinds:["water"]});
    assert.deepEqual(store.cards().filter(c => c.mode === "outline").map(c => c.place_id), ["alpha"]);
    const q = store.question();
    assert.deepEqual(q.card.geometry,shape);
    assert.equal(q.card.name,null);
    assert.equal(q.card.center,null);
    assert.equal(q.card.mode,"outline");
    assert.equal(store.check(q.token,{text:"bravo"}).correct,false);
    assert.equal(store.check(q.token,{text:"Another name"}).correct,true);
    const saved = store.review(q.token,3).card;
    assert.equal(store.getCard("alpha:identify").reps,0);
    store.setSettings({modes:["identify"]});
    assert.equal(store.settings().activeDeck,"geography");
    store.setSettings({modes:["identify","outline"],activeDeck:"outlines"});
    store.createPlace(seed[3]);
    assert.equal(store.getCard("delta:outline").state,0);
    store.updatePlace("alpha",{kind:"territory"});
    copy.restore(store.exportData());
    assert.deepEqual(copy.getCard(saved.id).memory,saved.memory);
    assert.equal(copy.question({practice:true,placeId:"alpha",mode:"outline"}).card,null);
    assert.equal(copy.question().card.id,"delta:outline");
    copy.setSettings({regions:["elsewhere"]});
    assert.equal(copy.question().card,null);
  } finally {store.db.close();copy.db.close();}
});
