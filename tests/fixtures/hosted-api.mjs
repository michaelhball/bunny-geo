// The hosted integration test and disposable browser preview both run this in a child.
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {createStore} from "../../server/store.mjs";
import {prepareImport, stageImport} from "../../server/firestore-import.mjs";
import {memoryFirestore} from "./memory-firestore.mjs";

const docs = memoryFirestore();
const preview = process.env.BUNNY_ACCOUNT_PREVIEW === "1";
const examples = new Set(["argentina","australia","botswana","finland","iceland","italy","japan","portugal"]);
const places = preview
  ? JSON.parse(readFileSync(new URL("../../data/places.json",import.meta.url),"utf8")).filter(p=>examples.has(p.id))
  : [{id:"alpha",name:"Alpha",kind:"country",region:"Europe",geometry:{type:"Point",coordinates:[1,1]}}];
const db = createStore(":memory:", places);
if (!preview) db.setSettings({modes:["identify"],newPerDay:29});
const snapshot = prepareImport(db.exportData());
db.db.close();
await stageImport({get:async p=>(await docs.get(p))?.fields,
  create:async (path,fields)=>docs.commit([{path,fields}])},snapshot);
const base = "projects/test-geo/databases/(default)/documents";
const strip = name => name.slice(base.length + 1);
globalThis.fetch = async (target, options) => {
  const url = new URL(target);
  if (url.hostname === "www.gstatic.com") return Response.json(JSON.parse(readFileSync(join(process.env.GEO_DATA_DIR,"keys.json"))));
  if (url.hostname === "metadata.google.internal") return Response.json({access_token:"test-only",expires_in:3600},{headers:{"metadata-flavor":"Google"}});
  if (url.hostname !== "firestore.googleapis.com") throw Error("Unexpected test request");
  const resource = url.pathname.slice(4);
  if (resource === base + ":batchGet") {
    const {documents} = JSON.parse(options.body);
    const rows = await Promise.all(documents.map(async name=>({found:{name,...await docs.get(strip(name))}})));
    return Response.json(rows);
  }
  if (resource === base + ":commit") {
    const {writes} = JSON.parse(options.body);
    const results = await docs.commit(writes.map(w=>({
      path:strip(w.update?.name ?? w.delete),fields:w.update?.fields,condition:w.currentDocument,
    })));
    return Response.json({writeResults:results});
  }
  const doc = await docs.get(strip(resource));
  return doc ? Response.json(doc) : new Response(null,{status:404});
};
