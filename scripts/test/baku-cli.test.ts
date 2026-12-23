import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  BAKU_RECIPE_NAMES,
  buildBakuRecipe,
  collectBakuStatus,
  runBakuInitConfig,
  runBakuSetup,
  runBakuShutdown,
} from "../baku.ts";
import { runMachineCheck } from "../setup_check.ts";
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

describe("baku init-config", () => {
  test("dry-run and temp write produce exact 17 canonical RTX 2060 keys with no farm key", () => {
    const dir = mkTemp("baku-cfg-");
    const cfgPath = join(dir, "baku", "config.json");
    const cacheDir = join(dir, "shader-cache");

    const dry = runBakuInitConfig({
      dryRun: true,
      configPath: cfgPath,
      env: { BAKU_RUNTIME_DIR: "C:\\baku" },
      platform: "win32",
      homeDir: dir,
    });
    expect(dry.written).toBe(false);
    expect(dry.dryRun).toBe(true);
    expect(existsSync(cfgPath)).toBe(false);
    expect(Object.keys(dry.config).sort()).toEqual(Object.keys(BAKU_CANONICAL_HOST_CONFIG).sort());
    expect(Object.keys(dry.config).length).toBe(17);
    expect("farm" in dry.config).toBe(false);

    const written = runBakuInitConfig({
      configPath: cfgPath,
      env: { BAKU_RUNTIME_DIR: "C:\\baku" },
      platform: "win32",
      homeDir: dir,
      createCacheDir: false,
    });
    expect(written.written).toBe(true);
    expect(existsSync(cfgPath)).toBe(true);
    const onDisk = JSON.parse(readFileSync(cfgPath, "utf8")) as Record<string, unknown>;
    expect(onDisk).toEqual(BAKU_CANONICAL_HOST_CONFIG);
    expect("farm" in onDisk).toBe(false);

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
    const clamped = runBakuInitConfig({
      configPath: cfgPath,
      env: { BAKU_RUNTIME_DIR: "C:\\baku" },
      platform: "win32",
      homeDir: dir,
    });
    expect(clamped.config.gpu_slots).toBe(1);
    expect(clamped.config.max_gpu_sessions).toBe(1);
    expect(clamped.config.gpu_min_free_mib).toBe(1024);
    expect("farm" in clamped.config).toBe(false);
    expect(existsSync(cacheDir)).toBe(true);
  });

  test("CLI subprocess init-config --dry-run succeeds without touching disk", () => {
    const dir = mkTemp("baku-cli-cfg-");
    const cfgPath = join(dir, "config.json");
    const res = spawnSync(
      process.execPath,
      [join(REPO_ROOT, "scripts", "baku.ts"), "init-config", "--dry-run", "--config", cfgPath, "--json"],
      { cwd: REPO_ROOT, encoding: "utf8", timeout: 15_000 },
    );
    expect(res.status, res.stderr).toBe(0);
    const parsed = JSON.parse(res.stdout) as { written: boolean; config: Record<string, unknown> };
    expect(parsed.written).toBe(false);
    expect(Object.keys(parsed.config).length).toBe(17);
    expect(existsSync(cfgPath)).toBe(false);
  });
});

