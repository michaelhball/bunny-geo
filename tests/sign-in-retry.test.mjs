import test from "node:test";
import assert from "node:assert/strict";
import {RETRY_DELAYS, retryLater} from "../deploy/signin/retry.js";

test("a recoverable sign-in failure is retried after a pause, twice at most", async () => {
  const waits = [];
  let retried = 0;
  const error = {code: "unavailable", retry: async () => { retried += 1; }};
  const wait = async ms => { waits.push(ms); };
  assert.equal(retryLater(error, 0, wait), true);
  assert.equal(retryLater(error, 1, wait), true);
  assert.equal(retryLater(error, 2, wait), false);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(waits, RETRY_DELAYS);
  assert.equal(retried, 2);
});

test("a failure without a retry is shown at once, and a failed retry is not an unhandled rejection", async () => {
  assert.equal(retryLater({code: "auth/user-disabled"}, 0, async () => {}), false);
  assert.equal(retryLater({code: "unknown", retry: async () => { throw Error("still failing"); }}, 0, async () => {}), true);
  await new Promise(resolve => setImmediate(resolve));
});
