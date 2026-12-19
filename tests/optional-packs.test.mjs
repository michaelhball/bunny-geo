// Optional decks and place packs: capitals, rivers, cities, deserts, lakes, vocabulary, subdivisions, populations and outlines.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createStore } from "../server/store.mjs";
import { checkAnswer } from "../server/answers.mjs";
import { validateGeometry } from "../server/geometry.mjs";
import { atlas, square, testPlaces, openCollection } from "./fixtures/collection.mjs";
import {outlineShape} from "../server/outline-shape.mjs";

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
  const s = createStore(":memory:", testPlaces);
  assert.ok(!s.settings().kinds.includes("river"));
  s.setSettings({kinds:["river"],modes:["locate"]});
  const q = s.question();
  assert.ok(q.card.trace);
  assert.ok(q.card.traceToleranceKm >= 10);
  assert.match(q.card.instructions, new RegExp(`stay within ${q.card.traceToleranceKm} km of it\\.$`));
  const path = [[8,48],[14,47],[25,45]];
  assert.equal(typeof s.check(q.token,{path}).correct,"boolean");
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
    assert.deepEqual(s.stats().studyPool, {places:10, cards:20, unseen:20, learning:0, review:0, byKind:[{kind:"city", cards:20, unseen:20, learning:0, review:0}]});
    assert.ok(activeCities().every(p => s.place(p.id).countryCode === "DE"));
    const legacy = s.exportData();
    delete legacy.settings.cityCountries;
    s.restore(legacy);
    assert.deepEqual(s.settings().cityCountries, ["DE"]);
    s.setSettings({cityCountries:[]});
    assert.equal(s.question().card, null);
    assert.deepEqual(s.stats().studyPool, {places:0, cards:0, unseen:0, learning:0, review:0, byKind:[]});
    assert.equal(s.cards().length, 40);
  } finally {
    s.db.close();
  }
});

