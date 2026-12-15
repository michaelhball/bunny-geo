import {studyRoute} from "./study-route.mjs";
import http from "node:http";
import {createGzip} from "node:zlib";
import {
  readFileSync,
  existsSync,
  statSync,
  lstatSync,
  mkdirSync,
  unlinkSync,
  createReadStream,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { errorReply, withRetry } from "./errors.mjs";
import { defaultDataDir, ownerOperation, ownerSocket } from "./owner-access.mjs";
import { prepareStorage } from "./private-storage.mjs";
import {invitedTestAccount, linkedTestAccount, webAccounts} from "./web-accounts.mjs";
import {accountCollections, firestoreDocuments, runtimeIdentity} from "./firestore-state.mjs";
import {checkRelease} from "./release-check.mjs";
import {signInTestCollections} from "./signin-test.mjs";
import { createStore } from "./store.mjs";
import { studyDay } from "./study-day.mjs";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))),
  host = process.env.GEO_HOST || "127.0.0.1";
let port = Number(process.env.PORT || 4387);
const configuredOrigins = [
  process.env.GEO_ORIGIN,
  ...(process.env.GEO_CUSTOM_ORIGINS || "").split(/\s+/),
].filter(Boolean).map(value => {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash || url.hostname.includes("*"))
    throw Error("Configure exact HTTP(S) origins, for example https://geo.example.com.");
  return url;
});
const runtime = process.env.GEO_DATA_DIR || defaultDataDir;
// SQLite sidecars and backup snapshots contain the same private study data.
process.umask(process.umask() | 0o077);
prepareStorage(runtime, !process.env.GEO_DATA_DIR);
const signInTest = process.env.K_SERVICE === "bunny-geo-signin-test";
if (signInTest && process.env.GEO_FIRESTORE_PROJECT)
  throw Error("The isolated sign-in service cannot use Firestore.");
const cloudDocuments = process.env.K_SERVICE && process.env.GEO_FIRESTORE_PROJECT
  ? firestoreDocuments(process.env.GEO_FIRESTORE_PROJECT, runtimeIdentity()) : null;
const cloud = cloudDocuments ? accountCollections(cloudDocuments, runtime) : null;
const linkedSignIn = signInTest && !!process.env.GEO_SIGNIN_TEST_TENANT;
const testDocuments = linkedSignIn ? firestoreDocuments(process.env.GEO_SIGNIN_TEST_PROJECT,
  runtimeIdentity(), "bunny-geo-signin-test") : null;
const accounts = signInTest ? signInTestCollections(testDocuments, runtime) : cloud;
// Every hosted deployment requires an IAP identity before any route.
const identityPlatform = process.env.GEO_IDENTITY_TENANT || process.env.GEO_IDENTITY_PROJECT
  ? {tenant:process.env.GEO_IDENTITY_TENANT, project:process.env.GEO_IDENTITY_PROJECT} : undefined;
const identify = linkedSignIn ? linkedTestAccount({
  audience:process.env.GEO_IAP_AUDIENCE, email:process.env.GEO_SIGNIN_TEST_EMAIL,
  project:process.env.GEO_SIGNIN_TEST_PROJECT, tenant:process.env.GEO_SIGNIN_TEST_TENANT, uid:process.env.GEO_SIGNIN_TEST_UID,
}) : signInTest ? invitedTestAccount({
  audience:process.env.GEO_IAP_AUDIENCE, email:process.env.GEO_SIGNIN_TEST_EMAIL,
}) : process.env.K_SERVICE ? webAccounts({
  audience:process.env.GEO_IAP_AUDIENCE,
  owner:{subject:process.env.GEO_OWNER_SUB, email:process.env.GEO_OWNER_EMAIL, uid:process.env.GEO_OWNER_UID},
  identityPlatform,
  guests:JSON.parse(process.env.GEO_IAP_GUESTS || "[]"),
}) : null;
const localStore = accounts ? null : createStore(path.join(runtime, "geography.sqlite"), "catalog");
localStore?.backup(path.join(runtime, "backups", `${studyDay()}-startup.sqlite`));
const vite = process.argv.includes("--dev")
  ? await (
      await import("vite")
    ).createServer({ root, server: { middlewareMode: true }, appType: "spa" })
  : null;
