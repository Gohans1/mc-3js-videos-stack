import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

import { bloodProgram } from "../src/blood-program.mjs";
import { SoundTimeline } from "../src/contract.ts";
import {
  BUILTIN_AUDIO_PRESETS,
  registerR2AudioExtrasCommands,
} from "../src/film-engine/r2-audio-extras.mjs";
import { CommandRegistry, createEngineContext } from "../src/film-engine/registry.mjs";

const tmpDir = mkdtempSync(join(tmpdir(), "studio-r2-audio-extras-"));
after(() => rmSync(tmpDir, { recursive: true, force: true }));

const writeWavFile = (filePath, channels, sampleRate = 48_000) => {
  mkdirSync(dirname(filePath), { recursive: true });
  const nCh = channels.length;
  const frames = channels[0].length;
  const bytesPerSample = 2;
  const dataLen = frames * nCh * bytesPerSample;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataLen, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(nCh, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * nCh * bytesPerSample, 28);
  header.writeUInt16LE(nCh * bytesPerSample, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataLen, 40);

  const payload = Buffer.alloc(dataLen);
  for (let f = 0; f < frames; f++) {
    for (let ch = 0; ch < nCh; ch++) {
      const s = Math.max(-1, Math.min(1, channels[ch][f]));
      payload.writeInt16LE(Math.round(s * 32767), (f * nCh + ch) * 2);
    }
  }
  writeFileSync(filePath, Buffer.concat([header, payload]));
};

const synthSine = (durationSec, freqHz, amp, sampleRate = 48_000) => {
  const n = Math.round(durationSec * sampleRate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
};

const setupProject = (name, audioDoc) => {
  const dir = join(tmpDir, name);
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name,
      "live-studio": {
        soundTimeline: "src/timeline/audio.json",
        sfx: "sound/sfx",
      },
    }),
  );
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 8, voice: { lines: [], warp: [] } }));
  writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify(audioDoc, null, 2));
  return dir;
};

const makeRegistry = () => {
  const reg = new CommandRegistry();
  registerR2AudioExtrasCommands(reg);
  return reg;
};

test("every built-in audio.essential filter plays in the mix and matches SoundTimeline", () => {
  const dir = setupProject("presets", { beds: [], sfx: [] });
  writeWavFile(join(dir, "sound/sfx/tone.wav"), [synthSine(1, 1000, 0.25)]);
  const measure = (filters) =>
    spawnSync(bloodProgram("sound"), ["mix", "--measure", "sfx", "0"], {
      cwd: dir,
      encoding: "utf8",
      input: JSON.stringify({ beds: [], sfx: [{ at: 0, name: "tone", gain: 0, filters }] }),
      timeout: 30000,
    });
  assert.equal(measure(["amovie=other.wav"]).status, 1, "a filter that opens a file is refused");

  const expectedPresets = [
    "dialogue.podcast",
    "dialogue.clean",
    "dialogue.broadcast",
    "sfx.punch",
    "sfx.sub-tight",
    "bgm.warm-bed",
    "ambience.wide",
  ];
  for (const name of expectedPresets) {
    const preset = BUILTIN_AUDIO_PRESETS[name];
    assert.ok(preset, `Built-in preset "${name}" must exist`);
    assert.ok(preset.filters.length > 0, `Preset "${name}" must have filters`);
    const measured = measure(preset.filters);
    assert.equal(measured.status, 0, `Preset "${name}" in the mix: ${measured.stderr}`);
    const parsed = SoundTimeline.safeParse({
      beds: [],
      sfx: [{ at: 0, name: "tone", gain: 0, filters: preset.filters }],
      tracks: [{ id: "t1", name: "Voice", filters: preset.filters }],
    });
    assert.equal(parsed.success, true, `Preset "${name}" must pass SoundTimeline contract`);
  }
});

