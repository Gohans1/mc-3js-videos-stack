import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { gainPoints, MIX_CEILING, offsetGain } from "../../app/sound/gain.ts";
import { openSound, probeAudio } from "../sound.mjs";
import { atomicWriteJsonSync } from "../safe-fs.mjs";
import { assertInsideDir } from "../voice-map.mjs";
import { isPlainObject, OpError, parseTimeValue, stripBom, UsageError } from "./args.mjs";
import {
  decodeAudioPcm,
  FLOOR_DB,
  measureLoudnessFromPcm,
  measureLoudnessLufs,
} from "./audio-dsp.mjs";
import { readEditConfig, readPackageConfig, validateDocSchema } from "./registry.mjs";

const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const PRESET_NAME_RE = /^[A-Za-z0-9_.-]{1,80}$/;

export const ALLOWED_AUDIO_FILTER =
  /^(?:lowpass|highpass|bandpass|bandreject|allpass|equalizer|lowshelf|highshelf|bass|treble|acompressor|alimiter|agate|asoftclip|aecho|aphaser|aflanger|achorus|vibrato|tremolo|stereowiden|extrastereo|volume|dynaudnorm|adeclick|adeclip|afftdn|deesser)(?:=[A-Za-z0-9_.:=|+ %-]+)?$/;

export const BUILTIN_AUDIO_PRESETS = {
  "dialogue.podcast": {
    name: "dialogue.podcast",
    role: "dialogue",
    description: "Warm, de-essed, broadcast-compressed voice for spoken narration and podcasts",
    filters: [
      "highpass=f=80",
      "deesser=i=0.35:m=0.5:f=0.5:s=o",
      "equalizer=f=220:t=q:w=1.2:g=-2",
      "equalizer=f=3200:t=q:w=1.4:g=2.5",
      "acompressor=threshold=-20dB:ratio=3:attack=10:release=120:makeup=2dB",
      "alimiter=limit=0.89:attack=5:release=50",
    ],
  },
  "dialogue.clean": {
    name: "dialogue.clean",
    role: "dialogue",
    description: "Noise-reduced, de-clicked dialogue cleanup chain",
    filters: [
      "highpass=f=90",
      "afftdn=nf=-25",
      "adeclick",
      "deesser=i=0.25:m=0.5:f=0.5:s=o",
      "acompressor=threshold=-22dB:ratio=2.5:attack=12:release=140:makeup=1dB",
    ],
  },
  "dialogue.broadcast": {
    name: "dialogue.broadcast",
    role: "dialogue",
    description: "Punchy presence-forward vocal chain for dense mixes",
    filters: [
      "highpass=f=100",
      "equalizer=f=250:t=q:w=1.2:g=-2.5",
      "equalizer=f=4000:t=q:w=1.5:g=3",
      "deesser=i=0.4:m=0.5:f=0.5:s=o",
      "acompressor=threshold=-18dB:ratio=4:attack=5:release=90:makeup=3dB",
      "alimiter=limit=0.85:attack=4:release=40",
    ],
  },
  "sfx.punch": {
    name: "sfx.punch",
    role: "sfx",
    description: "Transient punch with gentle low-end lift and soft saturation",
    filters: [
      "highpass=f=40",
      "lowshelf=f=110:g=3",
      "acompressor=threshold=-16dB:ratio=3.5:attack=3:release=70:makeup=2dB",
      "asoftclip=type=tanh",
    ],
  },
  "sfx.sub-tight": {
    name: "sfx.sub-tight",
    role: "sfx",
    description: "Tightened sub-bass impact controlling rumble and upper bleed",
    filters: [
      "highpass=f=35",
      "lowpass=f=180",
      "acompressor=threshold=-14dB:ratio=4:attack=5:release=80",
    ],
  },
  "bgm.warm-bed": {
    name: "bgm.warm-bed",
    role: "bgm",
    description: "Carves vocal presence pocket and smooths top-end for background music",
    filters: [
      "highpass=f=45",
      "equalizer=f=2800:t=q:w=1.0:g=-2.5",
      "highshelf=f=8000:g=-1.5",
      "acompressor=threshold=-24dB:ratio=2:attack=20:release=200",
    ],
  },
  "ambience.wide": {
    name: "ambience.wide",
    role: "ambience",
    description: "Band-limited, gently widened room/environment bed",
    filters: [
      "highpass=f=120",
      "lowpass=f=12000",
      "stereowiden=delay=18:feedback=0.25:crossfeed=0.3:drymix=0.8",
    ],
  },
};

const assertSafeInput = (val, seen = new Set(), label = "parameter") => {
  if (typeof val === "number") {
    if (!Number.isFinite(val)) {
      throw new UsageError(`Non-finite number (${val}) in ${label}`);
    }
    return;
  }
  if (!val || typeof val !== "object" || seen.has(val)) return;
  seen.add(val);
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      assertSafeInput(val[i], seen, label);
    }
    return;
  }
  for (const key of Object.getOwnPropertyNames(val)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new UsageError(`Forbidden parameter key "${key}"`);
    }
    assertSafeInput(val[key], seen, key);
  }
};

const isDryRunCtx = (params, ctx) => Boolean(params?.dryRun || ctx?.dryRun);

const getClient = (ctx) => {
  if (ctx && typeof ctx.read === "function" && typeof ctx.write === "function") return ctx;
  const client = ctx?.client ?? ctx?.timeline;
  if (!client || typeof client.read !== "function" || typeof client.write !== "function") {
    throw new OpError("TimelineClient is required in execution context", "NO_CLIENT");
  }
  return client;
};

