import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { SoundTimeline } from "../src/contract.ts";
import {
  detectVoiceActivityEnvelope,
  findAudioSyncOffset,
  findAudioSyncOffsetFromPcm,
  measureLoudnessFromPcm,
  measureLoudnessLufs,
  planBeatRemix,
  readWavPcm,
  thinKeyframes,
} from "../src/film-engine/audio-dsp.mjs";
import { CommandRegistry, createEngineContext, runBatch } from "../src/film-engine/registry.mjs";
import { registerAudioCommands } from "../src/film-engine/audio.mjs";

const tmpDir = mkdtempSync(join(tmpdir(), "studio-audio-dsp-"));
after(() => rmSync(tmpDir, { recursive: true, force: true }));

const writeWavFile = (filePath, channels, sampleRate, bits = 16, floatFmt = false, extraChunk = false) => {
  const nCh = channels.length;
  const frames = channels[0].length;
  const bytesPerSample = bits / 8;
  const dataLen = frames * nCh * bytesPerSample;
  const junk = extraChunk ? Buffer.from("JUNK\x04\x00\x00\x00abcd") : Buffer.alloc(0);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + junk.length + dataLen, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(floatFmt ? 3 : 1, 20);
  header.writeUInt16LE(nCh, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * nCh * bytesPerSample, 28);
  header.writeUInt16LE(nCh * bytesPerSample, 32);
  header.writeUInt16LE(bits, 34);

  const dataHeader = Buffer.alloc(8);
  dataHeader.write("data", 0);
  dataHeader.writeUInt32LE(dataLen, 4);

  const payload = Buffer.alloc(dataLen);
  for (let f = 0; f < frames; f++) {
    for (let ch = 0; ch < nCh; ch++) {
      const s = Math.max(-1, Math.min(1, channels[ch][f]));
      const off = (f * nCh + ch) * bytesPerSample;
      if (floatFmt && bits === 32) {
        payload.writeFloatLE(s, off);
      } else if (bits === 8) {
        payload.writeUInt8(Math.round(s * 127 + 128), off);
      } else if (bits === 16) {
        payload.writeInt16LE(Math.round(s * 32767), off);
      } else if (bits === 24) {
        payload.writeIntLE(Math.round(s * 8388607), off, 3);
      } else {
        payload.writeInt32LE(Math.round(s * 2147483647), off);
      }
    }
  }
  writeFileSync(
    filePath,
    Buffer.concat([header.subarray(0, 36), junk, dataHeader, payload]),
  );
};

const synthBeatTrack = (sampleRate, bpm, bars) => {
  const beatSamples = (sampleRate * 60) / bpm;
  const total = Math.round(bars * 4 * beatSamples);
  const out = new Float32Array(total);
  const chords = [
    [261.63, 329.63, 392.0],
    [220.0, 261.63, 329.63],
    [174.61, 220.0, 261.63],
    [196.0, 246.94, 293.66],
  ];
  for (let bar = 0; bar < bars; bar++) {
    const chord = chords[bar % chords.length];
    const barStart = Math.round(bar * 4 * beatSamples);
    const barEnd = Math.min(total, Math.round((bar + 1) * 4 * beatSamples));
    for (let i = barStart; i < barEnd; i++) {
      const t = i / sampleRate;
      let pad = 0;
      for (const f of chord) pad += 0.08 * Math.sin(2 * Math.PI * f * t);
      out[i] += pad;
    }
    for (let b = 0; b < 4; b++) {
      const hitAt = Math.round((bar * 4 + b) * beatSamples);
      const hitLen = Math.min(total - hitAt, Math.round(0.08 * sampleRate));
      for (let k = 0; k < hitLen; k++) {
        const dt = k / sampleRate;
        const kick = 0.75 * Math.sin(2 * Math.PI * (b === 0 ? 110 : 180) * dt) * Math.exp(-dt * 45);
        out[hitAt + k] += kick;
      }
    }
  }
  return out;
};

