// The owner's first cloud collection: a full export, compressed and split into chunks under
// bunnyGeoMigrations/initial, with a manifest that names the export's checksum and chunk count.
// The staging script writes it once; the server reads it when the owner has no live collection.
import {createHash} from "node:crypto";
import {gzipSync, gunzipSync} from "node:zlib";

const chunkSize = 384 * 1024;
const manifestPath = "bunnyGeoMigrations/initial";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");

export function prepareImport(backup) {
  if (backup.version !== 2 || !["bunny-geo", "migs-geo"].includes(backup.format) ||
      !backup.settings || !Array.isArray(backup.places) || !Array.isArray(backup.cards) ||
      !Array.isArray(backup.reviews) || !Array.isArray(backup.studyLog?.attempts) ||
      !Array.isArray(backup.studyLog?.checks)) throw Error("Expected a complete version 2 collection export.");
  // The export timestamp is envelope metadata. Identical collection contents can resume an import.
  const {exportedAt, ...data} = backup;
  const raw = Buffer.from(JSON.stringify(data));
  const packed = gzipSync(raw);
  const chunks = [];
  for (let i = 0; i < packed.length; i += chunkSize) chunks.push(packed.subarray(i, i + chunkSize));
  return {exportedAt, sha256:hash(raw), chunks, counts:{
    places:data.places.length, cards:data.cards.length, reviews:data.reviews.length,
    attempts:data.studyLog.attempts.length, checks:data.studyLog.checks.length,
  }};
}

const chunkPath = (sha256, index) => manifestPath + "/chunks/" + sha256 + "-" + index;

// Stages a prepared copy through a Firestore client (firestoreDocuments, or a test's copy of it).
export function stageImportTo(documents, copy) {
  return stageImport({
    get: async path => (await documents.get(path))?.fields ?? null,
    async create(path, fields) {
      try { await documents.commit([{path, fields, condition:{exists:false}}]); return true; }
      catch (error) { if (error.conflict) return false; throw error; }
    },
  }, copy);
}

// get returns fields or null. create is create-only and returns false on an existing document.
export async function stageImport(store, copy) {
  const {sha256, chunks, exportedAt} = copy;
  const existing = await store.get(manifestPath);
  if (existing && existing.sha256.stringValue !== sha256)
    throw Error("A different initial collection already exists. No documents were changed.");
  const received = [];
  for (const [index, chunk] of chunks.entries()) {
    const path = chunkPath(sha256, index);
    if (!existing) await store.create(path, {payload:{bytesValue:chunk.toString("base64")}});
    const doc = await store.get(path);
    if (!doc?.payload?.bytesValue) throw Error("Missing import chunk " + index);
    const bytes = Buffer.from(doc.payload.bytesValue, "base64");
    if (!bytes.equals(chunk)) throw Error("Firestore read-back differs at chunk " + index);
    received.push(bytes);
  }
  if (hash(gunzipSync(Buffer.concat(received))) !== sha256)
    throw Error("Firestore collection checksum mismatch.");
  if (!existing) await store.create(manifestPath, {
    sha256:{stringValue:sha256}, count:{integerValue:String(chunks.length)},
    exportedAt:{timestampValue:exportedAt}, format:{stringValue:"bunny-geo-import-v1"},
  });
  const head = await store.get(manifestPath);
  if (head?.sha256?.stringValue !== sha256 || Number(head?.count?.integerValue) !== chunks.length)
    throw Error("Another collection won the initial import. Its data was preserved.");
}

// The staged export, or null when nothing was staged. readChunks reads documents' payloads in order.
export async function readImport(documents, readChunks) {
  const manifest = (await documents.get(manifestPath))?.fields;
  if (!manifest) return null;
  const sha256 = manifest.sha256.stringValue;
  const paths = Array.from({length:Number(manifest.count.integerValue)}, (_, index) => chunkPath(sha256, index));
  const raw = gunzipSync(Buffer.concat(await readChunks(documents, paths)));
  if (hash(raw) !== sha256) throw Object.assign(Error("Import checksum mismatch."), {status:503});
  return JSON.parse(raw);
}
