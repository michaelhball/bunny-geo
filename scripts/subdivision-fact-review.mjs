import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { defaultDataDir } from "../server/owner-access.mjs";
import { localApi } from "./local-api.mjs";

const packs = [
  ["canada-provinces", "Canada"],
  ["australia-states", "Australia"],
  ["us-states", "United States"],
];
const countries = new Map();
for (const [file, country] of packs) {
  const path = new URL(`../server/${file}.json`, import.meta.url);
  const places = JSON.parse(await readFile(path, "utf8"));
  for (const { id } of places) countries.set(id, country);
}

const response = await localApi("/api/fact-review");
if (!response.ok) throw Error("Could not read the private local fact review.");
const catalog = (await response.json()).filter(place => countries.has(place.id));
const [operation, file] = process.argv.slice(2);

if (operation === "import" && file) {
  const draft = JSON.parse(await readFile(file, "utf8"));
  if (draft.format !== "bunny-geo-subdivision-facts-v1" || !Array.isArray(draft.decisions)) {
    throw Error("Invalid fact export.");
  }
  const byId = new Map(catalog.map(place => [place.id, place]));
  const seen = new Set();
  const updates = [];
  for (const { id, revision, choice, comment, hold } of draft.decisions) {
    const place = byId.get(id);
    if (!place || seen.has(id) || !Number.isSafeInteger(revision) || revision < 0 ||
        typeof comment !== "string" || comment.length > 8000 || typeof hold !== "boolean" ||
        (choice !== null && !place.options.some(option => option.id === choice))) {
      throw Error("Unknown place, outdated option, or invalid draft.");
    }
    seen.add(id);
    if (place.choice === choice && place.comment === comment && place.hold === hold) continue;
    if (place.revision !== revision || place.current) {
      throw Error(`The decision for ${place.name} has changed. Check it before importing.`);
    }
    updates.push({ id, name: place.name, body: { revision, choice, comment, hold, requestNewOptions: hold } });
  }
  for (const { id, name, body } of updates) {
    const saved = await localApi(`/api/fact-review/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!saved.ok) throw Error(`Could not import ${name} (HTTP ${saved.status}). You can safely retry saved choices.`);
  }
  console.log(`Updated ${updates.length} local editorial decisions.`);
} else if (operation === undefined) {
  const items = catalog.filter(place => !place.current && place.options.length >= 3).map(place => ({
    id: place.id, name: place.name, country: countries.get(place.id), options: place.options,
    studying: place.studying, revision: place.revision, choice: place.choice, comment: place.comment, hold: place.hold,
  }));
  const folder = join(process.env.GEO_DATA_DIR || defaultDataDir, "editorial");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const template = await readFile(new URL("./fact-review/subdivisions.html", import.meta.url), "utf8");
  const dest = join(folder, "subdivision-facts.html");
  const html = template.replace("<!--REVIEW_DATA-->", () => JSON.stringify(items).replaceAll("<", "\\u003c"));
  await writeFile(dest, html, { mode: 0o600 });
  console.log(`Saved ${items.length} places to ${dest}`);
} else {
  throw Error("Use subdivision-fact-review.mjs [import decisions.json].");
}
