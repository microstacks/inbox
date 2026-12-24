import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const source = process.argv[2];
const dependencies = process.env.WORKOS_TEST_ROOT;
if (!source || !dependencies) throw new Error("Pass the patched source and set WORKOS_TEST_ROOT to the dependency root.");

const parentURL = pathToFileURL(resolve(dependencies, "package.json")).href;
registerHooks({
  resolve(specifier, context, next) {
    if (/^(better-auth(?:\/|$)|jose$|zod$)/.test(specifier)) return next(specifier, { ...context, parentURL });
    return next(specifier, context);
  },
});

const { betterAuth } = await import("better-auth");
const { memoryAdapter } = await import("better-auth/adapters/memory");
const { SignJWT, exportJWK, generateKeyPair } = await import("jose");
const { createWorkosDeviceClient, getWorkosDeviceConfig } = await import(
  pathToFileURL(resolve(source, "apps/web/utils/auth/workos-device-client.ts")).href
);
const { workosDevicePlugin } = await import(
  pathToFileURL(resolve(source, "apps/web/utils/auth/workos-device-plugin.ts")).href
);
const { workosDeviceRequest } = await import(
  pathToFileURL(resolve(source, "apps/web/utils/auth/workos-device-request.ts")).href
);

test("public device sign-in creates an Inbox session without connecting a mailbox", async t => {
  const issuer = "https://stackhub-test.authkit.app";
  const clientId = "client_inboxtest";
  const baseURL = "http://inbox.microstacks.local";
  const keys = await generateKeyPair("RS256", { extractable: true });
  const jwk = { ...await exportJWK(keys.publicKey), kid: "test-key", alg: "RS256" };
  const db = { user: [], account: [], session: [], verification: [] };
  const savedProofs = [];
  let tokenPolls = 0;
  let decision = "authorization_pending";
  let audience = clientId;
  let email = "me@example.test";
  let subject = "user_1";
  let verified = true;
  let verificationUrl = `${issuer}/device`;
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);
  const app = betterAuth({
    baseURL,
    secret: "test-only-local-inbox-session-secret-not-for-release",
    database: memoryAdapter(db),
    rateLimit: { enabled: false },
    plugins: [workosDevicePlugin(createWorkosDeviceClient(
      getWorkosDeviceConfig(issuer, clientId),
      async (address, options) => {
        const url = new URL(address);
        assert.equal(url.origin, issuer);
        if (url.pathname === "/oauth2/jwks") return Response.json({ keys: [jwk] });
        const body = new URLSearchParams(options.body);
        assert.equal(body.get("client_id"), clientId);
        assert(!body.has("client_secret") && !body.has("redirect_uri"));
        if (url.pathname === "/oauth2/device_authorization") {
          assert.equal(body.get("scope"), "openid profile email");
          return Response.json({
            device_code: "browser-must-not-see-this",
            user_code: "ABCD-EFGH",
            verification_uri: verificationUrl,
            interval: 5,
            expires_in: 300,
          });
        }
        assert.equal(url.pathname, "/oauth2/token");
        tokenPolls++;
        assert.equal(body.get("device_code"), "browser-must-not-see-this");
        assert.equal(body.get("grant_type"), "urn:ietf:params:oauth:grant-type:device_code");
        if (decision !== "approved") return Response.json({ error: decision }, { status: 400 });
        const idToken = await new SignJWT({ email, email_verified: verified, name: "Inbox User" })
          .setProtectedHeader({ alg: "RS256", kid: "test-key" })
          .setIssuer(issuer).setAudience(audience).setSubject(subject)
          .setIssuedAt().setExpirationTime("5m").sign(keys.privateKey);
        return Response.json({ id_token: idToken, access_token: "unused-bearer", refresh_token: "unused-refresh" });
      },
    ), async (sessionToken, accessToken) => { savedProofs.push({ sessionToken, accessToken }); })],
  });

  async function post(path, { attemptId } = {}, cookie, origin = baseURL) {
    const request = workosDeviceRequest(attemptId);
    return app.handler(new Request(`${baseURL}/api/auth/workos/device/${path}`, {
      ...request,
      headers: { ...request.headers, origin, ...(cookie && { cookie }) },
    }));
  }
  async function start() {
    const response = await post("start");
    assert.equal(response.status, 200);
    const setCookie = response.headers.getSetCookie().find(value => value.includes("stackhub_device"));
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /Path=\/api\/auth\/workos\/device/i);
    const attempt = await response.json();
    assert.equal(attempt.userCode, "ABCD-EFGH");
    assert.equal(attempt.verificationUrl, verificationUrl);
    assert(!JSON.stringify(attempt).includes("browser-must-not-see-this"));
    return { attemptId: attempt.attemptId, cookie: setCookie.split(";")[0] };
  }
  const poll = ({ attemptId, cookie }, origin) => post("poll", { attemptId }, cookie, origin);
  const advance = seconds => { clock += seconds * 1000; };
  const sessionCookie = response => response.headers.getSetCookie().find(value => value.includes("session_token"))?.split(";")[0];
  const read = cookie => app.handler(new Request(`${baseURL}/api/auth/get-session`, { headers: { cookie } }));

  const firstRequest = new Request(`${baseURL}/api/auth/workos/device/start`, workosDeviceRequest());
  assert.equal(firstRequest.headers.get("content-type"), "application/json");
  assert.deepEqual(await firstRequest.json(), {}, "the first request must send JSON before an attempt ID exists");
  assert.equal((await post("start", undefined, undefined, "https://untrusted.example")).status, 403);
  const attempt = await start();
  assert.equal((await poll(attempt, "https://untrusted.example")).status, 403);
  assert.equal((await (await poll({ attemptId: attempt.attemptId })).json()).status, "expired");
  assert.equal((await (await poll(attempt)).json()).status, "pending");
  assert.equal(tokenPolls, 0, "server enforces the provider interval");
  advance(5);
  assert.equal((await (await poll(attempt)).json()).status, "pending");
  decision = "slow_down";
  advance(5);
  assert.deepEqual(await (await poll(attempt)).json(), { status: "pending", retryAfter: 10 });
  advance(10);
  decision = "approved";
  const done = await poll(attempt);
  assert.deepEqual(await done.json(), { status: "signed-in" });
  const session = await (await read(sessionCookie(done))).json();
  assert.equal(session.user.email, email);
  assert.deepEqual(savedProofs, [{ sessionToken: db.session[0].token, accessToken: "unused-bearer" }]);
  assert.equal(db.account.length, 1);
  assert.equal(db.account[0].providerId, "workos-connect");
  assert(!JSON.stringify(db).includes("unused-refresh"));
  assert(!JSON.stringify(db).includes("unused-bearer"));
  assert.equal((await (await poll(attempt)).json()).status, "expired", "a successful device attempt cannot be replayed");

  const returning = await start();
  advance(5);
  const again = await poll(returning);
  assert.equal((await (await read(sessionCookie(again))).json()).user.id, session.user.id);
  assert.equal(db.user.length, 1);

  subject = "different-provider-user";
  const collision = await start();
  advance(5);
  const refused = await poll(collision);
  assert.deepEqual(await refused.json(), { status: "existing-account" });
  assert.equal(sessionCookie(refused), undefined);
  assert.equal(db.account.length, 1);

  for (const invalid of ["audience", "unverified"]) {
    audience = invalid === "audience" ? "client_wrong" : clientId;
    verified = invalid !== "unverified";
    email = "other@example.test";
    const bad = await start();
    advance(5);
    assert.deepEqual(await (await poll(bad)).json(), { status: "failed" });
  }
  assert.equal(db.user.length, 1);

  const cancelled = await start();
  await post("cancel", { attemptId: cancelled.attemptId }, cancelled.cookie);
  advance(5);
  assert.equal((await (await poll(cancelled)).json()).status, "expired");

  const expired = await start();
  advance(301);
  assert.equal((await (await poll(expired)).json()).status, "expired");

  verificationUrl = "https://other.example/device";
  assert.equal((await post("start", {})).status, 502);
  assert.equal(savedProofs.length, 2, "only verified sign-ins save a server-side proof");
});
