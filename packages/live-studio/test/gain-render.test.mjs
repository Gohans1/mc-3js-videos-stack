import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { bloodProgram } from "../src/blood-program.mjs";

const SOUND = bloodProgram("sound");

test("the live-lanes backing mix does not probe excluded missing sound effects during retiming", () => {
  const dir = mkdtempSync(join(tmpdir(), "studio-live-missing-"));
  try {
    mkdirSync(join(dir, "src/timeline"), { recursive: true });
    writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 2, voice: { lines: [] } }));
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ "live-studio": { timingTimeline: "src/timeline/timing.json" } }),
    );
    writeFileSync(
      join(dir, "src/timeline/timing.json"),
      JSON.stringify({ speeds: [{ from: 0, to: 2, rate: 2 }] }),
    );
    writeFileSync(
      join(dir, "src/timeline/audio.json"),
      JSON.stringify({ voice: false, beds: [], sfx: [{ name: "removed", at: 0, gain: 0 }] }),
    );
    const result = spawnSync(SOUND, ["mix", "--raw", join(dir, "out.wav"), "--live-lanes"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 30000,
    });
    assert.equal(result.status, 0, result.stderr);
    const probe = spawnSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", "out.wav"],
      { cwd: dir, encoding: "utf8", timeout: 10000 },
    );
    assert.equal(Number(probe.stdout), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the normalization command measures an unsaved clip snapshot without clipping floating-point peaks or changing the project", () => {
  const dir = mkdtempSync(join(tmpdir(), "studio-normalize-"));
  const run = (exe, args, input) => {
    const r = spawnSync(exe, args, { cwd: dir, encoding: "utf8", input, timeout: 20000 });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  try {
    mkdirSync(join(dir, "src/timeline"), { recursive: true });
    mkdirSync(join(dir, "sound/sfx"), { recursive: true });
    writeFileSync(
      join(dir, "src/edit.json"),
      JSON.stringify({ end: 1, voice: { warp: [], lines: [] } }),
    );
    const original = JSON.stringify({ beds: [], sfx: [], voice: false });
    writeFileSync(join(dir, "src/timeline/audio.json"), original);
    run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=1000:sample_rate=48000:duration=2",
      "sound/sfx/tone.wav",
    ]);
    const data = {
      beds: [{ name: "tone", from: 2, to: 4, gain: 24, fadeIn: 0, fadeOut: 0 }],
      sfx: [],
      voice: false,
    };
    const command = ["mix", "--measure", "beds", "0"];
    const before = JSON.parse(run(SOUND, command, JSON.stringify(data)));
    assert.ok(Math.abs(before.loudness - 2.9) < 0.15, JSON.stringify(before));
    assert.ok(
      before.peak > 2.8,
      "float WAV must preserve peaks above zero before gain is corrected",
    );
    data.beds[0].gain += -14 - before.loudness;
    const after = JSON.parse(run(SOUND, command, JSON.stringify(data)));
    assert.ok(Math.abs(after.loudness + 14) <= 0.1, JSON.stringify(after));
    assert.equal(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"), original);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
