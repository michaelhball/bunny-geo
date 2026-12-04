import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createStore} from "../server/store.mjs";

test("continent rounds select by country, persist and replay independently of study", () => {
  const country = (id,name,region) => ({id,name,region,kind:"country",geometry:{type:"Polygon",coordinates:[[[0,0],[1,0],[0,1],[0,0]]]}});
  const store = createStore(":memory:",[
    {...country("one","Zulu","North America"),aliases:["Zed"]},country("two","Alpha","South America"),
    country("three","Other","Oceania"),{...country("four","Island","North America"),kind:"territory"}
  ]);
  const game = store.continents;
  try {
    const before = store.exportData();
    const {round,countries,solved} = game.open("americas");
    assert.equal(countries.length,3);
    assert.ok(countries.every(p => !("name" in p)));
    assert.deepEqual(solved,[]);
    const answer = (countryId,text) => game.answer("americas",{countryId,text,round});
    assert.equal(answer("one","Alpha").correct,false);
    assert.throws(()=>answer("three","Other"),/Select/);
    assert.equal(answer("one","Zed").correct,true);
    assert.equal(answer("one","Zed").solved.length,1);
    assert.deepEqual(game.open("pacific").solved,[]);
    assert.deepEqual(answer("two","Alpha").solved.map(p=>p.name),["Alpha","Zulu"]);
    assert.equal(answer("four","Island").complete,true);
    const saved = store.exportData();
    for(const field of ["cards","reviews","studyLog","settings"]) assert.deepEqual(saved[field],before[field]);
    assert.equal(game.open("americas").complete,true);
    assert.notEqual(game.restart("americas",{round}).round,round);
    assert.throws(()=>answer("one","Zed"),/changed/);
    store.restore(saved);
    assert.equal(game.open("americas").complete,true);
    assert.throws(()=>store.restore({...saved,continentGame:[{region:"typo"}]}),/continent game/);
    assert.equal(game.open("americas").complete,true);
    delete saved.continentGame;
    store.restore(saved);
    assert.deepEqual(game.open("americas").solved,[]);
  } finally {store.db.close();}
});

test("Europe replaces a previously solved UK with four independently named countries", () => {
  const names = ["United Kingdom","England","Scotland","Wales","Northern Ireland","Ireland","Jersey"];
  const seed = names.map(name => ({
    id:name.toLowerCase().replaceAll(" ","-"),name,region:"Europe",
    kind:["United Kingdom","Ireland"].includes(name) ? "country" : "territory",
    geometry:{type:"Polygon",coordinates:[[[0,0],[1,0],[0,1],[0,0]]]},
  }));
  const store = createStore(":memory:",seed);
  try {
    const save = store.exportData();
    save.continentGame = [{region:"europe",round:"existing",solved:["ireland","united-kingdom"]}];
    store.restore(save);
    const cardsBeforePlaying = store.cards();
    const game = store.continents.open("europe");
    assert.deepEqual(game.countries.map(p=>p.id),["england","scotland","wales","northern-ireland","ireland","jersey"]);
    assert.deepEqual(game.solved,[{id:"ireland",name:"Ireland"}]);
    const answer = (countryId,text) => store.continents.answer("europe",{round:game.round,countryId,text});
    assert.equal(answer("scotland","Wales").correct,false);
    assert.equal(answer("wales","United Kingdom").correct,false);
    for (const name of ["Wales","England","Northern Ireland","Scotland","Jersey"])
      assert.equal(answer(name.toLowerCase().replaceAll(" ","-"),name).correct,true);
    assert.equal(store.continents.open("europe").complete,true);
    assert.deepEqual(store.cards(),cardsBeforePlaying);
  } finally {store.db.close();}
});

test("misspellings get a retry cue without credit or disclosure; another real country is a different guess", () => {
  const seed = [
    ["Liechtenstein",[]], ["Switzerland",[]], ["Iran",[]], ["Iraq",[]],
    ["Czech Republic",["Czechia"]], ["Niger",[]], ["Nigeria",[]],
  ].map(([name,aliases])=>({id:name.split(" ")[0].toLowerCase(),name,aliases,kind:"country",region:"Europe",
    geometry:{type:"Polygon",coordinates:[[[0,0],[1,0],[0,1],[0,0]]]}}));
  const store=createStore(":memory:",seed);
  try {
    const q = (countryId,text) => store.continents.answer("europe",{round:"first",countryId,text});
    for(const [id,text] of [["liechtenstein","Lichtenstein"],["switzerland","Switzrelad"],["czech","Czehc ia"]]) {
      const r=q(id,text);
      assert.equal(r.spellingHint,true,text);assert.equal(r.correct,false);
      assert.deepEqual(r.solved,[]);
    }
    for(const [id,text] of [["iran","Iraq"],["nigeria","Niger"],["liechtenstein","France"]]) {
      assert.equal(q(id,text).spellingHint,false);
    }
    assert.equal(q("liechtenstein","Liechtenstein").correct,true);
  } finally {store.db.close();}
});

test("a regional spelling of an alias solves the country on the first attempt", t => {
  const store = createStore(":memory:", [{id:"island", name:"Island", aliases:["Harbour Island"],
    kind:"territory", region:"Europe", geometry:{type:"Polygon",coordinates:[[[0,0],[1,0],[0,1],[0,0]]]}}]);
  t.after(() => store.db.close());
  const result = store.continents.answer("europe",{round:"first",countryId:"island",text:"Harbor Island"});
  assert.equal(result.correct,true);
  assert.equal(result.spellingHint,false);
  assert.deepEqual(result.solved,[{id:"island",name:"Island"}]);
});

test("the five game maps cover every seeded country and territory exactly once, excluding areas covered by their constituents", () => {
  const seed=JSON.parse(readFileSync(new URL("../data/places.json",import.meta.url)));
  const store=createStore(":memory:",seed);
  try {
    const game=store.continents;
    const rosters=Object.fromEntries(game.regions().map(r=>[r.id, game.open(r.id).countries.map(c=>c.id)]));
    const expected=seed.filter(p=>["country","territory"].includes(p.kind) && !["united-kingdom","hispaniola"].includes(p.id)).map(p=>p.id);
    assert.deepEqual(Object.values(rosters).flat().sort(),expected.sort());
    for(const id of ["aruba","curacao","saint-martin","sint-maarten","french-guiana","haiti","dominican-republic"])
      assert.ok(rosters.americas.includes(id),id);
    for(const id of ["guam","northern-mariana-islands","new-caledonia","french-polynesia"])
      assert.ok(rosters.pacific.includes(id),id);
  } finally {store.db.close();}
});
