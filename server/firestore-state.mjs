// The live manifest points to a consistent SQLite image. A revision acknowledges a
// write only after Firestore atomically advances that manifest. Most study requests
// change a few blocks. The immutable migration export remains available separately.
import {randomUUID} from "node:crypto";
import {existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync} from "node:fs";
import {join} from "node:path";
import {gzipSync, gunzipSync} from "node:zlib";
import {sha256Hex} from "./digest.mjs";
import {readImport} from "./firestore-import.mjs";
import {schemaVersion} from "./migrations.mjs";
import {createStore} from "./store.mjs";

const ownerManifest = "bunnyGeoState/live";
const blockSize = 128 * 1024;
// How long a collection keeps each daily and pre-upgrade snapshot.
const keepSnapshots = 14 * 86_400_000;
const unavailable = message => Object.assign(Error(message), {status:503});

export function firestoreDocuments(project, token, database = "(default)") {
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) throw Error("Invalid Firestore project.");
  if (database !== "(default)" && !/^[a-z][a-z0-9-]{2,61}[a-z0-9]$/.test(database)) throw Error("Invalid Firestore database.");
  const root = "projects/"+project+"/databases/"+database+"/documents";
  async function request(path, options = {}) {
    const result = await fetch("https://firestore.googleapis.com/v1/"+root+path, {
      ...options, headers:{Authorization:"Bearer "+await token(), "Content-Type":"application/json"},
      signal:AbortSignal.timeout(30000), redirect:"error",
    });
    if (result.status === 404 && !options.method) return null;
    if (!result.ok) {
      const code = (await result.json()).error?.status;
      const error = unavailable("Firestore could not confirm the operation ("+result.status+" "+code+"). Retry.");
      error.conflict = ["FAILED_PRECONDITION", "ABORTED", "ALREADY_EXISTS"].includes(code);
      throw error;
    }
    return result.json();
  }
  return {
    get: path => request("/"+path),
    async getMany(paths, fields = ["payload"]) {
      const names = paths.map(path => root+"/"+path);
      const rows = await request(":batchGet", {method:"POST",
        body:JSON.stringify({documents:names, mask:{fieldPaths:fields}})});
      const byName = new Map(rows.filter(row => row.found).map(row => [row.found.name, row.found]));
      return names.map(name => byName.get(name));
    },
    async commit(writes) {
      const result = await request(":commit",{method:"POST",body:JSON.stringify({
        writes:writes.map(({path,fields,condition}) => fields ? {
          update:{name:root+"/"+path,fields}, ...(condition && {currentDocument:condition}),
        } : {delete:root+"/"+path}),
      })});
      return result.writeResults;
    },
  };
}

export function runtimeIdentity() {
  let token, expires = 0;
  return async () => {
    if (Date.now() < expires) return token;
    const r = await fetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", {
      headers:{"Metadata-Flavor":"Google"}, signal:AbortSignal.timeout(5000),redirect:"error",
    });
    if (!r.ok || r.headers.get("metadata-flavor") !== "Google") throw unavailable("Cloud identity unavailable.");
    const credentials = await r.json();
    token = credentials.access_token;
    expires = Date.now()+(credentials.expires_in-60)*1000;
    return token;
  };
}

async function readChunks(documents, paths) {
  const buffers = [];
  for (let start=0;start<paths.length;start+=32) {
    const docs = await documents.getMany(paths.slice(start,start+32));
    for (const doc of docs) {
      if (!doc?.fields.payload?.bytesValue) throw unavailable("Cloud snapshot changed or is incomplete. Retry.");
      buffers.push(Buffer.from(doc.fields.payload.bytesValue,"base64"));
    }
  }
  return buffers;
}

// Reads a collection's current SQLite image without changing anything in Firestore.
// Returns null when the collection has no saved revision yet. Every block of `local`, an
// earlier copy of the collection, that has the checksum of a saved block is used instead
// of downloading that block; `downloaded` counts the blocks that were downloaded.
export async function downloadCollection(documents, accountKey = "owner", head, local) {
  head ??= await documents.get(manifestPath(accountKey));
  if (!head) return null;
  const blocks = JSON.parse(head.fields.layout.stringValue);
  const known = new Map();
  for (let offset = 0; local && offset < local.length; offset += blockSize) {
    const part = local.subarray(offset, offset + blockSize);
    known.set(sha256Hex(part), part);
  }
  const missing = blocks.filter(b => !known.has(b.hash));
  const chunks = await readChunks(documents, missing.map(b => manifestPath(accountKey) + "/blocks/" + b.id));
  missing.forEach((b, i) => {
    const clear = gunzipSync(chunks[i]);
    if (sha256Hex(clear) !== b.hash) throw unavailable("Cloud block checksum mismatch.");
    known.set(b.hash, clear);
  });
  return {bytes:Buffer.concat(blocks.map(b => known.get(b.hash))), blocks, version:head.updateTime, downloaded:missing.length};
}

