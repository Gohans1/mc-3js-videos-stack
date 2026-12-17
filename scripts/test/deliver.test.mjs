import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { renderIdentity, writeRenderEvidence } from "../../packages/live-studio/src/video.mjs";
import { mediaFixture } from "./media-fixture.mjs";

const DELIVER = resolve(dirname(fileURLToPath(import.meta.url)), "../review/deliver.py");
const MIX = resolve(dirname(DELIVER), "../sound/mix.py");
const media = mediaFixture();

const make = (file, { size = "2560x1440", dur = 1, preset = "superfast", audio = ["-c:a", "aac", "-b:a", "384k", "-ar", "48000"], extra = [] } = {}) => {
  const tone = `aevalsrc=0.2*sin(2*PI*997*t)|0.2*sin(2*PI*997*t):s=48000:d=${dur}`;
  media(file, [
    "-f", "lavfi", "-i", `color=c=navy:s=${size}:r=30:d=${dur},setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv`,
    ...(audio ? ["-f", "lavfi", "-i", tone] : []),
    "-c:v", "libx264", "-preset", preset, "-profile:v", "high", "-pix_fmt", "yuv420p",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
    ...(audio ?? []), ...extra,
  ]);
};

const deliver = (...args) => spawnSync("python", [DELIVER, ...args], { encoding: "utf8" });

test("upload-ready MP4 passes while non-compliant codecs, missing moov/audio, stale mixes, and loudness-gate faults give exact fixes", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "deliver-spec-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const ready = join(dir, "ready.mp4");
  make(ready, { extra: ["-movflags", "+faststart", "-use_editlist", "0"] });
  const rOk = deliver(ready);
  assert.equal(rOk.status, 0, rOk.stdout + rOk.stderr);
  assert.match(rOk.stdout, /2560x1440 30 fps H\.264 High/);

  const bad = join(dir, "bad.mp4");
  make(bad, { size: "1280x720", audio: ["-c:a", "aac", "-b:a", "96k", "-ar", "44100", "-ac", "1"], extra: ["-af", "volume=-12dB"] });
  const rBad = deliver(bad);
  assert.equal(rBad.status, 1);
  for (const what of [/moov/, /mono/, /quieter/]) assert.match(rBad.stdout, what);

  const noAudio = join(dir, "no-audio.mp4");
  make(noAudio, { audio: null, extra: ["-movflags", "+faststart"] });
  assert.match(deliver(noAudio).stdout, /FIX no sound/);
});

test("deliver loudness gates, A/V lead shift, and stale mix age produce exact fixes", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "deliver-gate-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const ready = join(dir, "ready.mp4");
  make(ready, { size: "1920x1080", extra: ["-movflags", "+faststart", "-use_editlist", "0"] });

  const belowGate = join(dir, "quiet.mp4");
  make(belowGate, { size: "1920x1080", extra: ["-movflags", "+faststart"], audio: ["-c:a", "aac", "-b:a", "384k", "-ar", "48000", "-af", "volume=-70dB"] });
  assert.match(deliver(belowGate).stdout, /FIX no 400 ms audio block clears the EBU gate/);

  const short = join(dir, "short.mp4");
  make(short, { size: "1920x1080", dur: 0.3, extra: ["-movflags", "+faststart"] });
  assert.match(deliver(short).stdout, /ADVICE integrated loudness needs a 400 ms audio window/);

  const shifted = join(dir, "shifted.mp4");
  media(shifted, ["-f", "lavfi", "-i", "color=black:s=1920x1080:r=30:d=1", "-itsoffset", "0.45", "-f", "lavfi", "-i", "aevalsrc=0.2*sin(2*PI*997*t)|0.2*sin(2*PI*997*t):s=48000:d=1", "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-c:a", "aac", "-movflags", "+faststart"]);
  assert.match(deliver(shifted).stdout, /FIX audio covers 0\.4[\d]+-1\.45 s and picture covers 0-1 s/);

  mkdirSync(join(dir, "renders"));
  writeFileSync(join(dir, "renders/final_video.mp4"), "x");
  utimesSync(ready, 1000, 1000);
  const stalePath = join(dir, "renders/final.mp4");
  writeFileSync(stalePath, readFileSync(ready));
  utimesSync(stalePath, 1000, 1000);
  assert.match(spawnSync("python", [DELIVER, stalePath], { cwd: dir, encoding: "utf8" }).stdout, /older picture than renders\/final_video\.mp4/);
});

