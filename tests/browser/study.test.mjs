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
    await page.getByRole("button", {name:/^Good/}).click();
    await page.waitForFunction(async ([url, count]) =>
      (await (await fetch(url)).json()).today > count, [base + "/api/stats", before]);
    // The next card, or the end of today's cards, appears after the rating.
    await page.getByRole("button", {name:/show answer/i}).or(page.getByRole("button", {name:/Start studying/})).first().waitFor();
    assert.equal((await stats()).today, before + 1);
    assert.deepEqual(errors, []);
  });
}
