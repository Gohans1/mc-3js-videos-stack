import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { Trials } from "../../packages/live-studio/src/contract.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const SOUND = join(ROOT, "scripts/sound");
const MIX = join(SOUND, "mix.py");
const BEATS = join(SOUND, "beats.py");

const makeWav = (path, { dur = 0.5, freq = 440, silence = false, amp = 0.5, rate = 48_000 } = {}) => {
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

const makeMp4 = (path, { dur = 1, w = 64, h = 64, fps = 24 } = {}) => {
  mkdirSync(dirname(path), { recursive: true });
  const args = [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=black:s=${w}x${h}:r=${fps}:d=${dur}`,
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    path,
  ];
  const r = spawnSync("ffmpeg", args, { encoding: "utf8", timeout: 15_000 });
  assert.equal(r.status, 0, r.stderr);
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
  writeFileSync(join(dir, "package.json"), typeof files.pkg === "string" ? files.pkg : JSON.stringify(pkg));
  writeFileSync(
    join(dir, "src/edit.json"),
    typeof files.edit === "string" ? files.edit : JSON.stringify(files.edit ?? { end: 2, voice: { lines: [], warp: [] } }),
  );
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    typeof files.audio === "string" ? files.audio : JSON.stringify(files.audio ?? { voice: false, beds: [], sfx: [] }),
  );
  if (files.choices !== undefined) {
    writeFileSync(
      join(dir, "choices.json"),
      typeof files.choices === "string" ? files.choices : JSON.stringify(files.choices),
    );
  }
  if (files.timing !== undefined) {
    writeFileSync(
      join(dir, "src/timeline/timing.json"),
      typeof files.timing === "string" ? files.timing : JSON.stringify(files.timing),
    );
  }
  return dir;
};

const runMixAsync = (cwd, args = []) =>
  new Promise((done, reject) => {
    const c = spawn("python", [MIX, ...args], { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "",
      stderr = "";
    c.stdout.on("data", (d) => (stdout += d));
    c.stderr.on("data", (d) => (stderr += d));
    c.on("error", reject);
    c.on("close", (status) => done({ status, stdout, stderr }));
  });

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

test("mix.py security and input validation: traversal, malformed files, bad rates, negative timing, filter injection", (t) => {
  const escDir = setupFilm(t, "mix-sec-");
  const outsideWav = join(tmpdir(), `outside-mix-${Date.now()}.wav`);
  makeWav(outsideWav);
  t.after(() => rmSync(outsideWav, { force: true }));

  const checkExit = (pkgOverride, audioOverride, args = ["--raw", "out.wav"]) => {
    writeFileSync(join(escDir, "package.json"), JSON.stringify(pkgOverride));
    writeFileSync(join(escDir, "src/timeline/audio.json"), JSON.stringify(audioOverride));
    return runMix(escDir, args);
  };

  assert.notEqual(
    checkExit(
      { "live-studio": { soundTimeline: "src/timeline/audio.json", soundSources: { bad: "../../outside.wav" } } },
      { voice: false, beds: [], sfx: [{ name: "bad", at: 0, gain: 0 }] },
    ).status,
    0,
  );
  assert.notEqual(
    checkExit(
      { "live-studio": { soundTimeline: "src/timeline/audio.json", sfx: "sound/sfx" } },
      { voice: false, beds: [], sfx: [{ name: "hit", at: 0, rate: 0, gain: 0 }] },
    ).status,
    0,
  );
  assert.notEqual(
    checkExit(
      { "live-studio": { soundTimeline: "src/timeline/audio.json", sfx: "sound/sfx" } },
      { voice: false, beds: [], sfx: [{ name: "hit", at: -1, gain: 0 }] },
    ).status,
    0,
  );
  makeWav(join(escDir, "sound/sfx/hit.wav"));
  assert.notEqual(
    checkExit(
      { "live-studio": { soundTimeline: "src/timeline/audio.json", sfx: "sound/sfx" } },
      { voice: false, beds: [], sfx: [{ name: "hit", at: 0, gain: 0, filters: ["volume=1\n;null"] }] },
    ).status,
    0,
  );
  assert.notEqual(
    runMix(escDir, ["--raw", "../escape.wav"]).status,
    0,
  );

  const helpRes = runMix(escDir, ["--help"]);
  assert.equal(helpRes.status, 0);
  assert.equal(runMix(escDir, ["--unknown-flag"]).status, 2);

  const bomDir = setupFilm(t, "mix-bom-", {
    pkg: `\uFEFF${JSON.stringify({ "live-studio": { timingTimeline: "src/timeline/timing.json" } })}`,
    edit: `\uFEFF${JSON.stringify({ end: 1 })}`,
    audio: `\uFEFF${JSON.stringify({ beds: [], sfx: [{ name: "note", at: 0, gain: 0 }] })}`,
    timing: `\uFEFF{}`,
  });
  makeWav(join(bomDir, "sound/sfx/note.wav"));
  const bomRes = runMix(bomDir, ["--raw", "sound/out.wav"]);
  assert.equal(bomRes.status, 0, bomRes.stdout + bomRes.stderr);
  assert.equal(readFileSync(join(bomDir, "sound/out.wav")).subarray(0, 4).toString(), "RIFF");
});

test("match-ref rejects reversed cue windows and aligns longer candidates inside cues", (t) => {
  const dir = setupFilm(t, "match-ref-");
  makeWav(join(dir, "sound/sfx/ref.wav"));
  makeWav(join(dir, "sound/sfx/candidate.wav"));
  writeFileSync(
    join(dir, "match.json"),
    `\uFEFF${JSON.stringify({
      reference: "sound/sfx/ref.wav",
      pools: { clicks: ["sound/sfx/candidate.wav"] },
      cues: [{ id: "click", pool: "clicks", from: 0.4, to: 0.2, at: 1 }],
    })}`,
  );
  const bad = runMix(dir, ["match-ref", "match.json"]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /click.*from.*before.*to/i);

  const r = spawnSync(
    "python",
    [
      "-c",
      "import json,sys;sys.path.insert(0,sys.argv[1]);from match_ref import proposal;" +
        "cue={'from':12.2,'to':12.9,'at':14};ref={'peak_at':0.4,'true_peak_dbtp':-18};" +
        "long={'duration':2.5,'peak_at':1.8,'true_peak_dbtp':-10};quick={**long,'peak_at':0.2};" +
        "print(json.dumps([proposal(cue,ref,long),proposal(cue,ref,quick)]))",
      SOUND,
    ],
    { encoding: "utf8", timeout: 10_000 },
  );
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [
    { at: 14, start: 1.4, length: 0.7 },
    { at: 14.2, start: 0, length: 0.5 },
  ]);
});

test("mix.py partial narration swaps and reordered narration brick ducking", (t) => {
  const dir = setupFilm(t, "mix-clock-", {
    pkg: { "live-studio": { soundTimeline: "src/timeline/audio.json", timingTimeline: "src/timeline/timing.json", sfx: "sound/sfx" } },
    edit: { end: 4, voice: { lines: [], warp: [] } },
    timing: { freezes: [{ at: 0.5, duration: 1 }], layerKinds: { sfx: { base: {}, changes: [] } } },
    choices: { narr: { set: "alt" } },
    audio: {
      narration: "narr",
      beds: [],
      sfx: [
        { name: "narr", at: 0.75, length: 0.2, gain: 0, try: ["alt"] },
        { name: "narr", at: 2, length: 0.2, gain: 0 },
      ],
    },
  });
  makeWav(join(dir, "sound/sfx/narr.wav"));
  makeWav(join(dir, "sound/sfx/alt.wav"));
  const r1 = runMix(dir);
  assert.equal(r1.status, 0, r1.stderr);
  const s1 = readSamples(join(dir, "sound/mix.wav"));
  assert.ok(sliceRms(s1, 0.77, 0.9) < 1e-5);
  assert.ok(sliceRms(s1, 1.77, 1.9) > 0.05);
  assert.ok(sliceRms(s1, 3.02, 3.15) > 0.05);

  const duckDir = setupFilm(t, "mix-duck-", {
    pkg: { "live-studio": { soundTimeline: "src/timeline/audio.json", timingTimeline: "src/timeline/timing.json", sfx: "sound/sfx" } },
    edit: { end: 12, voice: { lines: [[5, 5.5]], warp: [] } },
    timing: {
      main: [
        { id: "b", kind: "clip", sourceFrom: 4, sourceTo: 8 },
        { id: "a", kind: "clip", sourceFrom: 0, sourceTo: 4 },
        { id: "c", kind: "clip", sourceFrom: 8, sourceTo: 12 },
      ],
      layerKinds: { audio: { base: {}, changes: [] } },
    },
    audio: {
      narration: "narr",
      beds: [{ name: "bed", from: 0, to: 12, gain: -10, fadeIn: 0, fadeOut: 0, duck: 18 }],
      sfx: [{ name: "narr", at: 0, length: 8, gain: 0 }],
    },
  });
  makeWav(join(duckDir, "sound/sfx/bed.wav"), { dur: 12 });
  makeWav(join(duckDir, "sound/sfx/narr.wav"), { dur: 8, silence: true });
  assert.equal(runMix(duckDir).status, 0);
  const s2 = readSamples(join(duckDir, "sound/mix.wav"));
  assert.ok(sliceRms(s2, 9.1, 9.4) < sliceRms(s2, 1.1, 1.4) * 0.2);
});

test("mix.py studio reporting failure, corrupt input preservation, guide gate, and mux metadata", async (t) => {
  const dir = setupFilm(t, "mix-mux-", {
    edit: { end: 1.5, voice: { lines: [], warp: [] } },
    audio: { voice: false, beds: [], sfx: [{ name: "tone", at: 0.1, length: 0.4, gain: 0, guide: true }] },
  });
  makeWav(join(dir, "sound/sfx/tone.wav"), { dur: 0.6 });
  makeMp4(join(dir, "renders/draft_video.mp4"), { dur: 1.5 });
  makeMp4(join(dir, "renders/final_video.mp4"), { dur: 1.5 });

  const events = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try {
        events.push(JSON.parse(body));
      } catch {
        events.push(body);
      }
      res.writeHead(200);
      res.end("ok");
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  writeFileSync(join(dir, "renders/live/studio.json"), JSON.stringify({ port: addr.port }));

  const draftRes = await runMixAsync(dir, ["renders/draft_video.mp4"]);
  assert.equal(draftRes.status, 0, draftRes.stderr);
  assert.equal(existsSync(join(dir, "renders/draft.mp4")), true);
  assert.equal(events.length > 0, true);

  const finalBlocked = runMix(dir, ["renders/final_video.mp4"]);
  assert.notEqual(finalBlocked.status, 0);
  assert.match(finalBlocked.stderr, /guide/i);

  const prevMix = readFileSync(join(dir, "sound/mix.wav"));
  writeFileSync(join(dir, "sound/sfx/tone.wav"), "corrupt-bytes");
  const corruptRes = runMix(dir, ["--raw", "sound/mix.wav"]);
  assert.notEqual(corruptRes.status, 0);
  assert.deepEqual(readFileSync(join(dir, "sound/mix.wav")), prevMix);
});

test("process.py and beats.py reject invalid trim bounds, zero span, and micro loops", (t) => {
  const dir = setupFilm(t, "sound-proc-");
  const wav = join(dir, "in.wav");
  makeWav(wav, { dur: 0.5 });

  const pyBad = spawnSync(
    "python",
    [
      "-c",
      `import sys;sys.path.insert(0,sys.argv[1]);import process\n` +
        `for s in [{},{'duration':-1},{'duration':0.2,'rate':0}]:\n` +
        `  try:\n    process.filters(s)\n    raise SystemExit(1)\n` +
        `  except ValueError:\n    pass`,
      SOUND,
    ],
    { encoding: "utf8" },
  );
  assert.equal(pyBad.status, 0, pyBad.stderr);

  const beatsBad = spawnSync("python", [BEATS, wav, "--from", "0.2", "--to", "0.2"], { cwd: dir, encoding: "utf8" });
  assert.notEqual(beatsBad.status, 0);
});

test("mix.py validates malformed edit.voice.lines alongside check.mjs, writes Trials, and honors per-clip muted", (t) => {
  const dir = setupFilm(t, "mix-trials-", {
    pkg: {
      "live-studio": {
        soundTimeline: "src/timeline/audio.json",
        timingTimeline: "src/timeline/timing.json",
        sfx: "sound/sfx",
        soundVault: false,
      },
    },
    edit: { end: 2, voice: { edits: {}, warp: [], lines: ["broken"] }, beats: {} },
    timing: { speeds: [{ from: 0, to: 2, rate: 1 }] },
  });
  writeFileSync(join(dir, "src/scene.ts"), "");
  const checked = spawnSync("bun", [join(ROOT, "packages/live-studio/check.mjs"), "--json"], {
    cwd: dir,
    encoding: "utf8",
    timeout: 10_000,
  });
  const badMix = runMix(dir, ["--raw", "out.wav"]);
  assert.equal(checked.status, 1, checked.stdout + checked.stderr);
  assert.equal(badMix.status, 1);
  assert.doesNotMatch(badMix.stderr, /Traceback/);
  assert.match(badMix.stderr, /voice\.lines/);

  makeWav(join(dir, "sound/sfx/tone.wav"), { dur: 1 });
  makeWav(join(dir, "sound/sfx/alt.wav"), { dur: 1, silence: true });
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 1.5, voice: { edits: {}, warp: [], lines: [[0, 1]] }, beats: {} }));
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({
      voice: false,
      beds: [{ name: "tone", from: 0, to: 0.3, gain: 0, fadeIn: 0, fadeOut: 0, try: ["alt"] }],
      sfx: [],
    }),
  );
  const okMix = runMix(dir, ["--raw", "renders/live/mix.webm"]);
  assert.equal(okMix.status, 0, okMix.stderr);
  const trials = JSON.parse(readFileSync(join(dir, "renders/live/trials.json"), "utf8"));
  assert.equal(Trials.safeParse(trials).success, true);
  assert.deepEqual(
    trials.tone.options.map((o) => o.id),
    ["tone", "alt"],
  );

  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({
      voice: false,
      tracks: [{ id: "sfx-1", name: "SFX" }],
      beds: [],
      sfx: [
        { name: "tone", at: 0.05, length: 0.35, gain: 0, track: "sfx-1", muted: true },
        { name: "tone", at: 0.7, length: 0.35, gain: 0, track: "sfx-1" },
      ],
    }),
  );
  assert.equal(runMix(dir, ["--raw", "renders/live/mix.webm"]).status, 0);
  const s = readSamples(join(dir, "renders/live/mix.webm"));
  assert.ok(sliceRms(s, 0.1, 0.35) < 0.0001);
  assert.ok(sliceRms(s, 0.75, 0.95) > 0.001);

  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({ voice: false, beds: [], sfx: [{ name: "tone", at: 0.1, gain: 0, muted: "yes" }] }),
  );
  const badMuted = runMix(dir, ["--raw", "renders/live/mix.webm"]);
  assert.equal(badMuted.status, 1);
  assert.match(badMuted.stderr, /muted must be boolean/);

  const denseDir = setupFilm(t, "mix-dense-gain-", {
    audio: {
      voice: false,
      beds: [],
      sfx: [
        {
          name: "tone",
          at: 0,
          length: 1.5,
          gain: 0,
          gainKeys: Array.from({ length: 140 }, (_, i) => ({ t: i / 100, gain: i % 2 === 0 ? 0 : -18 })),
        },
      ],
    },
  });
  makeWav(join(denseDir, "sound/sfx/tone.wav"), { freq: 800, dur: 1.5 });
  const denseRes = runMix(denseDir, ["--raw", "sound/out.wav"]);
  assert.equal(denseRes.status, 0, denseRes.stdout + denseRes.stderr);
  const denseSamples = readSamples(join(denseDir, "sound/out.wav"));
  assert.ok(sliceRms(denseSamples, 0.999, 1.001) > 4 * sliceRms(denseSamples, 1.009, 1.011));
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
