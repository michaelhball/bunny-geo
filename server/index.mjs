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
import { defaultDataDir, ownerOperation, ownerSocket } from "./owner-access.mjs";
import { prepareStorage } from "./private-storage.mjs";
import {invitedTestAccount, linkedTestAccount, webAccounts} from "./web-accounts.mjs";
import {accountCollections, firestoreDocuments, runtimeIdentity} from "./firestore-state.mjs";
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
const cloud = process.env.K_SERVICE && process.env.GEO_FIRESTORE_PROJECT
  ? accountCollections(firestoreDocuments(process.env.GEO_FIRESTORE_PROJECT, runtimeIdentity()), runtime)
  : null;
const linkedSignIn = signInTest && !!process.env.GEO_SIGNIN_TEST_TENANT;
const testDocuments = linkedSignIn ? firestoreDocuments(process.env.GEO_SIGNIN_TEST_PROJECT,
  runtimeIdentity(), "bunny-geo-signin-test") : null;
const accounts = signInTest ? signInTestCollections(testDocuments, runtime) : cloud;
// The pre-existing Android/desktop transport is a separate, owner-only IAM
// service. Every browser deployment requires an IAP identity before any route.
const legacyOwner = process.env.K_SERVICE === "bunny-geo" && process.env.GEO_PRIVATE_OWNER_TRANSPORT === "iam";
const identityPlatform = process.env.GEO_IDENTITY_TENANT || process.env.GEO_IDENTITY_PROJECT
  ? {tenant:process.env.GEO_IDENTITY_TENANT, project:process.env.GEO_IDENTITY_PROJECT} : undefined;
