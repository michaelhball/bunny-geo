import test, {before, after} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {existsSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {migrations} from "../server/migrations.mjs";
import {studyRoute} from "../server/study-route.mjs";
import {createStore} from "../server/store.mjs";
import {buildPhoneEngine, installCollection, openPhone, openShipped} from "./fixtures/phone-engine.mjs";
import {catalogDifferences, catalogOf} from "../scripts/compare-catalogs.mjs";
import {oneStatement} from "../mobile/engine/one-statement.mjs";
import {withoutCatalog} from "./fixtures/collection.mjs";

// One build serves every test in this file.
let out, engine;
before(() => {
  out = mkdtempSync(path.join(tmpdir(), "bunny-geo-phone-"));
  engine = buildPhoneEngine(out);
});
after(() => rmSync(out, {recursive:true, force:true}));

const root = new URL("../", import.meta.url);
const facts = Object.values(JSON.parse(readFileSync(new URL("data/approved-facts.json", root), "utf8"))).map(f => f.text);
// The minifier writes non-ASCII letters and quotes as escapes. Undo them before searching.
const readable = text => text
  .replace(/\\u\{([0-9a-f]+)\}|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi, (_, a, b, c) => String.fromCodePoint(parseInt(a ?? b ?? c, 16)))
  .replace(/\\(["'`\\])/g, "$1");
const factsIn = text => facts.filter(fact => readable(text).includes(fact.slice(0, 60)));

test("fact search finds a fact written with escapes and in the server migrations", () => {
  const fact = facts.find(f => /[^\x00-\x7f]/.test(f.slice(0, 60)));
  const escaped = JSON.stringify(fact).replace(/[^\x00-\x7f]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  assert.deepEqual(factsIn(escaped), [fact]);
  assert.ok(factsIn(migrations.join("\n")).length > 0);
});

test("phone builds carry no place facts or fact code and keep every schema step", () => {
  {
    const steps = JSON.parse(engine.migrations);
    assert.equal(steps.length, migrations.length);
    const db = openShipped(engine);
    const stored = db.prepare(`SELECT group_concat(text, char(10)) AS text FROM (SELECT key || value AS text FROM main.meta
      UNION ALL SELECT key || value FROM catalog.meta UNION ALL SELECT data FROM catalog.places)`).get().text;
    db.close();
    for (const [file, text] of [["study.js", readFileSync(path.join(out, "study.js"), "utf8")],
      ["migrations.json", steps.flat().join("\n")], ["collection.db and places.db", stored]]) {
      assert.deepEqual(factsIn(text), [], file);
      // "facts" alone names the capital and flag answer data, which phones need.
      assert.doesNotMatch(text, /placeFact|factReview|fact-review|fact review|place facts?|approved-facts|fact-candidates|LegacyFact|vaquita/i, file);
    }
  }
});

test("the phone ships exactly the catalog a new website collection starts with", t => {
  const server = createStore(":memory:", JSON.parse(readFileSync(new URL("data/places.json", root), "utf8")));
  const phone = openShipped(engine);
  t.after(() => { server.db.close(); phone.close(); });
  const differences = catalogDifferences(catalogOf(server.db), catalogOf(phone));
  assert.deepEqual(differences, {placesOnlyInFirst:[], placesOnlyInSecond:[], changedPlaces:[], cardsOnlyInFirst:[], cardsOnlyInSecond:[]});
  assert.equal(catalogOf(phone).schema, migrations.length);
});

test("the catalog comparison names each place and field that differs", () => {
  const catalog = places => ({schema:15, places:new Map(places.map(p => [p.id, p])), cards:new Set(places.map(p => p.id + ":identify"))});
  const a = catalog([{id:"peru", name:"Peru", source:"x"}, {id:"chad", name:"Chad"}]);
  const b = catalog([{id:"peru", name:"Peru", source:"y"}, {id:"mali", name:"Mali"}]);
  assert.deepEqual(catalogDifferences(a, b), {placesOnlyInFirst:["chad"], placesOnlyInSecond:["mali"],
    changedPlaces:[{id:"peru", fields:["source"]}], cardsOnlyInFirst:["chad:identify"], cardsOnlyInSecond:["mali:identify"]});
});

test("the phone stand-in refuses what a phone refuses", t => {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-phone-host-"));
  const phone = openPhone(engine, installCollection(engine, path.join(dir, "collection.sqlite")));
  t.after(() => { phone.close(); rmSync(dir, {recursive:true, force:true}); });
  assert.throws(() => phone.sql("run", "DELETE FROM meta WHERE 0; DELETE FROM meta", []), /one SQL statement/);
  assert.throws(() => phone.sql("get", "SELECT ?", [true]), /Invalid study database parameter/);
  assert.equal(phone.evaluate("typeof Intl"), "undefined");
});

test("the engine refuses SQL with a second statement before a phone would drop it", () => {
  assert.equal(oneStatement("DELETE FROM meta WHERE key='a;b';"), "DELETE FROM meta WHERE key='a;b';");
  assert.equal(oneStatement("SELECT 1 -- one; two\n"), "SELECT 1 -- one; two\n");
  assert.equal(oneStatement('SELECT "x;y" /* a; b */ FROM meta'), 'SELECT "x;y" /* a; b */ FROM meta');
  assert.throws(() => oneStatement("DELETE FROM reviews; DELETE FROM cards"), /one SQL statement/);
  assert.throws(() => oneStatement("DELETE FROM meta WHERE key='it''s'; VACUUM"), /one SQL statement/);
});

const placeName = (phone, cardId) =>
  phone.db.prepare("SELECT json_extract(data,'$.name') AS name FROM places WHERE id=?").get(cardId.split(":")[0]).name;

// Studies like the Android study screen: next card, check on the phone, then rate.
function study(phone, grades) {
  return grades.map(grade => {
    const q = phone.call("study/next", "POST", {shuffle:"phone", offline:true});
    assert.ok(q.card?.id, "a fresh phone has a card to study");
    const answer = q.card.mode === "identify" ? {text:placeName(phone, q.card.id)} : {reveal:true};
    const result = phone.call("device/check", "POST", {token:q.token, answer, elapsedMs:1200, displayMap:true});
    if (q.card.mode === "identify") assert.equal(result.correct, true, q.card.id);
    assert.equal(Object.hasOwn(result, "placeFact"), false);
    phone.call("study/rate", "POST", {token:q.token, rating:grade});
    return q.card.id;
  });
}

test("the phone engine studies a fresh install, keeps progress across a restart, and links to an account", t => {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-phone-run-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const file = installCollection(engine, path.join(dir, "collection.sqlite"));
  let phone = openPhone(engine, file);
  assert.equal(phone.call("settings").newPerDay, 15);
  phone.call("settings", "PATCH", {newPerDay:20});
  study(phone, [3, 4, 1, 3]);
  const stats = phone.call("stats");
  assert.equal(stats.today, 4);
  phone.close();

  // Reopening is a new app process on the same file.
  phone = openPhone(engine, file);
  t.after(() => phone.close());
  assert.equal(phone.call("settings").newPerDay, 20);
  assert.deepEqual(phone.call("stats").history, stats.history);
  assert.equal(phone.call("study/log").items.length, 4);
  study(phone, [3]);
  assert.equal(phone.call("stats").today, 5);

  // Linking uploads the journal; the account's server accepts every review once.
  const server = createStore(":memory:", JSON.parse(readFileSync(new URL("data/places.json", root), "utf8")));
  t.after(() => server.db.close());
  const profile = randomUUID();
  server.linkDevice({...phone.call("device/profile"), profile});
  let cursor = 0, receipts = [];
  for (;;) {
    const page = phone.call("device/reviews", "GET", {cursor});
    if (!page.events.length) break;
    receipts.push(...server.importDeviceReviews({profile, events:page.events}).receipts);
    cursor = page.cursor;
  }
  assert.deepEqual(receipts.map(r => r.status), Array(5).fill("applied"));
  assert.equal(server.history().length, 5);
  assert.equal(server.settings().newPerDay, 20);

  // A reinstall restores the progress backup into a fresh copy of the shipped catalog.
  const reinstalled = openPhone(engine, installCollection(engine, path.join(dir, "reinstalled.sqlite")));
  t.after(() => reinstalled.close());
  const result = reinstalled.call("device/restore-progress", "POST", JSON.parse(phone.text("device/progress")));
  assert.deepEqual(result.leftOut, {cards:0, reviews:0});
  assert.deepEqual(reinstalled.call("stats").history, phone.call("stats").history);
  assert.deepEqual(reinstalled.call("device/reviews", "GET", {cursor:0}), phone.call("device/reviews", "GET", {cursor:0}));
});

// A signed-in phone: it studies on its own database, uploads its ratings, and takes the
// account's other ratings and schedules from the server's change pages.
function signedInPhone(t, dir) {
  const server = createStore(":memory:", JSON.parse(readFileSync(new URL("data/places.json", root), "utf8")));
  t.after(() => server.db.close());
  const phone = openPhone(engine, installCollection(engine, path.join(dir, "signed-in.sqlite")));
  t.after(() => phone.close());
  const profile = randomUUID();
  server.linkDevice({...phone.call("device/profile"), profile});
  let uploaded = 0, pulled = 0;
  return {server, phone, profile,
    get uploaded() { return uploaded; },
    upload() {
      const statuses = [];
      for (let page; (page = phone.call("device/reviews", "GET", {cursor:uploaded})).events.length; uploaded = page.cursor)
        statuses.push(...server.importDeviceReviews({profile, events:page.events}).receipts.map(r => r.status));
      return statuses;
    },
    pull({profileChanges = false, uploadedThrough = uploaded} = {}) {
      const applied = {reviews:0, cards:0};
      for (let changes; ; ) {
        const {games, desertGame, rangeGame, stateGame} = phone.call("device/profile");
        changes = server.deviceChanges({profile, since:pulled, games, desertGame, rangeGame, stateGame});
        const result = phone.call("device/apply-changes", "POST", {changes, uploadedThrough, profileChanges});
        applied.reviews += result.reviews; applied.cards += result.cards;
        pulled = changes.cursor;
        if (!changes.more) return applied;
      }
    },
  };
}
// Studies on the server the way the website does.
function studyOnServer(server, grades) {
  return grades.map(grade => {
    const q = server.question();
    server.check(q.token, {reveal:true});
    server.review(q.token, grade);
    return q.card.id;
  });
}
const memoryOf = (phone, id) => JSON.parse(phone.db.prepare("SELECT memory FROM cards WHERE id=?").get(id).memory);

test("a signed-in phone uploads its ratings and takes the account's other ratings and schedules", t => {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-phone-sync-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const sync = signedInPhone(t, dir), {server, phone} = sync;
  study(phone, [3, 4]);
  assert.equal(phone.call("device/pending", "GET", {cursor:0}).count, 2);
  assert.deepEqual(sync.upload(), ["applied", "applied"]);
  assert.equal(phone.call("device/pending", "GET", {cursor:sync.uploaded}).count, 0);
  const web = studyOnServer(server, [3, 3, 4]);
  assert.deepEqual(sync.pull(), {reviews:3, cards:5});
  assert.equal(phone.call("stats").today, server.stats().today);
  for (const id of web) assert.deepEqual(memoryOf(phone, id), server.getCard(id).memory);
  // A second pull has nothing new, and the phone's own ratings never upload again.
  assert.deepEqual(sync.pull(), {reviews:0, cards:0});
  assert.deepEqual(sync.upload(), []);

  // Another phone uploads a rating of a card this phone rated and has not uploaded yet.
  // This phone keeps its schedule until its upload, which the server records as a conflict,
  // and then takes the server's schedule.
  const [shared] = study(phone, [1]);
  const [event] = phone.call("device/reviews", "GET", {cursor:sync.uploaded}).events;
  assert.equal(event.cardId, shared);
  const other = randomUUID();
  server.linkDevice({...phone.call("device/profile"), profile:other});
  server.importDeviceReviews({profile:other, events:[{...event, id:randomUUID(), grade:4}]});
  sync.pull();
  assert.notDeepEqual(memoryOf(phone, shared), server.getCard(shared).memory);
  assert.deepEqual(sync.upload(), ["conflict"]);
  sync.pull();
  assert.deepEqual(memoryOf(phone, shared), server.getCard(shared).memory);
  assert.equal(phone.call("stats").today, server.stats().today);

  // Settings and paused cards follow the account unless the phone has its own to send.
  server.setSettings({newPerDay:7});
  server.updateCard(web[0], {suspended:true});
  sync.pull({profileChanges:true});
  assert.equal(phone.call("settings").newPerDay, 15);
  sync.pull();
  assert.equal(phone.call("settings").newPerDay, 7);
  assert.equal(phone.db.prepare("SELECT suspended FROM cards WHERE id=?").get(web[0]).suspended, 1);
});

test("a signed-in phone and the account keep each other's game rounds and restarts", t => {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-phone-games-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const sync = signedInPhone(t, dir), {server, phone} = sync;
  const solve = (store, country) => {
    const round = store("continent-game/europe").round;
    assert.equal(store("continent-game/europe/answer", "POST", {round, countryId:country, text:country}).correct, true);
  };
  const web = (route, method, body) => studyRoute(server, new URL("http://local/api/" + route), method ?? "GET", body ?? {});
  const names = store => store("continent-game/europe").solved.map(c => c.id).sort();
  solve(phone.call, "france");
  solve(web, "spain");
  sync.pull();
  assert.deepEqual(names(phone.call), ["france", "spain"]);
  assert.deepEqual(names(web), ["france", "spain"]);

  // A restart on the phone replaces the account's round, with what the phone solved since.
  phone.call("continent-game/europe/restart", "POST", {round:phone.call("continent-game/europe").round});
  solve(phone.call, "italy");
  sync.pull();
  assert.deepEqual(names(web), ["italy"]);
  assert.equal(web("continent-game/europe").round, phone.call("continent-game/europe").round);

  // A restart on the website replaces the phone's round, and the phone's old round stays out.
  solve(phone.call, "portugal");
  web("continent-game/europe/restart", "POST", {round:web("continent-game/europe").round});
  sync.pull();
  assert.deepEqual(names(phone.call), []);
  assert.deepEqual(names(web), []);
});

test("a signed-in phone and the account keep each other's deserts, mountain ranges, and US states rounds and restarts", t => {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-phone-rounds-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const sync = signedInPhone(t, dir), {server, phone} = sync;
  const web = (route, method, body) => studyRoute(server, new URL("http://local/api/" + route), method ?? "GET", body ?? {});
  const place = (store, id) => {
    const {round} = store("desert-game");
    assert.equal(store("desert-game/answer", "POST", {round, desertId:id, placeIds:[id]}).correct, true);
  };
  const name = (store, id, text) => {
    const {round} = store("state-game");
    assert.equal(store("state-game/answer", "POST", {round, stateId:id, text}).correct, true);
  };
  const placeRange = (store, id) => {
    const {round} = store("range-game");
    assert.equal(store("range-game/answer", "POST", {round, rangeId:id, placeIds:[id]}).correct, true);
  };
  const deserts = store => [...store("desert-game").placed].sort();
  const ranges = store => [...store("range-game").placed].sort();
  const states = store => store("state-game").solved.map(s => s.id).sort();
  place(phone.call, "desert-sahara");
  place(web, "desert-gobi-desert");
  name(phone.call, "us-state-tx", "Texas");
  name(web, "us-state-oh", "Ohio");
  placeRange(phone.call, "range-andes");
  placeRange(web, "range-alps");
  sync.pull();
  for (const store of [phone.call, web]) {
    assert.deepEqual(deserts(store), ["desert-gobi-desert", "desert-sahara"]);
    assert.deepEqual(ranges(store), ["range-alps", "range-andes"]);
    assert.deepEqual(states(store), ["us-state-oh", "us-state-tx"]);
  }

  // A restart on the phone replaces the account's round, with what the phone placed since.
  phone.call("desert-game/restart", "POST", {round:phone.call("desert-game").round});
  place(phone.call, "desert-namib");
  sync.pull();
  assert.deepEqual(deserts(web), ["desert-namib"]);
  assert.equal(web("desert-game").round, phone.call("desert-game").round);

  // A restart on the website replaces the phone's round, and the phone's old round stays out.
  name(phone.call, "us-state-me", "Maine");
  web("state-game/restart", "POST", {round:web("state-game").round});
  sync.pull();
  assert.deepEqual(states(phone.call), []);
  assert.deepEqual(states(web), []);
});

test("the phone engine upgrades a collection in one step, keeps a backup, and leaves it as it was when a step fails", t => {
  const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-phone-migrate-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const file = installCollection(engine, path.join(dir, "collection.sqlite"));
  const version = migrations.length;
  // One step moved the places to the catalog, so the collection goes back to the layout before it.
  const beforeCatalog = migrations.findIndex(sql => sql.includes("CREATE TABLE account_places"));
  const earlier = () => {
    const db = new DatabaseSync(file);
    db.prepare("ATTACH DATABASE ? AS catalog").run(engine.places);
    withoutCatalog(db);
    db.exec("INSERT OR REPLACE INTO meta(key, value) VALUES ('upgrade-test', 'kept')");
    db.close();
  };
  earlier();
  const steps = JSON.parse(engine.migrations);
  const failing = JSON.stringify([...steps.slice(0, -1), ["DELETE FROM meta WHERE key='upgrade-test'", "INVALID STATEMENT"]]);
  assert.throws(() => openPhone(engine, file, {migrations:failing}), /syntax error/);
  assert.ok(existsSync(`${file}.before-v${version}`), "the engine copies the collection aside before the first step");
  const unchanged = new DatabaseSync(file, {readOnly:true});
  assert.equal(unchanged.prepare("PRAGMA user_version").get().user_version, beforeCatalog);
  assert.equal(unchanged.prepare("SELECT value FROM meta WHERE key='upgrade-test'").get()?.value, "kept");
  unchanged.close();

  const phone = openPhone(engine, file);
  assert.equal(phone.db.prepare("PRAGMA user_version").get().user_version, version);
  assert.equal(phone.db.prepare("SELECT value FROM meta WHERE key='upgrade-test'").get()?.value, "kept");
  phone.close();
  new DatabaseSync(file).exec(`PRAGMA user_version=${version + 1}`);
  assert.throws(() => openPhone(engine, file), /^Error: Open this collection with a newer version of bunnygeo\.$/);
});
