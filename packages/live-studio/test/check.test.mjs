import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { Edit } from "../src/contract.ts";
import { heardLength, STUDIO } from "../src/film.mjs";
import { readFaults, sizeFaults } from "../src/readable.mjs";
import { openTimelineFile } from "../src/timeline_file.mjs";

const CHECK = fileURLToPath(new URL("../check.mjs", import.meta.url));
const MIX = fileURLToPath(new URL("../../../scripts/sound/mix.py", import.meta.url));

test("a Windows UTF-8 BOM does not hide the film clock or invalidate timeline JSON", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "studio-check-bom-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  const edit = join(dir, "src/edit.json");
  const contents = `\uFEFF${JSON.stringify({ ...JSON.parse(readFileSync(edit, "utf8")), end: 30 })}`;
  writeFileSync(edit, contents);
  writeFileSync(join(dir, "package.json"), '\uFEFF{"live-studio":{}}');
  writeFileSync(join(dir, "src/extra.json"), '\uFEFF{"camera":"sảnh"}');

  const result = spawnSync("bun", [CHECK, "--json"], {
    cwd: dir,
    encoding: "utf8",
    timeout: 15000,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const saved = openTimelineFile(dir, "src/edit.json", Edit).read().data;
  assert.equal(saved.end, 30);
  assert.equal(heardLength(dir, {}).film, 30);
  assert.equal(readFileSync(edit, "utf8"), contents);
});

test("a new film can start with an empty face track for a different cast", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "studio-check-template-face-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  const template = JSON.parse(
    readFileSync(join(STUDIO, "../../templates/film/package.json"), "utf8"),
  );
  const conf = template["live-studio"];
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(join(dir, "src/timeline/face.json"), '{"hero":[]}');
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      "live-studio": {
        keyFiles: { "src/timeline/face.json": conf.keyFiles["src/timeline/face.json"] },
        requiredKeyRows: conf.requiredKeyRows,
      },
    }),
  );
  const result = spawnSync("bun", [CHECK, "--json"], {
    cwd: dir,
    encoding: "utf8",
    timeout: 15000,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

function writeWav(filePath, seconds = 1, fill = 0) {
  const dataBytes = Math.max(0, Math.round(8000 * seconds)) * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write(
    "RIFF\0\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0@\x1f\0\0\x80>\0\0\x02\0\x10\0data",
    0,
    "latin1",
  );
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.writeUInt32LE(dataBytes, 40);
  if (fill && dataBytes > 0) buf.fill(fill, 44);
  writeFileSync(filePath, buf);
}

function makeFilm(t, prefix, pkg, { end, files = {}, sub = "" } = {}) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = sub ? join(root, sub) : root;
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  const writeJson = (rel, body) => {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), typeof body === "string" ? body : JSON.stringify(body));
  };
  if (end !== undefined)
    writeJson("src/edit.json", {
      ...JSON.parse(readFileSync(join(dir, "src/edit.json"), "utf8")),
      end,
    });
  writeJson("package.json", { "live-studio": pkg });
  for (const [rel, body] of Object.entries(files)) writeJson(rel, body);
  const runCheck = (...args) =>
    spawnSync("bun", [CHECK, ...args], { cwd: dir, encoding: "utf8", timeout: 60000 });
  const runMix = () => spawnSync("python", [MIX], { cwd: dir, encoding: "utf8", timeout: 60000 });
  return { root, dir, writeJson, runCheck, runMix };
}

