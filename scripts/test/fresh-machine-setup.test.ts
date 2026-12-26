import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { CLI_COMMANDS } from "../../packages/live-studio/src/cli-catalog.ts";
import {
  extractNonEmptyEnvKeys,
  gmnConfigHasKeys,
  isWindowsAppsStub,
  runMachineCheck,
  secretEnvFileHasKey,
  type ToolProbe,
} from "../setup_check.ts";
import { defaultBlender } from "../setup_check_probes.ts";
import { resolveExternalRoot } from "../vault.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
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

const unusedDrivePath = (): string => {
  for (const letter of "ZYXWVUTSRQPONM") {
    if (!existsSync(`${letter}:\\`)) return `${letter}:/mc_vault_missing`;
  }
  return "/nonexistent_drive_z/mc_vault_missing";
};

afterEach(() => {
  while (temps.length > 0) {
    rmSync(temps.pop()!, { recursive: true, force: true, maxRetries: 3 });
  }
});

describe("fresh-machine onboarding & setup_check", () => {
  test("runMachineCheck flags missing tools, redacts secrets, and gates MC checks by profile", () => {
    const root = mkTemp("setup-check-empty-");
    const repoRoot = join(root, "repo");
    const vaultRoot = join(root, "vault");
    const homeDir = join(root, "home");
    const externalRoot = unusedDrivePath();
    mkdirSync(repoRoot, { recursive: true });
    mkdirSync(vaultRoot, { recursive: true });
    mkdirSync(homeDir, { recursive: true });

    const secret = "FAKE_SUPER_SECRET_TOKEN_999";
    put(join(repoRoot, ".env.local"), `SKETCHFAB_API_TOKEN=${secret}\nELEVENLABS_API_KEY="${secret}"\n`);
    put(join(homeDir, ".secrets", "genvoice.env"), `GENVOICE_API_KEY=${secret}\n`);
    put(join(homeDir, ".config", "gmn", "config.json"), JSON.stringify({ keys: [secret] }));

    const env: NodeJS.ProcessEnv = {
      APPDATA: join(homeDir, "AppData", "Roaming"),
      LOCALAPPDATA: join(homeDir, "AppData", "Local"),
      ProgramFiles: join(root, "ProgramFiles"),
      REAL_BROWSER_PROFILE: join(homeDir, ".agent-browser", "profiles", "assets"),
      MC_MEDIA_HOME: join(vaultRoot, "tools", "media"),
      OPENCODE_API_KEY: secret,
      OPENROUTER_API_KEY: secret,
    };

    const opts = {
      env,
      repoRoot,
      vaultRoot,
      externalRoot,
      homeDir,
      platform: "win32" as const,
      programFiles: join(root, "ProgramFiles"),
      localAppData: join(homeDir, "AppData", "Local"),
      probeTool: () => null,
      probePythonModules: () => ({}),
    };
    const realFilmReport = runMachineCheck({ ...opts, profile: "real-film" });
    expect(realFilmReport.ok).toBe(false);
    expect(realFilmReport.profile).toBe("real-film");
    expect(realFilmReport.summary.blocking).toBeGreaterThanOrEqual(9);
    const blockingIds = realFilmReport.sections.core.filter((i) => i.blocking).map((i) => i.id);
    expect(blockingIds).toEqual(
      expect.arrayContaining([
        "bun", "git", "ffmpeg", "ffprobe", "curl", "python", "uv", "python-modules", "external-root",
      ]),
    );
    expect(realFilmReport.autoFixCommands).toEqual(
      expect.arrayContaining([
        "uv pip install --system -r scripts/requirements.txt",
        "bun run setup:chrome",
        "bun run setup:optics",
        "bun run setup:real --only mpfb",
        "bun run setup:real --only files,shelf",
      ]),
    );
    expect(realFilmReport.humanActions.length).toBeGreaterThan(0);

    expect(JSON.stringify(realFilmReport)).not.toContain(secret);
    const keyMap = new Map(realFilmReport.sections.accountsAndKeys.map((k) => [k.id, k]));
    expect(keyMap.get("SKETCHFAB_API_TOKEN")?.configured).toBe(true);
    expect(keyMap.get("SKETCHFAB_API_TOKEN")?.source).toBe(".env.local");
    expect(keyMap.get("GENVOICE_API_KEY")?.source).toBe("~/.secrets/genvoice.env");
    expect(keyMap.get("GEMINI_API_KEY")?.source).toBe("~/.config/gmn/config.json");
    expect(keyMap.get("OPENCODE_API_KEY")?.source).toBe("env");
    expect(realFilmReport.summary.configuredKeys).toBe(6);

    for (const mc of realFilmReport.sections.minecraft) {
      expect(mc.status).toBe("skip");
      expect(mc.blocking).toBe(false);
    }

    const mcReport = runMachineCheck({ ...opts, profile: "minecraft" });
    const mcBlockingIds = mcReport.sections.minecraft.filter((m) => m.blocking).map((m) => m.id);
    expect(mcBlockingIds).toEqual([
      "mc-packs", "mc-motion", "mc-sound", "mc-client-assets", "mc-mcasset", "mc-player-glb",
    ]);
    expect(JSON.stringify(mcReport)).not.toContain(secret);
  });

  test("python-modules isolates .venv to scenedetect only and rejects .venv-only numpy", () => {
    const root = mkTemp("py-mods-scope-");
    const repoRoot = join(root, "repo");
    const vaultRoot = join(root, "vault");
    const homeDir = join(root, "home");
    const venvPy = join(repoRoot, ".venv", "Scripts", "python.exe");
    const globalPy = join(root, "Python312", "python.exe");
    put(venvPy, "");
    put(globalPy, "");

    const baseOpts = {
      repoRoot,
      vaultRoot,
      externalRoot: vaultRoot,
      homeDir,
      platform: "win32" as const,
      programFiles: join(root, "ProgramFiles"),
      localAppData: join(homeDir, "AppData", "Local"),
      env: {},
      probeTool: (name: string): ToolProbe | null =>
        name === "python" ? { path: globalPy, version: "3.12.2", exitCode: 0 } : null,
    };

    const numpyOnlyVenv = runMachineCheck({
      ...baseOpts,
      probePythonModules: (pyPath) =>
        pyPath === globalPy
          ? { numpy: false, PIL: true, scipy: true, librosa: true, soundfile: true, scenedetect: false }
          : { numpy: true, scenedetect: true },
    });
    const numpyItem = numpyOnlyVenv.sections.core.find((i) => i.id === "python-modules");
    expect(numpyItem?.status).toBe("fail");
    expect(numpyItem?.blocking).toBe(true);
    expect(numpyItem?.detail).toContain("numpy");

    const scenedetectVenv = runMachineCheck({
      ...baseOpts,
      probePythonModules: (pyPath) =>
        pyPath === globalPy
          ? { numpy: true, PIL: true, scipy: true, librosa: true, soundfile: true, scenedetect: false }
          : { scenedetect: true },
    });
    const sceneItem = scenedetectVenv.sections.core.find((i) => i.id === "python-modules");
    expect(sceneItem?.status).toBe("ok");
    expect(sceneItem?.blocking).toBe(false);
  });

  test("secretEnvFileHasKey, extractNonEmptyEnvKeys, and gmnConfigHasKeys reject empty or keyless configs", () => {
    const root = mkTemp("secret-env-");
    const homeDir = join(root, "home");
    const repoRoot = join(root, "repo");
    const vaultRoot = join(root, "vault");
    mkdirSync(repoRoot, { recursive: true });
    mkdirSync(vaultRoot, { recursive: true });

    const emptyOpenRouter = join(homeDir, ".secrets", "openrouter.env");
    const emptyGenvoice = join(homeDir, ".secrets", "genvoice.env");
    const bareTokenFile = join(homeDir, ".secrets", "opencode_zen.env");
    const badGmn = join(homeDir, ".config", "gmn", "config.json");
    const bomGmn = join(root, "gmn-bom.json");
    put(join(repoRoot, ".env.local"), 'SKETCHFAB_API_TOKEN="" # fill later\nELEVENLABS_API_KEY=\'\' # todo\n');
    put(emptyOpenRouter, "\uFEFFexport OPENROUTER_API_KEY=   \n");
    put(emptyGenvoice, "GENVOICE_API_KEY=\n");
    put(bareTokenFile, "\uFEFFzen-valid-token-123\n");
    put(badGmn, JSON.stringify({ theme: "dark" }));
    put(bomGmn, `\uFEFF${JSON.stringify({ keys: ["k-1"] })}`);

    expect(extractNonEmptyEnvKeys('SKETCHFAB_API_TOKEN="" # fill later\n').has("SKETCHFAB_API_TOKEN")).toBe(false);
    expect(extractNonEmptyEnvKeys('SKETCHFAB_API_TOKEN="real-val" # comment\n').has("SKETCHFAB_API_TOKEN")).toBe(true);
    expect(secretEnvFileHasKey(emptyOpenRouter, ["OPENROUTER_API_KEY"])).toBe(false);
    expect(secretEnvFileHasKey(emptyGenvoice, ["GENVOICE_API_KEY"])).toBe(false);
    expect(secretEnvFileHasKey(bareTokenFile, ["OPENCODE_API_KEY"])).toBe(true);
    expect(gmnConfigHasKeys(badGmn)).toBe(false);
    expect(gmnConfigHasKeys(bomGmn)).toBe(true);

    const report = runMachineCheck({
      repoRoot,
      vaultRoot,
      externalRoot: vaultRoot,
      homeDir,
      platform: "win32",
      programFiles: join(root, "ProgramFiles"),
      localAppData: join(homeDir, "AppData", "Local"),
      env: {},
      probeTool: () => null,
      probePythonModules: () => ({}),
    });
    const keys = new Map(report.sections.accountsAndKeys.map((k) => [k.id, k]));
    expect(keys.get("SKETCHFAB_API_TOKEN")?.configured).toBe(false);
    expect(keys.get("ELEVENLABS_API_KEY")?.configured).toBe(false);
    expect(keys.get("GEMINI_API_KEY")?.configured).toBe(false);
    expect(keys.get("OPENROUTER_API_KEY")?.configured).toBe(false);
    expect(keys.get("GENVOICE_API_KEY")?.configured).toBe(false);
    expect(keys.get("OPENCODE_API_KEY")?.configured).toBe(true);
  });

  test("env.CHROME satisfies chrome-headless-shell while keeping desktop google-chrome as warn", () => {
    const root = mkTemp("chrome-env-split-");
    const fakeRenderChrome = join(root, "headless-chrome.exe");
    put(fakeRenderChrome, "stub");

    const report = runMachineCheck({
      repoRoot: join(root, "repo"),
      vaultRoot: join(root, "vault"),
      externalRoot: join(root, "vault"),
      homeDir: join(root, "home"),
      platform: "win32",
      programFiles: join(root, "ProgramFiles"),
      localAppData: join(root, "home", "AppData", "Local"),
      env: { CHROME: fakeRenderChrome },
      probeTool: () => null,
      probePythonModules: () => ({}),
    });

    const headlessItem = report.sections.core.find((i) => i.id === "chrome-headless-shell");
    const desktopItem = report.sections.realFilm.find((i) => i.id === "google-chrome");
    expect(headlessItem?.status).toBe("ok");
    expect(headlessItem?.blocking).toBe(false);
    expect(headlessItem?.path).toBe(fakeRenderChrome);
    expect(desktopItem?.status).toBe("warn");
    expect(desktopItem?.path).toBeNull();
    expect(desktopItem?.humanAction).toContain("Install Google Chrome");
  });

  test("a git worktree reports the main checkout's headless shell, which the render takes", () => {
    const root = mkTemp("chrome-worktree-");
    const main = join(root, "main");
    const tree = join(root, "tree");
    const shell = join(main, "vault/tools/chrome-headless-shell/chrome-headless-shell.exe");
    put(shell, "stub");
    put(join(tree, ".git"), `gitdir: ${join(main, ".git/worktrees/tree")}\n`);

    const report = runMachineCheck({
      repoRoot: tree,
      vaultRoot: join(tree, "vault"),
      externalRoot: join(tree, "vault"),
      homeDir: join(root, "home"),
      platform: "win32",
      programFiles: join(root, "ProgramFiles"),
      localAppData: join(root, "home", "AppData", "Local"),
      env: {},
      probeTool: () => null,
      probePythonModules: () => ({}),
    });

    const item = report.sections.core.find((i) => i.id === "chrome-headless-shell");
    expect(item?.status).toBe("ok");
    expect(resolve(item?.path ?? "")).toBe(resolve(shell));
  });

  test("python check rejects 3.10.12 and forward-slash WindowsApps stubs", () => {
    const root = mkTemp("python-ver-stub-");
    const stubPath = "C:/Users/x/AppData/Local/Microsoft/WindowsApps/python.exe";
    expect(isWindowsAppsStub(stubPath, "win32")).toBe(true);

    const checkWithPython = (probe: ToolProbe) =>
      runMachineCheck({
        repoRoot: join(root, "repo"),
        vaultRoot: join(root, "vault"),
        externalRoot: join(root, "vault"),
        homeDir: join(root, "home"),
        platform: "win32",
        programFiles: join(root, "ProgramFiles"),
        localAppData: join(root, "home", "AppData", "Local"),
        env: {},
        probeTool: (name) => (name === "python" ? probe : null),
        probePythonModules: () => ({}),
      }).sections.core.find((i) => i.id === "python");

    const oldPy = checkWithPython({ path: "C:/Python310/python.exe", version: "3.10.12", exitCode: 0 });
    expect(oldPy?.status).toBe("fail");
    expect(oldPy?.blocking).toBe(true);
    expect(oldPy?.detail).toContain("older than 3.11");

    const stubPy = checkWithPython({ path: stubPath, version: "3.12.0", exitCode: 0 });
    expect(stubPy?.status).toBe("fail");
    expect(stubPy?.blocking).toBe(true);
    expect(stubPy?.detail).toContain("WindowsApps Store stub");
  });

  test("setup_check CLI enforces --profile and emits valid --json", () => {
    const checkScript = join(REPO_ROOT, "scripts", "setup_check.ts");
    const runCheck = (args: string[]) =>
      spawnSync(process.execPath, [checkScript, ...args], { cwd: REPO_ROOT, encoding: "utf8", timeout: 45_000 });

    expect(runCheck(["--profile", "bogus"]).status).toBe(2);
    const help = runCheck(["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("--profile");

    const live = runCheck(["--json"]);
    expect([0, 1]).toContain(live.status ?? -1);
    const parsed = JSON.parse(live.stdout) as { ok: boolean; profile: string; summary: { blocking: number } };
    expect(parsed.profile).toBe("real-film");
    expect(parsed.ok).toBe(live.status === 0);
    expect(parsed.summary.blocking === 0).toBe(parsed.ok);
  }, 60_000);

  test("setup.mjs CLI rejects invalid --profile and conflicting archive flags", () => {
    const setupScript = join(REPO_ROOT, "scripts", "setup.mjs");
    const runSetup = (args: string[]) =>
      spawnSync(process.execPath, [setupScript, ...args], { cwd: REPO_ROOT, encoding: "utf8", timeout: 15_000 });

    expect(runSetup(["--profile", "bogus"]).status).toBe(2);

    const realConflict = runSetup(["--profile", "real-film", "--vault-zip", "x.zip"]);
    expect(realConflict.status).toBe(2);
    expect(realConflict.stderr).toContain("--real-zip");

    const mcConflict = runSetup(["--profile", "minecraft", "--real-zip", "x.zip"]);
    expect(mcConflict.status).toBe(2);
    expect(mcConflict.stderr).toContain("--profile real-film");

    const bareRealZip = runSetup(["--real-zip", "x.zip"]);
    expect(bareRealZip.status).toBe(2);
    expect(bareRealZip.stderr).toMatch(/--profile real-film/);
  }, 30_000);

  test("real-asset login CLI prints help and rejects unknown provider", () => {
    const realAssetScript = join(REPO_ROOT, "scripts", "real-asset.ts");
    const loginHelp = spawnSync(
      process.execPath,
      [realAssetScript, "login", "--help"],
      { cwd: REPO_ROOT, encoding: "utf8", timeout: 15_000 },
    );
    expect(loginHelp.status).toBe(0);
    expect(loginHelp.stdout).toContain("login");

    const loginBogus = spawnSync(
      process.execPath,
      [realAssetScript, "login", "bogus"],
      { cwd: REPO_ROOT, encoding: "utf8", timeout: 15_000 },
    );
    expect(loginBogus.status).toBe(2);
  }, 30_000);

  test("CLI_COMMANDS exposes --real-zip on setup only and not on setup:vault", () => {
    const setupCmd = CLI_COMMANDS.find((c) => c.id === "setup");
    const vaultCmd = CLI_COMMANDS.find((c) => c.id === "setup:vault");
    expect(setupCmd?.flags?.some((f) => f.key === "--real-zip")).toBe(true);
    expect(vaultCmd?.flags?.some((f) => f.key === "--real-zip")).toBe(false);
  });
});

describe("portable paths & new_film template filtering", () => {
  test("resolveExternalRoot honors MC_VAULT_EXTERNAL and falls back when drive is missing", () => {
    const localVault = join(REPO_ROOT, "vault");
    expect(resolveExternalRoot({ externalRoot: "Z:/mc_vault" }, { MC_VAULT_EXTERNAL: "D:/custom_ext" }, localVault, () => false)).toBe(resolve(REPO_ROOT, "D:/custom_ext"));
    expect(resolveExternalRoot({ externalRoot: "Z:/mc_vault" }, {}, localVault, () => false)).toBe(join(localVault, "external"));
    expect(resolveExternalRoot({ externalRoot: "Z:/mc_vault" }, {}, localVault, (p) => p.toUpperCase().startsWith("Z:"))).toBe(resolve(REPO_ROOT, "Z:/mc_vault"));
  });

  test("defaultBlender honors BLENDER env and selects highest version >= 4.2", () => {
    const root = mkTemp("blender-scan-");
    const prog = join(root, "Program Files");
    put(join(prog, "Blender Foundation", "Blender 3.6", "blender.exe"), "");
    put(join(prog, "Blender Foundation", "Blender 4.2", "blender.exe"), "");
    put(join(prog, "Blender Foundation", "Blender 5.1", "blender.exe"), "");

    expect(defaultBlender({ env: { BLENDER: "X:/custom/blender.exe" }, which: () => null })).toBe("X:/custom/blender.exe");
    expect(defaultBlender({ env: {}, platform: "win32", which: () => null, programFiles: prog })).toBe(
      join(prog, "Blender Foundation", "Blender 5.1", "blender.exe"),
    );

    const oldOnly = mkTemp("blender-old-");
    put(join(oldOnly, "Blender Foundation", "Blender 3.6", "blender.exe"), "");
    expect(defaultBlender({ env: {}, platform: "win32", which: () => null, programFiles: oldOnly })).toBe(
      "C:/Program Files/Blender Foundation/Blender 4.2/blender.exe",
    );
  });

  test("new_film skips .studio directory when copying real-film template", () => {
    const root = mkTemp("new-film-studio-skip-");
    for (const rel of [
      "scripts/new_film.ts",
      "scripts/link.ts",
      "scripts/vault.mjs",
      "packages/live-studio/init.mjs",
      "packages/live-studio/render/target.ts",
      "packages/mc-assets/src/catalog.ts",
      "packages/mc-assets/src/picks-manifest.ts",
    ]) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      cpSync(join(REPO_ROOT, rel), join(root, rel));
    }
    cpSync(join(REPO_ROOT, "packages/live-studio/src"), join(root, "packages/live-studio/src"), { recursive: true });
    cpSync(join(REPO_ROOT, "packages/live-studio/demo"), join(root, "packages/live-studio/demo"), { recursive: true });
    symlinkSync(
      join(REPO_ROOT, "packages/live-studio/node_modules"),
      join(root, "packages/live-studio/node_modules"),
      process.platform === "win32" ? "junction" : "dir",
    );
    put(join(root, "package.json"), JSON.stringify({ name: "fixture-root", private: true, workspaces: ["packages/*", "films/*"] }));
    put(join(root, "packages/live-studio/package.json"), JSON.stringify({ name: "live-studio", type: "module" }));
    put(join(root, "vault.json"), JSON.stringify({ root: "./vault", requiredDirectories: [], film_links: {} }));
    mkdirSync(join(root, "films"), { recursive: true });

    put(
      join(root, "templates/real-film/package.json"),
      JSON.stringify({
        name: "__NAME__",
        type: "module",
        dependencies: { "live-studio": "workspace:*" },
        scripts: { studio: "bun node_modules/live-studio/src/live.mjs __PORT__" },
      }),
    );
    for (const rel of ["src/scene.ts", "src/edit.ts", "src/world.ts", "sound.py", ".gitignore"]) {
      put(join(root, "templates/real-film", rel), "");
    }
    put(join(root, "templates/real-film/src/edit.json"), "{}");
    put(join(root, "templates/real-film/.studio/history.sqlite"), "sqlite-stale");

    const res = spawnSync(
      process.execPath,
      [join(root, "scripts/new_film.ts"), "fresh-real", "47988", "--template", "real-film"],
      { cwd: root, encoding: "utf8", timeout: 25_000 },
    );
    expect(res.status, res.stderr).toBe(0);
    expect(existsSync(join(root, "films/fresh-real/src/world.ts"))).toBe(true);
    expect(existsSync(join(root, "films/fresh-real/.studio"))).toBe(false);

    const generatedPkg = JSON.parse(
      readFileSync(join(root, "films/fresh-real/package.json"), "utf8"),
    ) as { scripts: Record<string, string> };
    expect(generatedPkg.scripts["setup"]).toContain("wrong-place.mjs");
    for (const dualCwd of ["shader", "find", "real-asset", "real-cast"]) {
      expect(generatedPkg.scripts[dualCwd]).toBeUndefined();
    }
  }, 30_000);
});
