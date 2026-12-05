import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {get} from "node:http";
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {linkedTestAccount, webAccounts} from "../server/web-accounts.mjs";
import {signInTestCollections} from "../server/signin-test.mjs";
import {memoryFirestore} from "./fixtures/memory-firestore.mjs";

const audience = "/projects/123/locations/europe-west1/services/web";
const owner = {subject:"101",email:"owner@example.com"};
const guest = {subject:"202",email:"guest@example.com"};
const issuer = "https://cloud.google.com/iap";
const {privateKey, publicKey} = await generateKeyPair("ES256");
const token = (account, claims = {}) => new SignJWT({
  sub:account.subject,email:account.email,iss:issuer,aud:audience,
  iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+300,...claims,
}).setProtectedHeader({alg:"ES256",kid:"test-only"}).sign(privateKey);

test("only the configured owner can use the live policy", async () => {
  const identify = webAccounts({audience,owner,keys:publicKey});
  assert.equal(await identify(await token(owner)),"owner");
  assert.equal(await identify(await token(owner,{sub:"accounts.google.com:101"})),"owner");
  for (const claims of [{email:guest.email},{sub:guest.subject},{aud:"another service"},
    {iss:"another issuer"},{exp:1}]) {
    await assert.rejects(identify(await token(owner,claims)),{status:403});
  }
  await assert.rejects(identify(await token(guest)),{status:403});
  await assert.rejects(identify(undefined),{status:403});
});

const identityPlatform = {project:"test-geo",tenant:"production-tenant"};
function linkedToken(account,provider,overrides = {}) {
  const {project,tenant} = identityPlatform;
  const prefix = `securetoken.google.com/${project}/${tenant}:`;
  return token(account,{sub:prefix+account.uid,email:prefix+account.email,
    gcip:{sub:account.uid,email:account.email,email_verified:true,firebase:{tenant,sign_in_provider:provider}},...overrides});
}

test("production pins tenant identities and preserves the existing owner and guest collection keys", async () => {
  const invitedOwner = {...owner,uid:"owner-uid"}, invitedGuest = {email:guest.email,uid:"guest-uid"};
  const identify = webAccounts({audience,owner:invitedOwner,guests:[invitedGuest],identityPlatform,keys:publicKey});
  for (const provider of ["google.com","password"]) assert.equal(await identify(await linkedToken(invitedOwner,provider)),"owner");
  const key = await identify(await linkedToken(invitedGuest,"password"));
  assert.match(key,/^[a-f0-9]{64}$/);
  assert.equal(await identify(await linkedToken(invitedGuest,"google.com")),key);
  await assert.rejects(identify(await token(guest)),{status:403});
  for (const rejected of [
    linkedToken({...invitedOwner,uid:"unknown"},"password"),linkedToken({...invitedGuest,email:owner.email},"google.com"),
    linkedToken(invitedOwner,"anonymous"),linkedToken(invitedOwner,"password",{aud:"test-service"}),
    linkedToken(invitedOwner,"password",{gcip:{}}),
  ]) await assert.rejects(identify(await rejected),{status:403});
  const upgradedGuest = webAccounts({audience,owner:invitedOwner,guests:[{...guest,uid:"guest-uid"}],identityPlatform,keys:publicKey});
  assert.equal(await upgradedGuest(await linkedToken(invitedGuest,"password")),await upgradedGuest(await token(guest)));
  assert.throws(()=>webAccounts({audience,owner:invitedOwner,guests:[{...invitedGuest,uid:invitedOwner.uid}],identityPlatform,keys:publicKey}));
});

test("the invited Google and password identities reopen one durable test schedule", async t => {
  const project = "test-geo", tenant = "test-tenant", uid = "invited-uid";
  const identify = linkedTestAccount({audience, email:guest.email, project, tenant, uid, keys:publicKey});
  const prefix = `securetoken.google.com/${project}/${tenant}:`;
  const claims = {sub:uid,email:guest.email,email_verified:true,firebase:{tenant,sign_in_provider:"google.com"}};
  const signed = (inner, outer={}) => token(guest,{sub:prefix+uid,email:prefix+guest.email,gcip:JSON.stringify(inner),...outer});
  const google = await identify(await signed(claims));
  const password = await identify(await signed({...claims,firebase:{tenant,sign_in_provider:"password"}}));
  assert.equal(google,password);
  for (const other of [{email_verified:false},{sub:"another-uid"},{email:owner.email},
    {firebase:{tenant:"other",sign_in_provider:"password"}},{firebase:{tenant,sign_in_provider:"anonymous"}}])
    await assert.rejects(identify(await signed({...claims,...other})),{status:403});
  await assert.rejects(identify(await signed(claims,{sub:"accounts.google.com:202"})),{status:403});
  await assert.rejects(identify(await signed(claims,{aud:"another service"})),{status:403});
  const dir = mkdtempSync(join(tmpdir(),"bunny-linked-test-"));
  const docs = memoryFirestore();
  let collections = signInTestCollections(docs,dir);
  t.after(async()=>{await collections.close();rmSync(dir,{recursive:true,force:true});});
  await collections.run(google,s=>{
    assert.equal(s.queue().counts.new,8);
    const q=s.question();
    s.check(q.token,{reveal:true});
    s.review(q.token,1);
    s.setSettings({newPerDay:4});
  });
  await collections.close();
  collections=signInTestCollections(docs,dir);
  await collections.run(password,s=>{
    assert.equal(s.settings().newPerDay,4);
    assert.equal(s.stats().reviews,1);
    assert.equal(s.history()[0].grade,1);
  });
  assert.equal(await docs.get("bunnyGeoState/live"),undefined);
});

