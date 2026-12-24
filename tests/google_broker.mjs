// Copyright 2026 Infranet Technologies, PBC
// Author: Ashish Thakwani
// SPDX-License-Identifier: BUSL-1.1

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire, registerHooks } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { createBroker } from "../broker/server.mjs";

const source = resolve(process.argv[2], "apps/web");
const adapter = await import(pathToFileURL(resolve(source, "utils/gmail/broker-oauth.ts")));
const { desktopGoogleLinkChallenge, desktopGoogleLinkVerifier } =
  await import(pathToFileURL(resolve(source, "utils/gmail/desktop-oauth.ts")));
const broker = "https://auth.example.com";
const inbox = "http://inbox.microstacks.local";
process.env.INBOX_GOOGLE_BROKER_URL = broker;
process.env.AUTH_SECRET = "test-runtime-secret-9876543210-not-a-user-secret";
const owner = adapter.installationSecret();
const other = randomBytes(32).toString("base64url");
const googleCallback = broker + "/oauth/google/callback";

async function runningBroker(t, options = {}) {
  const remote = [];
  const server = createBroker({
    origin: broker, googleClientId: "test-web-client", googleClientSecret: "server-only",
    key: options.key || randomBytes(32), now: options.now,
    async fetchGoogle(url, { body }) {
      assert.equal(url, "https://oauth2.googleapis.com/token");
      assert.equal(body.get("client_secret"), "server-only");
      remote.push(body);
      return Response.json(body.get("grant_type") === "refresh_token"
        ? { access_token: "google-next-access", refresh_token: "google-rotated", expires_in: 3600 }
        : { access_token: "google-access", refresh_token: "google-long-lived", expires_in: 3600 });
    },
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port;
  const nativeFetch = globalThis.fetch.bind(globalThis);
  return { base, remote, fetch: (path, init) => nativeFetch(base + path, init) };
}

async function start(fixture, challenge, key = owner, scopes = ["openid", "email"]) {
  const response = await fixture.fetch("/v1/google/attempts", {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ challenge, scopes }),
  });
  assert.equal(response.status, 201);
  return response.json();
}

function status(fixture, id, key = owner) {
  return fixture.fetch("/v1/google/attempts/" + id, { headers: { Authorization: "Bearer " + key } });
}

function token(fixture, values, key = owner) {
  return fixture.fetch("/v1/google/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: "microstacks-inbox", client_secret: key, ...values }),
  });
}

test("broker binds consent, one-time redemption, and refresh to one Inbox", async (t) => {
  const key = randomBytes(32);
  const fixture = await runningBroker(t, { key });
  const proof = desktopGoogleLinkVerifier("signed-state", "test-secret");
  const challenge = desktopGoogleLinkChallenge(proof);
  const { id, authorization } = await start(fixture, challenge);
  const google = new URL(authorization);
  assert.equal(google.searchParams.get("redirect_uri"), googleCallback);
  assert.equal(google.searchParams.get("code_challenge_method"), "S256");
  assert.equal(google.searchParams.get("access_type"), "offline");
  assert.notEqual(google.searchParams.get("code_challenge"), challenge);
  assert.equal((await status(fixture, id, other)).status, 404);
  assert.deepEqual(await (await status(fixture, id)).json(), { status: "pending" });

  const callback = "/oauth/google/callback?code=from-google&state=";
  assert.equal((await fixture.fetch(callback + "wrong")).status, 400);
  const complete = await fixture.fetch(callback + google.searchParams.get("state"));
  assert.equal(complete.status, 200);
  assert.equal(complete.headers.get("location"), null);
  assert.doesNotMatch(await complete.text(), /google-access|google-long-lived|server-only/);
  assert.equal(fixture.remote.length, 1);
  assert.equal(fixture.remote[0].get("redirect_uri"), googleCallback);
  const submittedProof = fixture.remote[0].get("code_verifier");
  assert.equal(createHash("sha256").update(submittedProof).digest("base64url"), google.searchParams.get("code_challenge"));
  assert.equal((await fixture.fetch(callback + google.searchParams.get("state"))).status, 400);

  const exchange = { code: id, code_verifier: proof, grant_type: "authorization_code" };
  assert.deepEqual(await (await status(fixture, id)).json(), { status: "ready" });
  assert.equal((await token(fixture, { ...exchange, code_verifier: other })).status, 400);
  assert.equal((await token(fixture, exchange, other)).status, 400);
  const issued = await (await token(fixture, exchange)).json();
  assert.equal(issued.access_token, "google-access");
  assert.match(issued.refresh_token, /^ib1\./);
  assert.notEqual(issued.refresh_token, "google-long-lived");
  assert.equal((await token(fixture, exchange)).status, 400);

  const restarted = await runningBroker(t, { key });
  const refresh = { refresh_token: issued.refresh_token, grant_type: "refresh_token" };
  assert.equal((await token(restarted, refresh, other)).status, 400);
  assert.equal((await token(restarted, { ...refresh, refresh_token: "google-long-lived" })).status, 400);
  const refreshed = await (await token(restarted, refresh)).json();
  assert.equal(restarted.remote[0].get("refresh_token"), "google-long-lived");
  assert.equal(refreshed.access_token, "google-next-access");
  assert.match(refreshed.refresh_token, /^ib1\./);
  assert.notEqual(refreshed.refresh_token, issued.refresh_token);
});

