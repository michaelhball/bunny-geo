// A new server version checks the owner's collection once, before it listens for requests.
// It downloads the collection without changing it, upgrades a copy with this version's
// migrations, and reads the copy through the routes the study, browse and stats screens
// use. Cloud Run marks a version ready only once it listens, and the deploy moves traffic
// only to a ready version, so a version that fails here never serves anyone. A record per
// version lets later starts of the same version skip the check.
import {schemaVersion} from "./migrations.mjs";
import {studyRoute} from "./study-route.mjs";

const reads = ["/api/health", "/api/study/overview", "/api/stats", "/api/analytics", "/api/browse"];

/** Returns what the check read, or null when this version passed it before. Throws when the check fails. */
export async function checkRelease(documents, accounts, revision, clock = () => new Date()) {
  if (!/^[a-z0-9-]{1,63}$/.test(revision)) throw Error("Invalid Cloud Run revision name.");
  const record = "bunnyGeoReleaseChecks/" + revision;
  if (await documents.get(record)) return null;
  const read = await accounts.inspectOwner(store => {
    const replies = Object.fromEntries(reads.map(path =>
      [path, studyRoute(store, new URL(path, "http://localhost"), "GET", {}, {storage:"cloud"})]));
    const schema = replies["/api/health"].schemaVersion;
    if (schema !== schemaVersion) throw Error(`The upgraded copy has schema ${schema}, not ${schemaVersion}.`);
    return {schemaVersion:schema, reviews:replies["/api/stats"].reviews, places:replies["/api/browse"].places.length};
  });
  await documents.commit([{path:record, fields:{
    checkedAt:{timestampValue:clock().toISOString()}, schemaVersion:{integerValue:String(read.schemaVersion)},
  }}]);
  return read;
}