test("hosted API routes select study data from authenticated identity through a review", {timeout:30000}, async t => {
  const dir = mkdtempSync(join(tmpdir(),"bunny-account-api-"));
  writeFileSync(join(dir,"keys.json"),JSON.stringify({keys:[{...await exportJWK(publicKey),kid:"test-only",alg:"ES256"}]}));
  const child = spawn(process.execPath,["--import","./tests/fixtures/hosted-api.mjs","server/index.mjs"],{
    env:{...process.env,K_SERVICE:"test-web",GEO_HOST:"127.0.0.1",PORT:"0",GEO_DATA_DIR:dir,
      GEO_ORIGIN:"https://service.example",GEO_CUSTOM_ORIGINS:"https://geo.example https://second.example",
      GEO_FIRESTORE_PROJECT:"test-geo",GEO_OWNER_SUB:owner.subject,GEO_OWNER_EMAIL:owner.email,
      GEO_IDENTITY_PROJECT:identityPlatform.project,GEO_IDENTITY_TENANT:identityPlatform.tenant,GEO_OWNER_UID:"owner-uid",
      GEO_IAP_AUDIENCE:audience,GEO_IAP_GUESTS:JSON.stringify([{...guest,uid:"guest-uid"}])},stdio:["ignore","pipe","pipe"],
  });
  const exited = once(child,"exit");
  t.after(async()=>{child.kill();await exited;rmSync(dir,{recursive:true,force:true});});
  let stderr = "";
  child.stderr.on("data",chunk=>stderr+=chunk);
  const base = await Promise.race([
    new Promise(resolve=>{let output="";child.stdout.on("data",chunk=>{
      output+=chunk;const match=output.match(/http:\/\/127\.0\.0\.1:\d+/);if(match)resolve(match[0]);
    });}),exited.then(()=>{throw Error(stderr || "Test service exited");}),
  ]);
  const ownerJWT = await linkedToken({...owner,uid:"owner-uid"},"google.com");
  const guestJWT = await linkedToken({...guest,uid:"guest-uid"},"password");
  async function call(jwt,route,method="GET",input,headers={}) {
    const r=await fetch(base+"/api/"+route,{method,headers:{"Content-Type":"application/json",
      "X-Goog-IAP-JWT-Assertion":jwt,...headers},body:JSON.stringify(input)});
    return {status:r.status,key:r.headers.get("X-Bunny-Geo-Account"),data:await r.json()};
  }
  const a = await call(ownerJWT,"study/overview"), b = await call(guestJWT,"study/overview");
  assert.equal(a.status,200);assert.equal(b.status,200);
  assert.notEqual(a.key,b.key);assert.equal(a.data.settings.newPerDay,29);assert.equal(b.data.settings.newPerDay,15);
  assert.deepEqual((await call(ownerJWT,"browse")).data.places,(await call(guestJWT,"browse")).data.places);
  assert.equal((await call(guestJWT,"settings","PATCH",{newPerDay:8},{"X-Bunny-Geo-Account":a.key})).status,409);
  assert.equal((await call(guestJWT,"settings","PATCH",{newPerDay:8,modes:["identify"]})).status,200);
  const q = (await call(guestJWT,"study/next","POST",{})).data;
  assert.equal((await call(guestJWT,"study/check","POST",{token:q.token,answer:{text:"Alpha"}})).status,200);
  assert.equal((await call(guestJWT,"study/rate","POST",{token:q.token,rating:3})).status,200);
  assert.equal((await call(guestJWT,"stats")).data.reviews,1);
  assert.deepEqual((await call(ownerJWT,"reviews")).data,[]);
  assert.equal((await call(ownerJWT,"settings")).data.newPerDay,29);
  assert.equal((await call(guestJWT,"backup")).status,403);
  const pack = await call(ownerJWT,"study/offline/pack","POST",{shuffle:"local-offline"});
  assert.equal(pack.status,200);
  const downloaded = pack.data.questions[0];
  assert.equal(downloaded.offlinePlace.name,"Alpha");
  const at = new Date().toISOString();
  const event = {token:downloaded.token, answer:{text:"Alpha"}, rating:3, elapsedMs:0, startedAt:at, reviewedAt:at};
  for (const route of ["study/device/link","study/device/reviews","study/offline/review","study/offline/exchange"]) {
    assert.equal((await call(guestJWT,route,"POST",{})).status,409);
    assert.equal((await call(guestJWT,route,"POST",{},{"X-Bunny-Geo-Account":a.key})).status,409);
  }
  assert.equal((await call(guestJWT,"study/offline/review","POST",event,{"X-Bunny-Geo-Account":b.key})).status,404);
  for (let i=0;i<2;i++) {
    const reply = await call(ownerJWT,"study/offline/review","POST",event,{"X-Bunny-Geo-Account":a.key});
    assert.equal(reply.status,200);
    assert.deepEqual(reply.data,{status:"applied"});
  }
  assert.equal((await call(ownerJWT,"stats")).data.reviews,1);
  assert.equal((await call(guestJWT,"stats")).data.reviews,1);
  const outsider = await token({subject:"303",email:"other@example.com"});
  // Send an explicit Host to the loopback test server, as the Cloud Run frontend does.
  const healthOn = (host, origin, jwt) => new Promise((resolve,reject) => {
    const headers = {host, origin, ...(jwt && {"X-Goog-IAP-JWT-Assertion":jwt})};
    get(base + "/api/health",{headers},res => {
      res.resume();
      resolve(res.statusCode);
    }).on("error",reject);
  });
  for (const host of ["service.example","geo.example","second.example"]) {
    assert.equal(await healthOn(host,"https://" + host,ownerJWT),200);
    assert.equal(await healthOn(host,"https://" + host,outsider),403);
    assert.equal(await healthOn(host,"https://" + host),403);
  }
  assert.equal(await healthOn("geo.example","https://service.example",ownerJWT),403);
  assert.equal(await healthOn("other.example","https://other.example",ownerJWT),403);
  for (const url of ["/","/api/stats","/api/study/overview"]) {
    assert.equal((await fetch(base+url,{headers:{"X-Goog-IAP-JWT-Assertion":outsider}})).status,403);
  }
});