const createMockTimelineClient = (initialDocs = {}) => {
  const store = new Map();
  let ver = 1;
  for (const [k, v] of Object.entries(initialDocs)) {
    store.set(k, { version: `v${ver++}`, data: structuredClone(v) });
  }
  return {
    mode: "offline",
    async read(doc) {
      const cur = store.get(doc);
      if (!cur) return { version: "missing", data: null, exists: false, protected: [], notices: [], humanDraftActive: false };
      return {
        version: cur.version,
        data: structuredClone(cur.data),
        exists: true,
        protected: [],
        notices: [],
        humanDraftActive: false,
      };
    },
    async write(doc, base, data) {
      const cur = store.get(doc);
      if (cur && base !== null && base !== cur.version) {
        throw new Error(`Version conflict for ${doc}: ${base} !== ${cur.version}`);
      }
      const nextVer = `v${ver++}`;
      store.set(doc, { version: nextVer, data: structuredClone(data) });
      return { ok: true, version: nextVer, data: structuredClone(data), retained: [], warnings: [] };
    },
    peek(doc) {
      return store.get(doc)?.data;
    },
  };
};

const createTestRegistry = () => {
  const map = new Map();
  return {
    register(spec) {
      map.set(spec.id, spec);
    },
    get(id) {
      return map.get(id);
    },
    async run(id, params, ctx) {
      const cmd = map.get(id);
      if (!cmd) throw new Error(`Unknown command: ${id}`);
      const en = cmd.enabled(ctx);
      if (!en.ok) throw new Error(en.reason || `${id} disabled`);
      return await cmd.run(params, ctx);
    },
  };
};

test("readWavPcm decodes 8/16/24/32-bit PCM and 32-bit float WAVs with non-audio chunks", () => {
  const sr = 8000;
  const sig = new Float32Array(sr / 2);
  for (let i = 0; i < sig.length; i++) sig[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr);

  for (const [bits, isFloat, tol] of [
    [8, false, 0.02],
    [16, false, 0.001],
    [24, false, 0.0001],
    [32, false, 0.0001],
    [32, true, 0.0001],
  ]) {
    const file = join(tmpDir, `fmt-${bits}-${isFloat ? "f" : "i"}.wav`);
    writeWavFile(file, [sig], sr, bits, isFloat, true);
    const decoded = readWavPcm(file);
    assert.equal(decoded.sampleRate, sr);
    assert.equal(decoded.channels, 1);
    assert.equal(decoded.frames, sig.length);
    for (let i = 0; i < 40; i++) {
      assert.ok(Math.abs(decoded.channelData[0][i] - sig[i]) < tol);
    }
  }
});

test("measureLoudnessFromPcm and measureLoudnessLufs accurately meter 1kHz sine and silence", () => {
  const sr = 48_000;
  const n = sr * 2;
  const amp = 0.125;
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = amp * Math.sin((2 * Math.PI * 1000 * i) / sr);

  const pure = measureLoudnessFromPcm([mono], sr);
  assert.ok(pure.integratedLufs !== null);
  assert.ok(Math.abs(pure.integratedLufs - -21.1) < 0.25, `got ${pure.integratedLufs}`);
  assert.ok(Math.abs(pure.truePeakDbTp - -18.06) < 0.25, `got ${pure.truePeakDbTp}`);

  const wavPath = join(tmpDir, "sine-1k.wav");
  writeWavFile(wavPath, [mono], sr, 16, false);
  const viaFfmpeg = measureLoudnessLufs(wavPath);
  assert.equal(viaFfmpeg.method, "ffmpeg-ebur128");
  assert.ok(Math.abs(viaFfmpeg.integratedLufs - pure.integratedLufs) < 0.25);

  const viaJs = measureLoudnessLufs(wavPath, { pureJs: true });
  assert.equal(viaJs.method, "js-bs1770");
  assert.equal(viaJs.integratedLufs, pure.integratedLufs);

  const silence = new Float32Array(sr);
  const silentRes = measureLoudnessFromPcm([silence], sr);
  assert.equal(silentRes.integratedLufs, null);
});

