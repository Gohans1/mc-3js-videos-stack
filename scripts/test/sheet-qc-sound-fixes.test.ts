import { expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  annotateLightingResult,
  collectIntentionalDeltaWindows,
  describeMissingPythonDeps,
} from "../review/qc.ts";
import { mediaFixture } from "./media-fixture.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SHEET = join(REPO, "scripts/review/sheet.py");
const DELIVER = join(REPO, "scripts/review/deliver.py");
const GET_SFX = join(REPO, "scripts/sound/get_sfx.py");
const LISTEN = join(REPO, "scripts/sound/listen.py");
const MIX = join(REPO, "scripts/sound/mix.py");
const PROCESS = join(REPO, "scripts/sound/process.py");
const REAL_SOUND_SCRIPTS = join(REPO, ".claude/skills/real-sound/scripts");
const media = mediaFixture();

function runPythonAsync(args: string[], opts: { cwd?: string; env?: Record<string, string | undefined>; timeoutMs?: number } = {}) {
  return new Promise<{ status: number | null; stdout: string; stderr: string }>((resolvePromise, reject) => {
    const child = spawn("python", args, {
      cwd: opts.cwd ?? REPO,
      env: { ...process.env, ...opts.env },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill(), opts.timeoutMs ?? 15_000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (c) => { stdout += c; });
    child.stderr.on("data", (c) => { stderr += c; });
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      resolvePromise({ status, stdout, stderr });
    });
  });
}

function withTempDir(prefix: string, fn: (dir: string) => void | Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const cleanup = () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  try {
    const out = fn(dir);
    if (out && typeof (out as Promise<void>).then === "function") {
      return (out as Promise<void>).finally(cleanup);
    }
    cleanup();
    return out;
  } catch (err) {
    cleanup();
    throw err;
  }
}

test("sheet.py fixes display_size normalized crop and overview --grid rejection", () =>
  withTempDir("ws6-sheet-grid-", (dir) => {
    mkdirSync(join(dir, "renders"), { recursive: true });
    const vid = join(dir, "renders/draft_video.mp4");
    media(vid, ["-f", "lavfi", "-i", "testsrc2=s=160x180:r=15:d=2", "-pix_fmt", "yuv420p"]);

    const normGrid = spawnSync("python", [SHEET, vid, "frames", "0.5", "--grid", "40", "--crop", "0.1,0.1,0.8,0.8"], { cwd: dir, encoding: "utf8", timeout: 30_000 });
    expect(normGrid.status).toBe(0);
    expect(normGrid.stderr).not.toContain("NameError");
    const idxPath = /^index: (.+)$/m.exec(normGrid.stdout)?.[1]?.trim();
    expect(idxPath).toBeTruthy();
    expect(JSON.parse(readFileSync(idxPath!, "utf8")).entries[0].grid.crop).toEqual([16, 18, 144, 162]);

    const ovGrid = spawnSync("python", [SHEET, vid, "overview", "--grid", "40", "--crop", "0.1,0.1,0.8,0.8"], { cwd: dir, encoding: "utf8", timeout: 20_000 });
    expect(ovGrid.status).toBe(2);
    expect(ovGrid.stderr).not.toContain("NameError");
  }), 60_000);

