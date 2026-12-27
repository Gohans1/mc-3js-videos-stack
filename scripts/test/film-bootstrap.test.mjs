import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const REPO = resolve(import.meta.dirname, "../..");
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const put = (root, file, value) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), typeof value === "string" ? value : JSON.stringify(value));
};
const run = (root, file, args = []) =>
  spawnSync(process.execPath, [join(root, file), ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: { ...process.env, MC_VAULT_EXTERNAL: join(root, "external") },
  });

const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), "film-bootstrap-"));
  for (const file of [
    "scripts/setup.mjs",
    "scripts/link.ts",
    "scripts/vault.mjs",
    "packages/live-studio/init.mjs",
    "packages/live-studio/render/target.ts",
    "packages/mc-assets/pick.mjs",
    "packages/mc-assets/src/catalog.ts",
    "packages/mc-assets/src/picks-manifest.ts",
  ]) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    cpSync(join(REPO, file), join(root, file));
  }
  cpSync(join(REPO, "packages/live-studio/src"), join(root, "packages/live-studio/src"), { recursive: true });
  cpSync(join(REPO, "packages/live-studio/demo"), join(root, "packages/live-studio/demo"), { recursive: true });
  put(root, "package.json", { name: "fixture-root", private: true, workspaces: ["packages/*", "films/*"] });
  put(root, "packages/live-studio/package.json", { name: "live-studio", type: "module" });
  symlinkSync(
    join(REPO, "packages/live-studio/node_modules"),
    join(root, "packages/live-studio/node_modules"),
    process.platform === "win32" ? "junction" : "dir",
  );
  symlinkSync(
    join(REPO, "packages/mc-assets/node_modules"),
    join(root, "packages/mc-assets/node_modules"),
    process.platform === "win32" ? "junction" : "dir",
  );
  put(root, "vault.json", { root: "./vault", requiredDirectories: ["packs"], film_links: { mc: "jar" } });
  mkdirSync(join(root, "vault/jar"), { recursive: true });
  mkdirSync(join(root, "vault/packs"), { recursive: true });
  mkdirSync(join(root, "films"), { recursive: true });
  return root;
};

test("setup forwards --vault-zip", () => {
  const root = fixture();
  try {
    rmSync(join(root, "vault/packs"), { recursive: true });
    put(
      root,
      "scripts/setup_vault.mjs",
      `import { mkdirSync, writeFileSync } from "node:fs";
writeFileSync("vault/received-args.json", JSON.stringify(process.argv.slice(2)));
mkdirSync("vault/packs", { recursive: true });`,
    );
    const s = run(root, "scripts/setup.mjs", ["--vault-zip", "D:/core.zip", "--vault-zip", "D:/heavy.zip"]);
    expect(s.status, s.stderr).toBe(0);
    expect(json(join(root, "vault/received-args.json"))).toEqual(["--vault-zip", "D:/core.zip", "--vault-zip", "D:/heavy.zip"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