test("detectVoiceActivityEnvelope and thinKeyframes handle WAV RMS, bridging, blips, clamping, and voice_map", () => {
  const sr = 8000;
  const total = sr * 6;
  const pcm = new Float32Array(total);
  for (let i = 1 * sr; i < 2 * sr; i++) pcm[i] = i % 2 ? 0.2 : -0.2;
  for (let i = Math.round(2.1 * sr); i < 3 * sr; i++) pcm[i] = i % 2 ? 0.2 : -0.2;
  for (let i = Math.round(4.0 * sr); i < Math.round(4.04 * sr); i++) pcm[i] = i % 2 ? 0.2 : -0.2;
  for (let i = Math.round(4.8 * sr); i < 6 * sr; i++) pcm[i] = i % 2 ? 0.2 : -0.2;

  const wavPath = join(tmpDir, "vad.wav");
  writeWavFile(wavPath, [pcm], sr, 16, false);

  const env = detectVoiceActivityEnvelope(wavPath, {
    sensitivity: 5,
    minOnS: 0.1,
    bridgeS: 0.25,
    clipFrom: 0,
    clipTo: 5.5,
    baseGainDb: -3,
    reduceDb: 12,
    fadeS: 0.25,
  });

  assert.equal(env.sourceType, "audio");
  assert.equal(env.thresholdDb, -40);
  assert.equal(env.regions.length, 2);
  assert.ok(Math.abs(env.regions[0][0] - 1) < 0.03);
  assert.ok(Math.abs(env.regions[0][1] - 3) < 0.03);
  assert.ok(env.gainKeys.length >= 4);
  assert.equal(env.gainKeys.at(-1).t, 5.5);
  assert.equal(env.gainKeys.at(-1).gain, -15);
  for (let i = 1; i < env.gainKeys.length; i++) {
    assert.ok(env.gainKeys[i].t > env.gainKeys[i - 1].t);
  }

  const thinned = thinKeyframes(
    [
      { t: 0, gain: 0 },
      { t: 0.5, gain: -3 },
      { t: 1, gain: -6 },
      { t: 2, gain: -6 },
      { t: 3, gain: 0 },
    ],
    { minTimeS: 0.05, minDelta: 0.1 },
  );
  assert.deepEqual(thinned, [
    { t: 0, gain: 0 },
    { t: 1, gain: -6 },
    { t: 2, gain: -6 },
    { t: 3, gain: 0 },
  ]);

  const vmRes = detectVoiceActivityEnvelope(
    {
      voiceMap: {
        lines: [
          { s: 1.0, e: 2.0, words: [{ w: "hello", s: 1.0, e: 1.4 }, { w: "world", s: 1.5, e: 2.0 }] },
        ],
      },
    },
    { clipFrom: 0, clipTo: 4, baseGainDb: 0, reduceDb: 10, fadeS: 0.2 },
  );
  assert.equal(vmRes.sourceType, "voice_map");
  assert.deepEqual(vmRes.gainKeys, [
    { t: 0.8, gain: 0 },
    { t: 1, gain: -10 },
    { t: 2, gain: -10 },
    { t: 2.2, gain: 0 },
  ]);
});

test("planBeatRemix tracks 120 BPM tempo and produces beat-aligned shorten and extend plans", () => {
  const sr = 22_050;
  const song = synthBeatTrack(sr, 120, 16);
  const srcDur = song.length / sr;
  assert.equal(srcDur, 32);

  const shortPlan = planBeatRemix({ channelData: [song], sampleRate: sr }, 20);
  assert.ok(Math.abs(shortPlan.bpm - 120) < 3, `bpm ${shortPlan.bpm}`);
  assert.equal(shortPlan.segments[0].sourceIn, 0);
  assert.ok(Math.abs(shortPlan.segments.at(-1).sourceOut - srcDur) < 0.01);
  assert.ok(Math.abs(shortPlan.actualDuration - 20) <= 0.55, `actual ${shortPlan.actualDuration}`);
  assert.equal(shortPlan.crossfadeS, 0.02);

  const longPlan = planBeatRemix({ channelData: [song], sampleRate: sr }, 44);
  assert.ok(Math.abs(longPlan.actualDuration - 44) <= 0.55, `actual ${longPlan.actualDuration}`);
  assert.ok(longPlan.segments.length >= 2);
});

