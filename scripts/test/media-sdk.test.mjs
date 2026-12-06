import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { mediaFixture } from "./media-fixture.mjs";

const script = fileURLToPath(new URL("../media/sdk.py", import.meta.url));
const adapter = fileURLToPath(new URL("../media/audio_sdk.py", import.meta.url));
const mediaCli = fileURLToPath(new URL("../media.mjs", import.meta.url));
const media = mediaFixture();

const decodeAudio = (source, wav, start, end, rate = 48000, mono = true, pcmCodec = "pcm_s16le") =>
  spawnSync(
    "python",
    [
      "-c",
      "import pathlib,runpy,sys; decode=runpy.run_path(sys.argv[1])['decode_audio']; decode(sys.argv[2],pathlib.Path(sys.argv[3]),float(sys.argv[4]),float(sys.argv[5]),int(sys.argv[6]),sys.argv[7]=='true',lambda *_: None,pcm_codec=sys.argv[8])",
      adapter,
      source,
      wav,
      String(start),
      String(end),
      String(rate),
      String(mono),
      pcmCodec,
    ],
    { encoding: "utf8", timeout: 15000 },
  );

test("SDK decode preserves delayed audio clock, MP3 preroll parity, AAC rate changes, TS gaps, quad layout, and float headroom", (t) => {
  const root = mkdtempSync(join(tmpdir(), "media-sdk-audio-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const late = join(root, "late.mkv");
  media(late, ["-f", "lavfi", "-i", "color=red:s=64x64:r=25:d=2", "-itsoffset", "0.35", "-f", "lavfi", "-i", "sine=f=1200:r=48000:d=1", "-c:v", "libx264", "-c:a", "pcm_s16le"]);
  const lateWav = join(root, "late.wav");
  assert.equal(decodeAudio(late, lateWav, 0.2, 1.2).status, 0);
  const sil = spawnSync("ffmpeg", ["-hide_banner", "-i", lateWav, "-af", "silencedetect=n=-28dB:d=0.05", "-f", "null", "-"], { encoding: "utf8" });
  const first = Number(sil.stderr.match(/silence_end: ([\d.]+)/)?.[1]);
  assert.ok(Math.abs(first + 0.2 - 0.35) < 0.004, sil.stderr);

  const mp3 = join(root, "pulse.mp3");
  media(mp3, ["-f", "lavfi", "-i", "aevalsrc=if(between(t\\,0.15\\,0.175)\\,0.7*sin(2*PI*1200*t)\\,0):s=44100:d=1", "-c:a", "libmp3lame"]);
  const slice = join(root, "slice.wav");
  assert.equal(decodeAudio(mp3, slice, 0.16, 0.2, 16000).status, 0);
  const actual = spawnSync("ffmpeg", ["-v", "error", "-i", slice, "-f", "s16le", "-"]);
  const whole = spawnSync("ffmpeg", ["-v", "error", "-i", mp3, "-ar", "16000", "-f", "s16le", "-"]);
  assert.ok(actual.stdout.equals(whole.stdout.subarray(0.16 * 16000 * 2, 0.2 * 16000 * 2)));

  const before = join(root, "before.aac");
  const after = join(root, "after.aac");
  media(before, ["-f", "lavfi", "-i", "sine=f=440:r=44100:d=0.7", "-c:a", "aac"]);
  media(after, ["-f", "lavfi", "-i", "aevalsrc=0.2*sin(2*PI*880*t)|-0.2*sin(2*PI*880*t):s=48000:d=0.7", "-c:a", "aac"]);
  const changeAac = join(root, "change.aac");
  writeFileSync(changeAac, Buffer.concat([readFileSync(before), readFileSync(after)]));
  const aacWav = join(root, "aac.wav");
  assert.equal(decodeAudio(changeAac, aacWav, 0.2, 1.3, 48000, false).status, 0);
  const aacPcm = spawnSync("ffmpeg", ["-v", "error", "-i", aacWav, "-f", "s16le", "-"]).stdout;
  assert.equal(aacPcm.length / 4, 52800);

  const ts1 = join(root, "stereo.ts");
  const ts2 = join(root, "quad.ts");
  media(ts1, ["-f", "lavfi", "-i", "sine=f=800:r=44100:d=0.6", "-c:a", "aac", "-muxdelay", "0", "-mpegts_flags", "+initial_discontinuity", "-output_ts_offset", "0"]);
  media(ts2, ["-f", "lavfi", "-i", "aevalsrc=0.2*sin(2*PI*440*t)|0.2*sin(2*PI*530*t)|0.2*sin(2*PI*670*t)|0.2*sin(2*PI*890*t):c=quad:s=48000:d=0.6", "-c:a", "aac", "-muxdelay", "0", "-mpegts_flags", "+initial_discontinuity", "-output_ts_offset", "1.2"]);
  const changeTs = join(root, "change.ts");
  writeFileSync(changeTs, Buffer.concat([readFileSync(ts1), readFileSync(ts2)]));
  const quadWav = join(root, "quad.wav");
  assert.equal(decodeAudio(changeTs, quadWav, 1.35, 1.6, 48000, false).status, 0);
  const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=channel_layout", "-of", "default=nw=1:nk=1", quadWav], { encoding: "utf8" });
  assert.equal(probe.stdout.trim(), "quad");

  const hot = join(root, "hot.wav");
  const hotEv = join(root, "hot-ev.wav");
  media(hot, ["-f", "lavfi", "-i", "aevalsrc=1.125*sin(2*PI*400*t):s=48000:d=0.5", "-c:a", "pcm_f32le"]);
  assert.equal(decodeAudio(hot, hotEv, 0.05, 0.09, 48000, false, "pcm_f32le").status, 0);
  const hotPcm = spawnSync("ffmpeg", ["-v", "error", "-i", hotEv, "-f", "f32le", "-"]).stdout;
  const peak = Math.max(...Array.from({ length: 1920 }, (_, i) => Math.abs(hotPcm.readFloatLE(i * 4))));
  assert.equal(peak, 1.125);
});

const effectsHome = process.env.MC_MEDIA_HOME;
const effectsPython = effectsHome && join(effectsHome, "effects", "env", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");

test("effects replay preserves quad channels and independent framing", { skip: !(effectsPython && existsSync(effectsPython)) }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "media-effects-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = join(dir, "gain.json");
  writeFileSync(config, '[{"name":"Gain","parameters":{"gain_db":0}}]');
  const src = join(dir, "quad.wav");
  media(src, ["-f", "lavfi", "-i", "aevalsrc=0.25*cos(2*PI*500*t)|0.25*cos(2*PI*1000*t)|0.25*cos(2*PI*1500*t)|0.25*cos(2*PI*2000*t):c=quad:s=48000:d=0.1", "-c:a", "pcm_s24le"]);
  const r = spawnSync(process.execPath, [mediaCli, "effects", src, "--to", String(4 / 48000), "--tail", "0", "--config", config, "--out", dir, "--minutes", "0.5"], { encoding: "utf8", timeout: 35000 });
  assert.equal(r.status, 0, r.stderr);
  const folder = JSON.parse(r.stdout).folder;
  const [exe, ...args] = JSON.parse(readFileSync(join(folder, "result.json"), "utf8")).decodeCommand;
  args[args.length - 1] = join(folder, "replay.wav");
  assert.equal(spawnSync(exe, args, { encoding: "utf8" }).status, 0);
});

test("SDK preflight blocks debug_file overwrite and output_format path escapes before running inference", (t) => {
  const root = mkdtempSync(join(tmpdir(), "media-security-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, "source.wav");
  const cfg = join(root, "config.json");
  const out = join(root, "jobs");
  writeFileSync(source, "source bytes");
  writeFileSync(cfg, JSON.stringify({ debug_file: source }));
  const mel = spawnSync(process.execPath, [mediaCli, "melody", source, "--config", cfg, "--out", out], { encoding: "utf8", env: { ...process.env, MC_MEDIA_HOME: join(root, "empty") } });
  assert.equal(mel.status, 2);
  assert.match(mel.stderr, /debug_file/);
  assert.equal(readFileSync(source, "utf8"), "source bytes");

  for (const fmt of ["wav/../../../source.wav", "C:source.wav"]) {
    writeFileSync(cfg, JSON.stringify({ output_format: fmt }));
    const sep = spawnSync(process.execPath, [mediaCli, "separate", source, "--config", cfg, "--out", out], { encoding: "utf8", env: { ...process.env, MC_MEDIA_HOME: join(root, "empty") } });
    assert.equal(sep.status, 2);
    assert.equal(existsSync(out), false);
  }
});

test("timeline schema rejects malformed shapes, non-boolean gap, non-string name, and negative duration", (t) => {
  const root = mkdtempSync(join(tmpdir(), "media-timeline-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, "edit.json");
  const out = join(root, "evidence");
  const bads = [
    { doc: { fps: 24, tracks: [null] }, re: /must be an object/ },
    { doc: { fps: 24, tracks: [{ clips: [{ url: "file:///a.mp4", duration: 24, gap: "false" }] }] }, re: /gap must be a boolean/ },
    { doc: { fps: 24, tracks: [{ name: null, clips: [] }] }, re: /name must be a string/ },
    { doc: { fps: 24, tracks: [{ clips: [{ url: "file:///a.mp4", start: 0, duration: -1 }] }] }, re: /duration/ },
  ];
  for (const { doc, re } of bads) {
    writeFileSync(source, JSON.stringify(doc));
    const r = spawnSync("python", [script, "timeline", source, "--out", out, "--dry-run"], { encoding: "utf8" });
    assert.equal(r.status, 2);
    assert.match(r.stderr, re);
    assert.equal(existsSync(out), false);
  }
});

test("note_rows, event_spans, BOM configs, and Unicode cp1252 preflight succeed without writing outputs", (t) => {
  const notes = spawnSync("python", ["-c", "import runpy,sys,json; from decimal import Decimal; m=runpy.run_path(sys.argv[1]); print(json.dumps(m['note_rows']([(0.1,0.5,60,0.7,[Decimal(0),Decimal(1)])],10)))", adapter], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(notes.stdout), [{ start: 10.1, end: 10.5, midiPitch: 60, amplitude: 0.7, pitchBends: [0, 1] }]);
  const spans = spawnSync("python", ["-c", "import runpy,sys,json; m=runpy.run_path(sys.argv[1]); print(json.dumps(m['event_spans']([-1,2,3,-2,4],10,0.04,0,0.18)))", script], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(spans.stdout), [{ start: 10.04, end: 10.12 }, { start: 10.16, end: 10.18 }]);

  const root = mkdtempSync(join(tmpdir(), "media-sdk-utf8-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, "dòng-nhạc.wav");
  const config = join(root, "cấu-hình.json");
  const output = join(root, "mục-xuất");
  writeFileSync(source, "dry-run");
  writeFileSync(config, "\uFEFF" + JSON.stringify([{ name: "Gain", parameters: { gain_db: 0 } }]));
  const res = spawnSync("python", [script, "effects", source, "--config", config, "--out", output, "--dry-run"], {
    encoding: "utf8",
    env: { ...process.env, PYTHONUTF8: "0", PYTHONIOENCODING: "cp1252" },
  });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).source, source);
  assert.equal(existsSync(output), false);
});