test("MP4 container corruption guards, uneven VFR cadence, default audio selection, and audio-only safety", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "deliver-container-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const valid = join(dir, "src.mp4");
  make(valid, { size: "1920x1080", extra: ["-movflags", "+faststart", "-use_editlist", "0"] });
  const bytes = readFileSync(valid);

  const trunc = join(dir, "trunc.mp4");
  writeFileSync(trunc, bytes.subarray(0, -4096));
  assert.match(deliver(trunc).stderr, /truncated or invalid MP4 mdat box/);

  const sizeZero = join(dir, "sizezero.mp4");
  writeFileSync(sizeZero, bytes);
  appendFileSync(sizeZero, Buffer.from([0, 0, 0, 1, ...Buffer.from("free"), 0, 0, 0, 0, 0, 0, 0, 0]));
  assert.match(deliver(sizeZero).stderr, /truncated or invalid MP4 free box/);

  const pktProbe = spawnSync("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_packets", "-show_entries", "packet=pos,size", "-of", "json", valid], { encoding: "utf8" });
  const pkt = JSON.parse(pktProbe.stdout).packets[5];
  const dmgBytes = Buffer.from(bytes);
  dmgBytes.fill(0xff, Number(pkt.pos), Number(pkt.pos) + Number(pkt.size));
  const dmg = join(dir, "damaged.mp4");
  writeFileSync(dmg, dmgBytes);
  assert.match(deliver(dmg).stderr, /could not check/);
});

test("deliver checks uneven VFR cadence, default audio selection, and audio-only --youtube guards", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "deliver-vfr-aud-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const valid = join(dir, "src.mp4");
  make(valid, { size: "1920x1080", extra: ["-movflags", "+faststart", "-use_editlist", "0"] });
  const uneven = join(dir, "uneven.mp4");
  make(uneven, { size: "1920x1080", dur: 2, extra: ["-vf", "settb=1/60000,setpts=PTS+if(eq(N\\,45)\\,1500\\,0)", "-fps_mode", "vfr", "-enc_time_base", "1/60000", "-movflags", "+faststart"] });
  assert.match(deliver(uneven).stdout, /variable frame rate: decoded frame spacing 8\.33-58\.33 ms/);

  const twoAudio = join(dir, "two-audio.mp4");
  spawnSync("ffmpeg", ["-v", "error", "-i", valid, "-f", "lavfi", "-i", "anullsrc=r=48000:cl=5.1", "-map", "0:v", "-map", "0:a", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-disposition:a:0", "default", "-disposition:a:1", "0", "-t", "3", "-movflags", "+faststart", twoAudio]);
  assert.match(deliver(twoAudio).stdout, /2 audio streams; only stream #1 was checked/);

  const audioOnly = join(dir, "audio.mp4");
  spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=f=997:d=2", "-c:a", "aac", audioOnly]);
  assert.match(deliver(audioOnly, "--youtube").stdout, /FIX no video stream/);
  assert.equal(deliver("--youtube", "0:05-0:02").status, 2);
});

test("delivery runs cut-checked masking audit and aborts if timeline changes during audio review", { timeout: 90_000 }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "deliver-mix-review-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const folder of ["src/timeline", "sound/sfx", "renders"]) mkdirSync(join(dir, folder), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { soundTimeline: "src/timeline/audio.json" } }));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 4, voice: { lines: [], warp: [] } }));
  writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify({ narration: "narration", beds: [{ name: "music", from: 0, to: 3, gain: 0, fadeIn: 0, fadeOut: 0 }], sfx: [{ name: "narration", at: 0, length: 3, gain: 0 }] }));
  for (const [name, hz, g] of [["narration", 440, 0.04], ["music", 880, 0.2]]) {
    media(join(dir, `sound/sfx/${name}.wav`), ["-f", "lavfi", "-i", `aevalsrc=${g}*sin(2*PI*${hz}*t)|${g}*sin(2*PI*${hz}*t):s=48000:d=3`]);
  }
  const pic = join(dir, "renders/final_video.mp4");
  media(pic, ["-f", "lavfi", "-i", "color=black:s=1920x1080:r=30:d=3", "-c:v", "libx264", "-preset", "ultrafast", "-g", "30", "-movflags", "+faststart"]);
  writeRenderEvidence(pic, { cuts: [1.5] });
  assert.equal(spawnSync("python", [MIX, pic], { cwd: dir, encoding: "utf8", timeout: 60_000 }).status, 0);

  const res = spawnSync("python", [DELIVER], { cwd: dir, encoding: "utf8", timeout: 60_000 });
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /LOST 0\.00-3\.00: voice/);
  const report = readFileSync(join(dir, "renders/listen.json"), "utf8");
  assert.equal(JSON.parse(report).cutsChecked, true);

  const race = spawnSync(
    "python",
    ["-c", `import json, sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); import listen; orig = listen.analyse\ndef wrap(*a, **k): r = orig(*a, **k); p = Path('src/timeline/audio.json'); d = json.loads(p.read_text()); d['beds'][0]['gain'] = -20; p.write_text(json.dumps(d)); return r\nlisten.analyse = wrap; sys.exit(listen.main(['--final', '--at', '1.5']))`, dirname(MIX)],
    { cwd: dir, encoding: "utf8", timeout: 60_000 },
  );
  assert.equal(race.status, 1);
  assert.match(race.stderr, /inputs changed during audio review/);
  assert.equal(readFileSync(join(dir, "renders/listen.json"), "utf8"), report);
});

