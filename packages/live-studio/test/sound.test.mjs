import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

test("runtime sound discovery excludes the raw download and backup root", () => {
  const repo = mkdtempSync(join(dir, "local-runtime-"));
  mkdirSync(join(repo, "films/demo"), { recursive: true });
  mkdirSync(join(repo, "vault/sound"), { recursive: true });
  mkdirSync(join(repo, "archive/mc-sound"), { recursive: true });
  writeFileSync(
    join(repo, "vault.json"),
    JSON.stringify({ root: "./vault", externalRoot: "./archive" }),
  );
  assert.deepEqual(findVaults(join(repo, "films/demo"), {}), [join(repo, "vault/sound")]);
});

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

test("invalid cached vault durations fall back to the actual audio file", () => {
  const project = mkdtempSync(join(dir, "invalid-peak-seconds-"));
  mkdirSync(join(project, "vault"));
  wav(join(project, "vault/tap.wav"));
  writeFileSync(join(project, "vault/PEAKS.json"), JSON.stringify({ tap: { seconds: "0.5" } }));
  const sound = openSound(project, {
    soundTimeline: "audio.json",
    sfx: "sound",
    soundVault: "vault",
  });
  assert.equal(sound.library().find((item) => item.name === "tap").seconds, 2);
});

test("audio probing rejects float16 WAV and accepts supported floating point audio", () => {
  const bad = join(dir, "invalid-float16.wav");
  wav(bad);
  const bytes = readFileSync(bad);
  bytes.writeUInt16LE(3, 20);
  writeFileSync(bad, bytes);
  assert.equal(probeAudio(bad), null);
  const good = join(dir, "valid-float32.wav");
  const made = spawnSync(
    "ffmpeg",
    ["-v", "error", "-f", "lavfi", "-i", "sine=d=0.5", "-c:a", "pcm_f32le", good],
    { encoding: "utf8", timeout: 10000 },
  );
  assert.equal(made.status, 0, made.stderr);
  assert.ok(probeAudio(good)?.seconds > 0);
});

test("null optional sound metadata leaves local audio usable", () => {
  const project = mkdtempSync(join(dir, "null-metadata-"));
  mkdirSync(join(project, "sound/sfx"), { recursive: true });
  wav(join(project, "sound/sfx/tap.wav"));
  writeFileSync(join(project, "sound/sfx/SOURCES.json"), "null");
  const sound = openSound(project, {
    soundTimeline: "audio.json",
    sfx: "sound/sfx",
    soundVault: false,
  });
  assert.equal(sound.library().find((item) => item.name === "tap").seconds, 2);
});

test("a WAV's length comes from its header and its level curve follows the sound", () => {
  const f = join(dir, "two.wav");
  wav(f);
  assert.equal(wavInfo(f).seconds, 2);
  const { step, peaks } = wavPeaks(f);
  assert.equal(peaks.length, Math.round(2 / step));
  assert.equal(peaks[10], 0);
  assert.equal(peaks.at(-10), 0.5);
});

test("waveform peaks include right-channel transients between sampled positions", () => {
  const f = join(dir, "stereo.wav");
  wav(f, 48000);
  const bytes = readFileSync(f);
  bytes.writeUInt16LE(2, 22);
  bytes.writeUInt32LE(48000 * 4, 28);
  bytes.writeUInt16LE(4, 32);
  bytes.fill(0, 44);
  bytes.writeInt16LE(24576, 44 + 4 + 2);
  writeFileSync(f, bytes);
  assert.equal(wavPeaks(f).peaks[0], 0.75);
});

test("narration uses the same library, waveform and source lookup as ordinary audio clips", () => {
  const project = mkdtempSync(join(dir, "narration-"));
  mkdirSync(join(project, "sound/sfx"), { recursive: true });
  mkdirSync(join(project, "assets/voice"), { recursive: true });
  wav(join(project, "assets/voice/take.wav"));
  writeFileSync(join(project, "audio.json"), JSON.stringify({ beds: [], sfx: [] }));
  const sound = openSound(project, {
    soundTimeline: "audio.json",
    sfx: "sound/sfx",
    soundSources: { narration: "assets/voice/take.wav" },
  });
  assert.equal(sound.fileOf("narration"), join(project, "assets/voice/take.wav"));
  assert.equal(sound.library().find((s) => s.name === "narration").seconds, 2);
  assert.equal(sound.peaks("narration").peaks.at(-1), 0.5);
  assert.equal(sound.fileOf("../assets/voice/take"), null);
});

test("the studio writes the lanes as the films' timeline writer does: short entries on one line", () => {
  const data = {
    beds: [{ name: "hum", from: 0, to: 9, gain: 2, fadeIn: 0.5, fadeOut: 1 }],
    sfx: Array.from({ length: 3 }, (_, i) => ({ at: i, name: "tap", gain: -3 })),
  };
  assert.equal(
    compactJson({ sfx: data.sfx.slice(0, 1) }),
    '{"sfx": [{"at": 0, "name": "tap", "gain": -3}]}',
  );
  const lines = compactJson({
    ...data,
    sfx: Array.from({ length: 9 }, (_, i) => ({ at: i, name: "tap", gain: -3 })),
  }).split("\n");
  assert.equal(lines[0], "{");
  assert.ok(lines.every((l) => l.length <= 140));
  assert.equal(
    lines.find((l) => l.includes('"at": 4')).trim(),
    '{"at": 4, "name": "tap", "gain": -3},',
  );
});

test("a film's lanes as timeline_fmt.py wrote them come back unchanged but for whole-number floats (2.0 reads 2)", () => {
  const text = readFileSync(join(import.meta.dirname, "fixtures/timeline/audio.json"), "utf8");
  assert.equal(compactJson(JSON.parse(text)) + "\n", text.replace(/(\d)\.0(?=[,\]}\s])/g, "$1"));
});