test("check finds broken timelines and missing sounds offline, including typos", (t) => {
  const { dir, writeJson, runCheck } = makeFilm(t, "studio-check-", {
    soundTimeline: "src/timeline/audio.json",
    sfx: "sound/sfx",
    camTimeline: "src/timeline/cam.json",
  });
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  writeWav(join(dir, "sound/sfx/door_slam.wav"), 0.5);
  const audio = (body) => writeJson("src/timeline/audio.json", body);

  audio({ beds: [], sfx: [{ name: "door_slamm", at: 1, gain: 0 }] });
  writeJson("src/timeline/cam.json", []);
  const bad = runCheck();
  assert.equal(bad.status, 1, bad.stderr);
  assert.match(bad.stderr, /src\/timeline\/cam\.json/);
  assert.match(bad.stderr, /"door_slamm" \(sfx\[0\]\) is no sound the studio has.*door_slam/);
  assert.match(
    bad.stderr.trim().split("\n").at(-1),
    /^next: fix each ✖ as it says, then bun run check/,
  );
  const json = JSON.parse(runCheck("--json").stdout);
  assert.equal(json.ok, false);
  assert.deepEqual(
    json.problems.map((p) => p.where),
    ["src/timeline/cam.json", "src/timeline/audio.json"],
  );

  audio({ beds: [], sfx: [{ name: "door_slam", at: 1, gain: 0 }] });
  writeJson("src/timeline/cam.json", [{ t: 0, p: [0, 1, 5], l: [0, 1, 0] }]);
  const good = runCheck();
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.match(good.stdout, /^ok/);
  assert.match(
    good.stdout.trim().split("\n").at(-1),
    /^next: look at it: bun run render stills --at <seconds>/,
  );

  writeJson("src/timeline/cam.json", [
    { t: 0, p: [0, 1, 5], l: [0, 1, 0], fov: "wide" },
    { t: 1, p: [0, 1], l: [0, 1, 0], fvo: 40 },
  ]);
  const cam = runCheck();
  assert.equal(cam.status, 1, cam.stdout + cam.stderr);
  assert.match(cam.stderr, /at \[0\]\.fov/);
  assert.match(cam.stderr, /\[1\] "fvo": no key the camera reads; did you mean "fov"\?/);

  writeJson("src/timeline/cam.json", [{ t: 0, p: [0, 1, 5], l: [0, 1, 0] }]);
  audio({ beds: [], sfx: [{ name: "door_slam", at: 1, gian: -8 }] });
  const gian = runCheck();
  assert.equal(gian.status, 1, gian.stdout + gian.stderr);
  assert.match(gian.stderr, /sfx\[0\] "gian": no key the mix reads; did you mean "gain"\?/);

  audio({
    beds: [{ name: "door_slam", from: 0, to: 2, gain: 0, fadeIn: 0, fadeOut: 0, room: "cell" }],
    sfx: [],
  });
  assert.equal(runCheck().status, 0);
});

test("check reports bad timing shape, misspelt keys in package.json/edit.json/timing.json, and out-of-film sfx paths", (t) => {
  const { dir, writeJson, runCheck } = makeFilm(
    t,
    "studio-check-",
    { timingTimeline: "src/timeline/timing.json", soundTimeline: "src/timeline/audio.json" },
    {
      end: 10,
      files: {
        "src/timeline/timing.json": { speeds: "bad" },
        "src/timeline/audio.json": { beds: [], sfx: [] },
      },
    },
  );
  const badTiming = runCheck("--json");
  assert.equal(badTiming.status, 1);
  assert.equal(JSON.parse(badTiming.stdout).problems[0].where, "src/timeline/timing.json");

  writeJson("package.json", { "live-studio": { camTimline: "src/timeline/cam.json", myOwn: 1 } });
  const pkgTypo = runCheck();
  assert.equal(pkgTypo.status, 0);
  assert.match(pkgTypo.stdout, /"camTimline": .*did you mean "camTimeline"\?/);
  assert.doesNotMatch(pkgTypo.stdout, /"myOwn"/);

  writeJson("package.json", {
    "live-studio": { soundTimeline: "src/timeline/audio.json", sfx: "../elsewhere" },
  });
  const escSfx = runCheck("--json");
  assert.equal(escSfx.status, 1);
  assert.match(
    JSON.stringify(JSON.parse(escSfx.stdout).problems),
    /package\.json.*SFX folder escapes film directory: \\"\.\.\/elsewhere\\"/,
  );

  writeJson("package.json", { "live-studio": { timingTimeline: "src/timeline/timing.json" } });
  const edit = JSON.parse(readFileSync(join(dir, "src/edit.json"), "utf8"));
  writeJson("src/edit.json", { ...edit, taeks: [], zoomRate: 1 });
  writeJson("src/timeline/timing.json", { speed: [{ from: 0, to: 2, rate: 2 }] });
  const keyTypo = runCheck();
  assert.equal(keyTypo.status, 0);
  assert.match(keyTypo.stdout, /src\/edit\.json "taeks": .*did you mean "takes"\?/);
  assert.match(keyTypo.stdout, /src\/timeline\/timing\.json "speed": .*did you mean "speeds"\?/);
  assert.doesNotMatch(keyTypo.stdout, /"zoomRate"/);
});

