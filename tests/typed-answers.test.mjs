// Typed answers: spellings, aliases and regional variants a typed name accepts.
import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../server/store.mjs";
import { checkAnswer } from "../server/answers.mjs";
import { validateGeometry } from "../server/geometry.mjs";
import { atlas, testPlaces } from "./fixtures/collection.mjs";

test("typing accepts case/accents/aliases but does not accept a different place", () => {
  const p = { ...testPlaces[0], name: "Curaçao", aliases: ["Curacao"] };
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
  const place = { ...testPlaces[0], name: "Grey Harbour", aliases: ["Centre Island"] };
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

test("a sea or an ocean accepts its name without the word Sea or Ocean", () => {
  const place = id => atlas.find(p => p.id === id);
  for (const [id, text] of [["mediterranean-sea", "Mediterranean"], ["pacific-ocean", "the Pacific"],
    ["caspian-sea", "The Caspian"], ["south-china-sea", "South China"], ["red-sea", "Red"]])
    assert.equal(checkAnswer(place(id), "identify", {text}).correct, true, text);
  for (const [id, text] of [["sea-of-japan", "Japan"], ["persian-gulf", "Persian"], ["pacific-ocean", "Atlantic"]])
    assert.equal(checkAnswer(place(id), "identify", {text}).correct, false, text);
});

test("deserts, rivers and ranges accept their name with or without the word for their kind", () => {
  const place = (name, kind) => ({name, kind, aliases:[]});
  for (const [p, text] of [[place("Sahara", "desert"), "Sahara Desert"], [place("Gobi Desert", "desert"), "the Gobi"],
    [place("Thames", "river"), "River Thames"], [place("Nile", "river"), "Nile River"], [place("Yellow River", "river"), "Yellow"],
    [place("Andes", "range"), "Andes Mountains"], [place("Atlas Mountains", "range"), "Atlas"], [place("Alaska Range", "range"), "Alaska"]])
    assert.equal(checkAnswer(p, "identify", {text}).correct, true, text);
  for (const [p, text] of [[place("Sahara", "desert"), "Desert"], [place("Nile", "river"), "Nile Desert"],
    [place("Thames", "river"), "River"], [place("Sahara", "country"), "Sahara Desert"]])
    assert.equal(checkAnswer(p, "identify", {text}).correct, false, text);
});

test("a close spelling of a sea's shorter name gets the spelling hint", t => {
  const store = createStore(":memory:", atlas.filter(p => p.id === "mediterranean-sea"));
  t.after(() => store.db.close());
  const q = store.question({practice:true, placeId:"mediterranean-sea", mode:"identify"});
  const result = store.check(q.token, {text:"Mediteranean"});
  assert.equal(result.correct, false);
  assert.equal(result.spellingHint, true);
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

test("lake names accept the geographic term on either end", () => {
  const lake = {name:"Lake Hammar",kind:"lake",aliases:[]};
  for (const text of ["Hammar Lake","The lake Hammar","Hammar"])
    assert.equal(checkAnswer(lake,"identify",{text}).correct,true);
  assert.equal(checkAnswer({...lake,name:"Hammar Lake"},"identify",{text:"Lake Hammar"}).correct,true);
  for (const text of ["Lake Hammer","Lake","Lake Huron"])
    assert.equal(checkAnswer(lake,"identify",{text}).correct,false);
});
