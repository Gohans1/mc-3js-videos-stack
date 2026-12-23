import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";

import { resolveChrome } from "../src/chrome-path.mjs";

test("a git worktree without its own vault finds the main checkout's headless Chrome", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "chrome-path-"));
  const saved = { CHROME: process.env.CHROME, MC_VAULT_ROOT: process.env.MC_VAULT_ROOT };
  delete process.env.CHROME;
  delete process.env.MC_VAULT_ROOT;
  t.after(() => {
    for (const [key, value] of Object.entries(saved))
      if (value !== undefined) process.env[key] = value;
    rmSync(dir, { recursive: true, force: true });
  });
  const shell =
    process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
  const main = join(dir, "main");
  const tree = join(dir, "tree");
  const found = join(main, "vault/tools/chrome-headless-shell", shell);
  mkdirSync(dirname(found), { recursive: true });
  writeFileSync(found, "");
  mkdirSync(join(main, ".git/worktrees/tree"), { recursive: true });
  mkdirSync(tree);
  writeFileSync(join(tree, ".git"), `gitdir: ${join(main, ".git/worktrees/tree")}\n`);

  assert.equal(resolve(resolveChrome(tree, undefined, tree)), resolve(found));

  const own = join(tree, "vault/tools/chrome-headless-shell", shell);
  mkdirSync(dirname(own), { recursive: true });
  writeFileSync(own, "");
  assert.equal(resolve(resolveChrome(tree, undefined, tree)), resolve(own));
});
