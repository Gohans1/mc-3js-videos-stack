import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { createApi } from "../src/api.mjs";
import { renderAudio } from "../src/audio-process.mjs";
import {
  audioPeaks,
  audioPeaksAsync,
  findVaults,
  oggInfo,
  openSound,
  probeAudio,
  wavInfo,
  wavPeaks,
  wavSlice,
} from "../src/sound.mjs";
import { compactJson } from "../src/timeline_file.mjs";

const dir = mkdtempSync(join(tmpdir(), "studio-sound-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const sub = (prefix, ...subdirs) => {
  const root = mkdtempSync(join(dir, prefix));
  for (const d of subdirs) mkdirSync(join(root, d), { recursive: true });
  return root;
};
const ff = (...args) => {
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", ...args], {
    encoding: "utf8",
    timeout: 10000,
  });
  assert.equal(r.status, 0, r.stderr);
};
const wav = (file, rate = 8000) => {
  const n = rate * 2,
    data = Buffer.alloc(n * 2);
  for (let i = rate; i < n; i++) data.writeInt16LE(i % 2 ? 16384 : -16384, i * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  writeFileSync(file, Buffer.concat([h, data]));
};
const ogg = (file, seconds = 0.5, freq = 440) =>
  ff(
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=${freq}:sample_rate=44100:duration=${seconds}`,
    "-af",
    "volume=12dB",
    "-c:a",
    "libvorbis",
    file,
  );

test("runtime sound discovery excludes raw download/backup roots, ignores invalid PEAKS, and handles null metadata", () => {
  const repo = sub("local-runtime-", "films/demo", "vault/sound", "archive/mc-sound");
  writeFileSync(
    join(repo, "vault.json"),
    JSON.stringify({ root: "./vault", externalRoot: "./archive" }),
  );
  assert.deepEqual(findVaults(join(repo, "films/demo"), {}), [join(repo, "vault/sound")]);

  const badPeaks = sub("invalid-peak-", "vault");
  wav(join(badPeaks, "vault/tap.wav"));
  writeFileSync(join(badPeaks, "vault/PEAKS.json"), JSON.stringify({ tap: { seconds: "0.5" } }));
  assert.equal(
    openSound(badPeaks, { soundTimeline: "audio.json", sfx: "sound", soundVault: "vault" })
      .library()
      .find((i) => i.name === "tap").seconds,
    2,
  );

  const nullMeta = sub("null-meta-", "sound/sfx");
  wav(join(nullMeta, "sound/sfx/tap.wav"));
  writeFileSync(join(nullMeta, "sound/sfx/SOURCES.json"), "null");
  assert.equal(
    openSound(nullMeta, { soundTimeline: "audio.json", sfx: "sound/sfx", soundVault: false })
      .library()
      .find((i) => i.name === "tap").seconds,
    2,
  );
});

test("WAV/PCM probing rejects float16, zero-channel, zero-rate, and partial-frame chunks; supports float32, compressed WAV, and stereo transients", () => {
  const badF16 = join(dir, "invalid-float16.wav");
  wav(badF16);
  const f16 = readFileSync(badF16);
  f16.writeUInt16LE(3, 20);
  writeFileSync(badF16, f16);
  assert.equal(probeAudio(badF16), null);

  const goodF32 = join(dir, "valid-float32.wav");
  ff("-f", "lavfi", "-i", "sine=d=0.5", "-c:a", "pcm_f32le", goodF32);
  assert.ok(probeAudio(goodF32)?.seconds > 0);

  const two = join(dir, "two.wav");
  wav(two);
  assert.equal(wavInfo(two).seconds, 2);
  const { step, peaks } = wavPeaks(two);
  assert.equal(peaks.length, Math.round(2 / step));
  assert.equal(peaks[10], 0);
  assert.equal(peaks.at(-10), 0.5);

  const stereo = join(dir, "stereo.wav");
  wav(stereo, 48000);
  const sb = readFileSync(stereo);
  sb.writeUInt16LE(2, 22);
  sb.writeUInt32LE(48000 * 4, 28);
  sb.writeUInt16LE(4, 32);
  sb.fill(0, 44);
  sb.writeInt16LE(24576, 44 + 4 + 2);
  writeFileSync(stereo, sb);
  assert.equal(wavPeaks(stereo).peaks[0], 0.75);

  const zeroCh = join(dir, "zero-ch.wav");
  wav(zeroCh, 8000);
  const zc = readFileSync(zeroCh);
  zc.writeUInt16LE(0, 22);
  writeFileSync(zeroCh, zc);
  assert.equal(wavInfo(zeroCh), null);
  const subProc = spawnSync(
    process.execPath,
    [
      "-e",
      `import { wavPeaks } from ${JSON.stringify(join(import.meta.dirname, "../src/sound.mjs"))}; console.log(JSON.stringify(wavPeaks(${JSON.stringify(zeroCh)})));`,
    ],
    { encoding: "utf8", timeout: 1500 },
  );
  assert.equal(subProc.status, 0, `wavPeaks hung/crashed: ${subProc.stderr || subProc.signal}`);
  assert.equal(JSON.parse(subProc.stdout.trim()), null);

  const zeroRate = join(dir, "zero-rate.wav");
  wav(zeroRate, 8000);
  const zr = readFileSync(zeroRate);
  zr.writeUInt32LE(0, 24);
  writeFileSync(zeroRate, zr);
  assert.equal(wavInfo(zeroRate), null);
  assert.equal(wavPeaks(zeroRate), null);

  const comp = sub("compressed-wav-", "sound");
  for (const codec of ["adpcm_ima_wav", "pcm_mulaw"])
    ff("-f", "lavfi", "-i", "sine=d=1", "-c:a", codec, join(comp, `sound/${codec}.wav`));
  const cs = openSound(comp, { soundTimeline: "audio.json", sfx: "sound", soundVault: false });
  for (const name of ["adpcm_ima_wav", "pcm_mulaw"])
    assert.ok(Math.abs(cs.library().find((x) => x.name === name).seconds - 1) < 0.1);

  const partial = join(dir, "partial.wav");
  wav(partial);
  const pd = readFileSync(partial).subarray(0, 45);
  pd.writeUInt32LE(37, 4);
  pd.writeUInt32LE(1, 40);
  writeFileSync(partial, pd);
  assert.equal(wavInfo(partial).seconds, 0);
});

test("compactJson matches timeline_fmt.py formatting, and openSound handles narration, versioned saves, and ownWrite", () => {
  const sfx = Array.from({ length: 3 }, (_, i) => ({ at: i, name: "tap", gain: -3 }));
  assert.equal(
    compactJson({ sfx: sfx.slice(0, 1) }),
    '{"sfx": [{"at": 0, "name": "tap", "gain": -3}]}',
  );
  const lines = compactJson({
    beds: [{ name: "hum", from: 0, to: 9, gain: 2, fadeIn: 0.5, fadeOut: 1 }],
    sfx: Array.from({ length: 9 }, (_, i) => ({ at: i, name: "tap", gain: -3 })),
  }).split("\n");
  assert.equal(lines[0], "{");
  assert.ok(lines.every((l) => l.length <= 140));
  assert.equal(
    lines.find((l) => l.includes('"at": 4')).trim(),
    '{"at": 4, "name": "tap", "gain": -3},',
  );
  const text = readFileSync(join(import.meta.dirname, "fixtures/timeline/audio.json"), "utf8");
  assert.equal(`${compactJson(JSON.parse(text))}\n`, text.replace(/(\d)\.0(?=[,\]}\s])/g, "$1"));

  const project = sub("save-narration-", "sound/sfx", "assets/voice", "src/timeline");
  wav(join(project, "assets/voice/take.wav"));
  wav(join(project, "sound/sfx/tap.wav"));
  writeFileSync(
    join(project, "sound/sfx/SOURCES.json"),
    JSON.stringify({ tap: { title: "A tap", license: "CC0 1.0", kind: "bgm", role: "whoosh" } }),
  );
  const file = join(project, "src/timeline/audio.json");
  writeFileSync(
    file,
    JSON.stringify({
      voiceGain: 0,
      beds: [],
      sfx: [{ at: 1, name: "tap", gain: 0, try: ["knock"] }],
    }),
  );
  const s = openSound(project, {
    soundTimeline: "src/timeline/audio.json",
    sfx: "sound/sfx",
    soundSources: { narration: "assets/voice/take.wav" },
  });
  assert.equal(s.fileOf("narration"), join(project, "assets/voice/take.wav"));
  assert.equal(s.library().find((i) => i.name === "narration").seconds, 2);
  assert.equal(s.peaks("narration").peaks.at(-1), 0.5);
  assert.equal(s.fileOf("../assets/voice/take"), null);

  const { version, data } = s.read();
  assert.deepEqual(
    s.library().find((i) => i.name === "tap"),
    {
      name: "tap",
      seconds: 2,
      title: "A tap",
      license: "CC0 1.0",
      url: undefined,
      for: undefined,
      kind: "bgm",
      role: "whoosh",
    },
  );
  assert.match(
    s.write(version, { ...data, sfx: [{ at: -1, name: "tap", gain: 0 }] }).problems.join(),
    /sfx/,
  );
  data.sfx[0].at = 3.3122;
  assert.ok(s.write(version, data).version);
  assert.ok(s.ownWrite());
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).sfx[0], {
    at: 3.3122,
    name: "tap",
    gain: 0,
    try: ["knock"],
  });
  assert.ok(s.write(version, data).version);
  assert.deepEqual(s.write("unknown", data), { conflict: true });
  writeFileSync(file, readFileSync(file, "utf8").replace("3.3122", "3"));
  assert.ok(!s.ownWrite());
  assert.equal(s.fileOf("../x"), null);
  assert.equal(openSound(project, {}), null);
});

test("shared vault folders, file precedence, and mc-sound ogg/PEAKS metadata resolve and override cleanly", () => {
  const repo = sub(
    "vault-repo-",
    "vault/sound/bgm/electronic",
    "vault/sound/sfx/transitions",
    "vault/sound/sfx/footsteps",
    "films/demo/sound/sfx/doors",
    "films/demo/assets/public/agent",
  );
  writeFileSync(join(repo, "vault.json"), JSON.stringify({ root: "./vault" }));
  wav(join(repo, "vault/sound/bgm/electronic/bgm-pulse.wav"), 4000);
  wav(join(repo, "vault/sound/sfx/transitions/mixkit-168.wav"), 8000);
  wav(join(repo, "vault/sound/sfx/footsteps/gravel.wav"), 8000);
  writeFileSync(
    join(repo, "vault/sound/SOURCES.json"),
    JSON.stringify({
      "bgm-pulse": { title: "Pulse", license: "CC BY 4.0", source: "incompetech", origin: "real" },
      "mixkit-168": {
        title: "Fast air sweep",
        license: "Mixkit Free",
        source: "mixkit",
        role: "whoosh",
        origin: "real",
      },
    }),
  );
  const film = join(repo, "films/demo");
  wav(join(film, "sound/sfx/doors/creak.wav"), 8000);
  wav(join(film, "sound/sfx/mixkit-168.wav"), 16000);
  writeFileSync(
    join(film, "sound/sfx/SOURCES.json"),
    JSON.stringify({
      "mixkit-168": { title: "Custom film whoosh", role: "riser", origin: "synth" },
    }),
  );
  writeFileSync(join(film, "sound/sfx/.hidden.wav"), Buffer.alloc(44));
  writeFileSync(join(film, "audio.json"), JSON.stringify({ beds: [], sfx: [] }));

  const s = openSound(film, { soundTimeline: "audio.json", sfx: "sound/sfx" });
  const byName = Object.fromEntries(s.library().map((x) => [x.name, x]));
  assert.deepEqual(
    [
      byName["bgm-pulse"].kind,
      byName["bgm-pulse"].category,
      byName["bgm-pulse"].source,
      byName["bgm-pulse"].origin,
    ],
    ["bgm", "electronic", "incompetech", "real"],
  );
  assert.deepEqual(
    [byName.gravel.kind, byName.gravel.category, byName.gravel.source, byName.gravel.origin],
    ["sfx", "footsteps", "vault", undefined],
  );
  assert.deepEqual([byName.creak.category, byName.creak.source], ["doors", undefined]);
  assert.equal(s.fileOf("mixkit-168"), join(film, "sound/sfx/mixkit-168.wav"));
  assert.deepEqual(
    [byName["mixkit-168"].title, byName["mixkit-168"].role, byName["mixkit-168"].origin],
    ["Custom film whoosh", "riser", "synth"],
  );
  for (const bad of ["sfx/footsteps/gravel", ".", "..", ".hidden"])
    assert.equal(s.fileOf(bad), null);
  assert.equal(s.peaks("gravel").peaks.at(-1), 0.5);
  wav(join(film, "assets/public/agent/full_voice.wav"), 8000);
  assert.equal(s.fileOf("narration"), join(film, "assets/public/agent/full_voice.wav"));

  const rootPref = sub("root-prec-", "sound/z");
  wav(join(rootPref, "sound/z/tap.wav"));
  ff("-f", "lavfi", "-i", "sine=d=1", join(rootPref, "sound/tap.wav"));
  const sr = openSound(rootPref, { soundTimeline: "audio.json", sfx: "sound", soundVault: false });
  assert.equal(sr.fileOf("tap"), join(rootPref, "sound/tap.wav"));
  assert.equal(sr.library().find((x) => x.name === "tap").seconds, 1);

  const nestPref = sub("nest-prec-", "sound/a", "sound/z");
  wav(join(nestPref, "sound/a/tap.wav"));
  ff("-f", "lavfi", "-i", "sine=d=3", "-c:a", "libvorbis", join(nestPref, "sound/z/tap.ogg"));
  const sn = openSound(nestPref, { soundTimeline: "audio.json", sfx: "sound", soundVault: false });
  assert.equal(sn.fileOf("tap"), join(nestPref, "sound/a/tap.wav"));
  assert.equal(sn.library().find((x) => x.name === "tap").seconds, 2);
});

test("oggInfo, PEAKS.json, hot-discovery, BOM stripping, Ogg serial verification, and async peaks work", async () => {
  const repo = sub(
    "mc-ogg-",
    "vault/mc-sound/mc/footsteps",
    "vault/mc-sound/bgm/boss",
    "films/demo/sound/sfx",
  );
  writeFileSync(join(repo, "vault.json"), "\uFEFF" + JSON.stringify({ root: "./vault" }));
  const step1 = join(repo, "vault/mc-sound/mc/footsteps/mc-step-stone-1.ogg");
  const boss = join(repo, "vault/mc-sound/bgm/boss/bgm-wither-storm-theme.ogg");
  ogg(step1, 0.35, 330);
  ogg(boss, 1.2, 220);

  const info = oggInfo(step1);
  assert.deepEqual([info.rate, info.channels], [44100, 1]);
  assert.ok(Math.abs(info.seconds - 0.35) < 0.05);

  const chained = join(repo, "chained.ogg");
  const validBytes = readFileSync(step1);
  const fakePage = Buffer.alloc(32);
  fakePage.write("OggS", 0);
  fakePage.writeBigInt64LE(44100n * 999n, 6);
  fakePage.writeUInt32LE((validBytes.readUInt32LE(14) ^ 0xdeadbeef) >>> 0, 14);
  writeFileSync(chained, Buffer.concat([validBytes, fakePage]));
  assert.ok(Math.abs(oggInfo(chained).seconds - 0.35) < 0.06);

  const film = join(repo, "films/demo");
  ogg(join(film, "sound/sfx/hit.ogg"), 0.35, 520);
  writeFileSync(join(film, "audio.json"), JSON.stringify({ beds: [], sfx: [] }));

  const s = openSound(film, { soundTimeline: "audio.json", sfx: "sound/sfx" });
  assert.equal(s.fileOf("mc-step-stone-1"), step1);

  writeFileSync(
    join(repo, "vault/mc-sound/SOURCES.json"),
    "\uFEFF" +
      JSON.stringify({
        "mc-step-stone-1": {
          title: "Stone · Step",
          license: "Minecraft 26.3 Assets",
          source: "minecraft",
          kind: "mc",
          origin: "real",
          family: "mc-step-stone",
          variant: 1,
        },
        "bgm-wither-storm-theme": {
          title: "Theme",
          license: "MIT",
          source: "wither-storm",
          kind: "bgm",
          origin: "real",
        },
      }),
  );
  writeFileSync(
    join(repo, "vault/mc-sound/PEAKS.json"),
    "\uFEFF" +
      JSON.stringify({
        "mc-step-stone-1": { seconds: 0.35, step: 0.02, peaks: [0.42, 0.45, 0.41] },
        "bgm-wither-storm-theme": { seconds: 1.2, step: 0.02, peaks: [0.6, 0.62, 0.58] },
      }),
  );
  const byName = Object.fromEntries(s.library().map((x) => [x.name, x]));
  assert.deepEqual(
    [
      byName["mc-step-stone-1"].kind,
      byName["mc-step-stone-1"].category,
      byName["mc-step-stone-1"].family,
      byName["mc-step-stone-1"].variant,
    ],
    ["mc", "footsteps", "mc-step-stone", 1],
  );
  assert.deepEqual(s.peaks("mc-step-stone-1"), { step: 0.02, peaks: [0.42, 0.45, 0.41] });
  assert.deepEqual(
    [byName["bgm-wither-storm-theme"].kind, byName["bgm-wither-storm-theme"].category],
    ["bgm", "boss"],
  );
  const coarse = audioPeaks(step1, 0.05, 1);
  assert.ok(coarse.peaks.every((p) => Math.round(p * 10) === p * 10));

  const [r1, r2] = await Promise.all([s.peaksAsync("hit"), s.peaksAsync("hit")]);
  assert.ok(r1 && r1.peaks.some((v) => v > 0.2));
  assert.deepEqual(r1, r2);
  assert.equal(await s.peaksAsync("missing"), null);

  for (const rel of ["../src/sound.mjs", "../src/api.mjs", "../render.mjs"]) {
    const raw = readFileSync(join(import.meta.dirname, rel));
    assert.equal(
      raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf,
      false,
      `unexpected UTF-8 BOM in ${rel}`,
    );
  }
});

test("openSound rejects out-of-root soundSources, soundTimeline, soundVault traversal, symlinks, and non-http source URLs", () => {
  const outside = sub("outside-secret-");
  const secretWav = join(outside, "secret.wav");
  wav(secretWav, 8000);
  writeFileSync(join(outside, "escaped.json"), JSON.stringify({ beds: [], sfx: [] }));

  const project = sub("confined-film-", "sound/sfx");
  wav(join(project, "sound/sfx/clean.wav"), 8000);
  writeFileSync(
    join(project, "sound/sfx/SOURCES.json"),
    JSON.stringify({ clean: { title: "Clean", license: "CC0", url: "javascript:alert(1)" } }),
  );
  writeFileSync(join(project, "audio.json"), JSON.stringify({ beds: [], sfx: [] }));
  let sym = false;
  try {
    symlinkSync(secretWav, join(project, "sound/sfx/linked.wav"));
    sym = true;
  } catch {}

  const s = openSound(project, {
    soundTimeline: "audio.json",
    sfx: "sound/sfx",
    soundVault: false,
    soundSources: { escaped: "../outside-secret/secret.wav", abs: secretWav },
  });
  assert.equal(s.fileOf("escaped"), null);
  assert.equal(s.fileOf("abs"), null);
  if (sym) {
    assert.equal(s.fileOf("linked"), null);
    assert.equal(
      s.library().some((x) => x.name === "linked"),
      false,
    );
  }
  assert.equal(s.library().find((x) => x.name === "clean").url, undefined);
  assert.throws(
    () =>
      openSound(project, {
        soundTimeline: "../outside-secret/escaped.json",
        sfx: "sound/sfx",
        soundVault: false,
      }),
    /escapes|inside/i,
  );
  assert.throws(
    () =>
      openSound(project, { soundTimeline: "audio.json", sfx: "sound/sfx", soundVault: outside }),
    /escapes|inside/i,
  );
});

const makePcmWav = (file, { rate = 8000, channels = 2, bits = 16, tag = 1, seconds = 10 } = {}) => {
  const frames = Math.round(rate * seconds),
    bps = bits / 8,
    align = channels * bps,
    data = Buffer.alloc(frames * align);
  for (let f = 0; f < frames; f++) {
    for (let ch = 0; ch < channels; ch++) {
      const off = f * align + ch * bps;
      if (tag === 3 && bits === 32)
        data.writeFloatLE((((f % 200) - 100) / 100) * (ch ? -0.5 : 1), off);
      else if (bits === 16) data.writeInt16LE(((f * 37 + ch * 1000) % 30000) - 15000, off);
      else if (bits === 24)
        data.writeIntLE(((f * 997 + ch * 50000) % 4_000_000) - 2_000_000, off, 3);
    }
  }
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(tag, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * align, 28);
  h.writeUInt16LE(align, 32);
  h.writeUInt16LE(bits, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  writeFileSync(file, Buffer.concat([h, data]));
  return data;
};

test("wavSlice, batched /api/sfx/peaks, /api/note-img?w= thumbnails, and 16/32-bit renderAudio disk cache", async () => {
  const work = sub("wav-slice-", "notes/img", "sound/sfx");
  const pcm16File = join(work, "s16.wav"),
    pcm16Data = makePcmWav(pcm16File);
  const s16 = await wavSlice(pcm16File, 2.50006, 1.5);
  assert.equal(s16.startFrame, Math.floor(2.50006 * 8000));
  assert.deepEqual(s16.body.subarray(44), pcm16Data.subarray(s16.startFrame * 4, s16.endFrame * 4));
  const f32File = join(work, "f32.wav"),
    f32Data = makePcmWav(f32File, { bits: 32, tag: 3 });
  const s32 = await wavSlice(f32File, 3, 2);
  assert.deepEqual(s32.body.subarray(44), f32Data.subarray(s32.startFrame * 8, s32.endFrame * 8));
  assert.equal(await wavSlice(pcm16File, 0, 9), null);

  wav(join(work, "sound/sfx/tap.wav"), 8000);
  writeFileSync(join(work, "audio.json"), '{"beds":[],"sfx":[]}');
  const sound = openSound(work, {
    soundTimeline: "audio.json",
    sfx: "sound/sfx",
    soundVault: false,
  });
  const jpg = join(work, "notes/img/a1.jpg");
  ff("-f", "lavfi", "-i", "testsrc=size=540x960:duration=1", "-frames:v", "1", jpg);
  const origBytes = readFileSync(jpg),
    badBytes = Buffer.from("bad");
  const app = createApi(
    {
      PROJECT: work,
      PUBLIC: work,
      sound,
      notes: { picture: (n) => (n === "a1.jpg" ? origBytes : badBytes) },
    },
    { page: { dir: work }, events: new Set() },
  );
  const batch = await (
    await app.request("/api/sfx/peaks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ names: ["tap", "missing"] }),
    })
  ).json();
  assert.deepEqual(batch.peaks.tap, await (await app.request("/api/sfx/tap/peaks")).json());
  assert.equal(batch.peaks.missing, null);

  const thumb = Buffer.from(await (await app.request("/api/note-img/a1.jpg?w=144")).arrayBuffer());
  assert.ok(thumb.length > 0 && thumb.length < origBytes.length);
  const probe = JSON.parse(
    spawnSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height",
        "-of",
        "json",
        "-i",
        "pipe:0",
      ],
      { input: thumb, encoding: "utf8" },
    ).stdout,
  );
  assert.deepEqual([probe.streams[0].width, probe.streams[0].height], [144, 256]);
  assert.deepEqual(
    Buffer.from(await (await app.request("/api/note-img/bad1.jpg?w=144")).arrayBuffer()),
    badBytes,
  );

  const kept = join(work, "kept"),
    srcWav = join(work, "f32src.wav");
  ff(
    "-f",
    "lavfi",
    "-i",
    "aevalsrc=0.35*sin(2*PI*440*t)|0.35*sin(2*PI*660*t):s=48000:d=1",
    "-c:a",
    "pcm_f32le",
    srcWav,
  );
  const settings = { start: 0, duration: 1, loop: false, rate: 1, dialogue: true };
  const wav32 = await renderAudio(srcWav, settings, { kept });
  const wav16 = await renderAudio(srcWav, settings, { bits: 16, kept });
  assert.ok(wav16.length < wav32.length * 0.55);
  assert.deepEqual(
    await renderAudio(srcWav, settings, { command: ["no-such-program"], bits: 16, kept }),
    wav16,
  );
  assert.deepEqual(await renderAudio(srcWav, settings, { command: ["no-such-program"], kept }), wav32);
});

test("peaks-cache persistence, deep-vault usedLibrary parity/precedence, and vault sqlite corruption recovery work", async () => {
  const repo = sub(
    "peaks-used-",
    "vault/mc-sound/mc/hits",
    "vault/sound/sfx/doors/wood",
    "films/demo/sound/sfx",
  );
  writeFileSync(join(repo, "vault.json"), '{"root":"./vault"}');
  makePcmWav(join(repo, "vault/mc-sound/mc/hits/anchor.wav"), { channels: 1, seconds: 1 });
  makePcmWav(join(repo, "vault/mc-sound/mc/hits/dup.wav"), { channels: 1, seconds: 1 });
  makePcmWav(join(repo, "vault/sound/sfx/doors/wood/dup.wav"), { channels: 1, seconds: 3 });
  writeFileSync(
    join(repo, "vault/mc-sound/SOURCES.json"),
    JSON.stringify({
      anchor: { title: "Anchor", source: "minecraft", family: "fam" },
      dup: { title: "Dup", source: "minecraft", family: "fam" },
    }),
  );
  writeFileSync(
    join(repo, "vault/sound/SOURCES.json"),
    JSON.stringify({ dup: { title: "Dup2", source: "mixkit", family: "fam" } }),
  );
  writeFileSync(
    join(repo, "vault/sound/PEAKS.json"),
    "\uFEFF" + JSON.stringify({ dup: { seconds: 3, step: 0.02, peaks: [0.1, 0.9] } }),
  );

  const film = join(repo, "films/demo"),
    tl = { beds: [], sfx: [{ name: "anchor", at: 0, gain: 0 }] };
  writeFileSync(join(film, "audio.json"), JSON.stringify(tl));
  const localWav = join(film, "sound/sfx/tone.wav");
  wav(localWav, 8000);
  const s1 = openSound(film, { soundTimeline: "audio.json", sfx: "sound/sfx" });
  assert.deepEqual((await s1.peaksBatchAsync(["tone"])).tone, await audioPeaksAsync(localWav));
  assert.equal(existsSync(join(film, ".studio/peaks-cache.json")), true);
  assert.equal(
    readdirSync(join(repo, "vault/sound")).some((f) => f.endsWith(".sqlite")),
    false,
  );

  const used = s1.usedLibrary(tl);
  assert.deepEqual(used, s1.library());
  const byName = Object.fromEntries(used.map((x) => [x.name, x]));
  assert.equal(byName.dup.category, "doors/wood");
  assert.equal(byName.dup.seconds, 3);

  const cacheDir = join(film, ".studio/vault-cache");
  const sq = readdirSync(cacheDir).find((f) => f.endsWith(".sqlite"));
  writeFileSync(join(cacheDir, sq), "corrupt");
  const s2 = openSound(film, { soundTimeline: "audio.json", sfx: "sound/sfx" });
  assert.deepEqual(await s2.peaksAsync("dup"), { step: 0.02, peaks: [0.1, 0.9] });
});
