import path from "node:path";
import {fileURLToPath} from "node:url";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, copyFileSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {build} from "vite";
import {createStore} from "../server/store.mjs";
import {catalogFile} from "../server/catalog-file.mjs";
import {DatabaseSync} from "node:sqlite";
import {migrations, schemaVersion} from "../server/migrations.mjs";
import {labels} from "../server/card-modes.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const outDir = path.resolve(process.argv[2]);
mkdirSync(outDir, {recursive:true});
// Only checked-in seed data can enter an APK. The place catalog (places.db) is built from it,
// and a new collection (collection.db) starts with the default places of that catalog.
// places.revision names the catalog, so Android copies it out of the app once per catalog.
copyFileSync(catalogFile(), path.join(outDir,"places.db"));
{
  const catalog = new DatabaseSync(path.join(outDir,"places.db"), {readOnly:true});
  writeFileSync(path.join(outDir,"places.revision"), catalog.prepare("SELECT value FROM meta WHERE key='revision'").get().value);
  catalog.close();
}
// Builds before the catalog shipped the new collection as catalog.db.
rmSync(path.join(outDir,"catalog.db"), {force:true});
const scratch = mkdtempSync(path.join(tmpdir(), "bunny-geo-seed-"));
try {
  const file = path.join(scratch,"collection.db");
  const places = JSON.parse(readFileSync(path.join(root,"data/places.json"),"utf8"));
  const study = createStore(file, places);
  study.db.exec("DELETE FROM meta WHERE key='study_shuffle_seed'; PRAGMA wal_checkpoint(TRUNCATE);");
  study.db.close();
  copyFileSync(file, path.join(outDir,"collection.db"));
} finally { rmSync(scratch, {recursive:true, force:true}); }

// Ask SQLite itself to delimit each migration statement (including triggers and quoted semicolons).
const blank = new DatabaseSync(":memory:");
try {
  const steps = migrations.map(source => {
    const statements = [];
    let remaining = source.trim();
    while (remaining) {
      const statement = blank.prepare(remaining);
      statements.push(statement.sourceSQL);
      statement.run();
      remaining = remaining.slice(statement.sourceSQL.length).trim();
    }
    // Phones keep no place facts, so statements that edit them stay out of the phone build.
    // A step left empty still advances the schema version.
    return statements.filter(sql => !sql.includes("'fact-review/") && !sql.includes("-- Website place facts"));
  });
  writeFileSync(path.join(outDir,"migrations.json"), JSON.stringify(steps));
} finally { blank.close(); }
// The decks, modes, place types and ratings, with the labels the Android screens show.
writeFileSync(path.join(outDir,"labels.json"), JSON.stringify(labels));
// The relief tile sets and the 3D terrain colours, which the website reads from the same file.
copyFileSync(path.join(root,"data/terrain.json"), path.join(outDir,"terrain.json"));

const host = path.join(root,"mobile/engine/native.mjs");
// The handset has a prepared database and no collection editing interface.
const adapters = {
  "node:sqlite": "export class DatabaseSync {}",
  "node:fs": "export const mkdirSync=undefined,existsSync=undefined,readFileSync=undefined;",
  "node:path": "export default {};",
  // The engine runs the phone's migrations itself (mobile/engine/migrate.mjs) from the
  // host's migrations.json, so it needs only the schema version.
  "migrations.mjs": `export const schemaVersion=${schemaVersion}, migrate=undefined, repairs=undefined;`,
  // Place facts belong to the website's createStore, which phones never call. This keeps
  // the fact module, its texts and its file reads out of the phone build.
  "fact-review.mjs": "export const factReview=undefined;",
  // The host attaches the catalog file it ships (places.db) before the engine runs.
  "catalog-file.mjs": "export const attachCatalog=undefined;",
};
// The server and engine modules whose imports the phone build replaces.
const adapted = /\/(server|mobile\/engine)\/[^/]+\.mjs$/;
await build({
  configFile:false, publicDir:false, root,
  plugins:[{name:"android-study",enforce:"pre",
    resolveId(id, importer) {
      if (id === "node:crypto" || id === "node:util") return host;
      const name = id.startsWith("node:") ? id : path.basename(id);
      if (Object.hasOwn(adapters,name) && adapted.test(importer ?? "")) return "\0android:"+name;
    },
    load(id) { if (id.startsWith("\0android:")) return adapters[id.slice(9)]; },
  }],
  build:{outDir,emptyOutDir:false,target:"es2022",minify:true,
    lib:{entry:path.join(root,"mobile/engine/study.mjs"),name:"bunnyStudy",formats:["iife"],fileName:()=>"study.js"}},
});
