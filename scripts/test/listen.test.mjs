import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SOUND = resolve(dirname(fileURLToPath(import.meta.url)), "../../dist/bin/sound.exe");

const makeWav = (file, expr, dur = 4) => {
  mkdirSync(dirname(file), { recursive: true });
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `aevalsrc=${expr}:s=48000:c=stereo:d=${dur}`, "-c:a", "pcm_s16le", file]);
  assert.equal(r.status, 0, String(r.stderr));
};

const writeFilm = (dir, { end = 4, pkg = {}, audio, timing, edit } = {}) => {
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "renders"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "");
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify(edit ?? { end, voice: { warp: [], lines: [] } }));
  writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify(audio ?? { lufs: -14, drive: 0, voice: false, beds: [], sfx: [] }));
  if (timing !== undefined) writeFileSync(join(dir, "src/timeline/timing.json"), JSON.stringify(timing));
};

const runListen = (cwd, args = [], env = process.env) =>
  spawnSync(SOUND, ["listen", ...args], { cwd, encoding: "utf8", env });

test("listen CLI validates timelines/flags and tracks stems/partial-alts on choices.json", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listen-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  makeWav(join(dir, "sound/sfx/narr.wav"), "0.2*sin(2*PI*440*t)", 1);
  makeWav(join(dir, "sound/sfx/alt.wav"), "0.2*sin(2*PI*440*t)", 1);
  makeWav(join(dir, "sound/sfx/hit.wav"), "0.25*sin(2*PI*600*t)", 1.5);
  writeFilm(dir, {
    end: 2,
    pkg: { name: "t", "live-studio": { soundTimeline: "src/timeline/audio.json", timingTimeline: "src/timeline/timing.json" } },
    timing: { cuts: [{ from: 0.4, to: 1.0 }], speeds: [], freezes: [] },
    audio: {
      narration: "narr",
      beds: [],
      sfx: [
        { name: "narr", at: 0, length: 0.4, gain: 0, try: ["alt"] },
        { name: "hit", at: 1.1, start: 0.3, rate: 2.0, gain: -12 },
      ],
    },
  });
  writeFileSync(join(dir, "choices.json"), JSON.stringify({ narr: { set: "alt" } }));

  const r = runListen(dir, ["--at", "0.5"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(runListen(dir, ["--at", "9"]).status, 2);

  writeFileSync(join(dir, "choices.json"), JSON.stringify({ narr: { set: "alt" }, hit: { set: "off" } }));
  assert.equal(runListen(dir, ["--at", "0.5"]).status, 0);
  assert.equal(JSON.parse(readFileSync(join(dir, "renders/listen_stems/stamp.json"), "utf8")).hits.length, 0);
});

test("mix and listen fail cleanly on missing video or corrupt edit.json", (t) => {
  const mixDir = mkdtempSync(join(tmpdir(), "listen-novid-"));
  t.after(() => rmSync(mixDir, { recursive: true, force: true }));
  mkdirSync(join(mixDir, "renders"));
  writeFileSync(join(mixDir, "renders/draft_video.mp4"), "x");
  assert.match(spawnSync(SOUND, ["mix", "renders/nope.mp4"], { cwd: mixDir, encoding: "utf8" }).stderr, /draft_video\.mp4/);

  const badJsonDir = mkdtempSync(join(tmpdir(), "listen-badjson-"));
  t.after(() => rmSync(badJsonDir, { recursive: true, force: true }));
  writeFilm(badJsonDir, { end: 1 });
  writeFileSync(join(badJsonDir, "src/edit.json"), "{bad");
  assert.equal(runListen(badJsonDir).status, 1);
});

test("listen --fresh retains valid stems on decode failure, reports short-window peaks, and logs studio fail job", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listen-fail-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const wav = join(dir, "sound/sfx/hit.wav");
  makeWav(wav, "0.25*sin(2*PI*660*t)", 0.12);
  writeFilm(dir, { end: 0.3, audio: { voice: false, beds: [], sfx: [{ name: "hit", at: 0.252, gain: 0 }] } });
  const short = runListen(dir, ["--at", "0.265"]);
  assert.equal(short.status, 0);
  assert.match(short.stdout, /400 ms loudness window unavailable/);

  const saved = readFileSync(join(dir, "renders/listen_stems/stamp.json"));
  writeFileSync(wav, readFileSync(wav).subarray(0, 6000));
  assert.equal(runListen(dir, ["--fresh", "--at", "0.2"]).status, 1);
  assert.deepEqual(readFileSync(join(dir, "renders/listen_stems/stamp.json")), saved);

  const events = [];
  const srv = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => (events.push(JSON.parse(body)), res.end("{}")));
  });
  await new Promise((res) => srv.listen(0, "127.0.0.1", res));
  t.after(() => srv.close());
  writeFilm(dir, { end: 2, audio: { lufs: -14, drive: 0, voice: false, beds: [{ name: "missing_sound", from: 0, to: 2, gain: -10, fadeIn: 0, fadeOut: 0 }], sfx: [] } });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  writeFileSync(join(dir, "renders/live/studio.json"), JSON.stringify({ port: srv.address().port }));

  const fail = await new Promise((done) => {
    const c = spawn(SOUND, ["listen"], { cwd: dir });
    c.on("close", (status) => done(status));
  });
  assert.equal(fail, 1);
  assert.equal(events.at(-1)?.level, "fail");
});

