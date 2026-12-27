import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { runMachineCheck } from "../setup_check.ts";
import { MC } from "./mc";
import {
  BAKU_CANONICAL_HOST_CONFIG,
  findBaku,
  inspectBakuHostConfig,
} from "../setup_check_probes.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const temps: string[] = [];

const mkTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length > 0) {
    rmSync(temps.pop()!, { recursive: true, force: true, maxRetries: 3 });
  }
});

/** What `mc baku` runs in: a home of its own, and in `bin` a `ba` that notes how it was called. */
const machine = (ba: boolean) => {
  const home = mkTemp("baku-home-");
  const bin = join(home, "bin");
  mkdirSync(bin);
  const log = join(home, "calls.txt");
  if (ba)
    writeFileSync(
      join(bin, "ba.cmd"),
      [
        "@echo off",
        'if "%~1"=="--version" (echo ba 0.7.4& exit /b 0)',
        `echo %*>>"${log}"`,
        'if "%~1"=="session.list" (echo {"sessions":[]}& exit /b 0)',
        'if "%~1"=="gpu" (echo {"queue":[],"slots":[]}& exit /b 0)',
        "echo ok",
        "",
      ].join("\r\n"),
    );
  const { PATH: _, Path: __, ...rest } = process.env;
  const env: Record<string, string | undefined> = {
    ...rest,
    PATH: `${bin};${process.env.SystemRoot}\\System32;${process.env.ProgramFiles}\\Git\\cmd`,
    USERPROFILE: home,
    HOME: home,
    APPDATA: join(home, "AppData", "Roaming"),
    LOCALAPPDATA: join(home, "AppData", "Local"),
    BAKU_RUNTIME_DIR: join(home, "rt"),
    BAKU_CONFIG: "",
    BAKU_BIN: "",
    LIVE_GPU_LOCK: join(home, "absent.lock"),
  };
  const run = (...args: string[]) =>
    spawnSync(MC, ["baku", ...args], { cwd: REPO_ROOT, encoding: "utf8", timeout: 30_000, env });
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split(/\r?\n/) : []);
  return { home, env, run, calls };
};

describe("baku init-config", () => {
  test("dry-run and temp write produce exact 17 canonical RTX 2060 keys with no farm key", () => {
    const m = machine(false);
    const cfgPath = join(m.home, "cfg", "config.json");
    const cacheDir = join(m.home, "shader-cache");
    const init = (...args: string[]) => {
      const res = m.run("init-config", "--config", cfgPath, "--json", ...args);
      expect(res.status, res.stderr).toBe(0);
      return JSON.parse(res.stdout) as { written: boolean; dryRun: boolean; config: Record<string, unknown> };
    };

    const dry = init("--dry-run");
    expect(dry.written).toBe(false);
    expect(dry.dryRun).toBe(true);
    expect(existsSync(cfgPath)).toBe(false);
    expect(dry.config).toEqual(BAKU_CANONICAL_HOST_CONFIG);
    expect(Object.keys(dry.config).length).toBe(17);
    expect("farm" in dry.config).toBe(false);

    mkdirSync(dirname(cfgPath), { recursive: true });
    writeFileSync(
      cfgPath,
      JSON.stringify({
        gpu_slots: 2,
        max_gpu_sessions: 3,
        gpu_min_free_mib: 128,
        cache_dir: cacheDir,
        farm: true,
      }),
    );
    const clamped = init();
    expect(clamped.written).toBe(true);
    expect(JSON.parse(readFileSync(cfgPath, "utf8"))).toEqual({
      ...BAKU_CANONICAL_HOST_CONFIG,
      cache_dir: cacheDir,
    });
    expect(clamped.config.gpu_slots).toBe(1);
    expect(clamped.config.max_gpu_sessions).toBe(1);
    expect(clamped.config.gpu_min_free_mib).toBe(1024);
    expect("farm" in clamped.config).toBe(false);
    expect(existsSync(cacheDir)).toBe(true);
  });
});

