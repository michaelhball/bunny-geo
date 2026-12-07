// Runs the built phone engine (study.js) in Node the way Android's DeviceStudy runs it in
// QuickJS: through bunnyStudy.migrate and bunnyStudy.request, against a copy of the shipped
// catalog, with the same host functions. The host keeps the phone's limits, so a test fails where a phone would:
// one SQL statement per call, only text, number and null parameters, and no Intl.
import {execFileSync} from "node:child_process";
import {copyFileSync, existsSync, readFileSync, renameSync} from "node:fs";
import {createHash, randomUUID} from "node:crypto";
import path from "node:path";
import vm from "node:vm";
import {DatabaseSync} from "node:sqlite";

const root = new URL("../../", import.meta.url);

/** Builds study.js, migrations.json and catalog.db into out. */
export function buildPhoneEngine(out) {
  execFileSync(process.execPath, ["scripts/build-android-study.mjs", out], {cwd:root, stdio:"pipe"});
  return loadPhoneEngine(out);
}

/** Reads a phone engine that was built into out. */
export function loadPhoneEngine(out) {
  return {
    study:readFileSync(path.join(out, "study.js"), "utf8"),
    migrations:readFileSync(path.join(out, "migrations.json"), "utf8"),
    catalog:path.join(out, "catalog.db"),
  };
}

/** Installs the shipped catalog as a new collection file, as a fresh install does. */
export function installCollection(engine, file) {
  copyFileSync(engine.catalog, file);
  return file;
}

/** Copies the collection aside before an upgrade, once per schema version, as DeviceStudy does. */
function backup(db, file, version) {
  const copy = `${file}.before-v${version}`;
  if (existsSync(copy)) return;
  const partial = `${file}.partial`;
  db.prepare("VACUUM INTO ?").run(partial);
  renameSync(partial, copy);
}

function oneStatement(db, sql) {
  const statement = db.prepare(sql);
  if (statement.sourceSQL.trim().replace(/;$/, "") !== sql.trim().replace(/;$/, ""))
    throw Error("The phone runs one SQL statement per call: " + sql.slice(0, 80));
  return statement;
}

function phoneValue(value) {
  if (value === null || typeof value === "string" || typeof value === "number") return value;
  throw Error("Invalid study database parameter: " + typeof value);
}

/**
 * Opens a collection file with the phone engine, which first brings it up to its schema.
 * Each open is a fresh app process. Engines from before the engine ran migrations open as they are.
 */
export function openPhone(engine, file, {zone = "Europe/Berlin", migrations = engine.migrations} = {}) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys=ON");
  let input = "";
  const context = vm.createContext({
    Intl:undefined,
    deviceUuid:() => randomUUID(),
    deviceZone:() => zone,
    deviceHash:text => createHash("sha256").update(text).digest("hex"),
    deviceInput:() => input,
    deviceMigrations:() => migrations,
    deviceBackup:version => backup(db, file, version),
    deviceSql(mode, sql, args) {
      const statement = oneStatement(db, sql);
      const values = args.map(phoneValue);
      if (mode === "run") { statement.run(...values); return ""; }
      if (mode === "get") return JSON.stringify(statement.get(...values) ?? null);
      return JSON.stringify(statement.all(...values));
    },
  });
  vm.runInContext(engine.study, context);
  if (vm.runInContext("typeof bunnyStudy.migrate", context) === "function") {
    const {error} = JSON.parse(vm.runInContext("bunnyStudy.migrate()", context));
    if (error) { db.close(); throw Error(error); }
  }
  // DeviceStudy.text: the route's path and query, the method and the JSON body.
  const text = (route, method = "GET", body = null) => {
    const url = new URL("study://local/" + route);
    input = JSON.stringify([url.pathname.slice(1), Object.fromEntries(url.searchParams), method, body ?? {}]);
    try { return vm.runInContext("bunnyStudy.request(...JSON.parse(deviceInput()))", context); }
    finally { input = ""; }
  };
  return {db, text, call:(route, method, body) => JSON.parse(text(route, method, body)), close:() => db.close(),
    sql:context.deviceSql, evaluate:code => vm.runInContext(code, context)};
}
