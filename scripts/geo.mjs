#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { localJson } from "./local-api.mjs";
const [method = "GET", route = "/api/stats", input] = process.argv.slice(2);
if (method === "--help") {
  console.log(
    "Usage: node scripts/geo.mjs METHOD /api/path [JSON | @file.json]\nExamples:\n  node scripts/geo.mjs GET /api/stats\n  node scripts/geo.mjs PATCH /api/settings '{\"newPerDay\":20}'\n  node scripts/geo.mjs POST /api/places @new-place.json\nAPI reference: GET /api/docs and API.md",
  );
  process.exit(0);
}
try {
  const body = !["POST", "PATCH", "PUT", "DELETE"].includes(method) ? undefined
    : !input ? "{}"
    : input.startsWith("@") ? readFileSync(input === "@-" ? 0 : input.slice(1), "utf8")
    : input;
  const { ok, data } = await localJson(route, method, body);
  console.log(JSON.stringify(data, null, 2));
  if (!ok) process.exitCode = 1;
} catch (e) {
  console.error(e.message + " — start the app with npm start.");
  process.exitCode = 1;
}
