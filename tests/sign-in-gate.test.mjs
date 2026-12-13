import test from "node:test";
import assert from "node:assert/strict";
import {gatedFetch} from "../src/signInGate.ts";

// A page with fake fetch, storage, document and message events. Each fetch takes the next answer.
function page(responses) {
  const sent = [], stored = new Map(), frames = [], listeners = new Set();
  let reloads = 0;
  globalThis.fetch = async (url, init) => { sent.push({url, init}); return responses.shift(); };
  globalThis.sessionStorage = {getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value)};
  globalThis.location = {reload: () => reloads++};
  globalThis.addEventListener = (type, listener) => listeners.add(listener);
  globalThis.removeEventListener = (type, listener) => listeners.delete(listener);
  globalThis.document = {
    createElement: () => { const frame = {contentWindow: {}, removed: false, remove() { frame.removed = true; }}; return frame; },
    body: {append: frame => frames.push(frame)},
  };
  return {sent, frames, reloads: () => reloads,
    message: (source, data) => { for (const listener of [...listeners]) listener({source, data}); }};
}
const gateAnswer = () => new Response("Invalid GCIP ID token: empty token", {status: 401, headers: {"X-Goog-IAP-Generated-Response": "true"}});
const settle = () => new Promise(resolve => setImmediate(resolve));

test("a request that finds the sign-in session run out renews it in a hidden frame and goes again", async t => {
  t.mock.timers.enable({apis: ["setTimeout", "Date"], now: Date.parse("2026-12-13T12:00:00Z")});
  const p = page([gateAnswer(), gateAnswer(), gateAnswer(), new Response("", {status: 200}), new Response("{}", {status: 200}), new Response("{}", {status: 200})]);
  const reply = gatedFetch("/api/study/rate", {method: "POST", body: "{}"});
  const other = gatedFetch("/api/stats");
  await settle();
  // Both requests share one frame, which opens the site in the gate's refresh mode.
  assert.equal(p.frames.length, 1);
  assert.equal(p.frames[0].src, "/?gcp-iap-mode=DO_SESSION_REFRESH");
  assert.equal(p.frames[0].hidden, true);
  // The first check a second later still finds the gate closed; the second finds it open.
  t.mock.timers.tick(1000); await settle();
  t.mock.timers.tick(1000); await settle();
  assert.equal((await reply).status, 200);
  assert.equal((await other).status, 200);
  assert.deepEqual(p.sent.map(s => s.url), ["/api/study/rate", "/api/stats", "/favicon.svg", "/favicon.svg", "/api/study/rate", "/api/stats"]);
  assert.equal(p.sent[2].init.headers["X-Requested-With"], "XMLHttpRequest");
  assert.equal(p.sent[4].init.body, "{}");
  assert.equal(p.frames[0].removed, true);
  assert.equal(p.reloads(), 0);
});

test("a page reloads once when the sign-in page in the frame says the browser has to sign in again", async t => {
  t.mock.timers.enable({apis: ["setTimeout", "Date"], now: Date.parse("2026-12-13T12:00:00Z")});
  const p = page([gateAnswer(), gateAnswer()]);
  const reply = gatedFetch("/api/study/overview");
  await settle();
  // A message from anything other than the frame changes nothing.
  p.message({}, {bunnyGeoSignIn: "needed"});
  assert.equal(p.frames[0].removed, false);
  p.message(p.frames[0].contentWindow, {bunnyGeoSignIn: "needed"});
  await assert.rejects(reply, {status: 401});
  assert.equal(p.frames[0].removed, true);
  assert.equal(p.reloads(), 1);
  assert.equal(p.sent.length, 1);
  // The reloaded page still finds the gate closed: it shows the error instead of reloading again.
  const again = gatedFetch("/api/study/overview");
  await settle();
  p.message(p.frames[1].contentWindow, {bunnyGeoSignIn: "failed"});
  await assert.rejects(again, {status: 401});
  assert.equal(p.reloads(), 1);
});

test("a page reloads when the gate stays closed for ten seconds of renewal", async t => {
  t.mock.timers.enable({apis: ["setTimeout", "Date"], now: Date.parse("2026-12-13T12:00:00Z")});
  const p = page([gateAnswer(), ...Array.from({length: 10}, gateAnswer)]);
  const reply = assert.rejects(gatedFetch("/api/study/overview"), {status: 401});
  await settle();
  for (let second = 0; second < 10; second++) { t.mock.timers.tick(1000); await settle(); }
  await reply;
  assert.equal(p.sent.filter(s => s.url === "/favicon.svg").length, 10);
  assert.equal(p.frames[0].removed, true);
  assert.equal(p.reloads(), 1);
});

test("the app's own 401 and ordinary answers pass through without a frame or a reload", async () => {
  const p = page([new Response("{}", {status: 401}), new Response("{}", {status: 200})]);
  assert.equal((await gatedFetch("/api/study/rate", {method: "POST", headers: {"Content-Type": "application/json"}})).status, 401);
  assert.equal((await gatedFetch("/api/stats")).status, 200);
  assert.equal(p.reloads(), 0);
  assert.equal(p.frames.length, 0);
  assert.equal(p.sent[0].init.headers["Content-Type"], "application/json");
});