describe("baku recipes", () => {
  test("all 4 recipe outputs parse as valid ES module JS and uphold Baku invariants", () => {
    const dir = mkTemp("baku-recipes-");
    const filmDir = join(dir, "film");
    const transpiler = new Bun.Transpiler({ loader: "js" });

    for (const name of BAKU_RECIPE_NAMES) {
      const outDir = join(dir, "out", name);
      const res = buildBakuRecipe(name, { outDir, filmDir, slug: "test-prop", write: true });
      expect(existsSync(res.scriptPath)).toBe(true);
      expect(existsSync(res.manifestPath)).toBe(true);
      const jsOut = transpiler.transformSync(`async function __bakuRecipe() {\n${res.scriptCode}\n}`);
      expect(jsOut.length).toBeGreaterThan(20);
      expect(res.scriptCode).toContain("\nreturn {");
      expect(isAbsolute(res.scriptPath)).toBe(true);
      expect(isAbsolute(res.manifestPath)).toBe(true);
    }

    const hero = buildBakuRecipe("hero-prop", { outDir: join(dir, "h"), filmDir, slug: "vase" });
    expect(hero.scriptCode).toContain("max_texture_edge: 2048");
    expect(hero.scriptCode).not.toContain("meshopt");
    expect(hero.scriptCode).not.toContain("strict_warnings");
    expect(hero.manifest.postExportCommand).toContain("real-asset compress");
    expect(JSON.stringify(hero.manifest.sourcesSnippet)).toContain("baku-procedural");

    const lightmap = buildBakuRecipe("lightmap-bake", {
      outDir: join(dir, "lm"),
      filmDir,
      slug: "room",
    });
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

    const delight = buildBakuRecipe("delight-pbr", { outDir: join(dir, "dl"), filmDir, slug: "oak" });
    expect(delight.cliHints[0]).toContain(`--root "${filmDir.replaceAll("\\", "/")}"`);
    expect(delight.cliHints[1]).toContain("ba texture delight");
    expect(delight.cliHints[1]).toContain("--pbr --strength 0.85 --specular-suppress 0.6");
    expect(delight.cliHints[2]).toContain("--tileable");
    expect(delight.cliHints[3]).toContain("--material");
    expect(delight.cliHints[3]).toContain("--mask");

    const lint = buildBakuRecipe("lint-glb", { outDir: join(dir, "lg"), filmDir, slug: "chair" });
    expect(lint.scriptCode).toContain("ba.scene.lint({ near_gap_mm: 5 })");
    expect(lint.scriptCode).toContain("exported.warnings");
  });
});