test("findAudioSyncOffset recovers positive, negative, and polarity-inverted lags via GCC-PHAT", () => {
  const sr = 48_000;
  const lenA = sr * 4;
  const lenB = sr * 2;
  const a = new Float32Array(lenA);
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  for (let i = 0; i < lenA; i++) a[i] = nextRand() * 0.5;

  const trueLagSamples = Math.round(1.375 * sr);
  const b = new Float32Array(lenB);
  for (let i = 0; i < lenB; i++) b[i] = a[i + trueLagSamples];

  const res = findAudioSyncOffsetFromPcm(a, b, sr);
  assert.equal(res.lagSamples, trueLagSamples);
  assert.ok(Math.abs(res.offsetSeconds - 1.375) < 0.001);
  assert.ok(res.confidence >= 8);
  assert.ok(res.distinct >= 1.5);
  assert.equal(res.inverted, false);
  assert.equal(res.reliable, true);

  const negRes = findAudioSyncOffsetFromPcm(b, a, sr);
  assert.equal(negRes.lagSamples, -trueLagSamples);
  assert.ok(Math.abs(negRes.offsetSeconds + 1.375) < 0.001);
  assert.equal(negRes.reliable, true);

  const bInv = b.map((v) => -v);
  const invRes = findAudioSyncOffsetFromPcm(a, bInv, sr);
  assert.equal(invRes.lagSamples, trueLagSamples);
  assert.equal(invRes.inverted, true);

  const refWav = join(tmpDir, "sync-ref.wav");
  const tgtWav = join(tmpDir, "sync-tgt.wav");
  writeWavFile(refWav, [a], sr, 16, false);
  writeWavFile(tgtWav, [b], sr, 16, false);
  const fileSync = findAudioSyncOffset(refWav, tgtWav);
  assert.equal(fileSync.lagSamples, trueLagSamples);
});