function manifestPath(accountKey) {
  if (accountKey !== "owner" && !/^[a-f0-9]{64}$/.test(accountKey)) throw Error("Invalid account key.");
  return accountKey === "owner" ? ownerManifest : "bunnyGeoAccounts/" + accountKey;
}

// A collection's head lists its blocks and its kept snapshots. A snapshot is the block list
// of an earlier save, in a document of its own: the first save of each day keeps the
// collection it replaces, and so does the save that follows a schema upgrade. A save
// deletes a replaced block only when no kept snapshot uses it, and drops snapshots after
// 14 days together with the blocks only they used.
export function cloudCollection(documents, directory, accountKey = "owner", initialPlaces = [], clock = () => new Date()) {
  const live = manifestPath(accountKey);
  let store, workspace, filename, version, blocks = [], tail = Promise.resolve();
  // The head's snapshot list, and the name of the snapshot that the save after an upgrade takes.
  let snapshots = [], upgrade;
  // The block IDs of each snapshot this instance has read or written. A snapshot never changes.
  const snapshotBlocks = new Map();
  async function readSnapshots(names) {
    const unread = names.filter(name => !snapshotBlocks.has(name));
    for (let start=0;start<unread.length;start+=32) {
      const part = unread.slice(start,start+32);
      const docs = await documents.getMany(part.map(name => live+"/snapshots/"+name), ["layout"]);
      // A snapshot whose document is missing keeps no blocks. The next save drops it from the head.
      part.forEach((name,i) => snapshotBlocks.set(name, docs[i]?.fields.layout?.stringValue
        ? JSON.parse(docs[i].fields.layout.stringValue).map(b => b.id) : null));
    }
  }
  // The file of the copy this instance closed last. The next open reads it, so that it
  // downloads only the blocks that changed since.
  let previous;
  function forgetPrevious() {
    if (previous) rmSync(previous.workspace,{recursive:true,force:true});
    previous = undefined;
  }
  function discard() {
    store?.db.close();
    store = undefined;
    if (workspace && existsSync(filename)) {
      forgetPrevious();
      previous = {workspace, filename};
    } else if (workspace) rmSync(workspace,{recursive:true,force:true});
    workspace = undefined;
    version = undefined;
    blocks = [];
    snapshots = [];
    upgrade = undefined;
  }
  async function save() {
    const checkpoint = store.db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    if (checkpoint.busy) throw unavailable("Could not checkpoint the active review.");
    const bytes = readFileSync(filename);
    const next = [], changed = [];
    const generation = randomUUID();
    for (let offset=0;offset<bytes.length;offset+=blockSize) {
      const index = next.length;
      const part = bytes.subarray(offset,offset+blockSize);
      const hash = sha256Hex(part);
      if (blocks[index]?.hash === hash) {next.push(blocks[index]);continue;}
      const id = generation+"-"+index;
      next.push({id,hash});
      changed.push({path:live+"/blocks/"+id, fields:{payload:{bytesValue:gzipSync(part).toString("base64")}}});
    }
    const replaced = blocks.filter((old,i) => next[i]?.id!==old.id);
    if (changed.length===0 && !replaced.length) return false;
    const now = clock(), at = now.toISOString();
    const taking = blocks.length ? [upgrade, "daily-"+at.slice(0,10)]
      .filter(name => name && !snapshots.some(s => s.name===name)) : [];
    await readSnapshots(snapshots.map(s => s.name));
    const kept = snapshots.filter(s => snapshotBlocks.get(s.name) && +now-Date.parse(s.at) < keepSnapshots);
    const dropped = snapshots.filter(s => !kept.includes(s));
    const index = [...kept, ...taking.map(name => ({name, at}))];
    const held = new Set([...next, ...(taking.length ? blocks : [])].map(b => b.id)
      .concat(kept.flatMap(s => snapshotBlocks.get(s.name))));
    const unused = new Set([...replaced.map(b => b.id), ...dropped.flatMap(s => snapshotBlocks.get(s.name) ?? [])]
      .filter(id => !held.has(id)));
    const retired = [...unused].map(id => ({path:live+"/blocks/"+id}))
      .concat(dropped.map(s => ({path:live+"/snapshots/"+s.name})));
    const taken = taking.map(name => ({path:live+"/snapshots/"+name,
      fields:{layout:{stringValue:JSON.stringify(blocks)}, at:{stringValue:at}}}));
    const manifest = {path:live,fields:{layout:{stringValue:JSON.stringify(next)}, snapshots:{stringValue:JSON.stringify(index)}},
      condition:version ? {updateTime:version} : {exists:false}};
    // Stage unusually large revisions under unique IDs before the compare-and-swap.
    // Interruption can leave unreferenced blocks but cannot replace a verified head.
    if (changed.length+retired.length>400 || changed.reduce((n,b)=>n+b.fields.payload.bytesValue.length,0)>6_000_000) {
      for (let i=0;i<changed.length;i+=24) await documents.commit(changed.slice(i,i+24));
      changed.length=0;
    }
    const atomicDeletes = retired.length+changed.length+taken.length<450 ? retired.splice(0) : [];
    const result = await documents.commit([...changed,...taken,...atomicDeletes,manifest]);
    version = result.at(-1).updateTime;
    for (const name of taking) snapshotBlocks.set(name, blocks.map(b => b.id));
    for (const s of dropped) snapshotBlocks.delete(s.name);
    blocks = next;
    snapshots = index;
    upgrade = undefined;
    for (let i=0;i<retired.length;i+=200) await documents.commit(retired.slice(i,i+200));
    return true;
  }
  async function open() {
    const head = await documents.get(live);
    if (store && version === head?.updateTime) return;
    discard();
    workspace = mkdtempSync(join(directory,"cloud-"));
    filename = join(workspace,"projection.sqlite");
    if (head) {
      const saved = await downloadCollection(documents, accountKey, head,
        previous && readFileSync(previous.filename));
      forgetPrevious();
      blocks = saved.blocks;
      snapshots = JSON.parse(head.fields.snapshots?.stringValue ?? "[]");
      // The SQLite header holds the schema version at byte 60.
      if (saved.bytes.length >= 64 && saved.bytes.readUInt32BE(60) < schemaVersion) upgrade = "before-schema-v"+schemaVersion;
      writeFileSync(filename,saved.bytes,{mode:0o600});
      version=saved.version;
      store=createStore(filename);
      // Persist any startup migrations before acknowledging reads.
      await save();
    } else if (accountKey !== "owner") {
      // A new account starts with default settings and an empty journal.
      // Its first catalog refresh and request are committed together.
      store = createStore(filename, initialPlaces);
    } else {
      const backup = await readImport(documents, readChunks);
      if (!backup) throw unavailable("The cloud collection has not been imported.");
      store=createStore(filename);
      store.restore(backup);
      await save();
    }
  }
  async function apply(action) {
    const changes = store.db.prepare("SELECT total_changes() AS n");
    const before = changes.get().n;
    const result = await action(store);
    let committed = false;
    if (changes.get().n !== before) {
      try { committed = await save(); }
      catch (error) { error.persistenceFailure = true; throw error; }
    }
    return {result, committed};
  }
  async function runCurrent(action) {
    await open();
    return (await apply(action)).result;
  }
  // Firestore refuses a save whose collection changed after it was read, and writes
  // nothing. The request then runs once more on the current collection.
  async function runFresh(action) {
    try {
      return await runCurrent(action);
    } catch (error) {
      if (!error.conflict) throw error;
      discard();
      return await runCurrent(action);
    }
  }
  return {
    run(action, {conditionalWrite = false, preview = false} = {}) {
      const pending = tail.then(async () => {
        try {
          // A prompt preview creates no attempt. The following check and rating
          // independently validate it against the current durable revision.
          if (preview && store && version) return await action(store);
          if (!conditionalWrite || !store || !version) return await runFresh(action);
          // A successful manifest precondition confirms the exact version we read.
          // Only a no-op, a stale attempt, or a competing writer needs a separate read.
          let outcome;
          try {
            outcome = await apply(action);
          } catch (error) {
            // An uncertain commit must be surfaced. Replaying a lost acknowledgement
            // here could duplicate a check or mint another question token.
            if (error.persistenceFailure && !error.conflict) throw error;
            if (!error.conflict && (await documents.get(live))?.updateTime === version) throw error;
          }
          if (outcome?.committed) return outcome.result;
          if (outcome && (await documents.get(live))?.updateTime === version) return outcome.result;
          discard();
          return await runCurrent(action);
        } catch (error) {
          discard();
          throw error;
        }
      });
      tail = pending.catch(()=>{});
      return pending;
    },
    // Runs action on a copy of the saved collection that this version's migrations have
    // upgraded, and changes nothing in Firestore. The downloaded file stays for the next
    // open, which then downloads only the blocks saved after it.
    inspect(action) {
      const pending = tail.then(async () => {
        const head = await documents.get(live);
        if (!head) throw unavailable("The cloud collection has not been imported.");
        const saved = await downloadCollection(documents, accountKey, head, previous && readFileSync(previous.filename));
        forgetPrevious();
        const kept = mkdtempSync(join(directory,"cloud-")), scratch = mkdtempSync(join(directory,"check-"));
        previous = {workspace:kept, filename:join(kept,"projection.sqlite")};
        writeFileSync(previous.filename,saved.bytes,{mode:0o600});
        try {
          writeFileSync(join(scratch,"copy.sqlite"),saved.bytes,{mode:0o600});
          const copy = createStore(join(scratch,"copy.sqlite"));
          try { return await action(copy); } finally { copy.db.close(); }
        } finally { rmSync(scratch,{recursive:true,force:true}); }
      });
      tail = pending.catch(()=>{});
      return pending;
    },
    close:async()=>{await tail;discard();forgetPrevious();},
  };
}