test("voice-role tracks become voice stems and faint hits trigger QUIET in analyse, report, and listen.json", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listen-voice-quiet-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  makeWav(join(dir, "sound/sfx/take.wav"), "0.2*sin(2*PI*440*t)", 2);
  makeWav(join(dir, "sound/sfx/tick.wav"), "0.002*sin(2*PI*900*t)", 0.3);
  writeFilm(dir, {
    end: 2,
    audio: {
      narration: "narration",
      voice: false,
      lufs: -14,
      drive: 0,
      beds: [],
      sfx: [
        { name: "take", at: 0, gain: 0, track: "v" },
        { name: "tick", at: 1, gain: 0, track: "fx" },
      ],
      tracks: [
        { id: "v", name: "Voice", role: "voice" },
        { id: "fx", name: "Custom", role: "custom" },
      ],
    },
  });

  const r = runListen(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /QUIET tick at 1\.00: \d+\.\d LU under the narration/);
  assert.deepEqual(
    JSON.parse(readFileSync(join(dir, "renders/listen.json"), "utf8")).quiet.map((q) => q.name),
    ["tick"],
  );
});

test("listen routes import-voice and dialogue clips on untyped tracks into the voice stem", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listen-import-voice-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  makeWav(join(dir, "sound/sfx/import-voice-1-aabbcc.wav"), "0.3*sin(2*PI*220*t)", 1.5);
  makeWav(join(dir, "sound/sfx/hit.wav"), "0.1*sin(2*PI*660*t)", 0.3);
  writeFilm(dir, {
    end: 2.5,
    audio: {
      narration: "narration",
      voice: false,
      tracks: [{ id: "t1", name: "Track 1" }],
      beds: [],
      sfx: [
        { name: "import-voice-1-aabbcc", at: 0.2, length: 1.5, gain: 0, track: "t1" },
        { name: "hit", at: 0.6, length: 0.3, gain: -8, track: "t1" },
      ],
    },
  });
  const run = runListen(dir, ["--at", "0.9"]);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.doesNotMatch(run.stdout, /0\.5-1\s+voice silent/);
  assert.match(run.stdout, /voice\s+-\d+(?:\.\d+)?/);
  const curve = JSON.parse(readFileSync(join(dir, "renders/listen_curve.json"), "utf8"));
  const samples = Array.isArray(curve) ? curve : curve.samples;
  const spokenBins = samples.filter(([t, v]) => t >= 0.4 && t <= 1.4 && v > -40);
  assert.ok(
    spokenBins.length > 0,
    `expected audible voice stem curve, got ${JSON.stringify(curve)}`,
  );
});

test("listen says where each effect's hit lands, and warns about a late one", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listen-hits-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  makeWav(join(dir, "sound/sfx/fall.wav"), "if(lt(t\\,0.3)\\,0.02\\,0.6)*sin(2*PI*300*t)", 0.6);
  makeWav(join(dir, "sound/sfx/whoosh.wav"), "0.6*(t/0.6)*sin(2*PI*900*t)", 0.6);
  makeWav(join(dir, "sound/sfx/pant.wav"), "if(between(t\\,0.1\\,0.14)\\,0.12\\,if(gt(t\\,0.5)\\,0.6\\,0.001))*sin(2*PI*300*t)", 0.8);
  writeFilm(dir, {
    end: 9,
    audio: {
      lufs: -14,
      drive: 0,
      voice: false,
      beds: [],
      sfx: [
        { name: "fall", at: 1, gain: 0 },
        { name: "fall", at: 3, gain: 0, start: 0.24 },
        { name: "whoosh", at: 5, gain: 0 },
        { name: "fall", at: 6, gain: 0, rate: 2 },
        { name: "pant", at: 7, gain: 0 },
      ],
    },
  });
  const run = runListen(dir);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const { hits } = JSON.parse(readFileSync(join(dir, "renders/listen.json"), "utf8"));
  assert.deepEqual(hits.map((h) => [h.at, h.lands, !!h.late]), [[1, 1.3, true], [3, 3.06, false], [5, 5.3, false], [6, 6.15, true], [7, 7.5, false]]);
  assert.match(run.stdout, /LATE HIT fall at 1\.00: .*1\.30 \(\+0\.30 s\).*`start` by 0\.24/);
  assert.doesNotMatch(run.stdout, /LATE HIT (whoosh|fall at 3|pant)/);

  const near = runListen(dir, ["--at", "1.2"]);
  assert.equal(near.status, 0, near.stdout + near.stderr);
  assert.match(near.stdout, /fall starts 1\.00, hit lands 1\.30 \(\+0\.30 s\)/);
  assert.doesNotMatch(near.stdout, /hit lands 5\./);
});