test("audio commands mutate SoundTimeline safely, preserve looseObject fields, and execute duck/autoMatch/beats/remix/sync", async () => {
  const proj = mkdtempSync(join(tmpDir, "proj-"));
  mkdirSync(join(proj, "sound/sfx"), { recursive: true });
  mkdirSync(join(proj, "renders/live"), { recursive: true });
  writeFileSync(join(proj, "package.json"), JSON.stringify({ "live-studio": { soundTimeline: "src/timeline/audio.json", sfx: "sound/sfx" } }));

  const sr = 22_050;
  const bgm = synthBeatTrack(sr, 120, 12);
  for (let i = 0; i < bgm.length; i++) bgm[i] *= 0.25;
  writeWavFile(join(proj, "sound/sfx/theme.wav"), [bgm], sr, 16, false);

  const hit = new Float32Array(sr);
  for (let i = 0; i < sr; i++) hit[i] = 0.5 * Math.sin((2 * Math.PI * 660 * i) / sr) * Math.exp((-i / sr) * 8);
  writeWavFile(join(proj, "sound/sfx/pop.wav"), [hit], sr, 16, false);

  const refSig = new Float32Array(sr * 3);
  let s = 42;
  for (let i = 0; i < refSig.length; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    refSig[i] = ((s / 0xffffffff) * 2 - 1) * 0.4;
  }
  const tgtStart = Math.round(0.75 * sr);
  const tgtSig = refSig.subarray(tgtStart, tgtStart + sr * 2);
  writeWavFile(join(proj, "sound/sfx/cam_a.wav"), [refSig], sr, 16, false);
  writeWavFile(join(proj, "sound/sfx/cam_b.wav"), [tgtSig], sr, 16, false);

  writeFileSync(
    join(proj, "renders/live/voice_map.json"),
    JSON.stringify({
      step: 0.04,
      peaks: [],
      lines: [
        {
          s: 1.5,
          e: 3.5,
          text: "boom arrives now",
          words: [
            { w: "boom", s: 1.5, e: 1.9 },
            { w: "arrives", s: 2.0, e: 2.8 },
            { w: "now", s: 2.9, e: 3.5 },
          ],
        },
      ],
    }),
  );

  const client = createMockTimelineClient({
    sound: {
      beds: [
        {
          id: "bed-1",
          name: "theme",
          from: 0,
          to: 24,
          gain: -6,
          fadeIn: 0,
          fadeOut: 0,
          customTag: "keep-me",
        },
      ],
      sfx: [
        { id: "sfx-1", name: "pop", at: 2.04, gain: -2, length: 0.5, customMeta: { x: 1 } },
        { id: "sfx-sync", name: "cam_b", at: 0, gain: 0, length: 2 },
      ],
      tracks: [
        { id: "t1", name: "BGM", role: "bgm" },
        { id: "t2", name: "SFX", role: "pop-ui" },
      ],
      customRootField: 99,
    },
    cam: [
      { id: "c1", t: 1.03, p: [0, 1, 5], l: [0, 1, 0] },
    ],
  });

  const reg = createTestRegistry();
  registerAudioCommands(reg);
  const ctx = { client, projectDir: proj };

  const inspected = await reg.run("audio.inspect", {}, ctx);
  assert.equal(inspected.result.counts.beds, 1);
  assert.equal(inspected.result.counts.sfx, 2);

  await reg.run("audio.track.add", { id: "t3", name: "Ambience", role: "ambience", gain: -6 }, ctx);
  await reg.run("audio.track.edit", { id: "t3", mute: true, color: "#00ffaa" }, ctx);
  await reg.run("audio.mix.set", { lufs: -14, drive: 1.5, voiceGain: 0 }, ctx);
  await reg.run("audio.reverb.set", { space: "hall.wav", wet: 0.2, preDelayMs: 12 }, ctx);
  await reg.run("audio.space.add", { from: 1, to: 3, space: "room.wav", wet: 0.35 }, ctx);

  const dryDuck = await reg.run("audio.duck", { id: "bed-1", reduceDb: 10, fadeS: 0.25, dryRun: true }, ctx);
  assert.equal(dryDuck.result.dryRun, true);
  assert.equal(client.peek("sound").beds[0].gainKeys, undefined);

  const ducked = await reg.run("audio.duck", { id: "bed-1", reduceDb: 10, fadeS: 0.25 }, ctx);
  assert.ok(ducked.result.updatedClips[0].gainKeys.length >= 4);
  const keys = client.peek("sound").beds[0].gainKeys;
  assert.ok(keys[0].t >= 0 && keys.at(-1).t <= 24);
  assert.equal(keys[0].gain, -6);
  assert.equal(keys[1].gain, -16);
  assert.equal(client.peek("sound").beds[0].customTag, "keep-me");

  const matched = await reg.run("audio.autoMatch", { id: "bed-1", targetLufs: -20 }, ctx);
  assert.equal(matched.result.matched[0].skipped, false);
  const delta = matched.result.matched[0].delta;
  assert.ok(Math.abs(client.peek("sound").beds[0].gain - (-6 + delta)) < 0.01);
  assert.ok(Math.abs(client.peek("sound").beds[0].gainKeys[1].gain - (-16 + delta)) < 0.05);

  const snapped = await reg.run(
    "audio.beats.snap",
    { id: "sfx-1", beats: [0, 0.5, 1, 1.5, 2, 2.5], maxShiftMs: 100 },
    ctx,
  );
  assert.equal(snapped.result.moved.length, 1);
  assert.equal(client.peek("sound").sfx[0].at, 2);

  const camSnapped = await reg.run(
    "audio.beats.snap",
    { doc: "cam", beats: [0, 0.5, 1, 1.5], maxShiftMs: 100 },
    ctx,
  );
  assert.equal(camSnapped.result.moved.length, 1);
  assert.equal(client.peek("cam")[0].t, 1);

  await reg.run("audio.sync", { id: "sfx-1", toWord: "arrives" }, ctx);
  assert.equal(client.peek("sound").sfx[0].at, 2);

  await reg.run("audio.sync", { id: "sfx-sync", refPath: "sound/sfx/cam_a.wav" }, ctx);
  assert.ok(Math.abs(client.peek("sound").sfx[1].at - 0.75) < 0.01);

  const splitRes = await reg.run("audio.clip.split", { id: "bed-1", at: 10 }, ctx);
  assert.equal(splitRes.result.left.to, 10);
  assert.equal(splitRes.result.right.from, 10);
  assert.equal(splitRes.result.right.customTag, "keep-me");
  assert.equal(client.peek("sound").beds.length, 2);

  await reg.run("audio.clip.move", { id: splitRes.result.right.id, to: 12 }, ctx);
  assert.equal(client.peek("sound").beds[1].from, 12);

  await reg.run("audio.clip.trim", { id: splitRes.result.right.id, deltaIn: 1 }, ctx);
  assert.equal(client.peek("sound").beds[1].from, 13);

  await reg.run("audio.clip.remove", { id: splitRes.result.right.id }, ctx);
  assert.equal(client.peek("sound").beds.length, 1);

  await reg.run("audio.clip.edit", { id: "bed-1", to: 24, start: 0 }, ctx);
  const remixed = await reg.run("audio.remix", { id: "bed-1", duration: 16, mode: "clips" }, ctx);
  assert.ok(Math.abs(remixed.result.plan.actualDuration - 16) <= 0.55);
  assert.ok(client.peek("sound").beds.length >= 1);

  await reg.run("audio.gainKeys.set", { id: "sfx-1", keys: [{ t: 0, gain: 0 }, { t: 0.25, gain: -3 }, { t: 0.5, gain: -6 }] }, ctx);
  const thinned = await reg.run("audio.gainKeys.thin", { id: "sfx-1", minDelta: 0.5 }, ctx);
  assert.equal(thinned.result.afterCount, 2);
  await reg.run("audio.gainKeys.clear", { id: "sfx-1" }, ctx);
  assert.equal(client.peek("sound").sfx[0].gainKeys, undefined);

  await reg.run("audio.space.remove", { from: 1 }, ctx);
  await reg.run("audio.track.remove", { id: "t3", force: true }, ctx);

  const finalDoc = client.peek("sound");
  assert.equal(finalDoc.customRootField, 99);
  assert.equal(SoundTimeline.safeParse(finalDoc).success, true);
});