test("--youtube measures CAMBI bands and reports small-frame CAMBI unavailable", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "deliver-yt-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }));
  mkdirSync(join(dir, "renders"));
  spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "gradients=s=1280x720:c0=0x0a0c10:c1=0x1c2028:x0=0:y0=0:x1=1280:y1=0:d=1:r=30:speed=0:seed=42,noise=alls=4:allf=t:all_seed=42", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", join(dir, "renders/final.mp4")]);
  writeFileSync(join(dir, "renders/cuts.json"), "[]");
  utimesSync(join(dir, "renders/cuts.json"), 1000, 1000);
  const bands = spawnSync("python", [DELIVER, "--youtube", "0-1"], { cwd: dir, encoding: "utf8", timeout: 120000 });
  assert.equal(bands.status, 1);
  assert.match(bands.stdout, /BANDS 0-1 s, shot 0/);
  const bandImg = bands.stdout.match(/look: (renders\/youtube_[^/]+\/youtube_bands_00\.png)/)?.[1];
  assert.ok(bandImg && existsSync(join(dir, bandImg)));

  const small = join(dir, "small.mp4");
  make(small, { size: "160x90" });
  assert.match(deliver(small, "--youtube", "0-0.5").stdout, /CAMBI unavailable for 160x90/);
});

test("--youtube encodes AV1 preview for held VFR and TS long-GOP sources", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "deliver-yt-gop-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const held = join(dir, "held.mp4");
  media(held, ["-itsoffset", "1", "-f", "lavfi", "-i", "color=blue:s=640x360:r=4:d=1,select='not(mod(n,2))',setpts=4*PTS", "-f", "lavfi", "-i", "anullsrc=d=4", "-map", "0:v", "-map", "1:a", "-fps_mode", "vfr", "-c:v", "libx264", "-c:a", "aac"]);
  const vfrOut = spawnSync("python", [DELIVER, held, "--youtube", "2.1-2.7"], { cwd: dir, encoding: "utf8", timeout: 120000 });
  const prev = vfrOut.stdout.match(/^preview: (renders\/youtube_[^/]+\/preview\.mp4);/m)?.[1];
  assert.ok(prev && existsSync(join(dir, prev)));

  const ts = join(dir, "long-gop.ts");
  media(ts, ["-f", "lavfi", "-i", "color=red:s=320x180:r=24:d=3,drawbox=c=blue:t=fill:enable='gte(t,1.5)'", "-f", "lavfi", "-i", "anullsrc=d=3", "-c:v", "libx264", "-g", "60", "-sc_threshold", "0", "-c:a", "aac"]);
  const tsOut = spawnSync("python", [DELIVER, ts, "--youtube", "0.3-1.3"], { cwd: dir, encoding: "utf8", timeout: 60000 });
  const tsPrev = /^preview: (renders\/youtube_.*\/preview\.mp4);/m.exec(tsOut.stdout)?.[1];
  const sample = spawnSync("ffmpeg", ["-v", "error", "-i", join(dir, tsPrev), "-vf", "scale=1:1", "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]);
  assert.ok(sample.stdout[0] > 220 && sample.stdout[2] < 40);
});

test("upright Shorts resolution rules accept 1440p/4K cleanly, advise on 1080p, reject <1080p, and distinguish video vs AAC priming elst", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "deliver-shorts-res-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const s1440 = join(dir, "shorts-1440.mp4");
  make(s1440, { size: "1440x2560", dur: 0.5, extra: ["-bf", "0", "-g", "15", "-movflags", "+faststart"] });
  const r1440 = deliver(s1440);
  assert.equal(r1440.status, 0, r1440.stdout + r1440.stderr);
  assert.doesNotMatch(r1440.stdout, /^(FIX|ADVICE) /m);

  const s2160 = join(dir, "shorts-2160.mp4");
  make(s2160, { size: "2160x3840", dur: 0.5, extra: ["-bf", "0", "-g", "15", "-movflags", "+faststart"] });
  const r2160 = deliver(s2160);
  assert.equal(r2160.status, 0, r2160.stdout + r2160.stderr);
  assert.doesNotMatch(r2160.stdout, /^(FIX|ADVICE) /m);

  const s1080 = join(dir, "shorts-1080.mp4");
  make(s1080, { size: "1080x1920", dur: 0.5, extra: ["-bf", "0", "-g", "15", "-movflags", "+faststart"] });
  const r1080 = deliver(s1080);
  assert.equal(r1080.status, 0, r1080.stdout + r1080.stderr);
  assert.doesNotMatch(r1080.stdout, /^FIX /m);
  assert.match(r1080.stdout, /ADVICE 1080x1920:.*1440x2560.*TikTok\/Reels/);
  assert.doesNotMatch(r1080.stdout, /edit list/);

  const s720 = join(dir, "shorts-720.mp4");
  make(s720, { size: "720x1280", dur: 0.5, extra: ["-bf", "0", "-g", "15", "-movflags", "+faststart"] });
  assert.equal(deliver(s720).status, 1);

  const videoElst = join(dir, "video-elst.mp4");
  make(videoElst, { size: "1440x2560", dur: 0.5, extra: ["-bf", "2", "-g", "15", "-movflags", "+faststart"] });
  assert.match(deliver(videoElst).stdout, /ADVICE .*edit list/);
});