const coverageFilm = (t, hits, sfx, refs) => {
  const { dir, writeJson, runCheck } = makeFilm(
    t,
    "studio-check-",
    {
      soundTimeline: "src/timeline/audio.json",
      sfx: "sound/sfx",
      camTimeline: "src/timeline/cam.json",
    },
    {
      end: 10,
      files: {
        "src/timeline/audio.json": { beds: [], narration: "line", sfx },
        "src/timeline/cam.json": [
          { t: 0, p: [0, 1, -3], l: [0, 1, 0] },
          { t: 5, p: [1, 1, -3], l: [0, 1, 0] },
        ],
      },
    },
  );
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  writeWav(join(dir, "sound/sfx/line.wav"), 0.5, 1);
  writeWav(join(dir, "sound/sfx/door_slam.wav"), 0.5, 2);
  if (hits)
    writeJson("renders/reference/ref/run-1/study.json", {
      fps: 30,
      duration: 10,
      picture: { cuts: [] },
      sound: { hits },
    });
  if (refs) refs(dir);
  const r = runCheck("--json");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout);
};

test("coverage checks reference hits, guide sounds, unstudied refs, muted sfx, and strong-hit timing window", (t) => {
  const guideRes = coverageFilm(
    t,
    [{ at: 0 }, { at: 2 }, { at: 6 }],
    [
      { name: "line", at: 0, gain: 0, guide: true },
      { name: "door_slam", at: 2, gain: 0 },
    ],
  );
  assert.deepEqual(guideRes.coverage.sounds, { matched: 1, of: 3 });
  assert.ok(
    guideRes.warnings.some((w) =>
      /guide sound "line": drafts play it; bun run mix refuses a final/.test(w),
    ),
  );
  assert.ok(!guideRes.warnings.some((w) => /"guide": no key the studio reads/.test(w)));
  assert.deepEqual(guideRes.coverage.picture, { seconds: 5, share: 0.5 });

  const mutedRes = coverageFilm(
    t,
    [{ at: 2 }, { at: 6 }],
    [
      { name: "line", at: 0, gain: 0 },
      { name: "door_slam", at: 2, gain: 18, start: 5, muted: true },
      { name: "door_slam", at: 25, gain: 0, muted: true },
    ],
  );
  assert.deepEqual([mutedRes.problems, mutedRes.coverage.sounds], [[], { matched: 0, of: 2 }]);
  assert.ok(!mutedRes.warnings.some((w) => /gain \+18 dB/.test(w)));

  const refWarnings = (guide) =>
    coverageFilm(
      t,
      null,
      [
        { name: "line", at: 0, gain: 0, guide },
        { name: "line", at: 4, gain: 0, guide },
        { name: "door_slam", at: 2, gain: 0 },
      ],
      (dir) => {
        mkdirSync(join(dir, "references"));
        cpSync(join(dir, "sound/sfx/line.wav"), join(dir, "references/vox.wav"));
        writeFileSync(join(dir, "references/ref.mp4"), "not studied");
      },
    ).warnings;
  const scratch = refWarnings(false);
  assert.equal(scratch.filter((w) => /byte for byte/.test(w)).length, 1);
  assert.ok(
    scratch.some((w) =>
      /^⚠ references\/ref\.mp4 has no study.*bun run reference study references\/ref\.mp4$/.test(w),
    ),
  );
  assert.ok(!refWarnings(true).some((w) => /byte for byte/.test(w)));

  const strongRes = coverageFilm(
    t,
    [
      { at: 2, strength: 0.9 },
      { at: 4, strength: 0.2 },
      { at: 6, strength: 0.7 },
      { at: 8, strength: 0.6 },
    ],
    [
      { name: "door_slam", at: 1.6, gain: 0 },
      { name: "door_slam", at: 4, gain: 0 },
      { name: "door_slam", at: 7.2, gain: 0 },
    ],
  );
  assert.deepEqual(strongRes.coverage.sounds, { matched: 1, of: 3 });
});

