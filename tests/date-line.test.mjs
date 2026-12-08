import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {cutEdges, crossesDateLine, outlineWithoutCuts} from "../src/dateLine.ts";
import {DatabaseSync} from "node:sqlite";
import {catalogFile} from "../server/catalog-file.mjs";

// Fiji's two pieces, cut along 180° and Natural Earth's -179.9751°.
const fiji = [
  [[[178,-17],[180,-17],[180,-16],[178,-16],[178,-17]]],
  [[[-179.9751,-17],[-179,-17],[-179,-16],[-179.9751,-16],[-179.9751,-17]]],
];

test("cut edges run along a ring's farthest longitude next to 180°", () => {
  assert.deepEqual([...cutEdges(fiji[0][0])], [2]);
  assert.deepEqual([...cutEdges(fiji[1][0])], [4]);
  assert.deepEqual([...cutEdges([[170,1],[172,1],[172,2],[170,2],[170,1]])], []);
});

test("a place cut on both sides of 180° leaves the cuts out of its outline", () => {
  assert.equal(crossesDateLine(fiji), true);
  assert.deepEqual(outlineWithoutCuts(fiji[0]), [[[178,-17],[180,-17]], [[180,-16],[178,-16],[178,-17]]]);
  // Asia ends at 180° without a piece beyond it, so its edge there is its border.
  assert.equal(crossesDateLine([fiji[0]]), false);
});

test("the maps leave cuts out of exactly the places that cross 180°", () => {
  const world = JSON.parse(readFileSync(new URL("../public/data/world.json", import.meta.url)));
  const grouped = new Set(world.boundaries.flatMap(b => b.members));
  const base = world.features.filter((f, i) => !grouped.has(i) && crossesDateLine(f.geometry.coordinates));
  // Android's DateLineTest checks the same three countries in its base map.
  assert.deepEqual(base.map(f => f.properties.name).sort(), ["Antarctica", "Fiji", "Russian Federation"]);
  const catalog = new DatabaseSync(catalogFile(), {readOnly:true});
  const places = catalog.prepare("SELECT data FROM places").all().map(r => JSON.parse(r.data)).filter(p => p.geometry?.type === "MultiPolygon" && crossesDateLine(p.geometry.coordinates));
  assert.deepEqual(places.map(p => p.id).sort(), ["antarctica", "arctic-ocean", "fiji", "melanesia", "oceania",
    "pacific-ocean", "polynesia", "range-transantarctic-mountains", "russia", "southern-ocean"]);
});