const hasTimelineClient = (ctx) => {
  const ok =
    (ctx && typeof ctx.read === "function" && typeof ctx.write === "function") ||
    Boolean(ctx?.client && typeof ctx.client.read === "function" && typeof ctx.client.write === "function") ||
    Boolean(ctx?.timeline && typeof ctx.timeline.read === "function" && typeof ctx.timeline.write === "function");
  return ok ? { ok: true } : { ok: false, reason: "TimelineClient not available in context" };
};

const resolveTimeSec = async (val, ctx, clock = "scene", { allowNegative = false } = {}) => {
  if (typeof val === "number") {
    if (!Number.isFinite(val)) throw new UsageError(`Invalid time value: ${val}`);
    if (!allowNegative && val < 0) throw new UsageError(`Time value cannot be negative: ${val}`);
    return val;
  }
  if (typeof ctx?.resolveTime === "function") {
    return await ctx.resolveTime(val, clock, { allowNegative });
  }
  return parseTimeValue(val, { allowNegative });
};

const readSoundDoc = async (ctx) => {
  const client = getClient(ctx);
  const res = await client.read("sound");
  const raw = res?.data;
  const doc =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? structuredClone(raw)
      : { beds: [], sfx: [] };
  if (!Array.isArray(doc.beds)) doc.beds = [];
  if (!Array.isArray(doc.sfx)) doc.sfx = [];
  return { version: res?.version ?? null, doc };
};

const commitSoundDoc = async (ctx, version, nextDoc, params = {}) => {
  const projectDir = ctx?.projectDir ?? process.cwd();
  validateDocSchema("sound", nextDoc, projectDir);
  if (params?.dryRun && !ctx?.dryRun) {
    return { ok: true, dryRun: true, version, data: nextDoc };
  }
  const client = getClient(ctx);
  return await client.write("sound", version, nextDoc, {
    dryRun: Boolean(ctx?.dryRun),
    diff: Boolean(params?.diff ?? ctx?.wantDiff),
  });
};

const openProjectSoundResolver = (ctx) => {
  if (typeof ctx?.resolveAudioPath === "function") return ctx.resolveAudioPath;
  const projectDir = ctx?.projectDir;
  if (!projectDir) return () => null;
  const conf = readPackageConfig(projectDir);
  const soundTimeline = conf.soundTimeline ?? "src/timeline/audio.json";
  const sfxDir = conf.sfx ?? "sound/sfx";
  let soundObj = null;
  try {
    if (existsSync(join(projectDir, sfxDir))) {
      soundObj = openSound(projectDir, { ...conf, soundTimeline, sfx: sfxDir });
    }
  } catch {
    soundObj = null;
  }
  return (nameOrPath) => {
    if (!nameOrPath || typeof nameOrPath !== "string") return null;
    if (soundObj) {
      const resolved = soundObj.fileOf(nameOrPath);
      if (resolved) return resolved;
    }
    const candidates = [
      resolve(projectDir, nameOrPath),
      join(projectDir, sfxDir, `${nameOrPath}.wav`),
      join(projectDir, sfxDir, `${nameOrPath}.ogg`),
      join(projectDir, sfxDir, nameOrPath),
    ];
    if (nameOrPath === "narration") {
      candidates.unshift(join(projectDir, "assets/public/agent/full_voice.wav"));
    }
    return candidates.find((p) => existsSync(p)) ?? null;
  };
};

const findTrack = (doc, idOrName) => {
  const tracks = doc.tracks ?? [];
  const byId = tracks.find((t) => t.id === idOrName);
  if (byId) return byId;
  const byName = tracks.filter((t) => t.name === idOrName);
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) {
    throw new OpError(
      `Ambiguous track name "${idOrName}": use track id (${byName.map((t) => t.id).join(", ")})`,
      "AMBIGUOUS_TRACK",
    );
  }
  return null;
};

const resolveAudioPathSafe = (ctx, audioPath) => {
  const projectDir = ctx?.projectDir;
  if (!projectDir) return resolve(process.cwd(), audioPath);
  return assertInsideDir(projectDir, audioPath, "Audio path");
};

const clipSpan = (clip, list, audioFile = null) => {
  if (list === "beds") return [clip.from, clip.to];
  const start = clip.at;
  if (Number.isFinite(clip.length) && clip.length > 0) {
    return [start, start + clip.length];
  }
  if (audioFile && existsSync(audioFile)) {
    const probed = probeAudio(audioFile);
    if (probed?.seconds !== undefined) {
      const rate = Number.isFinite(clip.rate) && clip.rate > 0 ? clip.rate : 1;
      const len = Math.max(0, (probed.seconds - (clip.start ?? 0)) / rate);
      return [start, start + len];
    }
  }
  return [start, null];
};