test("a save made on an old version is refused, a bad one is named, a good one is written", () => {
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  wav(join(dir, "sound/sfx/tap.wav"));
  writeFileSync(
    join(dir, "sound/sfx/SOURCES.json"),
    JSON.stringify({ tap: { title: "A tap", license: "CC0 1.0", kind: "bgm", role: "whoosh" } }),
  );
  const file = join(dir, "src/timeline/audio.json");
  writeFileSync(
    file,
    JSON.stringify({
      voiceGain: 0,
      beds: [],
      sfx: [{ at: 1, name: "tap", gain: 0, try: ["knock"] }],
    }),
  );
  const s = openSound(dir, { soundTimeline: "src/timeline/audio.json", sfx: "sound/sfx" });
  const { version, data } = s.read();
  assert.deepEqual(s.library(), [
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
  ]);
  assert.match(
    s.write(version, { ...data, sfx: [{ at: -1, name: "tap", gain: 0 }] }).problems.join(),
    /sfx/,
  );
  data.sfx[0].at = 3.3122;
  const ok = s.write(version, data);
  assert.ok(ok.version);
  assert.ok(s.ownWrite());
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).sfx[0], {
    at: 3.3122,
    name: "tap",
    gain: 0,
    try: ["knock"],
  });
  assert.ok(s.write(version, data).version, "known-base repeated saves converge");
  assert.deepEqual(s.write("unknown", data), { conflict: true });
  writeFileSync(file, readFileSync(file, "utf8").replace("3.3122", "3"));
  assert.ok(!s.ownWrite());
  assert.equal(s.fileOf("../x"), null);
  assert.equal(openSound(dir, {}), null);
});

test("shared vault folders define kind and category automatically while film files override by name", () => {
  const repo = mkdtempSync(join(dir, "vault-repo-"));
  writeFileSync(join(repo, "vault.json"), JSON.stringify({ root: "./vault" }));
  mkdirSync(join(repo, "vault/sound/bgm/electronic"), { recursive: true });
  mkdirSync(join(repo, "vault/sound/sfx/transitions"), { recursive: true });
  mkdirSync(join(repo, "vault/sound/sfx/footsteps"), { recursive: true });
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
  mkdirSync(join(film, "sound/sfx/doors"), { recursive: true });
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

  assert.equal(byName["bgm-pulse"].kind, "bgm");
  assert.equal(byName["bgm-pulse"].category, "electronic");
  assert.equal(byName["bgm-pulse"].source, "incompetech");
  assert.equal(byName["bgm-pulse"].origin, "real");

  assert.equal(byName.gravel.kind, "sfx");
  assert.equal(byName.gravel.category, "footsteps");
  assert.equal(byName.gravel.source, "vault");
  assert.equal(byName.gravel.origin, undefined);

  assert.equal(byName.creak.category, "doors");
  assert.equal(byName.creak.source, undefined);

  assert.equal(s.fileOf("mixkit-168"), join(film, "sound/sfx/mixkit-168.wav"));
  assert.equal(byName["mixkit-168"].title, "Custom film whoosh");
  assert.equal(byName["mixkit-168"].role, "riser");
  assert.equal(byName["mixkit-168"].origin, "synth");
  assert.equal(s.fileOf("sfx/footsteps/gravel"), null);
  assert.equal(s.fileOf("."), null);
  assert.equal(s.fileOf(".."), null);
  assert.equal(s.fileOf(".hidden"), null);
  assert.equal(s.peaks("gravel").peaks.at(-1), 0.5);

  mkdirSync(join(film, "assets/public/agent"), { recursive: true });
  wav(join(film, "assets/public/agent/full_voice.wav"), 8000);
  assert.equal(s.fileOf("narration"), join(film, "assets/public/agent/full_voice.wav"));
});

