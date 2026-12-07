import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {errorReply, withRetry} from "../server/errors.mjs";
import {webAccounts} from "../server/web-accounts.mjs";

test("a request at fault is final, and anything the server did not expect can be retried", () => {
  assert.deepEqual(errorReply(Error("Invalid rating.")), {status:400, unexpected:false, data:{error:"Invalid rating.", retry:false}});
  let sqlite;
  try { new DatabaseSync(":memory:").exec("SELECT * FROM missing"); } catch (error) { sqlite = error; }
  for (const error of [TypeError("Cannot read properties of undefined"), sqlite, new DOMException("timed out", "TimeoutError")])
    assert.deepEqual(errorReply(error), {status:500, unexpected:true,
      data:{error:"The server could not finish this request. Try again.", retry:true}});
  assert.equal(errorReply(Object.assign(Error("Firestore could not confirm the operation."), {status:503})).data.retry, true);
  assert.equal(errorReply(Object.assign(Error("Saved since."), {status:409})).data.retry, true);
  assert.equal(errorReply(Object.assign(Error("Used for a different event."), {status:409, retry:false})).data.retry, false);
  assert.equal(errorReply(Object.assign(Error("Too large."), {status:413})).data.retry, false);
});

test("a signed-in identity without an account here is reported as a rejected sign-in", async () => {
  const identify = webAccounts({audience:"/projects/1/global/backendServices/2", owner:{subject:"1234", email:"owner@example.com"}});
  const error = await identify("not-a-token").catch(e => e);
  assert.deepEqual(errorReply(error), {status:403, unexpected:false,
    data:{error:"This Google account does not have access.", retry:true, signIn:"rejected"}});
});

test("error bodies written by hand gain the retry answer, and successful replies stay unchanged", () => {
  assert.deepEqual(withRetry({error:"Unknown endpoint."}, 404), {error:"Unknown endpoint.", retry:false});
  assert.deepEqual(withRetry({error:"Your signed-in account changed."}, 409), {error:"Your signed-in account changed.", retry:true});
  assert.deepEqual(withRetry({error:"Kept as sent.", retry:false}, 409), {error:"Kept as sent.", retry:false});
  assert.deepEqual(withRetry({ok:true}, 200), {ok:true});
});
