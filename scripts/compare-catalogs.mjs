// Compares the place catalog of two collections: every place with its data and archived
// flag, and every card template. Tests use the functions below. Run by hand, the script
// compares the live website's collection with the catalog the phone build ships:
//
//   node scripts/compare-catalogs.mjs [--account <gcloud account>] [--project mhsb-bunny-geo]
//
// It reads the live collection from Firestore with your gcloud sign-in and changes nothing
// there. On local copies it first does what the website and a phone would do: it runs the
// migrations the website runs on its next open, and gives the phone catalog the website's
// settings, which install the same optional packs.
import {execFileSync} from "node:child_process";
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {isDeepStrictEqual, parseArgs} from "node:util";
import {DatabaseSync} from "node:sqlite";
import {downloadCollection, firestoreDocuments} from "../server/firestore-state.mjs";
import {modes, selectableKinds} from "../server/card-modes.mjs";
import {createStore} from "../server/store.mjs";
import cities from "../server/cities.json" with {type:"json"};

/** Reads the catalog of an open SQLite collection. */
export function catalogOf(db) {
  return {
    schema:db.prepare("PRAGMA user_version").get().user_version,
    places:new Map(db.prepare("SELECT id,data,archived FROM places").all()
      .map(row => [row.id, {...JSON.parse(row.data), archived:!!row.archived}])),
    cards:new Set(db.prepare("SELECT id FROM cards").all().map(row => row.id)),
  };
}

/** Lists by ID what differs between two catalogs, and which fields differ per place. */
export function catalogDifferences(a, b) {
  const only = (x, y) => [...x.keys()].filter(id => !y.has(id)).sort();
  const changed = [];
  for (const [id, place] of a.places) {
    const other = b.places.get(id);
    if (!other || isDeepStrictEqual(place, other)) continue;
    const fields = [...new Set([...Object.keys(place), ...Object.keys(other)])]
      .filter(key => !isDeepStrictEqual(place[key], other[key])).sort();
    changed.push({id, fields});
  }
  return {
    placesOnlyInFirst:only(a.places, b.places), placesOnlyInSecond:only(b.places, a.places),
    changedPlaces:changed.sort((x, y) => x.id.localeCompare(y.id)),
    cardsOnlyInFirst:[...a.cards].filter(id => !b.cards.has(id)).sort(),
    cardsOnlyInSecond:[...b.cards].filter(id => !a.cards.has(id)).sort(),
  };
}

function report(differences, first, second, installable = new Set()) {
  const lines = [];
  const list = (label, ids) => { if (ids.length) lines.push(`${label} (${ids.length}): ${ids.slice(0, 20).join(", ")}${ids.length > 20 ? ", ..." : ""}`); };
  // A place stays installed after its pack is deselected, so those places are expected.
  list(`Places only in ${first}, from packs it once selected`, differences.placesOnlyInFirst.filter(id => installable.has(id)));
  list(`Places only in ${first}, in no pack the app ships`, differences.placesOnlyInFirst.filter(id => !installable.has(id)));
  list(`Places only in ${second}`, differences.placesOnlyInSecond);
  list(`Cards only in ${first}, from packs it once selected`, differences.cardsOnlyInFirst.filter(id => installable.has(id.split(":")[0])));
  list(`Cards only in ${first}, in no pack the app ships`, differences.cardsOnlyInFirst.filter(id => !installable.has(id.split(":")[0])));
  list(`Cards only in ${second}`, differences.cardsOnlyInSecond);
  const byField = new Map();
  for (const {id, fields} of differences.changedPlaces) for (const field of fields) byField.set(field, [...(byField.get(field) ?? []), id]);
  for (const [field, ids] of [...byField].sort()) list(`Places whose ${field} differs`, ids);
  return lines.length ? lines.join("\n") : "The catalogs match.";
}

async function main() {
  const {values} = parseArgs({options:{account:{type:"string"}, project:{type:"string", default:"mhsb-bunny-geo"}}});
  const root = fileURLToPath(new URL("../", import.meta.url));
  const token = execFileSync("gcloud", ["auth", "print-access-token", ...(values.account ? ["--account", values.account] : [])],
    {encoding:"utf8"}).trim();
  const work = mkdtempSync(path.join(tmpdir(), "bunny-geo-catalogs-"));
  try {
    const saved = await downloadCollection(firestoreDocuments(values.project, async () => token));
    if (!saved) throw Error("The website has no saved collection in " + values.project + ".");
    const liveFile = path.join(work, "live", "live.sqlite"), phoneFile = path.join(work, "phone-copy", "catalog.sqlite"),
      everyPackFile = path.join(work, "every-pack", "catalog.sqlite");
    execFileSync(process.execPath, ["scripts/build-android-study.mjs", path.join(work, "phone")], {cwd:root, stdio:"pipe"});
    for (const file of [liveFile, phoneFile, everyPackFile]) mkdirSync(path.dirname(file));
    writeFileSync(liveFile, saved.bytes, {mode:0o600});
    copyFileSync(path.join(work, "phone/collection.db"), phoneFile);
    copyFileSync(path.join(work, "phone/collection.db"), everyPackFile);
    const savedSchema = new DatabaseSync(liveFile, {readOnly:true});
    const schema = savedSchema.prepare("PRAGMA user_version").get().user_version;
    savedSchema.close();
    // Opening the local copy runs the migrations the website runs on its next open.
    const live = createStore(liveFile), phone = createStore(phoneFile), everyPack = createStore(everyPackFile);
    try {
      phone.setSettings(live.settings());
      everyPack.setSettings({cityCountries:Object.keys(cities), kinds:selectableKinds, modes});
      const installable = new Set(catalogOf(everyPack.db).places.keys());
      const a = catalogOf(live.db), b = catalogOf(phone.db);
      console.log(`Website collection: saved ${saved.version} at schema ${schema}${schema < a.schema ? `, compared after migrations ${schema + 1} to ${a.schema}` : ""}.`);
      console.log(`Website: ${a.places.size} places, ${a.cards.size} cards. Phone catalog with the website's settings: ${b.places.size} places, ${b.cards.size} cards.`);
      const own = live.db.prepare("SELECT count(*) AS n FROM main.account_places WHERE data IS NOT NULL").get().n;
      console.log(`The website keeps its own copy of ${own} places, which differ from the catalog. It reads the rest from the catalog.`);
      console.log(report(catalogDifferences(a, b), "the website", "the phone catalog", installable));
    } finally { live.db.close(); phone.db.close(); everyPack.db.close(); }
  } finally { rmSync(work, {recursive:true, force:true}); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