test("audio.peak measures dBFS, dBTP, integrated/short-term LUFS, LRA, and timecode spans", async () => {
  const dir = setupProject("peak-proj", {
    beds: [{ id: "bed-1", name: "pad_half", from: 0, to: 4, gain: -3, fadeIn: 0, fadeOut: 0, track: "t1" }],
    sfx: [{ id: "sfx-1", name: "ping_quarter", at: 1, length: 2, gain: 0, track: "t2" }],
    tracks: [
      { id: "t1", name: "Music", role: "bgm", gain: -2 },
      { id: "t2", name: "FX", role: "custom", gain: 0 },
    ],
  });
  const half = synthSine(4, 440, 0.5);
  const quarter = synthSine(2, 880, 0.25);
  writeWavFile(join(dir, "sound/sfx/pad_half.wav"), [half, half]);
  writeWavFile(join(dir, "sound/sfx/ping_quarter.wav"), [quarter, quarter]);

  const reg = makeRegistry();
  const ctx = await createEngineContext({ projectDir: dir, offline: true });

  const one = await reg.execute("audio.peak", { id: "bed-1", fast: true }, ctx);
  assert.equal(one.ok, true);
  assert.equal(one.result.clips.length, 1);
  const c0 = one.result.clips[0];
  assert.ok(Math.abs(c0.peakDbfs - -6.02) < 0.15, `expected ~-6.02 dBFS, got ${c0.peakDbfs}`);
  assert.ok(Math.abs(c0.effectivePeakDbfs - -11.02) < 0.2, `expected ~-11.02 dBFS with -5dB gain`);
  assert.ok(Number.isFinite(c0.truePeakDbtp));
  assert.ok(Number.isFinite(c0.integratedLufs));
  assert.ok(Number.isFinite(c0.shortTermLufs));
  assert.ok(Number.isFinite(c0.lra));

  const span = await reg.execute("audio.peak", { from: "0:01", to: "0:03", fast: true }, ctx);
  assert.equal(span.ok, true);
  assert.equal(span.result.clips.length, 2);

  await assert.rejects(() => reg.execute("audio.peak", { from: 1 }, ctx), /both "from" and "to"/i);
});