const identify = linkedSignIn ? linkedTestAccount({
  audience:process.env.GEO_IAP_AUDIENCE, email:process.env.GEO_SIGNIN_TEST_EMAIL,
  project:process.env.GEO_SIGNIN_TEST_PROJECT, tenant:process.env.GEO_SIGNIN_TEST_TENANT, uid:process.env.GEO_SIGNIN_TEST_UID,
}) : signInTest ? invitedTestAccount({
  audience:process.env.GEO_IAP_AUDIENCE, email:process.env.GEO_SIGNIN_TEST_EMAIL,
}) : process.env.K_SERVICE && !legacyOwner ? webAccounts({
  audience:process.env.GEO_IAP_AUDIENCE,
  owner:{subject:process.env.GEO_OWNER_SUB, email:process.env.GEO_OWNER_EMAIL, uid:process.env.GEO_OWNER_UID},
  identityPlatform,
  guests:JSON.parse(process.env.GEO_IAP_GUESTS || "[]"),
}) : null;
const localStore = accounts ? null : createStore(
  path.join(runtime, "geography.sqlite"),
  JSON.parse(readFileSync(path.join(root, "data/places.json"), "utf8")),
);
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
  if (res.capture) { res.reply = {data,status}; return; }
  const body = JSON.stringify(data);
  const compress = body.length >= 8192 && encodingQuality(res.req,"gzip") > 0 &&
    /^\/api\/(study\/(upcoming|check|rate|next|overview|offline\/pack)|stats|analytics|browse|places|cards|continent-game)([/?]|$)/.test(res.req.url);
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
const cardResponse = (card) => ({
  ...card,
  dueDay: card.state === 2 ? studyDay(new Date(card.due)) : null,
});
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
  return raw ? JSON.parse(raw) : {};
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
async function api(req, res, url, owner = false, store = localStore, readBody = limit => body(req, limit)) {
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
  const input = ["POST", "PATCH", "PUT"].includes(m) ? await readBody(limit) : {};
  if (owner) return ownerApi(res, p, m, input);
  if (p === "/api/lake-review" && m === "GET") return json(res, store.lakeReview());
  if (p === "/api/health" && m === "GET")
    return json(res, {
      ok: true,
      app: "bunny-geo",
      version: 1,
      ...store.health(),
    });
  if (p === "/api/study/overview" && m === "GET") {
    const regions = new Set(store.places().filter(p => !p.archived && !["population","vocabulary"].includes(p.kind)).map(p => p.region));
    return json(res, {storage:signInTest ? "test" : cloud ? "cloud" : "local", ...((linkedSignIn || identityPlatform) && {linkedSignIn:true}), stats:store.stats(), settings:store.settings(), regions:[...regions].sort()});
  }
  if (p === "/api/browse" && m === "GET") {
    const places = store.places().filter(p => !p.archived && !["population","vocabulary"].includes(p.kind))
      .map(({id,name,kind,region,aliases}) => ({id,name,kind,region,aliases}));
    const cards = store.db.prepare("SELECT id,place_id,mode,suspended,state,due FROM cards").all()
      .map(card => cardResponse({...card, suspended:!!card.suspended}));
    return json(res, {places,cards});
  }
  if (p === "/api/stats" && m === "GET") return json(res, store.stats());
  if (p === "/api/analytics" && m === "GET")
    return json(
      res,
      store.analytics({
        from: url.searchParams.get("from") || undefined,
        to: url.searchParams.get("to") || undefined,
        cardId: url.searchParams.get("cardId") || undefined,
      }),
    );
  if (p === "/api/settings")
    return json(
      res,
      m === "GET"
        ? store.settings()
        : m === "PATCH"
          ? store.setSettings(input)
          : { error: "Method not allowed" },
      ["GET", "PATCH"].includes(m) ? 200 : 405,
    );
  if (p === "/api/continent-game" && m === "GET") {
    const regions = store.continents.regions();
    if (!url.searchParams.has("region")) return json(res, regions);
    const region = regions.find(r => r.id === url.searchParams.get("region")) ?? regions[0];
    return json(res, {regions, region, game:store.continents.open(region.id)});
  }
  const game = p.match(/^\/api\/continent-game\/([a-z]+)(?:\/(answer|restart|remaining))?$/);
  if (game) {
    if (m === "GET" && !game[2]) return json(res, store.continents.open(game[1]));
    if (m === "GET" && game[2] === "remaining") return json(res, store.continents.remaining(game[1]));
    if (m === "POST" && (game[2] === "answer" || game[2] === "restart")) return json(res, store.continents[game[2]](game[1], input));
  }
  if (p === "/api/populations" && m === "GET") return json(res, store.populations());
  if (p === "/api/vocabulary" && m === "GET") return json(res, store.vocabulary());
  if (p === "/api/places" && m === "GET")
    return json(
      res,
      store
        .places()
        .filter(
          (p) => url.searchParams.get("archived") === "true" || !p.archived,
        )
        .map(({ geometry, ...p }) =>
          url.searchParams.get("geometry") === "true" ? { ...p, geometry } : p,
        ),
    );
  const pm = p.match(/^\/api\/places\/([\w-]+)$/);
  if (pm) {
    const id = pm[1];
    if (m === "GET") return json(res, store.place(id));
  }
  if (p === "/api/cards" && m === "GET")
    return json(
      res,
      store
        .cards()
        .filter(
          (c) =>
            !url.searchParams.get("placeId") ||
            c.place_id === url.searchParams.get("placeId"),
        )
        .map(cardResponse),
    );
  const cm = p.match(/^\/api\/cards\/([^/]+)$/);
  if (cm) {
    const id = decodeURIComponent(cm[1]);
    if (m === "GET") return json(res, cardResponse(store.getCard(id)));
    if (m === "PATCH") return json(res, cardResponse(store.updateCard(id, input)));
  }
  if (p === "/api/queue" && m === "GET") {
    const q = store.queue();
    return json(res, {
      ...q,
      next: q.next ? { id: q.next.id, mode: q.next.mode } : null,
    });
  }
  if (p === "/api/study/offline/pack" && m === "POST") return json(res, store.offlinePack(input.shuffle));
  if (p === "/api/study/offline/review" && m === "POST") return json(res, store.syncOffline(input));
  if (p === "/api/study/upcoming" && m === "POST")
    return json(res, store.upcoming(input.token,input.shuffle));
  if (p === "/api/study/next" && m === "POST")
    return json(res, store.question(input));
  if (p === "/api/study/check" && m === "POST")
    return json(res, store.check(input.token, input.answer, input));
  if (p === "/api/study/rate" && m === "POST") {
    const saved = input.nextShuffle === undefined
      ? store.review(input.token, input.rating)
      : store.advance(input.token, input.rating, input.nextShuffle, input.offline);
    if (saved.next?.card?.geometry && saved.next.token === input.preparedToken) {
      saved.next = {...saved.next, card:{...saved.next.card, geometry:undefined}, reusePreparedGeometry:true};
    }
    return json(res, saved.card ? { ...saved, card: cardResponse(saved.card) } : saved);
  }
  if (p === "/api/study/log" && m === "GET")
    return json(
      res,
      store.studyLog({
        cardId: url.searchParams.get("cardId") || undefined,
        limit: Number(url.searchParams.get("limit") || 100),
        offset: Number(url.searchParams.get("offset") || 0),
        includePractice: url.searchParams.get("includePractice") === "true",
      }),
    );
  if (p === "/api/reviews" && m === "GET") return json(res, store.history());
  if (p === "/api/reviews/undo" && m === "POST") return json(res, store.undo());
  if (p === "/api/docs" && m === "GET")
    return json(
      res,
      JSON.parse(readFileSync(path.join(root, "public/api.json"), "utf8")),
    );
  return json(
    res,
    { error: "Unknown endpoint or method. See GET /api/docs." },
    404,
  );
}
const worldVersionFile = path.join(root, "dist/data/world.json.version");
const worldVersion = existsSync(worldVersionFile) ? readFileSync(worldVersionFile, "utf8").trim() : "";
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};
const server = http.createServer({ headersTimeout: 15000, requestTimeout: 60000 }, async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (!vite) {
    res.setHeader("Content-Security-Policy", [
      "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:", "font-src 'self'", "connect-src 'self'",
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
    if (cloud && process.env.GEO_DESKTOP_PROXY_PORT === "4388")
      browserOrigins.push("http://127.0.0.1:4388", "http://localhost:4388");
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
      if (accounts) {
        res.setHeader("X-Bunny-Geo-Account", account);
        if (req.headers["x-bunny-geo-account"] && req.headers["x-bunny-geo-account"] !== account)
          return json(res, {error:"Your signed-in account changed. Reload this page."}, 409);
        let payload;
        const readBody = limit => payload ??= body(req, limit);
        const conditionalWrite = req.method === "POST" && ["/api/study/next","/api/study/check","/api/study/rate","/api/study/offline/review"].includes(url.pathname);
        const reply = await accounts.run(account, async store => {
          const captured = {capture:true};
          await api(req,captured,url,false,store,readBody);
          return captured.reply;
        }, {conditionalWrite, preview:req.method === "POST" && url.pathname === "/api/study/upcoming"});
        return json(res,reply.data,reply.status);
      }
      return await api(req, res, url);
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
    const compressible = isWorld || (asset && /\.(js|css|svg|json)$/.test(file));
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
    json(res, { error: e.message }, [403,404,409,413,503].includes(e.status) ? e.status : 400);
  }
});
server.on("error", (error) => {
  console.error(
    error.code === "EADDRINUSE"
      ? `Port ${port} is already in use. Open http://${host}:${port} if Bunny Geo is already running, or choose another PORT.`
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
    json(res, { error: error.message }, [409, 413].includes(error.status) ? error.status : 400);
  }
});
server.listen(port, host, () => {
  port = server.address().port;
  const ready = () => console.log(
    `Bunny Geo is running at http://${host}:${port}\nLocal database: ${runtime}/geography.sqlite`,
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