const findClipRef = (doc, params) => {
  const rawId = params?.id ?? params?.clip;
  if (typeof rawId === "string" && rawId) {
    const colonIdx = rawId.indexOf(":");
    if (colonIdx > 0) {
      const prefix = rawId.slice(0, colonIdx);
      const rest = rawId.slice(colonIdx + 1);
      if (prefix === "beds" || prefix === "sfx") {
        const idx = doc[prefix].findIndex((c) => c?.id === rest);
        if (idx >= 0) return { list: prefix, index: idx, clip: doc[prefix][idx] };
        const num = Number(rest);
        if (Number.isInteger(num) && num >= 0 && num < doc[prefix].length) {
          return { list: prefix, index: num, clip: doc[prefix][num] };
        }
      }
    }
    for (const list of ["beds", "sfx"]) {
      const idx = doc[list].findIndex((c) => c?.id === rawId);
      if (idx >= 0) return { list, index: idx, clip: doc[list][idx] };
    }
    const byName = [];
    for (const list of ["beds", "sfx"]) {
      doc[list].forEach((c, index) => {
        if (c?.name === rawId) byName.push({ list, index, clip: c });
      });
    }
    if (byName.length === 1) return byName[0];
    if (byName.length > 1) {
      throw new OpError(`Multiple clips named "${rawId}"; specify exact id or list+index`, "AMBIGUOUS_CLIP");
    }
    throw new OpError(`Clip not found: "${rawId}"`, "NOT_FOUND");
  }
  const list = params?.list;
  const index = params?.index;
  if ((list === "beds" || list === "sfx") && Number.isInteger(index)) {
    if (index < 0 || index >= doc[list].length) {
      throw new OpError(`Clip index ${index} out of bounds for ${list}`, "NOT_FOUND");
    }
    return { list, index, clip: doc[list][index] };
  }
  throw new UsageError('Clip selector required ("id", "clip", or "list" + "index")');
};

const resolveSelectedClips = (doc, params) => {
  if (Array.isArray(params?.targets)) {
    if (params.targets.length === 0) throw new UsageError("targets array cannot be empty");
    return params.targets.map((tid) => findClipRef(doc, { id: tid }));
  }
  if (params?.id || params?.clip || (params?.list !== undefined && params?.index !== undefined)) {
    return [findClipRef(doc, params)];
  }
  let trackId = params?.track;
  if (trackId) {
    const tr = findTrack(doc, trackId);
    if (!tr) throw new OpError(`Track not found: "${trackId}"`, "NOT_FOUND");
    trackId = tr.id;
  }
  if (params?.list && params.list !== "beds" && params.list !== "sfx") {
    throw new UsageError(`Invalid list "${params.list}": expected "beds" or "sfx"`);
  }
  const lists = params?.list ? [params.list] : ["beds", "sfx"];
  const refs = [];
  for (const list of lists) {
    doc[list].forEach((clip, index) => {
      if (trackId && clip.track !== trackId) return;
      refs.push({ list, index, clip });
    });
  }
  return refs;
};

const measureShortTermLufsFromPcm = (channelData, sampleRate) => {
  if (!channelData?.length || !channelData[0]?.length) return null;
  const frames = channelData[0].length;
  const winFrames = Math.min(frames, Math.max(1, Math.round(sampleRate * 3)));
  const hopFrames = Math.max(1, Math.round(sampleRate * 0.5));
  if (frames <= winFrames) {
    return measureLoudnessFromPcm(channelData, sampleRate).integratedLufs;
  }
  let maxLufs = -Infinity;
  for (let start = 0; start + winFrames <= frames; start += hopFrames) {
    const slice = channelData.map((ch) => ch.subarray(start, start + winFrames));
    const m = measureLoudnessFromPcm(slice, sampleRate);
    if (m.integratedLufs !== null && m.integratedLufs > maxLufs) {
      maxLufs = m.integratedLufs;
    }
  }
  return Number.isFinite(maxLufs) ? round2(maxLufs) : null;
};

const measureAudioSpan = (audioFile, { start = 0, duration, fast = false } = {}) => {
  const pcm = decodeAudioPcm(audioFile);
  const startFrame = Math.max(0, Math.min(pcm.frames, Math.round(start * pcm.sampleRate)));
  const endFrame =
    duration && duration > 0
      ? Math.min(pcm.frames, startFrame + Math.round(duration * pcm.sampleRate))
      : pcm.frames;
  const sliced = pcm.channelData.map((ch) => ch.subarray(startFrame, Math.max(startFrame, endFrame)));
  const jsStats = measureLoudnessFromPcm(sliced, pcm.sampleRate);
  const stLufs = measureShortTermLufsFromPcm(sliced, pcm.sampleRate);

  if (!fast) {
    try {
      const ffStats = measureLoudnessLufs(audioFile, { start, duration, pureJs: false });
      return {
        samplePeakDb: jsStats.samplePeakDb,
        truePeakDbTp: Number.isFinite(ffStats.truePeakDbTp) ? ffStats.truePeakDbTp : jsStats.truePeakDbTp,
        integratedLufs: ffStats.integratedLufs ?? jsStats.integratedLufs,
        shortTermLufs: stLufs,
        lra: ffStats.lra ?? jsStats.lra,
        duration: jsStats.duration,
        method: ffStats.method,
      };
    } catch {
      return { ...jsStats, shortTermLufs: stLufs };
    }
  }
  return { ...jsStats, shortTermLufs: stLufs };
};

const addDb = (val, delta) => (Number.isFinite(val) ? round2(val + delta) : val);

const trackGainMap = (doc) => {
  const map = new Map();
  for (const t of doc.tracks ?? []) {
    if (t?.id) map.set(t.id, Number.isFinite(t.gain) ? t.gain : 0);
  }
  return map;
};