test("sheet.py supports video --out, space-separated frames, inclusive end, and clip-relative hints", () =>
  withTempDir("ws6-sheet-out-", (dir) => {
    mkdirSync(join(dir, "renders"), { recursive: true });
    const vid = join(dir, "renders/draft_video.mp4");
    media(vid, ["-f", "lavfi", "-i", "testsrc2=s=160x180:r=15:d=2", "-pix_fmt", "yuv420p"]);

    const spaceFrames = spawnSync("python", [SHEET, vid, "frames", "0.5", "1.5", "--out", "renders/out_frames"], { cwd: dir, encoding: "utf8", timeout: 30_000 });
    expect(spaceFrames.status).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "renders/out_frames/index.json"), "utf8")).entries.map((e: { requestedTime: number }) => e.requestedTime)).toEqual([0.5, 1.5]);

    const videoOut = spawnSync("python", [SHEET, vid, "0.5,2", "--out", "renders/custom/video_sheet.jpg"], { cwd: dir, encoding: "utf8", timeout: 30_000 });
    expect(videoOut.status).toBe(0);
    expect(existsSync(join(dir, "renders/custom/video_sheet.jpg"))).toBe(true);

    const ovImgOut = spawnSync("python", [SHEET, vid, "overview", "0-2/2", "--out", "renders/ov_out.png"], { cwd: dir, encoding: "utf8", timeout: 30_000 });
    expect(ovImgOut.status).toBe(0);
    expect(existsSync(join(dir, "renders/ov_out.png"))).toBe(true);

    const spanVid = join(dir, "renders/span_10-12.mp4");
    media(spanVid, ["-f", "lavfi", "-i", "color=c=blue:s=160x90:r=15:d=2", "-pix_fmt", "yuv420p"]);
    const hintRes = spawnSync("python", [SHEET, spanVid, "frames", "0.5"], { cwd: dir, encoding: "utf8", timeout: 20_000 });
    expect(hintRes.status).toBe(2);
    expect(hintRes.stderr).toContain("clip-relative seconds");
    expect(hintRes.stderr).toContain("+10");

    const tsHintRes = spawnSync("python", [SHEET, spanVid, "0.5"], { cwd: dir, encoding: "utf8", timeout: 20_000 });
    expect(tsHintRes.status).toBe(2);
    expect(tsHintRes.stderr).toContain("clip-relative seconds");
  }), 60_000);

test("qc.ts parses object-form and string transitions and reports missing Python deps", () =>
  withTempDir("ws6-qc-", (dir) => {
    mkdirSync(join(dir, "src/timeline"), { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ "live-studio": { shotsTimeline: "src/timeline/shots.json" } }),
    );
    writeFileSync(
      join(dir, "src/timeline/shots.json"),
      JSON.stringify([
        { t: 0, name: "open" },
        { t: 2.0, name: "dissolve-shot", transition: { fx: "dissolve", len: 0.6 } },
        { t: 5.0, name: "flash-shot", transition: "flash" },
      ]),
    );

    const windows = collectIntentionalDeltaWindows({ filmDir: dir });
    expect(windows.length).toBe(2);
    expect(windows[0].reason).toBe("transition");
    expect(windows[0].fromSec).toBeCloseTo(1.7, 5);
    expect(windows[0].toSec).toBeCloseTo(2.7, 5);
    expect(windows[1].reason).toBe("flash");

    const annotated = annotateLightingResult(
      {
        ok: true,
        target: "draft.mp4",
        result: {
          status: "fail",
          summary: "1 fail",
          metrics: { frameCount: 60 },
          findings: [
            {
              kind: "lighting-jump",
              severity: "fail",
              t: 2.1,
              message: "sudden jump",
            },
          ],
        },
        cutsUsed: [],
        fadeWindows: [],
      } as unknown as Parameters<typeof annotateLightingResult>[0],
      windows,
    );
    expect(annotated.annotatedCount).toBe(1);
    expect(annotated.result.findings[0].severity).toBe("warn");
    expect(annotated.result.status).toBe("warn");
    expect(annotated.result.findings[0].message).toContain("intentional transition");

    const missingMsg = describeMissingPythonDeps(["cv2", "numpy", "scipy"]);
    expect(missingMsg).toContain("cv2/numpy/scipy");
  }));

