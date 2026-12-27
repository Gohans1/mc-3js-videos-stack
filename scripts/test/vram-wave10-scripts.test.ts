import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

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

  test("words.py passes -nostdin and a bounded timeout to ffmpeg", () => {
    const py = `
import json, subprocess, sys
sys.path.insert(0, ${JSON.stringify(VOICE_DIR)})
import words

calls = []
def fake_run(cmd, **kwargs):
    calls.append((cmd, kwargs.get("timeout")))
    if kwargs.get("timeout") == 0.25:
        raise subprocess.TimeoutExpired(cmd, 0.25)
    return subprocess.CompletedProcess(cmd, 0, stdout=b"\\x00\\x00\\x80\\x3f", stderr=b"")

subprocess.run = fake_run
import numpy as np
words.os.environ["VOICE_FFMPEG_TIMEOUT_S"] = "nan"
default = words._ffmpeg_timeout()
words.os.environ["VOICE_FFMPEG_TIMEOUT_S"] = "15"
length = len(words._load_audio(np, "fake.wav"))

timed_out = False
words.os.environ["VOICE_FFMPEG_TIMEOUT_S"] = "0.25"
try:
    words._load_audio(np, "slow.wav")
except subprocess.TimeoutExpired:
    timed_out = True

print(json.dumps({"calls": calls, "length": length, "timed_out": timed_out, "default": default}))
`;
    const run = spawnSync(PYTHON, ["-B", "-c", py], { encoding: "utf8", timeout: 10_000 });
    expect(run.status, run.stderr).toBe(0);
    const parsed = JSON.parse(run.stdout) as {
      calls: [string[], number][];
      length: number;
      timed_out: boolean;
      default: number;
    };
    expect(parsed.default).toBe(120);
    expect(parsed.calls[0]![0]).toContain("-nostdin");
    expect(parsed.calls[0]![1]).toBe(15);
    expect(parsed.length).toBe(1);
    expect(parsed.timed_out).toBe(true);
  });

  test("tracking.py pictures streams resize without retaining full-res frames and matches reference", () => {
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
sys.modules["cv2"] = fake_cv2
sys.modules["torch"] = types.ModuleType("torch")
import tracking
meta = [{"frame": i, "sourceSecond": i * 0.2, "file": f"frame-{i:06d}.png"} for i in range(3)]
resized, h, w = tracking.pictures(frames_dir, meta, [[320.0, 240.0]])
expected_images = [fake_cvt_color(fake_imread(str(frames_dir / row["file"])), 4) for row in meta]
expected_stack = np.stack([fake_resize(f, (256, 256)) for f in expected_images])
bad_bounds = False
try:
    tracking.pictures(frames_dir, meta, [[640.0, 10.0]])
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
});