const renderPreLimiterMixPcm = (doc, ctx, totalDuration) => {
  const sr = totalDuration > 120 ? 24_000 : 48_000;
  const cappedDur = Math.max(0.5, Math.min(600, totalDuration));
  const totalFrames = Math.max(1, Math.round(cappedDur * sr));
  const left = new Float32Array(totalFrames);
  const right = new Float32Array(totalFrames);
  const resolveAudio = openProjectSoundResolver(ctx);
  const mutedTracks = new Set((doc.tracks ?? []).filter((t) => t?.mute).map((t) => t.id));
  const trGain = trackGainMap(doc);
  let activeSources = 0;

  const mixClip = (file, timelineStart, timelineEnd, sourceStart, gainDb, opts = {}) => {
    if (!file || !existsSync(file) || timelineEnd <= timelineStart) return;
    const pcm = decodeAudioPcm(file, { targetSampleRate: sr });
    if (!pcm.frames) return;
    const rate = Number.isFinite(opts.rate) && opts.rate > 0 ? opts.rate : 1;
    const chL = pcm.channelData[0];
    const chR = pcm.channelData[1] ?? pcm.channelData[0];
    const startIdx = Math.max(0, Math.round(timelineStart * sr));
    const endIdx = Math.min(totalFrames, Math.round(timelineEnd * sr));
    if (endIdx <= startIdx) return;
    activeSources++;

    const fadeIn = Math.max(0, opts.fadeIn ?? 0);
    const fadeOut = Math.max(0, opts.fadeOut ?? 0);
    const dur = timelineEnd - timelineStart;
    const keys = Array.isArray(opts.gainKeys) && opts.gainKeys.length > 0 ? opts.gainKeys : null;
    const gk = keys ? gainPoints({ gain: gainDb, gainKeys: keys }, 0, dur) : null;
    const pan = Number.isFinite(opts.pan) ? Math.max(-1, Math.min(1, opts.pan)) : 0;
    const panL = pan <= 0 ? 1 : Math.cos((pan * Math.PI) / 2);
    const panR = pan >= 0 ? 1 : Math.sin(((pan + 1) * Math.PI) / 2);
    const baseLin = 10 ** (gainDb / 20);

    let gkCursor = 0;
    for (let i = startIdx; i < endIdx; i++) {
      const localT = i / sr - timelineStart;
      let srcSample = (sourceStart + localT * rate) * sr;
      if (opts.loop && pcm.frames > 0) {
        srcSample = ((srcSample % pcm.frames) + pcm.frames) % pcm.frames;
      }
      const sIdx = Math.floor(srcSample);
      if (sIdx < 0 || sIdx >= pcm.frames) continue;

      let env = 1;
      if (fadeIn > 0 && localT < fadeIn) env *= localT / fadeIn;
      if (fadeOut > 0 && localT > dur - fadeOut) env *= Math.max(0, (dur - localT) / fadeOut);

      let gLin = baseLin;
      if (gk) {
        while (gkCursor + 1 < gk.length && gk[gkCursor + 1].t <= localT) gkCursor++;
        const a = gk[gkCursor];
        const b = gk[gkCursor + 1];
        const gDb =
          b && b.t > a.t
            ? a.gain + ((b.gain - a.gain) * Math.max(0, localT - a.t)) / (b.t - a.t)
            : a.gain;
        gLin = 10 ** (gDb / 20);
      }

      const amp = env * gLin;
      left[i] += chL[sIdx] * amp * panL;
      right[i] += chR[sIdx] * amp * panR;
    }
  };

  const hasNarrationClips =
    Boolean(doc.narration) &&
    (doc.sfx ?? []).some((s) => s?.name === doc.narration && !s.muted && !mutedTracks.has(s.track));
  if (doc.voice !== false && !hasNarrationClips && ctx?.projectDir) {
    const voicePath = join(ctx.projectDir, "assets/public/agent/full_voice.wav");
    if (existsSync(voicePath)) {
      mixClip(voicePath, 0, cappedDur, 0, Number.isFinite(doc.voiceGain) ? doc.voiceGain : 0);
    }
  }

  for (const b of doc.beds ?? []) {
    if (!b || b.muted || (b.track && mutedTracks.has(b.track))) continue;
    const f = resolveAudio(b.name);
    const tg = b.track ? (trGain.get(b.track) ?? 0) : 0;
    mixClip(f, b.from, b.to, b.start ?? 0, (b.gain ?? 0) + tg, {
      rate: b.rate,
      fadeIn: b.fadeIn,
      fadeOut: b.fadeOut,
      gainKeys: b.gainKeys,
      pan: b.pan,
      loop: true,
    });
  }

  for (const s of doc.sfx ?? []) {
    if (!s || s.muted || (s.track && mutedTracks.has(s.track))) continue;
    const f = resolveAudio(s.name);
    if (!f || !existsSync(f)) continue;
    const tg = s.track ? (trGain.get(s.track) ?? 0) : 0;
    let len = s.length;
    if (!Number.isFinite(len) || len <= 0) {
      const pcm = decodeAudioPcm(f, { targetSampleRate: sr });
      len = Math.max(0, (pcm.duration - (s.start ?? 0)) / (s.rate || 1));
    }
    mixClip(f, s.at, s.at + len, s.start ?? 0, (s.gain ?? 0) + tg, {
      rate: s.rate,
      fadeIn: s.fadeIn,
      fadeOut: s.fadeOut,
      gainKeys: s.gainKeys,
      pan: s.pan,
      loop: false,
    });
  }

  return { sampleRate: sr, channelData: [left, right], activeSources, duration: cappedDur };
};

const simulateDriveAndLimiter = (channelData, driveDb, limitLin = 0.45) => {
  const driveLin = 10 ** (driveDb / 20);
  return channelData.map((ch) => {
    const out = new Float32Array(ch.length);
    for (let i = 0; i < ch.length; i++) {
      const v = ch[i] * driveLin;
      if (v > limitLin) out[i] = limitLin;
      else if (v < -limitLin) out[i] = -limitLin;
      else out[i] = v;
    }
    return out;
  });
};

