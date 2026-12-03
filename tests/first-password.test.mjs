import test from "node:test";
import assert from "node:assert/strict";
import {createFirstPassword} from "../deploy/signin/first-password.js";

test("verified email setup sets only the invited user's first password", async t => {
  const user = {uid:"invited",tenantId:"test",auth:{app:{options:{apiKey:"test"}}},getIdToken:async () => "test-token"};
  const account = {localId:user.uid, providerUserInfo:[{providerId:"password"}]};
  const save = t.mock.fn();
  t.mock.method(globalThis,"fetch",async (url,options) => {
    assert.equal(url.origin,"https://identitytoolkit.googleapis.com");
    assert.deepEqual(JSON.parse(options.body),{idToken:"test-token",tenantId:"test"});
    return Response.json({users:[account]});
  });
  assert.equal(await createFirstPassword(user,"first",save),true);
  assert.deepEqual(save.mock.calls[0].arguments,[user,"first"]);

  account.passwordUpdatedAt = 12345678;
  assert.equal(await createFirstPassword(user,"replacement",save),false);
  account.localId = "different-user";
  await assert.rejects(createFirstPassword(user,"replacement",save),/lookup failed/);
  assert.equal(save.mock.callCount(),1);
});
