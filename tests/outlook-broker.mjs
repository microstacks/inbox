import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const broker = await import(pathToFileURL(resolve(process.argv[2], "apps/web/utils/outlook/stackhub-broker.ts")));
const id = "i".repeat(43);
const handoff = "h".repeat(43);
const proof = "stack_microsoft_" + "p".repeat(43);
const refreshToken = "pipes_" + "r".repeat(43);
const origin = "https://stackhub.fixture.test";
process.env.INBOX_SHARED_STACKHUB = "1";
process.env.INBOX_MICROSOFT_PIPES_ORIGIN = origin;
process.env.INTERNAL_API_KEY = "local-test-key";

test("broker authorization and refresh are bound to Inbox's private mount", async t => {
  const authorizations = [];
  let challenge;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    calls.push(path);
    assert.equal(new URL(url).origin, "http://127.0.0.1:18192");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.get("cookie"), null);
    assert.match(init.headers.get("authorization"), /^Bearer [A-Za-z0-9_-]{43}$/);
    authorizations.push(init.headers.get("authorization"));
    if (path === "/microsoft/attempts") {
      const request = JSON.parse(init.body);
      assert.equal(request.proof, proof);
      assert(request.scopes.includes("MailboxSettings.ReadWrite"));
      challenge = request.challenge;
      return Response.json({ id, handoff, authorization: origin + "/api/microsoft/inbox/handoff/" + id });
    }
    if (path === "/microsoft/attempts/" + id) return Response.json({ status: "ready" });
    assert.equal(path, "/microsoft/token");
    assert.equal(init.body.get("client_id"), "microstacks-microsoft-inbox");
    if (init.body.get("grant_type") === "authorization_code") {
      assert.equal(init.body.get("code"), id);
      assert.equal(createHash("sha256").update(init.body.get("code_verifier")).digest("base64url"), challenge);
      return Response.json({ access_token: "access", refresh_token: refreshToken });
    }
    assert.equal(init.body.get("grant_type"), "refresh_token");
    assert.equal(init.body.get("refresh_token"), refreshToken);
    return Response.json({ access_token: "renewed" });
  });
  await assert.rejects(() => broker.startOutlookBroker("stack_gmail_" + "p".repeat(43), "nonce"), { status: 401 });
  assert.deepEqual(await broker.startOutlookBroker(proof, "nonce"), { id, handoff });
  const state = { type: "account-linking", provider: "microsoft", userId: "user_a",
    nonce: "nonce", brokerAttempt: id, brokerHandoff: handoff };
  assert.equal(broker.outlookHandoffPage(state, id, "user_b").status, 400);
  assert.equal(broker.outlookHandoffPage(state, "a".repeat(43), "user_a").status, 400);
  assert.equal(broker.outlookHandoffPage(state, id, "user_a").status, 200);
  assert.equal((await (await broker.redeemOutlookAttempt(id, "nonce")).json()).refresh_token, refreshToken);
  assert(broker.isOutlookBrokerRefreshToken(refreshToken));
  assert(!broker.isOutlookBrokerRefreshToken("other-refresh-token"));
  assert.equal((await (await broker.refreshOutlookBrokerToken(refreshToken)).json()).access_token, "renewed");
  assert.deepEqual(calls, ["/microsoft/attempts", "/microsoft/attempts/" + id, "/microsoft/token", "/microsoft/token"]);
  assert.equal(new Set(authorizations).size, 1);
});

test("a denied attempt never reaches the token endpoint", async t => {
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, "http://127.0.0.1:18192/microsoft/attempts/" + id);
    return Response.json({ status: "denied" });
  });
  assert.equal((await broker.redeemOutlookAttempt(id, "nonce")).status, 400);
});