test("broker refuses extra scopes, handles denial, and expires abandoned attempts", async (t) => {
  let clock = 0;
  const fixture = await runningBroker(t, { now: () => clock });
  const challenge = randomBytes(32).toString("base64url");
  const invalid = await fixture.fetch("/v1/google/attempts", {
    method: "POST",
    headers: { Authorization: "Bearer " + owner },
    body: JSON.stringify({ challenge, scopes: ["openid", "https://mail.google.com/"] }),
  });
  assert.equal(invalid.status, 400);
  const denied = await start(fixture, challenge);
  const state = new URL(denied.authorization).searchParams.get("state");
  assert.equal((await fixture.fetch("/oauth/google/callback?error=access_denied&state=" + state)).status, 200);
  assert.deepEqual(await (await status(fixture, denied.id)).json(), { status: "denied" });
  assert.equal(fixture.remote.length, 0);
  const expired = await start(fixture, challenge);
  clock += 5 * 60 * 1000;
  assert.equal((await status(fixture, expired.id)).status, 404);
});

test("Inbox only resumes its own callbacks and rejects a modified relay cookie", () => {
  const path = "/api/google/linking/callback";
  assert.equal(adapter.localCallback(inbox + path, inbox), path);
  assert.throws(() => adapter.localCallback("https://other.example" + path, inbox));
  assert.throws(() => adapter.localCallback(inbox + "/not-an-oauth-callback", inbox));
  const attempt = { id: other, path, state: "local-state" };
  const cookie = adapter.packBrokerAttempt(attempt);
  assert.deepEqual(adapter.unpackBrokerAttempt(cookie), attempt);
  assert.equal(adapter.unpackBrokerAttempt("a" + cookie.slice(1)), undefined);
});

const authRoot = process.env.BETTER_AUTH_TEST_ROOT;