test("upright --youtube previews scale 1440p at 3M and 1080p at 1.5M while preserving BT.709 limited metadata", { timeout: 120_000 }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "deliver-shorts-yt-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const s1440 = join(dir, "shorts-1440.mp4");
  make(s1440, { size: "1440x2560", dur: 0.5, preset: "ultrafast", extra: ["-bf", "0", "-g", "15", "-movflags", "+faststart"] });
  const yt1440 = spawnSync("python", [DELIVER, s1440, "--youtube", "0-0.5"], { cwd: dir, encoding: "utf8", timeout: 90_000 });
  assert.equal(yt1440.status, 0, yt1440.stdout + yt1440.stderr);
  assert.match(yt1440.stderr, /AV1 3Mbps, 1440 wide/);
  const prev1440 = /^preview: (renders\/youtube_.*\/preview\.mp4);/m.exec(yt1440.stdout)?.[1];
  const probe1440 = JSON.parse(
    spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,color_range,color_space,color_primaries,color_transfer", "-of", "json", join(dir, prev1440)], { encoding: "utf8" }).stdout,
  ).streams[0];
  assert.equal(probe1440.width, 1440);
  assert.equal(probe1440.height, 2560);
  assert.equal(probe1440.color_range, "tv");
  assert.equal(probe1440.color_space, "bt709");
  assert.equal(probe1440.color_primaries, "bt709");
  assert.equal(probe1440.color_transfer, "bt709");

  const s1080 = join(dir, "shorts-1080.mp4");
  make(s1080, { size: "1080x1920", dur: 0.5, preset: "ultrafast", extra: ["-bf", "0", "-g", "15", "-movflags", "+faststart"] });
  const yt1080 = spawnSync("python", [DELIVER, s1080, "--youtube", "0-0.5"], { cwd: dir, encoding: "utf8", timeout: 90_000 });
  assert.equal(yt1080.status, 0, yt1080.stdout + yt1080.stderr);
  assert.match(yt1080.stderr, /AV1 1\.5Mbps, 1080 wide/);
  const prev1080 = /^preview: (renders\/youtube_.*\/preview\.mp4);/m.exec(yt1080.stdout)?.[1];
  const probe1080 = JSON.parse(
    spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,color_range,color_space,color_primaries,color_transfer", "-of", "json", join(dir, prev1080)], { encoding: "utf8" }).stdout,
  ).streams[0];
  assert.equal(probe1080.width, 1080);
  assert.equal(probe1080.height, 1920);
  assert.equal(probe1080.color_range, "tv");
  assert.equal(probe1080.color_space, "bt709");
  assert.equal(probe1080.color_primaries, "bt709");
  assert.equal(probe1080.color_transfer, "bt709");
});

