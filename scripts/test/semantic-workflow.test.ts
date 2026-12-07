import { expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { openBudget } from "../semantic/budget";

const environment = (folder: string) => ({
  ...process.env,
  GEMINI_API_KEY: "",
  GOOGLE_API_KEY: "",
  OPENROUTER_API_KEY: "",
  MC_VAULT_ROOT: join(folder, "vault"),
  MC_VAULT_EXTERNAL: join(folder, "external"),
  MC_SEMANTIC_DB: join(folder, "vectors.sqlite"),
  MC_SEMANTIC_MANIFEST: join(folder, "assets.json"),
  MC_SEMANTIC_QUOTA_DB: join(folder, "requests.sqlite"),
  MC_SEMANTIC_DAILY_LIMIT: "1000",
});

test("build, resume, cached query, backup, and ledger-clobber guard share one durable budget", async () => {
  const folder = mkdtempSync(join(tmpdir(), "semantic-ready-"));
  const env = { ...environment(folder), GEMINI_API_KEY: "offline-fixture", MC_SEMANTIC_DAILY_LIMIT: "3" };
  let calls = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      calls++;
      const input = await request.json();
      const axis = input.content.parts[0].text.includes("Wind") ? 1 : 0;
      return Response.json({
        embedding: { values: Array.from({ length: 768 }, (_, i) => (i === axis ? 1 : 0)) },
      });
    },
  });
  const preload = join(folder, "network.mjs");
  writeFileSync(
    preload,
    `const original=globalThis.fetch;globalThis.fetch=(url,options)=>{if(!String(url).startsWith('https://generativelanguage.googleapis.com/'))throw new Error('Unexpected external request');return original(${JSON.stringify(String(server.url))},options)};`,
  );
  const execute = async (args: string[], overrides: Record<string, string> = {}) => {
    const child = Bun.spawn(
      [
        process.execPath,
        "--no-env-file",
        "--preload",
        preload,
        fileURLToPath(new URL("../asset-search.ts", import.meta.url)),
        ...args,
      ],
      { env: { ...env, ...overrides }, stdout: "pipe", stderr: "pipe" },
    );
    const [stdout, stderr, exit] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { stdout, stderr, exit };
  };
  try {
    writeFileSync(
      env.MC_SEMANTIC_MANIFEST,
      JSON.stringify([
        { key: "rain", title: "Rain", text: "steady rain" },
        { key: "wind", title: "Wind", text: "cave wind" },
      ]),
    );
    const clobber = await execute(["plan", "--db", env.MC_SEMANTIC_QUOTA_DB]);
    expect(clobber.exit).toBe(2);
    expect(existsSync(env.MC_SEMANTIC_QUOTA_DB)).toBe(false);

    const first = await execute(["build", "--yes", "--max-requests", "1"]);
    expect(first.exit, first.stderr).toBe(0);
    expect(JSON.parse(first.stdout).stopped).toBe("request-limit");
    const resumed = await execute(["build", "--yes", "--max-requests", "1"]);
    expect(JSON.parse(resumed.stdout).requests).toBe(1);
    const query = await execute(["query", "rain", "--yes"]);
    expect(JSON.parse(query.stdout)[0].key).toBe("rain");
    const cached = await execute(["query", "rain"], { GEMINI_API_KEY: "" });
    expect(JSON.parse(cached.stdout)[0].key).toBe("rain");
    expect(calls).toBe(3);

    const blocked = await execute(["build", "--yes", "--db", join(folder, "other.sqlite")], {
      GEMINI_API_KEY: "another-offline-credential",
    });
    expect(JSON.parse(blocked.stdout).stopped).toBe("daily-limit");
    const backupFile = join(folder, "saved.sqlite");
    const backup = await execute(["backup", backupFile]);
    expect(backup.exit, backup.stderr).toBe(0);
    const savedBudget = openBudget(`${backupFile}.requests.sqlite`, 3);
    expect(savedBudget.status().used).toBe(3);
    savedBudget.close();
  } finally {
    server.stop(true);
    rmSync(folder, { recursive: true, force: true });
  }
});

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
