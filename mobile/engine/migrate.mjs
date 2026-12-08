import {schemaVersion} from "../../server/migrations.mjs";
import {placeViews} from "../../server/catalog.mjs";

const run = sql => deviceSql("run", sql, []);

// Brings the phone's collection up to the engine's schema, in one transaction, before the
// collection opens. The host supplies the steps (migrations.json: one list of single SQL
// statements per schema version), attaches the place catalog it ships as "catalog", and
// copies the collection file aside before the first step. Replies {version} when the
// collection is current, or {error} with the text to show. The host reads places through
// the views this creates.
export function migrate() {
  try {
    const version = JSON.parse(deviceSql("get", "PRAGMA user_version", [])).user_version;
    if (version > schemaVersion) return JSON.stringify({error:"Open this collection with a newer version of bunnygeo."});
    if (version === schemaVersion) {
      for (const sql of placeViews) run(sql);
      return JSON.stringify({version});
    }
    const steps = JSON.parse(deviceMigrations());
    deviceBackup(steps.length);
    run("BEGIN IMMEDIATE");
    try {
      for (let step = version; step < steps.length; step++) {
        for (const sql of steps[step]) run(sql);
        run(`PRAGMA user_version=${step + 1}`);
      }
      run("COMMIT");
    } catch (error) {
      try { run("ROLLBACK"); } catch { /* SQLite already ended the transaction */ }
      throw error;
    }
    for (const sql of placeViews) run(sql);
    return JSON.stringify({version:steps.length});
  } catch (error) {
    return JSON.stringify({error:String(error?.message ?? error)});
  }
}
