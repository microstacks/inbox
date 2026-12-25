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
const { proxyStackhubBrowser, readStackhubIdentity, signOutOfInbox } = await import("@/utils/auth/shared-stackhub");
const { stackHubLandingHref } = await import("@/utils/auth/stackhub-landing");
const baseURL = "https://inbox.microstacks.local";
const issuer = "https://fixture.authkit.app";

test("links use local sign-in only when they explicitly target StackHub", () => {
  assert.equal(stackHubLandingHref("/_stack/auth/start"), "/_stack/auth/start");
  assert.equal(stackHubLandingHref("/login"), "https://www.getinboxzero.com/login");
  assert.equal(
    stackHubLandingHref("/login?next=%2Fwelcome-upgrade"),
    "https://www.getinboxzero.com/login?next=%2Fwelcome-upgrade",
  );
  assert.equal(stackHubLandingHref("/"), "https://www.getinboxzero.com/");
  assert.equal(stackHubLandingHref("#email-client"), "#email-client");
  assert.equal(stackHubLandingHref("/pricing"), "https://www.getinboxzero.com/pricing");
  assert.equal(stackHubLandingHref("mailto:support@getinboxzero.com"), "mailto:support@getinboxzero.com");
});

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

test("logout revokes the Inbox session before browser cleanup and forwards both sets of cookies", async t => {
  const db = { user: [], account: [], session: [], verification: [] };
  const app = betterAuth({
    baseURL, secret: "local-test-secret-for-better-auth-only-123456789",
    database: memoryAdapter(db), rateLimit: { enabled: false },
    plugins: [sharedStackhubPlugin(async () => {}, async () => ({
      issuer, subject: "user_gateway", accountId: issuer + "#user_gateway",
      email: "user@fixture.test", name: "Verified User",
    }))],
  });
  const login = await app.handler(new Request(baseURL + "/api/auth/workos/gateway"));
  assert.equal(db.session.length, 1);
  const cookie = login.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  const marker = "__Host-stackhub_signed_out=" + "s".repeat(43);
  let allow = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "http://127.0.0.1:18191/logout");
    assert.equal(options.method, "POST");
    assert.equal(options.body.toString(), "action=logout");
    const status = allow ? 303 : 403;
    return new Response(null, { status, headers: allow ? {
      Location: "/", "Set-Cookie": marker + "; Path=/; Secure; HttpOnly",
    } : {} });
  });
  const logout = () => new Request(baseURL + "/logout", {
    method: "POST", headers: { cookie, origin: baseURL }, body: new URLSearchParams({ action: "logout" }),
  });
  const revoke = headers => app.api.signOut({ headers, asResponse: true });
  assert.equal((await signOutOfInbox(logout(), () => assert.fail("gateway rejected logout"))).status, 403);
  assert.equal(db.session.length, 1);
  allow = true;
  const request = logout();
  const result = await signOutOfInbox(request, () => revoke(request.headers));
  assert.equal(result.status, 303);
  assert.equal(result.headers.get("location"), "/");
  const cookies = result.headers.getSetCookie();
  assert.ok(cookies.some(value => value.startsWith(marker)));
  assert.ok(cookies.some(value => /session_token=;.*Max-Age=0/.test(value)));
  assert.equal(db.session.length, 0, "the original session cannot be replayed");
  const failed = await signOutOfInbox(logout(), async () => new Response(null, { status: 503 }));
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get("location"), null);
  assert.ok(failed.headers.getSetCookie().some(value => value.startsWith(marker)));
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

test("login forwards the browser form and callback without permitting external redirects", async t => {
  const broker = "https://stackhub.fixture.test";
  const form = `<form method="post" action="${broker}/api/auth/workos/local/start"></form>`;
  const callback = "?ticket=fixture&state=fixture";
  const signedOut = "__Host-stackhub_signed_out=" + "c".repeat(43);
  let destination;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith(callback)) {
      assert.equal(url, "http://127.0.0.1:18191/login" + callback);
      assert.equal(options.headers.get("cookie"), "__Host-stackhub_attempt=" + "b".repeat(43));
      return new Response(null, { status: 303, headers: { Location: "/" } });
    }
    if (options.headers.get("cookie")) assert.equal(options.headers.get("cookie"), signedOut);
    if (destination) return new Response(null, { status: 303, headers: { Location: destination } });
    assert.match(url, /^http:\/\/127\.0\.0\.1:18191\/login(?:\?|$)/);
    return new Response(form, { headers: { "Content-Type": "text/html", "Referrer-Policy": "origin" } });
  });
  const visit = async path => proxyStackhubBrowser(new Request(baseURL + path), path);
  const start = await visit("/login");
  assert.equal(start.headers.get("referrer-policy"), "origin");
  assert.equal(await start.text(), form);
  assert.equal(await (await proxyStackhubBrowser(new Request(baseURL + "/login", {
    headers: { cookie: signedOut },
  }), "/login")).text(), form);
  assert.equal((await proxyStackhubBrowser(new Request(baseURL + "/login", { method: "POST" }), "/login")).status, 405);
  for (const rejected of [issuer + "/oauth2/authorize", broker + "/api/auth/workos/local/start", "//other.test/"]) {
    destination = rejected;
    assert.equal((await visit("/login")).status, 502);
    assert.equal((await visit("/logout")).status, 502);
    assert.equal((await visit("/google")).status, 502);
  }
  const result = await proxyStackhubBrowser(new Request(baseURL + "/login" + callback, {
    headers: { cookie: "__Host-stackhub_attempt=" + "b".repeat(43) },
  }), "/login");
  assert.equal(result.headers.get("location"), "/");
});

test("starting from the Inbox login button ignores supplied callback parameters", async t => {
  const cookie = "__Host-stackhub_signed_out=" + "c".repeat(43);
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "http://127.0.0.1:18191/login");
    assert.equal(options.headers.get("cookie"), cookie);
    return new Response("Hosted sign-in handoff");
  });
  const response = await proxyStackhubBrowser(new Request(
    baseURL + "/api/stack/shared/login-start?ticket=fixture&state=fixture&retry=1",
    { headers: { cookie } },
  ), "/login", false);
  assert.equal(await response.text(), "Hosted sign-in handoff");
  assert.equal(fetch.mock.callCount(), 1);
});
