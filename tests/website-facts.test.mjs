// Place facts, which only the website shows: review, drafts and publication.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createStore } from "../server/store.mjs";
import { atlas, testPlaces, openCollection } from "./fixtures/collection.mjs";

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

test("fact review includes custom places before candidates exist", () => {
  const s=createStore(":memory:",testPlaces);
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

test("all river fact choices are available before their cards are enabled", () => {
  const {store} = openCollection();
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

test("every fact and candidate gives its measurements in metric units", () => {
  const facts = Object.entries(JSON.parse(readFileSync(new URL("../data/approved-facts.json", import.meta.url))));
  const candidates = JSON.parse(readFileSync(new URL("../server/fact-candidates.json", import.meta.url)))
    .flatMap(p => p.options.map(o => [p.id, o]));
  // A number or an amount word before the unit, so "both feet" and "a bird's foot" stay allowed.
  const imperial = /\b(?:\d[\d,.]*|a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|several|many|million|billion|hundreds of|thousands of)[ -](?:feet|foot|ft|miles?|inch(?:es)?|yards?|acres?|gallons?|ounces?|pounds?|lbs?|tons?)\b|\bmph\b|°F|\bfahrenheit\b|\bsquare miles?\b|\ba mile\b/i;
  const found = [...facts, ...candidates].filter(([, f]) => imperial.test(f.text)).map(([id, f]) => `${id}: ${f.text}`);
  assert.deepEqual(found, []);
});