const ogg = (file, seconds = 0.5, freq = 440) => {
  const r = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=${freq}:sample_rate=44100:duration=${seconds}`,
      "-af",
      "volume=12dB",
      "-c:a",
      "libvorbis",
      file,
    ],
    { encoding: "utf8" },
  );
  assert.equal(r.status, 0, r.stderr);
};

test("oggInfo reads duration and sample rate from Ogg Vorbis headers, and openSound merges vault/mc-sound with PEAKS.json and family metadata", () => {
  const repo = mkdtempSync(join(dir, "mc-ogg-repo-"));
  writeFileSync(join(repo, "vault.json"), JSON.stringify({ root: "./vault" }));
  mkdirSync(join(repo, "vault/mc-sound/mc/footsteps"), { recursive: true });
  mkdirSync(join(repo, "vault/mc-sound/bgm/boss"), { recursive: true });

  const step1 = join(repo, "vault/mc-sound/mc/footsteps/mc-step-stone-1.ogg");
  const step2 = join(repo, "vault/mc-sound/mc/footsteps/mc-step-stone-2.ogg");
  const boss = join(repo, "vault/mc-sound/bgm/boss/bgm-wither-storm-theme.ogg");
  ogg(step1, 0.35, 330);
  ogg(step2, 0.4, 370);
  ogg(boss, 1.2, 220);

  const info = oggInfo(step1);
  assert.equal(info.rate, 44100);
  assert.equal(info.channels, 1);
  assert.ok(Math.abs(info.seconds - 0.35) < 0.05);

  writeFileSync(
    join(repo, "vault/mc-sound/SOURCES.json"),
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
      "mc-step-stone-2": {
        title: "Stone · Step",
        license: "Minecraft 26.3 Assets",
        source: "minecraft",
        kind: "mc",
        origin: "real",
        family: "mc-step-stone",
        variant: 2,
      },
      "bgm-wither-storm-theme": {
        title: "Theme — Cracker's Wither Storm",
        license: "MIT",
        source: "wither-storm",
        kind: "bgm",
        origin: "real",
      },
    }),
  );
  writeFileSync(
    join(repo, "vault/mc-sound/PEAKS.json"),
    JSON.stringify({
      "mc-step-stone-1": { seconds: 0.35, step: 0.02, peaks: [0.42, 0.45, 0.41] },
      "mc-step-stone-2": { seconds: 0.4, step: 0.02, peaks: [0.38, 0.44, 0.39] },
      "bgm-wither-storm-theme": { seconds: 1.2, step: 0.02, peaks: [0.6, 0.62, 0.58] },
    }),
  );

  const film = join(repo, "films/demo");
  mkdirSync(join(film, "sound/sfx"), { recursive: true });
  ogg(join(film, "sound/sfx/custom-hit.ogg"), 0.25, 520);
  writeFileSync(join(film, "audio.json"), JSON.stringify({ beds: [], sfx: [] }));

  const s = openSound(film, { soundTimeline: "audio.json", sfx: "sound/sfx" });
  const byName = Object.fromEntries(s.library().map((x) => [x.name, x]));

  assert.equal(byName["mc-step-stone-1"].kind, "mc");
  assert.equal(byName["mc-step-stone-1"].category, "footsteps");
  assert.equal(byName["mc-step-stone-1"].source, "minecraft");
  assert.equal(byName["mc-step-stone-1"].family, "mc-step-stone");
  assert.equal(byName["mc-step-stone-1"].variant, 1);
  assert.equal(byName["mc-step-stone-1"].seconds, 0.35);
  assert.deepEqual(s.peaks("mc-step-stone-1"), { step: 0.02, peaks: [0.42, 0.45, 0.41] });

  assert.equal(byName["bgm-wither-storm-theme"].kind, "bgm");
  assert.equal(byName["bgm-wither-storm-theme"].category, "boss");

  assert.ok(Math.abs(byName["custom-hit"].seconds - 0.25) < 0.05);
  assert.ok(s.peaks("custom-hit").peaks.some((p) => p > 0.2));
});

test("wavInfo and wavPeaks reject zero-channel, zero-rate and truncated-chunk WAVs without hanging", () => {
  const zeroCh = join(dir, "zero-ch.wav");
  wav(zeroCh, 8000);
  const b1 = readFileSync(zeroCh);
  b1.writeUInt16LE(0, 22);
  writeFileSync(zeroCh, b1);

  assert.equal(wavInfo(zeroCh), null);
  const sub = spawnSync(
    process.execPath,
    [
      "-e",
      `import { wavPeaks } from ${JSON.stringify(join(import.meta.dirname, "../src/sound.mjs"))}; console.log(JSON.stringify(wavPeaks(${JSON.stringify(zeroCh)})));`,
    ],
    { encoding: "utf8", timeout: 1500 },
  );
  assert.equal(sub.status, 0, `wavPeaks timed out or crashed: ${sub.stderr || sub.signal}`);
  assert.equal(JSON.parse(sub.stdout.trim()), null);

  const zeroRate = join(dir, "zero-rate.wav");
  wav(zeroRate, 8000);
  const b2 = readFileSync(zeroRate);
  b2.writeUInt32LE(0, 24);
  writeFileSync(zeroRate, b2);
  assert.equal(wavInfo(zeroRate), null);
  assert.equal(wavPeaks(zeroRate), null);
});

test("openSound rejects out-of-root soundSources, symlinked local audio, and non-http source URLs", () => {
  const outside = mkdtempSync(join(dir, "outside-secret-"));
  const secretWav = join(outside, "secret.wav");
  wav(secretWav, 8000);

  const project = mkdtempSync(join(dir, "confined-film-"));
  mkdirSync(join(project, "sound/sfx"), { recursive: true });
  wav(join(project, "sound/sfx/clean.wav"), 8000);
  writeFileSync(
    join(project, "sound/sfx/SOURCES.json"),
    JSON.stringify({
      clean: { title: "Clean", license: "CC0", url: "javascript:alert(1)" },
    }),
  );
  writeFileSync(join(project, "audio.json"), JSON.stringify({ beds: [], sfx: [] }));

  let symCreated = false;
  try {
    symlinkSync(secretWav, join(project, "sound/sfx/linked.wav"));
    symCreated = true;
  } catch {
    symCreated = false;
  }

  const s = openSound(project, {
    soundTimeline: "audio.json",
    sfx: "sound/sfx",
    soundVault: false,
    soundSources: { escaped: "../outside-secret/secret.wav", abs: secretWav },
  });

  assert.equal(s.fileOf("escaped"), null);
  assert.equal(s.fileOf("abs"), null);
  if (symCreated) {
    assert.equal(s.fileOf("linked"), null);
    assert.equal(
      s.library().some((x) => x.name === "linked"),
      false,
    );
  }
  const cleanItem = s.library().find((x) => x.name === "clean");
  assert.equal(cleanItem.url, undefined);
});

test("openSound hot-discovers newly materialized vault/mc-sound without restart, strips UTF-8 BOMs, forwards digits in audioPeaks, and verifies Ogg serial numbers", () => {
  const repo = mkdtempSync(join(dir, "hot-vault-repo-"));
  writeFileSync(join(repo, "vault.json"), "\uFEFF" + JSON.stringify({ root: "./vault" }));
  const film = join(repo, "films/demo");
  mkdirSync(join(film, "sound/sfx"), { recursive: true });
  writeFileSync(join(film, "audio.json"), JSON.stringify({ beds: [], sfx: [] }));

  const s = openSound(film, { soundTimeline: "audio.json", sfx: "sound/sfx" });
  assert.deepEqual(s.library(), []);
  assert.equal(s.fileOf("mc-step-stone-1"), null);

  mkdirSync(join(repo, "vault/mc-sound/mc/footsteps"), { recursive: true });
  const step1 = join(repo, "vault/mc-sound/mc/footsteps/mc-step-stone-1.ogg");
  ogg(step1, 0.3, 330);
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
        },
      }),
  );
  writeFileSync(
    join(repo, "vault/mc-sound/PEAKS.json"),
    "\uFEFF" +
      JSON.stringify({
        "mc-step-stone-1": { seconds: 0.3, step: 0.02, peaks: [0.4, 0.5] },
      }),
  );

  const lib = s.library();
  assert.equal(lib.length, 1);
  assert.equal(lib[0].name, "mc-step-stone-1");
  assert.equal(lib[0].title, "Stone · Step");
  assert.equal(s.fileOf("mc-step-stone-1"), step1);
  assert.deepEqual(s.peaks("mc-step-stone-1"), { step: 0.02, peaks: [0.4, 0.5] });

  const coarse = audioPeaks(step1, 0.05, 1);
  assert.ok(coarse.peaks.every((p) => Math.round(p * 10) === p * 10));

  const chained = join(repo, "chained.ogg");
  const validBytes = readFileSync(step1);
  const fakePage = Buffer.alloc(32);
  fakePage.write("OggS", 0);
  fakePage[4] = 0;
  fakePage.writeBigInt64LE(44100n * 999n, 6);
  fakePage.writeUInt32LE((validBytes.readUInt32LE(14) ^ 0xdeadbeef) >>> 0, 14);
  writeFileSync(chained, Buffer.concat([validBytes, fakePage]));
  assert.ok(Math.abs(oggInfo(chained).seconds - 0.3) < 0.06);

  for (const rel of ["../src/sound.mjs", "../src/api.mjs", "../render.mjs"]) {
    const raw = readFileSync(join(import.meta.dirname, rel));
    assert.equal(
      raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf,
      false,
      `unexpected UTF-8 BOM in ${rel}`,
    );
  }
});

test("openSound rejects out-of-root soundTimeline paths", () => {
  const outside = mkdtempSync(join(dir, "outside-timeline-"));
  writeFileSync(join(outside, "escaped.json"), JSON.stringify({ beds: [], sfx: [] }));

  const project = mkdtempSync(join(dir, "isolated-film-"));
  mkdirSync(join(project, "sound/sfx"), { recursive: true });

  assert.throws(
    () =>
      openSound(project, {
        soundTimeline: "../outside-timeline/escaped.json",
        sfx: "sound/sfx",
        soundVault: false,
      }),
    /escapes|inside/i,
  );
});

test("openSound rejects uncontained string soundVault traversal", () => {
  const outside = mkdtempSync(join(dir, "outside-vault-"));
  wav(join(outside, "host_secret.wav"), 8000);

  const project = mkdtempSync(join(dir, "isolated-vault-film-"));
  mkdirSync(join(project, "sound/sfx"), { recursive: true });
  writeFileSync(join(project, "audio.json"), JSON.stringify({ beds: [], sfx: [] }));

  assert.throws(
    () =>
      openSound(project, {
        soundTimeline: "audio.json",
        sfx: "sound/sfx",
        soundVault: outside,
      }),
    /escapes|inside/i,
  );
});

test("peaksAsync decodes local ogg peaks asynchronously and coalesces concurrent calls", async () => {
  const project = mkdtempSync(join(dir, "async-ogg-film-"));
  mkdirSync(join(project, "sound/sfx"), { recursive: true });
  ogg(join(project, "sound/sfx/hit.ogg"), 0.35, 440);
  writeFileSync(join(project, "audio.json"), JSON.stringify({ beds: [], sfx: [] }));

  const s = openSound(project, {
    soundTimeline: "audio.json",
    sfx: "sound/sfx",
    soundVault: false,
  });
  assert.equal(typeof s.peaksAsync, "function");
  const p1 = s.peaksAsync("hit");
  const p2 = s.peaksAsync("hit");
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.ok(r1 && r1.peaks.some((v) => v > 0.2));
  assert.deepEqual(r1, r2);
  assert.equal(await s.peaksAsync("missing"), null);
});

test("the library describes the root WAV selected over nested duplicates", (t) => {
  const project = mkdtempSync(join(tmpdir(), "sound-root-precedence-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  mkdirSync(join(project, "sound/z"), { recursive: true });
  wav(join(project, "sound/z/tap.wav"));
  const made = spawnSync(
    "ffmpeg",
    ["-v", "error", "-f", "lavfi", "-i", "sine=d=1", join(project, "sound/tap.wav")],
    { encoding: "utf8", timeout: 10000 },
  );
  assert.equal(made.status, 0, made.stderr);
  const sound = openSound(project, {
    soundTimeline: "audio.json",
    sfx: "sound",
    soundVault: false,
  });
  assert.equal(sound.fileOf("tap"), join(project, "sound/tap.wav"));
  assert.equal(sound.library().find((x) => x.name === "tap").seconds, 1);
});

test("nested duplicate WAV takes precedence over OGG as in the Python mixer", (t) => {
  const project = mkdtempSync(join(tmpdir(), "sound-nested-precedence-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  mkdirSync(join(project, "sound/a"), { recursive: true });
  mkdirSync(join(project, "sound/z"), { recursive: true });
  wav(join(project, "sound/a/tap.wav"));
  const made = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=d=3",
      "-c:a",
      "libvorbis",
      join(project, "sound/z/tap.ogg"),
    ],
    { encoding: "utf8", timeout: 10000 },
  );
  assert.equal(made.status, 0, made.stderr);
  const sound = openSound(project, {
    soundTimeline: "audio.json",
    sfx: "sound",
    soundVault: false,
  });
  assert.equal(sound.fileOf("tap"), join(project, "sound/a/tap.wav"));
  assert.equal(sound.library().find((x) => x.name === "tap").seconds, 2);
});

test("valid compressed WAV duration is probed instead of being classified as corrupt", (t) => {
  const project = mkdtempSync(join(tmpdir(), "sound-compressed-wav-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  mkdirSync(join(project, "sound"));
  for (const codec of ["adpcm_ima_wav", "pcm_mulaw"]) {
    const made = spawnSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=d=1",
        "-c:a",
        codec,
        join(project, `sound/${codec}.wav`),
      ],
      { encoding: "utf8", timeout: 10000 },
    );
    assert.equal(made.status, 0, made.stderr);
  }
  const sound = openSound(project, {
    soundTimeline: "audio.json",
    sfx: "sound",
    soundVault: false,
  });
  for (const name of ["adpcm_ima_wav", "pcm_mulaw"])
    assert.ok(Math.abs(sound.library().find((x) => x.name === name).seconds - 1) < 0.1);
});

test("PCM duration counts complete sample frames instead of undecodable partial bytes", (t) => {
  const project = mkdtempSync(join(tmpdir(), "sound-partial-frame-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const file = join(project, "partial.wav");
  wav(file);
  const data = readFileSync(file).subarray(0, 45);
  data.writeUInt32LE(37, 4);
  data.writeUInt32LE(1, 40);
  writeFileSync(file, data);
  assert.equal(wavInfo(file).seconds, 0);
});

test("renderAudio serves disk-cached processed clips without waiting behind active MAX_JOBS slots", async (t) => {
  const work = mkdtempSync(join(tmpdir(), "sound-cache-bypass-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const src = join(work, "tone.wav");
  const kept = join(work, "kept");
  wav(src, 8000);
  const workerJs = join(work, "worker.mjs");
  writeFileSync(
    workerJs,
    `import { copyFileSync } from "node:fs";
const src = process.argv[2], out = process.argv[3];
let body = "";
for await (const chunk of process.stdin) body += chunk;
const cfg = JSON.parse(body);
if (cfg.delayMs) await new Promise((r) => setTimeout(r, cfg.delayMs));
copyFileSync(src, out);
`,
  );
  const cachedSettings = { name: "tone", start: 0, duration: 1, loop: false, rate: 1.1 };
  const first = await renderAudio(src, cachedSettings, process.execPath, {
    kept,
    scriptPath: workerJs,
  });
  assert.ok(first.length > 44);

  const completed = [];
  const slowA = renderAudio(
    src,
    { name: "tone", start: 0, duration: 1, loop: false, rate: 1.2, delayMs: 600 },
    process.execPath,
    { kept, scriptPath: workerJs },
  ).then((res) => {
    completed.push("slowA");
    return res;
  });
  const slowB = renderAudio(
    src,
    { name: "tone", start: 0, duration: 1, loop: false, rate: 1.3, delayMs: 600 },
    process.execPath,
    { kept, scriptPath: workerJs },
  ).then((res) => {
    completed.push("slowB");
    return res;
  });
  await new Promise((r) => setTimeout(r, 80));

  const hit = await renderAudio(src, cachedSettings, process.execPath, {
    kept,
    scriptPath: workerJs,
  });
  completed.push("hit");
  assert.deepEqual(hit, first);
  assert.equal(completed[0], "hit");
  await Promise.all([slowA, slowB]);
});

test("POST /api/sfx/peaks returns batched peaks matching GET /api/sfx/:name/peaks and null for missing names", async (t) => {
  const project = mkdtempSync(join(tmpdir(), "sound-batch-peaks-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  mkdirSync(join(project, "sound/sfx"), { recursive: true });
  wav(join(project, "sound/sfx/tap.wav"), 8000);
  wav(join(project, "sound/sfx/hit.wav"), 8000);
  writeFileSync(join(project, "audio.json"), JSON.stringify({ beds: [], sfx: [] }));
  const sound = openSound(project, {
    soundTimeline: "audio.json",
    sfx: "sound/sfx",
    soundVault: false,
  });
  const app = createApi({ sound, PUBLIC: project }, { page: { dir: project }, events: new Set() });

  const singleRes = await app.request("/api/sfx/tap/peaks");
  assert.equal(singleRes.status, 200);
  const singleTap = await singleRes.json();

  const batchRes = await app.request("/api/sfx/peaks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ names: ["tap", "hit", "missing", "tap"] }),
  });
  assert.equal(batchRes.status, 200);
  const batchBody = await batchRes.json();
  assert.deepEqual(batchBody.peaks.tap, singleTap);
  assert.ok(Array.isArray(batchBody.peaks.hit?.peaks) && batchBody.peaks.hit.peaks.length > 0);
  assert.equal(batchBody.peaks.missing, null);

  const emptyRes = await app.request("/api/sfx/peaks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ names: [] }),
  });
  assert.equal(emptyRes.status, 200);
  assert.deepEqual(await emptyRes.json(), { peaks: {} });
});

test("GET /api/note-img/:name?w= serves cached downscaled thumbnails while leaving omitted w unchanged", async (t) => {
  const project = mkdtempSync(join(tmpdir(), "note-thumb-api-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const imgDir = join(project, "notes/img");
  mkdirSync(imgDir, { recursive: true });
  const jpgPath = join(imgDir, "a1.jpg");
  const badPath = join(imgDir, "bad1.jpg");
  const made = spawnSync(
    "ffmpeg",
    ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=540x960:duration=1", "-frames:v", "1", jpgPath],
    { encoding: "utf8", timeout: 10000 },
  );
  assert.equal(made.status, 0, made.stderr);
  const origBytes = readFileSync(jpgPath);
  const badBytes = Buffer.from("not-a-valid-jpeg");
  writeFileSync(badPath, badBytes);

  const app = createApi(
    {
      PROJECT: project,
      PUBLIC: project,
      notes: {
        picture: (name) => {
          if (name === "a1.jpg") return origBytes;
          if (name === "bad1.jpg") return badBytes;
          return null;
        },
      },
    },
    { page: { dir: project }, events: new Set() },
  );

  const fullRes = await app.request("/api/note-img/a1.jpg");
  assert.equal(fullRes.status, 200);
  assert.deepEqual(Buffer.from(await fullRes.arrayBuffer()), origBytes);

  const thumbRes = await app.request("/api/note-img/a1.jpg?w=144");
  assert.equal(thumbRes.status, 200);
  assert.equal(thumbRes.headers.get("content-type"), "image/jpeg");
  const thumbBytes = Buffer.from(await thumbRes.arrayBuffer());
  assert.ok(thumbBytes.length > 0 && thumbBytes.length < origBytes.length);
  const probeFile = join(project, "probe144.jpg");
  writeFileSync(probeFile, thumbBytes);
  const probe = JSON.parse(
    spawnSync(
      "ffprobe",
      ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", probeFile],
      { encoding: "utf8", timeout: 10000 },
    ).stdout,
  );
  assert.equal(probe.streams[0].width, 144);
  assert.equal(probe.streams[0].height, 256);

  const cachedRes = await app.request("/api/note-img/a1.jpg?w=144");
  assert.equal(cachedRes.status, 200);
  assert.deepEqual(Buffer.from(await cachedRes.arrayBuffer()), thumbBytes);

  const clampedSmallRes = await app.request("/api/note-img/a1.jpg?w=16");
  assert.equal(clampedSmallRes.status, 200);
  const smallFile = join(project, "probe64.jpg");
  writeFileSync(smallFile, Buffer.from(await clampedSmallRes.arrayBuffer()));
  const smallProbe = JSON.parse(
    spawnSync(
      "ffprobe",
      ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", smallFile],
      { encoding: "utf8", timeout: 10000 },
    ).stdout,
  );
  assert.equal(smallProbe.streams[0].width, 64);

  const fallbackRes = await app.request("/api/note-img/bad1.jpg?w=144");
  assert.equal(fallbackRes.status, 200);
  assert.deepEqual(Buffer.from(await fallbackRes.arrayBuffer()), badBytes);
});

const makePcmWav = (file, { rate = 8000, channels = 2, bits = 16, tag = 1, seconds = 10 } = {}) => {
  const frames = Math.round(rate * seconds);
  const bytesPerSample = bits / 8;
  const blockAlign = channels * bytesPerSample;
  const data = Buffer.alloc(frames * blockAlign);
  for (let f = 0; f < frames; f++) {
    for (let ch = 0; ch < channels; ch++) {
      const off = f * blockAlign + ch * bytesPerSample;
      if (tag === 3 && bits === 32) {
        data.writeFloatLE(((f % 200) - 100) / 100 * (ch === 0 ? 1 : -0.5), off);
      } else if (bits === 16) {
        const val = ((f * 37 + ch * 1000) % 30000) - 15000;
        data.writeInt16LE(val, off);
      } else if (bits === 24) {
        const val = ((f * 997 + ch * 50000) % 4_000_000) - 2_000_000;
        data.writeIntLE(val, off, 3);
      }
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
  h.writeUInt32LE(rate * blockAlign, 28);
  h.writeUInt16LE(blockAlign, 32);
  h.writeUInt16LE(bits, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  writeFileSync(file, Buffer.concat([h, data]));
  return data;
};

test("wavSlice extracts bit-identical sample-aligned PCM and IEEE float WAV ranges and falls back cleanly", async (t) => {
  const work = mkdtempSync(join(tmpdir(), "studio-wav-slice-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));

  const pcm16File = join(work, "stereo16.wav");
  const pcm16Data = makePcmWav(pcm16File, { rate: 8000, channels: 2, bits: 16, tag: 1, seconds: 10 });
  const s16 = await wavSlice(pcm16File, 2.50006, 1.5);
  assert.ok(s16);
  assert.equal(s16.startFrame, Math.floor(2.50006 * 8000));
  assert.equal(s16.startSec, s16.startFrame / 8000);
  assert.equal(s16.totalSec, 10);
  const sliced16Path = join(work, "out16.wav");
  writeFileSync(sliced16Path, s16.body);
  const info16 = wavInfo(sliced16Path);
  assert.equal(info16.rate, 8000);
  assert.equal(info16.channels, 2);
  assert.equal(info16.bits, 16);
  assert.equal(info16.tag, 1);
  assert.deepEqual(
    s16.body.subarray(44),
    pcm16Data.subarray(s16.startFrame * 4, s16.endFrame * 4),
  );

  const float32File = join(work, "float32.wav");
  const float32Data = makePcmWav(float32File, { rate: 8000, channels: 2, bits: 32, tag: 3, seconds: 10 });
  const sF32 = await wavSlice(float32File, 3, 2);
  assert.ok(sF32);
  assert.equal(sF32.startSec, 3);
  assert.deepEqual(
    sF32.body.subarray(44),
    float32Data.subarray(sF32.startFrame * 8, sF32.endFrame * 8),
  );
  const slicedF32Path = join(work, "out32.wav");
  writeFileSync(slicedF32Path, sF32.body);
  const infoF32 = wavInfo(slicedF32Path);
  assert.equal(infoF32.tag, 3);
  assert.equal(infoF32.bits, 32);

  const pcm24File = join(work, "pcm24.wav");
  const pcm24Data = makePcmWav(pcm24File, { rate: 8000, channels: 2, bits: 24, tag: 1, seconds: 10 });
  const s24 = await wavSlice(pcm24File, 1.25, 1.0);
  assert.ok(s24);
  assert.deepEqual(
    s24.body.subarray(44),
    pcm24Data.subarray(s24.startFrame * 6, s24.endFrame * 6),
  );

  assert.equal(await wavSlice(pcm16File, 0, 9), null);
  assert.equal(await wavSlice(pcm16File, 12, 1), null);

  const oggFile = join(work, "non-wav.ogg");
  writeFileSync(oggFile, Buffer.from("OggS\0\x02not-a-wav"));
  assert.equal(await wavSlice(oggFile, 0, 1), null);
});

test("local film peaks persist across restarts in .studio/peaks-cache.json and invalidate on size or mtime change", async (t) => {
  const project = mkdtempSync(join(tmpdir(), "studio-peaks-persist-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  mkdirSync(join(project, "sound/sfx"), { recursive: true });
  const wavFile = join(project, "sound/sfx/tone.wav");
  wav(wavFile, 8000);
  writeFileSync(join(project, "audio.json"), JSON.stringify({ beds: [], sfx: [] }));

  const first = openSound(project, {
    soundTimeline: "audio.json",
    sfx: "sound/sfx",
    soundVault: false,
  });
  const expectedFirst = wavPeaks(wavFile);
  const asyncFirst = await audioPeaksAsync(wavFile);
  assert.deepEqual(asyncFirst, expectedFirst);

  const batch = await first.peaksBatchAsync(["tone"]);
  assert.deepEqual(batch.tone, expectedFirst);
  const cacheFile = join(project, ".studio/peaks-cache.json");
  assert.equal(existsSync(cacheFile), true);

  const second = openSound(project, {
    soundTimeline: "audio.json",
    sfx: "sound/sfx",
    soundVault: false,
  });
  const fromRestart = await second.peaksAsync("tone");
  assert.deepEqual(fromRestart, expectedFirst);

  makePcmWav(wavFile, { rate: 8000, channels: 1, bits: 16, tag: 1, seconds: 3 });
  const expectedUpdated = wavPeaks(wavFile);
  assert.notDeepEqual(expectedUpdated, expectedFirst);

  const third = openSound(project, {
    soundTimeline: "audio.json",
    sfx: "sound/sfx",
    soundVault: false,
  });
  const afterEdit = await third.peaksAsync("tone");
  assert.deepEqual(afterEdit, expectedUpdated);
});

test("openSound.usedLibrary matches filtered full library with exact parity without building full vault items", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "studio-used-lib-parity-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  writeFileSync(join(repo, "vault.json"), JSON.stringify({ root: "./vault" }));
  mkdirSync(join(repo, "vault/sound/bgm/calm"), { recursive: true });
  mkdirSync(join(repo, "vault/sound/sfx/hits"), { recursive: true });
  mkdirSync(join(repo, "vault/sound/sfx/misc"), { recursive: true });
  wav(join(repo, "vault/sound/bgm/calm/bgm-used.wav"), 8000);
  wav(join(repo, "vault/sound/sfx/hits/hit-1.wav"), 8000);
  wav(join(repo, "vault/sound/sfx/hits/hit-2.wav"), 8000);
  wav(join(repo, "vault/sound/sfx/hits/sweet-whoosh.wav"), 8000);
  wav(join(repo, "vault/sound/sfx/misc/unused-a.wav"), 8000);
  wav(join(repo, "vault/sound/sfx/misc/unused-b.wav"), 8000);
  writeFileSync(
    join(repo, "vault/sound/SOURCES.json"),
    JSON.stringify({
      "bgm-used": { title: "Used BGM", source: "incompetech", kind: "bgm", origin: "real" },
      "hit-1": { title: "Hit 1", source: "mixkit", kind: "sfx", family: "hit-fam", variant: 1 },
      "hit-2": { title: "Hit 2", source: "mixkit", kind: "sfx", family: "hit-fam", variant: 2 },
      "sweet-whoosh": { title: "Whoosh", source: "earshot", kind: "sfx", role: "whoosh" },
      "unused-a": { title: "Unused A", source: "mixkit", kind: "sfx" },
      "unused-b": { title: "Unused B", source: "mixkit", kind: "sfx" },
    }),
  );

  const film = join(repo, "films/demo");
  mkdirSync(join(film, "sound/sfx"), { recursive: true });
  wav(join(film, "sound/sfx/local-only.wav"), 8000);
  const timelineData = {
    beds: [{ name: "bgm-used", from: 0, to: 1, gain: 0 }],
    sfx: [{ name: "hit-1", at: 0.5, gain: 0 }],
  };
  writeFileSync(join(film, "audio.json"), JSON.stringify(timelineData));

  const cold = openSound(film, { soundTimeline: "audio.json", sfx: "sound/sfx" });
  const usedCold = cold.usedLibrary(timelineData);
  const full = cold.library();
  const names = new Set(["bgm-used", "hit-1"]);
  const families = new Set(full.filter((x) => names.has(x.name) && x.family).map((x) => x.family));
  const expected = full.filter(
    (item) =>
      names.has(item.name) ||
      (item.family && families.has(item.family)) ||
      !item.source ||
      item.source === "film" ||
      Boolean(item.role),
  );
  assert.deepEqual(usedCold, expected);
  assert.deepEqual(
    usedCold.map((x) => x.name),
    ["bgm-used", "hit-1", "hit-2", "local-only", "sweet-whoosh"],
  );
});

test("openSound.usedLibrary resolves vault sounds nested deeper than two directories on cold startup", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "studio-deep-vault-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  writeFileSync(join(repo, "vault.json"), JSON.stringify({ root: "./vault" }));
  mkdirSync(join(repo, "vault/sound/sfx/doors/wood"), { recursive: true });
  wav(join(repo, "vault/sound/sfx/doors/wood/deep-creak.wav"), 8000);
  writeFileSync(
    join(repo, "vault/sound/SOURCES.json"),
    JSON.stringify({
      "deep-creak": { title: "Deep Creak", source: "mixkit", kind: "sfx" },
    }),
  );

  const film = join(repo, "films/demo");
  mkdirSync(join(film, "sound/sfx"), { recursive: true });
  const timelineData = {
    beds: [],
    sfx: [{ name: "deep-creak", at: 0, gain: 0 }],
  };
  writeFileSync(join(film, "audio.json"), JSON.stringify(timelineData));

  const cold = openSound(film, { soundTimeline: "audio.json", sfx: "sound/sfx" });
  const used = cold.usedLibrary(timelineData);
  const full = cold.library();
  assert.deepEqual(used, full);
  assert.equal(used.length, 1);
  assert.equal(used[0].name, "deep-creak");
  assert.equal(used[0].category, "doors/wood");
});

test("vault PEAKS.json indexing stays outside vault dir, invalidates on update, and recovers from corrupt sqlite cache", async (t) => {
  const repo = mkdtempSync(join(tmpdir(), "studio-peaks-sqlite-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  writeFileSync(join(repo, "vault.json"), JSON.stringify({ root: "./vault" }));
  mkdirSync(join(repo, "vault/sound/sfx/hits"), { recursive: true });
  wav(join(repo, "vault/sound/sfx/hits/boom.wav"), 8000);
  writeFileSync(
    join(repo, "vault/sound/SOURCES.json"),
    JSON.stringify({
      boom: { title: "Boom", source: "mixkit", kind: "sfx", seconds: 1.75 },
    }),
  );
  const peaksFile = join(repo, "vault/sound/PEAKS.json");
  writeFileSync(
    peaksFile,
    "\uFEFF" +
      JSON.stringify({
        boom: { seconds: 1.75, step: 0.02, peaks: [0.1, 0.9, 0.4] },
      }),
  );

  const film = join(repo, "films/demo");
  mkdirSync(join(film, "sound/sfx"), { recursive: true });
  const timelineData = { beds: [], sfx: [{ name: "boom", at: 0, gain: 0 }] };
  writeFileSync(join(film, "audio.json"), JSON.stringify(timelineData));

  const s1 = openSound(film, { soundTimeline: "audio.json", sfx: "sound/sfx" });
  const batch1 = await s1.peaksBatchAsync(["boom"]);
  assert.deepEqual(batch1.boom, { step: 0.02, peaks: [0.1, 0.9, 0.4] });
  assert.equal(s1.usedLibrary(timelineData).find((x) => x.name === "boom").seconds, 1.75);

  const { readdirSync } = await import("node:fs");
  const vaultFiles = readdirSync(join(repo, "vault/sound"));
  assert.equal(
    vaultFiles.some((f) => f.endsWith(".sqlite") || f.endsWith(".sqlite-wal")),
    false,
  );

  const cacheDir = join(film, ".studio/vault-cache");
  assert.equal(existsSync(cacheDir), true);
  const sqliteFiles = readdirSync(cacheDir).filter((f) => f.endsWith(".sqlite"));
  assert.ok(sqliteFiles.length >= 1);

  writeFileSync(join(cacheDir, sqliteFiles[0]), "not-a-valid-sqlite-database");
  const s2 = openSound(film, { soundTimeline: "audio.json", sfx: "sound/sfx" });
  assert.deepEqual(await s2.peaksAsync("boom"), { step: 0.02, peaks: [0.1, 0.9, 0.4] });

  writeFileSync(
    peaksFile,
    JSON.stringify({
      boom: { seconds: 1.75, step: 0.02, peaks: [0.2, 0.8, 0.6, 0.1] },
    }),
  );
  assert.deepEqual(await s2.peaksAsync("boom"), { step: 0.02, peaks: [0.2, 0.8, 0.6, 0.1] });
});

test("renderAudio supports 16-bit PCM preview output while keeping 32-bit float default and distinct disk cache entries", async (t) => {
  const work = mkdtempSync(join(tmpdir(), "studio-process-bits16-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const source = join(work, "source.wav");
  const kept = join(work, "kept");
  const made = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "aevalsrc=0.35*sin(2*PI*440*t)|0.35*sin(2*PI*660*t):s=48000:d=2",
      "-c:a",
      "pcm_f32le",
      source,
    ],
    { encoding: "utf8", timeout: 15000 },
  );
  assert.equal(made.status, 0, made.stderr);

  const settings = { start: 0, duration: 2, loop: false, rate: 1, dialogue: true };
  const wav32 = await renderAudio(source, settings, "python", { kept });
  const wav16 = await renderAudio(source, settings, "python", { bits: 16, kept });

  const f32Path = join(work, "out32.wav");
  const f16Path = join(work, "out16.wav");
  writeFileSync(f32Path, wav32);
  writeFileSync(f16Path, wav16);
  const info32 = wavInfo(f32Path);
  const info16 = wavInfo(f16Path);
  assert.equal(info32.tag, 3);
  assert.equal(info32.bits, 32);
  assert.equal(info16.tag, 1);
  assert.equal(info16.bits, 16);
  assert.ok(wav16.length < wav32.length * 0.55);

  const cached16 = await renderAudio(source, settings, "no-such-python", { bits: 16, kept });
  assert.deepEqual(cached16, wav16);
  const cached32 = await renderAudio(source, settings, "no-such-python", { kept });
  assert.deepEqual(cached32, wav32);

  const stretched16 = await renderAudio(
    source,
    { start: 0, duration: 1, loop: false, rate: 1.25 },
    "python",
    { bits: 16, kept },
  );
  const stretchedPath = join(work, "stretched16.wav");
  writeFileSync(stretchedPath, stretched16);
  const stretchedInfo = wavInfo(stretchedPath);
  assert.equal(stretchedInfo.tag, 1);
  assert.equal(stretchedInfo.bits, 16);
});

test("openSound.usedLibrary preserves later-vault precedence for duplicate family stems across vaults", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "studio-vault-family-precedence-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  writeFileSync(join(repo, "vault.json"), JSON.stringify({ root: "./vault" }));
  mkdirSync(join(repo, "vault/mc-sound/mc/hits"), { recursive: true });
  mkdirSync(join(repo, "vault/sound/sfx/custom"), { recursive: true });

  makePcmWav(join(repo, "vault/mc-sound/mc/hits/anchor-mc.wav"), {
    rate: 8000,
    channels: 1,
    bits: 16,
    seconds: 1,
  });
  makePcmWav(join(repo, "vault/mc-sound/mc/hits/dup-from-mc.wav"), {
    rate: 8000,
    channels: 1,
    bits: 16,
    seconds: 1,
  });
  makePcmWav(join(repo, "vault/sound/sfx/custom/dup-from-mc.wav"), {
    rate: 8000,
    channels: 1,
    bits: 16,
    seconds: 3,
  });
  makePcmWav(join(repo, "vault/mc-sound/mc/hits/dup-from-sound.wav"), {
    rate: 8000,
    channels: 1,
    bits: 16,
    seconds: 1,
  });
  makePcmWav(join(repo, "vault/sound/sfx/custom/anchor-sound.wav"), {
    rate: 8000,
    channels: 1,
    bits: 16,
    seconds: 2,
  });
  makePcmWav(join(repo, "vault/sound/sfx/custom/dup-from-sound.wav"), {
    rate: 8000,
    channels: 1,
    bits: 16,
    seconds: 4,
  });

  writeFileSync(
    join(repo, "vault/mc-sound/SOURCES.json"),
    JSON.stringify({
      "anchor-mc": { title: "Anchor MC", source: "minecraft", family: "fam-mc" },
      "dup-from-mc": { title: "Dup From MC", source: "minecraft", family: "fam-mc" },
    }),
  );
  writeFileSync(
    join(repo, "vault/sound/SOURCES.json"),
    JSON.stringify({
      "anchor-sound": { title: "Anchor Sound", source: "mixkit", family: "fam-sound" },
      "dup-from-sound": { title: "Dup From Sound", source: "mixkit", family: "fam-sound" },
    }),
  );

  const film = join(repo, "films/demo");
  mkdirSync(join(film, "sound/sfx"), { recursive: true });
  const timelineData = {
    beds: [],
    sfx: [
      { name: "anchor-mc", at: 0, gain: 0 },
      { name: "anchor-sound", at: 1, gain: 0 },
    ],
  };
  writeFileSync(join(film, "audio.json"), JSON.stringify(timelineData));

  const cold = openSound(film, { soundTimeline: "audio.json", sfx: "sound/sfx" });
  const used = cold.usedLibrary(timelineData);
  const full = cold.library();
  assert.deepEqual(used, full);

  const byName = Object.fromEntries(used.map((x) => [x.name, x]));
  assert.equal(byName["dup-from-mc"].category, "custom");
  assert.equal(byName["dup-from-mc"].seconds, 3);
  assert.equal(byName["dup-from-sound"].category, "custom");
  assert.equal(byName["dup-from-sound"].seconds, 4);
});