test("the isolated sign-in service admits its invited Google account to disposable study only", {timeout:30000}, async t => {
  const dir = mkdtempSync(join(tmpdir(),"bunny-signin-test-"));
  writeFileSync(join(dir,"keys.json"),JSON.stringify({keys:[{...await exportJWK(publicKey),kid:"test-only",alg:"ES256"}]}));
  const service = "bunny-geo-signin-test";
  const testAudience = "/projects/123/locations/europe-west1/services/" + service;
  const env = {
    ...process.env, K_SERVICE:service, GEO_DATA_DIR:dir, GEO_HOST:"127.0.0.1", PORT:"0",
    GEO_IAP_AUDIENCE:testAudience, GEO_SIGNIN_TEST_EMAIL:guest.email, GEO_FIRESTORE_PROJECT:"",
  };
  const child = spawn(process.execPath,["--import","./tests/fixtures/hosted-api.mjs","server/index.mjs"],
    {env, stdio:["ignore","pipe","pipe"]});
  const done = once(child,"exit");
  t.after(async()=>{child.kill();await done;rmSync(dir,{recursive:true,force:true});});
  let error = "";
  child.stderr.setEncoding("utf8").on("data", chunk=>{ error += chunk; });
  const base = await Promise.race([
    new Promise(resolve => {
      let text = "";
      child.stdout.on("data", chunk => {
        text += chunk;
        const match = text.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) resolve(match[0]);
      });
    }),
    done.then(()=>{throw Error(error || "Test service stopped before listening.");}),
  ]);
  const get = (path, jwt) => fetch(base+path,{headers:jwt ? {"X-Goog-IAP-JWT-Assertion":jwt} : {}});
  const invited = await token(guest,{aud:testAudience});
  assert.equal((await get("/api/stats")).status,403);
  assert.equal((await get("/api/stats",await token(owner,{aud:testAudience}))).status,403);
  assert.equal((await get("/api/stats",await token(guest))).status,403);
  assert.equal((await get("/api/stats",await token(guest,{aud:testAudience,sub:""}))).status,403);
  const overview = await get("/api/study/overview",invited);
  assert.equal(overview.status,200);
  assert.match(overview.headers.get("X-Bunny-Geo-Account"),/^[0-9a-f]{64}$/);
  assert.equal((await overview.json()).storage,"test");
  assert.equal((await (await get("/api/browse",invited)).json()).places.length,8);
  assert.equal((await (await get("/api/stats",invited)).json()).reviews,0);
  assert.equal((await get("/api/backup",invited)).status,403);
});