test("get_sfx.py supports unquoted multi-word find, package.json without scene.ts, and --out", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ws6-sfx-"));
  let lastQuery = "";
  const server = createServer((req, res) => {
    if (req.url?.startsWith("/search/")) {
      const u = new URL(req.url, "http://127.0.0.1");
      lastQuery = u.searchParams.get("q") ?? "";
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        '<div class="bw-player" data-sound-id="777" data-title="Cat Meow Soft" data-duration="1.2" data-num-downloads="15"></div>',
      );
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const findMulti = await runPythonAsync([GET_SFX, "find", "cat", "meow", "loud", "5"], {
      cwd: dir,
      env: { FREESOUND_BASE: baseUrl },
      timeoutMs: 15_000,
    });
    expect(findMulti.status).toBe(0);
    expect(lastQuery).toBe("cat meow loud");
    expect(findMulti.stdout).toContain("777 | Cat Meow Soft");

    const findNoMax = await runPythonAsync([GET_SFX, "find", "heavy", "door", "slam"], {
      cwd: dir,
      env: { FREESOUND_BASE: baseUrl },
      timeoutMs: 15_000,
    });
    expect(findNoMax.status).toBe(0);
    expect(lastQuery).toBe("heavy door slam");

    const pkgOnly = join(dir, "pkg-only");
    mkdirSync(join(pkgOnly, "sound"), { recursive: true });
    writeFileSync(join(pkgOnly, "package.json"), JSON.stringify({ name: "pkg-only" }));
    writeFileSync(join(pkgOnly, "sound/sfx_list.json"), "{}");
    const pkgRun = spawnSync("python", [GET_SFX], {
      cwd: pkgOnly,
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(pkgRun.status).toBe(0);
    expect(pkgRun.stdout).toContain("0 sounds");

    const outOnly = join(dir, "out-only");
    mkdirSync(join(outOnly, "sound"), { recursive: true });
    writeFileSync(join(outOnly, "sound/sfx_list.json"), "{}");
    const outRun = spawnSync("python", [GET_SFX, "--out", join(outOnly, "custom_sfx")], {
      cwd: outOnly,
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(outRun.status).toBe(0);
    expect(outRun.stdout).toContain("0 sounds");
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mix.py passes warped shots to timing-audio-cli and publish falls back to copy2 when link fails", () =>
  withTempDir("ws6-mix-", (dir) => {
    mkdirSync(join(dir, "src/timeline"), { recursive: true });
    mkdirSync(join(dir, "renders"), { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        "live-studio": {
          soundTimeline: "src/timeline/audio.json",
          timingTimeline: "src/timeline/timing.json",
          shotsTimeline: "src/timeline/shots.json",
        },
      }),
    );
    writeFileSync(
      join(dir, "src/edit.json"),
      JSON.stringify({
        end: 4,
        voice: {
          warp: [
            [0, 0],
            [2, 3],
            [4, 5],
          ],
          lines: [],
        },
      }),
    );
    writeFileSync(
      join(dir, "src/timeline/shots.json"),
      JSON.stringify([
        { t: 0, name: "s0" },
        { t: 2, name: "s1", cameraClock: "output" },
      ]),
    );
    writeFileSync(
      join(dir, "src/timeline/timing.json"),
      JSON.stringify({ speeds: [{ from: 0, to: 2, rate: 2 }] }),
    );
    writeFileSync(
      join(dir, "src/timeline/audio.json"),
      JSON.stringify({ voice: false, beds: [], sfx: [] }),
    );

    const pyScript = `
import json, os, sys, tempfile
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import mix

captured = {}
orig_run = mix.subprocess.run
def fake_run(cmd, *args, **kwargs):
    if len(cmd) > 1 and "timing-audio-cli.mjs" in cmd[1]:
        captured["timeout"] = kwargs.get("timeout")
        captured["payload"] = json.loads(kwargs.get("input", "{}"))
    return orig_run(cmd, *args, **kwargs)

mix.subprocess.run = fake_run
try:
    mix.prepare_timing()
finally:
    mix.subprocess.run = orig_run

assert captured["timeout"] == 60.0, captured["timeout"]
assert captured["payload"]["shots"] == [{"t": 0.0}, {"t": 3.0, "cameraClock": "output"}], captured["payload"]

dst = Path("renders/out.bin")
dst.write_bytes(b"old")
orig_link = mix.os.link
def fail_link(_s, _d):
    raise OSError("cross-device link")
mix.os.link = fail_link
try:
    with tempfile.TemporaryDirectory() as tmp:
        scratch = Path(tmp)
        src = scratch / "new.bin"
        src.write_bytes(b"new")
        mix.publish([(src, dst)], scratch)
finally:
    mix.os.link = orig_link
assert dst.read_bytes() == b"new"
`;
    const res = spawnSync("python", ["-c", pyScript, dirname(MIX)], {
      cwd: dir,
      encoding: "utf8",
      timeout: 20_000,
    });
    expect(res.status).toBe(0);
  }), 90_000);

test("listen.py prints clear silent draft message, process.py finds rubberband-* glob and writes atomically", () =>
  withTempDir("ws6-listen-proc-", (dir) => {
    mkdirSync(join(dir, "src/timeline"), { recursive: true });
    mkdirSync(join(dir, "renders"), { recursive: true });
    writeFileSync(join(dir, "src/scene.ts"), "export {};\n");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ "live-studio": { soundTimeline: "src/timeline/audio.json" } }),
    );
    writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 1.5, voice: { lines: [] } }));
    writeFileSync(
      join(dir, "src/timeline/audio.json"),
      JSON.stringify({ voice: false, beds: [], sfx: [] }),
    );

    const listenRes = spawnSync("python", [LISTEN], {
      cwd: dir,
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(listenRes.status).toBe(0);
    expect(listenRes.stdout).toContain("silent draft track (no voice/beds/sfx configured");
    expect(existsSync(join(dir, "renders/listen.json"))).toBe(true);

    const srcWav = join(dir, "in.wav");
    const outWav = join(dir, "out/processed.wav");
    media(srcWav, ["-f", "lavfi", "-i", "sine=f=440:d=1", "-c:a", "pcm_s16le"]);
    const fakeHome = join(dir, "fakehome");
    const rbDir = join(fakeHome, ".local/share/live-studio/tools/rubberband-4.1.0");
    mkdirSync(rbDir, { recursive: true });
    const exeName = process.platform === "win32" ? "rubberband.exe" : "rubberband";
    writeFileSync(join(rbDir, exeName), "stub");

    const procPy = `
import json, pathlib, sys
sys.path.insert(0, sys.argv[1])
import process
process.Path.home = classmethod(lambda cls: pathlib.Path(sys.argv[2]))
found = process.rubberband()
assert "rubberband-4.1.0" in found, found
process.render(sys.argv[3], sys.argv[4], {"duration": 0.5, "start": 0})
assert pathlib.Path(sys.argv[4]).is_file()
`;
    const procRes = spawnSync(
      "python",
      ["-c", procPy, dirname(PROCESS), fakeHome, srcWav, outWav],
      { cwd: dir, encoding: "utf8", timeout: 20_000 },
    );
    expect(procRes.status).toBe(0);
    expect(existsSync(outWav)).toBe(true);
  }), 60_000);

test("deliver.py prints credits reminder and real-sound master.py/mux.mjs harden errors and retries", () =>
  withTempDir("ws6-deliver-rs-", (dir) => {
    const vid = join(dir, "ready.mp4");
    media(vid, [
      "-f",
      "lavfi",
      "-i",
      "color=c=navy:s=1920x1080:r=30:d=1,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv",
      "-f",
      "lavfi",
      "-i",
      "aevalsrc=0.2*sin(2*PI*997*t)|0.2*sin(2*PI*997*t):s=48000:d=1",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-profile:v",
      "high",
      "-pix_fmt",
      "yuv420p",
      "-colorspace",
      "bt709",
      "-color_primaries",
      "bt709",
      "-color_trc",
      "bt709",
      "-color_range",
      "tv",
      "-c:a",
      "aac",
      "-b:a",
      "384k",
      "-ar",
      "48000",
      "-movflags",
      "+faststart",
      "-use_editlist",
      "0",
    ]);
    const delRes = spawnSync("python", [DELIVER, vid], {
      cwd: dir,
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(delRes.status).toBe(0);
    expect(delRes.stdout).toContain("real-asset credits --used");

    const muxHelp = spawnSync("node", [join(REAL_SOUND_SCRIPTS, "mux.mjs"), "--help"], {
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(muxHelp.status).toBe(0);

    const masterPy = `
import builtins, sys
sys.path.insert(0, sys.argv[1])
import master, numpy as np
orig_import = builtins.__import__
def block_pyln(name, *args, **kwargs):
    if name == "pyloudnorm":
        raise ModuleNotFoundError("No module named 'pyloudnorm'")
    return orig_import(name, *args, **kwargs)
builtins.__import__ = block_pyln
try:
    master.integrated(np.zeros((100, 2)))
    raise AssertionError("expected RuntimeError")
except RuntimeError as e:
    assert "earshot-venv" in str(e) and "pyloudnorm" in str(e), str(e)
finally:
    builtins.__import__ = orig_import
`;
    const mRes = spawnSync("python", ["-c", masterPy, REAL_SOUND_SCRIPTS], {
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(mRes.status).toBe(0);
  }), 60_000);
