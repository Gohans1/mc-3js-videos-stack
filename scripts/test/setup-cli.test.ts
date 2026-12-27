import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { strToU8, zipSync } from "fflate";

import { CLI_COMMANDS } from "../../packages/live-studio/src/cli-catalog.ts";
import { resolveExternalRoot } from "../vault.mjs";
import { MC } from "./mc";

const REPO_ROOT = resolve(import.meta.dir, "../..");
const temps: string[] = [];

const mkTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

const put = (file: string, body: string | Uint8Array): void => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
};

const run = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(MC, args, {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 50_000,
  });

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true, maxRetries: 3 });
});

describe("setup commands", () => {
  test("setup:check reports the machine as JSON and refuses an unknown profile", () => {
    expect(run(["setup:check", "--profile", "bogus"]).status).toBe(2);
    const help = run(["setup:check", "--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("--json");

    const live = run(["setup:check", "--json"]);
    expect([0, 1]).toContain(live.status ?? -1);
    const parsed = JSON.parse(live.stdout) as {
      ok: boolean;
      profile: string;
      summary: { blocking: number };
    };
    expect(parsed.profile).toBe("real-film");
    expect(parsed.ok).toBe(live.status === 0);
    expect(parsed.summary.blocking === 0).toBe(parsed.ok);
  }, 60_000);

  test("setup:check warns about an unsafe Baku config and a long runtime path without blocking", () => {
    const home = mkTemp("setup-baku-");
    const config = join(home, "baku.json");
    writeFileSync(
      config,
      JSON.stringify({ gpu_slots: 2, max_gpu_sessions: 2, gpu_min_free_mib: 256 }),
    );
    const { stdout } = run(["setup:check", "--json"], {
      USERPROFILE: home,
      LOCALAPPDATA: join(home, "local"),
      APPDATA: join(home, "roaming"),
      BAKU_CONFIG: config,
      BAKU_RUNTIME_DIR: join(home, "a".repeat(85)),
      BAKU_BIN: "",
      PATH: "",
    });
    const items = (
      JSON.parse(stdout) as {
        sections: {
          optionalTools: { id: string; status: string; blocking: boolean; autoFix?: string }[];
        };
      }
    ).sections.optionalTools;
    const baku = Object.fromEntries(
      items.filter((i) => i.id.startsWith("baku")).map((i) => [i.id, i]),
    );
    expect(Object.keys(baku).sort()).toEqual([
      "baku",
      "baku-config",
      "baku-runtime-path",
      "baku-skill",
    ]);
    for (const item of Object.values(baku)) {
      expect(item.status).toBe("warn");
      expect(item.blocking).toBe(false);
    }
    expect(baku["baku-config"]?.autoFix).toBeUndefined();
    expect(baku.baku?.autoFix).toBe("bun run setup:baku");
  }, 60_000);

  test("setup refuses an unknown profile and an archive of another kind before it fetches anything", () => {
    expect(run(["setup", "--profile", "bogus"]).status).toBe(2);
    const conflict = run(["setup", "--profile", "real-film", "--vault-zip", "x.zip"]);
    expect(conflict.status).toBe(2);
    expect(conflict.stderr).toContain("--real-zip");
  });

  test("setup:optics refuses an empty and an unknown group", () => {
    const empty = run(["setup:optics", "--only", ""]);
    expect(empty.status).toBe(2);
    expect(empty.stderr).toContain("unknown optics group");
    const bogus = run(["setup:optics", "--only", "bogus"]);
    expect(bogus.status).toBe(2);
    expect(bogus.stderr).toContain("bogus");
  });

  test("the shader command names the setup that brings its studies", () => {
    const missing = run(["shader", "studies", "list"], { MC_VAULT_ROOT: mkTemp("shader-vault-") });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("bun run setup:optics --only glsl-studies");
  });

  test("setup:chrome --check tells a missing shell from an installed one", () => {
    const vault = mkTemp("chrome-vault-");
    const env = { MC_VAULT_ROOT: vault };
    expect(run(["setup:chrome", "--check", "--force"], env).status).toBe(2);
    const missing = run(["setup:chrome", "--check", "--json"], env);
    expect(missing.status, missing.stderr).toBe(1);
    expect(JSON.parse(missing.stdout)).toMatchObject({ ok: false, installed: false });

    const folder = join(vault, "tools/chrome-headless-shell");
    put(join(folder, "chrome-headless-shell.exe"), "stub");
    put(join(folder, ".version"), "149.0.7790.0\n");
    const seeded = run(["setup:chrome", "--check", "--json"], env);
    expect(seeded.status, seeded.stderr).toBe(0);
    expect(JSON.parse(seeded.stdout)).toMatchObject({
      ok: true,
      installed: true,
      version: "149.0.7790.0",
    });
  });

  test("pack:vault writes a core and a heavy archive that other programs can read", () => {
    const root = mkTemp("pack-vault-");
    const vault = join(root, "vault");
    put(join(vault, "optics/a.txt"), "optics");
    put(join(vault, "sound/sfx/a.wav"), "wav");
    put(join(vault, "sound/SOURCES.json"), "{}");
    put(join(vault, "sound/PEAKS.json"), "{}");
    const env = { MC_VAULT_ROOT: vault, MC_VAULT_EXTERNAL: join(root, "ext") };
    const packed = run(["pack:vault", join(root, "out"), "--json"], env);
    expect(packed.status, packed.stderr).toBe(0);
    const { archives } = JSON.parse(packed.stdout) as { archives: { part: string }[] };
    expect(archives.map((a) => a.part)).toEqual(["core", "heavy"]);
    expect(run(["pack:vault", "--part", "bogus"], env).status).toBe(2);
  });

  test("setup:vault takes no archive that is not one, and leaves no part of it", () => {
    const root = mkTemp("setup-vault-");
    const bad = join(root, "bad.zip");
    writeFileSync(bad, zipSync({ "notes/escape.txt": strToU8("no") }));
    const vault = join(root, "vault");
    const refused = run(["setup:vault", "--sound-zip", bad], {
      MC_VAULT_ROOT: vault,
      MC_VAULT_EXTERNAL: join(root, "ext"),
    });
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/not a sound zip/i);
    expect(existsSync(join(vault, "notes"))).toBe(false);
    expect(readFileSync(bad).length).toBeGreaterThan(0);
  });

  test("the catalogue offers --real-zip on setup only", () => {
    const has = (id: string) =>
      CLI_COMMANDS.find((c) => c.id === id)?.flags?.some((f) => f.key === "--real-zip");
    expect(has("setup")).toBe(true);
    expect(has("setup:vault")).toBe(false);
  });
});

describe("portable paths", () => {
  test("the external vault follows MC_VAULT_EXTERNAL and falls back when its drive is missing", () => {
    const local = join(REPO_ROOT, "vault");
    const at = { externalRoot: "Z:/mc_vault" };
    expect(resolveExternalRoot(at, { MC_VAULT_EXTERNAL: "D:/custom_ext" }, local, () => false)).toBe(
      resolve(REPO_ROOT, "D:/custom_ext"),
    );
    expect(resolveExternalRoot(at, {}, local, () => false)).toBe(join(local, "external"));
    expect(resolveExternalRoot(at, {}, local, (p) => p.toUpperCase().startsWith("Z:"))).toBe(
      resolve(REPO_ROOT, "Z:/mc_vault"),
    );
  });
});