test("pinned Better Auth creates a Google session through the broker", { skip: !authRoot }, async (t) => {
  const require = createRequire(resolve(authRoot, "package.json"));
  const load = (name) => import(pathToFileURL(require.resolve(name)));
  const { betterAuth } = await load("better-auth");
  const { genericOAuth } = await load("better-auth/plugins/generic-oauth");
  const fixture = await runningBroker(t);
  const provider = adapter.brokerGoogleProvider(inbox, ["email"], async (accessToken) => {
    assert.equal(accessToken, "google-access");
    return { sub: "stable-google-id", email: "user@example.com", email_verified: true };
  });
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const request = new Request(input, init);
    assert.equal(request.url, provider.tokenUrl);
    return fixture.fetch("/v1/google/token", { method: "POST", body: await request.text() });
  });
  const auth = betterAuth({
    baseURL: inbox, secret: process.env.AUTH_SECRET, telemetry: { enabled: false },
    account: { storeStateStrategy: "cookie" },
    plugins: [genericOAuth({ config: [provider] })],
  });
  const begun = await auth.handler(new Request(inbox + "/api/auth/sign-in/social", {
    method: "POST", headers: { origin: inbox, "Content-Type": "application/json" },
    body: JSON.stringify({ provider: "google", disableRedirect: true, callbackURL: "/" }),
  }));
  assert.equal(begun.status, 200);
  const oauth = new URL((await begun.json()).url);
  assert.equal(oauth.pathname, adapter.BROKER_AUTHORIZE_PATH);
  const pending = await start(fixture, oauth.searchParams.get("code_challenge"));
  const googleState = new URL(pending.authorization).searchParams.get("state");
  await fixture.fetch("/oauth/google/callback?code=from-google&state=" + googleState);
  const callback = new URL(oauth.searchParams.get("redirect_uri"));
  adapter.localCallback(callback.href, inbox);
  callback.searchParams.set("code", pending.id);
  callback.searchParams.set("state", oauth.searchParams.get("state"));
  const cookie = begun.headers.getSetCookie().map((header) => header.split(";")[0]).join("; ");
  const complete = await auth.handler(new Request(callback, { headers: { cookie } }));
  assert.equal(new URL(complete.headers.get("location"), inbox).href, inbox + "/");
  assert.ok(complete.headers.getSetCookie().some((header) => header.includes("session_token=")));
});

const googleSdk = process.env.GOOGLE_SDK_TEST_ROOT;
const gmailRouteDependencies = new Set(["@/utils/gmail/constants", "@/utils/oauth/state", "@/utils/crypto-compare"]);
const sourceModule = (specifier) => ({ url: pathToFileURL(resolve(source, specifier.slice(2) + ".ts")).href, shortCircuit: true });

test("Inbox's relay resumes the original local callback without exposing tokens", {
  skip: !process.env.NEXT_TEST_ROOT,
}, async (t) => {
  const require = createRequire(resolve(process.env.NEXT_TEST_ROOT, "package.json"));
  const next = pathToFileURL(require.resolve("next/server")).href;
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "next/server") return { url: next, shortCircuit: true };
      if (gmailRouteDependencies.has(specifier)) return sourceModule(specifier);
      if (specifier === "@/utils/auth") return { url: "data:text/javascript,export const auth = () => null;", shortCircuit: true };
      if (specifier === "@/utils/gmail/pipes-proof") return { url: "data:text/javascript,export const loadPipesProof = () => null;", shortCircuit: true };
      if (specifier === "@/env") return {
        url: "data:text/javascript," + encodeURIComponent(`export const env = {NEXT_PUBLIC_BASE_URL: ${JSON.stringify(inbox)}, AUTH_SECRET: process.env.AUTH_SECRET};`),
        shortCircuit: true,
      };
      if (specifier === "@/utils/gmail/broker-oauth") return {
        url: pathToFileURL(resolve(source, "utils/gmail/broker-oauth.ts")).href,
        shortCircuit: true,
      };
      return nextResolve(specifier, context);
    },
  });
  t.after(() => hook.deregister());
  const { NextRequest } = await import(next);
  const { GET } = await import(pathToFileURL(resolve(source, "app/api/google/broker/authorize/route.ts")));
  const fixture = await runningBroker(t);
  t.mock.method(globalThis, "fetch", (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, broker);
    return fixture.fetch(url.pathname, init);
  });

  const entry = new URL(adapter.BROKER_AUTHORIZE_PATH, inbox);
  const params = {
    state: "original-inbox-state", code_challenge_method: "S256",
    code_challenge: randomBytes(32).toString("base64url"), scope: "openid email",
    redirect_uri: inbox + "/api/google/linking/callback",
  };
  entry.search = new URLSearchParams({ ...params, redirect_uri: "https://bad.example/api/google/linking/callback" });
  assert.equal((await GET(new NextRequest(entry))).status, 400);
  entry.search = new URLSearchParams(params);
  const page = await GET(new NextRequest(entry));
  assert.equal(page.status, 200);
  const html = await page.text();
  const script = html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1];
  assert.doesNotThrow(() => new Function(script));
  assert.doesNotMatch(html, /google-long-lived|original-inbox-state|server-only/);
  const cookie = page.headers.getSetCookie()[0];
  assert.match(cookie, /HttpOnly/i);
  const search = html.match(/href="(https:\/\/accounts\.google\.com[^"]+)"/)[1].replaceAll("&amp;", "&");
  const googleState = new URL(search).searchParams.get("state");
  const id = script.match(/\?attempt=([A-Za-z0-9_-]{43})/)[1];
  entry.search = new URLSearchParams({ attempt: id });
  assert.equal((await GET(new NextRequest(entry))).status, 404);
  const poll = () => GET(new NextRequest(entry, { headers: { cookie: cookie.split(";")[0] } }));
  assert.deepEqual(await (await poll()).json(), { status: "pending" });
  await fixture.fetch("/oauth/google/callback?code=from-google&state=" + googleState);
  const done = await (await poll()).json();
  assert.deepEqual(done, { next: "/api/google/linking/callback?state=original-inbox-state&code=" + id });
});

