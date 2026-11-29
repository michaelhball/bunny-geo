import {execFileSync} from "node:child_process";
import {parseArgs} from "node:util";
import {createStore} from "../server/store.mjs";
import {localApi} from "./local-api.mjs";
import {prepareImport, stageImport} from "../server/firestore-import.mjs";

const {values} = parseArgs({options:{
  project:{type:"string"}, database:{type:"string",default:"(default)"},
  configuration:{type:"string"}, upload:{type:"boolean",default:false},
}});
const {project,database,configuration,upload} = values;
if (upload && (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project ?? "") ||
    !/^(?:\(default\)|[a-z][a-z0-9-]{2,61}[a-z0-9])$/.test(database) || !configuration))
  throw Error("For upload specify --project, --configuration and optionally --database.");
const res = await localApi("/api/backup");
if (!res.ok) throw Error("Could not read the local owner export: HTTP " + res.status);
const backup = await res.json();
const copy = prepareImport(backup);
const rehearsal = createStore(":memory:");
try {
  rehearsal.restore(backup);
  for (const table of ["places", "cards", "reviews", "study_attempts", "study_checks"]) {
    const key = table.replace("study_", "");
    const {n} = rehearsal.db.prepare("SELECT count(*) AS n FROM " + table).get();
    if (n !== copy.counts[key]) throw Error("Restore count mismatch for " + table);
  }
} finally {
  rehearsal.db.close();
}
console.log("Local collection:", copy.counts, "compressed chunks:", copy.chunks.length);
if (upload) {
  const db = "projects/" + project + "/databases/" + database;
  const base = "https://firestore.googleapis.com/v1/" + db + "/documents";
  const token = execFileSync("gcloud", ["--configuration="+configuration,"auth","print-access-token"],{encoding:"utf8"}).trim();
  const headers = {Authorization:"Bearer "+token, "Content-Type":"application/json"};
  await stageImport({
    async get(path) {
      const result = await fetch(base+"/"+path, {headers, redirect:"error"});
      if (result.status === 404) return null;
      if (!result.ok) throw Error("Firestore read failed: HTTP "+result.status);
      return (await result.json()).fields;
    },
    async create(path, fields) {
      const result = await fetch(base+":commit", {method:"POST",headers,redirect:"error",
        body:JSON.stringify({writes:[{update:{name:db+"/documents/"+path,fields},currentDocument:{exists:false}}]})});
      if (result.ok) return true;
      const code = (await result.json()).error?.status;
      if (["ALREADY_EXISTS","FAILED_PRECONDITION"].includes(code)) return false;
      throw Error("Firestore create failed: "+result.status+" "+code);
    },
  }, copy);
  console.log("Verified the initial copy in", db, "against the local export.");
}
