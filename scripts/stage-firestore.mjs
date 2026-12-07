import {execFileSync} from "node:child_process";
import {parseArgs} from "node:util";
import {createStore} from "../server/store.mjs";
import {localApi} from "./local-api.mjs";
import {prepareImport, stageImportTo} from "../server/firestore-import.mjs";
import {firestoreDocuments} from "../server/firestore-state.mjs";

const {values} = parseArgs({options:{
  project:{type:"string"}, database:{type:"string",default:"(default)"},
  configuration:{type:"string"}, upload:{type:"boolean",default:false},
}});
const {project,database,configuration,upload} = values;
if (upload && (!project || !configuration))
  throw Error("For upload specify --project, --configuration and optionally --database.");
// The Firestore client checks the project and database names before the export is read.
let token;
const gcloudToken = async () => token ??=
  execFileSync("gcloud", ["--configuration="+configuration,"auth","print-access-token"], {encoding:"utf8"}).trim();
const documents = upload ? firestoreDocuments(project, gcloudToken, database) : null;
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
if (documents) {
  await stageImportTo(documents, copy);
  console.log("Verified the initial copy in", "projects/" + project + "/databases/" + database, "against the local export.");
}
