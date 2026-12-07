// Collections for store tests: five made-up countries that share one square outline, a
// store whose clock the test moves, and the bundled atlas.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createStore} from "../../server/store.mjs";

/** The bundled seed, data/places.json. */
export const atlas = JSON.parse(readFileSync(new URL("../../data/places.json", import.meta.url), "utf8"));

/** A 10° square with its south-west corner at 0°, 0°: the outline every made-up place has. */
export const square = {type:"Polygon", coordinates:[[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]]};

/** Made-up countries named after their IDs. */
export const testPlaces = ["alpha", "bravo", "charlie", "delta", "echo"].map(id => ({
  id, name:id, kind:"country", region:"Test", info:"", aliases:[], tags:[], geometry:square, center:[5, 5],
}));

/** An in-memory collection of the first `count` made-up places. Its clock starts at 10:00 local time on 2026-11-09. */
export function openCollection(count = 5) {
  let now = new Date("2026-11-09T10:00:00");
  const store = createStore(":memory:", testPlaces.slice(0, count), () => new Date(now));
  return {
    store,
    setTime: (d) => (now = new Date(d)),
    advance: (ms) => (now = new Date(+now + ms)),
  };
}

/** Answers the current question correctly and rates it. */
export function answer(s, rating = 3) {
  const q = s.question();
  assert.ok(q.card);
  s.check(q.token, q.card.mode === "locate" ? {point:[5, 5]} : {text:q.card.id.split(":")[0]});
  return {q, result:s.review(q.token, rating)};
}
