import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SOUND = resolve(dirname(fileURLToPath(import.meta.url)), "../sound");

const tone = (file, expr, dur = 8) => {
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `aevalsrc=${expr}:s=48000:d=${dur}`, file]);
  assert.equal(r.status, 0, String(r.stderr));
};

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
  spawnSync("python", [join(SOUND, "listen.py"), ...args], { cwd, encoding: "utf8", env });

test("loudness_report, level peak-headroom limiting, and fit_encoded post-AAC limiting", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listen-loud-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const spiky = join(dir, "spiky.wav");
  tone(spiky, "0.03*sin(2*PI*440*t)+between(t\\,4\\,4.05)*0.6*sin(2*PI*900*t)");
  const r = spawnSync(
    "python",
    [
      "-c",
      `import sys, json; sys.path.insert(0, ${JSON.stringify(SOUND)}); from listen import level, loudness, loudness_report
out = sys.argv[1].replace(".wav", "_out.wav")
held = level(sys.argv[1], out, -14)
i, _, tp = loudness(out)
print(json.dumps({"held": held, "i": i, "tp": tp, "rep": loudness_report(out, -14, held)}))`,
      spiky,
    ],
    { encoding: "utf8" },
  );
  assert.equal(r.status, 0, r.stderr);
  const hit = JSON.parse(r.stdout);
  assert.ok(hit.held > 1 && hit.tp <= -1.4);
  assert.match(hit.rep.join("\n"), /stopped \d+\.\d dB short/);

  const raw900 = join(dir, "raw900.wav");
  tone(raw900, "0.03*sin(2*PI*440*t)+between(t\\,4\\,4.05)*0.6*sgn(sin(2*PI*900*t))");
  const rFit = spawnSync(
    "python",
    [
      "-c",
      `import sys, json, subprocess; sys.path.insert(0, ${JSON.stringify(SOUND)}); from listen import fit_encoded, loudness
def enc(w): m = w.replace(".wav", ".m4a"); subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", w, "-c:a", "aac", "-b:a", "96k", m], check=True); return m
out = sys.argv[1].replace("raw", "out")
_, taken, _, _ = fit_encoded(sys.argv[1], out, -14, enc)
print(json.dumps({"taken": taken, "tp": loudness(out.replace(".wav", ".m4a"))[2]}))`,
      raw900,
    ],
    { encoding: "utf8" },
  );
  const gotFit = JSON.parse(rFit.stdout);
  assert.ok(gotFit.taken > 0 && gotFit.tp <= -1);
});

test("analyse detects buried SFX, drowned lines, cuts, speaking-vs-silent masking, and mono phase cancellation", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listen-analyse-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const voice = join(dir, "voice.wav");
  const rest = join(dir, "rest.wav");
  tone(voice, "0.1*sin(2*PI*1000*t)*(between(t\\,1\\,3)+between(t\\,5\\,7))");
  tone(rest, "0.001*sin(2*PI*300*t)+0.6*sin(2*PI*300*t)*between(t\\,5\\,7)");
  const r = spawnSync(
    "python",
    ["-c", `import json, sys; sys.path.insert(0, ${JSON.stringify(SOUND)}); from listen import analyse; print(json.dumps(analyse(sys.argv[1], sys.argv[2], [5.0], [(2.0, 0.5, "thud"), (5.0, 0.5, "slam")])))`, voice, rest],
    { encoding: "utf8" },
  );
  const got = JSON.parse(r.stdout);
  assert.deepEqual(got.lines.map((l) => l.verdict), ["clear", "lost"]);
  assert.equal(got.jumps.length, 1);

  const buriedRest = join(dir, "buried-rest.wav");
  tone(buriedRest, "0.05*sin(2*PI*200*t)+0.04*sin(2*PI*90*t)*between(t\\,2\\,2.5)");
  const rBuried = spawnSync(
    "python",
    ["-c", `import json, sys; sys.path.insert(0, ${JSON.stringify(SOUND)}); from listen import analyse; print(json.dumps(analyse(sys.argv[1], sys.argv[2], [], [(2.0, 0.5, "thud")])))`, voice, buriedRest],
    { encoding: "utf8" },
  );
  assert.deepEqual(JSON.parse(rBuried.stdout).buried.map((b) => b.name), ["thud"]);

  const mVoice = join(dir, "mv.wav");
  const mRest = join(dir, "mr.wav");
  tone(mVoice, "0.1*sin(2*PI*1000*t)*between(t\\,1\\,3)|0.1*sin(2*PI*1000*t)*between(t\\,1\\,3)");
  tone(mRest, "0.05*sin(2*PI*300*t)+0.1*sin(2*PI*500*t)*between(t\\,4\\,6)|0.05*sin(2*PI*310*t)-0.1*sin(2*PI*500*t)*between(t\\,4\\,6)");
  const rMono = spawnSync("python", ["-c", `import json, sys; sys.path.insert(0, ${JSON.stringify(SOUND)}); from listen import mono; print(json.dumps(mono(sys.argv[1], sys.argv[2])))`, mVoice, mRest], { encoding: "utf8" });
  const gotMono = JSON.parse(rMono.stdout);
  assert.deepEqual(gotMono.stretches.map((s) => [s.stem, Math.round(s.from), Math.round(s.to)]), [["rest", 4, 6]]);
  assert.ok(gotMono.stretches[0].loss > 6);
});

