// data/terrain.json describes the relief tiles in public/data/terrain. The website and the
// Android app choose tiles from it, so it has to name exactly the zoom levels on disk.
import test from "node:test";
import assert from "node:assert/strict";
import {readdirSync} from "node:fs";
import terrain from "../data/terrain.json" with {type:"json"};

const root = new URL("../public/data/terrain/", import.meta.url);

test("the terrain table names every relief tile set and zoom level on disk", () => {
  assert.deepEqual(readdirSync(root).filter(name => !name.includes(".")).sort(), Object.keys(terrain.tiles).sort());
  for (const [folder, set] of Object.entries(terrain.tiles)) {
    const zooms = readdirSync(new URL(folder + "/", root)).map(Number).sort((a, b) => a - b);
    assert.deepEqual(zooms, Array.from({length:set.maxZoom - set.minZoom + 1}, (_, i) => set.minZoom + i), folder);
    const [west, south, east, north] = set.extent;
    assert.ok(west < east && south < north, folder);
  }
  const heights = terrain.meshColours.map(([height]) => height);
  assert.deepEqual(heights, [...heights].sort((a, b) => a - b));
});
