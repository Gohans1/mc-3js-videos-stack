import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("film commands respect dotenv defaults and --no-env-file / BUN_OPTIONS overrides", () => {
  const folder = mkdtempSync(join(tmpdir(), "semantic-film-env-"));
  const film = join(folder, "film");
  mkdirSync(join(folder, "scripts/semantic"), { recursive: true });
  mkdirSync(film);
  writeFileSync(join(film, "package.json"), JSON.stringify({ scripts: { probe: "bun ../probe.mjs" } }));
  copyFileSync(fileURLToPath(new URL("../vault.mjs", import.meta.url)), join(folder, "scripts/vault.mjs"));
  copyFileSync(
    fileURLToPath(new URL("../semantic/settings.ts", import.meta.url)),
    join(folder, "scripts/semantic/settings.ts"),
  );
  writeFileSync(join(folder, "vault.json"), JSON.stringify({ root: "vault", externalRoot: "external" }));
  writeFileSync(join(folder, ".env"), "MC_VAULT_ROOT=base-vault\n");
  writeFileSync(join(folder, ".env.local"), "MC_VAULT_ROOT=shared-vault\nMC_SEMANTIC_DAILY_LIMIT=42\n");
  const probe = join(folder, "probe.mjs");
  writeFileSync(
    probe,
    "import{LOCAL}from'./scripts/vault.mjs';import{semanticSettings}from'./scripts/semantic/settings.ts';console.log(JSON.stringify({vault:LOCAL,dailyLimit:semanticSettings().dailyLimit}));",
  );
  const env = { ...process.env, NODE_ENV: "development" };
  for (const name of ["MC_VAULT_ROOT", "MC_VAULT_EXTERNAL", "MC_SEMANTIC_DAILY_LIMIT"]) delete env[name];
  try {
    const inspect = (flags: string[] = [], overrides: Record<string, string> = {}) => {
      const child = Bun.spawnSync([process.execPath, ...flags, probe], { cwd: film, env: { ...env, ...overrides }, timeout: 5000 });
      expect(child.exitCode, child.stderr.toString()).toBe(0);
      return JSON.parse(child.stdout.toString());
    };
    expect(inspect()).toEqual({ vault: join(folder, "shared-vault"), dailyLimit: 42 });
    expect(inspect(["--no-env-file"])).toEqual({ vault: join(folder, "vault"), dailyLimit: 1000 });
    const wrapped = Bun.spawnSync([process.execPath, "run", "probe"], {
      cwd: film,
      env: { ...env, BUN_OPTIONS: "--no-env-file" },
      timeout: 5000,
    });
    expect(wrapped.exitCode).toBe(0);
    expect(JSON.parse(wrapped.stdout.toString())).toEqual({ vault: join(folder, "vault"), dailyLimit: 1000 });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