test("check refuses late sounds, ignores muted clips, and warns on high gain/lufs/drive", (t) => {
  const { dir, writeJson, runCheck } = makeFilm(
    t,
    "studio-check-",
    { soundTimeline: "src/timeline/audio.json", sfx: "sound/sfx" },
    { end: 10 },
  );
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  writeWav(join(dir, "sound/sfx/door_slam.wav"), 0.5);
  const writeAudio = (body) => writeJson("src/timeline/audio.json", body);

  writeAudio({ beds: [], sfx: [{ name: "door_slam", at: 12, gain: 0 }] });
  const late = runCheck();
  assert.equal(late.status, 1);
  assert.match(late.stderr, /sfx\[0\] "door_slam" at 12: after the film ends \(10\.00 s heard\)/);

  writeAudio({
    beds: [{ name: "door_slam", from: 0, to: 9, gain: 20, fadeIn: 0, fadeOut: 0 }],
    sfx: [],
  });
  assert.match(runCheck().stdout, /⚠ beds\[0\] "door_slam" gain \+20 dB/);

  writeAudio({
    tracks: [{ id: "m", name: "Muted", mute: true }],
    beds: [
      { name: "door_slam", from: 0, to: 9, gain: 20, fadeIn: 0, fadeOut: 0, track: "m" },
      { name: "door_slam", from: 0, to: 9, gain: 20, fadeIn: 0, fadeOut: 0, muted: true },
    ],
    sfx: [{ name: "door_slam", at: 12, gain: 0, track: "m" }],
  });
  const muted = runCheck();
  assert.equal(muted.status, 0);
  assert.doesNotMatch(muted.stdout, /gain \+20/);

  writeAudio({
    beds: [],
    sfx: [{ name: "door_slam", at: 4, gain: 0, gian: -6 }],
    lufs: -3,
    drive: 99,
  });
  const typo = runCheck();
  assert.equal(typo.status, 0);
  assert.match(typo.stdout, /sfx\[0\] "gian": no key the mix reads; did you mean "gain"\?/);
  assert.match(typo.stdout, /⚠ lufs -3/);
  assert.match(typo.stdout, /⚠ drive \+99 dB/);

  writeAudio({
    beds: [],
    sfx: [
      { name: "door_slamm", at: 4, gain: 99 },
      { name: "door_slam", at: -2, gain: 0 },
    ],
  });
  const many = runCheck();
  assert.equal(many.status, 1);
  assert.ok(many.stderr.indexOf("door_slamm") < many.stderr.indexOf("once these are fixed"));
});

test("a size is a share of the frame's short side: its height in a 16:9 film, its width in a Short", () => {
  const day = { kind: "text", text: "Day 3", size: 24, from: 4, to: 7 };
  assert.match(readFaults(day, day).join("\n"), /2\.2% of the frame height/);
  assert.match(readFaults(day, day, "9:16").join("\n"), /2\.2% of the frame width/);
});

test("a size or scale that is no number is named, never passed as big enough", () => {
  const day = { kind: "text", text: "Day 3", from: 4, to: 7 };
  assert.match(sizeFaults({ ...day, size: "big" }).join("\n"), /"size" is "big", not a number/);
  assert.match(sizeFaults({ ...day, scale: "2" }).join("\n"), /"scale" is "2", not a number/);
  assert.deepEqual(sizeFaults({ ...day, size: 56 }), []);
  assert.deepEqual(sizeFaults({ ...day, size: null }), []);
  assert.match(sizeFaults({ ...day, size: 0 }).join("\n"), /size 0 draws no text: a size above 0/);
  assert.match(sizeFaults({ ...day, scale: -2 }).join("\n"), /size -112 draws no text/);
});

test("package.json timeline folder, film-dir escape, and bad file-type boundaries report clear faults", (t) => {
  const { root, writeJson, runCheck } = makeFilm(
    t,
    "studio-check-",
    { textTimeline: "src/timeline" },
    { sub: "film" },
  );
  const folder = runCheck();
  assert.equal(folder.status, 1);
  assert.match(folder.stderr, /^package\.json\n✖ "textTimeline": "src\/timeline" is a folder/);
  assert.doesNotMatch(folder.stderr, /EISDIR/);

  writeFileSync(join(root, "outside.json"), JSON.stringify({ items: [] }));
  for (const [key, val, pat] of [
    [
      "textTimeline",
      "../outside.json",
      /Timeline file escapes film directory: "\.\.\/outside\.json"/,
    ],
    ["sfx", "../../outside", /sfx/i],
    ["soundVault", "../../../outside-escape", /soundVault/],
    ["sfx", "package.json", /sfx.*file/i],
    ["soundSources", { ok: "src" }, /soundSources.*folder/i],
  ]) {
    writeJson("package.json", { "live-studio": { [key]: val } });
    const res = runCheck();
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stderr, pat);
  }
});