// Lists a collection's kept snapshots, oldest first, each with its name and the time it was taken.
export async function collectionSnapshots(documents, accountKey = "owner") {
  const head = await documents.get(manifestPath(accountKey));
  return JSON.parse(head?.fields.snapshots?.stringValue ?? "[]");
}

// Makes a kept snapshot the collection's saved state again. The state it replaces is kept
// first as a snapshot named before-restore-<time>, which a later restore can bring back.
// Every block of the snapshot is downloaded and checked before the head changes, and the
// head changes only if nothing was saved in between. Returns the new snapshot's name.
export async function restoreSnapshot(documents, accountKey, name, now = new Date()) {
  const live = manifestPath(accountKey);
  const head = await documents.get(live);
  const index = JSON.parse(head?.fields.snapshots?.stringValue ?? "[]");
  const snapshot = index.some(s => s.name === name) && await documents.get(live+"/snapshots/"+name);
  if (!snapshot) throw Error("The collection keeps no snapshot named " + name + ".");
  try { await downloadCollection(documents, accountKey, snapshot); }
  catch (error) { throw Error("Snapshot " + name + " is incomplete: " + error.message); }
  const at = now.toISOString(), kept = "before-restore-" + at.replace(/[:.]/g, "-");
  if (index.some(s => s.name === kept)) throw Error("A restore was made at this moment already. Retry.");
  await documents.commit([
    {path:live+"/snapshots/"+kept, fields:{layout:head.fields.layout, at:{stringValue:at}}},
    {path:live, fields:{layout:snapshot.fields.layout, snapshots:{stringValue:JSON.stringify([...index, {name:kept, at}])}},
      condition:{updateTime:head.updateTime}},
  ]);
  return kept;
}

export function accountCollections(documents, directory) {
  const owner = cloudCollection(documents, directory);
  const guests = new Map();
  return {
    async run(accountKey, action, options) {
      if (accountKey === "owner") return owner.run(action, options);
      let guest = guests.get(accountKey);
      if (!guest) {
        guest = cloudCollection(documents, directory, accountKey);
        guests.set(accountKey, guest);
      }
      const catalog = await owner.run(store => store.studyCatalog());
      return guest.run(store => {
        store.applyStudyCatalog(catalog);
        return action(store);
      }, {...options, preview:false});
    },
    inspectOwner:action => owner.inspect(action),
    close:() => Promise.all([owner, ...guests.values()].map(collection => collection.close())),
  };
}
