import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const source = resolve(process.argv[2], "apps/web");
const dependencies = process.env.WORKOS_TEST_ROOT;
if (!dependencies) throw new Error("Set WORKOS_TEST_ROOT to the test dependency root");
const parentURL = pathToFileURL(resolve(dependencies, "package.json")).href;
registerHooks({
  resolve(specifier, context, next) {
    if (/^(better-auth(?:\/|$)|zod$)/.test(specifier)) return next(specifier, { ...context, parentURL });
    if (specifier.startsWith("@/")) return next(pathToFileURL(resolve(source, specifier.slice(2) + ".ts")).href, context);
    return next(specifier, context);
  },
});
const { betterAuth } = await import("better-auth");
const { memoryAdapter } = await import("better-auth/adapters/memory");
const { sharedStackhubPlugin } = await import("@/utils/auth/shared-stackhub-plugin");
const { proxyStackhubBrowser, readStackhubIdentity } = await import("@/utils/auth/shared-stackhub");
const baseURL = "https://inbox.microstacks.local";
const issuer = "https://fixture.authkit.app";

test("Inbox provisions by verified subject and never merges a different identity by email", async () => {
  const db = { user: [], account: [], session: [], verification: [] };
  const proof = [];
  const external = {
    issuer, subject: "user_gateway", accountId: issuer + "#user_gateway",
    email: "user@fixture.test", name: "Verified User", proof: "private-fixture",
  };
  const app = betterAuth({
    baseURL, secret: "local-test-secret-for-better-auth-only-123456789",
    database: memoryAdapter(db), rateLimit: { enabled: false },
    plugins: [sharedStackhubPlugin(async (...args) => { proof.push(args); }, async headers =>
      headers.get("cookie")?.includes("fixture-gateway") ? external : null)],
  });
  const visit = cookie => app.handler(new Request(baseURL + "/api/auth/workos/gateway", {
    headers: { cookie, "X-StackHub-Subject": "user_untrusted" },
  }));
  assert.equal((await visit("")).headers.get("location"), "/login");
  assert.equal(db.user.length, 0);
  const good = await visit("gateway=fixture-gateway");
  assert.equal(good.headers.get("location"), "/");
  assert.equal(db.account[0].accountId, issuer + "#user_gateway");
  assert.equal(db.account[0].providerId, "workos-connect");
  assert.equal(proof.length, 1);
  assert.equal(proof[0][1], external.proof);
  assert(!good.headers.getSetCookie().join().includes(external.proof));
  external.accountId = issuer + "#user_different";
  external.subject = "user_different";
  assert.equal((await visit("gateway=fixture-gateway")).status, 409);
  assert.equal(db.user.length, 1);
});

test("only the private authenticated session lookup receives the browser session cookie", async t => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "http://127.0.0.1:18191/session?proof=1");
    assert.equal(options.headers.Cookie, "__Host-stackhub_session=" + "a".repeat(43));
    assert.equal(options.headers.Authorization, "Bearer fixture-private-key");
    return Response.json({ issuer, subject: "user_gateway", email: "user@fixture.test", name: "Verified User" });
  });
  const previous = [process.env.INTERNAL_API_KEY, process.env.INBOX_WORKOS_ISSUER];
  t.after(() => {
    for (const [i, key] of ["INTERNAL_API_KEY", "INBOX_WORKOS_ISSUER"].entries()) {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    }
  });
  process.env.INTERNAL_API_KEY = "fixture-private-key";
  process.env.INBOX_WORKOS_ISSUER = issuer;
  const headers = new Headers({
    Cookie: "__Host-stackhub_session=" + "a".repeat(43) + "; inbox_cookie=not-forwarded",
    "X-StackHub-Subject": "user_forged",
  });
  assert.equal((await readStackhubIdentity(headers, true)).subject, "user_gateway");
  assert.equal(await readStackhubIdentity(new Headers({ "X-StackHub-Subject": "user_forged" }), true), null);
});

test("browser routes carry cookies and redirects but do not forward the private key", async t => {
  const expected = ["http://127.0.0.1:18191/login", "http://127.0.0.1:18191/logout", "http://127.0.0.1:18190/google"];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, expected.shift());
    assert.equal(options.headers.get("authorization"), null);
    return new Response(null, { status: 303, headers: {
      Location: "/",
      "Set-Cookie": "__Host-stackhub_session=fixture; Path=/; HttpOnly",
    } });
  });
  for (const action of ["/login", "/logout", "/google"]) {
    const result = await proxyStackhubBrowser(new Request(baseURL + action), action);
    assert.equal(result.headers.get("location"), "/");
    assert.equal(result.headers.has("set-cookie"), action !== "/google");
  }
  assert.equal(expected.length, 0);
});

test("only login initiates the configured hosted sign-in and receives the callback query", async t => {
  const broker = "https://stackhub.fixture.test";
  const previous = process.env.INBOX_STACKHUB_SIGN_IN_ORIGIN;
  process.env.INBOX_STACKHUB_SIGN_IN_ORIGIN = broker;
  t.after(() => {
    if (previous === undefined) delete process.env.INBOX_STACKHUB_SIGN_IN_ORIGIN;
    else process.env.INBOX_STACKHUB_SIGN_IN_ORIGIN = previous;
  });
  const authorize = broker + "/api/inbox/sign-in/start?attempt=fixture";
  const callback = "?ticket=fixture&state=fixture";
  const signedOut = "__Host-stackhub_signed_out=" + "c".repeat(43);
  const resume = "?signin=" + "c".repeat(43);
  let destination = authorize;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith(callback)) {
      assert.equal(url, "http://127.0.0.1:18191/login" + callback);
      assert.equal(options.headers.get("cookie"), "__Host-stackhub_attempt=" + "b".repeat(43));
      return new Response(null, { status: 303, headers: { Location: "/" } });
    }
    if (url.endsWith(resume)) assert.equal(options.headers.get("cookie"), signedOut);
    return new Response(null, { status: 303, headers: { Location: destination } });
  });
  const visit = async path => proxyStackhubBrowser(new Request(baseURL + path), path);
  assert.equal((await visit("/login")).headers.get("location"), authorize);
  assert.equal((await proxyStackhubBrowser(new Request(baseURL + "/login" + resume, {
    headers: { cookie: signedOut },
  }), "/login")).headers.get("location"), authorize);
  assert.equal((await visit("/logout")).status, 502);
  assert.equal((await visit("/google")).status, 502);
  assert.equal((await proxyStackhubBrowser(new Request(baseURL + "/login", { method: "POST" }), "/login")).status, 405);
  for (const rejected of [issuer + "/oauth2/authorize", broker + "/other", "//other.test/api/inbox/sign-in/start"]) {
    destination = rejected;
    assert.equal((await visit("/login")).status, 502);
  }
  const result = await proxyStackhubBrowser(new Request(baseURL + "/login" + callback, {
    headers: { cookie: "__Host-stackhub_attempt=" + "b".repeat(43) },
  }), "/login");
  assert.equal(result.headers.get("location"), "/");
});
