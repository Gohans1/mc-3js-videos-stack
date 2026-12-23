import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const SOUND = join(resolve(import.meta.dirname, "../.."), "scripts/sound");
export const MIX = join(SOUND, "mix.py");

export const makeWav = (path, { dur = 0.5, freq = 440 } = {}) => {
  mkdirSync(dirname(path), { recursive: true });
  const rate = 48_000;
  const n = Math.floor(rate * dur);
  const buf = Buffer.alloc(44 + n * 4);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 4, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const s = Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 0.3 * 32767);
    buf.writeInt16LE(s, 44 + i * 4);
    buf.writeInt16LE(s, 46 + i * 4);
  }
  writeFileSync(path, buf);
};

export const json = (path, value) => writeFileSync(path, JSON.stringify(value));

export const film = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mix-reuse-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  json(join(dir, "package.json"), {
    "live-studio": {
      sfx: "sound/sfx",
      soundSources: { narration: "assets/public/agent/full_voice.wav" },
      timingTimeline: "src/timeline/timing.json",
    },
  });
  json(join(dir, "src/edit.json"), { end: 3, voice: { lines: [[0.2, 1.2]] } });
  json(join(dir, "src/timeline/timing.json"), {});
  const audio = {
    narration: "narration",
    tracks: [{ id: "fx" }],
    beds: [{ name: "hum", from: 0, to: 3, gain: -20, duck: 6 }],
    sfx: [
      { name: "narration", at: 0, gain: 0, length: 1.5 },
      { name: "hit", at: 0.5, gain: -6, track: "fx" },
      { name: "hit", at: 1.5, gain: -6, rate: 1.5 },
      { name: "hit", at: 2, gain: -9, rate: 0.8 },
    ],
  };
  json(join(dir, "src/timeline/audio.json"), audio);
  makeWav(join(dir, "assets/public/agent/full_voice.wav"), { dur: 1.5, freq: 220 });
  makeWav(join(dir, "sound/sfx/hum.wav"), { dur: 1, freq: 110 });
  makeWav(join(dir, "sound/sfx/hit.wav"), { dur: 0.4, freq: 880 });
  return {
    dir,
    audio,
    save: () => json(join(dir, "src/timeline/audio.json"), audio),
    bytes: (rel) => readFileSync(join(dir, rel)),
  };
};

export const mix = (dir, ...args) => {
  const run = spawnSync("python", [MIX, ...args], { cwd: dir, encoding: "utf8", timeout: 240_000 });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
};
export const reused = (out) => /reused/.test(out);

export const python = (dir, code) => {
  const head = `import json, os, sys\nsys.path.insert(0, sys.argv[1])\n`;
  const run = spawnSync("python", ["-c", head + code, SOUND], {
    cwd: dir,
    encoding: "utf8",
    timeout: 240_000,
  });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split("\n").at(-1));
};

export const BUILD = `import hashlib, mix, mix_cache, spawn, wave
from pathlib import Path
out, store = mix.ROOT / "out.wav", Path("renders/mix_cache")
def build(sfx):
    reused = mix.build(out, [], sfx)
    return [reused, hashlib.sha256(out.read_bytes()).hexdigest()]
`;
