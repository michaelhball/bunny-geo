// Disposable two-account preview. Neither process uses real credentials or reaches Google.
import {spawn} from "node:child_process";
import {randomUUID} from "node:crypto";
import {once} from "node:events";
import {mkdtemp, rm, writeFile} from "node:fs/promises";
import http from "node:http";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {exportJWK, generateKeyPair, SignJWT} from "jose";

if (process.env.K_SERVICE) throw Error("Run the account preview on your computer.");
const root = fileURLToPath(new URL("../", import.meta.url));
const port = Number(process.env.BUNNY_PREVIEW_PORT ?? 4392);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error("Invalid preview port.");
const guestEmail = process.argv[2] || "guest@example.test";
if (!/^[\w.+-]+@[\w.-]+\.[a-z]+$/i.test(guestEmail) || guestEmail.toLowerCase() === "owner@example.test")
  throw Error("Supply a distinct email label for the local guest.");
const accounts = {
  owner:{subject:"101", email:"owner@example.test"},
  guest:{subject:"202", email:guestEmail},
};
const audience = "/projects/123/locations/test/services/account-preview";
const sessions = new Map();
const {publicKey, privateKey} = await generateKeyPair("ES256");
const directory = await mkdtemp(join(tmpdir(),"bunny-account-preview-"));
let origin, cookieName, backend, child;
const server = http.createServer((req,res) => {
  handle(req,res).catch(() => {
    if (res.headersSent) res.destroy();
    else reply(res,502,"Preview server unavailable");
  });
});
function reply(res, status, message, headers = {}) {
  res.writeHead(status,{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store",...headers});
  res.end(message);
}
function chooser(res, account) {
  const who = account ? '<p>Using ' + accounts[account].email + '.</p>' : '';
  const signOut = account ? '<form method="post" action="/preview/sign-out"><button>Sign out</button></form>' : '';
  const options = Object.entries(accounts).map(([id,a]) =>
    '<form method="post" action="/preview/use/' + id + '"><button>' +
    (id === "owner" ? "Owner" : "Guest") + ' · ' + a.email + '</button></form>').join('');
  reply(res,200,'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Local accounts · bunny geo</title>' +
    '<style>body{background:#f5f7f3;color:#263c30;font:1rem/1.5 system-ui;margin:0}main{max-width:31rem;margin:10vh auto;padding:1.75rem;background:white;border:1px solid #d5dfd6;border-radius:.75rem}h1{font-size:1.6rem;margin:0}button{width:100%;margin:.3rem 0;text-align:left;background:white;border:1px solid #b6c8ba;border-radius:.4rem;padding:.7rem 1rem;font:inherit;color:inherit;cursor:pointer}button:focus-visible,button:hover{outline:2px solid #447459}</style>' +
    '<main><h1>Local test accounts</h1><p>Choose an account to try bunny geo with disposable progress. These sample identities simulate Google sign-in.</p>' +
    who + options + signOut + '</main></html>',{"Content-Type":"text/html; charset=utf-8",
      "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"});
}
async function handle(req,res) {
  if (!origin || req.headers.host !== new URL(origin).host ||
      !req.url.startsWith("/") || req.url.startsWith("//")) return reply(res,403,"Invalid preview request");
  const url = new URL(req.url,origin);
  const external = req.headers.origin && req.headers.origin !== origin;
  if (url.origin !== origin || external || (req.method !== "GET" && req.method !== "HEAD" && req.headers.origin !== origin))
    return reply(res,403,"Use the local preview page.");
  const sid = (req.headers.cookie || "").split(/;\s*/).find(c=>c.startsWith(cookieName+"="))?.slice(cookieName.length+1);
  const account = sessions.get(sid);
  if (req.method === "GET" && url.pathname === "/preview/accounts") return chooser(res, account);
  const use = /^\/preview\/use\/(owner|guest)$/.exec(url.pathname);
  if (req.method === "POST" && (use || url.pathname === "/preview/sign-out")) {
    if (sid) sessions.delete(sid);
    const fresh = use ? randomUUID() : "";
    if (use) sessions.set(fresh, use[1]);
    return reply(res,303,"",{"Location":use ? "/" : "/preview/accounts",
      "Set-Cookie":cookieName+"="+fresh+"; Path=/; HttpOnly; SameSite=Strict"+(use ? "" : "; Max-Age=0")});
  }
  if (!account) {
    if (url.pathname.startsWith("/api/")) return reply(res,401,JSON.stringify({error:"Choose a local test account."}),{"Content-Type":"application/json"});
    return reply(res,303,"",{"Location":"/preview/accounts"});
  }
  if (!backend) return reply(res,503,"The local test app is starting.");
  const user = accounts[account];
  const assertion = await new SignJWT({email:user.email}).setProtectedHeader({alg:"ES256",kid:"preview"})
    .setSubject(user.subject).setIssuer("https://cloud.google.com/iap").setAudience(audience)
    .setIssuedAt().setExpirationTime("5m").sign(privateKey);
  const headers = {host:req.headers.host, "x-goog-iap-jwt-assertion":assertion};
  for (const key of ["accept","accept-encoding","content-type","content-length","origin","range","if-none-match","if-modified-since","sec-fetch-site","x-bunny-geo-account"])
    if (req.headers[key] !== undefined) headers[key] = req.headers[key];
  const upstream = http.request({hostname:"127.0.0.1",port:backend,method:req.method,path:req.url,headers}, response => {
    const replyHeaders = {...response.headers};
    if (url.pathname === "/api/study/overview") replyHeaders["x-bunny-geo-preview"] = "accounts";
    if (replyHeaders["content-type"]?.startsWith("text/html")) replyHeaders["cache-control"] = "no-store";
    res.writeHead(response.statusCode,replyHeaders);
    response.on("error",()=>res.destroy());
    response.pipe(res);
  });
  upstream.on("error",()=>{ if (res.headersSent) res.destroy(); else reply(res,502,"Preview server unavailable"); });
  res.on("close",()=>upstream.destroy());
  req.pipe(upstream);
}
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  if (server.listening) {
    server.close();
    server.closeAllConnections();
  }
  if (child && child.exitCode === null && child.signalCode === null) {
    const ended = once(child,"exit");
    child.kill();
    await ended;
  }
  await rm(directory,{force:true,recursive:true});
}
process.once("SIGINT",stop);
process.once("SIGTERM",stop);
try {
  await writeFile(join(directory,"keys.json"),JSON.stringify({keys:[{...await exportJWK(publicKey),kid:"preview",alg:"ES256"}]}),{mode:0o600});
  server.listen(port,"127.0.0.1");
  await once(server,"listening");
  origin = "http://127.0.0.1:"+server.address().port;
  cookieName = "bunnyGeoPreview"+server.address().port;
  child = spawn(process.execPath,["--import","./tests/fixtures/hosted-api.mjs","server/index.mjs"],{
    cwd:root,env:{
      K_SERVICE:"local-account-preview",BUNNY_ACCOUNT_PREVIEW:"1",
      GEO_HOST:"127.0.0.1",PORT:"0",GEO_DATA_DIR:directory,GEO_ORIGIN:origin,GEO_FIRESTORE_PROJECT:"test-geo",
      GEO_OWNER_SUB:accounts.owner.subject,GEO_OWNER_EMAIL:accounts.owner.email,GEO_IAP_AUDIENCE:audience,
      GEO_IAP_GUESTS:JSON.stringify([accounts.guest]), ...(process.env.TZ && {TZ:process.env.TZ}),
    },stdio:["ignore","pipe","inherit"],
  });
  child.once("exit",()=>{if (!stopping) {process.exitCode=1;void stop();}});
  child.stdout.setEncoding("utf8");
  let output = "";
  for await (const chunk of child.stdout) {
    if (backend) continue;
    output += chunk;
    const match = /Bunny Geo is running at http:\/\/127\.0\.0\.1:(\d+)/.exec(output);
    if (match) {
      backend = Number(match[1]);
      console.log("Local account preview ready at "+origin+"/preview/accounts");
    }
  }
} finally {
  await stop();
}
