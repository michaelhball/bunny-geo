// The study queue: which card comes next, learning steps, daily limits and direction mixing.
import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../server/store.mjs";
import { studyRoute } from "../server/study-route.mjs";
import { testPlaces, openCollection, answer } from "./fixtures/collection.mjs";

test("the opening and its four successors are read-only and follow the live queue for every grade", () => {
  const startKey = "ab".repeat(16), shuffle = "opening test";
  for (const grade of [1,2,3,4]) {
    const {store:s} = openCollection();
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
  const {store:s} = openCollection(2), options = {startKey:"12".repeat(16), shuffle:"one"};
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
  const {store, setTime} = openCollection(3);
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
    const {store:s} = openCollection();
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

test("the four-prompt buffer is read-only and follows mixed grades without duplicating questions", () => {
  const {store:s} = openCollection();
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

test("a repeat that comes due between check and rating takes the slot after the prepared card", () => {
  const {store:s, advance} = openCollection(5);
  try {
    s.setSettings({modes:["identify"], newPerDay:5});
    const repeats = [];
    for (let i = 0; i < 3; i++) {
      const q = s.question({shuffle:"a"});
      s.check(q.token, {reveal:true});
      s.review(q.token, 1);
      repeats.push(q.card.id);
      advance(1000);
    }
    // The first one-minute repeat comes due a second after the check.
    advance(56 * 1000);
    const q = s.question({shuffle:"a"});
    assert.equal(q.card.state, 0);
    const {prepared} = s.check(q.token, {reveal:true}, {previewShuffle:"a"});
    assert.equal(prepared.card.state, 0);
    advance(5 * 1000);
    assert.equal(s.queue("a", [s.getCard(q.card.id)]).next.id, repeats[0], "the live queue puts the repeat first");
    const saved = s.advance(q.token, 3, "a");
    assert.equal(saved.next.token, prepared.token);
    s.check(saved.next.token, {reveal:true});
    assert.equal(s.advance(saved.next.token, 3, "a").next.card.id, repeats[0]);
  } finally {s.db.close();}
});

test("a paused preview is replaced and a lone learning card waits for its real grade", () => {
  const {store:s} = openCollection(2);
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
  const { store: s, advance, setTime } = openCollection(2);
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
  const { store: s } = openCollection(1);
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
  const { store: s, setTime } = openCollection(3);
  s.setSettings({ modes: ["locate"] });
  const old = answer(s, 4).q.card.id;
  s.updateCard(old, { due: "2026-11-10T10:00:00" });
  setTime("2026-11-10T10:00:00");
  // One review and two new cards: the review comes first, then the new cards, and the new card
  // rated Again waits for its step until nothing else is left.
  assert.equal(s.question().card.id, old);
  answer(s, 4);
  const learning = answer(s, 1).q.card.id;
  assert.equal(s.question().card.state, 0);
  answer(s, 4);
  assert.equal(s.question().card.id, learning);
  s.db.close();
});

test("daily review limit preserves deferred cards and resets at local 4am", () => {
  const { store: s, setTime } = openCollection(4);
  assert.equal(s.settings().reviewsPerDay, 150);
  assert.deepEqual(s.settings().kinds, ["country"]);
  s.setSettings({ modes: ["locate"], reviewsPerDay: 2 });
  const old = Array.from({ length: 3 }, () => answer(s, 4).q.card.id);
  for (const id of old) s.updateCard(id, { due: "2026-11-10T10:00:00" });
  s.setSettings({ newPerDay: 1 });
  setTime("2026-11-10T10:00:00");
  assert.equal(s.queue().counts.review, 2);
  assert.equal(s.queue().reviewLimit.deferred, 1);
  // The new card comes between the two reviews the limit allows.
  assert.equal(answer(s, 4).q.card.state, 2);
  assert.equal(answer(s, 4).q.card.state, 0);
  assert.equal(s.queue().reviewLimit.remaining, 1, "New cards use their own limit.");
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

test("tomorrow's review count matches the reviews the next study day offers", () => {
  const { store: s, setTime } = openCollection(5);
  s.setSettings({ modes: ["locate", "identify"], burySiblings: false, newPerDay: 10 });
  for (let i = 0; i < 10; i++) answer(s, 4);
  const today = "2026-11-10T04:00:00", tomorrow = "2026-11-11T04:00:00", later = "2026-11-12T04:00:00";
  for (const [id, locate, identify] of [["alpha", today, today], ["bravo", today, tomorrow],
    ["charlie", tomorrow, tomorrow], ["delta", later, later], ["echo", tomorrow, tomorrow]]) {
    s.updateCard(id + ":locate", { due: locate });
    s.updateCard(id + ":identify", { due: identify });
  }
  setTime("2026-11-10T10:00:00");
  assert.equal(s.stats().reviewsTomorrow, 5, "Without the sibling rule, every card due tomorrow counts.");
  // With it, Alpha's second card waits for tomorrow, and Charlie and Echo give one card each.
  s.setSettings({ burySiblings: true });
  assert.equal(s.stats().reviewsTomorrow, 4);
  s.setSettings({ reviewsPerDay: 3 });
  assert.equal(s.stats().reviewsTomorrow, 3, "The daily limit applies tomorrow as well.");
  s.setSettings({ reviewsPerDay: 150 });
  const study = () => { let n = 0; while (s.question().card) { answer(s, 4); n++; } return n; };
  assert.equal(study(), 2);
  assert.equal(s.stats().reviewsTomorrow, 4, "Finishing today's reviews leaves the count as it was.");
  setTime("2026-11-11T10:00:00");
  assert.equal(study(), 4);
  s.db.close();
});

test("a forgotten review can finish relearning after the daily review limit", () => {
  const { store: s, setTime } = openCollection(2);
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
  const { store: s } = openCollection();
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
  const { store: s } = openCollection(1);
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
  const { store: s, advance } = openCollection();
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
  const { store: s, advance } = openCollection();
  const { q } = answer(s, 1);
  s.setSettings({ newPerDay: 0 });
  advance(60 * 1000);
  assert.equal(s.queue().next.id, q.card.id);
  assert.equal(s.queue().counts.learning, 1);
  s.db.close();
});

test("opposite directions are buried for today without suppressing learning repeats", () => {
  const { store: s, advance, setTime } = openCollection(1);
  const { q } = answer(s, 3);
  assert.equal(s.queue().counts.new, 0);
  advance(600000);
  assert.equal(s.queue().next.id, q.card.id);
  answer(s, 3);
  setTime("2026-11-10T10:00:00");
  assert.equal(s.queue().counts.new, 1);
  s.db.close();
});

test("new cards are spread through the shuffled due reviews so both run out together", () => {
  const { store: s, setTime } = openCollection();
  s.setSettings({ modes: ["identify", "locate"], burySiblings: false });
  for (let i = 0; i < 6; i++) answer(s, 4);
  for (const c of s.cards().filter((c) => c.reps > 0)) s.updateCard(c.id, { due: "2026-11-10T10:00:00" });
  setTime("2026-11-11T10:00:00");
  // Six reviews and four new cards: a new card after every one or two reviews, and the last
  // review after the last new card.
  const order = [];
  for (let q = s.question(); q.card; q = s.question()) {
    order.push(q.card.state === 0 ? "new" : "review");
    s.check(q.token, { reveal: true });
    s.review(q.token, 4);
  }
  assert.equal(order.join(" "), "review review new review new review new review new review");
  s.db.close();
});

test("due reviews follow the daily shuffled order", () => {
  const { store: s, setTime } = openCollection();
  s.setSettings({ modes: ["locate"], burySiblings: false });
  for (let i = 0; i < 4; i++) answer(s, 4);
  const studied = s.cards().filter((c) => c.reps > 0);
  for (const c of studied) s.updateCard(c.id, { due: "2026-11-10T10:00:00" });
  s.updateCard(studied[1].id, { due: "2026-11-09T10:00:00" });
  setTime("2026-11-11T10:00:00");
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

test("a learning card comes before new cards and reviews once its step has passed", () => {
  const { store: s, advance } = openCollection();
  const { q } = answer(s, 1);
  assert.equal(s.question().card.state, 0, "a new card comes while the repeat waits");
  advance(60000);
  assert.equal(s.queue().counts.learning, 1);
  assert.equal(s.question().card.id, q.card.id);
  s.db.close();
});

test("new cards mix directions independently of names, without long one-way runs", () => {
  const sameInitial = Array.from({ length: 30 }, (_, i) => ({
    ...testPlaces[0],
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
  const { store: s } = openCollection();
  s.setSettings({ modes: ["identify"] });
  for (let i = 0; i < 5; i++)
    assert.equal(answer(s, 4).q.card.mode, "identify");
  assert.equal(s.question().card, null);
  s.db.close();
});

test("due reviews also mix directions, while respecting which cards are due", () => {
  const { store: s, setTime } = openCollection();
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


test("unseen counts selected directions after the daily allowance is exhausted", () => {
  const {store} = openCollection(2);
  try {
    store.setSettings({newPerDay:1, burySiblings:true});
    assert.deepEqual(store.stats().studyPool, {places:2, cards:4, unseen:4, learning:0, review:0, byKind:[{kind:"country", cards:4, unseen:4, learning:0, review:0}]});
    const q = store.question();
    store.check(q.token, {reveal:true}, {previewShuffle:"test"});
    assert.equal(store.stats().studyPool.unseen, 4);
    store.review(q.token, 1);
    const stats = store.stats();
    assert.equal(stats.counts.new, 0);
    assert.deepEqual(stats.studyPool, {places:2, cards:4, unseen:3, learning:1, review:0, byKind:[{kind:"country", cards:4, unseen:3, learning:1, review:0}]});
    store.setSettings({modes:[q.card.mode]});
    assert.deepEqual(store.stats().studyPool, {places:2, cards:2, unseen:1, learning:1, review:0, byKind:[{kind:"country", cards:2, unseen:1, learning:1, review:0}]});
    const other = store.cards().find(c => c.mode === q.card.mode && c.id !== q.card.id);
    store.updateCard(other.id, {suspended:true});
    assert.deepEqual(store.stats().studyPool, {places:1, cards:1, unseen:0, learning:1, review:0, byKind:[{kind:"country", cards:1, unseen:0, learning:1, review:0}]});
    store.undo();
    assert.equal(store.stats().studyPool.unseen, 1);
  } finally {
    store.db.close();
  }
});

test("browse and the card list show a card held back by its sibling's review on the next study day", () => {
  const {store:s, setTime} = openCollection(1);
  try {
    s.setSettings({burySiblings:false});
    answer(s, 4);
    answer(s, 4);
    s.setSettings({burySiblings:true});
    setTime("2026-11-20T10:00:00");
    for (const card of s.cards()) s.updateCard(card.id, {due:"2026-11-20T09:00:00"});
    const read = route => studyRoute(s, new URL("http://local" + route), "GET");
    assert.deepEqual(read("/api/browse").cards.map(c => c.dueDay), ["2026-11-20", "2026-11-20"]);
    const {q} = answer(s, 3);
    const other = list => list.find(c => c.id !== q.card.id);
    assert.equal(other(read("/api/browse").cards).dueDay, "2026-11-21");
    assert.equal(other(read("/api/cards")).dueDay, "2026-11-21");
    s.setSettings({burySiblings:false});
    assert.equal(other(read("/api/browse").cards).dueDay, "2026-11-20");
  } finally {
    s.db.close();
  }
});
