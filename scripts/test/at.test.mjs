import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { noteMoment, whatsAt } from "../at.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const AT = join(ROOT, "scripts/at.ts");

const film = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "at-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "");
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "at-demo",
      "live-studio": {
        ratio: "16:9",
        fps: 30,
        timingTimeline: "src/timeline/timing.json",
        soundTimeline: "src/timeline/audio.json",
        cameraTimeline: "src/timeline/cam.json",
      },
    }),
  );
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 10 }));
  writeFileSync(join(dir, "src/timeline/timing.json"), "{}");
  writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify({ voice: false, beds: [], sfx: [] }));
  writeFileSync(join(dir, "src/timeline/cam.json"), JSON.stringify([{ t: 0, p: [0, 0, 0], l: [0, 0, -5], fov: 50 }]));
  return dir;
};

const runAt = (dir, args) =>
  spawnSync(process.execPath, [AT, ...args], {
    env: { ...process.env, LIVE_PROJECT: dir },
    encoding: "utf8",
  });

test("at evaluates speed clocks, Freeze output-clock optics, and camera anchor fallbacks safely", (t) => {
  const dir = film(t);
  const put = (p, v) => writeFileSync(join(dir, p), JSON.stringify(v));
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  pkg["live-studio"].shotsTimeline = "src/timeline/shots.json";
  put("package.json", pkg);
  put("src/edit.json", { end: 10 });
  put("src/timeline/timing.json", { speeds: [{ from: 0, to: 10, rate: 2 }] });
  put("src/timeline/cam.json", [
    { t: 2, p: [0, 0, 10], l: [0, 0, 0], fov: 50 },
    { t: 9, p: [0, 0, 5], l: [0, 0, 0], fov: 30 },
  ]);
  const sped = whatsAt(dir, 4.1);
  assert.equal(sped.scene, 8.2);
  assert.equal(sped.cam.fov !== undefined, true);

  put("src/edit.json", { end: 8 });
  put("src/timeline/timing.json", { freezes: [{ at: 2, duration: 3 }] });
  put("src/timeline/cam.json", [{ t: 0, p: [0, 0, 10], l: [0, 0, 0], fov: 50, focus: 4 }]);
  put("src/timeline/shots.json", [
    {
      t: 0,
      cameraClock: "output",
      optics: {
        focus: { here: { t: 32 / 11, value: 9 } },
        focalLength: { wide: { t: 0, value: 24 }, long: { t: 64 / 11, value: 50, ease: "linear" } },
      },
    },
  ]);
  const frozen = whatsAt(dir, 4);
  assert.equal(frozen.scene, 2);
  assert.equal(frozen.cam.mm, 37);
  assert.equal(frozen.cam.focus, "9m");

  put("src/timeline/timing.json", {});
  put("src/timeline/shots.json", [{ t: 0, camera: { fovAxis: { mode: "horizontal", aspect: 1 } } }]);
  const rig = whatsAt(dir, 2).cam;
  assert.equal(rig.fov, 29.4);
  assert.equal(rig.evaluation, "authored");

  const unknown = { target: "Actor", offset: [0, 0, 0] };
  put("src/timeline/shots.json", [{ t: 0 }]);
  put("src/timeline/cam.json", [
    { t: 0, p: unknown, l: [0, 0, 0], fov: 50 },
    { t: 4, p: unknown, l: [0, 0, 0], fov: 50, dollyZoomScale: 2, motion: "linear", ease: "linear" },
  ]);
  assert.equal(whatsAt(dir, 2).cam.fov, null);
});

