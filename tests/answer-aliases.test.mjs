import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {checkAnswer} from "../server/answers.mjs";
import {placeRecord} from "../server/catalog.mjs";

const seed = new Map(JSON.parse(readFileSync(new URL("../data/places.json", import.meta.url), "utf8")).map(p => [p.id, placeRecord(p)]));
const table = JSON.parse(readFileSync(new URL("../data/answer-aliases.json", import.meta.url), "utf8"));

test("every name in the alias table is an accepted answer for its seed place", () => {
  for (const [id, names] of Object.entries(table)) {
    const place = seed.get(id);
    assert.ok(place, id);
    for (const name of names) assert.equal(checkAnswer(place, "identify", {text:name}).correct, true, `${id}: ${name}`);
  }
});

test("every other name of a river, range or desert is an accepted answer, as is Rockies for the Rocky Mountains", () => {
  const physical = new Map(JSON.parse(readFileSync(new URL("../server/physical-places.json", import.meta.url), "utf8")).map(p => [p.id, p]));
  const names = JSON.parse(readFileSync(new URL("../data/physical-aliases.json", import.meta.url), "utf8"));
  for (const [id, list] of Object.entries(names)) {
    assert.deepEqual(physical.get(id)?.aliases, list, id);
    for (const text of list) assert.equal(checkAnswer(physical.get(id), "identify", {text}).correct, true, `${id}: ${text}`);
  }
  const rockies = physical.get("range-rocky-mountains");
  for (const text of ["Rockies", "the rockies", "Rocky Mountains", "Rocky"]) assert.equal(checkAnswer(rockies, "identify", {text}).correct, true, text);
});

test("Sea of Cortez names the Gulf of California", () => {
  const gulf = seed.get("gulf-of-california");
  for (const text of ["Sea of Cortez", "sea of cortez", "Gulf of California", "Golfo de California"])
    assert.equal(checkAnswer(gulf, "identify", {text}).correct, true, text);
});

test("EU names the European Union in any case", () => {
  const union = seed.get("european-union");
  for (const text of ["EU", "eu", "European Union"]) assert.equal(checkAnswer(union, "identify", {text}).correct, true, text);
  assert.equal(checkAnswer(union, "identify", {text:"Europe"}).correct, false);
});
