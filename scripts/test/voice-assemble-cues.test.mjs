import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

import { voiceFileOf } from "../../packages/live-studio/src/voice-map.mjs";
import { runAssemble } from "../voice/assemble.ts";
import { buildVoiceCues } from "../voice/cues.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const MIX = join(ROOT, "scripts/sound/mix.py");

const makeTinyWavBuffer = (secs = 0.25, rate = 8000) => {
  const n = Math.max(1, Math.floor(rate * secs));
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  return buf;
};

const mkTemp = (t, prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("runAssemble preserves phrase bricks and blocks soundSources traversal", async (t) => {
  const dir = mkTemp(t, "voice-assemble-");
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "voice/takes"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  const audioBytes = makeTinyWavBuffer(0.6);
  writeFileSync(join(dir, "voice/takes/01.wav"), audioBytes);
  writeFileSync(
    join(dir, "voice/takes/01.wav.words.json"),
    JSON.stringify({
      dur: 0.6,
      words: [
        { w: "First", s: 0.05, e: 0.25 },
        { w: "brick", s: 0.3, e: 0.55 },
      ],
    }),
  );
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      "live-studio": {
        soundTimeline: "src/timeline/audio.json",
        timingTimeline: "src/timeline/timing.json",
      },
    }),
  );
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({ end: 3, takes: [{ id: "01", text: "First brick" }], voice: { gap: 0.2 } }),
  );
  writeFileSync(join(dir, "src/timeline/timing.json"), "{}");
  writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify({ beds: [], sfx: [] }));

  await runAssemble({ cwd: dir, args: ["--clips"] });
  const audioAfter = JSON.parse(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"));
  assert.equal(audioAfter.narration, "narration");
  assert.equal(
    audioAfter.sfx.some((s) => s.name === "narration"),
    true,
  );

  const escDir = mkTemp(t, "voice-assemble-esc-");
  mkdirSync(join(escDir, "src/timeline"), { recursive: true });
  mkdirSync(join(escDir, "voice/takes"), { recursive: true });
  writeFileSync(join(escDir, "voice/takes/01.wav"), audioBytes);
  writeFileSync(
    join(escDir, "voice/takes/01.wav.words.json"),
    JSON.stringify({ dur: 0.6, words: [{ w: "Hi.", s: 0.05, e: 0.25 }] }),
  );
  writeFileSync(
    join(escDir, "package.json"),
    JSON.stringify({
      "live-studio": {
        soundTimeline: "src/timeline/audio.json",
        soundSources: { voice: "../../outside.wav" },
      },
    }),
  );
  writeFileSync(
    join(escDir, "src/edit.json"),
    JSON.stringify({ takes: [{ id: "01", text: "Hi." }] }),
  );
  writeFileSync(
    join(escDir, "src/timeline/audio.json"),
    JSON.stringify({ narration: "voice", beds: [], sfx: [] }),
  );
  await assert.rejects(runAssemble({ cwd: escDir, args: [] }), /escap|outside|project|Unsafe/i);
});