test("at #N maps notes across speed/freeze edits, skips malformed notes in numbering, and keeps deleted slots", (t) => {
  const dir = film(t);
  mkdirSync(join(dir, "notes"));
  writeFileSync(join(dir, "src/timeline/timing.json"), JSON.stringify({ speeds: [{ from: 0, to: 10, rate: 2 }] }));
  writeFileSync(
    join(dir, "notes/deleted.jsonl"),
    JSON.stringify({ id: "gone", t: 1, scene: 1, time: "00:01.000", text: "deleted one", shot: 0, at: "2026-11-01T00:00:00Z" }) + "\n",
  );
  writeFileSync(
    join(dir, "notes/notes.jsonl"),
    [
      "not-json-missing-fields",
      JSON.stringify({ id: "hand", t: 8.2, scene: 8.2, time: "00:08.200", text: "the hand", shot: 1, at: "2026-11-02T00:00:00Z", done: false }),
      JSON.stringify({ id: "nullt", t: null, time: "00:00.000", shot: 0, context: { shot: { into: 0.2 } }, text: "null t", at: "2026-11-03T00:00:00Z", done: false }),
    ].join("\n") + "\n",
  );
  const res = runAt(dir, ["#2", "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.note.id, "hand");
  assert.ok(Math.abs(parsed.note.heard - 4.1) < 1e-6);
  assert.doesNotThrow(() => noteMoment(dir, "#3"));

  assert.notEqual(runAt(dir, ["-0.5"]).status, 0);
  assert.notEqual(runAt(dir, ["99"]).status, 0);
});

test("at formats point focus, Auto rack, pixel-plane intersection, and bad CLI flags", (t) => {
  const dir = film(t);
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  pkg["live-studio"].shotsTimeline = "src/timeline/shots.json";
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
  writeFileSync(
    join(dir, "src/timeline/shots.json"),
    JSON.stringify([
      {
        t: 0,
        optics: {
          focus: {
            a: { t: 0, value: null },
            b: { t: 2, value: { point: [1, 2.5, 3], label: "Wall" }, ease: "linear" },
            c: { t: 4, value: { point: [4, 5, 6] }, ease: "hold" },
          },
        },
      },
    ]),
  );
  assert.equal(whatsAt(dir, 1).cam?.focus, "Auto -> Wall (1,2.5,3) (50%)");
  assert.equal(whatsAt(dir, 2).cam?.focus, "Wall (1,2.5,3)");
  assert.equal(whatsAt(dir, 4).cam?.focus, "point (4,5,6)");

  const px = runAt(dir, ["4.1", "--pixel", "960,540", "--plane", "z=-5", "--json"]);
  assert.equal(px.status, 0, px.stderr);
  const got = JSON.parse(px.stdout);
  assert.deepEqual(got.pixel, { at: [960, 540], plane: "z=-5", point: [0, 0, -5] });
  assert.match(runAt(dir, ["4.1", "--pixel", "960,540", "--plane", "y=1"]).stdout, /never meets y=1/);
  assert.equal(runAt(dir, ["4.1", "--pixel", "960,540"]).status, 2);
  assert.equal(runAt(dir, ["4.1", "--pixel", "960,540", "--plane", "z=-5", "--plane", "z=-6"]).status, 2);
});

test("at --point says where each world point lands in the frame", (t) => {
  const dir = film(t);
  const res = runAt(dir, ["1", "--point", "0,0,-5", "--point", "-30,0,-5", "--point", "0,0,5", "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const [ahead, left, behind] = JSON.parse(res.stdout).points;
  assert.deepEqual(ahead, { at: [0, 0, -5], pixel: [960, 540], inFrame: true, distance: 5 });
  assert.equal(left.inFrame, false);
  assert.ok(left.pixel[0] < 0);
  assert.deepEqual(behind, { at: [0, 0, 5], pixel: null, inFrame: false, distance: 5 });
  assert.equal(runAt(dir, ["1", "--point", "1,2"]).status, 2);
});

test("at reflects muted tracks, per-clip mute, choices.json swaps, and repeated SFX EOF under speeds", (t) => {
  const dir = film(t);
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  const ff = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=d=1", join(dir, "sound/sfx/tone.wav")]);
  assert.equal(ff.status, 0);
  writeFileSync(join(dir, "sound/sfx/alt.wav"), readFileSync(join(dir, "sound/sfx/tone.wav")));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 4 }));
  writeFileSync(join(dir, "choices.json"), JSON.stringify({ tone: { set: "off" } }));
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({
      voice: false,
      tracks: [{ id: "m", name: "Muted", mute: true }],
      beds: [{ name: "tone", from: 0, to: 1, gain: 0, track: "m" }],
      sfx: [
        { name: "tone", at: 0, length: 4, gain: 0, try: ["alt"] },
        { name: "alt", at: 1, length: 0.5, gain: 0, muted: true },
      ],
    }),
  );
  const chosen = whatsAt(dir, 0.5);
  assert.equal(chosen.sounds.find((s) => s.list === "beds")?.muted, true);
  assert.equal(chosen.sounds.find((s) => s.picked)?.picked, "off");

  writeFileSync(join(dir, "choices.json"), "{}");
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({ voice: false, beds: [], sfx: [{ name: "tone", at: 0, length: 4, gain: 0 }] }),
  );
  for (const rate of [1, 2]) {
    writeFileSync(
      join(dir, "src/timeline/timing.json"),
      JSON.stringify({
        main: [
          { id: "a", kind: "clip", sourceFrom: 0, sourceTo: 2 },
          { id: "b", kind: "clip", sourceFrom: 0, sourceTo: 2 },
        ],
        speeds: [{ from: 0, to: 4, rate }],
      }),
    );
    assert.equal(whatsAt(dir, 0.5 / rate).sounds.length, 1);
    assert.equal(whatsAt(dir, 1.5 / rate).sounds.length, 0);
    assert.equal(whatsAt(dir, 2.5 / rate).sounds.length, 1);
  }
});

