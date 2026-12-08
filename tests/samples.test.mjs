// The JSON samples in tests/samples are server replies the Android tests replay from a fake
// server. These tests produce each reply with the real server code and require it to equal
// the sample, so the phone's tests stay true to what the server sends.
import test from "node:test";
import assert from "node:assert/strict";
import {existsSync, readFileSync, writeFileSync} from "node:fs";
import {request as httpRequest} from "node:http";
import {generateKeyPair, SignJWT} from "jose";
import {createStore} from "../server/store.mjs";
import {errorReply} from "../server/errors.mjs";
import {webAccounts} from "../server/web-accounts.mjs";
import {startServer} from "./fixtures/server.mjs";

// Set GEO_WRITE_SAMPLES=1 to rewrite the samples from the server's current replies.
function matchesSample(name, reply) {
  const file = new URL(`samples/${name}.json`, import.meta.url);
  if (process.env.GEO_WRITE_SAMPLES) {
    const sample = {...(existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}), reply};
    writeFileSync(file, JSON.stringify(sample, null, 2) + "\n");
  }
  assert.deepEqual(reply, JSON.parse(readFileSync(file, "utf8")).reply, name);
}
const sample = name => JSON.parse(readFileSync(new URL(`samples/${name}.json`, import.meta.url), "utf8"));
const failure = action => { try { action(); } catch (error) { const {status, data:body} = errorReply(error); return {status, body}; } throw Error("expected a failure"); };
const place = id => ({id, name:id[0].toUpperCase() + id.slice(1), region:"World", kind:"country", geometry:{type:"Point", coordinates:[1, 1]}});

test("device-reviews: one review applies, one conflicts with a review from another phone, one names an unknown card", t => {
  const {request} = sample("device-reviews");
  const cloud = createStore(":memory:", [place("alpha"), place("bravo")], () => new Date("2026-07-14T10:00:00Z"));
  t.after(() => cloud.db.close());
  cloud.setSettings({modes:["identify"]});
  // Another phone already rated bravo, so this phone's rating of bravo from the same starting schedule conflicts.
  const other = "22222222-2222-4222-8222-222222222222";
  cloud.linkDevice({profile:other, settings:cloud.settings()});
  const bravo = request.events.find(e => e.cardId === "bravo:identify");
  assert.equal(cloud.importDeviceReviews({profile:other, events:[{...bravo, id:"00000000-0000-4000-8000-0000000000b0"}]}).receipts[0].status, "applied");
  cloud.linkDevice({profile:request.profile, settings:cloud.settings()});
  matchesSample("device-reviews", {status:200, body:cloud.importDeviceReviews(request)});
});

test("device-changes: a page of the account's ratings, which another phone uploaded, for a phone that pulls from the start", t => {
  const {request} = sample("device-reviews");
  const cloud = createStore(":memory:", [place("alpha"), place("bravo")], () => new Date("2026-07-14T10:00:00Z"));
  t.after(() => cloud.db.close());
  cloud.setSettings({modes:["identify"], timeZone:"Europe/Berlin"});
  cloud.linkDevice({profile:request.profile, settings:cloud.settings()});
  cloud.importDeviceReviews(request);
  const phone = "33333333-3333-4333-8333-333333333333";
  cloud.linkDevice({profile:phone, settings:cloud.settings()});
  matchesSample("device-changes", {status:200, body:cloud.deviceChanges({profile:phone, since:0, games:[]})});
});

test("offline-review-refused: a downloaded question uploaded again with a different answer", t => {
  let now = new Date(2026, 9, 24, 12, 0);
  const s = createStore(":memory:", [place("alpha")], () => now);
  t.after(() => s.db.close());
  s.setSettings({modes:["identify"]});
  const [q] = s.offlinePack().questions;
  const event = {token:q.token, answer:{text:"Alpha"}, rating:3, startedAt:now.toISOString(),
    reviewedAt:new Date(+now + 5000).toISOString(), elapsedMs:2000};
  now = new Date(+now + 8000);
  s.syncOffline(event);
  matchesSample("offline-review-refused", failure(() => s.syncOffline({...event, answer:{reveal:true}})));
});

test("request-fault: a rating outside 1 to 4", t => {
  const s = createStore(":memory:", [place("alpha")]);
  t.after(() => s.db.close());
  const q = s.question();
  s.check(q.token, {reveal:true});
  matchesSample("request-fault", failure(() => s.review(q.token, 7)));
});

test("sign-in-rejected: a Google account the website does not know", async () => {
  const audience = "/projects/123/locations/europe-west1/services/web";
  const {privateKey, publicKey} = await generateKeyPair("ES256");
  const identify = webAccounts({audience, owner:{subject:"101", email:"owner@example.com"}, keys:publicKey});
  const stranger = await new SignJWT({sub:"999", email:"stranger@example.com", iss:"https://cloud.google.com/iap", aud:audience,
    iat:Math.floor(Date.now() / 1000), exp:Math.floor(Date.now() / 1000) + 300})
    .setProtectedHeader({alg:"ES256", kid:"test-only"}).sign(privateKey);
  const error = await identify(stranger).then(() => assert.fail("expected a rejection"), e => e);
  const {status, data:body} = errorReply(error);
  matchesSample("sign-in-rejected", {status, body});
});

test("unrecognized-host: a request addressed to a host the server does not serve", async t => {
  const {base} = await startServer(t);
  const port = new URL(base).port;
  // fetch cannot set Host, so send the request by hand.
  const reply = await new Promise((resolve, reject) =>
    httpRequest({host:"127.0.0.1", port, path:"/api/stats", headers:{Host:"elsewhere.test"}}, res => {
      let text = ""; res.on("data", chunk => text += chunk); res.on("end", () => resolve({status:res.statusCode, body:JSON.parse(text)}));
    }).on("error", reject).end());
  matchesSample("unrecognized-host", reply);
});
