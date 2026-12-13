// Opens the built website in Chrome at desktop, phone and tablet sizes against a local
// server with a new collection, studies one card at each size, and fails on any browser
// error: a console error, an uncaught exception, a failed request, or an error response.
// Run after `npm run build` with `npm run test:browser`. Uses the installed Chrome.
import test, {before, after} from "node:test";
import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import path from "node:path";
import {chromium} from "playwright-core";
import {root, startServer} from "../fixtures/server.mjs";

const sizes = [
  {name:"desktop", viewport:{width:1440, height:900}},
  {name:"phone", viewport:{width:390, height:844}, deviceScaleFactor:3, isMobile:true, hasTouch:true},
  {name:"tablet", viewport:{width:820, height:1180}, deviceScaleFactor:2, isMobile:true, hasTouch:true},
];

// One server and one browser serve every size.
let server, base, browser;
before(async () => {
  assert.ok(existsSync(path.join(root, "dist/index.html")), "Build the website first with npm run build.");
  server = await startServer();
  base = server.base;
  browser = await chromium.launch({channel:"chrome", headless:true});
});
after(async () => { await browser?.close(); await server?.stop(); });

const stats = async () => (await fetch(base + "/api/stats")).json();

for (const size of sizes) {
  test(`the website studies a card without browser errors on a ${size.name}`, {timeout:60000}, async t => {
    const context = await browser.newContext({...size, name:undefined});
    t.after(() => context.close());
    const page = await context.newPage();
    const errors = [];
    page.on("console", message => { if (message.type() === "error") errors.push("console: " + message.text()); });
    page.on("pageerror", error => errors.push("exception: " + error.message));
    page.on("requestfailed", request => errors.push(`request failed: ${request.url()} ${request.failure()?.errorText}`));
    page.on("response", response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`); });

    const before = (await stats()).today;
    await page.goto(base + "/");
    await page.getByRole("button", {name:/Start studying/}).click();
    await page.getByRole("button", {name:/show answer/i}).click();
    await page.getByRole("button", {name:/^Next/}).click();
    await page.waitForFunction(async ([url, count]) =>
      (await (await fetch(url)).json()).today > count, [base + "/api/stats", before]);
    // The next card, or the end of today's cards, appears after the rating.
    await page.getByRole("button", {name:/show answer/i}).or(page.getByRole("button", {name:/Start studying/})).first().waitFor();
    assert.equal((await stats()).today, before + 1);
    assert.deepEqual(errors, []);
  });
}

// Collects every question prompt and answer title in the study replies a page receives.
function studyWords(page) {
  const words = {prompts:new Set(), titles:new Set()};
  const collect = value => {
    if (!value || typeof value !== "object") return;
    if (typeof value.prompt === "string") words.prompts.add(value.prompt);
    if (typeof value.title === "string") words.titles.add(value.title);
    Object.values(value).forEach(collect);
  };
  page.on("response", async response => {
    if (response.url().includes("/api/study/") && response.ok()) collect(await response.json().catch(() => null));
  });
  return words;
}

test("every deck shows the question and answer wording the study engine sends", {timeout:120000}, async t => {
  const {decks, modes, ratingButtons} = await import("../../server/card-modes.mjs");
  const context = await browser.newContext({viewport:{width:1440, height:900}});
  t.after(() => context.close());
  const settings = body => fetch(base + "/api/settings", {method:"PATCH", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)});
  assert.equal((await settings({modes})).status, 200);
  for (const deck of decks) {
    assert.equal((await settings({activeDeck:deck.id})).status, 200, deck.id);
    const page = await context.newPage();
    const words = studyWords(page);
    await page.goto(base + "/");
    await page.getByRole("button", {name:/Start studying/}).click();
    const prompt = (await page.locator(".study-copy h2").textContent()).trim();
    assert.ok(words.prompts.has(prompt), `${deck.id}: the page asks "${prompt}", which no study reply sent`);
    await page.getByRole("button", {name:/show answer/i}).click();
    await page.getByRole("button", {name:/^Next/}).waitFor();
    const title = (await page.locator(".study-copy h2").first().textContent()).trim();
    assert.ok(words.titles.has(title), `${deck.id}: the answer is titled "${title}", which no study reply sent`);
    // A shown answer offers one button, Next, with its keys.
    assert.deepEqual(await page.locator(".ratings button > span").evaluateAll(labels =>
      labels.map(label => label.textContent)), [ratingButtons.next + "1/↵"], deck.id);
    await page.close();
  }
});

test("the website reports its time zone to the account once, for 4am study days", {timeout:60000}, async t => {
  // A server of its own, so the zone change does not move the other tests' study day.
  const own = await startServer(t);
  const context = await browser.newContext({timezoneId:"Pacific/Auckland"});
  t.after(() => context.close());
  const page = await context.newPage();
  const patches = [];
  page.on("request", request => { if (request.method() === "PATCH") patches.push(request.url()); });
  await page.goto(own.base + "/");
  await page.getByRole("button", {name:/Start studying/}).waitFor();
  await page.waitForFunction(async url => (await (await fetch(url)).json()).timeZone === "Pacific/Auckland", own.base + "/api/settings");
  assert.equal(patches.length, 1);
  await page.reload();
  await page.getByRole("button", {name:/Start studying/}).waitFor();
  assert.equal(patches.length, 1);
});

test("the deserts game places a picked name on its desert and names a wrong tap", {timeout:60000}, async t => {
  const context = await browser.newContext({viewport:{width:1440, height:900}});
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push("exception: " + error.message));
  page.on("response", response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`); });
  const {bounds:[west, south, east, north]} = await (await fetch(base + "/api/desert-game")).json();
  await page.goto(base + "/games/deserts");
  await page.getByText("Names to place").waitFor();
  // The map fits the game's frame inside a 16 pixel margin.
  const box = await page.locator(".continent-map .map-canvas").boundingBox();
  const scale = Math.min((box.width - 32) / (east - west), (box.height - 32) / (north - south));
  const at = (lon, lat) => [box.x + box.width / 2 + (lon - (west + east) / 2) * scale, box.y + box.height / 2 - (lat - (south + north) / 2) * scale];
  await page.getByRole("button", {name:"Gobi Desert", exact:true}).click();
  await page.mouse.click(...at(5, 27));
  await page.getByText("You tapped Sahara.").waitFor();
  await page.getByRole("button", {name:"Sahara", exact:true}).click();
  await page.mouse.click(...at(5, 27));
  await page.getByText("1 of 24 placed").waitFor();
  assert.deepEqual((await (await fetch(base + "/api/desert-game")).json()).placed, ["desert-sahara"]);
  assert.deepEqual(errors, []);
});