test("real CommandRegistry + openTimelineClient integration runs audio commands atomically and respects dryRun", async () => {
  const proj = mkdtempSync(join(tmpDir, "real-client-"));
  mkdirSync(join(proj, "src/timeline"), { recursive: true });
  mkdirSync(join(proj, "sound/sfx"), { recursive: true });
  mkdirSync(join(proj, "renders/live"), { recursive: true });
  writeFileSync(
    join(proj, "package.json"),
    JSON.stringify({ "live-studio": { soundTimeline: "src/timeline/audio.json", sfx: "sound/sfx" } }),
  );
  writeFileSync(
    join(proj, "src/timeline/audio.json"),
    JSON.stringify({
      beds: [{ id: "bed-main", name: "bgm", from: 0, to: 10, gain: -4, fadeIn: 0, fadeOut: 0, customTag: "atomic" }],
      sfx: [],
      tracks: [{ id: "t1", name: "Music", role: "bgm" }],
    }),
  );
  writeFileSync(
    join(proj, "renders/live/voice_map.json"),
    JSON.stringify({
      step: 0.04,
      peaks: [],
      lines: [{ s: 2, e: 4, text: "hello world", words: [{ w: "hello", s: 2, e: 2.5 }, { w: "world", s: 2.6, e: 4 }] }],
    }),
  );

  const registry = new CommandRegistry();
  registerAudioCommands(registry);

  const dryCtx = await createEngineContext({ projectDir: proj, offline: true, dryRun: true, wantDiff: true });
  const dryRes = await registry.execute("audio.duck", { id: "bed-main", reduceDb: 12, fadeS: 0.25 }, dryCtx);
  assert.equal(dryRes.ok, true);
  assert.equal(dryRes.dryRun, true);
  assert.ok(dryRes.diff.sound.changed);
  const afterDryDisk = JSON.parse(readFileSync(join(proj, "src/timeline/audio.json"), "utf8"));
  assert.equal(afterDryDisk.beds[0].gainKeys, undefined);

  const ctx = await createEngineContext({ projectDir: proj, offline: true, wantDiff: true });
  const script = [
    JSON.stringify({ id: "audio.mix.set", params: { lufs: -14, voiceGain: 0 } }),
    JSON.stringify({ id: "audio.duck", params: { id: "bed-main", reduceDb: 10, fadeS: 0.25 } }),
    JSON.stringify({ id: "audio.clip.add", params: { list: "sfx", id: "sfx-whoosh", name: "whoosh", at: 2, gain: -3, customFlag: true } }),
  ].join("\n");
  const batchRes = await runBatch(registry, script, ctx, { atomic: true });
  assert.equal(batchRes.ok, true);
  assert.deepEqual(batchRes.changed, ["sound"]);

  const diskDoc = JSON.parse(readFileSync(join(proj, "src/timeline/audio.json"), "utf8"));
  assert.equal(diskDoc.lufs, -14);
  assert.equal(diskDoc.beds[0].customTag, "atomic");
  assert.ok(diskDoc.beds[0].gainKeys.length >= 4);
  assert.equal(diskDoc.sfx[0].customFlag, true);
  assert.equal(SoundTimeline.safeParse(diskDoc).success, true);

  const failScript = [
    JSON.stringify({ id: "audio.mix.set", params: { lufs: -18 } }),
    JSON.stringify({ id: "audio.clip.remove", params: { id: "does-not-exist" } }),
  ].join("\n");
  const failCtx = await createEngineContext({ projectDir: proj, offline: true });
  const failRes = await runBatch(registry, failScript, failCtx, { atomic: true });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.rolledBack, true);
  assert.equal(JSON.parse(readFileSync(join(proj, "src/timeline/audio.json"), "utf8")).lufs, -14);
  assert.equal(existsSync(join(proj, "src/timeline/audio.json")), true);
});

