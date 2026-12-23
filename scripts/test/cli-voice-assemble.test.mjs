import { test } from "bun:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { SoundTimeline } from "../../packages/live-studio/src/contract.ts";
import { openTimelineFile } from "../../packages/live-studio/src/timeline_file.mjs";
import { compileTiming } from "../../packages/live-studio/src/timing.mjs";
import { writeVoiceMap } from "../built-words.ts";

const REPO = resolve(import.meta.dir, "../..");
const ASSEMBLE = join(REPO, "scripts/voice/assemble.ts");

function runCli(args, cwd, envExtra = {}) {
  return spawnSync("bun", [ASSEMBLE, ...args], { cwd, encoding: "utf8", env: { ...process.env, ...envExtra } });
}

function runCliAsync(args, cwd) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn("bun", [ASSEMBLE, ...args], { cwd });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", rejectRun);
    child.on("close", (status) => resolveRun({ status, stdout, stderr }));
  });
}

function makeAudio(outFile, freq = 440, dur = 1.0) {
  mkdirSync(resolve(outFile, ".."), { recursive: true });
  const r = spawnSync("ffmpeg", ["-y", "-f", "lavfi", "-i", `sine=frequency=${freq}:duration=${dur}`, "-ar", "44100", "-ac", "1", outFile], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
}

function writeWords(audioPath, words, dur = 1.0) {
  writeFileSync(`${audioPath}.words.json`, JSON.stringify({ dur, words }));
}

function makeFilm(name, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), `cva-${name}-`));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "voice/takes"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export {};\n");
  writeFileSync(join(dir, "package.json"), typeof opts.pkg === "string" ? opts.pkg : JSON.stringify(opts.pkg ?? { name: `test-${name}` }));
  const edit = opts.edit !== undefined ? opts.edit : { end: opts.end ?? 5, voice: { lines: [], edits: {}, warp: [] }, takes: opts.takes ?? [], beats: [] };
  writeFileSync(join(dir, "src/edit.json"), typeof edit === "string" ? edit : JSON.stringify(edit));
  if (opts.audio !== null) {
    const audio = opts.audio ?? { narration: "narration", beds: [], sfx: [] };
    writeFileSync(join(dir, "src/timeline/audio.json"), typeof audio === "string" ? audio : JSON.stringify(audio));
  }
  return dir;
}