describe("baku recipes", () => {
  test("all 4 recipe outputs parse as valid ES module JS and uphold Baku invariants", () => {
    const dir = mkTemp("baku-recipes-");
    const filmDir = join(dir, "film");
    mkdirSync(join(filmDir, "src"), { recursive: true });
    writeFileSync(join(filmDir, "src/scene.ts"), "");
    const transpiler = new Bun.Transpiler({ loader: "js" });
    const recipe = (name: string, slug: string, ...args: string[]) => {
      const res = spawnSync(
        MC,
        ["baku", "recipe", name, "--out", join(dir, name), "--film", filmDir, "--slug", slug, "--json", ...args],
        { cwd: REPO_ROOT, encoding: "utf8", timeout: 30_000 },
      );
      expect(res.status, res.stderr).toBe(0);
      return JSON.parse(res.stdout) as {
        scriptPath: string;
        scriptCode: string;
        manifestPath: string;
        manifest: Record<string, unknown>;
        cliHints: string[];
      };
    };

    for (const name of ["hero-prop", "lightmap-bake", "delight-pbr", "lint-glb"]) {
      const res = recipe(name, "test-prop", "--write");
      expect(readFileSync(res.scriptPath, "utf8")).toBe(res.scriptCode);
      expect(JSON.parse(readFileSync(res.manifestPath, "utf8"))).toEqual(res.manifest);
      const jsOut = transpiler.transformSync(`async function __bakuRecipe() {\n${res.scriptCode}\n}`);
      expect(jsOut.length).toBeGreaterThan(20);
      expect(res.scriptCode).toContain("\nreturn {");
      expect(isAbsolute(res.scriptPath)).toBe(true);
      expect(isAbsolute(res.manifestPath)).toBe(true);
    }

    const hero = recipe("hero-prop", "vase");
    expect(hero.scriptCode).toContain("max_texture_edge: 2048");
    expect(hero.scriptCode).not.toContain("meshopt");
    expect(hero.scriptCode).not.toContain("strict_warnings");
    expect(hero.manifest.postExportCommand).toContain("real-asset compress");
    expect(JSON.stringify(hero.manifest.sourcesSnippet)).toContain("baku-procedural");

    const lightmap = recipe("lightmap-bake", "room");
    expect(lightmap.scriptCode).toContain('C.scene.render.engine = "CYCLES"');
    expect(lightmap.scriptCode).toContain('C.scene.cycles.device = "GPU"');
    expect(lightmap.scriptCode).toContain('C.scene.cycles.denoiser = "OPENIMAGEDENOISE"');
    expect(lightmap.scriptCode).toContain("C.scene.render.bake.use_pass_direct = false");
    expect(lightmap.scriptCode).toContain("C.scene.render.bake.use_pass_indirect = true");
    expect(lightmap.scriptCode).toContain("C.scene.render.bake.use_pass_color = false");
    expect(lightmap.scriptCode).toContain('mode_set({ mode: "EDIT" })');
    expect(lightmap.scriptCode).toContain('select_all({ action: "DESELECT" })');
    expect(lightmap.scriptCode).toContain("PREF_CONTEXT");
    expect(lightmap.scriptCode).toContain('mode_set({ mode: "OBJECT" })');
    expect(lightmap.scriptCode).toContain('pass_filter: ["INDIRECT"]');
    expect(lightmap.scriptCode).toContain("raw: true");
    expect(lightmap.scriptCode).toContain("bit_depth: 16");
    expect(lightmap.manifest.uvChannel).toBe(1);
    expect(lightmap.manifest.flipY).toBe(false);
    expect(isAbsolute(String(lightmap.manifest.lightmapExr))).toBe(true);
    expect(isAbsolute(String(lightmap.manifest.glb))).toBe(true);

    const delight = recipe("delight-pbr", "oak");
    expect(delight.cliHints[0]).toContain(`--root "${filmDir.replaceAll("\\", "/")}"`);
    expect(delight.cliHints[1]).toContain("ba texture delight");
    expect(delight.cliHints[1]).toContain("--pbr --strength 0.85 --specular-suppress 0.6");
    expect(delight.cliHints[2]).toContain("--tileable");
    expect(delight.cliHints[3]).toContain("--material");
    expect(delight.cliHints[3]).toContain("--mask");

    const lint = recipe("lint-glb", "chair");
    expect(lint.scriptCode).toContain("ba.scene.lint({ near_gap_mm: 5 })");
    expect(lint.scriptCode).toContain("exported.warnings");
  });
});