test("analyse judges narration with only short pauses phrase by phrase, so one buried phrase is not averaged away", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listen-phrases-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const voice = join(dir, "voice.wav");
  const rest = join(dir, "rest.wav");
  tone(voice, "0.1*sin(2*PI*1000*t)*not(between(t\\,2.4\\,2.6)+between(t\\,4.9\\,5.1))", 8);
  tone(rest, "0.001*sin(2*PI*300*t)+0.1*sin(2*PI*300*t)*between(t\\,3\\,4.5)", 8);
  const r = spawnSync(
    "python",
    ["-c", `import json, sys; sys.path.insert(0, ${JSON.stringify(SOUND)}); from listen import analyse; print(json.dumps(analyse(sys.argv[1], sys.argv[2])))`, voice, rest],
    { encoding: "utf8" },
  );
  assert.equal(r.status, 0, r.stderr);
  const { lines } = JSON.parse(r.stdout);
  const bad = lines.filter((l) => l.verdict !== "clear");
  assert.equal(bad.length, 1);
  assert.equal(bad[0].verdict, "lost");
  assert.ok(bad[0].from >= 2 && bad[0].to <= 5.5, `${bad[0].from}-${bad[0].to}`);
  assert.ok(lines.length >= 3);
});

test("analyse keeps clear back-to-back hits and a film that ends on its last word free of alarms", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listen-dense-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const analyse = (voice, rest, hits) => {
    const r = spawnSync(
      "python",
      ["-c", `import json, sys; sys.path.insert(0, ${JSON.stringify(SOUND)}); from listen import analyse; print(json.dumps(analyse(sys.argv[1], sys.argv[2], [], [tuple(h) for h in json.loads(sys.argv[3])])))`, voice, rest, JSON.stringify(hits)],
      { encoding: "utf8" },
    );
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const voice = join(dir, "voice.wav");
  const rest = join(dir, "rest.wav");
  tone(voice, "0.1*sin(2*PI*1000*t)*between(t\\,1\\,8)");
  tone(rest, "0.002*sin(2*PI*200*t)+0.1*sin(2*PI*90*t)*(between(t\\,2\\,2.2)+between(t\\,2.6\\,2.8))");
  const got = analyse(voice, rest, [[2.0, 0.2, "step one"], [2.6, 0.2, "step two"]]);
  assert.deepEqual(got.buried, []);
  assert.equal(got.abrupt_end, false);

  const rapidRest = join(dir, "rapid-rest.wav");
  const hitTimes = Array.from({ length: 8 }, (_, i) => +(2.0 + i * 0.32).toFixed(2));
  const hitExpr = hitTimes.map((t) => `between(t\\,${t}\\,${(t + 0.08).toFixed(2)})`).join("+");
  tone(rapidRest, `0.008*sin(2*PI*200*t)+0.16*sin(2*PI*120*t)*(${hitExpr})`, 6);
  const rapid = analyse(
    voice,
    rapidRest,
    hitTimes.map((t, i) => [t, 0.08, `chop-${i + 1}`]),
  );
  assert.deepEqual(rapid.buried, []);

  const cutMusic = join(dir, "cut-music.wav");
  tone(cutMusic, "0.1*sin(2*PI*200*t)");
  assert.equal(analyse(voice, cutMusic, []).abrupt_end, true);
});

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