function encodingQuality(req, name) {
  let wildcard = 0;
  for (const entry of (req?.headers["accept-encoding"] || "").split(",")) {
    const [encoding, q] = entry.trim().toLowerCase().split(/\s*;\s*q\s*=\s*/);
    const quality = q === undefined ? 1 : Number(q);
    if (encoding === name) return quality;
    if (encoding === "*") wildcard = quality;
  }
  return wildcard;
}
const json = (res, data, status = 200) => {
  const body = JSON.stringify(withRetry(data, status));
  const compress = body.length >= 8192 && encodingQuality(res.req,"gzip") > 0 &&
    /^\/api\/(study\/(opening|upcoming|pin-outlines|check|rate|next|overview|offline\/pack)|stats|analytics|browse|places|cards|continent-game|desert-game|range-game|state-game|outline-game)([/?]|$)/.test(res.req.url);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...(compress && {"Content-Encoding":"gzip", "Vary":"Accept-Encoding"}),
  });
  if (compress) {
    const encoder = createGzip({level:1});
    encoder.on("error", () => res.destroy()).pipe(res);
    encoder.end(body);
  } else res.end(body);
};
async function body(req, limit) {
  const tooLarge = () => Object.assign(Error("Request body exceeds the size limit."), { status: 413 });
  if (Number(req.headers["content-length"]) > limit) throw tooLarge();
  // Decode through Node's StringDecoder so multibyte names survive chunk edges.
  req.setEncoding("utf8");
  let raw = "";
  let bytes = 0;
  for await (const c of req) {
    bytes += Buffer.byteLength(c);
    if (bytes > limit) throw tooLarge();
    raw += c;
  }
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw Error("The request body is not valid JSON.");
  }
}
function ownerApi(res, p, m, input) {
  const store = localStore;
  if (p === "/api/fact-review" && m === "GET") return json(res, store.editorial.list());
  if (p === "/api/fact-review/publish" && m === "POST") return json(res, store.editorial.publish());
  const factPlace = p.match(/^\/api\/fact-review\/([\w-]+)$/);
  if (factPlace && m === "PUT") return json(res, store.editorial.save(factPlace[1], input));
  if (p === "/api/places" && m === "POST")
    return json(res, store.createPlace(input), 201);
  const pm = p.match(/^\/api\/places\/([\w-]+)$/);
  if (pm) {
    const id = pm[1];
    if (m === "PATCH") return json(res, store.updatePlace(id, input));
    if (m === "DELETE")
      return json(res, store.updatePlace(id, { archived: true }));
  }
  if (p === "/api/backup" && m === "GET") {
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="bunny-geo-${studyDay()}.json"`,
    );
    return json(res, store.exportData());
  }
  if (p === "/api/restore" && m === "POST") {
    store.backup(
      path.join(runtime, "backups", `${Date.now()}-before-restore.sqlite`),
    );
    return json(res, store.restore(input));
  }
  return json(res, { error: "Unknown owner operation." }, 404);
}
const deviceSyncRoutes = new Set(["/api/study/device/link", "/api/study/device/reviews", "/api/study/device/changes", "/api/study/offline/review", "/api/study/offline/exchange"]);
async function api(req, res, url, owner = false, account) {
  const p = url.pathname,
    m = req.method;
  // A fresh Cloud Run instance has an ephemeral filesystem. Keep study closed until
  // the durable backend and the owner's imported collection are ready.
  if (process.env.K_SERVICE && !accounts && p !== "/api/health")
    return json(res, { error: "Hosted study is awaiting durable storage and collection import." }, 503);
  if (!owner && ownerOperation(m, p))
    return json(res, { error: "This operation requires the local owner CLI." }, 403);
  if (
    !["GET", "HEAD"].includes(m) &&
    req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json"
  )
    return json(res, { error: "Use Content-Type: application/json." }, 415);
  const largeInput = p === "/api/restore" || p === "/api/places" || p.startsWith("/api/places/");
  const limit = largeInput ? 40 * 1024 * 1024 : 256 * 1024;
  const deviceSync = m === "POST" && deviceSyncRoutes.has(p);
  if (accounts) {
    res.setHeader("X-Bunny-Geo-Account", account);
    const expectedAccount = req.headers["x-bunny-geo-account"];
    if (deviceSync && identify && !expectedAccount)
      return json(res, {error:"Confirm the signed-in account before syncing saved reviews.", retry:false}, 409);
    if (expectedAccount !== undefined && expectedAccount !== account)
      return json(res, {error:"Your signed-in account changed. Reload this page."}, 409);
  }
  // Finish receiving the request before reserving this account's collection.
  const input = ["POST", "PATCH", "PUT"].includes(m) ? await body(req, limit) : {};
  if (owner) return ownerApi(res, p, m, input);
  const run = store => studyReply(store, url, m, input);
  const conditionalWrite = deviceSync || (m === "POST" && ["/api/study/next","/api/study/check","/api/study/rate"].includes(p));
  const reply = accounts
    ? await accounts.run(account, run, {conditionalWrite, preview:m === "POST" && ["/api/study/opening","/api/study/upcoming","/api/study/pin-outlines"].includes(p)})
    : run(localStore);
  return json(res, reply.data, reply.status);
}
function studyReply(store, url, m, input) {
  const p = url.pathname;
  if (m === "POST" && p === "/api/study/device/link") return {data:store.linkDevice(input)};
  if (m === "POST" && p === "/api/study/device/reviews") return {data:store.importDeviceReviews(input)};
  if (m === "POST" && p === "/api/study/device/changes") return {data:store.deviceChanges(input)};
  const result = studyRoute(store, url, m, input, {
    storage:signInTest ? "test" : cloud ? "cloud" : "local",
    ...((linkedSignIn || identityPlatform) && {linkedSignIn:true}),
  });
  if (result !== undefined) return {data:result};
  if (p === "/api/docs" && m === "GET")
    return {data:JSON.parse(readFileSync(path.join(root, "public/api.json"), "utf8"))};
  return {data:{error:"Unknown endpoint or method. See GET /api/docs."}, status:404};
}
const worldVersionFile = path.join(root, "dist/data/world.json.version");
const worldVersion = existsSync(worldVersionFile) ? readFileSync(worldVersionFile, "utf8").trim() : "";
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};
// The sign-in pages of the live and test sites, and the address the gate returns through.
const signInFrames = ["https://signin.geo.agiantbunny.com", "https://bunny-geo-login-mhsb.firebaseapp.com",
  "https://bunny-geo-signin-test-mhsb.firebaseapp.com", "https://iap.googleapis.com"];
const server = http.createServer({ headersTimeout: 15000, requestTimeout: 60000 }, async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (!vite) {
    res.setHeader("Content-Security-Policy", [
      "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:", "font-src 'self'", "connect-src 'self'",
      // The page renews an expired sign-in in a hidden frame, which passes through the sign-in
      // page and the gate's own address (src/signInGate.ts).
      `frame-src 'self' ${signInFrames.join(" ")}`,
      "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
    ].join("; "));
  }
  try {
    const origins = [
      new URL(`http://127.0.0.1:${port}`),
      new URL(`http://localhost:${port}`),
      ...configuredOrigins,
    ];
    const matchingOrigins = origins.filter(origin => origin.host === req.headers.host);
    if (!matchingOrigins.length)
      return json(res, { error: "Unrecognized host. Check the configured origins." }, 403);
    const browserOrigins = matchingOrigins.map(url => url.origin);
    if (req.headers.origin && !browserOrigins.includes(req.headers.origin))
      return json(
        res,
        { error: "Cross-origin requests are not allowed." },
        403,
      );
    const account = identify ? await identify(req.headers["x-goog-iap-jwt-assertion"]) : "owner";
    const url = new URL(req.url, `http://${host}:${port}`);
    if (url.pathname.startsWith("/api/")) {
      if (req.headers["sec-fetch-site"] === "cross-site")
        return json(res, { error: "Cross-site API access is disabled." }, 403);
      return await api(req, res, url, false, account);
    }
    if (vite)
      return vite.middlewares(req, res, () => {
        res.statusCode = 404;
        res.end();
      });
    let file = path.resolve(
      root,
      "dist",
      "." + decodeURIComponent(url.pathname),
    );
    if (!file.startsWith(path.join(root, "dist") + path.sep))
      file = path.join(root, "dist/index.html");
    if (!existsSync(file) || !statSync(file).isFile())
      file = path.join(root, "dist/index.html");
    if (!existsSync(file))
      return json(
        res,
        { error: "Build the app first with npm run build." },
        503,
      );
    const isWorld = url.pathname === "/data/world.json" && path.basename(file) === "world.json";
    const versionedWorld = isWorld && worldVersion && url.searchParams.get("v") === worldVersion;
    const asset = file.startsWith(path.join(root, "dist/assets") + path.sep);
    const compressible = isWorld || (asset && /\.(js|css|svg|json|ttf)$/.test(file));
    let representation = file, encoding;
    if (compressible) {
      const brotli = encodingQuality(req,"br"), gzip = encodingQuality(req,"gzip");
      if (brotli > 0 && brotli >= gzip && existsSync(file + ".br")) {
        representation += ".br"; encoding = "br";
      } else if (gzip > 0 && existsSync(file + ".gz")) {
        representation += ".gz"; encoding = "gzip";
      }
    }
    const stat = statSync(representation);
    const etag = isWorld && worldVersion ? `W/"world-${worldVersion}"` : `W/"${stat.size}-${stat.mtimeMs}"`;
    res.setHeader("Cache-Control", asset || versionedWorld ? "public,max-age=31536000,immutable" : "no-cache");
    res.setHeader("ETag", etag);
    if (compressible) res.setHeader("Vary", "Accept-Encoding");
    if (req.headers["if-none-match"]?.split(",").map(tag => tag.trim()).includes(etag)) {
      res.writeHead(304).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": mime[path.extname(file)] || "application/octet-stream",
      "Content-Length": stat.size,
      ...(encoding && {"Content-Encoding":encoding}),
    });
    if (req.method === "HEAD") res.end();
    else createReadStream(representation).on("error", () => res.destroy()).pipe(res);
  } catch (e) {
    const reply = errorReply(e);
    if (reply.unexpected) console.error(e);
    json(res, reply.data, reply.status);
  }
});
server.on("error", (error) => {
  console.error(
    error.code === "EADDRINUSE"
      ? `Port ${port} is already in use. Open http://${host}:${port} if bunnygeo is already running, or choose another PORT.`
      : error.message,
  );
  localStore?.db.close();
  process.exit(1);
});
// Collection tools connect through a private filesystem socket. Only the study
// listener binds a TCP port, including when it runs behind a reverse proxy.
const ownerServer = http.createServer(async (req, res) => {
  try {
    await api(req, res, new URL(req.url, "http://localhost"), true);
  } catch (error) {
    const reply = errorReply(error);
    if (reply.unexpected) console.error(error);
    json(res, reply.data, reply.status);
  }
});
// A new version listens only after it has checked the owner's collection. Cloud Run marks
// the version ready once it listens, and the deploy moves traffic only to a ready version.
if (cloud && process.env.K_REVISION) {
  for (let attempt = 1; ; attempt++) {
    try {
      const read = await checkRelease(cloudDocuments, cloud, process.env.K_REVISION);
      if (read) console.log(`Release check passed: schema ${read.schemaVersion}, ${read.reviews} ratings, ${read.places} places.`);
      break;
    } catch (error) {
      // Firestore errors that say to retry get two more tries. Any other failure stops this version.
      if (attempt < 3 && error.status === 503) { await new Promise(r => setTimeout(r, 2000 * attempt)); continue; }
      console.error("Release check failed. This version will not serve requests.", error);
      process.exit(1);
    }
  }
}
server.listen(port, host, () => {
  port = server.address().port;
  const ready = () => console.log(
    `bunnygeo is running at http://${host}:${port}\nLocal database: ${runtime}/geography.sqlite`,
  );
  if (accounts || process.platform === "win32") return ready();
  if (statSync(runtime).mode & 0o022)
    throw Error("Use a GEO_DATA_DIR writable only by the server account.");
  const directory = path.join(runtime, "owner");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const dir = lstatSync(directory);
  if (!dir.isDirectory() || dir.uid !== process.getuid() || (dir.mode & 0o077))
    throw Error("The owner socket directory must be private to the server account.");
  const socket = ownerSocket(runtime, port);
  // The TCP bind above reserves this instance's port before removing a stale socket.
  const previous = lstatSync(socket, { throwIfNoEntry: false });
  if (previous) {
    if (!previous.isSocket()) throw Error("Unexpected file at the owner socket path.");
    unlinkSync(socket);
  }
  ownerServer.listen(socket, ready);
});
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, async () => {
    await Promise.all([server, ownerServer].filter(s => s.listening).map(s =>
      new Promise(resolve => s.close(resolve))));
    localStore?.db.close();
    await accounts?.close();
    process.exit(0);
  });