test("LIVE_PROJECT spelt one letter off stops check, never checking the folder it stands in", () => {
  const r = spawnSync("bun", [CHECK], {
    cwd: tmpdir(),
    env: { ...process.env, LIVE_PROJCT: "films/x" },
    encoding: "utf8",
    timeout: 60000,
  });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(
    r.stderr,
    /LIVE_PROJCT is set in the environment, one letter off LIVE_PROJECT that this command reads: did you mean LIVE_PROJECT\?/,
  );
});

test("check handles tail cuts and custom timelines in mix.py, per-clip sfx clocks, bad/empty wavs, and shots/adjust bounds", (t) => {
  const T = (f) => `src/timeline/${f}.json`;
  const { dir, writeJson, runCheck, runMix } = makeFilm(
    t,
    "studio-r19-check-",
    {
      sfx: "sound/sfx",
      soundVault: false,
      soundTimeline: T("custom_audio"),
      textTimeline: T("text"),
      timingTimeline: T("timing"),
      shotsTimeline: T("shots"),
      adjustmentTimeline: T("adjust"),
    },
    {
      end: 10,
      files: {
        [T("timing")]: { freezes: [{ at: 2, duration: 2 }], cuts: [{ from: 8, to: 10 }] },
        [T("text")]: {
          preset: "zack-d-films",
          items: [{ kind: "text", text: "CUT WHOLE", size: 56, from: 8.5, to: 9.5 }],
        },
        [T("custom_audio")]: {
          voice: false,
          beds: [
            { name: "beep", track: "bgm", from: 8.5, to: 9.5, gain: -6, fadeIn: 0, fadeOut: 0 },
          ],
          sfx: [{ name: "beep", track: "sfx", at: 8.5, length: 0.5, gain: 0 }],
        },
        [T("shots")]: [{ t: 0 }, { t: 5 }],
        [T("adjust")]: {
          items: [{ id: "a1", name: "Warm", from: 0, to: 5, track: 0, grade: { warmth: 10 } }],
        },
      },
    },
  );
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  writeWav(join(dir, "sound/sfx/beep.wav"), 1);
  assert.equal(runCheck().status, 0);
  assert.equal(runMix().status, 0);

  const setTimingAndAudio = (timing, audio) => {
    writeJson(T("timing"), timing);
    writeJson(T("custom_audio"), audio);
  };
  setTimingAndAudio(
    { layerKinds: { sfx: { base: { cuts: [{ from: 6, to: 10 }] }, changes: [] } } },
    {
      voice: false,
      beds: [{ name: "beep", track: "bgm", from: 7, to: 9, gain: -6, fadeIn: 0, fadeOut: 0 }],
      sfx: [],
    },
  );
  assert.equal(runCheck().status, 0);

  setTimingAndAudio(
    { layerKinds: { sfx: { base: { freezes: [{ at: 2, duration: 4 }] }, changes: [] } } },
    {
      voice: false,
      beds: [{ name: "beep", track: "bgm", from: 11, to: 13, gain: -6, fadeIn: 0, fadeOut: 0 }],
      sfx: [],
    },
  );
  assert.equal(runCheck().status, 1);

  writeFileSync(join(dir, "sound/sfx/badwav.wav"), "not a wav");
  setTimingAndAudio(
    {},
    {
      voice: false,
      beds: [],
      sfx: [{ name: "badwav", track: "sfx", at: 1, length: 0.5, gain: 0 }],
    },
  );
  assert.equal(runCheck().status, 1);

  writeWav(join(dir, "sound/sfx/empty.wav"), 0);
  setTimingAndAudio({}, { voice: false, beds: [], sfx: [{ name: "empty", at: 0, gain: 0 }] });
  const emptyChk = runCheck();
  assert.equal(emptyChk.status, 1);
  assert.match(emptyChk.stderr, /empty/);

  setTimingAndAudio({}, { voice: false, beds: [], sfx: [] });
  writeJson("src/timeline/shots.json", [{ t: -1 }, { t: 15, hits: [{ t: 16, amount: 0.5 }] }]);
  writeJson("src/timeline/adjust.json", {
    items: [{ id: "a1", name: "Late", from: 20, to: 25, track: 0, grade: { warmth: 10 } }],
  });
  const boundsCheck = runCheck("--json");
  assert.equal(boundsCheck.status, 1);
  assert.doesNotMatch(boundsCheck.stdout, /15s\.\.10s/);

  rmSync(join(dir, "src/timeline/timing.json"));
  const missingTiming = runCheck();
  assert.equal(missingTiming.status, 1);
  assert.match(missingTiming.stderr, /timing\.json/);
});

