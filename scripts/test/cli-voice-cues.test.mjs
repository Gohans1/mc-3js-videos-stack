import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { setTiming, timingClock } from "../../packages/live-studio/src/timing-state.mjs";
import { voiceFileOf } from "../../packages/live-studio/src/voice-map.mjs";
import { whatsAt } from "../at.ts";
import { buildVoiceCues } from "../voice/cues.ts";

const CUES = resolve(dirname(fileURLToPath(import.meta.url)), "../voice/cues.ts");

const makeWav = (seconds, rate = 16000) => {
  const samples = Math.max(1, Math.round(seconds * rate));
  const dataLen = samples * 2;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataLen, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataLen, 40);
  return buf;
};

const makeFilm = (t, name, withStudioConf = true) => {
  const dir = mkdtempSync(join(tmpdir(), `cli-voice-cues-${name}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  mkdirSync(join(dir, "voice/takes"), { recursive: true });
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  const put = (rel, data) => writeFileSync(join(dir, rel), JSON.stringify(data));
  put(
    "package.json",
    withStudioConf
      ? { name: `probe-${name}`, "live-studio": { soundTimeline: "src/timeline/audio.json", timingTimeline: "src/timeline/timing.json", camTimeline: "src/timeline/cam.json", sfx: "sound/sfx" } }
      : { name: `probe-${name}` },
  );
  writeFileSync(join(dir, "src/scene.ts"), "export const scene = {};\n");
  put("src/edit.json", { end: 10 });
  put("src/timeline/audio.json", { tracks: [{ id: "voice", name: "Voice" }], sfx: [] });
  put("src/timeline/timing.json", {});
  return { dir, put };
};

const runCli = (args, cwd, envExtra = {}) =>
  spawnSync("bun", [CUES, ...args], { cwd, encoding: "utf8", env: { ...process.env, ...envExtra } });

test("voice:cues --text-from-heard exports default preset captions without punctuation on registered text clock and merges coincident words", (t) => {
  const { dir, put } = makeFilm(t, "text-from-heard");
  put("src/timeline/timing.json", { speeds: [{ from: 0, to: 4, rate: 2 }] });
  const original = { items: [{ kind: "text", text: "Original title", from: 5, to: 6 }] };
  put("src/timeline/text.json", original);
  put("voice/mix.wav.words.json", {
    words: [
      { w: "Look,", s: 0.5, e: 0.65 },
      { w: "—", s: 0.66, e: 0.67 },
      { w: "here.", s: 0.68, e: 0.8 },
      { w: "Over", s: 1.1, e: 1.2 },
      { w: "there?!", s: 1.25, e: 1.4 },
    ],
  });
  const result = runCli(["--text-from-heard", "voice/mix.wav.words.json"], dir);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    items: [
      {
        kind: "text",
        preset: "default",
        gen: "voice-cues",
        text: "Look here",
        from: 1,
        to: 1.6,
        highlight: [
          [1, 0],
          [1.36, 1],
        ],
      },
      {
        kind: "text",
        preset: "default",
        gen: "voice-cues",
        text: "Over there",
        from: 2.2,
        to: 2.8,
        highlight: [
          [2.2, 0],
          [2.5, 1],
        ],
      },
    ],
  });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "src/timeline/text.json"), "utf8")), original);

  const plain = runCli(["--text-from-heard", "voice/mix.wav.words.json", "--no-highlight"], dir);
  assert.equal(plain.status, 0, plain.stderr);
  assert.deepEqual(JSON.parse(plain.stdout), {
    items: [
      { kind: "text", preset: "default", gen: "voice-cues", text: "Look here", from: 1, to: 1.6 },
      { kind: "text", preset: "default", gen: "voice-cues", text: "Over there", from: 2.2, to: 2.8 },
    ],
  });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "src/timeline/text.json"), "utf8")), original);

  const assembled = makeFilm(t, "text-from-assembled");
  assembled.put("package.json", { "live-studio": { soundSources: { narr: "sound/narr.wav" } } });
  writeFileSync(join(assembled.dir, "sound/narr.wav"), makeWav(6));
  assembled.put("src/edit.json", { end: 6, takes: [], voice: { lines: [] } });
  assembled.put("src/timeline/audio.json", {
    narration: "narr",
    beds: [],
    sfx: [{ name: "narr", at: 0, length: 6, gain: 0 }],
  });
  assembled.put("renders/live/voice_map.json", {
    lines: [
      {
        s: 0.2,
        e: 1.1,
        text: "Ice cream melts.",
        words: [
          { w: "Ice cream", s: 0.2, e: 0.6 },
          { w: "melts.", s: 0.8, e: 1.1 },
        ],
      },
    ],
  });
  const assembledRes = runCli(["--text"], assembled.dir);
  assert.equal(assembledRes.status, 0, assembledRes.stderr);
  assert.deepEqual(JSON.parse(assembledRes.stdout), {
    items: [
      {
        kind: "text",
        preset: "default",
        gen: "voice-cues",
        text: "Ice cream melts",
        from: 0.2,
        to: 1.1,
        highlight: [
          [0.2, 0],
          [0.4, 1],
          [0.8, 2],
        ],
      },
    ],
  });

  const coins = makeFilm(t, "text-word-boundaries");
  coins.put("voice/mix.wav.words.json", {
    words: [
      { w: "One.", s: 1, e: 1 },
      { w: "Two", s: 1, e: 1.2 },
      { w: "Three", s: 5, e: 5.2 },
    ],
  });
  const coinRes = runCli(["--text-from-heard", "voice/mix.wav.words.json"], coins.dir);
  assert.equal(coinRes.status, 0, coinRes.stderr);
  assert.deepEqual(
    JSON.parse(coinRes.stdout).items.map(({ from, to, text }) => [from, to, text]),
    [
      [1, 1.2, "One Two"],
      [5, 5.2, "Three"],
    ],
  );
});

test("cues honors registered timingTimeline, exclusive word ends, missing/unmapped faults, and does not mutate timingClock", (t) => {
  const { dir, put } = makeFilm(t, "timing-clock");
  const conf = { soundTimeline: "src/timeline/audio.json", camTimeline: "src/timeline/cam.json", sfx: "sound/sfx", soundVault: false };
  put("package.json", { "live-studio": conf });
  put("src/edit.json", { end: 6, voice: { edits: {}, warp: [] }, beats: {} });
  put("src/timeline/cam.json", [{ t: 0, p: [0, 0, 5], l: [0, 0, 0] }]);
  put("src/timeline/audio.json", { narration: "narr", beds: [], sfx: [{ name: "narr", at: 0, length: 6, gain: 0 }] });
  put("src/timeline/timing.json", { speeds: [{ from: 0, to: 6, rate: 2 }] });
  put("renders/live/voice_map.json", {
    lines: [
      { text: "tone tail", s: 2, e: 3, words: [{ w: "tone", s: 2, e: 2.5 }, { w: "tail", s: 2.5, e: 3 }] },
      { text: "next", s: 3, e: 4, words: [{ w: "next", s: 3, e: 4 }] },
    ],
  });
  assert.match(buildVoiceCues(dir).audioFault, /missing/i);
  assert.equal(whatsAt(dir, 2.2).narration, null);

  writeFileSync(join(dir, "sound/sfx/narr.wav"), makeWav(6));
  assert.equal(buildVoiceCues(dir).duration, 6);
  assert.equal(whatsAt(dir, 2.5).narration.word, "tail");
  assert.equal(whatsAt(dir, 3).narration.word, "next");
  assert.equal(whatsAt(dir, 4).narration, null);

  put("package.json", { "live-studio": { ...conf, timingTimeline: "src/timeline/timing.json" } });
  t.after(() => setTiming({}, 0));
  setTiming({ freezes: [{ at: 1, duration: 7 }] }, 42);
  const beforeDur = timingClock.duration;
  const cues = buildVoiceCues(dir);
  assert.equal(cues.duration, 3);
  assert.deepEqual(cues.lines[0].s, 1);
  assert.equal(timingClock.duration, beforeDur);

  const unmapped = makeFilm(t, "unmapped");
  unmapped.put("src/edit.json", { end: 3 });
  const vf = voiceFileOf(unmapped.dir);
  mkdirSync(dirname(vf), { recursive: true });
  writeFileSync(vf, makeWav(2));
  assert.match(buildVoiceCues(unmapped.dir).audioFault, /word.*tim/i);
});

test("reordered main clips, warp, speed, freezes, and finite vs repeated bricks map to heard seconds", (t) => {
  const { dir, put } = makeFilm(t, "three-clock");
  writeFileSync(join(dir, "renders/live/full_voice.wav"), makeWav(10));
  put("src/edit.json", { end: 10, voice: { warp: [[0, 0], [4, 2], [10, 8]] } });
  put("renders/live/voice_map.json", {
    lines: [
      { s: 0.5, e: 2.5, text: "early warped", words: [{ w: "early", s: 0.5, e: 1.5 }, { w: "warped", s: 1.5, e: 2.5 }] },
      { s: 6.0, e: 8.0, text: "later clip", words: [{ w: "later", s: 6.0, e: 7.0 }, { w: "clip", s: 7.0, e: 8.0 }] },
    ],
  });
  put("src/timeline/timing.json", {
    main: [{ id: "b", kind: "clip", sourceFrom: 4, sourceTo: 8 }, { id: "g", kind: "gap", duration: 1 }, { id: "a", kind: "clip", sourceFrom: 0, sourceTo: 4 }],
    speeds: [{ from: 4, to: 8, rate: 2 }],
    freezes: [{ at: 1, duration: 1 }],
  });
  const cues = buildVoiceCues(dir);
  assert.deepEqual(cues.lines.map((l) => [l.text, l.s, l.e, l.speed]), [["later clip", 1, 2, 2], ["early warped", 3.5, 5.5, 1]]);

  const rep = makeFilm(t, "finite-brick");
  writeFileSync(join(rep.dir, "sound/sfx/tone.wav"), makeWav(1));
  rep.put("src/edit.json", { end: 4 });
  rep.put("src/timeline/timing.json", { main: [{ id: "a", kind: "clip", sourceFrom: 0, sourceTo: 2 }, { id: "b", kind: "clip", sourceFrom: 0, sourceTo: 2 }] });
  rep.put("renders/live/voice_map.json", { lines: [{ text: "hello", s: 0.1, e: 0.8, words: [{ w: "hello", s: 0.1, e: 0.8 }] }] });
  rep.put("src/timeline/audio.json", { narration: "tone", beds: [], sfx: [{ name: "tone", at: 0, length: 1, gain: 0 }] });
  assert.deepEqual(buildVoiceCues(rep.dir).lines.map((l) => [l.s, l.e]), [[0.1, 0.8]]);
  rep.put("src/timeline/audio.json", { narration: "tone", beds: [], sfx: [{ name: "tone", at: 0, length: 4, gain: 0 }] });
  assert.deepEqual(buildVoiceCues(rep.dir).lines.map((l) => [l.s, l.e]), [[0.1, 0.8], [2.1, 2.8]]);
});

test("muted tracks, per-clip muted, selected EOF, sub-ms edit.end trimming, and choices guards", (t) => {
  const { dir, put } = makeFilm(t, "muted-eof");
  writeFileSync(join(dir, "sound/sfx/narr.wav"), makeWav(2));
  writeFileSync(join(dir, "sound/sfx/alt.wav"), makeWav(0.5));
  put("src/edit.json", { end: 3 });
  put("renders/live/voice_map.json", {
    lines: [
      { text: "early", s: 0.1, e: 0.3, words: [{ w: "early", s: 0.1, e: 0.3 }] },
      { text: "late", s: 0.6, e: 0.9, words: [{ w: "late", s: 0.6, e: 0.9 }] },
    ],
  });
  put("src/timeline/audio.json", { narration: "narr", beds: [], sfx: [{ name: "narr", at: 0, length: 2, gain: 0, try: ["alt"] }] });
  put("choices.json", { narr: { set: "alt" } });
  assert.deepEqual(buildVoiceCues(dir).lines.map((l) => l.text), ["early"]);

  put("src/timeline/audio.json", { narration: "narr", tracks: [{ id: "voice", mute: true }], sfx: [{ name: "narr", track: "voice", at: 0 }] });
  put("choices.json", { narr: { set: "off" } });
  assert.equal(buildVoiceCues(dir).voiceOff, true);

  put("choices.json", {});
  put("src/timeline/audio.json", { narration: "narr", beds: [], sfx: [{ name: "narr", at: 0, length: 2, muted: true }] });
  assert.equal(buildVoiceCues(dir).voiceClipMuted, true);

  const sub = makeFilm(t, "sub-ms");
  writeFileSync(join(sub.dir, "renders/live/full_voice.wav"), makeWav(5));
  sub.put("src/edit.json", { end: 2.0004 });
  sub.put("renders/live/voice_map.json", {
    lines: [
      { s: 0, e: 1.5, text: "kept", words: [{ w: "kept", s: 0, e: 1.5 }] },
      { s: 2.0, e: 4.0, text: "tail", words: [{ w: "tail", s: 2, e: 4 }] },
    ],
  });
  assert.equal(buildVoiceCues(sub.dir).lines.length, 1);

  const outside = mkdtempSync(join(tmpdir(), "cli-voice-cues-out-"));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  writeFileSync(join(outside, "choices.json"), JSON.stringify({ narr: { set: "off" } }));
  rmSync(join(dir, "choices.json"));
  try {
    symlinkSync(join(outside, "choices.json"), join(dir, "choices.json"));
    assert.throws(() => buildVoiceCues(dir), /inside|outside|escape|choices/i);
  } catch (e) {
    if (!e || typeof e !== "object" || e.code !== "EPERM") throw e;
  }

  writeFileSync(join(dir, "choices.json"), "{bad json");
  assert.equal(runCli([], dir).status, 1);
  assert.equal(runCli(["--json"], outside, { LIVE_PROJECT: sub.dir }).status, 0);
});

test("buildVoiceCues drops a cut word that only a sliver shorter than a frame survives", (t) => {
  const { dir, put } = makeFilm(t, "sliver");
  put("renders/live/voice_map.json", {
    lines: [
      {
        s: 0,
        e: 1.5,
        text: "mountain lion hides",
        words: [
          { w: "mountain", s: 0, e: 0.5 },
          { w: "lion", s: 0.5, e: 1 },
          { w: "hides", s: 1, e: 1.5 },
        ],
      },
    ],
  });
  put("src/timeline/timing.json", { cuts: [{ from: 0.51, to: 0.99 }] });
  for (const edit of [{ end: 10 }, {}]) {
    put("src/edit.json", edit);
    const heard = buildVoiceCues(dir).lines;
    assert.deepEqual(heard.flatMap((l) => l.words.map((w) => w.w)), ["mountain", "hides"]);
    assert.ok(heard.every((l) => !l.text.includes("lion")), heard.map((l) => l.text).join(" | "));
  }
});

test("voice:cues prints every word with its heard second, and its scene second where Speed sets them apart", (t) => {
  const { dir, put } = makeFilm(t, "plain-words");
  writeFileSync(join(dir, "sound/sfx/narr.wav"), makeWav(6));
  put("src/timeline/audio.json", { narration: "narr", beds: [], sfx: [{ name: "narr", at: 0, length: 6, gain: 0 }] });
  put("renders/live/voice_map.json", {
    lines: [{ s: 0.5, e: 4.5, words: [{ w: "deer", s: 0.5, e: 1 }, { w: "runs", s: 4, e: 4.5 }] }],
  });
  put("src/timeline/timing.json", { speeds: [{ from: 2, to: 4, rate: 2 }] });
  const result = runCli([], dir);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /(^|\s)0\.50 deer(\s|$)/m);
  assert.match(result.stdout, /(^|\s)3\.00\/4\.00 runs(\s|$)/m);
});