for (const scheme of ["http", "https"]) {
  test(`Inbox opens consent on ${scheme} and resumes only in the initiating session`, {
    skip: !process.env.NEXT_TEST_ROOT,
  }, (t) => exerciseInboxHandoff(t, `${scheme}://inbox.microstacks.local`));
}

async function exerciseInboxHandoff(t, local) {
  const origin = "https://stackhub.example";
  delete process.env.INBOX_GOOGLE_BROKER_URL;
  process.env.INBOX_WORKOS_PIPES_ORIGIN = origin;
  t.after(() => {
    delete process.env.INBOX_WORKOS_PIPES_ORIGIN;
    process.env.INBOX_GOOGLE_BROKER_URL = broker;
  });
  const require = createRequire(resolve(process.env.NEXT_TEST_ROOT, "package.json"));
  const next = pathToFileURL(require.resolve("next/server")).href;
  const mocks = new Map([
    ["@/env", `export const env = {NEXT_PUBLIC_BASE_URL: ${JSON.stringify(local)}, AUTH_SECRET: process.env.AUTH_SECRET};`],
    ["@/utils/auth", `export const auth = async h => {const id=h.get('x-fixture-user');return id && {user:{id},session:{token:h.get('x-fixture-session') || id}}}`],
    ["@/utils/gmail/pipes-proof", "export const loadPipesProof = async id => id === 'alice' ? 'fixture-workos-access-token' : null;"],
  ]);
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (mocks.has(specifier)) return { url: "data:text/javascript," + encodeURIComponent(mocks.get(specifier)), shortCircuit: true };
      if (specifier === "next/server") return { url: next, shortCircuit: true };
      if (gmailRouteDependencies.has(specifier)) return sourceModule(specifier);
      if (specifier === "@/utils/gmail/broker-oauth") return {
        url: pathToFileURL(resolve(source, "utils/gmail/broker-oauth.ts")).href, shortCircuit: true,
      };
      return nextResolve(specifier, context);
    },
  });
  t.after(() => hook.deregister());
  const { NextRequest } = await import(next);
  const { generateSignedOAuthState } = await import(sourceModule("@/utils/oauth/state").url);
  const { GOOGLE_LINKING_STATE_COOKIE_NAME } = await import(sourceModule("@/utils/gmail/constants").url);
  const route = pathToFileURL(resolve(source, "app/api/google/broker/authorize/route.ts"));
  route.searchParams.set("pipes", new URL(local).protocol);
  const { GET } = await import(route.href);
  const id = randomBytes(32).toString("base64url");
  const challenge = randomBytes(32).toString("base64url");
  const handoff = randomBytes(32).toString("base64url");
  const state = generateSignedOAuthState({ type: "account-linking", provider: "google", userId: "alice" });
  const stateCookie = `${GOOGLE_LINKING_STATE_COOKIE_NAME}=${state}`;
  let requests = 0;
  let status = "pending";
  t.mock.method(globalThis, "fetch", (input, init) => {
    requests++;
    assert.equal(init.headers.Authorization, `Bearer ${owner}`);
    if (init.method === "POST") {
      assert.equal(input, origin + "/api/inbox/gmail/v1/google/attempts");
      assert.deepEqual(JSON.parse(init.body), { challenge, scopes: ["openid", "email"], workos_access_token: "fixture-workos-access-token", browser_handoff: true });
      return Response.json({ id, handoff, authorization: origin + "/api/inbox/gmail/handoff/" + id });
    }
    assert.equal(input, origin + "/api/inbox/gmail/v1/google/attempts/" + id);
    return Response.json({ status });
  });
  const entry = new URL(adapter.BROKER_AUTHORIZE_PATH, local);
  entry.search = new URLSearchParams({ code_challenge: challenge, code_challenge_method: "S256",
    scope: "openid email", redirect_uri: local + "/api/google/linking/callback", state });
  const request = (user, cookie, session) => GET(new NextRequest(entry, { headers: {
    ...(user && { "x-fixture-user": user }), ...(cookie && { cookie }), ...(session && { "x-fixture-session": session }),
  } }));
  assert.equal((await request()).status, 401);
  assert.equal((await request("bob", stateCookie)).status, 403);
  const originalRedirect = entry.searchParams.get("redirect_uri");
  entry.searchParams.set("redirect_uri", local + "/api/auth/oauth2/callback/google");
  assert.equal((await request("alice")).status, 400);
  entry.searchParams.set("redirect_uri", originalRedirect);
  assert.equal((await request("alice")).status, 403);
  assert.equal((await request("alice", `${stateCookie}bad`)).status, 403);
  assert.equal((await request("alice", stateCookie, "no-proof")).status, 401);
  const page = await request("alice", stateCookie);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("referrer-policy"), "origin");
  const html = await page.text();
  assert.ok(html.includes(`method="post" action="${origin}/api/inbox/gmail/handoff/${id}"`));
  assert.ok(html.includes(`name="handoff" value="${handoff}"`));
  assert.match(html, /document\.forms\[0\]\.submit\(\)/);
  assert.ok(!html.includes(state) && !html.includes("fixture-workos-access-token"));
  const setCookie = page.headers.getSetCookie()[0];
  assert.match(setCookie, /; HttpOnly/i);
  assert.match(setCookie, /; SameSite=Lax/i);
  assert.equal(/; Secure/i.test(setCookie), local.startsWith("https:"));
  const cookie = setCookie.split(";")[0];
  entry.search = new URLSearchParams({ attempt: id });
  assert.equal((await request("alice", cookie)).status, 404);
  entry.search = new URLSearchParams({ resume: id });
  assert.equal((await request("bob", cookie)).status, 404);
  assert.equal((await request("alice", cookie, "other-session")).status, 404);
  assert.equal((await request("alice", cookie)).status, 409);
  status = "ready";
  const complete = await request("alice", cookie);
  assert.equal(complete.status, 303);
  const location = new URL(complete.headers.get("location"));
  assert.equal(location.origin, local);
  assert.equal(location.pathname, "/api/google/linking/callback");
  assert.equal(location.searchParams.get("state"), state);
  assert.equal(location.searchParams.get("code"), id);
  assert.match(complete.headers.getSetCookie()[0], /Max-Age=0/);
  assert.throws(() => adapter.brokerConsentUrl("https://lookalike.example/api/inbox/gmail/authorize/" + id, id));
  assert.equal(adapter.brokerGoogleClient(local).endpoints.oauth2TokenUrl, origin + "/api/inbox/gmail/v1/google/token");
  assert.equal(requests, 3);
}

