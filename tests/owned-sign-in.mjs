import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const source = resolve(process.argv[2], "apps/web");
const old = "https://authkit.example.test#user_original";
const current = "https://stackhub.example.test#user_replacement";
const binding = { id: "owner-binding", userId: "existing-mailbox-owner" };
const accounts = new Map([[old, binding]]);
const revoked = [];
globalThis.inboxPrismaFixture = {
  async $transaction(run) {
    return run({
      account: {
        async findUnique({ where }) {
          const key = where.provider_providerAccountId;
          assert.equal(key.provider, "workos-connect");
          return accounts.get(key.providerAccountId);
        },
        async updateMany({ where, data }) {
          assert.deepEqual(where, { id: binding.id, provider: "workos-connect", providerAccountId: old });
          accounts.delete(old);
          accounts.set(data.providerAccountId, binding);
          return { count: 1 };
        },
      },
      session: { async deleteMany({ where }) { revoked.push(where.userId); } },
    });
  },
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/utils/prisma") return next("data:text/javascript,export default globalThis.inboxPrismaFixture", context);
    if (specifier === "@/utils/auth/shared-stackhub") return next("data:text/javascript,export const stackhubProvider='workos-connect'", context);
    return next(specifier, context);
  },
});
const { rebindSharedStackhubOwner } = await import(pathToFileURL(resolve(source, "utils/auth/shared-stackhub-owner.ts")));

test("only the approved identity can rebind a local owner, without merging or replacing the user", async () => {
  process.env.INBOX_STACKHUB_OWNED_AUTH = "1";
  const replacement = { accountId: current };
  await rebindSharedStackhubOwner(replacement);
  assert(accounts.has(old));
  process.env.INBOX_STACKHUB_OWNER_MIGRATION = JSON.stringify({ from: old, to: current });
  await rebindSharedStackhubOwner({ accountId: "https://stackhub.example.test#user_other" });
  assert(accounts.has(old));
  accounts.set(current, { id: "unrelated-account", userId: "do-not-merge" });
  await assert.rejects(() => rebindSharedStackhubOwner(replacement), /No accounts were merged/);
  assert(accounts.has(old));
  accounts.delete(current);
  await rebindSharedStackhubOwner(replacement);
  assert(!accounts.has(old));
  assert.equal(accounts.get(current).userId, binding.userId);
  assert.deepEqual(revoked, [binding.userId]);
  await rebindSharedStackhubOwner(replacement);
  assert.deepEqual(revoked, [binding.userId]);
});
