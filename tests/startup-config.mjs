// Copyright 2026 Infranet Technologies, PBC
// Author: Ashish Thakwani
// SPDX-License-Identifier: BUSL-1.1

import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { apply, prepare } from "../startup/runtime-config.mjs";

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "inbox-config-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const root = join(directory, "root");
  const delta = join(directory, "delta");
  for (const path of ["apps/web/.next", "apps/web/public"]) mkdirSync(join(root, path), { recursive: true });
  return { root, delta };
}

function write(root, path, bytes) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

test("bakes fixed flags and rewrites only indexed files, preserving unrelated bytes", (t) => {
  const { root, delta } = fixture(t);
  const dynamic = "apps/web/.next/server/chunk with spaces.js";
  const fixed = "apps/web/public/flags.js";
  const unchanged = "apps/web/public/raw.bin";
  write(root, dynamic, Buffer.concat([
    Buffer.from([0xff]),
    Buffer.from("http://NEXT_PUBLIC_BASE_URL_PLACEHOLDER NEXT_PUBLIC_INBOX_SHARED_STACKHUB_PLACEHOLDER NEXT_PUBLIC_AI_MODEL_SETTINGS_DISABLED_PLACEHOLDER"),
  ]));
  write(root, fixed, "NEXT_PUBLIC_BYPASS_PREMIUM_CHECKS_PLACEHOLDER");
  write(root, unchanged, Buffer.from([0, 0xff]));

  assert.deepEqual(prepare(root, delta, {}), { baked: 2, indexed: 1 });
  assert(!existsSync(join(delta, unchanged)));
  cpSync(delta, root, { recursive: true });
  assert.equal(readFileSync(join(root, fixed), "utf8"), "true");
  assert.deepEqual(apply(root, {
    NEXT_PUBLIC_BASE_URL: "https://inbox.example.net",
    NEXT_PUBLIC_INBOX_SHARED_STACKHUB: "1",
  }, {}), { indexed: 1, changed: 1 });
  assert.deepEqual(readFileSync(join(root, dynamic)), Buffer.concat([
    Buffer.from([0xff]), Buffer.from("https://inbox.example.net 1 true"),
  ]));
  assert.deepEqual(readFileSync(join(root, unchanged)), Buffer.from([0, 0xff]));
  assert.deepEqual(apply(root, {}, {}), { indexed: 1, changed: 0 });
});

const upstream = process.env.INBOX_PRERENDER_HELPER;
test("preserves Flight byte lengths in raw RSC and inline prerender payloads", { skip: !upstream }, async (t) => {
  const { root, delta } = fixture(t);
  const prerender = await import(pathToFileURL(upstream));
  const rsc = "apps/web/.next/server/page.rsc";
  const html = "apps/web/.next/server/page.html";
  const before = "NEXT_PUBLIC_AI_MODEL_SETTINGS_DISABLED_PLACEHOLDER http://NEXT_PUBLIC_BASE_URL_PLACEHOLDER";
  const flight = `1:T${Buffer.byteLength(before).toString(16)},${before}2:null\n`;
  write(root, rsc, flight);
  write(root, html, `<script>self.__next_f.push(${JSON.stringify([1, flight])})</script>`);

  assert.deepEqual(prepare(root, delta, prerender), { baked: 2, indexed: 2 });
  cpSync(delta, root, { recursive: true });
  const origin = "https://inbox.example.net";
  assert.deepEqual(apply(root, { NEXT_PUBLIC_BASE_URL: origin }, prerender), { indexed: 2, changed: 2 });
  const after = `true ${origin}`;
  const expected = `1:T${Buffer.byteLength(after).toString(16)},${after}2:null\n`;
  assert.equal(readFileSync(join(root, rsc), "utf8"), expected);
  const embedded = readFileSync(join(root, html), "utf8").match(/push\((.*)\)<\/script>/)[1];
  assert.deepEqual(JSON.parse(embedded), [1, expected]);
});
