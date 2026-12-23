import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

import { mediaFixture } from "./media-fixture.mjs";

const cli = resolve(import.meta.dirname, "../review/reference.mjs");
const sheet = resolve(import.meta.dirname, "../review/sheet.py");
const media = mediaFixture();

const fixture = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "reference-inspect-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const video = join(dir, "reference with spaces.mkv");
  media(video, ["-f", "lavfi", "-i", "color=red:s=320x180:r=30:d=1", "-f", "lavfi", "-i", "color=blue:s=320x180:r=30:d=3", "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0", "-c:v", "ffv1"]);
  const run = (...args) => spawnSync(process.execPath, [cli, "inspect", video, ...args], { cwd: dir, encoding: "utf8", timeout: 25000 });
  return { dir, video, run };
};

const resultOf = (r) => {
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const path = /^index: (.+)$/m.exec(r.stdout)?.[1].trim();
  assert.ok(path, r.stdout);
  return { path, data: JSON.parse(readFileSync(path, "utf8")) };
};

const frameRgb = (file) => [
  ...spawnSync("ffmpeg", ["-v", "error", "-i", file, "-vf", "scale=1:1", "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]).stdout.subarray(0, 3),
];

test("reference inspect preserves overlapping captions, pinned colors, SHA-256 tamper guard, and held VFR frames", (t) => {
  const f = fixture(t);
  const vtt = join(f.dir, "dialogue.vtt");
  writeFileSync(vtt, "WEBVTT\n\n00:00.125 --> 00:01.500\n<v Steve>Door!\n\n00:00.250 --> 00:01.000\n<v Alex>Door!\n");
  const { data } = resultOf(f.run("--transcript", vtt, "--at", "0.25,0.9999995,1,1.25", "--frames", "4", "--find", "door"));
  assert.equal(data.entries.length, 4);
  assert.ok(frameRgb(data.entries[1].frame)[0] > 220 && frameRgb(data.entries[2].frame)[2] > 220);

  const follow = data.transcript.matches[0].commands.frames.argv;
  media(f.video, ["-f", "lavfi", "-i", "color=white:s=320x180:r=30:d=4", "-c:v", "ffv1"]);
  assert.match(spawnSync(follow[0], follow.slice(1), { cwd: f.dir, encoding: "utf8" }).stderr, /source SHA-256 mismatch/);

  const held = join(f.dir, "held.mp4");
  media(held, ["-itsoffset", "1", "-f", "lavfi", "-i", "color=red:s=160x90:r=4:d=1,select='not(mod(n,2))',setpts=4*PTS", "-f", "lavfi", "-i", "anullsrc=d=4", "-map", "0:v", "-map", "1:a", "-fps_mode", "vfr", "-c:v", "libx264", "-c:a", "aac"]);
  const speech = join(f.dir, "speech.vtt");
  writeFileSync(speech, "WEBVTT\n\n00:00.250 --> 00:00.750\nGate before\n\n00:02.600 --> 00:02.900\nGate during\n");
  const h = resultOf(spawnSync(process.execPath, [cli, "inspect", held, "--transcript", speech, "--at", "2.8", "--frames", "1", "--find", "Gate"], { cwd: f.dir, encoding: "utf8" })).data;
  assert.deepEqual(h.entries[0].transcript.map((c) => c.text), ["Gate during"]);
  assert.match(h.transcript.matches[0].visualReason, /outside the selected picture range/);
});

test("delayed picture bounds, audio-tail bounds, MPEG-TS/MKV packet end, and invalid flag rejection", (t) => {
  const f = fixture(t);
  for (const args of [["--at", "0.1,0.2,0.3", "--frames", "2"], ["--start", "3", "--end", "2"], ["--transcript", "missing.vtt"], ["--minutes=0"]]) {
    assert.equal(f.run(...args).status, 2);
  }
  assert.deepEqual(readdirSync(f.dir), ["reference with spaces.mkv"]);

  const late = join(f.dir, "late.mp4");
  media(late, ["-f", "lavfi", "-i", "color=green:s=192x108:r=24:d=2", "-f", "lavfi", "-i", "sine=f=444:r=48000:d=3", "-c:v", "libx264", "-c:a", "aac", "-output_ts_offset", "5"]);
  const srt = join(f.dir, "tail.srt");
  writeFileSync(srt, "1\n00:00:00,000 --> 00:00:00,700\nOpening cue\n\n2\n00:00:02,100 --> 00:00:02,800\nAfter picture\n");
  const whole = resultOf(spawnSync(process.execPath, [cli, "inspect", late, "--transcript", srt, "--find", "After", "--frames", "2"], { cwd: f.dir, encoding: "utf8" })).data;
  assert.ok(whole.entries.every((e) => e.requestedTime < 2.1));
  assert.equal(whole.transcript.matches[0].commands, undefined);
});

test("scenes detect cuts, transcript-only runs offline, failed decoder retains speech, and chunk/Unicode safety", (t) => {
  const f = fixture(t);
  const { data: scenes } = resultOf(f.run("--scenes", "--start", "0.99", "--end", "1.8", "--frames", "4"));
  assert.equal(scenes.entries.find((e) => e.reasons.includes("scene-estimate"))?.sourceTime, 1);

  const outPct = join(f.dir, "ký tự 100% và %03d");
  const u1 = resultOf(f.run("--at", "0.5", "--frames", "1", "--out", outPct)).data;
  assert.ok(existsSync(u1.entries[0].frame) && u1.entries[0].frame.startsWith(outPct));

  const badVid = join(f.dir, "corrupt.mkv");
  writeFileSync(badVid, "not a video");
  const caps = join(f.dir, "speech.json");
  writeFileSync(caps, JSON.stringify([{ start: 0.125, end: 1.5, text: "survives" }]));
  const rFail = spawnSync(process.execPath, [cli, "inspect", badVid, "--transcript", caps], { cwd: f.dir, encoding: "utf8" });
  assert.equal(rFail.status, 1);
  const idx = JSON.parse(readFileSync(/^index: (.+)$/m.exec(rFail.stdout)[1].trim(), "utf8"));
  assert.equal(idx.visual.status, "failed");
  assert.equal(idx.transcript.status, "available");

  const capCheck = spawnSync("python", ["-c", `import json,sys; sys.path[:0]=sys.argv[1:]; from reference_source import caption_track; tr=[{"ext":"vtt"}]; print(json.dumps([caption_track({"language":"en","automatic_captions":{"ar-orig":tr,"en-orig":tr}}), caption_track({"automatic_captions":{"ar-orig":tr,"en-orig":tr}})]))`, resolve(import.meta.dirname, "../review"), resolve(import.meta.dirname, "..")], { encoding: "utf8" });
  const tracks = JSON.parse(capCheck.stdout);
  assert.equal(tracks[0][0], "en-orig");
  assert.equal(tracks[1][0], null);
});

test("reference chunk follow-up and remote URL caption/failure checkpoints", (t) => {
  const f = fixture(t);
  mkdirSync(join(f.dir, "src"), { recursive: true });
  writeFileSync(join(f.dir, "src/scene.ts"), "export {};\n");
  const chunk = join(f.dir, "renders/chunks/c02.mp4");
  mkdirSync(dirname(chunk), { recursive: true });
  media(chunk, ["-f", "lavfi", "-i", "color=blue:s=128x72:r=30:d=2", "-pix_fmt", "yuv420p"]);
  writeFileSync(join(f.dir, "renders/cuts.json"), "[30,60]");
  utimesSync(chunk, new Date(Date.now() + 2000), new Date(Date.now() + 2000));
  const insp = resultOf(spawnSync(process.execPath, [cli, "inspect", chunk, "--at", "0.5", "--frames", "1"], { cwd: f.dir, encoding: "utf8" })).data;
  const cmd = insp.entries[0].commands.frames;
  const followed = resultOf(spawnSync(cmd.argv[0], cmd.argv.slice(1), { cwd: f.dir, env: { ...process.env, ...cmd.env }, encoding: "utf8" })).data;
  assert.equal(followed.entries[0].narration, undefined);
  assert.equal(followed.entries[0].shot, undefined);

  writeFileSync(join(f.dir, "speech.vtt"), "WEBVTT\n\n00:00.125 --> 00:01.500\nNative caption\n");
  writeFileSync(join(f.dir, "index.html"), '<html><video src="missing.mp4"><track kind="subtitles" src="speech.vtt" srclang="en"></video></html>');
  const remote = JSON.parse(spawnSync("python", ["-c", `import functools,http.server,json,subprocess,sys,threading; srv=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(http.server.SimpleHTTPRequestHandler,directory=sys.argv[2])); threading.Thread(target=srv.serve_forever,daemon=True).start(); url="http://127.0.0.1:%s/index.html"%srv.server_port; r=subprocess.run([sys.argv[3],sys.argv[1],"inspect",url,"--language","en","--detail","transcript","--find","Native"],cwd=sys.argv[2],capture_output=True,text=True,encoding="utf8"); srv.shutdown(); print(json.dumps({"status":r.returncode,"stdout":r.stdout,"stderr":r.stderr}))`, cli, f.dir, process.execPath], { encoding: "utf8" }).stdout);
  const capOnly = resultOf(remote).data;
  assert.equal(capOnly.transcript.provenance, "manual");
  assert.equal(capOnly.visual.status, "skipped");

  const short = join(f.dir, "short.mp4");
  media(short, ["-f", "lavfi", "-i", "color=red:s=128x72:r=30:d=0.2", "-pix_fmt", "yuv420p"]);
  const eof = resultOf(spawnSync(process.execPath, [cli, "inspect", short, "--at", "0.199", "--frames", "1"], { cwd: f.dir, encoding: "utf8" })).data;
  assert.ok(eof.entries[0].sourceTime >= 0.16 && eof.entries[0].sourceTime <= 0.199);
  assert.equal(spawnSync("python", [sheet, f.video, "overview", "0-2/2"], { cwd: f.dir, encoding: "utf8" }).status, 0);
});