describe("baku status, shutdown & setup probes", () => {
  test("collectBakuStatus handles missing ba gracefully and calls bare ba gpu status without --json", () => {
    const dir = mkTemp("baku-status-");
    const lockPath = join(dir, "gohans-gpu-render.lock");
    writeFileSync(lockPath, JSON.stringify({ pid: process.pid, film: "demo", what: "stills" }));

    const missing = collectBakuStatus({
      env: { APPDATA: dir, LOCALAPPDATA: dir },
      platform: "win32",
      homeDir: dir,
      lockPath,
      probeTool: () => null,
      isAlive: (pid) => pid === process.pid,
    });
    expect(missing.installed).toBe(false);
    expect(missing.ready).toBe(false);
    expect(missing.gpuLock.active).toBe(true);
    expect(missing.warnings.some((w) => w.includes("ba binary not found"))).toBe(true);
    expect(missing.warnings.some((w) => w.includes("live-studio GPU lock active"))).toBe(true);

    const calls: string[][] = [];
    const cfgPath = join(dir, "baku", "config.json");
    mkdirSync(dirname(cfgPath), { recursive: true });
    writeFileSync(cfgPath, JSON.stringify(BAKU_CANONICAL_HOST_CONFIG));
    mkdirSync(join(dir, ".gemini", "config", "skills", "baku"), { recursive: true });
    writeFileSync(join(dir, ".gemini", "config", "skills", "baku", "SKILL.md"), "# baku\n");

    const present = collectBakuStatus({
      env: { BAKU_CONFIG: cfgPath, BAKU_RUNTIME_DIR: "C:\\baku" },
      platform: "win32",
      homeDir: dir,
      lockPath: join(dir, "absent.lock"),
      probeTool: (name) =>
        name === "ba" ? { path: "/bin/ba", version: "0.7.4", exitCode: 0 } : null,
      execBa: (_bin, args) => {
        calls.push(args);
        if (args[0] === "session.list") return { status: 0, stdout: '{"sessions":[]}', stderr: "" };
        if (args[0] === "gpu" && args[1] === "status") {
          return { status: 0, stdout: '{"queue":[],"slots":[]}', stderr: "" };
        }
        return { status: 1, stdout: "", stderr: "unexpected" };
      },
    });
    expect(present.installed).toBe(true);
    expect(present.ready).toBe(true);
    expect(calls).toEqual([["session.list"], ["gpu", "status"]]);
    expect(calls.flat()).not.toContain("--json");

    const shutCalls: string[][] = [];
    runBakuShutdown({
      session: "shot1",
      kill: false,
      probeTool: (name) =>
        name === "ba" ? { path: "/bin/ba", version: "0.7.4", exitCode: 0 } : null,
      execBa: (_bin, args) => {
        shutCalls.push(args);
        return { status: 0, stdout: "ok", stderr: "" };
      },
    });
    runBakuShutdown({
      all: true,
      kill: true,
      probeTool: (name) =>
        name === "ba" ? { path: "/bin/ba", version: "0.7.4", exitCode: 0 } : null,
      execBa: (_bin, args) => {
        shutCalls.push(args);
        return { status: 0, stdout: "ok", stderr: "" };
      },
    });
    const shutError = runBakuShutdown({
      all: true,
      probeTool: (name) =>
        name === "ba" ? { path: "/bin/ba", version: "0.7.4", exitCode: 0 } : null,
      execBa: () => ({ status: null, stdout: "", stderr: "", error: "ETIMEDOUT" }),
    });
    expect(shutError.ran).toBe(true);
    expect(shutError.status).toBeNull();
    expect(shutError.error).toBe("ETIMEDOUT");

    expect(shutCalls).toEqual([
      ["--session", "shot1", "session.shutdown"],
      ["daemon", "stop", "--all", "--kill"],
    ]);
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

  test("runBakuSetup installs, writes host config, sets runtimeDir, and syncs skills to Claude + Antigravity", () => {
    const dir = mkTemp("baku-setup-");
    const repoRoot = join(dir, "repo");
    const repoSkillDir = join(repoRoot, ".claude", "skills", "baku", "references");
    mkdirSync(repoSkillDir, { recursive: true });
    writeFileSync(join(repoRoot, ".claude", "skills", "baku", "SKILL.md"), "# baku\n");
    writeFileSync(join(repoSkillDir, "js.md"), "# js\n");

    const cfgPath = join(dir, "AppData", "Roaming", "baku", "config.json");
    const dry = runBakuSetup({
      dryRun: true,
      configPath: cfgPath,
      env: { APPDATA: join(dir, "AppData", "Roaming"), LOCALAPPDATA: join(dir, "AppData", "Local") },
      platform: "win32",
      homeDir: dir,
      repoRoot,
      lockPath: join(dir, "absent.lock"),
      probeTool: () => null,
    });
    expect(dry.ok).toBe(true);
    expect(dry.dryRun).toBe(true);
    expect(dry.install.skippedReason).toBe("dry-run");
    expect(existsSync(cfgPath)).toBe(false);
    expect(existsSync(join(dir, ".claude", "skills", "baku", "SKILL.md"))).toBe(false);

    const shellCalls: string[][] = [];
    let installedNow = false;
    const applied = runBakuSetup({
      configPath: cfgPath,
      env: {
        APPDATA: join(dir, "AppData", "Roaming"),
        LOCALAPPDATA: join(dir, "AppData", "Local"),
        BAKU_RUNTIME_DIR: join(dir, "rt"),
      },
      platform: "win32",
      homeDir: dir,
      repoRoot,
      lockPath: join(dir, "absent.lock"),
      probeTool: (name) =>
        name === "ba" && installedNow ? { path: "/bin/ba", version: "0.7.4", exitCode: 0 } : null,
      execShell: (bin, args) => {
        shellCalls.push([bin, ...args]);
        installedNow = true;
        return { status: 0, stdout: "ok", stderr: "" };
      },
      execBa: (_bin, args) => {
        if (args[0] === "session.list") return { status: 0, stdout: '{"sessions":[]}', stderr: "" };
        return { status: 0, stdout: '{"queue":[],"slots":[]}', stderr: "" };
      },
    });
    expect(applied.ok).toBe(true);
    expect(applied.install.ran).toBe(true);
    expect(shellCalls.length).toBe(1);
    expect(shellCalls[0]!.join(" ")).toContain("install-ps1");
    expect(existsSync(cfgPath)).toBe(true);
    expect(existsSync(join(dir, ".claude", "skills", "baku", "SKILL.md"))).toBe(true);
    expect(existsSync(join(dir, ".claude", "skills", "baku", "references", "js.md"))).toBe(true);
    expect(existsSync(join(dir, ".gemini", "config", "skills", "baku", "SKILL.md"))).toBe(true);
    expect(applied.status.skills.allPresent).toBe(true);
    expect(applied.status.ready).toBe(true);
  });
});
