import test from "node:test";
import assert from "node:assert/strict";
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
    assert.equal(countries.length,2);
    assert.ok(countries.every(p => !("name" in p)));
    assert.deepEqual(solved,[]);
    const answer = (countryId,text) => game.answer("americas",{countryId,text,round});
    assert.equal(answer("one","Alpha").correct,false);
    assert.throws(()=>answer("three","Other"),/Select/);
    assert.throws(()=>game.restart("americas",{round}),/Finish/);
    assert.equal(answer("one","Zed").correct,true);
    assert.equal(answer("one","Zed").solved.length,1);
    assert.deepEqual(game.open("pacific").solved,[]);
    assert.deepEqual(answer("two","Alpha").solved.map(p=>p.name),["Alpha","Zulu"]);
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
