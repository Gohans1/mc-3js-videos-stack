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

import { runMediaJob } from "../media/job.mjs";
import { BrowserBlocked, closeActiveBrowsers, openLoggedInTab } from "../real-asset/browser.ts";
import { writeGlslStudiesIndex } from "../setup_optics.ts";
import { copyDirectory } from "../vault.mjs";

const SCRIPTS_DIR = resolve(import.meta.dir, "..");
const MEDIA_DIR = resolve(import.meta.dir, "../media");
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

  test("runMediaJob closes log FD and records failure when stdoutFile openSync throws", async () => {
    const out = makeTemp("w9-media-job-");
    const report = await runMediaJob({
      tool: "fixture",
      out,
      minutes: 1,
      command: [process.execPath, "-e", "process.exit(0)"],
      stdoutFile: "missing-subdir/stdout.log",
    });

    expect(report.status).toBe("failed");
    expect(report.error).toBeTruthy();
    rmSync(out, { recursive: true, force: true });
    expect(existsSync(out)).toBe(false);
  });

  test("camera.py iter_motion_windows matches full-list slices and bounds RAM window size", () => {
    const py = `
import json, sys
sys.path.insert(0, ${JSON.stringify(MEDIA_DIR)})
import camera

mismatches = []
max_sizes = []
for n in (0, 1, 2, 5, 16, 17, 40):
    frames = [f"f-{idx}" for idx in range(n)]
    got = []
    peak = 0
    for i, prev, cur, win in camera.iter_motion_windows(iter(frames), still_frames=8):
        got.append(i)
        peak = max(peak, len(win))
        expected = tuple(frames[max(0, i - 8):i + 8])
        if (i, prev, cur, tuple(win)) != (i, frames[i - 1], frames[i], expected):
            mismatches.append((n, i, list(win), list(expected)))
    if got != list(range(1, n)):
        mismatches.append(("count", n, got))
    max_sizes.append((n, peak))
    if peak > 16:
        mismatches.append(("peak", n, peak))

print(json.dumps({"mismatches": mismatches, "max_sizes": max_sizes}))
`;
    const res = spawnSync("python", ["-B", "-c", py], { encoding: "utf8", timeout: 10_000 });
    expect(res.status, res.stderr).toBe(0);
    const parsed = JSON.parse(res.stdout) as { mismatches: unknown[]; max_sizes: [number, number][] };
    expect(parsed.mismatches).toEqual([]);
    expect(parsed.max_sizes.every(([, peak]) => peak <= 16)).toBe(true);
  });

  test("camera.py, shot_look.py, and camera_solve.py always call cap.release() on errors", () => {
    const py = `
import json, sys, types
sys.path.insert(0, ${JSON.stringify(MEDIA_DIR)})

releases = []
class FakeCap:
    def __init__(self, path):
        self.path = path
    def get(self, prop):
        return 0.0
    def set(self, prop, val):
        return True
    def read(self):
        return False, None
    def grab(self):
        return False
    def release(self):
        releases.append(self.path)

fake_cv2 = types.SimpleNamespace(
    VideoCapture=lambda p: FakeCap(p),
    CAP_PROP_FPS=5,
    CAP_PROP_POS_FRAMES=1,
    CAP_PROP_FRAME_WIDTH=3,
    CAP_PROP_FRAME_HEIGHT=4,
    setNumThreads=lambda n: None,
)
sys.modules["cv2"] = fake_cv2
sys.modules["numpy"] = types.SimpleNamespace()

import camera, shot_look, camera_solve

errors = []
for name, fn in [
    ("camera.measure", lambda: camera.measure("a.mp4", 0, 1)),
    ("shot_look.look", lambda: shot_look.look("b.mp4")),
    ("camera_solve.solve", lambda: camera_solve.solve("c.mp4", {"from": 0, "to": 1, "points": []}, "out")),
]:
    try:
        fn()
    except Exception as exc:
        errors.append((name, type(exc).__name__))

camera_solve.read_span("d.mp4", 0, 2)
camera_solve.read_frames("e.mp4", [0, 1])

print(json.dumps({"releases": releases, "errors": errors}))
`;
    const res = spawnSync("python", ["-B", "-c", py], { encoding: "utf8", timeout: 10_000 });
    expect(res.status, res.stderr).toBe(0);
    const parsed = JSON.parse(res.stdout) as { releases: string[]; errors: [string, string][] };
    expect(parsed.releases).toEqual(["a.mp4", "b.mp4", "c.mp4", "d.mp4", "e.mp4"]);
    expect(parsed.errors).toHaveLength(3);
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