test("check catches sfx start >= file length, missing full_voice.wav, missing edit.json, and mix.py creates missing sound/ safely", (t) => {
  const { dir, writeJson, runCheck, runMix } = makeFilm(
    t,
    "studio-check-r21-",
    {
      sfx: "sfx",
      soundVault: false,
      soundTimeline: "src/timeline/audio.json",
      timingTimeline: "src/timeline/timing.json",
    },
    { end: 5, files: { "src/timeline/timing.json": {} } },
  );
  mkdirSync(join(dir, "sfx"), { recursive: true });
  writeWav(join(dir, "sfx/beep.wav"), 1);
  const aud = (body) => writeJson("src/timeline/audio.json", body);

  aud({ voice: false, beds: [], sfx: [{ name: "beep", at: 0, gain: 0 }] });
  assert.equal(runCheck().status, 0);
  const mixOut = runMix();
  assert.equal(mixOut.status, 0, mixOut.stdout + mixOut.stderr);
  assert.doesNotMatch(mixOut.stderr, /Traceback|FileNotFoundError/);

  aud({
    voice: false,
    beds: [],
    sfx: [{ name: "beep", at: 0, start: 5, length: 0.5, gain: 0, reverse: true }],
  });
  const badStart = runCheck();
  assert.equal(badStart.status, 1);
  assert.match(badStart.stderr, /start/);

  aud({ beds: [], sfx: [{ name: "beep", at: 0, start: 5, gain: 0, reverse: true }] });
  assert.equal(runMix().status, 0);

  aud({ voice: true, beds: [], sfx: [] });
  const voiceTrue = runCheck();
  assert.equal(voiceTrue.status, 1);
  assert.match(voiceTrue.stderr, /full_voice\.wav/);

  rmSync(join(dir, "src/edit.json"));
  aud({ voice: false, beds: [], sfx: [] });
  const noEditChk = runCheck();
  assert.equal(noEditChk.status, 1);
  assert.match(noEditChk.stderr, /edit\.json/);
  const noEditMix = runMix();
  assert.equal(noEditMix.status, 1);
  assert.doesNotMatch(noEditMix.stderr, /Traceback/);
});

test("a shared camera and key-file path keeps every applicable schema", (t) => {
  const file = "src/timeline/cam.json";
  const { writeJson, runCheck } = makeFilm(t, "check-shared-schema-", {
    camTimeline: file,
    keyFiles: { [file]: "cam" },
    soundVault: false,
  });
  for (const fov of ["wide", 50]) {
    writeJson(file, [{ t: 0, p: [0, 1, 5], l: [0, 1, 0], fov }]);
    const checked = runCheck("--json");
    assert.equal(checked.status, typeof fov === "string" ? 1 : 0, checked.stdout + checked.stderr);
    if (typeof fov === "string")
      assert.match(JSON.stringify(JSON.parse(checked.stdout).problems), /cam\.json.*fov/);
  }
});

test("check flags directory-as-choices, bad ancestor vault.json, and probes default full_voice.wav when unmuted", (t) => {
  const { root, dir, writeJson, runCheck } = makeFilm(
    t,
    "check-vault-voice-",
    { soundTimeline: "src/timeline/audio.json", sfx: "sound/sfx", soundVault: false },
    {
      end: 3,
      sub: "film",
      files: { "src/timeline/audio.json": { voice: false, beds: [], sfx: [] } },
    },
  );
  const probs = () => JSON.stringify(JSON.parse(runCheck("--json").stdout).problems);
  mkdirSync(join(dir, "choices.json"));
  assert.equal(runCheck("--json").status, 1);
  assert.match(probs(), /choices\.json.*folder/);
  rmSync(join(dir, "choices.json"), { recursive: true, force: true });

  writeFileSync(join(root, "vault.json"), JSON.stringify({ root: 123 }));
  for (const soundVault of [undefined, false]) {
    writeJson("package.json", {
      "live-studio": { soundTimeline: "src/timeline/audio.json", sfx: "sound/sfx", soundVault },
    });
    const res = runCheck("--json");
    assert.equal(res.status, soundVault === false ? 0 : 1);
    if (soundVault !== false)
      assert.match(
        JSON.stringify(JSON.parse(res.stdout).problems),
        /vault\.json.*root.*folder path/,
      );
  }

  mkdirSync(join(dir, "assets/public/agent"), { recursive: true });
  writeFileSync(join(dir, "assets/public/agent/full_voice.wav"), "truncated voice file");
  for (const voice of [true, undefined, false]) {
    writeJson("src/timeline/audio.json", { voice, beds: [], sfx: [] });
    const res = runCheck("--json");
    assert.equal(res.status, voice === false ? 0 : 1);
    if (voice !== false)
      assert.match(
        JSON.stringify(JSON.parse(res.stdout).problems),
        /full_voice\.wav.*corrupt|corrupt.*full_voice\.wav/,
      );
  }
});

