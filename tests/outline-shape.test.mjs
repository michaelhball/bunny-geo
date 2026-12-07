import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { outlineShape } from "../server/outline-shape.mjs";

test("outlines keep islands across the date line together and preserve interior holes", () => {
  const ring = (west, east, south, north) => [
    [west,south], [east,south], [east,north], [west,north], [west,south],
  ];
  const {paths, viewBox} = outlineShape({type:"MultiPolygon", coordinates:[
    [ring(178,180,-1,1), ring(178.5,179,-0.5,0.5)],
    [ring(-180,-178,-1,1)],
  ]});
  assert.deepEqual(viewBox.split(" ").map(Number), [-8,-8,1016,516]);
  assert.equal(paths.length,2);
  assert.equal(paths[0].split("Z").length-1,2);
  assert.match(paths[1],/^M500\.00 500\.00L1000\.00/);
});

test("every seeded country has a finite, tightly fitted silhouette at any size", () => {
  const places = JSON.parse(readFileSync(new URL("../data/places.json",import.meta.url)));
  for (const country of places.filter(p => p.kind === "country")) {
    const {paths,viewBox} = outlineShape(country.geometry);
    const [, , width, height] = viewBox.split(" ").map(Number);
    assert.ok(paths.length && width > 16 && height > 16, country.id);
    assert.ok(Math.abs(Math.max(width,height)-1016) < 0.001,country.id);
    for (const path of paths) {
      assert.match(path,/^M.*Z$/,country.id);
      for (const [,x,y] of path.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)) {
        assert.ok(+x >= -0.01 && +x <= width-16+0.01, country.id);
        assert.ok(+y >= -0.01 && +y <= height-16+0.01, country.id);
      }
    }
  }
});

test("a distant islet can be zoomed out to without losing a large detached landmass", () => {
  const square = (x, side) => [[[x,0],[x+side,0],[x+side,side],[x,side],[x,0]]];
  const geometry = {type:"MultiPolygon",coordinates:[square(0,5),square(20,0.05)]};
  assert.ok(outlineShape(geometry).focusedViewBox);
  geometry.coordinates[1] = square(20,2);
  assert.equal(outlineShape(geometry).focusedViewBox,null);
});