test("audio.gain normalizeMax preserves exact relative ratios and honors dryRun", async () => {
  const dir = setupProject("gain-proj", {
    beds: [
      {
        id: "bed-a",
        name: "loud",
        from: 0,
        to: 2,
        gain: 0,
        gainKeys: [{ t: 0, gain: 0 }, { t: 1, gain: -4 }],
        fadeIn: 0,
        fadeOut: 0,
        customTag: "keep-me",
      },
      { id: "bed-b", name: "quiet", from: 2, to: 4, gain: -6, fadeIn: 0, fadeOut: 0 },
    ],
    sfx: [],
  });
  const loudSig = synthSine(2, 440, 0.5);
  const quietSig = synthSine(2, 440, 0.25);
  writeWavFile(join(dir, "sound/sfx/loud.wav"), [loudSig, loudSig]);
  writeWavFile(join(dir, "sound/sfx/quiet.wav"), [quietSig, quietSig]);

  const reg = makeRegistry();
  const dryCtx = await createEngineContext({ projectDir: dir, offline: true, dryRun: true });
  const beforeDisk = readFileSync(join(dir, "src/timeline/audio.json"), "utf8");
  const dryRes = await reg.execute(
    "audio.gain",
    { targets: ["bed-a", "bed-b"], mode: "normalizeMax", targetDb: -3 },
    dryCtx,
  );
  assert.equal(dryRes.ok, true);
  assert.equal(dryRes.result.dryRun, true);
  assert.equal(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"), beforeDisk);

  const ctx = await createEngineContext({ projectDir: dir, offline: true });
  const res = await reg.execute(
    "audio.gain",
    { targets: ["bed-a", "bed-b"], mode: "normalizeMax", targetDb: -3 },
    ctx,
  );
  assert.equal(res.ok, true);
  assert.equal(res.result.updates.length, 2);
  const [uA, uB] = res.result.updates;
  assert.equal(uA.delta, uB.delta);
  const saved = JSON.parse(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"));
  assert.equal(saved.beds[0].customTag, "keep-me");
  const relDiffBefore = 0 - -6;
  const relDiffAfter = saved.beds[0].gain - saved.beds[1].gain;
  assert.ok(Math.abs(relDiffAfter - relDiffBefore) < 0.01);
  assert.ok(Math.abs(saved.beds[0].gainKeys[1].gain - (-4 + uA.delta)) < 0.02);

  const normAll = await reg.execute(
    "audio.gain",
    { targets: ["bed-a", "bed-b"], mode: "normalizeAll", targetDb: -2, ceilingDb: -4 },
    ctx,
  );
  assert.equal(normAll.ok, true);
  for (const u of normAll.result.updates) {
    assert.ok(u.predictedPeakDb <= -3.95);
  }

  const setRes = await reg.execute("audio.gain", { id: "bed-b", mode: "set", db: -10 }, ctx);
  assert.equal(setRes.ok, true);
  assert.equal(setRes.result.updates[0].newGain, -10);

  const adjRes = await reg.execute("audio.gain", { id: "bed-b", mode: "adjust", db: 2 }, ctx);
  assert.equal(adjRes.ok, true);
  assert.equal(adjRes.result.updates[0].newGain, -8);
});

test("audio.mix.normalize converges audio.json lufs and drive within 3 passes", async () => {
  const dir = setupProject("mix-norm-proj", {
    lufs: -20,
    drive: 0,
    beds: [{ id: "b1", name: "hot_pad", from: 0, to: 3, gain: 6, fadeIn: 0, fadeOut: 0 }],
    sfx: [],
  });
  const sig = synthSine(3, 220, 0.7);
  writeWavFile(join(dir, "sound/sfx/hot_pad.wav"), [sig, sig]);

  const reg = makeRegistry();
  const dryCtx = await createEngineContext({ projectDir: dir, offline: true, dryRun: true });
  const beforeDisk = readFileSync(join(dir, "src/timeline/audio.json"), "utf8");
  const dryRes = await reg.execute("audio.mix.normalize", { targetLufs: -14, ceilingDbtp: -1.5, maxPasses: 3 }, dryCtx);
  assert.equal(dryRes.ok, true);
  assert.equal(dryRes.result.dryRun, true);
  assert.equal(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"), beforeDisk);

  const ctx = await createEngineContext({ projectDir: dir, offline: true });
  const res = await reg.execute("audio.mix.normalize", { targetLufs: -14, ceilingDbtp: -1.5, maxPasses: 3 }, ctx);
  assert.equal(res.ok, true);
  assert.equal(res.result.lufs, -14);
  assert.ok(res.result.passes >= 1 && res.result.passes <= 3);
  assert.ok(Number.isFinite(res.result.drive));
  const saved = JSON.parse(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"));
  assert.equal(saved.lufs, -14);
  assert.equal(saved.drive, res.result.drive);
});

test("audio.essential presets/apply/save/delete validates filters and honors dryRun", async () => {
  const dir = setupProject("essential-proj", {
    beds: [{ id: "b1", name: "pad", from: 0, to: 4, gain: -6, fadeIn: 0, fadeOut: 0, customField: 42 }],
    sfx: [],
    tracks: [{ id: "t1", name: "Dialogue", role: "voice", filters: ["volume=0dB"] }],
  });
  const reg = makeRegistry();
  const ctx = await createEngineContext({ projectDir: dir, offline: true });

  const listRes = await reg.execute("audio.essential.presets", {}, ctx);
  assert.equal(listRes.ok, true);
  assert.ok(listRes.result.count >= 7);

  const applyTrack = await reg.execute(
    "audio.essential.apply",
    { target: "track", id: "t1", preset: "dialogue.podcast", mode: "append" },
    ctx,
  );
  assert.equal(applyTrack.ok, true);
  assert.equal(applyTrack.result.filters[0], "volume=0dB");
  assert.ok(applyTrack.result.filters.length === 1 + BUILTIN_AUDIO_PRESETS["dialogue.podcast"].filters.length);

  const applyClip = await reg.execute(
    "audio.essential.apply",
    { target: "clip", id: "b1", preset: "bgm.warm-bed", mode: "replace" },
    ctx,
  );
  assert.equal(applyClip.ok, true);
  const savedAudio = JSON.parse(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"));
  assert.equal(savedAudio.beds[0].customField, 42);
  assert.deepEqual(savedAudio.beds[0].filters, BUILTIN_AUDIO_PRESETS["bgm.warm-bed"].filters);

  await assert.rejects(
    () =>
      reg.execute(
        "audio.essential.save",
        { name: "bad_chain", role: "dialogue", filters: ["highpass=f=80,volume=1"] },
        ctx,
      ),
    /Unsafe or unsupported ffmpeg audio filter/i,
  );

  const dryCtx = await createEngineContext({ projectDir: dir, offline: true, dryRun: true });
  const drySave = await reg.execute(
    "audio.essential.save",
    { name: "custom.voice", role: "dialogue", filters: ["highpass=f=95", "deesser=i=0.3"] },
    dryCtx,
  );
  assert.equal(drySave.ok, true);
  assert.equal(existsSync(join(dir, ".studio/audio-presets.json")), false);

  const saveRes = await reg.execute(
    "audio.essential.save",
    { name: "custom.voice", role: "dialogue", filters: ["highpass=f=95", "deesser=i=0.3"], description: "Crisp" },
    ctx,
  );
  assert.equal(saveRes.ok, true);
  assert.equal(existsSync(join(dir, ".studio/audio-presets.json")), true);

  const listAfterSave = await reg.execute("audio.essential.presets", { role: "dialogue" }, ctx);
  assert.ok(listAfterSave.result.presets.some((p) => p.name === "custom.voice" && p.source === "custom"));

  const dryDel = await reg.execute("audio.essential.delete", { name: "custom.voice" }, dryCtx);
  assert.equal(dryDel.ok, true);
  const afterDryDel = JSON.parse(readFileSync(join(dir, ".studio/audio-presets.json"), "utf8"));
  assert.ok(afterDryDel["custom.voice"]);

  const delRes = await reg.execute("audio.essential.delete", { name: "custom.voice" }, ctx);
  assert.equal(delRes.ok, true);
  const afterDel = JSON.parse(readFileSync(join(dir, ".studio/audio-presets.json"), "utf8"));
  assert.equal(afterDel["custom.voice"], undefined);
});

test("r2-audio-extras rejects FORBIDDEN_KEYS and NaN/Infinity", async () => {
  const dir = setupProject("sec-audio-proj", { beds: [], sfx: [] });
  const reg = makeRegistry();
  const ctx = await createEngineContext({ projectDir: dir, offline: true });

  const badProto = JSON.parse('{"__proto__":{"polluted":true},"id":"x"}');
  await assert.rejects(() => reg.execute("audio.peak", badProto, ctx), /Forbidden/i);
  await assert.rejects(
    () => reg.execute("audio.essential.save", { name: "__proto__", filters: ["highpass=f=80"] }, ctx),
    /Invalid preset name/i,
  );
  await assert.rejects(
    () => reg.execute("audio.essential.save", { name: "constructor", filters: ["highpass=f=80"] }, ctx),
    /Invalid preset name/i,
  );
  await assert.rejects(
    () => reg.execute("audio.essential.save", { name: "..", filters: ["highpass=f=80"] }, ctx),
    /Invalid preset name/i,
  );
  await assert.rejects(
    () => reg.execute("audio.gain", { id: "x", mode: "set", db: Number.NaN }, ctx),
    /expects number|Non-finite/i,
  );
  await assert.rejects(
    () => reg.execute("audio.mix.normalize", { targetLufs: Number.POSITIVE_INFINITY }, ctx),
    /expects number|Non-finite/i,
  );
});

test("un-lengthed sfx clips measure full duration beyond 1s and --dry-run --diff stages diffs with zero disk writes", async () => {
  const dir = setupProject("unlengthed-sfx-proj", {
    beds: [],
    sfx: [{ id: "sfx-late", name: "late_riser", at: 0, gain: 0 }],
  });
  const sr = 48_000;
  const silent = new Float32Array(Math.round(1.5 * sr));
  const tone = synthSine(1.5, 440, 0.5, sr);
  const combined = new Float32Array(silent.length + tone.length);
  combined.set(silent, 0);
  combined.set(tone, silent.length);
  writeWavFile(join(dir, "sound/sfx/late_riser.wav"), [combined, combined], sr);

  const reg = makeRegistry();
  const ctx = await createEngineContext({ projectDir: dir, offline: true });

  const peakRes = await reg.execute("audio.peak", { id: "sfx-late", fast: true }, ctx);
  assert.equal(peakRes.ok, true);
  assert.equal(peakRes.result.clips.length, 1);
  assert.ok(peakRes.result.clips[0].to > 2.9, `expected full 3s clip, got to=${peakRes.result.clips[0].to}`);
  assert.ok(Math.abs(peakRes.result.clips[0].peakDbfs - -6.02) < 0.2);

  const diffCtx = await createEngineContext({ projectDir: dir, offline: true, dryRun: true, wantDiff: true });
  const beforeDisk = readFileSync(join(dir, "src/timeline/audio.json"), "utf8");
  const normDry = await reg.execute(
    "audio.gain",
    { targets: ["sfx-late"], mode: "normalizeMax", targetDb: -3 },
    diffCtx,
  );
  assert.equal(normDry.ok, true);
  assert.equal(normDry.dryRun, true);
  assert.deepEqual(normDry.changed, ["sound"]);
  assert.ok(normDry.diff?.sound?.changed, "expected non-empty --dry-run --diff output");
  assert.equal(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"), beforeDisk);

  const normReal = await reg.execute(
    "audio.gain",
    { targets: ["sfx-late"], mode: "normalizeMax", targetDb: -3 },
    ctx,
  );
  assert.equal(normReal.ok, true);
  assert.ok(normReal.result.updates[0].newGain > 2.5);
});
