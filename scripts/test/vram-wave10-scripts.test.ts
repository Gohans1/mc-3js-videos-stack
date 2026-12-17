import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync, type spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { once } from "../evals/find/run.ts";
import { runMediaJob } from "../media/job.mjs";
import { facePreview } from "../search/face-preview.ts";
import {
  createWebViewProfile,
  flushPendingProfileRemovals,
  getPendingProfileRemovals,
  removeProfileDir,
} from "../webview-profile.ts";

const SCRIPTS_DIR = resolve(import.meta.dir, "..");
const VOICE_DIR = resolve(SCRIPTS_DIR, "voice");
const MEDIA_DIR = resolve(SCRIPTS_DIR, "media");
const PYTHON = Bun.which("python") ?? Bun.which("python3") ?? "python";

const temps: string[] = [];
const makeTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("wave10 scripts fixes", () => {
  test("removeProfileDir retains cached profile and exit queue while locked, then forgets after removal", () => {
    const root = makeTemp("w10-wv-");
    const profOpts = { tempDir: root, pid: 81001, isAlive: (pid: number) => pid === 81001 };
    const first = createWebViewProfile("w10-prof", profOpts);
    expect(existsSync(first)).toBe(true);

    let attempts = 0;
    const sleeps: number[] = [];
    const failed = removeProfileDir(first, (ms) => sleeps.push(ms), () => {
      attempts += 1;
      throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    });
    expect(failed).toBe(false);
    expect(attempts).toBe(10);
    expect(sleeps.reduce((a, b) => a + b, 0)).toBe(1760);
    expect(getPendingProfileRemovals()).toContain(first);
    expect(createWebViewProfile("w10-prof", profOpts)).toBe(first);

    flushPendingProfileRemovals();
    expect(existsSync(first)).toBe(false);
    expect(getPendingProfileRemovals()).not.toContain(first);

    const next = createWebViewProfile("w10-prof", profOpts);
    expect(next).not.toBe(first);
    expect(removeProfileDir(next)).toBe(true);
  });

  test("webview-profile exit hook cleans failed profile removal when lock releases before process exit", () => {
    const root = makeTemp("w10-wv-exit-");
    const modUrl = new URL("../webview-profile.ts", import.meta.url).href;
    const code = `
      import { existsSync } from "node:fs";
      import { createWebViewProfile, removeProfileDir } from ${JSON.stringify(modUrl)};
      const dir = createWebViewProfile("w10-exit", { tempDir: ${JSON.stringify(root)}, pid: 82001, isAlive: () => true });
      const ok = removeProfileDir(dir, () => {}, () => { throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); });
      console.log(JSON.stringify({ dir, ok, stillThere: existsSync(dir) }));
    `;
    const run = spawnSync(process.execPath, ["-e", code], { encoding: "utf8", timeout: 10_000 });
    expect(run.status, run.stderr).toBe(0);
    const parsed = JSON.parse(run.stdout.trim()) as { dir: string; ok: boolean; stillThere: boolean };
    expect(parsed.ok).toBe(false);
    expect(parsed.stillThere).toBe(true);
    expect(existsSync(parsed.dir)).toBe(false);
  });

  test("tighten.py and words.py pass -nostdin and bounded timeout to ffmpeg", () => {
    const py = `
import json, subprocess, sys
sys.path.insert(0, ${JSON.stringify(VOICE_DIR)})
import tighten, words

calls = []
def fake_run(cmd, **kwargs):
    calls.append((cmd, kwargs.get("timeout")))
    if kwargs.get("timeout") == 0.25:
        raise subprocess.TimeoutExpired(cmd, 0.25)
    return subprocess.CompletedProcess(cmd, 0, stdout=b"\\x00\\x00\\x80\\x3f", stderr=b"")

subprocess.run = fake_run
import numpy as np
tighten.os.environ["VOICE_FFMPEG_TIMEOUT_S"] = "inf"
words.os.environ["VOICE_FFMPEG_TIMEOUT_S"] = "nan"
inf_defaults = (tighten._ffmpeg_timeout(), words._ffmpeg_timeout())
tighten.os.environ["VOICE_FFMPEG_TIMEOUT_S"] = "15"
words.os.environ["VOICE_FFMPEG_TIMEOUT_S"] = "15"
arr1 = tighten.load("fake.wav")
arr2 = words._load_audio(np, "fake.wav")

words_timed_out = False
words.os.environ["VOICE_FFMPEG_TIMEOUT_S"] = "0.25"
try:
    words._load_audio(np, "slow.wav")
except subprocess.TimeoutExpired:
    words_timed_out = True

tighten_exit = None
tighten.os.environ["VOICE_FFMPEG_TIMEOUT_S"] = "0.25"
try:
    tighten.load("slow.wav")
except SystemExit as exc:
    tighten_exit = exc.code

print(json.dumps({
    "calls": calls,
    "len1": len(arr1),
    "len2": len(arr2),
    "words_timed_out": words_timed_out,
    "tighten_exit": tighten_exit,
    "inf_defaults": list(inf_defaults),
}))
`;
    const run = spawnSync(PYTHON, ["-B", "-c", py], { encoding: "utf8", timeout: 10_000 });
    expect(run.status, run.stderr).toBe(0);
    const parsed = JSON.parse(run.stdout) as {
      calls: [string[], number][];
      len1: number;
      len2: number;
      words_timed_out: boolean;
      tighten_exit: number;
      inf_defaults: number[];
    };
    expect(parsed.inf_defaults).toEqual([120, 120]);
    expect(parsed.calls[0]![0]).toContain("-nostdin");
    expect(parsed.calls[0]![1]).toBe(15);
    expect(parsed.calls[1]![0]).toContain("-nostdin");
    expect(parsed.calls[1]![1]).toBe(15);
    expect(parsed.len1).toBe(1);
    expect(parsed.len2).toBe(1);
    expect(parsed.words_timed_out).toBe(true);
    expect(parsed.tighten_exit).toBe(2);
  });

  test("facePreview kills Chrome process tree and deletes gohans-face-* folder on failures, keeping faces.png on success", async () => {
    const dir = makeTemp("w10-face-");
    const fakeChrome = join(dir, "chrome.exe");
    writeFileSync(fakeChrome, "");

    const before = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith("gohans-face-")));

    const okBuild = (async () => ({
      success: true,
      outputs: [{ text: async () => "console.log(1);" }],
      logs: [],
    })) as never;
    const newFaceDirs = () =>
      readdirSync(tmpdir()).filter((n) => n.startsWith("gohans-face-") && !before.has(n));

    const bundleFail = await facePreview([{ name: "smile", type: "pose" }] as never[], fakeChrome, {
      buildImpl: (async () => ({ success: false, outputs: [], logs: [] })) as never,
    });
    expect(bundleFail).toContain("could not bundle");
    expect(newFaceDirs()).toEqual([]);

    const attached: number[] = [];
    const killed: number[] = [];
    const profileExistedAtKill: boolean[] = [];
    let currentProfileDir = "";
    const timedOutMsg = await facePreview([{ name: "smile", type: "pose" }] as never[], fakeChrome, {
      timeoutMs: 25,
      buildImpl: okBuild,
      attachKillImpl: (pid) => {
        attached.push(pid);
        return true;
      },
      killTreeImpl: (pid, fallback) => {
        killed.push(pid);
        profileExistedAtKill.push(existsSync(dirname(currentProfileDir)));
        fallback();
      },
      spawnImpl: ((argv) => {
        const userData = (argv as string[]).find((a) => a.startsWith("--user-data-dir=")) ?? "";
        currentProfileDir = userData.slice("--user-data-dir=".length);
        mkdirSync(currentProfileDir, { recursive: true });
        let resolveExited!: (code: number) => void;
        const exited = new Promise<number>((r) => {
          resolveExited = r;
        });
        const proc = {
          pid: 44102,
          exitCode: null as number | null,
          exited,
          kill: () => {
            proc.exitCode = 1;
            resolveExited(1);
          },
        };
        return proc;
      }) as never,
    });
    expect(timedOutMsg).toContain("timed out");
    expect(attached).toEqual([44102]);
    expect(killed).toContain(44102);
    expect(profileExistedAtKill[0]).toBe(true);
    expect(newFaceDirs()).toEqual([]);

    const missingPng = await facePreview([{ name: "smile", type: "pose" }] as never[], fakeChrome, {
      buildImpl: okBuild,
      attachKillImpl: () => true,
      killTreeImpl: (_pid, fallback) => fallback(),
      spawnImpl: ((argv) => {
        const userData = (argv as string[]).find((a) => a.startsWith("--user-data-dir=")) ?? "";
        mkdirSync(userData.slice("--user-data-dir=".length), { recursive: true });
        return { pid: 44103, exitCode: 0, exited: Promise.resolve(0), kill: () => {} };
      }) as never,
    });
    expect(missingPng).toContain("did not capture");
    expect(newFaceDirs()).toEqual([]);

    const okMsg = await facePreview([{ name: "smile", type: "pose" }] as never[], fakeChrome, {
      buildImpl: okBuild,
      attachKillImpl: () => true,
      killTreeImpl: () => {},
      spawnImpl: ((argv) => {
        const argList = argv as string[];
        const userData = argList.find((a) => a.startsWith("--user-data-dir=")) ?? "";
        const shot = argList.find((a) => a.startsWith("--screenshot=")) ?? "";
        mkdirSync(userData.slice("--user-data-dir=".length), { recursive: true });
        writeFileSync(shot.slice("--screenshot=".length), "PNG");
        return { pid: 44104, exitCode: 0, exited: Promise.resolve(0), kill: () => {} };
      }) as never,
    });
    expect(okMsg.startsWith("preview PNG: ")).toBe(true);
    const pngPath = okMsg.slice("preview PNG: ".length);
    const folder = dirname(pngPath);
    temps.push(folder);
    expect(existsSync(pngPath)).toBe(true);
    expect(existsSync(join(folder, "chrome"))).toBe(false);
    expect(existsSync(join(folder, "preview.html"))).toBe(false);
  });

  test("evals/find/run.ts attaches kill-on-exit, kills process tree on timeout, and handles spawn error without hanging", async () => {
    const sampleCase = {
      id: "c1",
      kind: "anim",
      lang: "en",
      style: "cinematic",
      query: "walk",
      accept: "walk",
    };
    const attached: number[] = [];
    const killedTrees: number[] = [];
    let bareKillUsed = false;

    const timeoutRow = await once(sampleCase, "words", {
      timeoutMs: 25,
      loadKillProcessImpl: async () => ({
        attachChildToKillOnExit: (pid) => {
          attached.push(pid);
          return true;
        },
        killProcessTree: (pid, fallback) => {
          killedTrees.push(pid);
          fallback();
        },
      }),
      spawnImpl: (() => {
        const child = Object.assign(new EventEmitter(), {
          pid: 55101,
          stdout: new EventEmitter(),
          stderr: new EventEmitter(),
          kill: () => {
            bareKillUsed = true;
            child.emit("close", null);
            return true;
          },
        });
        return child as unknown as ReturnType<typeof spawn>;
      }) as unknown as typeof spawn,
    });

    expect(attached).toEqual([55101]);
    expect(killedTrees).toEqual([55101]);
    expect(bareKillUsed).toBe(true);
    expect(timeoutRow.err).toContain("timed out");

    const errorRow = await once(sampleCase, "words", {
      timeoutMs: 5000,
      loadKillProcessImpl: async () => ({
        attachChildToKillOnExit: () => true,
        killProcessTree: () => {},
      }),
      spawnImpl: (() => {
        const child = Object.assign(new EventEmitter(), {
          pid: undefined,
          stdout: new EventEmitter(),
          stderr: new EventEmitter(),
          kill: () => true,
        });
        queueMicrotask(() => child.emit("error", new Error("spawn ENOENT")));
        return child as unknown as ReturnType<typeof spawn>;
      }) as unknown as typeof spawn,
    });
    expect(errorRow.err).toContain("spawn ENOENT");
  });

  test("tracking.py _load_tapir_frames streams resize without retaining full-res frames and matches reference", () => {
    const dir = makeTemp("w10-track-");
    const py = `
import json, sys, types
from pathlib import Path
sys.path.insert(0, ${JSON.stringify(MEDIA_DIR)})
import numpy as np

frames_dir = Path(${JSON.stringify(dir)})
y = np.arange(480, dtype=np.int32)[:, None]
x = np.arange(640, dtype=np.int32)[None, :]
for idx in range(3):
    b = np.broadcast_to((x + idx * 7) % 256, (480, 640))
    g = np.broadcast_to((y + idx * 13) % 256, (480, 640))
    r = (x + y) % 256
    bgr = np.stack([b, g, r], axis=2).astype(np.uint8)
    np.save(frames_dir / f"frame-{idx:06d}.png.npy", bgr)

def fake_imread(p): return np.load(p + ".npy")
def fake_cvt_color(img, code): return img[:, :, ::-1].copy()
def fake_resize(img, size):
    w, h = size
    return img[np.ix_(np.linspace(0, img.shape[0] - 1, h).astype(int), np.linspace(0, img.shape[1] - 1, w).astype(int))]

fake_cv2 = types.SimpleNamespace(COLOR_BGR2RGB=4, imread=fake_imread, cvtColor=fake_cvt_color, resize=fake_resize)
import tracking
meta = [{"frame": i, "sourceSecond": i * 0.2, "file": f"frame-{i:06d}.png"} for i in range(3)]
resized, h, w = tracking._load_tapir_frames(fake_cv2, np, frames_dir, meta, 0, [[320.0, 240.0]])
expected_images = [fake_cvt_color(fake_imread(str(frames_dir / row["file"])), 4) for row in meta]
expected_stack = np.stack([fake_resize(f, (256, 256)) for f in expected_images])
bad_bounds = False
try:
    tracking._load_tapir_frames(fake_cv2, np, frames_dir, meta, 0, [[640.0, 10.0]])
except ValueError:
    bad_bounds = True
print(json.dumps({"hw": [h, w], "shape": list(resized.shape), "dtype": str(resized.dtype), "exact": bool(np.array_equal(resized, expected_stack)), "bad_bounds": bad_bounds}))
`;
    const run = spawnSync(PYTHON, ["-B", "-c", py], { encoding: "utf8", timeout: 10_000 });
    expect(run.status, run.stderr).toBe(0);
    const parsed = JSON.parse(run.stdout) as {
      hw: [number, number];
      shape: number[];
      dtype: string;
      exact: boolean;
      bad_bounds: boolean;
    };
    expect(parsed.hw).toEqual([480, 640]);
    expect(parsed.shape).toEqual([3, 256, 256, 3]);
    expect(parsed.dtype).toBe("uint8");
    expect(parsed.exact).toBe(true);
    expect(parsed.bad_bounds).toBe(true);
  });

  test("library.py unlinks .pending PANNs file on replace failure and enforces timeout on foley CLI", () => {
    const dir = makeTemp("w10-lib-");
    const libDir = join(dir, "lib");
    const storageDir = join(dir, "storage");
    const toolHome = join(dir, "home");
    const fakePkg = join(dir, "py");
    mkdirSync(libDir, { recursive: true });
    mkdirSync(join(toolHome, "models/panns"), { recursive: true });
    mkdirSync(join(fakePkg, "foley"), { recursive: true });
    writeFileSync(join(fakePkg, "foley/__init__.py"), "");
    writeFileSync(
      join(fakePkg, "foley/cli.py"),
      "import sys, time\nif 'index' in sys.argv:\n    time.sleep(5)\nprint('{}')\n",
    );

    const cfgPath = join(dir, "foley.toml");
    writeFileSync(
      cfgPath,
      `[library]\nroot = ${JSON.stringify(libDir)}\n[storage]\ndata_dir = ${JSON.stringify(storageDir)}\n[models]\nenabled = true\n`,
    );

    const pannsPayload = Buffer.from("panns-weights");
    const toolsRaw = JSON.parse(readFileSync(join(MEDIA_DIR, "tools.json"), "utf8")) as {
      foley: { assets: Array<{ path: string; sha256: string }> };
    };

    const pannsAssets = toolsRaw.foley.assets.filter((a) => a.path.startsWith("models/panns/"));
    for (const a of pannsAssets) {
      const p = join(toolHome, a.path);
      writeFileSync(p, pannsPayload);
    }

    const outFailPending = join(dir, "out-pending");
    const pyPending = `
import json, sys
from pathlib import Path
sys.path.insert(0, ${JSON.stringify(MEDIA_DIR)})
import library

orig_replace = Path.replace
def fail_replace(self, target):
    if self.suffix == ".pending":
        raise OSError("replace failed")
    return orig_replace(self, target)
Path.replace = fail_replace

panns_hashes = {
    ${pannsAssets
      .map((a) => `${JSON.stringify(a.path)}: ${JSON.stringify(createHash("sha256").update(pannsPayload).digest("hex"))}`)
      .join(", ")}
}
orig_read = Path.read_text
def patched_read(self, *args, **kwargs):
    txt = orig_read(self, *args, **kwargs)
    if self.name == "tools.json":
        data = json.loads(txt)
        for asset in data["foley"]["assets"]:
            if asset["path"] in panns_hashes:
                asset["sha256"] = panns_hashes[asset["path"]]
        return json.dumps(data)
    return txt
Path.read_text = patched_read

sys.argv = ["library.py", "index", "--config", ${JSON.stringify(cfgPath)}, "--out", ${JSON.stringify(outFailPending)}]
rc = library.main()
pending_left = [p.name for p in Path(${JSON.stringify(storageDir)}).rglob("*.pending")]
print(json.dumps({"rc": rc, "pending_left": pending_left}))
`;
    const runPending = spawnSync(PYTHON, ["-B", "-c", pyPending], {
      cwd: dir,
      env: { ...process.env, MC_MEDIA_TOOL_HOME: toolHome },
      encoding: "utf8",
      timeout: 10_000,
    });
    expect(runPending.status, runPending.stderr).toBe(0);
    const parsedPending = JSON.parse(runPending.stdout.trim().split("\n").pop()!) as {
      rc: number;
      pending_left: string[];
    };
    expect(parsedPending.rc).toBe(1);
    expect(parsedPending.pending_left).toEqual([]);

    const cfgNoModels = join(dir, "foley-nomodels.toml");
    writeFileSync(
      cfgNoModels,
      `[library]\nroot = ${JSON.stringify(libDir)}\n[storage]\ndata_dir = ${JSON.stringify(storageDir)}\n[models]\nenabled = false\n`,
    );
    const runTimeout = spawnSync(
      PYTHON,
      ["-B", join(MEDIA_DIR, "library.py"), "index", "--config", cfgNoModels, "--out", join(dir, "out-timeout")],
      {
        cwd: dir,
        env: { ...process.env, PYTHONPATH: fakePkg, MC_MEDIA_TOOL_HOME: toolHome, MC_MEDIA_TIMEOUT_SECONDS: "0.2" },
        encoding: "utf8",
        timeout: 10_000,
      },
    );
    expect(runTimeout.status).toBe(1);
    expect(runTimeout.stderr).toContain("timed out");
  }, 15_000);

  test("job.mjs save() unlinks job.json.tmp when renameSync fails", async () => {
    const out = makeTemp("w10-job-tmp-");
    const script =
      'const fs=require("node:fs"),p=require("node:path").join(process.env.MC_MEDIA_RUN_DIR,"job.json");fs.rmSync(p,{force:true});fs.mkdirSync(p);';
    let threw = false;
    try {
      await runMediaJob({ tool: "fixture", out, minutes: 1, command: [process.execPath, "-e", script] });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    const runs = readdirSync(out);
    expect(runs).toHaveLength(1);
    expect(readdirSync(join(out, runs[0]!)).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });
});