test("at reports disabled adjustment looks, black gap causes, and corrupted studio JSON without tracebacks", (t) => {
  const dir = film(t);
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  pkg["live-studio"].adjustmentTimeline = "src/timeline/adjust.json";
  pkg["live-studio"].textTimeline = "src/timeline/text.json";
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
  writeFileSync(
    join(dir, "src/timeline/adjust.json"),
    JSON.stringify({ items: [{ s: 0, e: 4, enabled: false, look: "noir" }] }),
  );
  writeFileSync(
    join(dir, "src/timeline/text.json"),
    JSON.stringify({ items: [{ s: 0, e: 4, text: "Hidden", hidden: true }] }),
  );
  writeFileSync(join(dir, "src/timeline/timing.json"), JSON.stringify({ gaps: [{ at: 2, dur: 1 }] }));
  const gapped = whatsAt(dir, 2.5);
  assert.equal(gapped.texts.length, 0);
  assert.equal(gapped.looks.some((l) => String(l.text).includes("noir") && !String(l.text).includes("disabled")), false);

  mkdirSync(join(dir, "renders"), { recursive: true });
  writeFileSync(join(dir, "renders/cuts.json"), JSON.stringify({ bad: true }));
  const r = runAt(dir, ["1"]);
  assert.equal(r.status, 0, r.stderr);

  writeFileSync(join(dir, "src/timeline/timing.json"), "{broken");
  const bad = runAt(dir, ["1"]);
  assert.notEqual(bad.status, 0);
  assert.doesNotMatch(bad.stderr, /Traceback/);
});

test("at resolves standalone reference notes on recorded video clock and scopes nearby notes across speeds", (t) => {
  const dir = film(t);
  mkdirSync(join(dir, "notes"));
  const refNote = {
    id: "refafter",
    t: 47.926,
    time: "00:47.926",
    shot: 1,
    scene: 8.2,
    text: "Reference cue",
    compareVideo: { path: "references/ref.mp4", category: "reference", layout: "single", startSec: 2 },
  };
  writeFileSync(join(dir, "notes/notes.jsonl"), [refNote, { ...refNote, id: "refinside", t: 6.25 }].map((r) => JSON.stringify(r)).join("\n"));
  const found = JSON.parse(runAt(dir, ["refafter", "--json"]).stdout);
  assert.deepEqual(found.note.reference, { path: "references/ref.mp4", at: 45.926 });
  assert.equal(found.note.heard, 47.926);
  assert.equal(found.pastEnd, undefined);
  assert.equal(found.shot, undefined);
  assert.equal(whatsAt(dir, 6.25).notes.length, 0);
  const proj = runAt(dir, ["refafter", "--pixel", "0.5,0.5", "--plane", "y=0"]);
  assert.equal(proj.status, 2);
  assert.match(proj.stderr, /require a film frame/);

  writeFileSync(
    join(dir, "notes/notes.jsonl"),
    [{ id: "self", scene: 5 }, { id: "other", scene: 5.5 }, { id: "far", scene: 18 }]
      .map(({ id, scene }, i) => JSON.stringify({ id, t: scene, scene, text: id, shot: 0, time: "", at: `2026-11-0${i + 1}` }))
      .join("\n"),
  );
  for (const rate of [0.5, 1, 2]) {
    writeFileSync(join(dir, "src/timeline/timing.json"), JSON.stringify({ speeds: [{ from: 0, to: 10, rate }] }));
    for (const sel of ["self", "#1"]) {
      const s = JSON.parse(runAt(dir, [sel, "--json"]).stdout);
      assert.equal(s.note.id, "self");
      assert.deepEqual(s.notes.map((n) => n.id), ["other"]);
    }
    assert.deepEqual(JSON.parse(runAt(dir, [String(5 / rate), "--json"]).stdout).notes.map((n) => n.id).sort(), ["other", "self"]);
  }
  const readable = runAt(dir, ["self"]);
  assert.match(readable.stdout, /notes heard within 3 s: other \(open\) at/);
  assert.doesNotMatch(readable.stdout, /self \(open\) at/);
});

test("at --scene lists every heard second that shows a scene second, a Freeze as one range", (t) => {
  const dir = film(t);
  writeFileSync(
    join(dir, "src/timeline/timing.json"),
    JSON.stringify({ freezes: [{ at: 2, duration: 1 }], speeds: [{ from: 4, to: 8, rate: 2 }] }),
  );
  const heard = (scene) => {
    const res = runAt(dir, ["--scene", scene, "--json"]);
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout).heard;
  };
  assert.deepEqual(heard("2"), [{ from: 2, to: 3 }]);
  assert.deepEqual(heard("0:02"), [{ from: 2, to: 3 }]);
  assert.deepEqual(heard("6"), [{ from: 6, to: 6 }]);
  assert.deepEqual(heard("11"), []);
  assert.equal(runAt(dir, ["3", "--scene", "2"]).status, 2);
});

test("at reports no cut where the lens runs straight through a shot row", (t) => {
  const dir = film(t);
  mkdirSync(join(dir, "renders"));
  const video = join(dir, "renders/draft_video.mp4");
  writeFileSync(video, "picture");
  const { size, mtimeMs } = statSync(video);
  writeFileSync(`${video}.review.json`, JSON.stringify({ cuts: [1, 3], runsOn: [3], size, mtimeMs: Math.trunc(mtimeMs) }));
  const cutNear = (second) => {
    const res = runAt(dir, [second, "--json"]);
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout).cut?.at ?? null;
  };
  assert.equal(cutNear("1"), 1);
  assert.equal(cutNear("3"), null);
});
