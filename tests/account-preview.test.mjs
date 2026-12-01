import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createInterface} from "node:readline";
import test from "node:test";

test("local browser sessions switch, keep separate ratings, and sign out", {timeout:30000}, async t => {
  const child = spawn(process.execPath,["scripts/account-preview.mjs","learner@example.test"],{
    env:{...process.env,BUNNY_PREVIEW_PORT:"0"},stdio:["ignore","pipe","pipe"],
  });
  const done = once(child,"exit");
  t.after(async () => {child.kill();await done;});
  let error = "";
  child.stderr.setEncoding("utf8").on("data",chunk => { error += chunk; });
  const lines = createInterface({input:child.stdout});
  const base = await Promise.race([
    once(lines,"line").then(([line])=>new URL(line.slice(line.indexOf("http://"))).origin),
    done.then(()=>{throw Error(error || "Preview stopped");}),
  ]);
  const call = (path,cookie="",method="GET",body) => fetch(base+path,{
    method,redirect:"manual",headers:{Cookie:cookie,Origin:base,"Content-Type":"application/json"},
    body:body ? JSON.stringify(body) : undefined,
  });
  const enter = async (slot,old) => {
    const res = await call("/preview/use/"+slot,old,"POST");
    assert.equal(res.status,303);
    return res.headers.get("set-cookie").split(";")[0];
  };
  assert.equal((await call("/")).headers.get("location"),"/preview/accounts");
  assert.match(await (await call("/preview/accounts")).text(),/learner@example.test/);
  const owner = await enter("owner");
  const guest = await enter("guest",owner);
  assert.equal((await call("/api/study/overview",guest)).headers.get("x-bunny-geo-preview"),"accounts");
  assert.equal((await call("/api/stats",owner)).status,401);
  const guestCards = await (await call("/api/browse",guest)).json();
  assert.ok(guestCards.places.some(p=>p.name==="Iceland"));
  assert.equal((await call("/api/settings",guest,"PATCH",{newPerDay:6,modes:["identify"]})).status,200);
  const {token} = await (await call("/api/study/next",guest,"POST",{})).json();
  assert.equal((await call("/api/study/check",guest,"POST",{token,answer:{reveal:true}})).status,200);
  assert.equal((await call("/api/study/rate",guest,"POST",{token,rating:3})).status,200);
  const independent = await enter("owner");
  const byId = (a,b) => a.id.localeCompare(b.id);
  assert.deepEqual((await (await call("/api/browse",independent)).json()).places.sort(byId),guestCards.places.sort(byId));
  assert.equal((await (await call("/api/stats",guest)).json()).reviews,1);
  assert.equal((await (await call("/api/stats",independent)).json()).reviews,0);
  assert.equal((await (await call("/api/settings",independent)).json()).newPerDay,15);
  assert.equal((await fetch(base+"/preview/sign-out",{method:"POST",headers:{Origin:"http://example.test",Cookie:guest}})).status,403);
  assert.equal((await call("/preview/sign-out",guest,"POST")).status,303);
  assert.equal((await call("/api/stats",guest)).status,401);
  const returned = await enter("guest");
  assert.equal((await (await call("/api/stats",returned)).json()).reviews,1);
});