test("regression checks: unique remix IDs, dialogue clip clamping, typo/proto guards, list+index selectors, timecodes, and cam re-sort", async () => {
  const proj = mkdtempSync(join(tmpDir, "reg-"));
  mkdirSync(join(proj, "src/timeline"), { recursive: true });
  mkdirSync(join(proj, "sound/sfx"), { recursive: true });
  writeFileSync(
    join(proj, "package.json"),
    JSON.stringify({ "live-studio": { soundTimeline: "src/timeline/audio.json", sfx: "sound/sfx" } }),
  );

  const sr = 22_050;
  const bgm = synthBeatTrack(sr, 120, 12);
  writeWavFile(join(proj, "sound/sfx/beat24.wav"), [bgm], sr, 16, false);

  const dial = new Float32Array(sr * 6);
  for (let i = Math.round(0.5 * sr); i < Math.round(1.5 * sr); i++) dial[i] = i % 2 ? 0.3 : -0.3;
  for (let i = Math.round(4.5 * sr); i < Math.round(5.5 * sr); i++) dial[i] = i % 2 ? 0.3 : -0.3;
  writeWavFile(join(proj, "sound/sfx/dial.wav"), [dial], sr, 16, false);

  const tone = new Float32Array(sr * 2);
  for (let i = 0; i < tone.length; i++) tone[i] = 0.25 * Math.sin((2 * Math.PI * 1000 * i) / sr);
  writeWavFile(join(proj, "sound/sfx/tone.wav"), [tone], sr, 16, false);

  writeFileSync(
    join(proj, "src/timeline/audio.json"),
    JSON.stringify({
      beds: [
        { id: "b0", name: "beat24", from: 0, to: 10, gain: -6, fadeIn: 0, fadeOut: 0 },
        { id: "b1", name: "tone", from: 0, to: 2, gain: -6, fadeIn: 0, fadeOut: 0 },
        { id: "d0", name: "dial", from: 1, to: 3, start: 0, gain: 0, fadeIn: 0, fadeOut: 0, dialogue: true },
      ],
      sfx: [
        { id: "s0", name: "tone", at: 1.04, gain: 0, length: 0.5 },
        { id: "s1", name: "tone", at: 2.04, gain: 0, length: 0.5 },
      ],
      tracks: [{ id: "t1", name: "Music", role: "bgm" }],
    }),
  );
  writeFileSync(
    join(proj, "src/timeline/cam.json"),
    JSON.stringify([
      { id: "c0", t: 0.96, p: [0, 1, 5], l: [0, 1, 0] },
      { id: "c1", t: 1.0, p: [1, 1, 5], l: [0, 1, 0] },
    ]),
  );

  const reg = new CommandRegistry();
  registerAudioCommands(reg);

  const duckCtx = await createEngineContext({ projectDir: proj, offline: true });
  const duckRes = await reg.execute("audio.duck", { id: "b0", against: "d0", reduceDb: 12, fadeS: 0.2 }, duckCtx);
  assert.equal(duckRes.ok, true);
  assert.equal(duckRes.result.regions.length, 1);
  assert.ok(duckRes.result.regions[0][0] >= 1.45 && duckRes.result.regions[0][1] <= 2.55);

  const typoCtx = await createEngineContext({ projectDir: proj, offline: true });
  await assert.rejects(
    () => reg.execute("audio.track.edit", { id: "t1", gaim: -6 }, typoCtx),
    /Unknown parameter "gaim"/,
  );

  const protoPayload = JSON.parse('{"list":"sfx","name":"tone","at":3,"__proto__":{"polluted":true}}');
  const protoCtx = await createEngineContext({ projectDir: proj, offline: true });
  await assert.rejects(
    () => reg.execute("audio.clip.add", protoPayload, protoCtx),
    /Forbidden.*__proto__/i,
  );
  await assert.rejects(
    () => reg.get("audio.clip.add").run(protoPayload, protoCtx),
    /Forbidden parameter key "__proto__"/,
  );

  const revClipCtx = await createEngineContext({ projectDir: proj, offline: true });
  const revClipRes = await reg.execute("audio.reverb.set", { clip: "b0", space: "room.wav", wet: 0.3 }, revClipCtx);
  assert.equal(revClipRes.ok, true);
  const afterRevDoc = JSON.parse(readFileSync(join(proj, "src/timeline/audio.json"), "utf8"));
  assert.equal(afterRevDoc.reverb, undefined);
  assert.equal(afterRevDoc.beds[0].reverb.space, "room.wav");

  const revIdxCtx = await createEngineContext({ projectDir: proj, offline: true });
  await reg.execute("audio.reverb.set", { list: "beds", index: 1, space: "hall.wav" }, revIdxCtx);
  const afterRevIdx = JSON.parse(readFileSync(join(proj, "src/timeline/audio.json"), "utf8"));
  assert.equal(afterRevIdx.beds[1].reverb.space, "hall.wav");

  const matchCtx = await createEngineContext({ projectDir: proj, offline: true });
  const matchRes = await reg.execute("audio.autoMatch", { list: "beds", index: 1, targetLufs: -18 }, matchCtx);
  assert.equal(matchRes.ok, true);
  assert.equal(matchRes.result.matched.length, 1);
  assert.equal(matchRes.result.matched[0].id, "b1");

  const snapCtx = await createEngineContext({ projectDir: proj, offline: true });
  const snapRes = await reg.execute(
    "audio.beats.snap",
    { list: "sfx", index: 0, beats: [0, 1, 2, 3], maxShiftMs: 100 },
    snapCtx,
  );
  assert.equal(snapRes.ok, true);
  assert.equal(snapRes.result.moved.length, 1);
  const afterSnap = JSON.parse(readFileSync(join(proj, "src/timeline/audio.json"), "utf8"));
  assert.equal(afterSnap.sfx[0].at, 1);
  assert.equal(afterSnap.sfx[1].at, 2.04);

  const camSnapCtx = await createEngineContext({ projectDir: proj, offline: true });
  const camSnapRes = await reg.execute(
    "audio.beats.snap",
    { doc: "cam", beats: [0, 1.02, 2], maxShiftMs: 100 },
    camSnapCtx,
  );
  assert.equal(camSnapRes.ok, true);
  const afterCam = JSON.parse(readFileSync(join(proj, "src/timeline/cam.json"), "utf8"));
  assert.ok(afterCam[0].t <= afterCam[1].t);

  const tcCtx = await createEngineContext({ projectDir: proj, offline: true, dryRun: true });
  const tcRes = await reg.execute(
    "audio.clip.add",
    { list: "sfx", name: "tone", at: "00:02.5" },
    tcCtx,
  );
  assert.equal(tcRes.ok, true);
  assert.equal(tcRes.result.dryRun, true);
  assert.equal(tcRes.result.clip.at, 2.5);

  const remixCtx = await createEngineContext({ projectDir: proj, offline: true });
  const remixRes = await reg.execute(
    "audio.remix",
    { id: "b0", duration: 44, segments: 80, mode: "clips" },
    remixCtx,
  );
  assert.equal(remixRes.ok, true);
  assert.ok(remixRes.result.createdIds.length >= 3);
  assert.equal(new Set(remixRes.result.createdIds).size, remixRes.result.createdIds.length);
  const afterRemix = JSON.parse(readFileSync(join(proj, "src/timeline/audio.json"), "utf8"));
  assert.equal(SoundTimeline.safeParse(afterRemix).success, true);
});