test("the Google SDK exchanges and refreshes on the mounted /google/token URL", { skip: !googleSdk }, async (t) => {
  const require = createRequire(resolve(googleSdk, "package.json"));
  const { auth } = require("@googleapis/gmail");
  const handle = `pipes_${randomBytes(32).toString("base64url")}`;
  const requests = [];
  let redirect = false;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const form = Object.fromEntries(new URLSearchParams(body));
    requests.push({ path: req.url, ...form });
    if (redirect && req.url === "/google/token") {
      res.writeHead(307, { Location: "/unexpected-token-target" }).end();
      return;
    }
    res.setHeader("Content-Type", "application/json");
    const access = { access_token: `gmail-access-${requests.length}`, expires_in: 3600 };
    res.end(JSON.stringify(form.grant_type === "authorization_code" ? { ...access, refresh_token: handle } : access));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  delete process.env.INBOX_GOOGLE_BROKER_URL;
  process.env.INBOX_WORKOS_PIPES_ORIGIN = "https://stackhub.example";
  process.env.INBOX_GMAIL_TOKEN_URL = `http://127.0.0.1:${server.address().port}/google/token`;
  t.after(() => {
    delete process.env.INBOX_WORKOS_PIPES_ORIGIN;
    delete process.env.INBOX_GMAIL_TOKEN_URL;
    process.env.INBOX_GOOGLE_BROKER_URL = broker;
  });
  const options = adapter.brokerGoogleClient(inbox, inbox + "/api/google/linking/callback");
  const path = new URL(options.endpoints.oauth2TokenUrl).pathname;
  assert.equal(path, "/google/token");
  const client = new auth.OAuth2(options);
  const proof = desktopGoogleLinkVerifier("signed-local-state", "test-secret");
  const { tokens } = await client.getToken({ code: "inbox-one-time-code", codeVerifier: proof });
  assert.equal(tokens.refresh_token, handle);
  client.setCredentials(tokens);
  const { credentials } = await client.refreshAccessToken();
  assert.equal(credentials.access_token, "gmail-access-2");
  assert.equal(credentials.refresh_token, handle);
  assert.equal(requests[0].code_verifier, proof);
  assert.equal(requests[1].refresh_token, handle);
  assert.ok(requests.every(request => request.path === path && request.client_secret === owner));
  redirect = true;
  await assert.rejects(client.refreshAccessToken());
  assert.ok(requests.every(request => request.path === path), "must not forward credentials through redirects");
});

