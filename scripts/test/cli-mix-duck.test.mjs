import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

const ROOT = resolve(import.meta.dirname, "../..");
const MIX = join(ROOT, "scripts/sound/mix.py");

const makeWav = (
  path,
  { dur = 0.5, freq = 440, silence = false, amp = 0.5, rate = 48_000 } = {},
) => {
  mkdirSync(dirname(path), { recursive: true });
  const n = Math.max(1, Math.floor(rate * dur));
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
  if (!silence) {
    for (let i = 0; i < n; i++) {
      const s = Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * amp * 32767);
      buf.writeInt16LE(s, 44 + i * 4);
      buf.writeInt16LE(s, 46 + i * 4);
    }
  }
  writeFileSync(path, buf);
};

const setupFilm = (t, prefix, files = {}) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  const pkg = files.pkg ?? {
    "live-studio": {
      soundTimeline: "src/timeline/audio.json",
      sfx: "sound/sfx",
    },
  };
  writeFileSync(
    join(dir, "package.json"),
    typeof files.pkg === "string" ? files.pkg : JSON.stringify(pkg),
  );
  writeFileSync(
    join(dir, "src/edit.json"),
    typeof files.edit === "string"
      ? files.edit
      : JSON.stringify(files.edit ?? { end: 2, voice: { lines: [], warp: [] } }),
  );
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    typeof files.audio === "string"
      ? files.audio
      : JSON.stringify(files.audio ?? { voice: false, beds: [], sfx: [] }),
  );
  return dir;
};

const runMix = (cwd, args = [], input) =>
  spawnSync("python", [MIX, ...args], { cwd, input, encoding: "utf8", timeout: 30_000 });

const readSamples = (wavPath) => {
  const r = spawnSync("ffmpeg", ["-v", "error", "-i", wavPath, "-f", "f32le", "-ac", "2", "-"], {
    maxBuffer: 32 * 1024 * 1024,
    timeout: 20_000,
  });
  assert.equal(r.status, 0, String(r.stderr));
  return new Float32Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.byteLength / 4);
};

const sliceRms = (samples, fromSec, toSec) => {
  const a = Math.max(0, Math.floor(fromSec * 48_000) * 2);
  const b = Math.min(samples.length, Math.floor(toSec * 48_000) * 2);
  let sum = 0;
  for (let i = a; i < b; i++) sum += samples[i] * samples[i];
  return b > a ? Math.sqrt(sum / (b - a)) : 0;
};

test("mix.py keeps a quiet bed quiet when several cues share one sound file", (t) => {
  const dir = setupFilm(t, "mix-shared-input-", {
    edit: { end: 4, voice: { lines: [], warp: [] } },
    audio: {
      voice: false,
      beds: [{ name: "bed", from: 0, to: 4, gain: -40, fadeIn: 0, fadeOut: 0 }],
      sfx: [
        { name: "hit", at: 0.5, gain: -90 },
        { name: "hit", at: 1.0, gain: -90 },
        { name: "hit", at: 1.5, gain: -90 },
      ],
    },
  });
  makeWav(join(dir, "sound/sfx/bed.wav"), { dur: 4, freq: 300 });
  makeWav(join(dir, "sound/sfx/hit.wav"), { dur: 0.2, freq: 900 });

  const mixed = runMix(dir, ["--raw", "sound/out.wav"]);
  assert.equal(mixed.status, 0, mixed.stderr);
  const bedAlone = sliceRms(readSamples(join(dir, "sound/out.wav")), 2.5, 3.5);
  const expected = (0.5 / Math.SQRT2) * 10 ** (-40 / 20);
  assert.ok(bedAlone < expected * 2, `bed at -40 dB should stay near ${expected}, got ${bedAlone}`);
});

test("beds[].duck automatically ducks under import-voice, dialogue, and voice-role clips without manual gainKeys", (t) => {
  const dir = setupFilm(t, "mix-duck-import-voice-", {
    edit: { end: 8, voice: { lines: [], warp: [] } },
    audio: {
      narration: "narration",
      voice: false,
      tracks: [
        { id: "t1", name: "Imported" },
        { id: "vrole", name: "Voice", role: "voice" },
      ],
      beds: [{ name: "bed", from: 0, to: 8, gain: 0, fadeIn: 0, fadeOut: 0, duck: 12 }],
      sfx: [
        {
          name: "import-voice-1-aabbcc",
          at: 1,
          length: 1.5,
          gain: -90,
          track: "t1",
        },
        {
          name: "custom-dialogue",
          at: 4.5,
          length: 1,
          gain: -90,
          dialogue: true,
          track: "t1",
        },
        {
          name: "ref-guide",
          at: 6.5,
          length: 1,
          gain: -90,
          guide: true,
          track: "vrole",
        },
      ],
    },
  });
  makeWav(join(dir, "sound/sfx/bed.wav"), { dur: 8, freq: 300 });
  makeWav(join(dir, "sound/sfx/import-voice-1-aabbcc.wav"), { dur: 2, silence: true });
  makeWav(join(dir, "sound/sfx/custom-dialogue.wav"), { dur: 2, silence: true });
  makeWav(join(dir, "sound/sfx/ref-guide.wav"), { dur: 2, silence: true });

  const mixed = runMix(dir, ["--raw", "sound/out.wav"]);
  assert.equal(mixed.status, 0, mixed.stderr);
  const samples = readSamples(join(dir, "sound/out.wav"));
  const fullBefore = sliceRms(samples, 0.1, 0.4);
  const duckedImport = sliceRms(samples, 1.4, 2.1);
  const recoveredMid = sliceRms(samples, 3.6, 3.9);
  const duckedDialogue = sliceRms(samples, 4.8, 5.2);
  const guideUnducked = sliceRms(samples, 6.7, 7.2);
  assert.ok(
    duckedImport < fullBefore * 0.35,
    `expected import-voice ducking: full=${fullBefore}, ducked=${duckedImport}`,
  );
  assert.ok(
    recoveredMid > duckedImport * 2.5,
    `expected bed recovery between clips: mid=${recoveredMid}, ducked=${duckedImport}`,
  );
  assert.ok(
    duckedDialogue < fullBefore * 0.35,
    `expected dialogue ducking: full=${fullBefore}, ducked=${duckedDialogue}`,
  );
  assert.ok(
    guideUnducked > fullBefore * 0.85,
    `guide clip must not duck bed: full=${fullBefore}, guide=${guideUnducked}`,
  );
});

test("beds[] omits fadeIn and fadeOut cleanly and mixes with 0s fades", (t) => {
  const dir = setupFilm(t, "mix-bed-optional-fades-", {
    edit: { end: 2, voice: { lines: [], warp: [] } },
    audio: {
      voice: false,
      beds: [{ name: "bed", from: 0, to: 2, gain: -6 }],
      sfx: [],
    },
  });
  makeWav(join(dir, "sound/sfx/bed.wav"), { dur: 2, freq: 300 });

  const mixed = runMix(dir, ["--raw", "sound/out.wav"]);
  assert.equal(mixed.status, 0, mixed.stderr);
  const rms = sliceRms(readSamples(join(dir, "sound/out.wav")), 0.05, 1.95);
  assert.ok(rms > 0.1, `expected audible bed without fadeIn/fadeOut, got rms=${rms}`);
});