test("deliver boxes() handles ISO BMFF size==0 child boxes, 64-bit v1 elst, non-1.0 media_rate, large audio shifts, and truncated edts", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "deliver-boxes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const py = `
import struct, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import deliver

def box(kind, body, size0=False, size1=False):
    if size1:
        return struct.pack(">I", 1) + kind + struct.pack(">Q", len(body) + 16) + body
    sz = 0 if size0 else len(body) + 8
    return struct.pack(">I", sz) + kind + body

def hdlr(kind):
    return box(b"hdlr", b"\\x00"*8 + kind + b"\\x00"*12)

def elst_v0(entries):
    body = struct.pack(">II", 0, len(entries))
    for dur, mt, rate in entries:
        body += struct.pack(">IiI", dur, mt, rate)
    return box(b"elst", body)

def elst_v1(entries):
    body = struct.pack(">II", 1 << 24, len(entries))
    for dur, mt, rate in entries:
        body += struct.pack(">QqI", dur, mt, rate)
    return box(b"elst", body)

def write_mp4(name, moov_body, moov_size0=False):
    p = Path(sys.argv[2]) / name
    tail = b"" if moov_size0 else box(b"mdat", b"\\x00"*8)
    p.write_bytes(box(b"ftyp", b"isom\\x00\\x00\\x02\\x00isom") + box(b"moov", moov_body, size0=moov_size0) + tail)
    return deliver.boxes(p)[1]

# size==0 trailing edts containing non-trivial video elst must be caught
assert write_mp4("size0_edts.mp4", box(b"trak", box(b"mdia", hdlr(b"vide")) + box(b"edts", elst_v0([(1000, 500, 0x10000)]), size0=True))) is True
# size==0 trailing trak containing non-trivial video elst must be caught
assert write_mp4("size0_trak.mp4", box(b"trak", box(b"mdia", hdlr(b"vide")) + box(b"edts", elst_v0([(1000, 500, 0x10000)])), size0=True)) is True
# top-level size==0 moov containing non-trivial video elst must be caught
assert write_mp4("size0_moov.mp4", box(b"trak", box(b"mdia", hdlr(b"vide")) + box(b"edts", elst_v0([(1000, 500, 0x10000)]))), moov_size0=True) is True
# 64-bit largesize (size==1) child box containing non-trivial video elst must be caught
assert write_mp4("size1_edts.mp4", box(b"trak", box(b"mdia", hdlr(b"vide")) + box(b"edts", elst_v0([(1000, 500, 0x10000)]), size1=True))) is True
# v1 identity vide + v1 AAC priming soun -> False
assert write_mp4("v1_ok.mp4", box(b"trak", box(b"mdia", hdlr(b"vide")) + box(b"edts", elst_v1([(1000, 0, 0x10000)]))) + box(b"trak", box(b"mdia", hdlr(b"soun")) + box(b"edts", elst_v1([(1000, 1024, 0x10000)])))) is False
# v1 non-zero vide media_time -> True
assert write_mp4("v1_shift.mp4", box(b"trak", box(b"mdia", hdlr(b"vide")) + box(b"edts", elst_v1([(1000, 512, 0x10000)])))) is True
# non-1.0 media_rate -> True
assert write_mp4("rate.mp4", box(b"trak", box(b"mdia", hdlr(b"soun")) + box(b"edts", elst_v0([(1000, 1024, 0x20000)])))) is True
# audio shift > 4096 samples -> True
assert write_mp4("aud_shift.mp4", box(b"trak", box(b"mdia", hdlr(b"soun")) + box(b"edts", elst_v0([(1000, 4097, 0x10000)])))) is True
# truncated edts / trak / moov child payloads -> fail-safe True
assert write_mp4("trunc_edts.mp4", box(b"trak", box(b"mdia", hdlr(b"vide")) + box(b"edts", b"\\x00\\x00\\x00\\x20elst\\x00"))) is True
assert write_mp4("trunc_trak.mp4", box(b"trak", box(b"mdia", hdlr(b"vide")) + b"\\x00\\x00\\x00\\x20edts\\x00")) is True
assert write_mp4("trunc_moov.mp4", b"\\x00\\x00\\x00\\x20trak\\x00") is True
print("OK")
`;
  const res = spawnSync("python", ["-c", py, dirname(DELIVER), dir], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /^OK/m);
});

test("a sound file whose time sits a hair under the next millisecond is the same input for the mixer and the stale check", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mix-identity-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "slap.wav");
  writeFileSync(file, "x");
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(join(dir, "src/timeline/audio.json"), "{}");
  const py = "import json, os, sys; sys.path.insert(0, sys.argv[1]); import mix; os.utime(sys.argv[2], ns=(1794850133654999900,) * 2); print(json.dumps(mix.media_identity(sys.argv[2])))";
  const res = spawnSync("python", ["-c", py, dirname(MIX), file], { encoding: "utf8", cwd: dir });
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout), renderIdentity(file));
});
