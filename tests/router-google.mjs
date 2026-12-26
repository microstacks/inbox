import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const source = resolve(process.argv[2], "apps/web/utils/gmail");
const { googleLinkDestination, routerGoogleReturn } =
  await import(pathToFileURL(resolve(source, "router-google.ts")));
const { brokerApiBase, brokerConsentUrl, brokerTokenUrl } =
  await import(pathToFileURL(resolve(source, "broker-oauth.ts")));
const { routerLoginRedirect } = await import(pathToFileURL(resolve(source, "../auth/router.ts")));

test("Add Google uses the router without changing reconnects or looping at the consent route", t => {
  const router = process.env.INBOX_ROUTER_GOOGLE;
  const pipes = process.env.INBOX_WORKOS_PIPES_ORIGIN;
  t.after(() => {
    if (router === undefined) delete process.env.INBOX_ROUTER_GOOGLE;
    else process.env.INBOX_ROUTER_GOOGLE = router;
    if (pipes === undefined) delete process.env.INBOX_WORKOS_PIPES_ORIGIN;
    else process.env.INBOX_WORKOS_PIPES_ORIGIN = pipes;
  });
  process.env.INBOX_ROUTER_GOOGLE = "0";
  process.env.INBOX_WORKOS_PIPES_ORIGIN = "https://stackhub.example";
  assert.equal(googleLinkDestination(false, null), null);
  process.env.INBOX_ROUTER_GOOGLE = "1";
  assert.equal(googleLinkDestination(false, null), "/google");
  assert.equal(googleLinkDestination(true, null), null);
  assert.equal(googleLinkDestination(false, "existing-mailbox"), null);
});

test("only a plain login visit is redirected when a valid session exists", () => {
  assert.equal(routerLoginRedirect(false, "/login"), null);
  assert.equal(routerLoginRedirect(true, "/login"), "/");
  assert.equal(routerLoginRedirect(true, "/login?next=%2Faccounts"), null);
  assert.equal(routerLoginRedirect(true, "/login?error=denied"), null);
  assert.equal(routerLoginRedirect(true, "/logout"), null);
});

test("Gmail completion goes home and never follows a different origin", () => {
  const origin = "https://inbox.microstacks.local";
  assert.equal(routerGoogleReturn("/accounts?success=account_created_and_linked", origin), origin + "/");
  assert.equal(routerGoogleReturn("/accounts?error=access_denied", origin), origin + "/?google=not-connected");
  assert.equal(routerGoogleReturn("https://wrong.example/accounts", origin), null);
  assert.equal(routerGoogleReturn("/login", origin), null);
});

test("StackHub-owned Gmail uses its private mount and rejects a legacy host", t => {
  const original = { ...process.env };
  const values = {
    INBOX_STACKHUB_OWNED_AUTH: "1", INBOX_SHARED_STACKHUB: "1", INBOX_GENERIC_MAIL: "1",
    INBOX_ROUTER_GOOGLE: "1", INBOX_GMAIL_TOKEN_URL: "http://127.0.0.1:18190/google/token",
    INBOX_GMAIL_STACKHUB_ORIGIN: "https://stackhub.example", INBOX_WORKOS_PIPES_ORIGIN: "https://old.example",
  };
  t.after(() => {
    for (const key of Object.keys(values)) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });
  Object.assign(process.env, values);
  const id = "a".repeat(43);
  const path = "/api/mail/gmail-api/handoff/" + id;
  assert.equal(googleLinkDestination(false, null), "/google");
  assert.equal(brokerApiBase(), "http://127.0.0.1:18190/google");
  assert.equal(brokerTokenUrl(), values.INBOX_GMAIL_TOKEN_URL);
  assert.equal(brokerConsentUrl(values.INBOX_GMAIL_STACKHUB_ORIGIN + path, id, true),
    values.INBOX_GMAIL_STACKHUB_ORIGIN + path);
  assert.throws(() => brokerConsentUrl(values.INBOX_WORKOS_PIPES_ORIGIN + path, id, true), /Unexpected/);
});

test("the mounted URL changes tokens only and defaults to StackHub when unset", t => {
  const original = { ...process.env };
  t.after(() => {
    for (const key of ["INBOX_WORKOS_PIPES_ORIGIN", "INBOX_GMAIL_TOKEN_URL"]) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });
  process.env.INBOX_WORKOS_PIPES_ORIGIN = "https://stackhub.example";
  const path = "/api/inbox/gmail";
  const api = "https://stackhub.example" + path + "/v1/google";
  delete process.env.INBOX_GMAIL_TOKEN_URL;
  assert.equal(brokerTokenUrl(), api + "/token");
  process.env.INBOX_GMAIL_TOKEN_URL = "http://localhost/google/token";
  assert.equal(brokerApiBase(), api);
  assert.equal(brokerTokenUrl(), "http://localhost/google/token");
  const id = "a".repeat(43);
  const handoff = "https://stackhub.example" + path + "/handoff/" + id;
  assert.equal(brokerConsentUrl(handoff, id, true), handoff);
  for (const invalid of [
    "http://not-loopback.example/google/token",
    "http://localhost/google",
    "http://localhost/google/token?other=1",
  ]) {
    process.env.INBOX_GMAIL_TOKEN_URL = invalid;
    assert.throws(() => brokerTokenUrl(), /loopback/);
  }
});