test("reassembly preserves deleted/edited/split Phrase Bricks, regrows moved bricks, and requires --clips for legacy layouts", () => {
  const dir = makeFilm("bricks", { takes: [{ id: "01" }, { id: "02" }] });
  try {
    for (const id of ["01", "02"]) {
      const f = join(dir, `voice/takes/${id}.wav`);
      makeAudio(f, id === "01" ? 440 : 660, 1);
      writeWords(f, [{ w: id, s: 0.1, e: 0.7 }], 1);
    }
    assert.equal(runCli([], dir).status, 0);
    const audioPath = join(dir, "src/timeline/audio.json");
    const audio = JSON.parse(readFileSync(audioPath, "utf8"));
    Object.assign(audio.sfx[1], { at: 4, start: 1.5, length: 0.3, gain: -9, rate: 1.25, dialogue: false });
    audio.sfx.splice(0, 1, { ...audio.sfx[0], length: 0.45 }, { ...audio.sfx[0], at: 6, start: 0.45, length: 0.45 });
    writeFileSync(audioPath, JSON.stringify(audio));

    makeAudio(join(dir, "voice/takes/01.wav"), 440, 2);
    writeWords(join(dir, "voice/takes/01.wav"), [{ w: "01", s: 0.1, e: 1.7 }], 2);
    writeVoiceMap(dir, join(dir, "renders/live/voice_map.json"));
    assert.equal(runCli([], dir).status, 0);
    const updated = JSON.parse(readFileSync(audioPath, "utf8")).sfx;
    assert.equal(updated[1].at, 6);
    assert.equal(updated[2].start, 2.5);
    assert.equal(updated[2].rate, 1.25);

    const mapPath = join(dir, "renders/live/voice_map.json");
    const map = JSON.parse(readFileSync(mapPath, "utf8"));
    delete map.placements;
    writeFileSync(mapPath, JSON.stringify(map));
    makeAudio(join(dir, "voice/takes/01.wav"), 440, 2.4);
    writeWords(join(dir, "voice/takes/01.wav"), [{ w: "01", s: 0.1, e: 2.0 }], 2.4);
    assert.equal(runCli([], dir).status, 1);
    assert.equal(runCli(["--clips"], dir).status, 0);
    assert.equal(JSON.parse(readFileSync(audioPath, "utf8")).sfx[0].rate, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("preflight rejects malformed rows, path escapes, junctions, duplicate IDs, and overlapping takes before touching outputs", () => {
  for (const opts of [
    { name: "bad-sfx", audio: { narration: "narration", beds: [], sfx: [null] } },
    { name: "esc-st", pkg: { name: "esc", "live-studio": { soundTimeline: "../outside.json" } } },
    { name: "dup-id", takes: [{ id: "01", text: "A", t: 0 }, { id: "01", text: "B", t: 2 }] },
  ]) {
    const d = makeFilm(opts.name, { takes: opts.takes ?? [{ id: "01", text: "Hi", t: 0 }], audio: opts.audio, pkg: opts.pkg });
    try {
      makeAudio(join(d, "voice/takes/01.wav"), 440, 0.6);
      writeWords(join(d, "voice/takes/01.wav"), [{ w: "Hi", s: 0.1, e: 0.4 }], 0.6);
      assert.notEqual(runCli([], d).status, 0);
      assert.equal(existsSync(join(d, "assets/public/agent/full_voice.wav")), false);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }

  const dOverlap = makeFilm("overlap", { takes: [{ id: "01", text: "Long", t: 0.1 }, { id: "02", text: "Colliding", t: 0.5 }] });
  const outside = mkdtempSync(join(tmpdir(), "cva-junc-out-"));
  const dj = makeFilm("junction", { takes: [{ id: "01", text: "Hi", t: 0 }] });
  try {
    makeAudio(join(dOverlap, "voice/takes/01.wav"), 440, 2.0);
    writeWords(join(dOverlap, "voice/takes/01.wav"), [{ w: "Long", s: 0.1, e: 1.8 }], 2.0);
    makeAudio(join(dOverlap, "voice/takes/02.wav"), 550, 1.0);
    writeWords(join(dOverlap, "voice/takes/02.wav"), [{ w: "Colliding", s: 0.1, e: 0.8 }], 1.0);
    assert.match(runCli([], dOverlap).stderr, /overlap/i);

    writeFileSync(join(outside, "audio.json"), JSON.stringify({ narration: "narration", beds: [], sfx: [] }));
    rmSync(join(dj, "src/timeline"), { recursive: true, force: true });
    symlinkSync(outside, join(dj, "src/timeline"), "junction");
    makeAudio(join(dj, "voice/takes/01.wav"), 440, 0.6);
    writeWords(join(dj, "voice/takes/01.wav"), [{ w: "Hi", s: 0.1, e: 0.4 }], 0.6);
    assert.match(runCli([], dj).stderr, /inside film directory/i);
  } finally {
    rmSync(dOverlap, { recursive: true, force: true });
    rmSync(dj, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("sorts chronological takes, catches bad mouth shapes, emits studio events, and guards choices.json integrity", async () => {
  const dir = makeFilm("order-mouth", {
    end: 2,
    takes: [{ id: "02", text: "Second", t: 2.0 }, { id: "01", text: "First", t: 0.2, by: "hero" }],
  });
  const outside = mkdtempSync(join(tmpdir(), "voice-outside-choice-"));
  const events = [];
  const srv = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try { events.push(JSON.parse(body)); } catch {}
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  try {
    makeAudio(join(dir, "voice/takes/01.wav"), 440, 0.7);
    writeWords(join(dir, "voice/takes/01.wav"), [{ w: "First", s: 0.1, e: 0.5 }], 0.7);
    makeAudio(join(dir, "voice/takes/02.mp3"), 660, 0.7);
    writeWords(join(dir, "voice/takes/02.mp3"), [{ w: "Second", s: 0.1, e: 0.5 }], 0.7);
    writeFileSync(join(dir, "voice/takes/01.wav.mouth.json"), "{ bad");
    const f1 = new Date(Date.now() + 5000);
    utimesSync(join(dir, "voice/takes/01.wav.mouth.json"), f1, f1);

    const rBadMouth = runCli([], dir);
    assert.match(rBadMouth.stdout, /without mouth shapes \(01\)/i);
    assert.equal(SoundTimeline.safeParse(JSON.parse(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"))).success, true);

    writeFileSync(join(dir, "voice/takes/01.wav.mouth.json"), JSON.stringify({ tool: "Rhubarb Lip Sync", cues: [[0.1, "B"], [0.4, "X"]] }));
    const f2 = new Date(Date.now() + 10000);
    utimesSync(join(dir, "voice/takes/01.wav.mouth.json"), f2, f2);
    mkdirSync(join(dir, "renders/live"), { recursive: true });
    writeFileSync(join(dir, "renders/live/studio.json"), JSON.stringify({ port: srv.address().port }));

    writeFileSync(join(dir, "choices.json"), JSON.stringify({ narration: { set: "off" } }));
    const rOk = await runCliAsync([], dir);
    assert.equal(rOk.status, 0);
    assert.match(rOk.stdout, /choices\.json/i);
    assert.equal(events.at(-1)?.job?.end, true);
    assert.equal(events.at(-1)?.level, "ok");

    writeFileSync(join(dir, "choices.json"), "{ invalid");
    assert.notEqual((await runCliAsync([], dir)).status, 0);

    rmSync(join(dir, "choices.json"), { force: true });
    writeFileSync(join(outside, "choices.json"), JSON.stringify({ narration: { set: "off" } }));
    try { symlinkSync(join(outside, "choices.json"), join(dir, "choices.json")); }
    catch { symlinkSync(outside, join(dir, "choices.json"), "junction"); }
    const rSym = await runCliAsync([], dir);
    assert.notEqual(rSym.status, 0);
    assert.match(rSym.stderr + rSym.stdout, /choices\.json|inside film/i);
  } finally {
    srv.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("a new take on a built picture keeps the picture's length and words, in either order with beats fit", () => {
  const dir = makeFilm("built", {
    end: 6,
    takes: [{ id: "01" }],
    pkg: { name: "built", "live-studio": { timingTimeline: "src/timeline/timing.json" } },
  });
  try {
    const timingPath = join(dir, "src/timeline/timing.json");
    writeFileSync(timingPath, JSON.stringify({ speeds: [{ from: 4, to: 5, rate: 2 }] }));
    const take = join(dir, "voice/takes/01.wav");
    const record = (second) => {
      makeAudio(take, 440, second + 2);
      const words = [
        { w: "one.", s: 0.1, e: 0.5 },
        { w: "two", s: second, e: second + 0.5 },
        { w: "three.", s: second + 1, e: second + 1.5 },
      ];
      writeWords(take, words, second + 2);
    };
    record(2);
    assert.equal(runCli([], dir).status, 0);
    const audioPath = join(dir, "src/timeline/audio.json");
    const audio = JSON.parse(readFileSync(audioPath, "utf8"));
    audio.sfx = [{ ...audio.sfx[0], length: 1 }, { ...audio.sfx[0], at: 1, start: 1, length: 3 }];
    writeFileSync(audioPath, JSON.stringify(audio));

    record(4);
    const kept = runCli([], dir);
    assert.equal(kept.status, 0, kept.stderr);
    assert.match(kept.stdout, /next: .*voice:assemble --clips/);
    const rebuilt = runCli(["--clips"], dir);
    assert.match(rebuilt.stdout, /next: bun run beats fit renders\/live\/voice_map\.json/);
    assert.equal(JSON.parse(readFileSync(join(dir, "src/edit.json"), "utf8")).end, 6);

    const fitted = spawnSync("bun", [join(REPO, "scripts/beats.ts"), "fit", "renders/live/voice_map.json"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(fitted.status, 0, fitted.stdout + fitted.stderr);
    const picture = compileTiming(JSON.parse(readFileSync(timingPath, "utf8")), 6);
    assert.ok(Math.abs(picture.outputAt(2) - 4) < 0.05, `second phrase at ${picture.outputAt(2)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test("assembling on a film whose picture follows beat cues points at beats voice", () => {
  const dir = makeFilm("cues", { takes: [{ id: "01" }] });
  try {
    writeFileSync(join(dir, "src/beats.json"), JSON.stringify({ lines: [], words: [], times: {} }));
    const take = join(dir, "voice/takes/01.wav");
    makeAudio(take);
    writeWords(take, [{ w: "one", s: 0.1, e: 0.7 }]);
    const res = runCli([], dir);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /next: bun run beats voice renders\/live\/voice_map\.json/);
    assert.doesNotMatch(res.stdout, /beats fit/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test("a take under a new id gets its own brick at the old loudness, and the cuts it replaces are named", () => {
  const dir = makeFilm("renamed", { takes: [{ id: "01" }, { id: "02" }] });
  try {
    const record = (id, word) => {
      const take = join(dir, `voice/takes/${id}.wav`);
      makeAudio(take, 440, 1);
      writeWords(take, [{ w: word, s: 0.1, e: 0.7 }]);
    };
    record("01", "one");
    record("02", "two");
    assert.equal(runCli([], dir).status, 0);
    const audioPath = join(dir, "src/timeline/audio.json");
    const audio = JSON.parse(readFileSync(audioPath, "utf8"));
    const [first, second] = audio.sfx.map((c) => ({ ...c, gain: 7.5 }));
    audio.sfx = [{ ...first, length: 0.4 }, { ...second, length: 0.3 }];
    writeFileSync(audioPath, JSON.stringify(audio));
    const clips = () => JSON.parse(readFileSync(audioPath, "utf8")).sfx;
    const use = (...ids) => {
      const edit = JSON.parse(readFileSync(join(dir, "src/edit.json"), "utf8"));
      writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ ...edit, takes: ids.map((id) => ({ id })) }));
    };

    record("03", "three");
    use("01", "03");
    const one = runCli([], dir);
    assert.equal(one.status, 0, one.stderr);
    const map = JSON.parse(readFileSync(join(dir, "renders/live/voice_map.json"), "utf8"));
    const said = map.lines[1].words[0];
    assert.equal(clips().length, 2);
    assert.equal(clips()[0].length, 0.4);
    assert.ok(clips()[1].at <= said.s && clips()[1].at + clips()[1].length >= said.e, JSON.stringify(clips()));
    assert.equal(clips()[1].gain, 7.5);
    assert.match(one.stdout, new RegExp(`at ${second.at} s`));
    assert.doesNotMatch(one.stdout, /--clips/);

    record("04", "four");
    record("05", "five");
    use("04", "05");
    const all = runCli([], dir);
    assert.equal(all.status, 0, all.stderr);
    assert.equal(clips().length, 2);
    assert.ok(clips().every((c) => c.gain === 7.5 && c.track === first.track));
    assert.doesNotMatch(all.stdout, /--clips/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test("a re-recorded take carries an effected and a hand-moved narration clip along with their words", () => {
  const dir = makeFilm("follows", { takes: [{ id: "01" }, { id: "02" }, { id: "03" }] });
  try {
    const record = (id, seconds) => {
      const take = join(dir, `voice/takes/${id}.wav`);
      makeAudio(take, 440, seconds);
      writeWords(take, [{ w: id, s: 0.1, e: seconds - 0.3 }], seconds);
    };
    for (const id of ["01", "02", "03"]) record(id, 1);
    assert.equal(runCli([], dir).status, 0);
    const audioPath = join(dir, "src/timeline/audio.json");
    const audio = JSON.parse(readFileSync(audioPath, "utf8"));
    Object.assign(audio.sfx[1], { fadeIn: 0.2 });
    audio.sfx[2].at = audio.sfx[2].at + 0.6;
    writeFileSync(audioPath, JSON.stringify(audio));

    record("01", 3);
    const res = runCli([], dir);

    assert.equal(res.status, 0, res.stderr);
    const takes = JSON.parse(readFileSync(join(dir, "renders/live/voice_map.json"), "utf8")).placements;
    const [, faded, moved] = JSON.parse(readFileSync(audioPath, "utf8")).sfx;
    assert.equal(faded.at, takes[1].start);
    assert.equal(faded.start, takes[1].start);
    assert.equal(moved.start, takes[2].start);
    assert.ok(Math.abs(moved.at - takes[2].start - 0.6) < 1e-6, JSON.stringify(moved));
    assert.match(res.stdout, /moved by hand.*0\.6 s/);
    assert.doesNotMatch(res.stdout, /--clips/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test("assembling names the words no narration clip plays, and keeps a muted clip muted", () => {
  const dir = makeFilm("unheard", { takes: [{ id: "01" }] });
  try {
    const take = join(dir, "voice/takes/01.wav");
    makeAudio(take, 440, 4);
    writeWords(take, [{ w: "one.", s: 0.1, e: 0.5 }, { w: "two", s: 2, e: 2.5 }, { w: "three.", s: 3, e: 3.5 }], 4);
    assert.equal(runCli([], dir).status, 0);
    const audioPath = join(dir, "src/timeline/audio.json");
    const clips = () => JSON.parse(readFileSync(audioPath, "utf8")).sfx;
    const edit = (patch) => {
      const audio = JSON.parse(readFileSync(audioPath, "utf8"));
      writeFileSync(audioPath, JSON.stringify({ ...audio, sfx: audio.sfx.map((c) => ({ ...c, ...patch })) }));
    };

    edit({ length: 1 });
    const cut = runCli([], dir);
    assert.equal(cut.status, 0, cut.stderr);
    assert.match(cut.stdout, /WARN 2 of 3 words .*not heard.*"two three\."/);
    assert.match(cut.stdout, /next: .*voice:assemble --clips/);
    assert.doesNotMatch(runCli(["--clips"], dir).stdout, /WARN|--clips/);

    edit({ muted: true });
    const muted = runCli([], dir);
    assert.match(muted.stdout, /WARN 3 of 3 words .*muted/);
    assert.doesNotMatch(muted.stdout, /--clips/);
    assert.equal(clips()[0].muted, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test("what a person saved in Studio does not come back over the clips --clips writes, and their other edits stay theirs", () => {
  const dir = makeFilm("saved", {
    takes: [{ id: "01" }],
    audio: { narration: "narration", beds: [], sfx: [{ name: "door", at: 3, gain: 0 }] },
  });
  try {
    const take = join(dir, "voice/takes/01.wav");
    makeAudio(take, 440, 2);
    writeWords(take, [{ w: "one", s: 0.1, e: 1.5 }], 2);
    assert.equal(runCli([], dir).status, 0);
    const audioPath = join(dir, "src/timeline/audio.json");
    const studio = openTimelineFile(dir, "src/timeline/audio.json", SoundTimeline);
    const clip = (doc, name) => doc.sfx.find((c) => c.name === name);
    const save = (length, gain) => {
      const { version, data } = studio.read();
      clip(data, "narration").length = length;
      clip(data, "door").gain = gain;
      studio.write(version, data);
    };
    save(0.3, -6);
    assert.doesNotMatch(runCli([], dir).stdout, /saved in Studio/);

    const res = runCli(["--clips"], dir);

    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /saved in Studio/);
    assert.ok(clip(studio.read().data, "narration").length >= 1.5);
    const audio = JSON.parse(readFileSync(audioPath, "utf8"));
    assert.equal(clip(audio, "door").gain, -6);
    clip(audio, "door").gain = 0;
    writeFileSync(audioPath, JSON.stringify(audio));
    assert.equal(clip(studio.read().data, "door").gain, -6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