const validatePresetName = (rawName) => {
  const name = String(rawName ?? "").trim();
  if (!PRESET_NAME_RE.test(name) || FORBIDDEN_KEYS.has(name) || name === "." || name === "..") {
    throw new UsageError(
      `Invalid preset name "${rawName}": use safe letters, digits, _, ., - (no "."/".." or reserved keys)`,
    );
  }
  return name;
};

const audioPresetsFileOf = (ctx) => {
  if (!ctx?.projectDir) throw new OpError("projectDir is required to manage .studio/audio-presets.json", "NO_PROJECT");
  return assertInsideDir(ctx.projectDir, ".studio/audio-presets.json", "Audio presets file");
};

const readCustomAudioPresets = (ctx) => {
  if (!ctx?.projectDir) return Object.create(null);
  const file = audioPresetsFileOf(ctx);
  if (!existsSync(file)) return Object.create(null);
  const raw = JSON.parse(stripBom(readFileSync(file, "utf8")));
  assertSafeInput(raw, new Set(), ".studio/audio-presets.json");
  const out = Object.create(null);
  if (isPlainObject(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      if (!FORBIDDEN_KEYS.has(k) && k !== "." && k !== "..") out[k] = v;
    }
  }
  return out;
};

const validateFilterList = (filters) => {
  if (!Array.isArray(filters) || filters.length === 0) {
    throw new UsageError("filters must be a non-empty array of ffmpeg filter strings");
  }
  for (const f of filters) {
    if (typeof f !== "string" || !ALLOWED_AUDIO_FILTER.test(f)) {
      throw new UsageError(`Unsafe or unsupported ffmpeg audio filter: ${JSON.stringify(f)}`);
    }
  }
  return filters;
};

