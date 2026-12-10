import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

import { mediaFixture } from "./media-fixture.mjs";

const SHEET = resolve(import.meta.dirname, "../review/sheet.py");
const media = mediaFixture();

const fixture = (t, video = "renders/draft_video.mp4", size = "320x180") => {
  const dir = mkdtempSync(join(tmpdir(), "sheet-view-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, video);
  mkdirSync(dirname(file), { recursive: true });
  media(file, ["-f", "lavfi", "-i", `color=red:s=${size}:r=30:d=1`, "-f", "lavfi", "-i", `color=blue:s=${size}:r=30:d=1`, "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0", "-pix_fmt", "yuv420p"]);
  const run = (...args) => spawnSync("python", [SHEET, video, ...args], { cwd: dir, encoding: "utf8", timeout: 60000 });
  return { dir, file, video, run };
};

const indexOf = (r) => {
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const path = /^index: (.+)$/m.exec(r.stdout)?.[1].trim();
  assert.ok(path, r.stdout);
  return { path, data: JSON.parse(readFileSync(path, "utf8")) };
};

const dimensions = (file) => {
  const r = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", file], { encoding: "utf8" });
  const s = JSON.parse(r.stdout).streams[0];
  return [s.width, s.height];
};

const rgb = (file, filter = "scale=1:1") => [
  ...spawnSync("ffmpeg", ["-v", "error", "-i", file, "-vf", filter, "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]).stdout.subarray(0, 3),
];

const withNarration = (f, { muted = false, missing = false } = {}) => {
  const put = (path, value) => {
    mkdirSync(dirname(join(f.dir, path)), { recursive: true });
    writeFileSync(join(f.dir, path), typeof value === "string" ? value : JSON.stringify(value));
  };
  put("package.json", { "live-studio": { soundTimeline: "src/timeline/audio.json", soundVault: false, timingTimeline: "src/timeline/timing.json", sfx: "sound/sfx" } });
  put("src/scene.ts", "export const scene = {};\n");
  put("src/edit.json", { end: 4 });
  put("src/timeline/timing.json", { speeds: [{ from: 0, to: 4, rate: 2 }] });
  put("src/timeline/audio.json", { narration: "narr", beds: [], tracks: [{ id: "voice", mute: muted }], sfx: [{ name: "narr", at: 0, length: 4, track: "voice" }] });
  mkdirSync(join(f.dir, "sound/sfx"), { recursive: true });
  if (!missing) media(join(f.dir, "sound/sfx/narr.wav"), ["-f", "lavfi", "-i", "sine=duration=4"]);
  put("renders/live/voice_map.json", {
    lines: [
      { text: "first", s: 0, e: 2, words: [{ w: "first", s: 0, e: 2 }] },
      { text: "second", s: 2, e: 4, words: [{ w: "second", s: 2, e: 4 }] },
    ],
  });
  put("renders/cuts.json", [1]);
  const fresh = new Date(Date.now() + 2000);
  utimesSync(f.file, fresh, fresh);
  return put;
};

test("frames, overview, chunk/span/--start clocks, and invalid range rejections", (t) => {
  const f = fixture(t);
  for (const args of [["frames", "1-0/4"], ["frames", "0-2/41"], ["overview", "1"], ["frames", "0:75"]]) {
    const r = f.run(...args);
    assert.equal(r.status, 2);
    assert.doesNotMatch(r.stderr, /Traceback/);
  }
  assert.deepEqual(readdirSync(join(f.dir, "renders")), ["draft_video.mp4"]);

  const { data } = indexOf(f.run("frames", "0.5,1-2/2"));
  assert.deepEqual(data.entries.map((e) => e.requestedTime), [0.5, 1.25, 1.75]);
  assert.ok(rgb(data.entries[0].frame)[0] > 220 && rgb(data.entries[1].frame)[2] > 220);

  const clampedOv = indexOf(f.run("overview", "0-2.5/4")).data;
  assert.equal(clampedOv.entries.length, 4);
  assert.ok(clampedOv.entries.every((e) => e.requestedTime < 2));
  const clampedFr = indexOf(f.run("frames", "0-2.5/4")).data;
  assert.equal(clampedFr.entries.length, 4);
  assert.ok(clampedFr.entries.every((e) => e.requestedTime < 2));
  assert.equal(f.run("frames", "0-3.5/4").status, 2);
  assert.equal(f.run("frames", "2.1-2.5/4").status, 2);
  assert.equal(f.run("frames", "2.5").status, 2);
});

test("overview grids and --start clocks generate follow-up sheet commands cleanly", (t) => {
  const f = fixture(t);
  const ov = indexOf(f.run("overview", "1-2/32")).data;
  assert.equal(ov.entries.length, 32);
  assert.equal(new Set(ov.entries.map((e) => e.sheet)).size, 2);

  const custom = fixture(t, "renders/custom.mp4");
  writeFileSync(join(custom.dir, "package.json"), JSON.stringify({ scripts: { sheet: `python "${SHEET}"` } }));
  const first = indexOf(spawnSync("python", [SHEET, custom.video, "overview", "60-61/1", "--start", "60"], { cwd: custom.dir, encoding: "utf8" }));
  const cmd = first.data.entries[0].commands.frames;
  const next = indexOf(spawnSync(cmd.argv[0], cmd.argv.slice(1), { cwd: custom.dir, encoding: "utf8" }));
  assert.equal(next.data.source.start, 60);
  assert.equal(next.data.entries[0].time, 60.5);
});

test("frames preserve geometry across format changes, SAR changes, display rotation, and first stream selection", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sheet-shape-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  media(join(dir, "landscape.mkv"), ["-f", "lavfi", "-i", "color=red:s=320x180:r=25:d=1", "-c:v", "libx264", "-g", "25", "-x264-params", "repeat-headers=1"]);
  media(join(dir, "portrait.mkv"), ["-f", "lavfi", "-i", "color=blue:s=180x320:r=25:d=1", "-c:v", "libx264", "-g", "25", "-x264-params", "repeat-headers=1"]);
  writeFileSync(join(dir, "seq.txt"), "file 'landscape.mkv'\nfile 'portrait.mkv'\n");
  const change = join(dir, "change.ts");
  media(change, ["-f", "concat", "-i", join(dir, "seq.txt"), "-c", "copy"]);
  assert.deepEqual(dimensions(indexOf(spawnSync("python", [SHEET, change, "frames", "1.4"], { cwd: dir, encoding: "utf8" })).data.entries[0].frame), [180, 320]);

  const deliver = resolve(import.meta.dirname, "../review/deliver.py");
  assert.equal(spawnSync("python", [deliver, change, "--youtube", "0.8-1.36"], { cwd: dir, encoding: "utf8" }).status, 1);

  media(join(dir, "wide.mkv"), ["-f", "lavfi", "-i", "color=blue:s=320x180:r=25:d=1", "-vf", "setsar=2/1", "-c:v", "libx264", "-g", "25", "-x264-params", "repeat-headers=1"]);
  writeFileSync(join(dir, "sar.txt"), "file 'landscape.mkv'\nfile 'wide.mkv'\n");
  media(join(dir, "sar.ts"), ["-f", "concat", "-i", join(dir, "sar.txt"), "-c", "copy"]);
  const sarData = indexOf(spawnSync("python", [SHEET, join(dir, "sar.ts"), "frames", "0.96,1"], { cwd: dir, encoding: "utf8" })).data;
  assert.deepEqual(sarData.entries.map((e) => e.sampleAspectRatio), ["1", "2"]);

  const rot = join(dir, "rotated.mp4");
  media(rot, ["-display_rotation", "90", "-i", join(dir, "landscape.mkv"), "-c", "copy"]);
  assert.deepEqual(dimensions(indexOf(spawnSync("python", [SHEET, rot, "overview", "0-1/1"], { cwd: dir, encoding: "utf8" })).data.entries[0].sheet), [720, 1280]);
});

test("narration context readiness and muted/stale gating", (t) => {
  const f = fixture(t);
  withNarration(f);
  const ready = indexOf(f.run("frames", "0.99,1.5")).data;
  assert.equal(ready.context.status, "ready");
  assert.deepEqual(ready.entries.map((e) => [e.shot, e.narration.text]), [[0, "first"], [1, "second"]]);

  const fm = fixture(t);
  withNarration(fm, { muted: true });
  assert.equal(indexOf(fm.run("frames", "0.5")).data.context.status, "muted");

  const fs = fixture(t);
  const put = withNarration(fs);
  put("src/scene.ts", "export const changed = true;\n");
  const future = new Date(Date.now() + 5000);
  utimesSync(join(fs.dir, "src/scene.ts"), future, future);
  const ds = indexOf(fs.run("frames", "0.5")).data;
  assert.equal(ds.context.status, "stale");
  assert.ok(ds.entries.every((e) => !e.narration));
});

test("missing narration context and foreign video gating", (t) => {
  for (const kind of ["missing", "foreign"]) {
    const fk = fixture(t, kind === "foreign" ? "reference.mp4" : undefined);
    withNarration(fk, { missing: kind === "missing" });
    const d = indexOf(fk.run("frames", "0.5")).data;
    assert.equal(d.context.status, kind === "missing" ? "unavailable" : "foreign");
    assert.ok(d.entries.every((e) => !e.narration));
  }
});

test("VFR delayed video, AVI missing PTS, and Matroska audio-tail bounds", (t) => {
  const vfr = fixture(t, "delayed.mp4");
  media(vfr.file, ["-itsoffset", "1", "-f", "lavfi", "-i", "color=red:s=160x90:r=4:d=1,drawbox=c=blue:t=fill:enable='gte(t,0.5)',select='not(mod(n,2))',setpts=4*PTS", "-f", "lavfi", "-i", "anullsrc=d=4", "-map", "0:v", "-map", "1:a", "-fps_mode", "vfr", "-c:v", "libx264", "-c:a", "aac"]);
  const vfrData = indexOf(vfr.run("frames", "2.8,3")).data;
  assert.equal(vfrData.source.pictureFrom, 1);
  assert.deepEqual(vfrData.entries.map((e) => e.sourceTime), [1, 3]);

  const avi = fixture(t, "legacy.avi");
  media(avi.file, ["-f", "lavfi", "-i", "testsrc2=r=25:s=160x90:d=2", "-c:v", "mpeg4", "-bf", "2", "-g", "12"]);
  assert.deepEqual(indexOf(avi.run("frames", "0.52,1.995,2.02")).data.entries.map((e) => e.sourceTime), [0.52, 1.96, 2]);

  const mkv = fixture(t, "sparse.mkv");
  media(mkv.file, ["-itsoffset", "0.6", "-f", "lavfi", "-i", "color=red:s=160x96:r=4:d=1.5,select='not(eq(n,2))',setpts='if(gte(N,2),PTS+0.5/TB,PTS)'", "-f", "lavfi", "-i", "sine=f=310:r=48000:d=3", "-c:v", "libx264", "-bf", "0", "-fps_mode", "vfr", "-c:a", "pcm_s16le"]);
  assert.equal(indexOf(mkv.run("frames", "2.4")).data.source.pictureTo, 2.5);
  assert.equal(mkv.run("frames", "2.9").status, 2);
});

test("--vs reference comparison strips and layout sizing", (t) => {
  const f = fixture(t);
  mkdirSync(join(f.dir, "references"));
  media(join(f.dir, "references/ref.mp4"), ["-f", "lavfi", "-i", "color=lime:s=160x90:r=25:d=1", "-pix_fmt", "yuv420p"]);
  const [inside, after] = indexOf(f.run("frames", "0.5,1.5", "--vs", "references/ref.mp4")).data.entries;
  assert.equal(inside.reference.sourceTime, 0.48);
  assert.equal(after.reference, null);
  assert.deepEqual(dimensions(inside.vs), [640, 180]);
  assert.ok(rgb(after.vs, "crop=320:180:0:0,scale=1:1").every((c) => c < 30));
  assert.ok(rgb(after.vs, "crop=320:180:320:0,scale=1:1")[2] > 220);
  assert.equal(f.run("0.5", "--vs", "references/ref.mp4").status, 2);
});

test("--grid and --crop pixel extraction and invalid crop bounds", (t) => {
  const f = fixture(t);
  const cropped = indexOf(f.run("frames", "1.5", "--grid", "50", "--crop", "100,40,300,180")).data.entries[0];
  assert.deepEqual(dimensions(cropped.frame), [200, 140]);
  assert.ok(rgb(cropped.frame, "crop=4:40:48:80,scale=1:1:flags=area")[1] > rgb(cropped.frame, "crop=4:40:72:80,scale=1:1:flags=area")[1] + 40);
  assert.equal(f.run("frames", "0.5", "--grid", "50", "--crop", "0,0,400,10").status, 2);

  const plainCrop = indexOf(f.run("frames", "1.5", "--crop", "100,40,300,180")).data.entries[0];
  assert.deepEqual(dimensions(plainCrop.frame), [200, 140]);
  assert.ok(rgb(plainCrop.frame, "crop=4:40:48:80,scale=1:1:flags=area")[2] > 200);
  assert.ok(rgb(plainCrop.frame, "crop=4:40:48:80,scale=1:1:flags=area")[1] < 40);
  assert.ok(!plainCrop.commands.frames.argv.includes("--grid"));
  assert.ok(plainCrop.commands.frames.argv.includes("--crop"));
});
