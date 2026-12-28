import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { mediaFixture } from "./media-fixture.mjs";
import { MC } from "./mc.ts";

const scenes = (args, options = {}) =>
  spawnSync(MC, ["scenes", ...args], { encoding: "utf8", timeout: 10_000, ...options });

test(
  "a bounded VFR gallery uses actual frame indices and keeps each image on its side of a cut",
  { timeout: 30_000 },
  (t) => {
    const localPython = fileURLToPath(
      new URL(
        process.platform === "win32" ? "../../.venv/Scripts/python.exe" : "../../.venv/bin/python",
        import.meta.url,
      ),
    );
    const detector =
      process.env.SCENEDETECT_PYTHON ?? (existsSync(localPython) ? localPython : "python");
    if (spawnSync(detector, ["-c", "import scenedetect"], { timeout: 10_000 }).status !== 0) {
      t.skip("optional PySceneDetect is unavailable");
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), "scenes-gallery-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const video = join(dir, "VFR gallery.mkv");
    const ffmpeg = (args) => spawnSync("ffmpeg", ["-v", "error", ...args], { timeout: 10_000 });
    const render = ffmpeg([
      ...["yellow", "cyan", "white", "black"].flatMap((color) => [
        "-f",
        "lavfi",
        "-i",
        "color=" + color + ":s=192x108:r=25:d=1",
      ]),
      "-filter_complex",
      "[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0,select='not(between(t,1.6,2.63))'[v]",
      "-map",
      "[v]",
      "-c:v",
      "libx264",
      "-g",
      "100",
      "-bf",
      "3",
      "-fps_mode",
      "vfr",
      video,
    ]);
    assert.equal(render.status, 0, render.stderr.toString());
    const output = join(dir, "t\u1ea3i l\u00ean \ud83c\udfac");
    const inspect = scenes([video, "--method", "content", "--threshold", "5", "--min-scene", "0.05", "--from", "1.1", "--to", "2.641", "--out", output],
      { env: { ...process.env, PYTHONUTF8: "0", PYTHONIOENCODING: "cp1252" } },
    );
    assert.equal(inspect.status, 0, inspect.stdout + inspect.stderr);
    const run = join(output, readdirSync(output)[0]);
    const report = JSON.parse(readFileSync(join(run, "result.json"), "utf8"));
    assert.deepEqual(report.cutsSeconds, [2.64]);
    const [before, after] = report.scenes;
    assert.equal(before.endFrame, 41);
    assert.equal(after.startFrame, 41);
  },
);

test(
  "scene detection rejects truncated files and corrupt decoded packets while preserving source validation diagnostics",
  { timeout: 30_000 },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), "scenes-corrupt-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const render = mediaFixture();
    const original = join(dir, "source.mp4");
    const broken = join(dir, "broken frame.mp4");
    render(original, ["-f", "lavfi", "-i", "testsrc2=s=320x240:r=25:d=4", "-c:v", "libx264", "-g", "25"]);
    render(broken, ["-i", original, "-c", "copy", "-bsf:v", "noise=amount='if(eq(n,40),1000,0)'"]);

    const outCorrupt = join(dir, "out-corrupt");
    const corrupt = scenes([broken, "--out", outCorrupt, "--no-images"]);
    assert.equal(corrupt.status, 1);
    const report = JSON.parse(readFileSync(join(outCorrupt, readdirSync(outCorrupt)[0], "result.json"), "utf8"));
    assert.equal(report.status, "failed");
    assert.equal(report.stage, "source-decode");

    const truncated = join(dir, "truncated.mp4");
    const full = readFileSync(original);
    writeFileSync(truncated, full.subarray(0, Math.floor(full.length * 0.6)));
    const outTrunc = join(dir, "out-trunc");
    const trunc = scenes([truncated, "--out", outTrunc, "--no-images"]);
    assert.equal(trunc.status, 1);
    assert.match(
      JSON.parse(readFileSync(join(outTrunc, readdirSync(outTrunc)[0], "result.json"), "utf8")).error,
      /source picture validation/,
    );
  },
);