test("buildVoiceCues handles .ogg duration, voice:false, choices.json try swaps, layerKinds.voice tail gap, and unplaced mtime", (t) => {
  const dir = mkTemp(t, "voice-cues-");
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  mkdirSync(join(dir, "voice/takes"), { recursive: true });

  const ffOgg = spawnSync(
    "ffmpeg",
    ["-v", "error", "-f", "lavfi", "-i", "sine=d=3", "sound/voice.ogg"],
    { cwd: dir },
  );
  assert.equal(ffOgg.status, 0, String(ffOgg.stderr));
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      "live-studio": {
        sfx: "sound/sfx",
        soundTimeline: "src/timeline/audio.json",
        timingTimeline: "src/timeline/timing.json",
        soundSources: { voice: "sound/voice.ogg" },
      },
    }),
  );
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({
      end: 10,
      voice: {
        warp: [
          [0, 0],
          [10, 6],
        ],
      },
    }),
  );
  writeFileSync(join(dir, "src/timeline/timing.json"), "{}");
  writeFileSync(
    join(dir, "renders/live/voice_map.json"),
    JSON.stringify({ lines: [{ s: 0, e: 2, text: "a", words: [] }] }),
  );
  assert.equal(buildVoiceCues(dir).duration, 6);

  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 10 }));
  writeFileSync(
    join(dir, "src/timeline/timing.json"),
    JSON.stringify({
      freezes: [{ at: 3, duration: 5 }],
      layerKinds: { voice: { base: {}, changes: [] } },
    }),
  );
  writeFileSync(
    join(dir, "renders/live/voice_map.json"),
    JSON.stringify({
      lines: [
        { s: 0, e: 2, text: "a", words: [] },
        { s: 4, e: 6, text: "b", words: [] },
      ],
    }),
  );
  const tailCues = buildVoiceCues(dir);
  assert.equal(tailCues.duration, 15);
  assert.deepEqual(tailCues.gaps.at(-1), { from: 6, to: 15, dur: 9, afterLine: 1 });

  writeFileSync(join(dir, "sound/sfx/narr.wav"), makeTinyWavBuffer(5));
  writeFileSync(join(dir, "sound/sfx/narr_alt.wav"), makeTinyWavBuffer(4));
  writeFileSync(join(dir, "src/timeline/timing.json"), "{}");
  writeFileSync(join(dir, "choices.json"), JSON.stringify({ narr: { set: "narr_alt" } }));
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({
      narration: "narr",
      beds: [],
      sfx: [
        { name: "narr", try: ["narr_alt"], at: 1, start: 2, gain: 0 },
        { name: "narr", at: 6, start: 2, length: 2, gain: 0 },
      ],
    }),
  );
  writeFileSync(
    join(dir, "renders/live/voice_map.json"),
    JSON.stringify({
      lines: [
        { s: 0.5, e: 1.5, text: "first", words: [{ w: "first", s: 0.5, e: 1.5 }] },
        { s: 2.5, e: 3.5, text: "second", words: [{ w: "second", s: 2.5, e: 3.5 }] },
      ],
    }),
  );
  assert.deepEqual(
    buildVoiceCues(dir).lines.map((l) => [l.text, l.s, l.e]),
    [
      ["first", 1.5, 2.5],
      ["second", 3.5, 4.5],
      ["second", 6.5, 7.5],
    ],
  );

  rmSync(join(dir, "choices.json"));
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({ voice: false, beds: [], sfx: [] }),
  );
  assert.equal(buildVoiceCues(dir).lines.length, 0);

  writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify({ beds: [], sfx: [] }));
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({
      end: 2,
      takes: [
        { id: "01", text: "a" },
        { id: "02", text: "b" },
      ],
    }),
  );
  writeFileSync(join(dir, "voice/takes/01.wav"), makeTinyWavBuffer(0.2));
  writeFileSync(join(dir, "voice/takes/02.mp3"), "mp3");
  const wav = voiceFileOf(dir);
  mkdirSync(dirname(wav), { recursive: true });
  writeFileSync(wav, "old");
  utimesSync(wav, new Date(2020, 0, 1), new Date(2020, 0, 1));
  utimesSync(join(dir, "voice/takes/01.wav"), new Date(2019, 0, 1), new Date(2019, 0, 1));
  assert.deepEqual(buildVoiceCues(dir).unplaced, ["02"]);
});

test("mix.py rejects non-allowlisted ffmpeg audio filters", (t) => {
  const dir = mkTemp(t, "voice-mix-sec-");
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  writeFileSync(join(dir, "sound/sfx/hit.wav"), makeTinyWavBuffer(0.5, 48000));
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      "live-studio": { soundTimeline: "src/timeline/audio.json", sfx: "sound/sfx" },
    }),
  );
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 1 }));
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({
      voice: false,
      beds: [],
      sfx: [{ name: "hit", at: 0, gain: 0, filters: ["firequalizer=dumpfile=/tmp/x"] }],
    }),
  );
  const res = spawnSync("python", [MIX, "--raw", "out.wav"], { cwd: dir, encoding: "utf8" });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /disallowed|allow|filter/i);
});

test("runAssemble enables audio.voice when writing narration bricks and honors --gap", async (t) => {
  const dir = mkTemp(t, "voice-assemble-gap-");
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "voice/takes"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  const wav = makeTinyWavBuffer(0.6);
  for (const id of ["01", "02"]) {
    writeFileSync(join(dir, `voice/takes/${id}.wav`), wav);
    writeFileSync(
      join(dir, `voice/takes/${id}.wav.words.json`),
      JSON.stringify({ dur: 0.6, words: [{ w: `Take${id}`, s: 0.05, e: 0.35 }] }),
    );
  }
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      "live-studio": { soundTimeline: "src/timeline/audio.json" },
    }),
  );
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({
      end: 3,
      takes: [
        { id: "01", text: "Take01" },
        { id: "02", text: "Take02" },
      ],
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({ narration: "narration", voice: false, voiceGain: 0, beds: [], sfx: [] }),
  );

  await assert.rejects(
    runAssemble({ cwd: dir, args: ["--gap", "-0.1"] }),
    /gap|non-negative|number/i,
  );
  await runAssemble({ cwd: dir, args: ["--gap", "0.05"] });
  const audioAfter = JSON.parse(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"));
  assert.equal(audioAfter.voice, true);
  const narClips = audioAfter.sfx.filter((s) => s.name === "narration");
  assert.equal(narClips.length, 2);
  assert.ok(
    narClips[1].at <= 0.45,
    `expected second brick tightened with --gap 0.05, got ${narClips[1].at}`,
  );
});
