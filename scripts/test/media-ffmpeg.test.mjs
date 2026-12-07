import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { mediaFixture } from "./media-fixture.mjs";

const fixture = mediaFixture();
const CLI = fileURLToPath(new URL("../media.mjs", import.meta.url));
const run = (args) =>
  spawnSync(process.execPath, [CLI, "ffmpeg", ...args], {
    encoding: "utf8",
    timeout: 75_000,
    maxBuffer: 8 * 1024 * 1024,
  });

test("rejects traversal tool names cleanly and preserves failed-probe evidence without touching source", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "ffmpeg-sec-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const badOut = join(folder, "rejected");
  assert.equal(run(["../probe", "--out", badOut]).status, 2);
  assert.equal(existsSync(badOut), false);

  const source = join(folder, "bad.wav");
  writeFileSync(source, "invalid media, must stay intact");
  const probe = run(["probe", "--out", join(folder, "runs"), "--", source]);
  assert.equal(probe.status, 1, probe.stderr);
  const report = JSON.parse(probe.stdout);
  assert.equal(report.native.status, "failed");
  assert.ok(existsSync(join(report.folder, "native.json")));
  assert.equal(readFileSync(source, "utf8"), "invalid media, must stay intact");
});

test("accurate cuts retain in-range audio ahead of delayed picture and verify decode heads on VFR MKV", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "ffmpeg-audio-lead-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const source = join(folder, "delayed.mp4");
  fixture(source, [
    "-itsoffset",
    "0.52",
    "-f",
    "lavfi",
    "-i",
    "color=red:s=160x96:r=25:d=1.36",
    "-f",
    "lavfi",
    "-i",
    "aevalsrc=if(between(t\\,0.35\\,0.42)+between(t\\,0.8\\,0.95)\\,0.5*sin(2*PI*700*t)\\,0):s=48000:d=3",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
  ]);
  const mp4Out = join(folder, "cut-1.3.mp4");
  const cut = run(["cut", "--minutes", "1", "--out", folder, "--", source, "--start", "0.3", "--end", "1.3", "--accurate", "-o", mp4Out]);
  assert.equal(cut.status, 0, cut.stdout + cut.stderr);
  const pcm = spawnSync("ffmpeg", ["-v", "error", "-i", mp4Out, "-map", "0:a:0", "-t", "0.14", "-f", "s16le", "-"], { timeout: 10000 });
  assert.equal(pcm.status, 0, String(pcm.stderr));
  const peak = Math.max(...Array.from({ length: 2880 }, (_, i) => Math.abs(pcm.stdout.readInt16LE((1920 + i) * 2))));
  assert.ok(peak > 4000, "missing early audio in mp4");
});

test("accurate cut retains early audio in wav output", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "ffmpeg-audio-wav-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const source = join(folder, "delayed.mp4");
  fixture(source, [
    "-itsoffset",
    "0.52",
    "-f",
    "lavfi",
    "-i",
    "color=red:s=160x96:r=25:d=1.36",
    "-f",
    "lavfi",
    "-i",
    "aevalsrc=if(between(t\\,0.35\\,0.42)+between(t\\,0.8\\,0.95)\\,0.5*sin(2*PI*700*t)\\,0):s=48000:d=3",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
  ]);
  const wavOut = join(folder, "cut-0.49.wav");
  const cut = run(["cut", "--minutes", "1", "--out", folder, "--", source, "--start", "0.3", "--end", "0.49", "--accurate", "-o", wavOut]);
  assert.equal(cut.status, 0, cut.stdout + cut.stderr);
  const pcm = spawnSync("ffmpeg", ["-v", "error", "-i", wavOut, "-map", "0:a:0", "-t", "0.14", "-f", "s16le", "-"], { timeout: 10000 });
  assert.equal(pcm.status, 0, String(pcm.stderr));
  const peak = Math.max(...Array.from({ length: 2880 }, (_, i) => Math.abs(pcm.stdout.readInt16LE((1920 + i) * 2))));
  assert.ok(peak > 4000, "missing early audio in wav");
});

test("accurate cut verifies decode heads on VFR MKV", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "ffmpeg-vfr-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const vfr = join(folder, "delayed.mkv");
  fixture(vfr, [
    "-itsoffset",
    "0.5",
    "-f",
    "lavfi",
    "-i",
    "color=red:s=160x96:r=2:d=2,setpts='if(gte(N,2),PTS+1/TB,PTS)'",
    "-f",
    "lavfi",
    "-i",
    "sine=f=730:r=44100:d=4",
    "-c:v",
    "ffv1",
    "-g",
    "1",
    "-fps_mode",
    "vfr",
    "-c:a",
    "pcm_s16le",
  ]);
  const vfrCut = run(["cut", "--minutes", "1", "--out", folder, "--", vfr, "--start", "1.75", "--end", "3.15", "--accurate", "-o", join(folder, "vfr.mp4")]);
  assert.equal(vfrCut.status, 0, vfrCut.stdout + vfrCut.stderr);
  const decode = JSON.parse(vfrCut.stdout).native.verification.find((s) => s.step === "decode");
  assert.ok(decode.frames.audio.head > 0);
});

test("native check rejects retimed pictures and extended holds with identical ordered frames", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "ffmpeg-retimed-picture-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const original = join(folder, "original.mkv");
  fixture(original, [
    "-f",
    "lavfi",
    "-i",
    "color=red:s=160x90:r=10:d=2,drawbox=color=lime:t=fill:enable='gte(t,0.5)'",
    "-f",
    "lavfi",
    "-i",
    "sine=f=440:r=48000:d=3",
    "-c:v",
    "libx264",
    "-threads",
    "1",
    "-bf",
    "0",
    "-c:a",
    "pcm_s16le",
  ]);
  const delayed = join(folder, "delayed.mkv");
  fixture(delayed, ["-copyts", "-itsoffset", "0.4", "-i", original, "-i", original, "-map", "0:v:0", "-map", "1:a:0", "-c", "copy"]);
  const check = (input) =>
    run(["check", "--minutes", "1", "--out", folder, "--", input, "--compare", original, "--expect-changed", "none", "--change-floor", "1", "--no-loudness"]);
  assert.equal(check(original).status, 0);
  const retimed = check(delayed);
  assert.equal(retimed.status, 1);
  assert.match(retimed.stdout, /picture presentation time/i);

  const longerHold = join(folder, "longer-hold.mp4");
  fixture(longerHold, ["-i", original, "-map", "0:v:0", "-map", "0:a:0", "-c:v", "copy", "-c:a", "aac", "-bsf:v", "setts=duration=if(eq(N\\,19)\\,5*DURATION\\,DURATION)"]);
  const extended = check(longerHold);
  assert.equal(extended.status, 1);
  assert.match(extended.stdout, /picture end time differs/i);
});
