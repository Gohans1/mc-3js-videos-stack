import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

const ROOT = resolve(import.meta.dirname, "../..");
const MIX = join(ROOT, "scripts/sound/mix.py");

const makeWav = (path, dur = 0.5) => {
  mkdirSync(dirname(path), { recursive: true });
  const rate = 48_000;
  const n = Math.floor(rate * dur);
  const data = n * 4;
  const buf = Buffer.alloc(44 + data);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + data, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(data, 40);
  writeFileSync(path, buf);
};

const setupFilm = (t, audio) => {
  const dir = mkdtempSync(join(tmpdir(), "mix-voice-guard-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      "live-studio": {
        soundTimeline: "src/timeline/audio.json",
        sfx: "sound/sfx",
        soundVault: false,
      },
    }),
  );
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 2, voice: { lines: [], warp: [] } }));
  writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify(audio));
  makeWav(join(dir, "assets/public/agent/full_voice.wav"));
  makeWav(join(dir, "sound/sfx/narration.wav"));
  return dir;
};

const runMix = (cwd, args = []) =>
  spawnSync("python", [MIX, ...args], { cwd, encoding: "utf8", timeout: 30_000 });

test("mix.py refuses silent mute-voice renders when voice is enabled with narration set but sfx has no active narration clip", (t) => {
  const missing = setupFilm(t, { narration: "narration", voice: true, beds: [], sfx: [] });
  const rMissing = runMix(missing);
  assert.equal(rMissing.status, 1, rMissing.stdout + rMissing.stderr);
  assert.match(rMissing.stderr, /voice:assemble/);
  assert.match(rMissing.stderr, /"voice": false/);

  const mutedClip = setupFilm(t, {
    narration: "narration",
    voice: true,
    beds: [],
    sfx: [{ name: "narration", at: 0, gain: 0, muted: true }],
  });
  assert.equal(runMix(mutedClip).status, 1);

  const mutedTrack = setupFilm(t, {
    narration: "narration",
    voice: true,
    tracks: [{ id: "v", mute: true }],
    beds: [],
    sfx: [{ name: "narration", at: 0, gain: 0, track: "v" }],
  });
  assert.equal(runMix(mutedTrack).status, 1);

  const active = setupFilm(t, {
    narration: "narration",
    voice: true,
    beds: [],
    sfx: [{ name: "narration", at: 0, gain: 0, dialogue: true }],
  });
  assert.equal(runMix(active).status, 0, runMix(active).stderr);

  const voiceOff = setupFilm(t, { narration: "narration", voice: false, beds: [], sfx: [] });
  assert.equal(runMix(voiceOff).status, 0, runMix(voiceOff).stderr);
});