test("the mountain ranges game opens from the games list and places a picked name on its range", {timeout:60000}, async t => {
  const context = await browser.newContext({viewport:{width:1440, height:900}});
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push("exception: " + error.message));
  page.on("response", response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`); });
  const {bounds:[west, south, east, north]} = await (await fetch(base + "/api/range-game")).json();
  await page.goto(base + "/games");
  await page.getByRole("link", {name:"Mountain ranges"}).click();
  await page.getByText("Names to place").waitFor();
  assert.equal(new URL(page.url()).pathname, "/games/ranges");
  const box = await page.locator(".continent-map .map-canvas").boundingBox();
  const scale = Math.min((box.width - 32) / (east - west), (box.height - 32) / (north - south));
  const at = (lon, lat) => [box.x + box.width / 2 + (lon - (west + east) / 2) * scale, box.y + box.height / 2 - (lat - (south + north) / 2) * scale];
  await page.getByRole("button", {name:"Alps", exact:true}).click();
  await page.mouse.click(...at(-68.5, -30));
  await page.getByText("You tapped Andes. Try another range.").waitFor();
  await page.getByRole("button", {name:"Andes", exact:true}).click();
  await page.mouse.click(...at(-68.5, -30));
  await page.getByText("1 of 36 placed").waitFor();
  assert.deepEqual((await (await fetch(base + "/api/range-game")).json()).placed, ["range-andes"]);
  assert.deepEqual(errors, []);
});

test("the contiguous US states game names a selected state from typed text", {timeout:60000}, async t => {
  const context = await browser.newContext({viewport:{width:1440, height:900}});
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push("exception: " + error.message));
  page.on("response", response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`); });
  const {bounds:[west, south, east, north]} = await (await fetch(base + "/api/state-game")).json();
  await page.goto(base + "/games/states");
  await page.getByText("Select a US state").waitFor();
  // The map fits the game's frame inside a 16 pixel margin.
  const box = await page.locator(".continent-map .map-canvas").boundingBox();
  const scale = Math.min((box.width - 32) / (east - west), (box.height - 32) / (north - south));
  const at = (lon, lat) => [box.x + box.width / 2 + (lon - (west + east) / 2) * scale, box.y + box.height / 2 - (lat - (south + north) / 2) * scale];
  await page.mouse.click(...at(-99, 31.5));
  const answer = page.getByLabel("Name the highlighted US state");
  await answer.fill("Oklahoma");
  await page.getByRole("button", {name:"Check answer"}).click();
  await page.getByText("Try another name.").waitFor();
  await answer.fill("Texas");
  await page.getByRole("button", {name:"Check answer"}).click();
  await page.getByText("1 of 48 named").waitFor();
  assert.deepEqual((await (await fetch(base + "/api/state-game")).json()).solved, [{id:"us-state-tx", name:"Texas"}]);
  assert.deepEqual(errors, []);
});