test("the Google SDK links Gmail and refreshes through the broker", { skip: !googleSdk }, async (t) => {
  const require = createRequire(resolve(googleSdk, "package.json"));
  const { auth } = require("@googleapis/gmail");
  const fixture = await runningBroker(t);
  const path = "/api/google/linking/callback";
  const options = adapter.brokerGoogleClient(inbox, inbox + path);
  options.endpoints.oauth2TokenUrl = fixture.base + "/v1/google/token";
  const client = new auth.OAuth2(options);
  const proof = desktopGoogleLinkVerifier("signed-local-state", "test-secret");
  const authorize = new URL(client.generateAuthUrl({
    scope: ["openid", "email"], state: "signed-local-state",
    code_challenge: desktopGoogleLinkChallenge(proof), code_challenge_method: "S256",
  }));
  assert.equal(authorize.pathname, adapter.BROKER_AUTHORIZE_PATH);
  assert.equal(adapter.localCallback(authorize.searchParams.get("redirect_uri"), inbox), path);
  const pending = await start(fixture, authorize.searchParams.get("code_challenge"));
  const state = new URL(pending.authorization).searchParams.get("state");
  await fixture.fetch("/oauth/google/callback?code=from-google&state=" + state);
  const { tokens } = await client.getToken({ code: pending.id, codeVerifier: proof });
  const original = tokens.refresh_token;
  client.setCredentials(tokens);
  let rotated;
  client.once("tokens", (fresh) => { rotated = fresh.refresh_token; });
  const refreshed = await client.refreshAccessToken();
  assert.equal(refreshed.credentials.access_token, "google-next-access");
  assert.equal(refreshed.credentials.refresh_token, original);
  assert.match(rotated, /^ib1\./);
  assert.notEqual(rotated, original);
  client.setCredentials({ ...refreshed.credentials, refresh_token: rotated });
  await client.refreshAccessToken();
  assert.equal(fixture.remote.at(-1).get("refresh_token"), "google-rotated");
});
