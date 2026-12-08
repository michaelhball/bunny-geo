// Lists the snapshots the website keeps of a collection, or makes one of them the
// collection's saved state again. Run by hand with your gcloud sign-in:
//
//   node scripts/cloud-snapshots.mjs [--account <gcloud account>] [--project mhsb-bunny-geo] [--collection <account key>]
//   node scripts/cloud-snapshots.mjs --restore <snapshot name> [same options]
//
// The collection is the owner's unless --collection gives another account's key (the
// document ID under bunnyGeoAccounts). A restore first keeps the state it replaces as a
// snapshot named before-restore-<time>, so a second restore can bring that state back.
// The website loads the restored state on its next request.
import {execFileSync} from "node:child_process";
import {parseArgs} from "node:util";
import {collectionSnapshots, firestoreDocuments, restoreSnapshot} from "../server/firestore-state.mjs";

const {values} = parseArgs({options:{
  account:{type:"string"}, project:{type:"string", default:"mhsb-bunny-geo"},
  collection:{type:"string", default:"owner"}, restore:{type:"string"},
}});
const token = execFileSync("gcloud", ["auth", "print-access-token", ...(values.account ? ["--account", values.account] : [])],
  {encoding:"utf8"}).trim();
const documents = firestoreDocuments(values.project, async () => token);
if (values.restore) {
  const kept = await restoreSnapshot(documents, values.collection, values.restore);
  console.log(`Restored ${values.restore}. The state it replaced is kept as ${kept}.`);
} else {
  const snapshots = await collectionSnapshots(documents, values.collection);
  console.log(snapshots.length ? snapshots.map(s => `${s.at}  ${s.name}`).join("\n") : "The collection keeps no snapshots yet.");
}
