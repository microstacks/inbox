// Copyright 2026 Infranet Technologies, PBC
// Author: Ashish Thakwani
// SPDX-License-Identifier: BUSL-1.1

import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const assetRoots = ["apps/web/.next", "apps/web/public"];
const indexPath = "docker/scripts/inbox-runtime-files.json";
const placeholder = /(?:http:\/\/)?(NEXT_PUBLIC_[A-Z0-9_]+)_PLACEHOLDER/g;
const fixed = {
  NEXT_PUBLIC_AI_MODEL_SETTINGS_DISABLED: "true",
  NEXT_PUBLIC_BYPASS_PREMIUM_CHECKS: "true",
};

function* assets(root, path) {
  for (const entry of readdirSync(join(root, path), { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) yield* assets(root, child);
    else if (entry.isFile()) yield child;
  }
}

function matching(bytes) {
  if (!bytes.includes("NEXT_PUBLIC_")) return [];
  return [...bytes.toString("latin1").matchAll(placeholder)];
}

function replace(path, bytes, values, prerender) {
  if (path.endsWith(".rsc") || path.endsWith(".html")) {
    // Keep Next's Flight row lengths valid using Inbox's existing rewriter.
    const changes = new Map();
    for (const [match, key] of matching(bytes)) {
      if (Object.hasOwn(values, key) && values[key] !== match) changes.set(match, values[key]);
    }
    for (const [match, value] of changes) {
      bytes = path.endsWith(".rsc")
        ? prerender.rewriteFlight(bytes, match, value).bytes
        : Buffer.from(prerender.rewriteHtml(bytes.toString("utf8"), match, value));
    }
    return bytes;
  }
  // Latin-1 round-trips arbitrary asset bytes outside the UTF-8 replacements.
  return Buffer.from(bytes.toString("latin1").replace(placeholder, (match, key) =>
    Object.hasOwn(values, key) ? Buffer.from(values[key]).toString("latin1") : match,
  ), "latin1");
}

export function prepare(root, output, prerender) {
  const files = [];
  let baked = 0;
  for (const directory of assetRoots) {
    for (const path of assets(root, directory)) {
      const source = join(root, path);
      const bytes = readFileSync(source);
      const matches = matching(bytes);
      if (matches.length === 0) continue;
      if (matches.some(([, key]) => !Object.hasOwn(fixed, key))) files.push(path);
      if (!matches.some(([, key]) => Object.hasOwn(fixed, key))) continue;
      const updated = replace(path, bytes, fixed, prerender);
      if (updated.equals(bytes)) continue;
      const destination = join(output, path);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, updated, { mode: statSync(source).mode & 0o777 });
      baked++;
    }
  }
  const index = join(output, indexPath);
  mkdirSync(dirname(index), { recursive: true });
  writeFileSync(index, JSON.stringify(files.sort()));
  return { baked, indexed: files.length };
}

export function apply(root, env, prerender) {
  const files = JSON.parse(readFileSync(join(root, indexPath), "utf8"));
  let changed = 0;
  for (const path of files) {
    const file = join(root, path);
    const bytes = readFileSync(file);
    const matches = matching(bytes);
    if (matches.length === 0) continue;
    const values = Object.fromEntries(matches.map(([, key]) => [key, env[key] ?? ""]));
    const updated = replace(path, bytes, values, prerender);
    if (updated.equals(bytes)) continue;
    writeFileSync(file, updated);
    changed++;
  }
  return { indexed: files.length, changed };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [action, root, output] = process.argv.slice(2);
  if (!root || !((action === "prepare" && output) || action === "runtime")) {
    throw new Error("Usage: runtime-config.mjs prepare APP OUTPUT | runtime APP");
  }
  const started = performance.now();
  const prerender = await import(pathToFileURL(join(root, "docker/scripts/replace-in-prerender.mjs")));
  if (action === "prepare") {
    const { baked, indexed } = prepare(root, output, prerender);
    console.log(`Inbox build configuration: ${baked} files baked, ${indexed} indexed`);
  } else {
    const { indexed, changed } = apply(root, process.env, prerender);
    console.log(`Inbox runtime configuration: ${changed}/${indexed} files updated in ${Math.round(performance.now() - started)} ms`);
  }
}
