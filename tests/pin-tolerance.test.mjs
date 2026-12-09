// How far from a place a map pin may land and still count as right: inside the outline for
// most places, within 3 km of any coast or boundary for small places, within 25 km of the
// centre for cities, and within a distance that grows with the desert for large deserts.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {booleanPointInPolygon} from "@turf/boolean-point-in-polygon";
import {checkAnswer} from "../server/answers.mjs";

const places = JSON.parse(readFileSync(new URL("../data/places.json", import.meta.url), "utf8"));
const kmPerDegree = 6371 * Math.PI / 180;

function greatCircleKm(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin((b[1] - a[1]) * r / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin((b[0] - a[0]) * r / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Moves a point by east and north kilometres, across the date line if need be.
const offset = ([lon, lat], east, north) =>
  [(lon + east / (kmPerDegree * Math.cos(lat * Math.PI / 180)) + 540) % 360 - 180, lat + north / kmPerDegree];

const rings = place => (place.geometry.type === "MultiPolygon" ? place.geometry.coordinates : [place.geometry.coordinates]).flat();

// Distance to the outline, found by sampling every edge every 50 m: slow, but independent
// of the app's own measure.
function sampledDistanceKm(point, place) {
  let nearest = Infinity;
  for (const ring of rings(place)) for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1], b = ring[i], steps = Math.max(1, Math.ceil(greatCircleKm(a, b) / 0.05));
    for (let s = 0; s <= steps; s++)
      nearest = Math.min(nearest, greatCircleKm(point, [a[0] + (b[0] - a[0]) * s / steps, a[1] + (b[1] - a[1]) * s / steps]));
  }
  return nearest;
}

// The middle of a place's longest edge, and the direction that leaves the outline there.
function longestEdge(place) {
  let best;
  for (const ring of rings(place)) for (let i = 1; i < ring.length; i++) {
    const length = greatCircleKm(ring[i - 1], ring[i]);
    if (!best || length > best.length) best = {a:ring[i - 1], b:ring[i], length};
  }
  const middle = [(best.a[0] + best.b[0]) / 2, (best.a[1] + best.b[1]) / 2];
  const east = (best.b[0] - best.a[0]) * Math.cos(middle[1] * Math.PI / 180), north = best.b[1] - best.a[1];
  const size = Math.hypot(east, north);
  let out = [-north / size, east / size];
  if (booleanPointInPolygon(offset(middle, out[0] * 0.2, out[1] * 0.2), place.geometry)) out = [-out[0], -out[1]];
  return {...best, middle, out};
}

const pin = (place, point) => checkAnswer(place, "locate", {point}).correct;

test("a small place accepts a pin within 3 km of its coast, even off the middle of a long edge", () => {
  const small = places.filter(p => p.small);
  assert.ok(small.length >= 50);
  let testedOutside = 0;
  for (const place of small) {
    const edge = longestEdge(place);
    for (const km of [1, 2.5, 6, 12]) {
      const point = offset(edge.middle, edge.out[0] * km, edge.out[1] * km);
      const inside = booleanPointInPolygon(point, place.geometry), distance = sampledDistanceKm(point, place);
      if (Math.abs(distance - 3) < 0.1) continue;   // too close to the limit to call
      if (!inside && km <= 2.5) testedOutside++;
      assert.equal(pin(place, point), inside || distance <= 3,
        `${place.id}: pin ${km} km off its ${edge.length.toFixed(1)} km edge, ${distance.toFixed(2)} km from the outline`);
    }
  }
  assert.ok(testedOutside >= small.length, "most pins land outside the outline, so the tolerance is what decides");
});

test("a place that is not small accepts only pins inside its outline", () => {
  for (const id of ["france", "chile", "indonesia"]) {
    const place = places.find(p => p.id === id);
    assert.equal(place.small, false, id);
    const edge = longestEdge(place);
    assert.equal(pin(place, offset(edge.middle, edge.out[0] * 0.5, edge.out[1] * 0.5)), false, id);
    assert.equal(pin(place, offset(edge.middle, -edge.out[0] * 0.5, -edge.out[1] * 0.5)), true, id);
  }
});

test("a city accepts a pin within 25 km of its centre in any direction", () => {
  for (const center of [[13.405, 52.52], [-58.38, -34.6], [174.76, -36.85], [179.9, -16.5]]) {
    const city = {id:"city-test", kind:"city", geometry:{type:"Point", coordinates:center}};
    for (const [east, north] of [[1, 0], [0, 1], [-1, 0], [0, -1], [0.6, -0.8]]) {
      const near = offset(center, east * 24, north * 24), far = offset(center, east * 26, north * 26);
      const result = checkAnswer(city, "locate", {point:near});
      assert.equal(result.correct, true, `${center} ${east},${north}`);
      assert.match(result.message, /^Your pin was 24 km from the city center/);
      assert.equal(pin(city, far), false, `${center} ${east},${north}`);
    }
  }
});

test("a place with only an approximate marker leaves the judgement to the learner", () => {
  const marker = {id:"marker", kind:"water", geometry:{type:"Point", coordinates:[10, 10]}};
  assert.equal(pin(marker, [10, 10]), null);
  const approximate = {...places.find(p => p.id === "france"), approximate:true};
  assert.equal(pin(approximate, [100, 0]), null);
});

const deserts = new Map(JSON.parse(readFileSync(new URL("../server/physical-places.json", import.meta.url), "utf8"))
  .filter(p => p.kind === "desert").map(p => [p.id, p]));

test("a large desert takes a pin near its centre, and a small one a pin anywhere inside it", () => {
  const sahara = deserts.get("desert-sahara");
  assert.equal(sahara.pinRadiusKm, 860);
  const near = checkAnswer(sahara, "locate", {point:offset(sahara.center, 0, 850)});
  assert.equal(near.correct, true);
  assert.equal(near.distanceKm, 850);
  assert.match(near.message, /850 km from the centre of Sahara\. Within 860 km counts\./);
  // Inside the outline, but far from the middle: Nouakchott's desert hinterland.
  const edge = [-15.0, 19.0];
  assert.ok(booleanPointInPolygon(edge, sahara.geometry));
  assert.equal(checkAnswer(sahara, "locate", {point:edge}).correct, false);

  const lut = deserts.get("desert-dasht-e-lut");
  assert.equal(lut.pinRadiusKm, undefined);
  assert.equal(checkAnswer(lut, "locate", {point:lut.center}).correct, true);
  assert.equal(checkAnswer(lut, "locate", {point:offset(lut.center, 0, 400)}).correct, false);
});

test("every desert's centre lies inside it, and every distance-graded centre's pin counts", () => {
  for (const desert of deserts.values()) {
    assert.ok(booleanPointInPolygon(desert.center, desert.geometry), desert.name);
    assert.equal(checkAnswer(desert, "locate", {point:desert.center}).correct, true, desert.name);
  }
});
