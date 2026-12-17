import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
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
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "../..");
const SCRIPTS_DIR = join(ROOT, "scripts");
const SHEET_PY = join(ROOT, "scripts/review/sheet.py");
const REVIEW_DIR = join(ROOT, "scripts/review");
const REFERENCE_MJS = join(ROOT, "scripts/review/reference.mjs");
const REAL_ASSET_TS = join(ROOT, "scripts/real-asset.ts");
const PYTHON = Bun.which("python") ?? Bun.which("python3") ?? "python";

const temps: string[] = [];
const makeTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

const makeTinyMp4 = (outPath: string, width = 160, height = 90) => {
  const res = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `color=c=navy:s=${width}x${height}:r=10:d=0.6`,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      outPath,
    ],
    { encoding: "utf8", timeout: 15_000 },
  );
  expect(res.status, res.stderr).toBe(0);
};

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("wave18 scripts fixes", () => {
  test(
    "sheet.py cleans up sheet-* temp dirs and handles RuntimeError from stream_ffprobe_csv",
    () => {
      const dir = makeTemp("w18-sheet-");
      const scratchRoot = join(dir, "tmp");
      mkdirSync(scratchRoot, { recursive: true });
      mkdirSync(join(dir, "renders"), { recursive: true });
      const vid = join(dir, "renders/clip.mp4");
      makeTinyMp4(vid);

      const pyProbeFail = [
        "import runpy, sys",
        `sys.path.insert(0, ${JSON.stringify(SCRIPTS_DIR)})`,
        `sys.path.insert(0, ${JSON.stringify(REVIEW_DIR)})`,
        "import sheet_view",
        "sheet_view.presentation_bounds.cache_clear()",
        "def fail_csv(*a, **kw): raise RuntimeError('probe csv boom')",
        "sheet_view.stream_ffprobe_csv = fail_csv",
        `sys.argv = [${JSON.stringify(SHEET_PY)}, ${JSON.stringify(vid)}, '0.2']`,
        `runpy.run_path(${JSON.stringify(SHEET_PY)}, run_name='__main__')`,
      ].join("\n");

      const probeRun = spawnSync(PYTHON, ["-c", pyProbeFail], {
        cwd: dir,
        env: { ...process.env, TEMP: scratchRoot, TMP: scratchRoot, TMPDIR: scratchRoot },
        encoding: "utf8",
        timeout: 15_000,
      });
      expect(probeRun.status, probeRun.stderr).toBe(2);
      expect(probeRun.stderr).not.toContain("Traceback");
      expect(probeRun.stderr).toContain("is no video ffprobe can read");
      expect(readdirSync(scratchRoot)).toEqual([]);

      const pyExtractFail = [
        "import runpy, sys",
        `sys.path.insert(0, ${JSON.stringify(SCRIPTS_DIR)})`,
        `sys.path.insert(0, ${JSON.stringify(REVIEW_DIR)})`,
        "import sheet_view",
        "sheet_view.presentation_bounds.cache_clear()",
        "orig = sheet_view.stream_ffprobe_csv",
        "calls = [0]",
        "def fail_second(*a, **kw):",
        "    calls[0] += 1",
        "    if calls[0] >= 2: raise RuntimeError('aspect csv boom')",
        "    return orig(*a, **kw)",
        "sheet_view.stream_ffprobe_csv = fail_second",
        `sys.argv = [${JSON.stringify(SHEET_PY)}, ${JSON.stringify(vid)}, '0.2']`,
        `runpy.run_path(${JSON.stringify(SHEET_PY)}, run_name='__main__')`,
      ].join("\n");

      const extractRun = spawnSync(PYTHON, ["-c", pyExtractFail], {
        cwd: dir,
        env: { ...process.env, TEMP: scratchRoot, TMP: scratchRoot, TMPDIR: scratchRoot },
        encoding: "utf8",
        timeout: 15_000,
      });
      expect(extractRun.status, extractRun.stderr).toBe(1);
      expect(extractRun.stderr).not.toContain("Traceback");
      expect(extractRun.stderr).toContain("aspect csv boom");
      expect(readdirSync(scratchRoot)).toEqual([]);

      const pyCompareFail = [
        "import runpy, sys",
        `sys.path.insert(0, ${JSON.stringify(SCRIPTS_DIR)})`,
        `sys.path.insert(0, ${JSON.stringify(REVIEW_DIR)})`,
        "import sheet_view",
        "sheet_view.presentation_bounds.cache_clear()",
        "orig = sheet_view.stream_ffprobe_csv",
        "calls = [0]",
        "def fail_third(*a, **kw):",
        "    calls[0] += 1",
        "    if calls[0] >= 2: raise RuntimeError('compare csv boom')",
        "    return orig(*a, **kw)",
        "sheet_view.stream_ffprobe_csv = fail_third",
        `sys.argv = [${JSON.stringify(SHEET_PY)}, ${JSON.stringify(vid)}, '0.2', '--compare', ${JSON.stringify(vid)}]`,
        `runpy.run_path(${JSON.stringify(SHEET_PY)}, run_name='__main__')`,
      ].join("\n");

      const cmpRun = spawnSync(PYTHON, ["-c", pyCompareFail], {
        cwd: dir,
        env: { ...process.env, TEMP: scratchRoot, TMP: scratchRoot, TMPDIR: scratchRoot },
        encoding: "utf8",
        timeout: 15_000,
      });
      expect(cmpRun.status, cmpRun.stderr).toBe(1);
      expect(cmpRun.stderr).not.toContain("Traceback");
      expect(cmpRun.stderr).toContain("compare csv boom");
      expect(readdirSync(scratchRoot)).toEqual([]);
    },
    20_000,
  );

  test(
    "sheet_view.py, deliver.py, scenes.py, and reference_inspect.py handle RuntimeError cleanly and deliver removes empty youtube_* dir",
    () => {
      const dir = makeTemp("w18-py-rt-");
      mkdirSync(join(dir, "renders"), { recursive: true });
      const vid = join(dir, "renders/sample.mp4");
      makeTinyMp4(vid, 320, 240);

      const pySheetView = [
        "import sys",
        `sys.path.insert(0, ${JSON.stringify(join(ROOT, "scripts"))})`,
        `sys.path.insert(0, ${JSON.stringify(REVIEW_DIR)})`,
        "import sheet_view",
        "first, stop, origin, stream = sheet_view.video_bounds(sys.argv[1])",
        "def boom(*a, **kw): raise RuntimeError('sv csv boom')",
        "sheet_view.presentation_times = boom",
        "ctx = {'render': None, 'stale': None, 'cuts': None}",
        "sheet_view.review(sys.argv[1], 'frames', '0.2', 0.0, first, stop, origin, stream, ctx, 'file')",
      ].join("\n");

      const svRun = spawnSync(PYTHON, ["-c", pySheetView, vid], {
        cwd: dir,
        encoding: "utf8",
        timeout: 15_000,
      });
      expect(svRun.status).toBe(1);
      expect(svRun.stderr).not.toContain("Traceback");
      expect(svRun.stderr).toContain("sv csv boom");

      const pyDeliver = [
        "import sys",
        `sys.path.insert(0, ${JSON.stringify(SCRIPTS_DIR)})`,
        `sys.path.insert(0, ${JSON.stringify(REVIEW_DIR)})`,
        "import deliver",
        "info = deliver.probe(sys.argv[1])",
        "pic, snd, _ = deliver.streams(info)",
        "bounds = deliver.picture_bounds(sys.argv[1], pic, info['format'])",
        "_, _, formats = deliver.picture_cadence(sys.argv[1], pic, bounds[1] - bounds[0], bounds[2])",
        "def boom(*a, **kw): raise RuntimeError('deliver csv boom')",
        "deliver.presentation_times = boom",
        "from pathlib import Path",
        "code, ranges = deliver.youtube(Path(sys.argv[1]), None, Path(sys.argv[2]), pic, snd, bounds, False, None, False, formats)",
        "assert code == 1 and ranges == []",
      ].join("\n");

      const delRun = spawnSync(PYTHON, ["-c", pyDeliver, vid, dir], {
        cwd: dir,
        encoding: "utf8",
        timeout: 15_000,
      });
      expect(delRun.status, delRun.stderr).toBe(0);
      expect(delRun.stderr).not.toContain("Traceback");
      expect(delRun.stderr).toContain("deliver csv boom");
      const leftoverYoutube = readdirSync(join(dir, "renders")).filter((n) => n.startsWith("youtube_"));
      expect(leftoverYoutube).toEqual([]);

      const scenesOut = join(dir, "scenes-out");
      const pyScenes = [
        "import sys",
        `sys.path.insert(0, ${JSON.stringify(SCRIPTS_DIR)})`,
        `sys.path.insert(0, ${JSON.stringify(REVIEW_DIR)})`,
        "import scenes",
        "def boom(*a, **kw): raise RuntimeError('scenes csv boom')",
        "scenes.video_bounds = boom",
        "sys.argv = ['scenes.py', sys.argv[1], '--out', sys.argv[2], '--no-images']",
        "raise SystemExit(scenes.main())",
      ].join("\n");

      const scRun = spawnSync(PYTHON, ["-c", pyScenes, vid, scenesOut], {
        cwd: dir,
        encoding: "utf8",
        timeout: 15_000,
      });
      expect(scRun.status).toBe(1);
      expect(scRun.stderr).not.toContain("Traceback");
      expect(scRun.stderr).toContain("scenes csv boom");
      const [scSub] = readdirSync(scenesOut);
      const scRes = JSON.parse(readFileSync(join(scenesOut, scSub!, "result.json"), "utf8")) as {
        status: string;
        error: string;
      };
      expect(scRes.status).toBe("failed");
      expect(scRes.error).toContain("scenes csv boom");

      const inspectOut = join(dir, "inspect-out");
      const pyInspect = [
        "import sys",
        `sys.path.insert(0, ${JSON.stringify(REVIEW_DIR)})`,
        "import reference_inspect as ri",
        "def boom(*a, **kw): raise RuntimeError('inspect csv boom')",
        "ri.video_bounds = boom",
        "sys.argv = ['reference_inspect.py', sys.argv[1], '--out', sys.argv[2]]",
        "raise SystemExit(ri.main())",
      ].join("\n");

      const inspRun = spawnSync(PYTHON, ["-c", pyInspect, vid, inspectOut], {
        cwd: dir,
        encoding: "utf8",
        timeout: 15_000,
      });
      expect(inspRun.status).toBe(1);
      expect(inspRun.stderr).not.toContain("Traceback");
      expect(inspRun.stderr).toContain("inspect csv boom");
      const [inspSub] = readdirSync(inspectOut);
      const inspRes = JSON.parse(readFileSync(join(inspectOut, inspSub!, "index.json"), "utf8")) as {
        visual: { status: string };
        errors: string[];
      };
      expect(inspRes.visual.status).toBe("failed");
      expect(inspRes.errors.join("\n")).toContain("inspect csv boom");
    },
    20_000,
  );

  test(
    "real-asset.ts synchronously removes tracked ra-ktx2-* and ra-surf-ktx2-* scratch dirs on signal",
    () => {
      const dir = makeTemp("w18-ra-sig-");
      const scratch1 = mkdtempSync(join(dir, "ra-ktx2-"));
      const scratch2 = mkdtempSync(join(dir, "ra-surf-ktx2-"));
      const missing = join(dir, "ra-ktx2-gone");
      writeFileSync(join(scratch1, "temp.png"), "x");
      writeFileSync(join(scratch2, "temp.ktx2"), "y");

      const script = [
        `import { activeKtx2ScratchDirs, onSignal } from ${JSON.stringify(REAL_ASSET_TS)};`,
        `activeKtx2ScratchDirs.add(${JSON.stringify(scratch1)});`,
        `activeKtx2ScratchDirs.add(${JSON.stringify(scratch2)});`,
        `activeKtx2ScratchDirs.add(${JSON.stringify(missing)});`,
        "process.on('SIGTERM', () => onSignal(143));",
        "process.emit('SIGTERM', 'SIGTERM');",
      ].join("\n");

      const run = spawnSync(process.execPath, ["-e", script], {
        cwd: ROOT,
        encoding: "utf8",
        timeout: 15_000,
      });
      expect(run.status).toBe(143);
      expect(existsSync(scratch1)).toBe(false);
      expect(existsSync(scratch2)).toBe(false);
    },
    20_000,
  );

  test(
    "reference.mjs compare removes remake-picture/ when worker fails after strip crop",
    () => {
      const dir = makeTemp("w18-ref-");
      mkdirSync(join(dir, "renders"), { recursive: true });
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "w18-ref", "live-studio": { ratio: "16:9" } }),
      );
      const draft = join(dir, "renders/draft_video.mp4");
      makeTinyMp4(draft, 320, 220);

      const badRef = join(dir, "bad-ref.mp4");
      writeFileSync(badRef, "not a valid mp4");
      const outDir = join(dir, "out");

      const run = spawnSync(
        process.execPath,
        [REFERENCE_MJS, "compare", badRef, draft, "--out", outDir],
        { cwd: dir, encoding: "utf8", timeout: 15_000 },
      );
      expect(run.status).not.toBe(0);
      expect(run.stderr).toContain("without the draft's strip under it");
      const runs = readdirSync(outDir);
      expect(runs.length).toBe(1);
      expect(existsSync(join(outDir, runs[0]!, "remake-picture"))).toBe(false);
    },
    20_000,
  );
});
