import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync, type ChildProcess, type spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";


import { buildLoadEvalChromeArgs, createLoadEvalProfile } from "../evals/load/profile.ts";
import { BrowserBlocked, closeActiveBrowsers, openLoggedInTab } from "../real-asset/browser.ts";
import { CHROME_HYGIENE_ARGV } from "../webview-profile.ts";
import { MC } from "./mc";

const ROOT = resolve(import.meta.dir, "../..");
const SCRIPTS_DIR = resolve(import.meta.dir, "..");
const PYTHON = Bun.which("python") ?? Bun.which("python3") ?? "python";

const temps: string[] = [];
const makeTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

afterEach(async () => {
  await closeActiveBrowsers().catch(() => undefined);
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("wave11 scripts fixes", () => {
  test("real-cast without a Blender names the one it looked for and leaves no person behind", () => {
    const dir = makeTemp("w11-cast-");
    const film = join(dir, "film");
    mkdirSync(join(film, "src"), { recursive: true });
    writeFileSync(join(film, "src/scene.ts"), "export {};\n");
    writeFileSync(join(film, "package.json"), JSON.stringify({ "live-studio": {} }));

    const recipePath = join(dir, "recipe.json");
    writeFileSync(
      recipePath,
      JSON.stringify({
        tester: {
          who: "test actor",
          skin: "young_caucasian_female/young_caucasian_female.mhmat",
          assets: [],
        },
      }),
    );

    const cliRun = spawnSync(MC, ["real-cast", "--recipe", recipePath, "--film", film],
      {
        cwd: ROOT,
        env: { ...process.env, BLENDER: join(dir, "missing-blender.exe") },
        encoding: "utf8",
        timeout: 30_000,
      },
    );
    expect(cliRun.status).toBe(1);
    expect(cliRun.stderr).toContain("no Blender at");
    const crashed = spawnSync(MC, ["real-cast", "--recipe", recipePath, "--film", film], {
      cwd: ROOT,
      env: { ...process.env, BLENDER: Bun.which("hostname")!, MPFB_DATA: "", APPDATA: join(dir, "appdata") },
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(crashed.status).toBe(1);
    expect(crashed.stderr).toContain("Blender failed");
    expect(readdirSync(join(film, "assets/public/cast"))).toEqual([]);
  });

  test("real-asset/browser.ts handles detached spawn error event cleanly and releases lock", async () => {
    const dir = makeTemp("w11-browser-err-");
    const fakeChrome = join(dir, "chrome.exe");
    writeFileSync(fakeChrome, "");
    const profileDir = join(dir, "profile");

    let caught: unknown;
    try {
      await openLoggedInTab("https://example.test", {
        chrome: fakeChrome,
        port: 59992,
        profileDir,
        spawnImpl: (() => {
          const child = Object.assign(new EventEmitter(), {
            pid: undefined,
            exitCode: null as number | null,
            unref() {
              return child;
            },
            kill() {
              return true;
            },
          }) as unknown as ChildProcess;
          queueMicrotask(() => {
            child.emit("error", Object.assign(new Error("spawn EACCES"), { code: "EACCES" }));
          });
          return child;
        }) as unknown as typeof spawn,
        fetchImpl: (() => Promise.resolve(new Response("down", { status: 503 }))) as typeof fetch,
        upPollAttempts: 3,
        pollIntervalMs: 10,
        shutdownTimeoutMs: 10,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(BrowserBlocked);
    expect((caught as Error).message).toContain("failed to start Chrome");
    expect((caught as Error).message).toContain("EACCES");
    expect(existsSync(`${profileDir}.launch.lock`)).toBe(false);
  });

  test("compute_mc_peaks.py unlinks its .tmp when the file cannot be replaced", () => {
    const dir = makeTemp("w11-py-atomic-");
    const py = `
import json, os, sys
from pathlib import Path

sys.path.insert(0, ${JSON.stringify(SCRIPTS_DIR)})
import compute_mc_peaks

root = Path(${JSON.stringify(dir)})
compute_mc_peaks.time.sleep = lambda _s: None

orig_os_replace = os.replace
def fail_os_replace(src, dst):
    raise PermissionError(13, "locked")

compute_mc_peaks.os.replace = fail_os_replace
peaks_failed = False
try:
    compute_mc_peaks.write_atomic(root / "peaks.json", {"a": 1})
except PermissionError:
    peaks_failed = True
finally:
    compute_mc_peaks.os.replace = orig_os_replace

leftovers = sorted(p.name for p in root.glob("*.tmp"))
print(json.dumps({
    "peaks_failed": peaks_failed,
    "leftovers": leftovers,
}))
`;
    const res = spawnSync(PYTHON, ["-B", "-c", py], { encoding: "utf8", timeout: 10_000 });
    expect(res.status, res.stderr).toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      peaks_failed: boolean;
      leftovers: string[];
    };
    expect(parsed.peaks_failed).toBe(true);
    expect(parsed.leftovers).toEqual([]);
  });

  test("evals/load/profile.ts creates PID-tagged dirs, sweeps dead-PID/aged legacy dirs, and adds CHROME_HYGIENE_ARGV", () => {
    const root = makeTemp("w11-load-prof-");
    const nowMs = 2_000_000_000;
    const deadDir = join(root, "load_eval_999991_dead");
    const liveDir = join(root, "load_eval_999992_live");
    const staleLegacy = join(root, "load_eval_oldlegacy");
    const freshLegacy = join(root, "load_eval_freshlegacy");
    const unrelated = join(root, "other_999991_keep");

    for (const d of [deadDir, liveDir, staleLegacy, freshLegacy, unrelated]) {
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, "lock"), "1");
    }
    const staleDate = new Date(nowMs - 20 * 60 * 1000);
    utimesSync(staleLegacy, staleDate, staleDate);
    const freshDate = new Date(nowMs - 2 * 60 * 1000);
    utimesSync(freshLegacy, freshDate, freshDate);

    const created = createLoadEvalProfile({
      tempDir: root,
      pid: 999992,
      isAlive: (pid) => pid === 999992,
      now: () => nowMs,
    });

    expect(existsSync(created)).toBe(true);
    expect(created).toContain("load_eval_999992_");
    expect(existsSync(deadDir)).toBe(false);
    expect(existsSync(staleLegacy)).toBe(false);
    expect(existsSync(liveDir)).toBe(true);
    expect(existsSync(freshLegacy)).toBe(true);
    expect(existsSync(unrelated)).toBe(true);

    const argv = buildLoadEvalChromeArgs(created);
    expect(CHROME_HYGIENE_ARGV.every((flag) => argv.includes(flag))).toBe(true);
    expect(argv).toContain(`--user-data-dir=${created}`);
  });
});
