// Copyright 2026 Infranet Technologies, PBC
// Author: Ashish Thakwani
// SPDX-License-Identifier: BUSL-1.1

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const source = resolve(process.argv[2], "apps/web");
const { desktopGoogleProvider, desktopGoogleLinkChallenge, desktopGoogleLinkVerifier } =
  await import(pathToFileURL(resolve(source, "utils/gmail/desktop-oauth.ts")));

test("desktop client uses a loopback callback, PKCE, and no client secret", () => {
  const provider = desktopGoogleProvider("test-client", ["gmail-scope"]);
  assert.equal(provider.redirectURI, "http://127.0.0.1/api/auth/callback/google");
  assert.equal(provider.pkce, true);
  assert.equal(provider.tokenEndpointAuth.method, "none");
  assert.equal(provider.requireIdTokenVerification, true);
  assert.equal(provider.accessType, "offline");
  assert.deepEqual(provider.scopes, ["openid", "gmail-scope"]);
  assert.ok(!("clientSecret" in provider));
});

test("linking keeps the verifier private and binds it to signed state", () => {
  const verifier = desktopGoogleLinkVerifier("state-1", "key");
  assert.match(verifier, /^[a-zA-Z0-9_-]{43}$/);
  assert.equal(verifier, desktopGoogleLinkVerifier("state-1", "key"));
  assert.notEqual(verifier, desktopGoogleLinkVerifier("state-2", "key"));
  assert.notEqual(verifier, desktopGoogleLinkVerifier("state-1", "another-key"));
  assert.throws(() => desktopGoogleLinkVerifier("", "key"));
  assert.equal(
    desktopGoogleLinkChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
    "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  );
});

test("the release docs list every required Gmail scope in the pinned app", () => {
  const scopes = readFileSync(resolve(source, "utils/gmail/scopes.ts"), "utf8");
  const required = scopes.split("export const REQUIRED_SCOPES = [")[1].split("] as const")[0];
  const docs = readFileSync(new URL("../docs/google-desktop.md", import.meta.url), "utf8");
  for (const [scope] of required.matchAll(/https:\/\/[^"]+/g)) {
    assert.ok(docs.includes(scope));
  }
});

const authRoot = process.env.BETTER_AUTH_TEST_ROOT;

test("Better Auth completes a public-client OAuth round trip", { skip: !authRoot }, async (t) => {
  const require = createRequire(resolve(authRoot, "package.json"));
  const load = (name) => import(pathToFileURL(require.resolve(name)));
  const { betterAuth } = await load("better-auth");
  const { genericOAuth } = await load("better-auth/plugins/generic-oauth");
  const { SignJWT, exportJWK, generateKeyPair } = await load("jose");
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const key = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "RS256" };
  const provider = desktopGoogleProvider("test-client", ["email", "profile"]);
  let tokenRequests = 0;
  let authorization;
  const json = (payload) => Response.json(payload);

  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    switch (url.href) {
      case provider.discoveryUrl:
        return json({
          issuer: "https://accounts.google.com",
          authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
          token_endpoint: "https://oauth2.googleapis.com/token",
          userinfo_endpoint: "https://openidconnect.googleapis.com/v1/userinfo",
          jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
          id_token_signing_alg_values_supported: ["RS256"],
        });
      case "https://www.googleapis.com/oauth2/v3/certs":
        return json({ keys: [key] });
      case "https://openidconnect.googleapis.com/v1/userinfo":
        return json({
          sub: "test-user", email: "user@example.com", name: "Test User", email_verified: true,
        });
      case "https://oauth2.googleapis.com/token": {
        tokenRequests++;
        const form = new URLSearchParams(init?.body ?? await input.text());
        assert.equal(form.get("client_id"), "test-client");
        assert.equal(form.get("redirect_uri"), provider.redirectURI);
        assert.ok(!form.has("client_secret"));
        assert.equal(
          desktopGoogleLinkChallenge(form.get("code_verifier")),
          authorization.searchParams.get("code_challenge"),
        );
        const token = new SignJWT({
          email: "user@example.com", name: "Test User", email_verified: true,
          ...(authorization.searchParams.has("nonce") && {
            nonce: authorization.searchParams.get("nonce"),
          }),
        });
        const idToken = await token.setProtectedHeader({ alg: "RS256", kid: key.kid })
          .setSubject("test-user").setIssuer("https://accounts.google.com")
          .setAudience("test-client").setIssuedAt().setExpirationTime("5m").sign(privateKey);
        return json({ access_token: "mock-access", refresh_token: "mock-refresh",
          token_type: "Bearer", expires_in: 3600, id_token: idToken });
      }
      default:
        assert.fail(`Unexpected network request: ${url.origin}${url.pathname}`);
    }
  });

  const origin = new URL(provider.redirectURI).origin;
  const auth = betterAuth({
    baseURL: origin,
    secret: "test-runtime-secret-9876543210-not-a-user-secret",
    account: { storeStateStrategy: "cookie" },
    telemetry: { enabled: false },
    plugins: [genericOAuth({ config: [provider] })],
  });
  const start = await auth.handler(new Request(`${origin}/api/auth/sign-in/social`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ provider: "google", disableRedirect: true, callbackURL: "/" }),
  }));
  assert.equal(start.status, 200);
  authorization = new URL((await start.json()).url);
  assert.equal(authorization.searchParams.get("redirect_uri"), provider.redirectURI);
  assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
  assert.ok(!authorization.searchParams.has("include_granted_scopes"));
  const cookie = start.headers.getSetCookie().map((header) => header.split(";")[0]).join("; ");

  const callback = new URL(provider.redirectURI);
  callback.searchParams.set("code", "mock-code");
  callback.searchParams.set("state", "wrong-state");
  await auth.handler(new Request(callback, { headers: { cookie } }));
  assert.equal(tokenRequests, 0);

  // A genuine consent callback for the original browser session completes login.
  callback.searchParams.set("state", authorization.searchParams.get("state"));
  const response = await auth.handler(new Request(callback, { headers: { cookie } }));
  assert.equal(tokenRequests, 1);
  assert.equal(new URL(response.headers.get("location"), origin).href, `${origin}/`);
  assert.ok(response.headers.getSetCookie().some((header) => header.includes("session_token=")));
});