export const registerR2AudioExtrasCommands = (registry) => {
  registry.register({
    id: "audio.peak",
    namespace: "audio",
    summary: "Measure peak dBFS, true-peak dBTP, integrated/short-term LUFS, and LRA per clip, track, or span",
    effect: "read",
    params: {
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      track: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      from: { type: "time", required: false },
      to: { type: "time", required: false },
      audioPath: { type: "string", required: false },
      fast: { type: "boolean", default: true },
      clock: { type: "string", default: "scene" },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      assertSafeInput(params);
      if ((params.from !== undefined) !== (params.to !== undefined)) {
        throw new UsageError('audio.peak requires both "from" and "to" when filtering a time span');
      }
      const from =
        params.from !== undefined ? await resolveTimeSec(params.from, ctx, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await resolveTimeSec(params.to, ctx, params.clock) : Infinity;
      if (Number.isFinite(from) && Number.isFinite(to) && to <= from) {
        throw new UsageError("audio.peak requires to > from");
      }

      const { doc } = await readSoundDoc(ctx);
      const resolveAudio = openProjectSoundResolver(ctx);
      const trGain = trackGainMap(doc);

      if (
        params.audioPath &&
        !params.id &&
        !params.clip &&
        !params.track &&
        !params.list &&
        params.index === undefined
      ) {
        const audioFile = resolveAudioPathSafe(ctx, params.audioPath);
        const start = Number.isFinite(from) ? from : 0;
        const duration = Number.isFinite(to) && Number.isFinite(from) ? to - from : undefined;
        const m = measureAudioSpan(audioFile, { start, duration, fast: params.fast });
        return {
          changed: [],
          result: {
            clips: [],
            summary: {
              count: 1,
              measuredCount: 1,
              peakDbfs: m.samplePeakDb,
              truePeakDbtp: m.truePeakDbTp,
              integratedLufs: m.integratedLufs,
              shortTermLufs: m.shortTermLufs,
              lra: m.lra,
              duration: m.duration,
            },
          },
        };
      }

      const selected = resolveSelectedClips(doc, params)
        .map(({ list, index, clip }) => {
          const audioFile = params.audioPath
            ? resolveAudioPathSafe(ctx, params.audioPath)
            : resolveAudio(clip.name);
          const [s, e] = clipSpan(clip, list, audioFile);
          return { list, index, clip, audioFile, s, e };
        })
        .filter(({ s, e }) => {
          if (e === null) return s < to - 1e-9;
          return e > from + 1e-9 && s < to - 1e-9;
        });

      const clips = [];
      for (const { list, index, clip, audioFile, s, e } of selected) {
        const spanStart = Math.max(s, from);
        const spanEnd = e !== null ? Math.min(e, to) : to;
        const rate = Number.isFinite(clip.rate) && clip.rate > 0 ? clip.rate : 1;
        const srcStart = Math.max(0, (clip.start ?? 0) + (spanStart - s) * rate);
        const srcDur =
          Number.isFinite(spanEnd) && Number.isFinite(spanStart) && spanEnd > spanStart
            ? (spanEnd - spanStart) * rate
            : undefined;
        if (!audioFile || !existsSync(audioFile)) {
          clips.push({
            list,
            index,
            id: clip.id ?? null,
            name: clip.name,
            track: clip.track ?? null,
            skipped: true,
            reason: `audio file not found for "${clip.name}"`,
          });
          continue;
        }
        const m = measureAudioSpan(audioFile, { start: srcStart, duration: srcDur, fast: params.fast });
        const clipGain = clip.gain ?? 0;
        const trackGain = clip.track ? (trGain.get(clip.track) ?? 0) : 0;
        const totalGain = round2(clipGain + trackGain);
        clips.push({
          list,
          index,
          id: clip.id ?? null,
          name: clip.name,
          track: clip.track ?? null,
          from: round3(spanStart),
          to: Number.isFinite(spanEnd) ? round3(spanEnd) : round3(spanStart + m.duration),
          clipGain,
          trackGain,
          totalGain,
          peakDbfs: m.samplePeakDb,
          truePeakDbtp: m.truePeakDbTp,
          integratedLufs: m.integratedLufs,
          shortTermLufs: m.shortTermLufs,
          lra: m.lra,
          effectivePeakDbfs: addDb(m.samplePeakDb, totalGain),
          effectiveTruePeakDbtp: addDb(m.truePeakDbTp, totalGain),
          effectiveIntegratedLufs: m.integratedLufs !== null ? addDb(m.integratedLufs, totalGain) : null,
          effectiveShortTermLufs: m.shortTermLufs !== null ? addDb(m.shortTermLufs, totalGain) : null,
          skipped: false,
        });
      }

      const ok = clips.filter((c) => !c.skipped);
      const maxOf = (arr, k) => {
        const vals = arr.map((x) => x[k]).filter((v) => typeof v === "number" && Number.isFinite(v));
        return vals.length ? round2(Math.max(...vals)) : FLOOR_DB;
      };
      const lufsVals = ok.map((c) => c.effectiveIntegratedLufs).filter((v) => v !== null && Number.isFinite(v));
      const stVals = ok.map((c) => c.effectiveShortTermLufs).filter((v) => v !== null && Number.isFinite(v));
      const lraVals = ok.map((c) => c.lra).filter((v) => typeof v === "number" && Number.isFinite(v));

      return {
        changed: [],
        result: {
          clips,
          summary: {
            count: clips.length,
            measuredCount: ok.length,
            maxPeakDbfs: maxOf(ok, "peakDbfs"),
            maxTruePeakDbtp: maxOf(ok, "truePeakDbtp"),
            maxEffectivePeakDbfs: maxOf(ok, "effectivePeakDbfs"),
            maxEffectiveTruePeakDbtp: maxOf(ok, "effectiveTruePeakDbtp"),
            integratedLufs: lufsVals.length ? round2(Math.max(...lufsVals)) : null,
            shortTermLufs: stVals.length ? round2(Math.max(...stVals)) : null,
            lra: lraVals.length ? round2(Math.max(...lraVals)) : 0,
          },
        },
      };
    },
  });

  registry.register({
    id: "audio.gain",
    namespace: "audio",
    summary: "Set, adjust, or peak-normalize clip gain(s) while preserving relative mix ratios in normalizeMax",
    effect: "write",
    params: {
      targets: { type: "array", required: false },
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      track: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      mode: {
        type: "string",
        enum: ["set", "adjust", "normalizeMax", "normalizeAll"],
        default: "adjust",
      },
      db: { type: "number", required: false },
      targetDb: { type: "number", required: false },
      ceilingDb: { type: "number", required: false },
      useTruePeak: { type: "boolean", default: true },
      audioPath: { type: "string", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      assertSafeInput(params);
      const hasSelector = Boolean(
        params.targets !== undefined ||
          params.id ||
          params.clip ||
          params.track ||
          params.list ||
          params.index !== undefined,
      );
      if (!hasSelector) {
        throw new UsageError("audio.gain requires a clip selector (targets, id, clip, track, list, or index)");
      }

      const mode = params.mode ?? "adjust";
      if ((mode === "set" || mode === "adjust") && params.db === undefined) {
        throw new UsageError(`audio.gain mode "${mode}" requires "db"`);
      }

      const { version, doc } = await readSoundDoc(ctx);
      const refs = resolveSelectedClips(doc, params);
      if (refs.length === 0) {
        throw new OpError("No matching clips found for audio.gain", "NOT_FOUND");
      }

      const resolveAudio = openProjectSoundResolver(ctx);
      const ceilingDb = params.ceilingDb;
      const targetDb = params.targetDb ?? params.db ?? ceilingDb ?? MIX_CEILING;

      const measurePeakForRef = (ref) => {
        const audioFile = params.audioPath
          ? resolveAudioPathSafe(ctx, params.audioPath)
          : resolveAudio(ref.clip.name);
        if (!audioFile || !existsSync(audioFile)) return null;
        const [s, e] = clipSpan(ref.clip, ref.list, audioFile);
        const rate = Number.isFinite(ref.clip.rate) && ref.clip.rate > 0 ? ref.clip.rate : 1;
        const m = measureAudioSpan(audioFile, {
          start: ref.clip.start ?? 0,
          duration: e !== null && e > s ? (e - s) * rate : undefined,
          fast: true,
        });
        const rawPeak = params.useTruePeak ? m.truePeakDbTp : m.samplePeakDb;
        return Number.isFinite(rawPeak) ? rawPeak : null;
      };

      const updates = [];
      if (mode === "normalizeMax") {
        const peaks = refs.map((ref) => {
          const rawPeak = measurePeakForRef(ref);
          if (rawPeak === null) {
            throw new OpError(`Audio file not found or silent for "${ref.clip.name}"`, "MISSING_MEDIA");
          }
          const currentGain = ref.clip.gain ?? 0;
          return { ref, rawPeak, currentGain, effectivePeak: rawPeak + currentGain };
        });
        const maxEffectivePeak = Math.max(...peaks.map((p) => p.effectivePeak));
        let delta = targetDb - maxEffectivePeak;
        if (ceilingDb !== undefined) {
          delta = Math.min(delta, ceilingDb - maxEffectivePeak);
        }
        delta = round3(delta);
        for (const p of peaks) {
          const prevGain = p.currentGain;
          offsetGain(p.ref.clip, delta);
          updates.push({
            list: p.ref.list,
            id: p.ref.clip.id ?? null,
            name: p.ref.clip.name,
            previousGain: prevGain,
            delta,
            newGain: p.ref.clip.gain,
            rawPeakDb: p.rawPeak,
            predictedPeakDb: round2(p.rawPeak + p.ref.clip.gain),
          });
        }
      } else {
        for (const ref of refs) {
          const prevGain = ref.clip.gain ?? 0;
          let delta = mode === "set" ? params.db - prevGain : (params.db ?? 0);
          let rawPeak = null;
          if (mode === "normalizeAll") {
            rawPeak = measurePeakForRef(ref);
            if (rawPeak === null) {
              throw new OpError(`Audio file not found or silent for "${ref.clip.name}"`, "MISSING_MEDIA");
            }
            delta = targetDb - (rawPeak + prevGain);
          } else if (ceilingDb !== undefined) {
            rawPeak = measurePeakForRef(ref);
          }
          if (ceilingDb !== undefined && rawPeak !== null) {
            delta = Math.min(delta, ceilingDb - (rawPeak + prevGain));
          }
          delta = round3(delta);
          offsetGain(ref.clip, delta);
          updates.push({
            list: ref.list,
            id: ref.clip.id ?? null,
            name: ref.clip.name,
            previousGain: prevGain,
            delta,
            newGain: ref.clip.gain,
            ...(rawPeak !== null
              ? { rawPeakDb: rawPeak, predictedPeakDb: round2(rawPeak + ref.clip.gain) }
              : {}),
          });
        }
      }

      const dryRun = isDryRunCtx(params, ctx);
      const skipStage = Boolean(params?.dryRun && !ctx?.dryRun);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: skipStage ? [] : ["sound"],
        result: {
          mode,
          count: updates.length,
          updates,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.mix.normalize",
    namespace: "audio",
    summary: "Sample pre-limiter mix peak and converge audio.json lufs and drive within true-peak ceiling",
    effect: "write",
    params: {
      targetLufs: { type: "number", default: -14 },
      ceilingDbtp: { type: "number", default: MIX_CEILING },
      maxPasses: { type: "number", default: 3 },
      maxDrive: { type: "number", default: 12 },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      assertSafeInput(params);
      const maxPasses = Math.trunc(params.maxPasses ?? 3);
      if (maxPasses < 1 || maxPasses > 10) {
        throw new UsageError("maxPasses must be between 1 and 10");
      }
      const targetLufs = params.targetLufs ?? -14;
      const ceilingDbtp = params.ceilingDbtp ?? MIX_CEILING;
      const maxDrive = params.maxDrive ?? 12;

      const { version, doc } = await readSoundDoc(ctx);
      const edit = ctx?.projectDir ? readEditConfig(ctx.projectDir) : {};
      const clipEndMax = Math.max(
        1,
        typeof edit.end === "number" ? edit.end : 0,
        ...(doc.beds ?? []).map((b) => b.to ?? 0),
        ...(doc.sfx ?? []).map((s) => (s.at ?? 0) + (s.length ?? 1)),
      );

      const mix = renderPreLimiterMixPcm(doc, ctx, clipEndMax);
      const preStats = measureLoudnessFromPcm(mix.channelData, mix.sampleRate);

      let drive = Number.isFinite(doc.drive) ? doc.drive : 0;
      const history = [];
      let converged = false;
      let finalStats = preStats;
      let heldDb = 0;

      if (mix.activeSources > 0 && preStats.integratedLufs !== null) {
        for (let pass = 1; pass <= maxPasses; pass++) {
          const limited = simulateDriveAndLimiter(mix.channelData, drive, 0.45);
          const stats = measureLoudnessFromPcm(limited, mix.sampleRate);
          finalStats = stats;
          if (stats.integratedLufs === null || !Number.isFinite(stats.truePeakDbTp)) {
            history.push({ pass, drive: round2(drive), integratedLufs: null, truePeakDbTp: stats.truePeakDbTp, heldDb: 0 });
            break;
          }
          const wantGain = targetLufs - stats.integratedLufs;
          const headroom = ceilingDbtp - stats.truePeakDbTp;
          const appliedGain = Math.min(wantGain, headroom);
          heldDb = round2(Math.max(0, wantGain - appliedGain));
          history.push({
            pass,
            drive: round2(drive),
            integratedLufs: stats.integratedLufs,
            truePeakDbTp: stats.truePeakDbTp,
            linearGainDb: round2(appliedGain),
            heldDb,
          });
          if (heldDb <= 0.25) {
            converged = true;
            break;
          }
          const nextDrive = Math.max(-12, Math.min(maxDrive, drive + Math.min(6, heldDb * 1.5)));
          if (Math.abs(nextDrive - drive) < 0.05) {
            drive = round2(nextDrive);
            break;
          }
          drive = round2(nextDrive);
        }
      } else {
        converged = true;
      }

      doc.lufs = round2(targetLufs);
      doc.drive = round2(drive);
      const dryRun = isDryRunCtx(params, ctx);
      const skipStage = Boolean(params?.dryRun && !ctx?.dryRun);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: skipStage ? [] : ["sound"],
        result: {
          lufs: doc.lufs,
          drive: doc.drive,
          ceilingDbtp,
          passes: history.length,
          converged,
          heldDb,
          activeSources: mix.activeSources,
          preLimiter: {
            samplePeakDb: preStats.samplePeakDb,
            truePeakDbTp: preStats.truePeakDbTp,
            integratedLufs: preStats.integratedLufs,
          },
          postLimiter: {
            truePeakDbTp: finalStats.truePeakDbTp,
            integratedLufs: finalStats.integratedLufs,
          },
          history,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.essential.presets",
    namespace: "audio",
    summary: "List built-in and custom (.studio/audio-presets.json) Essential Sound presets",
    effect: "read",
    params: {
      role: { type: "string", required: false },
    },
    async run(params, ctx) {
      assertSafeInput(params);
      const custom = readCustomAudioPresets(ctx);
      const merged = new Map();
      for (const [k, v] of Object.entries(BUILTIN_AUDIO_PRESETS)) {
        merged.set(k, { ...v, source: "builtin" });
      }
      for (const [k, v] of Object.entries(custom)) {
        if (isPlainObject(v) && Array.isArray(v.filters)) {
          merged.set(k, {
            name: k,
            role: v.role ?? "custom",
            description: v.description ?? "",
            filters: v.filters,
            source: "custom",
          });
        }
      }
      let presets = [...merged.values()];
      if (params.role) {
        presets = presets.filter((p) => p.role === params.role);
      }
      return {
        changed: [],
        result: {
          count: presets.length,
          presets,
        },
      };
    },
  });

  registry.register({
    id: "audio.essential.apply",
    namespace: "audio",
    summary: "Apply a built-in or custom Essential Sound filter recipe to a track or clip",
    effect: "write",
    params: {
      target: { type: "string", enum: ["track", "clip"], required: true },
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      preset: { type: "string", required: true },
      mode: { type: "string", enum: ["replace", "append"], default: "replace" },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      assertSafeInput(params);
      const presetName = validatePresetName(params.preset);
      const custom = readCustomAudioPresets(ctx);
      const recipe = Object.hasOwn(custom, presetName)
        ? custom[presetName]
        : Object.hasOwn(BUILTIN_AUDIO_PRESETS, presetName)
          ? BUILTIN_AUDIO_PRESETS[presetName]
          : null;
      if (!recipe || !Array.isArray(recipe.filters)) {
        throw new OpError(`Essential Sound preset not found: "${presetName}"`, "NOT_FOUND");
      }
      const filters = validateFilterList(recipe.filters);

      const { version, doc } = await readSoundDoc(ctx);
      let appliedTarget;
      let targetObj;
      if (params.target === "track") {
        const key = params.id ?? params.clip;
        if (!key) throw new UsageError('audio.essential.apply with target="track" requires "id"');
        const tr = findTrack(doc, key);
        if (!tr) throw new OpError(`Track not found: "${key}"`, "NOT_FOUND");
        targetObj = tr;
        appliedTarget = { target: "track", id: tr.id, name: tr.name };
      } else {
        const ref = findClipRef(doc, params);
        targetObj = ref.clip;
        appliedTarget = { target: "clip", list: ref.list, index: ref.index, id: ref.clip.id ?? null, name: ref.clip.name };
      }

      const prevFilters = Array.isArray(targetObj.filters) ? targetObj.filters : [];
      targetObj.filters = params.mode === "append" ? [...prevFilters, ...filters] : [...filters];

      const dryRun = isDryRunCtx(params, ctx);
      const skipStage = Boolean(params?.dryRun && !ctx?.dryRun);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: skipStage ? [] : ["sound"],
        result: {
          ...appliedTarget,
          preset: presetName,
          mode: params.mode,
          filters: targetObj.filters,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.essential.save",
    namespace: "audio",
    summary: "Validate and save a custom Essential Sound preset to .studio/audio-presets.json",
    effect: "write",
    params: {
      name: { type: "string", required: true },
      role: { type: "string", default: "custom" },
      filters: { type: "array", required: true },
      description: { type: "string", default: "" },
      dryRun: { type: "boolean", required: false },
    },
    async run(params, ctx) {
      assertSafeInput(params);
      const name = validatePresetName(params.name);
      const filters = validateFilterList(params.filters);
      const file = audioPresetsFileOf(ctx);
      const existing = readCustomAudioPresets(ctx);
      const preset = {
        name,
        role: params.role ?? "custom",
        description: params.description ?? "",
        filters: [...filters],
        updatedAt: new Date().toISOString(),
      };
      const next = Object.create(null);
      for (const [k, v] of Object.entries(existing)) {
        if (!FORBIDDEN_KEYS.has(k) && k !== "." && k !== "..") next[k] = v;
      }
      next[name] = preset;
      const dryRun = isDryRunCtx(params, ctx);
      if (!dryRun) {
        atomicWriteJsonSync(file, next, { compact: false });
      }
      return {
        changed: [],
        result: {
          saved: true,
          preset,
          file,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.essential.delete",
    namespace: "audio",
    summary: "Delete a custom Essential Sound preset from .studio/audio-presets.json",
    effect: "write",
    params: {
      name: { type: "string", required: true },
      dryRun: { type: "boolean", required: false },
    },
    async run(params, ctx) {
      assertSafeInput(params);
      const name = validatePresetName(params.name);
      const file = audioPresetsFileOf(ctx);
      const existing = readCustomAudioPresets(ctx);
      if (!Object.hasOwn(existing, name)) {
        throw new OpError(`Custom audio preset "${name}" not found`, "NOT_FOUND");
      }
      const next = Object.create(null);
      for (const [k, v] of Object.entries(existing)) {
        if (k !== name && !FORBIDDEN_KEYS.has(k) && k !== "." && k !== "..") next[k] = v;
      }
      const dryRun = isDryRunCtx(params, ctx);
      if (!dryRun) {
        atomicWriteJsonSync(file, next, { compact: false });
      }
      return {
        changed: [],
        result: {
          deleted: true,
          name,
          file,
          dryRun,
        },
      };
    },
  });
};