test("check redirects render sub-checks, validates text presets/defaults/fonts, and checks speed-adjusted blank gaps", (t) => {
  const { writeJson, runCheck } = makeFilm(
    t,
    "studio-check-preset-",
    { textTimeline: "src/timeline/text.json" },
    { end: 8 },
  );
  const redir = runCheck("pops");
  assert.equal(redir.status, 2);
  assert.match(redir.stderr, /bun run render stills --check pops/);

  const wt = (b) => writeJson("src/timeline/text.json", b);
  const probsText = () =>
    (JSON.parse(runCheck("--json").stdout).problems ?? []).map((p) => p.issue).join("\n");
  const warnText = () => (JSON.parse(runCheck("--json").stdout).warnings ?? []).join("\n");
  wt({
    preset: "zack-d-films",
    items: [
      { from: 0, to: 1.5, text: "it was strange" },
      { from: 1.4, to: 3.0, y: 0.784, text: "under the bed", preset: "no-such-preset" },
    ],
  });
  assert.match(probsText(), /zack-d-films/);

  wt({
    preset: "zack-d-films",
    defaults: { color: "#FFFFFF" },
    items: [{ from: 0, to: 1.5, text: "it was strange", font: "manrope" }],
  });
  const overrideProbs = probsText();
  assert.match(overrideProbs, /cannot override "color"/);
  assert.match(overrideProbs, /cannot override "font"/);

  wt({ items: [{ kind: "text", from: 0, to: 1.5, text: "raw subtitle without preset" }] });
  assert.match(probsText(), /screen-space text must use a built-in preset/);

  wt({
    preset: "zack-d-films",
    items: [
      { from: 0, to: 1.5, text: "it was strange" },
      { from: 1.4, to: 3.0, y: 0.784, text: "under the bed" },
      {
        kind: "text",
        preset: null,
        from: 3.2,
        to: 4.5,
        y: 0.2,
        text: "LABEL",
        font: "missing-font",
      },
    ],
  });
  const okPreset = runCheck("--json");
  assert.equal(okPreset.status, 0, okPreset.stdout + okPreset.stderr);
  const okWarns = (JSON.parse(okPreset.stdout).warnings ?? []).join("\n");
  assert.match(okWarns, /overlap by 0\.100 s/);
  assert.match(okWarns, /unknown built-in font/);

  const baseItems = [
    { from: 0, to: 0.534, text: "She jumped" },
    { from: 0.2, to: 2.0, y: 0.2, text: "30,000 FT" },
    { from: 0.567, to: 1.5, text: "from a plane" },
  ];
  wt({
    items: baseItems.map((it) => ({
      kind: "text",
      preset: null,
      x: 0.5,
      y: 0.784,
      size: 75,
      ...it,
    })),
  });
  assert.match(warnText(), /0\.033 s blank gap/);
  wt({ preset: "zack-d-films", items: baseItems });
  assert.doesNotMatch(warnText(), /blank gap/);

  writeJson("package.json", {
    "live-studio": {
      textTimeline: "src/timeline/text.json",
      timingTimeline: "src/timeline/timing.json",
    },
  });
  writeJson("src/timeline/timing.json", { speeds: [{ from: 0, to: 4, rate: 2 }] });
  wt({
    preset: "zack-d-films",
    items: [
      { from: 0, to: 1.0, text: "She jumped" },
      { from: 1.08, to: 2.5, text: "from a plane" },
    ],
  });
  assert.match(warnText(), /0\.040 s blank gap/);
});
