import test from "node:test";
import assert from "node:assert/strict";
import {gatedFetch} from "../src/signInGate.ts";

function page(responses) {
  const sent = [], stored = new Map();
  let reloads = 0;
  globalThis.fetch = async (url, init) => { sent.push({url, init}); return responses.shift(); };
  globalThis.sessionStorage = {getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value)};
  globalThis.location = {reload: () => reloads++};
  return {sent, reloads: () => reloads};
}
const gateAnswer = () => new Response("Invalid GCIP ID token: empty token", {status: 401, headers: {"X-Goog-IAP-Generated-Response": "true"}});

test("a page whose sign-in session ran out reloads once to renew it, and keeps the error if the gate stays closed", async () => {
  const p = page([gateAnswer(), gateAnswer()]);
  await assert.rejects(gatedFetch("/api/study/overview"), {status: 401});
  assert.equal(p.reloads(), 1);
  assert.equal(p.sent[0].init.headers["X-Requested-With"], "XMLHttpRequest");
  // The reloaded page still finds the gate closed: it shows the error instead of reloading again.
  await assert.rejects(gatedFetch("/api/study/overview"), {status: 401});
  assert.equal(p.reloads(), 1);
});

test("the app's own 401 and ordinary answers pass through without a reload", async () => {
  const p = page([new Response("{}", {status: 401}), new Response("{}", {status: 200})]);
  assert.equal((await gatedFetch("/api/study/rate", {method: "POST", headers: {"Content-Type": "application/json"}})).status, 401);
  assert.equal((await gatedFetch("/api/stats")).status, 200);
  assert.equal(p.reloads(), 0);
  assert.equal(p.sent[0].init.headers["Content-Type"], "application/json");
});
