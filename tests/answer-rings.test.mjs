import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {answerParts, answerRings} from "../src/answerRings.ts";

test("the Cook Islands show distinct island groups at world zoom and real coastlines up close", () => {
  const countries = JSON.parse(readFileSync(new URL("../data/places.json", import.meta.url)));
  const cook = countries.find(p => p.id === "cook-islands");
  const parts = answerParts(cook.geometry.coordinates.map(p => p[0]));
  const rings = answerRings(parts, 3.5, cook.small);
  assert.ok(rings.length > 1 && rings.length < parts.length);
  assert.ok(rings.some(p => p.lat < -20) && rings.some(p => p.lat > -12));
  assert.deepEqual(answerRings(parts, 5000, cook.small), []);
  const canada = countries.find(p => p.id === "canada");
  assert.deepEqual(answerRings(answerParts(canada.geometry.coordinates.map(p => p[0])),3.5,false),[]);
});