test("mix.py and listen fail cleanly on missing video or corrupt edit.json", (t) => {
  const mixDir = mkdtempSync(join(tmpdir(), "listen-novid-"));
  t.after(() => rmSync(mixDir, { recursive: true, force: true }));
  mkdirSync(join(mixDir, "renders"));
  writeFileSync(join(mixDir, "renders/draft_video.mp4"), "x");
  assert.match(spawnSync("python", [join(SOUND, "mix.py"), "renders/nope.mp4"], { cwd: mixDir, encoding: "utf8" }).stderr, /draft_video\.mp4/);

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
    const c = spawn("python", [join(SOUND, "listen.py")], { cwd: dir });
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
      sfx: [{ name: "take", at: 0, gain: 0, track: "v" }],
      tracks: [
        { id: "v", name: "Voice", role: "voice" },
        { id: "fx", name: "Custom", role: "custom" },
      ],
    },
  });
  const stemProbe = spawnSync(
    "python",
    [
      "-c",
      `import sys,pathlib,json,subprocess,array,math; sys.path.insert(0,sys.argv[1]); import listen
out=pathlib.Path('stems'); out.mkdir(); v,r,hits=listen.stems(out)
def rms(f):
  b=subprocess.run(['ffmpeg','-v','error','-i',str(f),'-ss','0.1','-t','0.2','-ac','1','-f','f32le','-'],capture_output=True,check=True).stdout
  a=array.array('f'); a.frombytes(b); return math.sqrt(sum(x*x for x in a)/len(a))
print(json.dumps({'voice':rms(v),'rest':rms(r),'hits':hits}))`,
      SOUND,
    ],
    { cwd: dir, encoding: "utf8", timeout: 30_000 },
  );
  assert.equal(stemProbe.status, 0, stemProbe.stderr);
  const stems = JSON.parse(stemProbe.stdout);
  assert.ok(stems.voice > 0.05 && stems.rest < 1e-5 && stems.hits.length === 0);

  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({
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
    }),
  );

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

test("a drive whose limiter has nothing to make room for is named with the lower value to set", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "listen-drive-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const low = join(dir, "low.wav");
  const full = join(dir, "full.wav");
  tone(low, "0.5*sin(2*PI*440*t)");
  tone(full, "0.8*sin(2*PI*440*t)");
  const r = spawnSync(
    "python",
    ["-c", `import sys, json; sys.path.insert(0, ${JSON.stringify(SOUND)}); from listen import loudness_report
low, full = sys.argv[1:]
print(json.dumps([loudness_report(low, -9, 0.0, 6), loudness_report(low, -9, 0.0, 0), loudness_report(full, -5, 0.0, 6)]))`, low, full],
    { encoding: "utf8" },
  );
  assert.equal(r.status, 0, r.stderr);
  const [roomy, undriven, atCeiling] = JSON.parse(r.stdout).map((lines) => lines.join("\n"));
  assert.match(roomy, /true peak is 4\.5 dB under the -1\.5 dBTP ceiling.*set audio\.json drive to [12] /);
  assert.doesNotMatch(undriven, /under the -1\.5 dBTP ceiling/);
  assert.doesNotMatch(atCeiling, /under the -1\.5 dBTP ceiling/);
});
