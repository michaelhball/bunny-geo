import assert from "node:assert/strict";
import test from "node:test";
import world from "../public/data/world.json" with { type: "json" };
import places from "../data/places.json" with { type: "json" };
import { indexCountryBoundaries } from "../src/mapBoundaries.ts";

test("whole-country outlines follow the card geometry and preserve separately studied borders", () => {
  const lookup = indexCountryBoundaries(world);
  const polygons = id => places.find(place => place.id === id).geometry.coordinates;
  for (const [id, members] of [
    ["somalia", ["Puntland", "Somalia"]],
    ["serbia", ["Vojvodina", "Serbia"]],
    ["bosnia-and-herzegovina", ["Federation of Bosnia and Herzegovina", "Republic Srpska", "Brcko District"]],
  ]) {
    const boundary = lookup(polygons(id));
    assert.deepEqual(boundary.members.map(i => world.features[i].properties.name), members);
    assert.ok(boundary.inner.length && boundary.outer.length);
    assert.equal(lookup([polygons(id)[0]]), undefined);
  }
  for (const id of ["kosovo", "somaliland"]) assert.equal(lookup(polygons(id)), undefined);
});

test("the atlas draws the outlines of breakaway regions inside the country that claims them", () => {
  // A point is drawn when a country outline or a breakaway border passes through it.
  const key = p => p.join(",");
  const grouped = new Set(world.boundaries.flatMap(b => b.members));
  const drawn = new Set([
    ...world.features.filter((_, i) => !grouped.has(i)).flatMap(f => f.geometry.coordinates.flat(2)),
    ...world.boundaries.flatMap(b => [...b.outer, ...b.inner].flat()),
    ...world.breakawayBorders.flat(),
  ].map(key));
  for (const id of ["abkhazia", "south-ossetia", "transnistria"]) {
    const outline = places.find(place => place.id === id).geometry.coordinates.flatMap(poly => poly[0]);
    // Points within about 1 km of the country's own border fall to that border.
    assert.ok(outline.filter(p => drawn.has(key(p))).length >= 0.9 * outline.length, id);
  }
});

test("the base lake layer includes the complete study shorelines at world zoom", () => {
  const rings = new Set(world.lakes.filter(b => b.minZoom === 0)
    .flatMap(b => b.geometry.coordinates).map(poly => JSON.stringify(poly)));
  for (const id of ["aral-sea", "dead-sea", "sea-of-galilee"]) {
    const place = places.find(p => p.id === id);
    for (const polygon of place.geometry.coordinates) assert.ok(rings.has(JSON.stringify(polygon)), id);
  }
});

test("the atlas shows interior US borders along the state card polygons", async () => {
  const {default: states} = await import("../server/us-states.json", {with:{type:"json"}});
  const vertices = new Set(world.subdivisionBorders.USA.flat().map(p => p.join(",")));
  assert.equal(states.length, 50);
  for (const state of states.filter(p => !["alaska","hawaii"].includes(p.id))) {
    assert.ok(state.geometry.coordinates.some(poly => poly[0].some(p => vertices.has(p.join(",")))), state.name);
  }
  const edgeKey = (a,b) => [a.join(","),b.join(",")].sort().join("/");
  const edges = new Set();
  for (const line of world.subdivisionBorders.USA) {
    for (let i = 1; i < line.length; i++) {
      const key = edgeKey(line[i-1], line[i]);
      assert.ok(!edges.has(key), "draw each shared edge once");
      edges.add(key);
    }
  }
});

test("state and province outlines end at the shore of the lakes on their edges and keep lakes inside them", async () => {
  const {booleanPointInPolygon} = await import("@turf/boolean-point-in-polygon");
  const {default: states} = await import("../server/us-states.json", {with:{type:"json"}});
  const {default: canada} = await import("../server/canada-provinces.json", {with:{type:"json"}});
  const holding = point => [...states, ...canada].filter(p => booleanPointInPolygon(point, p.geometry)).map(p => p.name);
  // Lake Superior, Lake Michigan, Lake Huron, Lake Erie, Lake Ontario, and Saginaw Bay.
  for (const point of [[-87.5, 47.5], [-87, 43.5], [-82.5, 44.5], [-81.5, 42.2], [-77.8, 43.6], [-83.6, 43.9]])
    assert.deepEqual(holding(point), [], point.join(","));
  // Michigan's Lower Peninsula, Isle Royale, the Great Salt Lake, and Lake Winnipeg.
  for (const [point, name] of [[[-84.6, 43.5], "Michigan"], [[-88.9, 48], "Michigan"], [[-112.5, 41.1], "Utah"], [[-97.5, 52.5], "Manitoba"]])
    assert.deepEqual(holding(point), [name], name);
});

test("Canadian and Australian card outlines use the permanent atlas borders", async () => {
  const {default: canada} = await import("../server/canada-provinces.json", {with:{type:"json"}});
  const {default: australia} = await import("../server/australia-states.json", {with:{type:"json"}});
  for (const [country, places, islands] of [
    ["CAN",canada,["Prince Edward Island"]],
    ["AUS",australia,["Tasmania"]],
  ]) {
    const vertices = new Set(world.subdivisionBorders[country].flat().map(p => p.join(",")));
    for (const p of places.filter(p => !islands.includes(p.name))) {
      assert.ok(p.geometry.coordinates.some(poly => poly[0].some(v => vertices.has(v.join(",")))), p.name);
    }
  }
});

test("the first atlas tier preserves islands, holes, country matches and visible lake bands", async () => {
  const {worldOverview} = await import("../src/worldOverview.ts");
  const overview = worldOverview(world);
  assert.deepEqual(overview.lakes.map(b => b.minZoom), world.lakes.filter(b => b.minZoom <= 3).map(b => b.minZoom));
  assert.deepEqual(overview.features.map(f => f.properties), world.features.map(f => f.properties));
  for (const [i, feature] of overview.features.entries()) {
    const original = world.features[i].geometry.coordinates;
    assert.deepEqual(feature.geometry.coordinates.map(p => p.length), original.map(p => p.length));
    for (const polygon of feature.geometry.coordinates) for (const ring of polygon) {
      assert.ok(ring.length >= 4);
      assert.deepEqual(ring[0], ring.at(-1));
    }
  }
  assert.ok(indexCountryBoundaries(overview)(places.find(p => p.id === "somalia").geometry.coordinates));
  assert.ok(JSON.stringify(overview).length < JSON.stringify(world).length / 4);
});