describe("baku status, shutdown & setup probes", () => {
  test("status names what is missing, and asks a bare ba gpu status without --json", () => {
    const none = machine(false);
    const lockPath = join(none.home, "held.lock");
    writeFileSync(lockPath, JSON.stringify({ pid: process.pid, film: "demo", what: "stills" }));
    none.env.LIVE_GPU_LOCK = lockPath;
    const missing = JSON.parse(none.run("status", "--json").stdout);
    expect(missing.installed).toBe(false);
    expect(missing.ready).toBe(false);
    expect(missing.gpuLock.active).toBe(true);
    expect(missing.warnings.some((w: string) => w.includes("ba binary not found"))).toBe(true);
    expect(missing.warnings.some((w: string) => w.includes("live-studio GPU lock active"))).toBe(true);

    const m = machine(true);
    m.env.BAKU_RUNTIME_DIR = "C:\\baku";
    const cfgPath = join(m.home, "AppData", "Roaming", "baku", "config.json");
    mkdirSync(dirname(cfgPath), { recursive: true });
    writeFileSync(cfgPath, JSON.stringify(BAKU_CANONICAL_HOST_CONFIG));
    const present = JSON.parse(m.run("status", "--json").stdout);
    expect(present.installed).toBe(true);
    expect(present.ba.version).toBe("0.7.4");
    expect(present.ready).toBe(true);
    expect(present.sessions).toEqual({ sessions: [] });
    expect(m.calls()).toEqual(["session.list", "gpu status"]);
  });

  test("shutdown stops one session, or every daemon by force", () => {
    const m = machine(true);
    expect(m.run("shutdown", "--session", "shot1").status).toBe(0);
    expect(m.run("shutdown", "--all", "--kill").status).toBe(0);
    expect(m.calls()).toEqual(["--session shot1 session.shutdown", "daemon stop --all --kill"]);
    expect(machine(false).run("shutdown", "--all").stdout).toBe("baku shutdown skipped: ba binary not found\n");
  });

  test("findBaku and inspectBakuHostConfig catch gpu_slots > 1, long runtime path, and missing binary safely", () => {
    const dir = mkTemp("baku-probes-");
    const repoRoot = join(dir, "repo");
    const vaultRoot = join(dir, "vault");
    mkdirSync(repoRoot, { recursive: true });
    mkdirSync(vaultRoot, { recursive: true });

    const localBa = join(dir, "AppData", "Local", "baku", "current", "bin", "ba.exe");
    mkdirSync(dirname(localBa), { recursive: true });
    writeFileSync(localBa, "");

    const foundFallback = findBaku(
      { LOCALAPPDATA: join(dir, "AppData", "Local") },
      { platform: "win32", homeDir: dir, probeTool: () => null },
    );
    expect(foundFallback?.path).toBe(localBa);

    const shim = join(dir, "AppData", "Local", "baku", "bin", "ba.cmd");
    const foundBehindShim = findBaku(
      { LOCALAPPDATA: join(dir, "AppData", "Local") },
      { platform: "win32", homeDir: dir, probeTool: () => ({ path: shim, version: "ba 0.7.5" }) },
    );
    expect(foundBehindShim).toEqual({ path: localBa, version: "ba 0.7.5" });

    const badCfgPath = join(dir, "bad-baku-config.json");
    writeFileSync(
      badCfgPath,
      JSON.stringify({ gpu_slots: 2, max_gpu_sessions: 2, gpu_min_free_mib: 256 }),
    );
    const longRuntime = join(dir, "a".repeat(85));

    const inspected = inspectBakuHostConfig(
      { BAKU_CONFIG: badCfgPath, BAKU_RUNTIME_DIR: longRuntime },
      { platform: "win32", homeDir: dir },
    );
    expect(inspected.ok).toBe(false);
    expect(inspected.runtimePathTooLong).toBe(true);
    expect(inspected.unsafeReasons.length).toBeGreaterThanOrEqual(3);

    const report = runMachineCheck({
      profile: "real-film",
      repoRoot,
      vaultRoot,
      externalRoot: vaultRoot,
      homeDir: dir,
      platform: "win32",
      env: {
        BAKU_CONFIG: badCfgPath,
        BAKU_RUNTIME_DIR: longRuntime,
        LOCALAPPDATA: join(dir, "empty-lad"),
        APPDATA: join(dir, "empty-app"),
      },
      probeTool: () => null,
      probePythonModules: () => ({}),
    });

    const optMap = new Map(report.sections.optionalTools.map((i) => [i.id, i]));
    expect(optMap.get("baku")?.blocking).toBe(false);
    expect(optMap.get("baku")?.status).toBe("warn");
    expect(optMap.get("baku-config")?.blocking).toBe(false);
    expect(optMap.get("baku-config")?.status).toBe("warn");
    expect(optMap.get("baku-config")?.autoFix).toBeUndefined();
    expect(optMap.get("baku-runtime-path")?.blocking).toBe(false);
    expect(optMap.get("baku-runtime-path")?.status).toBe("warn");
    expect(optMap.get("baku-skill")?.blocking).toBe(false);

    const withBaReport = runMachineCheck({
      profile: "real-film",
      repoRoot,
      vaultRoot,
      externalRoot: vaultRoot,
      homeDir: dir,
      platform: "win32",
      env: {
        BAKU_CONFIG: badCfgPath,
        BAKU_RUNTIME_DIR: "C:\\baku",
        LOCALAPPDATA: join(dir, "empty-lad"),
        APPDATA: join(dir, "empty-app"),
      },
      probeTool: (name) =>
        name === "ba" ? { path: "/bin/ba", version: "0.7.4", exitCode: 0 } : null,
      probePythonModules: () => ({}),
    });
    const withBaOptMap = new Map(withBaReport.sections.optionalTools.map((i) => [i.id, i]));
    expect(withBaOptMap.get("baku-config")?.autoFix).toBe("bun run baku init-config");
    expect(optMap.get("baku")?.autoFix).toBe("bun run setup:baku");
    expect(optMap.get("baku-skill")?.autoFix).toBe("bun run setup:baku");
  });

  test("setup writes the host config and syncs skills to Claude + Antigravity, and a dry run does nothing", () => {
    const fresh = machine(false);
    const cfg = (home: string) => join(home, "AppData", "Roaming", "baku", "config.json");
    const dry = JSON.parse(fresh.run("setup", "--dry-run", "--json").stdout);
    expect(dry.ok).toBe(true);
    expect(dry.dryRun).toBe(true);
    expect(dry.install.skippedReason).toBe("dry-run");
    expect(dry.install.command.join(" ")).toContain("install-ps1");
    expect(existsSync(cfg(fresh.home))).toBe(false);
    expect(existsSync(join(fresh.home, ".claude"))).toBe(false);

    const m = machine(true);
    mkdirSync(join(m.home, "AppData", "Roaming", "baku"), { recursive: true });
    writeFileSync(cfg(m.home), JSON.stringify({ cache_dir: join(m.home, "cache") }));
    const res = m.run("setup", "--json");
    expect(res.status, res.stderr).toBe(0);
    const applied = JSON.parse(res.stdout);
    expect(applied.ok).toBe(true);
    expect(applied.install.ran).toBe(false);
    expect(existsSync(join(m.home, "rt"))).toBe(true);
    expect(JSON.parse(readFileSync(cfg(m.home), "utf8")).gpu_slots).toBe(1);
    for (const agent of [".claude", ".gemini/config"])
      expect(readFileSync(join(m.home, agent, "skills/baku/SKILL.md"), "utf8")).toBe(
        readFileSync(join(REPO_ROOT, ".claude/skills/baku/SKILL.md"), "utf8"),
      );
    expect(applied.status.skills.allPresent).toBe(true);
    expect(applied.status.ready).toBe(true);
  });
});
