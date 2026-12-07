import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { request as httpRequest } from "node:http";
import { localApi } from "../scripts/local-api.mjs";
import { ownerSocket } from "../server/owner-access.mjs";
import { schemaVersion } from "../server/migrations.mjs";

test(
  "HTTP API supports an agent-driven collection, study, and backup workflow",
  { timeout: 30000 },
  async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), "bunny-geo-api-"));
    const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
    const child = spawn(process.execPath, ["server/index.mjs"], {
      cwd: root,
      env: { ...process.env, PORT: "0", GEO_DATA_DIR: dir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    t.after(async () => {
      if (child.exitCode === null) {
        child.kill("SIGTERM");
        await new Promise((resolve) => child.once("exit", resolve));
      }
      rmSync(dir, { recursive: true, force: true });
    });
    const base = await new Promise((resolve, reject) => {
      let text = "";
      child.stdout.on("data", (chunk) => {
        text += chunk;
        const match = text.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) resolve(match[0]);
      });
      child.once("exit", (code) =>
        reject(Error(`Server exited ${code}: ${stderr}`)),
      );
    });
    const cliEnv = { ...process.env, GEO_URL: base, GEO_DATA_DIR: dir };
    async function call(route, method = "GET", data, extraHeaders = {}) {
      const response = await localApi("/api" + route, {
        method,
        headers: { "Content-Type": "application/json", ...extraHeaders },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }, cliEnv);
      return { status: response.status, body: await response.json() };
    }
    for (const [method, route] of [
      ["POST", "/places"], ["PATCH", "/places/france"], ["DELETE", "/places/france"],
      ["POST", "/restore"], ["GET", "/backup"], ["GET", "/fact-review"],
      ["PUT", "/fact-review/france"], ["POST", "/fact-review/publish"],
    ]) {
      const response = await fetch(base + "/api" + route, { method });
      assert.equal(response.status, 403, method + " " + route);
    }
    assert.ok(Array.isArray((await call("/fact-review")).body));
    assert.equal((await call("/health")).body.ok, true);
    assert.equal((await call("/health")).body.app, "bunny-geo");
    assert.equal((await call("/health")).body.database, "ok");
    assert.equal((await call("/health")).body.schemaVersion, schemaVersion);
    const headers = (await fetch(base + "/api/health")).headers;
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.match(headers.get("content-security-policy"), /frame-ancestors 'none'/);
    assert.equal((await call("/settings", "GET", undefined, {"Sec-Fetch-Site": "cross-site"})).status, 403);
    assert.equal((await call("/settings", "PATCH", {}, {"Content-Type": "application/json-more"})).status, 415);
    assert.equal((await call("/settings", "PATCH", {padding: "x".repeat(256 * 1024)})).status, 413);
    // Each error says whether the same request can succeed later.
    assert.deepEqual((await call("/settings", "PATCH", { reviewsPerDay: -1 })).body.retry, false);
    assert.deepEqual((await call("/no-such-route")).body, {error:"Unknown endpoint or method. See GET /api/docs.", retry:false});
    const broken = await localApi("/api/settings", {method:"PATCH", headers:{"Content-Type":"application/json"}, body:"{"}, cliEnv);
    assert.deepEqual([broken.status, await broken.json()], [400, {error:"The request body is not valid JSON.", retry:false}]);
    // Deliberately split the UTF-8 sequence for é across HTTP chunks.
    const payload = Buffer.from(
      JSON.stringify({
        id: "unicode-test",
        name: "Café 日本",
        geometry: { type: "Point", coordinates: [1, 2] },
      }),
    );
    const split = payload.indexOf(Buffer.from("é")) + 1;
    const unicode = await new Promise((resolve, reject) => {
      const req = httpRequest(
        { socketPath: ownerSocket(dir, new URL(base).port), agent: false, path: "/api/places", method: "POST", headers: { "Content-Type": "application/json" } },
        (res) => {
          let result = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (result += chunk));
          res.on("end", () => resolve(JSON.parse(result)));
        },
      );
      req.on("error", reject);
      req.write(payload.subarray(0, split));
      req.end(payload.subarray(split));
    });
    assert.equal(unicode.name, "Café 日本");
    await call("/places/unicode-test", "DELETE", {});
    const places = (await call("/places")).body;
    const overview = (await call("/study/overview")).body;
    assert.equal(overview.storage, "local");
    assert.deepEqual(overview.stats, (await call("/stats")).body);
    assert.deepEqual(overview.settings, (await call("/settings")).body);
    assert.deepEqual(overview.regions, [...new Set(places.map(p => p.region))].sort());
    const browse = (await call("/browse")).body;
    const compressed = await fetch(base + "/api/browse", {headers:{"Accept-Encoding":"gzip"}});
    assert.equal(compressed.headers.get("content-encoding"),"gzip");
    assert.equal(compressed.headers.get("cache-control"),"no-store");
    assert.deepEqual(await compressed.json(),browse);
    assert.deepEqual(browse.places.map(p => p.id), places.map(p => p.id));
    assert.deepEqual(browse.cards, (await call("/cards")).body.map(({id,place_id,mode,suspended,state,due,dueDay}) =>
      ({id,place_id,mode,suspended,state,due,dueDay})));
    assert.equal(places.length, 321);
    assert.equal(places[0].geometry, undefined);
    assert.equal((await call("/docs")).body.openapi, "3.1.0");
    const regions = await call("/continent-game");
    assert.equal(regions.status,200);
    assert.equal(regions.body.length,5);
    const pacific = (await call("/continent-game/pacific")).body;
    assert.ok(pacific.countries.some(p => p.id === "new-zealand"));
    const opened = (await call("/continent-game?region=pacific")).body;
    assert.deepEqual(opened.game, pacific);
    assert.equal(opened.region.id, "pacific");
    assert.deepEqual(opened.regions, (await call("/continent-game")).body);
    assert.equal((await call("/continent-game?region=unknown")).body.region.id, "americas");
    const missingBefore = (await call("/continent-game/pacific/remaining")).body;
    assert.equal(missingBefore.remaining.length,pacific.total);
    assert.deepEqual(missingBefore.solved,[]);
    const named = await call("/continent-game/pacific/answer","POST",{round:pacific.round,countryId:"new-zealand",text:"New Zealand"});
    assert.deepEqual(named.body.solved,[{id:"new-zealand",name:"New Zealand"}]);
    const remaining = (await call("/continent-game/pacific/remaining")).body;
    assert.ok(!remaining.remaining.some(p=>p.id==="new-zealand"));
    assert.deepEqual(remaining.solved,named.body.solved);
    assert.equal(remaining.remaining.length,pacific.total-1);
    const restarted = await call("/continent-game/pacific/restart", "POST", { round: pacific.round });
    assert.equal(restarted.status, 200);
    assert.notEqual(restarted.body.round, pacific.round);
    const fresh = (await call("/continent-game/pacific")).body;
    assert.deepEqual(fresh.solved, []);
    assert.equal(fresh.round, restarted.body.round);
    assert.equal((await call("/continent-game/pacific/answer", "POST", {
      round: pacific.round, countryId: "new-zealand", text: "New Zealand"
    })).status, 400);
    const practice = (
      await call("/study/next", "POST", {
        practice: true,
        placeId: "france",
        mode: "locate",
      })
    ).body;
    assert.equal(
      (
        await call("/study/check", "POST", {
          token: practice.token,
          answer: { point: [2.35, 48.85] },
        })
      ).body.correct,
      true,
    );
    await call("/study/rate", "POST", { token: practice.token, rating: 3 });
    assert.equal((await call("/stats")).body.reviews, 0);
    assert.equal((await call("/study/log")).body.total, 0);
    const practiceLog = (await call("/study/log?includePractice=true")).body;
    assert.equal(practiceLog.total, 1);
    assert.equal(practiceLog.items[0].checks[0].result.correct, true);
    assert.equal((await call("/study/log?limit=-1")).status, 400);
    assert.equal((await call("/analytics")).body.summary.reviews, 0);
    assert.equal((await call("/analytics?from=invalid")).status, 400);
    const created = await call("/places", "POST", {
      id: "test-bay",
      name: "Test bay",
      kind: "water",
      geometry: { type: "Point", coordinates: [10, 20] },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.approximate, true);
    assert.equal((await call("/cards?placeId=test-bay")).body.length, 2);
    assert.equal(
      (await call("/places/test-bay", "PATCH", { name: "Renamed bay" })).body
        .name,
      "Renamed bay",
    );
    assert.equal(
      (await call("/cards/test-bay:locate", "PATCH", { suspended: true })).body
        .suspended,
      true,
    );
    assert.equal(
      (await call("/places/test-bay", "DELETE", {})).body.archived,
      true,
    );
    assert.equal(
      (await call("/places/test-bay", "PATCH", { archived: false })).body
        .archived,
      false,
    );
    assert.equal(
      (await call("/settings", "PATCH", { newPerDay: 1, modes: ["locate"] }))
        .status,
      200,
    );
    assert.equal(
      (await call("/settings", "PATCH", { newPerDay: -1 })).status,
      400,
    );
    assert.equal((await call("/settings")).body.reviewsPerDay, 150);
    assert.equal((await call("/settings", "PATCH", { reviewsPerDay: 2 })).body.reviewsPerDay, 2);
    assert.equal((await call("/queue")).body.reviewLimit.limit, 2);
    assert.equal((await call("/settings", "PATCH", { reviewsPerDay: -1 })).status, 400);
    assert.equal(
      (
        await call(
          "/settings",
          "PATCH",
          { newPerDay: 2 },
          { Origin: "https://other.example" },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await call(
          "/settings",
          "PATCH",
          { newPerDay: 2 },
          { "Content-Type": "text/plain" },
        )
      ).status,
      415,
    );
    const q = (await call("/study/next", "POST", {})).body;
    assert.equal(q.card.mode, "locate");
    const buffer = await call("/study/upcoming", "POST", {token:q.token, shuffle:"session"});
    assert.equal(buffer.status, 200);
    assert.deepEqual(buffer.body, [], "the daily limit leaves only a grade-dependent repeat");
    const preview = await call("/study/upcoming", "POST", {token:q.token, shuffle:"session", includePinGeometry:true, limit:0});
    assert.equal(preview.status, 200);
    assert.deepEqual(preview.body.prompts, []);
    assert.equal(preview.body.pinGeometry.version, q.card.version);
    assert.ok(preview.body.pinGeometry.geometry.coordinates.length);
    assert.equal(
      (await call("/study/rate", "POST", { token: q.token, rating: 3 })).status,
      400,
    );
    await call("/study/check", "POST", {
      token: q.token,
      answer: { reveal: true },
    });
    assert.equal(
      (await call("/study/rate", "POST", { token: q.token, rating: 1 })).status,
      200,
    );
    const advance = { token: q.token, rating: 1, nextShuffle: "study-session" };
    const firstAdvance = (await call("/study/rate", "POST", advance)).body;
    const retryAdvance = (await call("/study/rate", "POST", advance)).body;
    assert.ok(firstAdvance.next.token);
    assert.equal(firstAdvance.next.offlinePlace, undefined);
    const mobileAdvance = (await call("/study/rate", "POST", {...advance, offline:true})).body;
    assert.equal(mobileAdvance.next.token, firstAdvance.next.token);
    assert.ok(mobileAdvance.next.offlinePlace.geometry);
    assert.ok(mobileAdvance.next.offlinePlace.name);
    assert.equal(firstAdvance.next.token, retryAdvance.next.token);
    assert.equal(firstAdvance.stats.reviews, 1);
    assert.deepEqual(firstAdvance.next.counts, firstAdvance.stats.counts);
    assert.equal((await call("/stats")).body.reviews, 1);
    assert.equal((await call("/queue")).body.counts.new, 0);
    const backup = (await call("/backup")).body;
    assert.equal(backup.format, "bunny-geo");
    await call("/reviews/undo", "POST", {});
    assert.equal((await call("/stats")).body.reviews, 0);
    assert.equal((await call("/restore", "POST", backup)).status, 200);
    assert.equal((await call("/stats")).body.reviews, 1);
    const invalid = structuredClone(backup);
    invalid.reviews[0].before_card = '{"corrupt":true}';
    assert.equal((await call("/restore", "POST", invalid)).status, 400);
    assert.equal((await call("/stats")).body.reviews, 1);
    assert.ok(
      readdirSync(path.join(dir, "backups")).some((n) =>
        n.includes("before-restore"),
      ),
    );
    const next = (await call("/study/next", "POST", {})).body;
    await call("/study/check", "POST", { token: next.token, answer: { reveal: true } });
    await call("/study/rate", "POST", { token: next.token, rating: 4 });
    const cardRoute = `/cards/${encodeURIComponent(next.card.id)}`;
    const patched = (await call(cardRoute, "PATCH", {
      due: new Date("2026-11-10T01:00:00").toISOString(),
    })).body;
    assert.equal(patched.dueDay, "2026-11-09");
    assert.equal((await call(cardRoute)).body.dueDay, "2026-11-09");
    assert.equal((await call("/cards")).body.find(c => c.id === next.card.id).dueDay, "2026-11-09");
    const queue = (await call("/queue")).body;
    assert.equal(queue.timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
    assert.equal(new Date(queue.nextDayAt).getHours(), 4);
  },
);
