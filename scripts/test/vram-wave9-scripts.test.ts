import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync, type ChildProcess, type spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { BrowserBlocked, closeActiveBrowsers, openLoggedInTab } from "../real-asset/browser.ts";
import { writeGlslStudiesIndex } from "../setup_optics.ts";
import { copyDirectory } from "../vault.mjs";

const SCRIPTS_DIR = resolve(import.meta.dir, "..");
const REVIEW_DIR = resolve(import.meta.dir, "../review");

const temps: string[] = [];
const makeTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

const makeFakeChild = (pid: number): ChildProcess => {
  const child = Object.assign(new EventEmitter(), {
    pid,
    exitCode: null as number | null,
    unref() {
      return child;
    },
    kill() {
      return true;
    },
  });
  return child as unknown as ChildProcess;
};

afterEach(async () => {
  await closeActiveBrowsers().catch(() => undefined);
  while (temps.length) {
    const dir = temps.pop();
    if (!dir) continue;
    try {
      chmodSync(dir, 0o777);
    } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("wave9 scripts hardening", () => {
  test("openLoggedInTab terminates spawned Chrome when startup port poll times out", async () => {
    const dir = makeTemp("w9-browser-");
    const fakeChrome = join(dir, "fake-chrome.exe");
    writeFileSync(fakeChrome, "");
    const killed: number[] = [];

    let caught: unknown;
    try {
      await openLoggedInTab("https://example.test", {
        chrome: fakeChrome,
        port: 59991,
        profileDir: join(dir, "profile"),
        spawnImpl: (() => makeFakeChild(9107)) as unknown as typeof spawn,
        fetchImpl: (() => Promise.resolve(new Response("down", { status: 503 }))) as typeof fetch,
        killTreeImpl: (pid) => {
          killed.push(pid);
        },
        upPollAttempts: 1,
        pollIntervalMs: 1,
        shutdownTimeoutMs: 10,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(BrowserBlocked);
    expect(killed).toEqual([9107]);
  });

  test("sheet_view.py terminates child ffmpeg/ffprobe promptly on early abort", () => {
    const py = `
import json, subprocess, sys, time
sys.path.insert(0, ${JSON.stringify(SCRIPTS_DIR)})
sys.path.insert(0, ${JSON.stringify(REVIEW_DIR)})
import sheet_view

spawned_pids = []
real_popen = subprocess.Popen

def fake_popen(argv, **kwargs):
    cmd = argv[0] if argv else ""
    if cmd in ("ffmpeg", "ffprobe"):
        code = (
            "import sys, time; "
            "sys.stderr.write('config in time_base: 1/30\\\\n'); sys.stderr.flush(); "
            "sys.stdout.write('1,2\\\\n'); sys.stdout.flush(); "
            "time.sleep(20)"
        )
        p = real_popen([sys.executable, "-u", "-c", code], **kwargs)
        spawned_pids.append(p)
        return p
    return real_popen(argv, **kwargs)

subprocess.Popen = fake_popen

t0 = time.monotonic()
gen = sheet_view.stream_ffprobe_csv(["ffprobe", "x"], label="ffprobe", timeout=30)
first_row = next(gen)
gen.close()
t_csv = time.monotonic() - t0

def trigger_abort():
    real_re_search = sheet_view.re.search
    def boom(pattern, string, *a, **kw):
        if "pts" in pattern:
            raise RuntimeError("early abort")
        return real_re_search(pattern, string, *a, **kw)
    sheet_view.re.search = boom
    try:
        sheet_view.decoded_picture_stamps("fake.mp4", "v:0")
    finally:
        sheet_view.re.search = real_re_search

t1 = time.monotonic()
aborted = False
try:
    trigger_abort()
except RuntimeError:
    aborted = True
t_stamps = time.monotonic() - t1

rcs = [p.poll() for p in spawned_pids]
print(json.dumps({
    "first_row": first_row,
    "aborted": aborted,
    "t_csv": t_csv,
    "t_stamps": t_stamps,
    "all_exited": all(rc is not None for rc in rcs),
}))
`;
    const res = spawnSync("python", ["-B", "-c", py], { encoding: "utf8", timeout: 10_000 });
    expect(res.status, res.stderr).toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      first_row: string[];
      aborted: boolean;
      t_csv: number;
      t_stamps: number;
      all_exited: boolean;
    };
    expect(parsed.first_row).toEqual(["1", "2"]);
    expect(parsed.aborted).toBe(true);
    expect(parsed.t_csv).toBeLessThan(3);
    expect(parsed.t_stamps).toBeLessThan(3);
    expect(parsed.all_exited).toBe(true);
  });

  test("setup_optics and vault.mjs unlink .part staging files when rename fails", () => {
    const dir = makeTemp("w9-part-cleanup-");
    const studiesDir = join(dir, "studies");
    mkdirSync(join(studiesDir, "index.json"), { recursive: true });
    writeFileSync(join(studiesDir, "index.json", "keep"), "x");

    expect(() => writeGlslStudiesIndex(studiesDir)).toThrow();
    const leftoverOptics = readdirSync(studiesDir).filter((f) => f.endsWith(".part"));
    expect(leftoverOptics).toEqual([]);

    const src = join(dir, "src");
    const dst = join(dir, "dst");
    mkdirSync(src, { recursive: true });
    mkdirSync(dst, { recursive: true });
    writeFileSync(join(src, "asset.bin"), "payload");
    const oldHash = createHash("sha256").update("old").digest("hex");
    writeFileSync(join(dst, ".vault-copy.json"), JSON.stringify({ "asset.bin": oldHash }));
    const targetFile = join(dst, "asset.bin");
    writeFileSync(targetFile, "old");
    chmodSync(targetFile, 0o444);

    let copyFailed = false;
    try {
      copyDirectory(dst, src);
    } catch {
      copyFailed = true;
    }
    chmodSync(targetFile, 0o666);
    expect(copyFailed).toBe(true);
    const leftoverVault = readdirSync(dst).filter((f) => f.endsWith(".part"));
    expect(leftoverVault).toEqual([]);
  });

  test("defaultBuildRocketbox passes bounded timeout and >=16MB maxBuffer to spawnSync", async () => {
    const packMod = (await import("../real-asset/pack.ts")) as {
      defaultBuildRocketbox?: (name: string, film: string, spawnFn?: typeof spawnSync) => void;
    };
    expect(typeof packMod.defaultBuildRocketbox).toBe("function");
    let seenOpts: Record<string, unknown> | undefined;
    const fakeSpawnSync = ((_cmd: string, _args: string[], opts: Record<string, unknown>) => {
      seenOpts = opts;
      return { status: 0, stdout: "", stderr: "" };
    }) as unknown as typeof spawnSync;

    packMod.defaultBuildRocketbox!("hero", "films/demo", fakeSpawnSync);

    expect(typeof seenOpts?.timeout).toBe("number");
    expect(seenOpts?.timeout as number).toBeGreaterThan(0);
    expect(typeof seenOpts?.maxBuffer).toBe("number");
    expect(seenOpts?.maxBuffer as number).toBeGreaterThanOrEqual(16 * 1024 * 1024);
  });

  test("find.ts runCatalog enforces bounded timeout and kills stalled child process", async () => {
    const { runCatalog } = await import("../find.ts");
    const { spawn: realSpawn } = await import("node:child_process");
    let spawnedPid: number | undefined;
    const fakeSpawn = (() => {
      const child = realSpawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      spawnedPid = child.pid;
      return child;
    }) as unknown as typeof spawn;

    await expect(runCatalog(["--jev", "walk"], { timeoutMs: 80, spawnImpl: fakeSpawn })).rejects.toThrow(
      /timed out/i,
    );
    expect(spawnedPid).toBeGreaterThan(0);
  });
});