test("desert cards check pins near the centre or inside the outline and keep their schedule when switched off", () => {
  const store = createStore(":memory:", []);
  try {
    store.setSettings({ kinds: ["desert"], modes: ["locate"] });
    const desert = store.place("desert-sahara");
    const { token, card: sahara } = store.question({ practice: true, placeId: desert.id, mode: "locate" });
    assert.equal(sahara.pinRadiusKm, 860);
    assert.match(sahara.instructions, /within 860 km of the centre counts/);
    const near = store.check(token, { point: [10, 23] });
    assert.equal(near.correct, true);
    assert.equal(typeof near.distanceKm, "number");
    assert.equal(near.place.pinRadiusKm, 860);
    // Inside the Sahara's outline, in Mauritania, but far from its centre.
    assert.equal(store.check(token, { point: [-15, 19] }).correct, false);
    assert.equal(store.check(token, { point: [2, 49] }).correct, false);
    const lut = store.question({ practice: true, placeId: "desert-dasht-e-lut", mode: "locate" });
    assert.equal(lut.card.pinRadiusKm, undefined);
    assert.equal(store.question({ practice: true, placeId: desert.id, mode: "identify" }).card.prompt, "Name the highlighted desert");
    assert.equal(store.check(lut.token, { point: store.place("desert-dasht-e-lut").center }).correct, true);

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

test("desert countries cards are optional, offer nearby countries and grade every tapped country", () => {
  const store = createStore(":memory:", "catalog");
  try {
    store.setSettings({ kinds: ["desert"], modes: ["locate", "identify"] });
    assert.equal(store.cards().filter(c => c.mode === "countries").length, 0);
    store.setSettings({ modes: ["locate", "identify", "countries"] });
    const deserts = store.places().filter(p => p.kind === "desert");
    assert.equal(store.cards().filter(c => c.mode === "countries").length, deserts.length);

    const sahara = store.place("desert-sahara");
    const q = store.question({ practice: true, placeId: sahara.id, mode: "countries" });
    assert.equal(q.card.prompt, "Which countries is the Sahara in?");
    assert.equal(q.card.geometry, null);
    // Every countries card asks on the whole world, with every country to choose from, whether
    // the place lies in many countries or in one.
    const simpson = store.question({ practice: true, placeId: "desert-simpson-desert", mode: "countries" });
    const allCountries = store.places().filter(p => p.kind === "country" && !p.archived).map(p => p.id).sort();
    for (const card of [q.card, simpson.card]) {
      assert.deepEqual(card.mapBounds, [-180, -85, 180, 85]);
      assert.deepEqual(card.countryChoices.map(c => c.id).sort(), allCountries);
    }
    assert.equal(store.check(simpson.token, { countries: ["australia"] }).correct, true);

    assert.equal(store.check(q.token, { countries: sahara.countries }).correct, true);
    // A country holding a sliver of the desert may be tapped too.
    assert.equal(store.check(q.token, { countries: [...sahara.countries, "eritrea"] }).correct, true);
    const wrong = store.check(q.token, { countries: [...sahara.countries.slice(1), "nigeria"] });
    assert.equal(wrong.correct, false);
    assert.deepEqual([wrong.countries.missing, wrong.countries.extra], [["algeria"], ["nigeria"]]);
    assert.equal(wrong.message, "You missed Algeria. The Sahara is not in Nigeria. The Sahara lies in Algeria, Chad, Egypt, " +
      "Libya, Mali, Mauritania, Morocco, Niger, Sahrawi Arab Democratic Republic, Sudan, and Tunisia.");
    assert.match(store.check(q.token, { reveal: true }).message, /^The Sahara lies in Algeria, [^.]*\.$/);
    assert.equal(wrong.place.geometry.type, sahara.geometry.type);
    assert.throws(() => store.check(q.token, { countries: [] }), /Tap the countries/);
    // Android 0.0.23 and older answer an unknown card mode with text.
    assert.equal(store.check(q.token, { text: "Algeria" }).correct, null);

    const thar = store.question({ practice: true, placeId: "desert-thar-desert", mode: "countries" });
    assert.equal(store.check(thar.token, { countries: ["pakistan", "india"] }).message,
      "That’s right: the Thar Desert lies in India and Pakistan.");
  } finally {
    store.db.close();
  }
});

test("a countries answer is logged with its tapped countries and restores from a backup", () => {
  const store = createStore(":memory:", "catalog"), copy = createStore(":memory:", "catalog");
  try {
    store.setSettings({ kinds: ["desert"], modes: ["countries"] });
    let q = store.question();
    while (q.card.mode !== "countries") {
      store.check(q.token, { reveal: true });
      store.review(q.token, 3);
      q = store.question();
    }
    const tapped = store.place(q.card.id.split(":")[0]).countries;
    store.check(q.token, { countries: tapped });
    store.review(q.token, 3);
    const backup = store.exportData();
    assert.deepEqual(JSON.parse(backup.studyLog.checks.at(-1).answer), { countries: tapped });
    copy.restore(backup);
    // A countries check recorded without its tapped countries restores too.
    backup.studyLog.checks.at(-1).answer = "{}";
    copy.restore(backup);
  } finally {
    store.db.close();
    copy.db.close();
  }
});

test("a line drawn in strokes is graded, logged with its strokes, and restores from a backup", () => {
  const store = createStore(":memory:", "catalog"), copy = createStore(":memory:", "catalog");
  try {
    store.setSettings({ kinds: ["river"], modes: ["locate"] });
    const q = store.question({ practice: true, placeId: "river-thames", mode: "locate" });
    assert.equal(q.card.trace, true);
    const paths = [[[-1.9, 51.68], [-1.0, 51.5]], [[-1.0, 51.5], [0.5, 51.47]]];
    assert.equal(store.check(q.token, { paths }).correct, true);
    const backup = store.exportData();
    assert.deepEqual(JSON.parse(backup.studyLog.checks.at(-1).answer), { paths });
    copy.restore(backup);
  } finally {
    store.db.close();
    copy.db.close();
  }
});

test("rivers and ranges have countries cards that ask where a river flows and where a range lies", () => {
  const store = createStore(":memory:", "catalog");
  try {
    store.setSettings({ kinds: ["river", "range"], modes: ["locate", "identify", "countries"] });
    const listed = store.places().filter(p => ["river", "range"].includes(p.kind) && p.countries?.length);
    assert.equal(store.cards().filter(c => c.mode === "countries").length, listed.length);
    // The Antarctic ranges lie in no country.
    assert.ok(!store.cards().some(c => c.id === "range-transantarctic-mountains:countries"));

    const danube = store.place("river-danube");
    const q = store.question({ practice: true, placeId: danube.id, mode: "countries" });
    assert.equal(q.card.prompt, "Which countries does the Danube flow through?");
    // Moldova holds under 1% of the Danube's length: a card accepts it but does not ask for it.
    assert.ok(danube.acceptedCountries.includes("moldova") && !danube.countries.includes("moldova"));
    assert.equal(store.check(q.token, { countries: [...danube.countries, "moldova"] }).correct, true);
    assert.equal(store.check(q.token, { countries: danube.countries.filter(id => id !== "hungary") }).message,
      "You missed Hungary. The Danube flows through Austria, Bulgaria, Croatia, Germany, Hungary, Romania, Serbia, Slovakia, and Ukraine.");

    assert.equal(store.question({ practice: true, placeId: "range-alps", mode: "locate" }).card.prompt, "Find the Alps");
    assert.equal(store.question({ practice: true, placeId: "range-alps", mode: "identify" }).card.prompt,
      "Name the highlighted mountain range");
    assert.equal(store.question({ practice: true, placeId: "river-danube", mode: "locate" }).card.prompt, "Find the Danube");
    const alps = store.question({ practice: true, placeId: "range-alps", mode: "countries" });
    assert.equal(alps.card.prompt, "Which countries are the Alps in?");
    assert.equal(store.check(alps.token, { countries: [...store.place("range-alps").countries, "liechtenstein"] }).message,
      "That’s right: the Alps lie in Austria, France, Germany, Italy, Slovenia, and Switzerland.");
    const alpsAgain = store.question({ practice: true, placeId: "range-alps", mode: "countries" });
    assert.equal(store.check(alpsAgain.token, { countries: ["austria", "france", "germany", "italy", "switzerland", "spain", "hungary"] }).message,
      "You missed Slovenia. The Alps are not in Spain or Hungary. The Alps lie in Austria, France, Germany, Italy, Slovenia, and Switzerland.");
    const kush = store.question({ practice: true, placeId: "range-hindu-kush", mode: "countries" });
    assert.equal(kush.card.prompt, "Which countries is the Hindu Kush in?");
    // A pin just west of the Cordillera Blanca, a range about 20 km wide, counts; one farther
    // away gives its distance from the range rather than the country it landed in.
    const blanca = store.place("range-cordillera-blanca");
    const west = blanca.geometry.coordinates.flat(2).reduce((a, b) => b[0] < a[0] ? b : a);
    const pinBlanca = (dx) => {
      const q = store.question({ practice: true, placeId: blanca.id, mode: "locate" });
      assert.equal(q.card.instructions, "Place a pin on the range. A pin within 25 km of it counts.");
      return store.check(q.token, { point: [west[0] - dx, west[1]] });
    };
    assert.equal(pinBlanca(0.1).correct, true);
    const far = pinBlanca(0.5);
    assert.equal(far.correct, false);
    assert.match(far.message, /^Your pin was \d+ km from the Cordillera Blanca\. Within 25 km counts\.$/);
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
    assert.deepEqual(pool.byKind, [{kind:"smallLake", cards:pool.cards, unseen:pool.cards - 1, learning:1, review:0}]);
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

test("vocabulary uses a separate optional queue and retains reviewed words across restore", () => {
  const {store} = openCollection();
  const restored = openCollection().store;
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
  const {store} = openCollection();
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
  const {store} = openCollection();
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
    assert.deepEqual(s.stats().studyPool.byKind, [{kind:"usState", cards:99, unseen:99, learning:0, review:0}]);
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
  const {store} = openCollection();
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
  const {store} = openCollection(1);
  const copy = createStore(":memory:");
  try {
    store.updatePlace("alpha", {aliases:["Another name"]});
    store.createPlace({...testPlaces[1], kind:"water"});
    store.createPlace({...testPlaces[2], geometry:{type:"Point", coordinates:[5,5]}});
    assert.ok(!store.cards().some(c => c.mode === "outline"));
    store.setSettings({modes:["identify","outline"]});
    assert.equal(store.question().card.mode,"identify");
    store.setSettings({activeDeck:"outlines", kinds:["water"]});
    assert.deepEqual(store.cards().filter(c => c.mode === "outline").map(c => c.place_id), ["alpha"]);
    const q = store.question();
    assert.deepEqual(q.card.geometry,square);
    assert.deepEqual(q.card.outline,outlineShape(square));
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
    store.createPlace(testPlaces[3]);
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
