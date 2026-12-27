import { SMALL_SOUND } from "../core/device";
import { DURATION } from "../core/filmMeta";
import { FileRequestError, getFile } from "../core/net";
import { S, wake } from "../core/state";
import { get, say } from "../core/store";
import { type LaneGroup, lanePick, setLaneGroups } from "../options/options";
import { ATTACK, RELEASE } from "./brickwall";
import brickwall from "./brickwall.worklet.ts?worker&url";
import {
  addModule,
  addPlayer,
  audioClock,
  getAudio,
  getAudioCtx,
  hasAudio,
  LOOKAHEAD,
  onAudioReady,
  STEREO,
  track,
  type Window,
} from "./clock";
import { duckCorners, duckGain, duckWindows } from "./duck";
import { envelope, envelopePoints } from "./envelope";
import { coefficients, widthOf } from "./eq";
import { type GainKey, scheduleGain } from "./gain";
import {
  generateImpulseResponse,
  isPresetSpace,
  normalizeStereoIr,
  resolveClipReverb,
  type ResolvedReverb,
  SPACE_PRESETS,
} from "./ir";
import { loopSources } from "./loop";
import {
  clearProcessed,
  decodedProcessedKeys,
  loadProcessed,
  needsProcessing,
  planProcessed,
  processed,
  type ProcessSpec,
  processSpec,
  processStatus,
  releaseFailedProcessedReads,
  releaseTemporaryProcessed,
  retainProcessed,
} from "./processed";
import { pictureTimeAt, type SceneTargetSampler, type SceneTargetSpan } from "./scene-spatial";
import { type ClipRef } from "./slice";
import type { Lanes, LibraryItem } from "./sound";
import {
  type CameraPose,
  computeSpatialParams,
  isSpatialActive,
  offsetPosition,
  type SpatialSpec,
  type Vec3,
} from "./spatial";

interface Source {
  lanes: () => Lanes | null;
  library: () => LibraryItem[];
  durationOf?: (name: string) => number | undefined;
  span: (c: ClipRef) => [number, number];
  voice: () => { s: number; e: number }[];
  camPose?: (t: number, opts?: { offline?: boolean }) => CameraPose;
  prepareTargets?: (
    spans: readonly SceneTargetSpan[],
    signal?: AbortSignal,
  ) => Promise<SceneTargetSampler | undefined>;
  targetPos?: (name: string, t: number, opts?: { offline?: boolean }) => Vec3 | null;
}
interface Clip {
  key: string;
  name: string;
  t0: number;
  t1: number;
  start: number;
  length?: number;
  loop: boolean;
  db: number;
  gainKeys?: GainKey[];
  fadeIn: number;
  fadeOut: number;
  duck: number;
  pan: number;
  filters: string[];
  process?: ProcessSpec;
  reverb?: ResolvedReverb | null;
  spatial?: SpatialSpec;
}
interface Sound {
  buf: AudioBuffer;
  mean: number;
  sliceStart?: number;
  full?: boolean;
  coversEnd?: boolean;
}

const connectFallbackLimiter = (ctx: BaseAudioContext, drive: GainNode, out: AudioNode) => {
  if (typeof ctx.createDynamicsCompressor === "function") {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -1;
    comp.knee.value = 0;
    comp.ratio.value = 20;
    comp.attack.value = 0.001;
    comp.release.value = 0.05;
    drive.connect(comp).connect(out);
  } else {
    drive.connect(out);
  }
};

const stage = (ctx: BaseAudioContext, out: AudioNode) => {
  const bus = ctx.createGain(),
    drive = ctx.createGain();
  bus.connect(drive);
  const ready =
    ctx.audioWorklet && typeof AudioWorkletNode !== "undefined"
      ? addModule(ctx, brickwall)
          .then(() => {
            drive
              .connect(new AudioWorkletNode(ctx, "brickwall", { ...STEREO, outputChannelCount: [2] }))
              .connect(out);
          })
          .catch((err) => {
            console.warn(
              "[live-studio] brickwall AudioWorklet unavailable, using fallback limiter:",
              err,
            );
            connectFallbackLimiter(ctx, drive, out);
          })
      : Promise.resolve().then(() => {
          console.warn(
            "[live-studio] AudioWorklet unavailable on this origin, using fallback limiter",
          );
          connectFallbackLimiter(ctx, drive, out);
        });
  return { bus, drive, ready };
};
type AudioGraph = {
  fromMix: GainNode;
  routed: MediaElementAudioSourceNode;
  liveStage: ReturnType<typeof stage> | null;
};

type RoutingState =
  | { status: "idle" }
  | {
      status: "attached";
      live: boolean;
      source: Source;
      unsubAudio: () => void;
      graph: AudioGraph | null;
    };

let routing: RoutingState = { status: "idle" };

const isLiveOn = (): boolean => routing.status === "attached" && routing.live;
const liveSource = (): Source | null => (routing.status === "attached" ? routing.source : null);
const currentLiveStage = (): ReturnType<typeof stage> | null =>
  routing.status === "attached" ? (routing.graph?.liveStage ?? null) : null;

const ensureAudioGraph = (): AudioGraph => {
  if (routing.status === "attached" && routing.graph) return routing.graph;
  const { ctx } = getAudio();
  const fromMix = ctx.createGain();
  const routed = ctx.createMediaElementSource(S.el.audio);
  routed.connect(fromMix);
  const graph: AudioGraph = { fromMix, routed, liveStage: null };
  if (routing.status === "attached") routing.graph = graph;
  return graph;
};

const getLive = () => {
  const existing = currentLiveStage();
  if (existing) return existing;
  const { ctx, master } = getAudio();
  const existingAfterAudio = currentLiveStage();
  if (existingAfterAudio) return existingAfterAudio;
  const created = stage(ctx, master);
  const l = liveSource()?.lanes();
  if (l) created.drive.gain.value = 10 ** (Number(l.drive ?? 0) / 20);
  if (routing.status === "attached") {
    const graph = ensureAudioGraph();
    graph.liveStage = created;
  }
  return created;
};

const levelMix = () => {
  if (routing.status !== "attached" || !routing.graph) return;
  const a = S.el.audio,
    v = a.muted ? 0 : a.volume;
  routing.graph.fromMix.gain.value = v > 0 && !get().solo.length ? 1 / v : 0;
};
const ensureRouting = () => {
  const { master } = getAudio();
  const graph = ensureAudioGraph();
  graph.fromMix.disconnect();
  graph.fromMix.connect(isLiveOn() ? getLive().bus : master);
  levelMix();
};

const sounds = new Map<string, Promise<Sound | null>>(),
  ready = new Map<string, Sound>();
const slicesByName = new Map<string, Set<string>>();
const soundMetadata = new Map<string, { duration: number; mean: number }>();
const soundFailures = new Map<string, "missing" | "retryable">();
const DECODED_AUDIO_BUDGET = 64 * 1024 * 1024;
const SLICE_MIN_FILE_DURATION = 30;
const SLICE_MAX_COVERAGE = 0.6;
const SLICE_MARGIN = 5;
const bufferBytes = (buf: AudioBuffer) => buf.length * buf.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
let totalReadyBytes = 0;
let plannedSounds = new Set<string>();
let mixDecoded: { url: string; buf: Promise<AudioBuffer | null>; bytes: number } | null = null;
let mixDecodedBytes = 0;
let mixDecodedActive = 0;
const dropMixDecoded = () => {
  mixDecoded = null;
  mixDecodedBytes = 0;
};

const sliceKeyName = (key: string) => {
  const at = key.indexOf("@");
  return at >= 0 ? key.slice(0, at) : null;
};

const setReady = (key: string, sound: Sound) => {
  const prev = ready.get(key);
  if (prev) totalReadyBytes -= bufferBytes(prev.buf);
  ready.set(key, sound);
  totalReadyBytes += bufferBytes(sound.buf);
};

const deleteReady = (key: string) => {
  const prev = ready.get(key);
  if (prev) totalReadyBytes -= bufferBytes(prev.buf);
  ready.delete(key);
  const name = sliceKeyName(key);
  if (!name) return;
  const set = slicesByName.get(name);
  if (!set) return;
  set.delete(key);
  if (set.size === 0) slicesByName.delete(name);
};

const registerSliceKey = (name: string, key: string) => {
  let set = slicesByName.get(name);
  if (!set) {
    set = new Set();
    slicesByName.set(name, set);
  }
  set.add(key);
};

const dropSubsumedSlices = (
  name: string,
  sliceStart: number,
  sliceEnd: number,
  keepKey: string,
  full: boolean,
) => {
  const set = slicesByName.get(name);
  if (!set) return;
  for (const oldKey of set) {
    if (oldKey === keepKey) continue;
    if (full) {
      deleteReady(oldKey);
      continue;
    }
    const old = ready.get(oldKey);
    if (!old) {
      set.delete(oldKey);
      continue;
    }
    const oldStart = old.sliceStart ?? 0;
    const oldEnd = oldStart + old.buf.duration;
    if (sliceStart <= oldStart + 1e-4 && sliceEnd >= oldEnd - 1e-4) {
      deleteReady(oldKey);
    }
  }
  if (set.size === 0) slicesByName.delete(name);
};

const trimDecoded = () => {
  if (totalReadyBytes + mixDecodedBytes <= DECODED_AUDIO_BUDGET) return;
  let unpinnedBytes = mixDecodedBytes;
  for (const [key, sound] of ready) {
    if (!plannedSounds.has(key)) unpinnedBytes += bufferBytes(sound.buf);
  }
  if (unpinnedBytes <= DECODED_AUDIO_BUDGET) return;
  if (mixDecoded && !mixDecodedActive && mixDecodedBytes > 0) {
    unpinnedBytes -= mixDecodedBytes;
    dropMixDecoded();
  }
  for (const [key, sound] of ready) {
    if (unpinnedBytes <= DECODED_AUDIO_BUDGET || ready.size === 1) break;
    if (plannedSounds.has(key)) continue;
    deleteReady(key);
    unpinnedBytes -= bufferBytes(sound.buf);
  }
};

const cachedSound = (key: string) => {
  const sound = ready.get(key);
  if (sound) {
    ready.delete(key);
    ready.set(key, sound);
  }
  return sound;
};

interface SlicePlan {
  start: number;
  dur: number;
  key: string;
}

const clipSliceBounds = (c: Clip) => {
  const needStart = Math.max(0, c.start);
  const usedLen = Math.max(0, c.t1 - c.t0);
  const needEnd = needStart + usedLen;
  const fileDuration = liveSource()?.durationOf?.(c.name) ?? soundMetadata.get(c.name)?.duration;
  const requireFull = c.loop && (fileDuration === undefined || needEnd > fileDuration + 1e-4);
  return { needStart, needEnd, fileDuration, requireFull };
};

const planClipSlice = (c: Clip): SlicePlan | null => {
  if (SMALL_SOUND) return null;
  const { needStart, needEnd, fileDuration, requireFull } = clipSliceBounds(c);
  if (requireFull || fileDuration === undefined || fileDuration <= SLICE_MIN_FILE_DURATION) {
    return null;
  }
  const winStart = Math.max(0, Math.floor(needStart - SLICE_MARGIN));
  const winEnd = Math.min(fileDuration, Math.ceil(needEnd + SLICE_MARGIN));
  const winDur = Math.max(0.5, winEnd - winStart);
  if (winDur / fileDuration >= SLICE_MAX_COVERAGE) return null;
  return { start: winStart, dur: winDur, key: `${c.name}@${winStart}:${winDur}` };
};

const coversClipRange = (sound: Sound, needStart: number, needEnd: number, requireFull: boolean) => {
  if (sound.full !== false) return true;
  if (requireFull) return false;
  const s0 = sound.sliceStart ?? 0;
  const startOk = s0 <= needStart + 1e-4;
  const endOk = Boolean(sound.coversEnd) || s0 + sound.buf.duration >= needEnd - 1e-4;
  return startOk && endOk;
};

const findCoveringSound = (c: Clip): { key: string; sound: Sound } | null => {
  const full = cachedSound(c.name);
  if (full) return { key: c.name, sound: full };
  const { needStart, needEnd, requireFull } = clipSliceBounds(c);
  if (requireFull) return null;
  const set = slicesByName.get(c.name);
  if (!set) return null;
  for (const key of set) {
    const sound = ready.get(key);
    if (!sound) {
      set.delete(key);
      continue;
    }
    if (coversClipRange(sound, needStart, needEnd, false)) {
      ready.delete(key);
      ready.set(key, sound);
      return { key, sound };
    }
  }
  if (set.size === 0) slicesByName.delete(c.name);
  return null;
};

const failedAudioReads = new Set<() => void>();
export const rememberFailedAudioRead = (error: unknown, release: () => void): null => {
  if (error instanceof FileRequestError && error.retryable) failedAudioReads.add(release);
  return null;
};
export const releaseFailedAudioReads = () => {
  for (const release of failedAudioReads) release();
  failedAudioReads.clear();
  releaseFailedProcessedReads();
};

const loadRequest = (name: string, slice?: SlicePlan) => {
  const fullCached = cachedSound(name);
  if (fullCached) return Promise.resolve(fullCached);
  const key = slice ? slice.key : name;
  if (slice) {
    const sliceCached = cachedSound(key);
    if (sliceCached) return Promise.resolve(sliceCached);
    const fullPending = sounds.get(name);
    if (fullPending) return fullPending;
  }
  if (!sounds.has(key)) {
    const base = `/api/sfx/${encodeURIComponent(name)}.${SMALL_SOUND ? "webm" : "wav"}`;
    const url = slice ? `${base}?start=${slice.start}&dur=${slice.dur}` : base;
    const job = getFile(url, "interactive")
      .then(async (r) => {
        if (!r.ok) {
          if (sounds.get(key) === job) {
            soundFailures.set(key, "missing");
            if (!slice || r.status === 404) soundFailures.set(name, "missing");
          }
          return null;
        }
        const rawSliceStart = r.headers.get("x-audio-slice-start");
        const parsedStart = rawSliceStart !== null ? Number(rawSliceStart) : NaN;
        const isSliced = rawSliceStart !== null && Number.isFinite(parsedStart) && parsedStart >= 0;
        const sliceStart = isSliced ? parsedStart : 0;
        const rawFullDur = r.headers.get("x-audio-full-duration");
        const fullDur = rawFullDur !== null ? Number(rawFullDur) : NaN;
        const buf = await getAudioCtx().decodeAudioData(await r.arrayBuffer());
        let sum = 0,
          n = 0;
        for (let c = 0; c < buf.numberOfChannels; c++) {
          const d = buf.getChannelData(c);
          for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
          n += d.length;
        }
        const coversEnd =
          !isSliced ||
          (Number.isFinite(fullDur) && fullDur > 0 && sliceStart + buf.duration >= fullDur - 1e-3);
        const s: Sound = {
          buf,
          mean: 10 * Math.log10(sum / n || 1e-12),
          sliceStart,
          full: !isSliced,
          coversEnd,
        };
        if (sounds.get(key) === job) {
          sounds.delete(key);
          soundFailures.delete(key);
          if (!isSliced) {
            setReady(name, s);
            soundMetadata.set(name, { duration: buf.duration, mean: s.mean });
            dropSubsumedSlices(name, 0, buf.duration, name, true);
          } else {
            setReady(key, s);
            registerSliceKey(name, key);
            dropSubsumedSlices(name, sliceStart, sliceStart + buf.duration, key, false);
          }
          trimDecoded();
        }
        return s;
      })
      .catch((error: unknown) => {
        if (sounds.get(key) === job) {
          const retryable = error instanceof FileRequestError && error.retryable;
          soundFailures.set(key, retryable ? "retryable" : "missing");
        }
        return rememberFailedAudioRead(error, () => {
          if (sounds.get(key) !== job) return;
          sounds.delete(key);
          soundFailures.delete(key);
        });
      });
    sounds.set(key, job);
  }
  return sounds.get(key)!;
};

const load = (name: string) => loadRequest(name);
interface RawIrData {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

const irRaw = new Map<string, RawIrData>();
const irBytes = new Map<string, ArrayBuffer | null>();
const irBytePromises = new Map<string, Promise<ArrayBuffer | null>>();
let irCtxBuffers = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
let irDecodePromises = new WeakMap<BaseAudioContext, Map<string, Promise<AudioBuffer | null>>>();
let convolversByBus = new WeakMap<AudioNode, Map<string, ConvolverNode>>();

const loadIrBytes = (space: string): Promise<ArrayBuffer | null> => {
  if (!irBytePromises.has(space)) {
    const job = getFile(`/api/sound/ir?path=${encodeURIComponent(space)}`, "interactive")
      .then(async (r) => {
        const buf = r.ok ? await r.arrayBuffer() : null;
        if (irBytePromises.get(space) === job) irBytes.set(space, buf);
        return buf;
      })
      .catch((error: unknown) => {
        if (irBytePromises.get(space) === job) irBytes.set(space, null);
        return rememberFailedAudioRead(error, () => {
          if (irBytePromises.get(space) !== job) return;
          irBytePromises.delete(space);
          irBytes.delete(space);
          irDecodePromises = new WeakMap();
        });
      });
    irBytePromises.set(space, job);
  }
  return irBytePromises.get(space)!;
};

const resampleChannel = (src: Float32Array, fromRate: number, toRate: number): Float32Array => {
  if (fromRate === toRate || src.length === 0) return new Float32Array(src);
  const outLen = Math.max(1, Math.round((src.length * toRate) / fromRate));
  const out = new Float32Array(outLen);
  const ratio = fromRate / toRate;
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(src.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = src[i0] * (1 - frac) + src[i1] * frac;
  }
  return out;
};

const ensureCustomIrForCtx = (
  ctx: BaseAudioContext,
  space: string,
): Promise<AudioBuffer | null> => {
  if (typeof ctx.createBuffer !== "function") return Promise.resolve(null);
  const cached = irCtxBuffers.get(ctx)?.get(space);
  if (cached) return Promise.resolve(cached);
  let bySpace = irDecodePromises.get(ctx);
  if (!bySpace) {
    bySpace = new Map();
    irDecodePromises.set(ctx, bySpace);
  }
  if (!bySpace.has(space)) {
    bySpace.set(
      space,
      (async () => {
        const bytes = await loadIrBytes(space);
        if (!bytes) return null;
        const decoder =
          typeof ctx.decodeAudioData === "function" ? ctx : hasAudio() ? getAudioCtx() : null;
        if (!decoder) return null;
        const decoded = await decoder.decodeAudioData(bytes.slice(0));
        const ch0 = decoded.getChannelData(0);
        const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : ch0;
        const left = resampleChannel(ch0, decoded.sampleRate, ctx.sampleRate);
        const right = resampleChannel(ch1, decoded.sampleRate, ctx.sampleRate);
        normalizeStereoIr(left, right);
        const audioBuf = ctx.createBuffer(2, left.length, ctx.sampleRate);
        audioBuf.getChannelData(0).set(left);
        audioBuf.getChannelData(1).set(right);
        let ctxMap = irCtxBuffers.get(ctx);
        if (!ctxMap) {
          ctxMap = new Map();
          irCtxBuffers.set(ctx, ctxMap);
        }
        ctxMap.set(space, audioBuf);
        return audioBuf;
      })().catch(() => null),
    );
  }
  return bySpace.get(space)!;
};

const irAudioBufferFor = (ctx: BaseAudioContext, space: string): AudioBuffer | null => {
  if (typeof ctx.createBuffer !== "function") return null;
  let byKey = irCtxBuffers.get(ctx);
  if (byKey?.has(space)) return byKey.get(space)!;

  if (isPresetSpace(space)) {
    if (space === "dry") return null;
    const rawKey = `${space}@${ctx.sampleRate}`;
    let raw = irRaw.get(rawKey);
    if (!raw) {
      raw = generateImpulseResponse(space, ctx.sampleRate);
      irRaw.set(rawKey, raw);
    }
    const audioBuf = ctx.createBuffer(2, raw.left.length, ctx.sampleRate);
    audioBuf.getChannelData(0).set(raw.left);
    audioBuf.getChannelData(1).set(raw.right);
    if (!byKey) {
      byKey = new Map();
      irCtxBuffers.set(ctx, byKey);
    }
    byKey.set(space, audioBuf);
    return audioBuf;
  }

  if (irBytes.get(space) !== null) {
    void ensureCustomIrForCtx(ctx, space).then((buf) => {
      if (buf && isLiveOn() && hasAudio() && ctx === getAudioCtx()) replan();
    });
  }
  return null;
};

const collectCustomSpaces = (l: Lanes): string[] => [
  ...new Set(
    [
      ...(l.reverb ? [l.reverb.space] : []),
      ...(l.spaces ?? []).map((s) => s.space),
      ...l.beds.flatMap((b) => (b.reverb ? [b.reverb.space] : [])),
      ...l.sfx.flatMap((s) => (s.reverb ? [s.reverb.space] : [])),
    ].filter((sp) => sp && !isPresetSpace(sp)),
  ),
];

const preloadReverbIrs = async (custom: string[], ctx?: BaseAudioContext): Promise<boolean> => {
  if (!custom.length) return false;
  if (!ctx) {
    await Promise.all(custom.map(loadIrBytes));
    return false;
  }
  const had = custom.map((sp) => Boolean(irCtxBuffers.get(ctx)?.has(sp)));
  const bufs = await Promise.all(custom.map((sp) => ensureCustomIrForCtx(ctx, sp)));
  return bufs.some((b, i) => Boolean(b) && !had[i]);
};

const sharedConvolver = (
  ctx: BaseAudioContext,
  bus: AudioNode,
  space: string,
): ConvolverNode | null => {
  if (typeof ctx.createConvolver !== "function") return null;
  const buf = irAudioBufferFor(ctx, space);
  if (!buf) return null;
  let bySpace = convolversByBus.get(bus);
  if (!bySpace) {
    bySpace = new Map();
    convolversByBus.set(bus, bySpace);
  }
  let conv = bySpace.get(space);
  if (!conv) {
    conv = ctx.createConvolver();
    conv.normalize = false;
    conv.buffer = buf;
    conv.connect(bus);
    bySpace.set(space, conv);
  }
  return conv;
};

const resetBusConvolvers = (bus: AudioNode | undefined | null) => {
  if (!bus) return;
  const bySpace = convolversByBus.get(bus);
  if (!bySpace) return;
  for (const conv of bySpace.values()) {
    try {
      conv.disconnect();
    } catch {}
  }
  convolversByBus.delete(bus);
};

export const forgetSounds = () => {
  sounds.clear();
  ready.clear();
  totalReadyBytes = 0;
  slicesByName.clear();
  soundMetadata.clear();
  soundFailures.clear();
  dropMixDecoded();
  irRaw.clear();
  irBytes.clear();
  irBytePromises.clear();
  irCtxBuffers = new WeakMap();
  irDecodePromises = new WeakMap();
  stopMixerPreviews();
  const stageNow = currentLiveStage();
  if (stageNow) resetBusConvolvers(stageNow.bus);
  convolversByBus = new WeakMap();
  clearProcessed();
};
export const decoded = (name: string) => load(name).then((s) => s?.buf ?? null);
const hasBackingMix = (l?: Lanes | null) => !isLiveOn() || (l?.voice !== false && !l?.narration);
const mixBuffer = (l?: Lanes | null) => {
  if (!hasBackingMix(l)) return Promise.resolve(null);
  const url = S.el?.audio?.currentSrc;
  if (!url) return Promise.resolve(null);
  if (mixDecoded?.url !== url) {
    dropMixDecoded();
    const entry: { url: string; buf: Promise<AudioBuffer | null>; bytes: number } = {
      url,
      buf: Promise.resolve(null),
      bytes: 0,
    };
    const buf = getFile(url, "interactive")
      .then(async (r) => {
        if (!r.ok) return null;
        const decodedMix = await getAudioCtx().decodeAudioData(await r.arrayBuffer());
        if (mixDecoded === entry) {
          entry.bytes = bufferBytes(decodedMix);
          mixDecodedBytes = entry.bytes;
          trimDecoded();
        }
        return decodedMix;
      })
      .catch((error: unknown) =>
        rememberFailedAudioRead(error, () => {
          if (mixDecoded === entry) dropMixDecoded();
        }),
      );
    entry.buf = buf;
    mixDecoded = entry;
  }
  return mixDecoded.buf;
};

const warned = new Set<string>();
const attach = (ctx: BaseAudioContext, from: AudioNode, spec: string): AudioNode => {
  const sections = coefficients(spec, ctx.sampleRate),
    m = widthOf(spec);
  if (sections)
    return sections.reduce<AudioNode>(
      (tail, { b, a }) => tail.connect(ctx.createIIRFilter(b, a)),
      from,
    );
  if (m !== null) {
    const up = ctx.createGain(),
      split = ctx.createChannelSplitter(2),
      merge = ctx.createChannelMerger(2);
    up.channelCount = 2;
    up.channelCountMode = "explicit";
    from.connect(up).connect(split);
    for (const [side, to, k] of [
      [0, 0, (1 + m) / 2],
      [0, 1, (1 - m) / 2],
      [1, 1, (1 + m) / 2],
      [1, 0, (1 - m) / 2],
    ] as const) {
      const g = ctx.createGain();
      g.gain.value = k;
      split.connect(g, side).connect(merge, 0, to);
    }
    return merge;
  }
  if (!warned.has(spec)) {
    warned.add(spec);
    say(`Audio filter "${spec}" can't play in the studio yet; renders still apply it`, 6000);
  }
  return from;
};

const EMPTY_TRACK_SET = new Set<string>();
const EMPTY_TRACK_DB = new Map<string, number>();
const EMPTY_TRACK_EQ = new Map<string, string[]>();

const clips = (
  l: Lanes,
  { all = false, range, requestRaw = load }: {
    all?: boolean;
    range?: Pick<Window, "now" | "until">;
    requestRaw?: (name: string, at: number, needsBuffer: boolean) => void;
  } = {},
): Clip[] => {
  const out: Clip[] = [];
  const tracks = l.tracks;
  let muted = EMPTY_TRACK_SET;
  let trackDb = EMPTY_TRACK_DB;
  let trackEq = EMPTY_TRACK_EQ;
  if (tracks?.length) {
    muted = new Set();
    trackDb = new Map();
    trackEq = new Map();
    for (const t of tracks) {
      if (t.mute) muted.add(t.id);
      trackDb.set(t.id, t.gain ?? 0);
      trackEq.set(t.id, (t.filters as string[] | undefined) ?? []);
    }
  }
  const solo = all ? [] : get().solo;
  const pick = (e: Parameters<typeof needsProcessing>[0] & {
    name: string;
    gain: number;
    track?: string;
    try?: string[];
    muted?: boolean;
  }, at: number) => {
    if (e.muted) return null;
    if (e.track && muted.has(e.track)) return null;
    if (solo.length && !solo.includes(e.track ?? "")) return null;
    const td = trackDb.get(e.track ?? "") ?? 0;
    const p = e.try?.length ? lanePick(e.name) : null;
    if (p?.set === "off") return null;
    const name = p && [e.name, ...e.try!].includes(p.set) ? p.set : e.name,
      gain = p?.gain ?? 1;
    if (name === e.name && gain === 1) return { name, db: e.gain + td, own: true };
    const a = soundMetadata.get(e.name),
      b = soundMetadata.get(name);
    if (!a || !b) {
      const needsBuffer = !needsProcessing(e);
      if (!a) requestRaw(e.name, at, needsBuffer && name === e.name);
      if (!b && name !== e.name) requestRaw(name, at, needsBuffer);
      return null;
    }
    return {
      name,
      db: e.gain + td + a.mean - b.mean + 20 * Math.log10(gain),
      own: name === e.name,
    };
  };
  const narrated = !!l.narration || l.voice !== false;
  for (let i = 0; i < l.beds.length; i++) {
    const b = l.beds[i]!;
    if (b.to <= b.from) continue;
    if (range && (b.from >= range.until || b.to <= range.now)) continue;
    const p = pick(b, b.from);
    if (!p) continue;
    const trkEq = trackEq.get(b.track ?? "");
    const c: Clip = {
      key: `beds:${i}`,
      name: p.name,
      t0: b.from,
      t1: b.to,
      start: p.own ? (b.start ?? 0) : 0,
      length: b.to - b.from,
      loop: true,
      db: p.db,
      gainKeys: b.gainKeys?.map((k) => ({ ...k, gain: k.gain + p.db - b.gain })),
      fadeIn: b.fadeIn ?? 0,
      fadeOut: b.fadeOut ?? 0,
      duck: narrated ? ((b.duck as number | undefined) ?? 0) : 0,
      pan: b.pan ?? 0,
      filters: trkEq?.length ? [...((b.filters as string[]) ?? []), ...trkEq] : ((b.filters as string[]) ?? []),
      reverb: resolveClipReverb(
        b.reverb,
        pictureTimeAt(0.5 * (b.from + b.to)),
        l.spaces,
        l.reverb,
      ),
      spatial: isSpatialActive(b.spatial) ? b.spatial : undefined,
    };
    if (needsProcessing(b)) {
      c.process = processSpec({ ...b, name: c.name, start: c.start }, c.t1 - c.t0, c.loop);
      c.start = 0;
      c.loop = false;
      c.length = c.t1 - c.t0;
    }
    out.push(c);
  }
  for (let i = 0; i < l.sfx.length; i++) {
    const s = l.sfx[i]!;
    if (range) {
      if (s.at >= range.until) continue;
      const duration = s.try?.length ? undefined : liveSource()?.durationOf?.(s.name);
      const length = s.length ?? (duration ? (duration - (s.start ?? 0)) / (s.rate ?? 1) : undefined);
      if (length !== undefined && s.at + length <= range.now) continue;
    }
    const p = pick(s, s.at);
    if (!p) continue;
    const start = p.own ? (s.start ?? 0) : 0;
    const knownDuration = soundMetadata.get(p.name)?.duration;
    const fallbackDuration = liveSource()?.durationOf?.(p.name);
    const duration =
      knownDuration ??
      (typeof fallbackDuration === "number" && fallbackDuration > 0 ? fallbackDuration : undefined);
    const length = s.length ?? (duration === undefined ? undefined : (duration - start) / (s.rate ?? 1));
    if (length === undefined) {
      requestRaw(p.name, s.at, !needsProcessing(s));
      continue;
    }
    const t1 = s.at + length;
    if (t1 <= s.at) continue;
    const trkEq = trackEq.get(s.track ?? "");
    const c: Clip = {
      key: `sfx:${i}`,
      name: p.name,
      t0: s.at,
      t1,
      start,
      length: s.length,
      loop: false,
      db: p.db,
      gainKeys: s.gainKeys?.map((k) => ({ ...k, gain: k.gain + p.db - s.gain })),
      fadeIn: s.fadeIn ?? 0,
      fadeOut: s.fadeOut ?? 0,
      duck: 0,
      pan: s.pan ?? 0,
      filters: trkEq?.length ? [...((s.filters as string[]) ?? []), ...trkEq] : ((s.filters as string[]) ?? []),
      reverb: resolveClipReverb(s.reverb, pictureTimeAt(0.5 * (s.at + t1)), l.spaces, l.reverb),
      spatial: isSpatialActive(s.spatial) ? s.spatial : undefined,
    };
    if (needsProcessing(s)) {
      c.process = processSpec({ ...s, name: c.name, start: c.start }, c.t1 - c.t0, c.loop);
      c.start = 0;
      c.loop = false;
      c.length = c.t1 - c.t0;
    }
    out.push(c);
  }
  return out;
};
const soundFor = (c: Clip, loadProcessedOnMiss = true) =>
  c.process ? processed(c.process, loadProcessedOnMiss) : (findCoveringSound(c)?.sound ?? null);
const loadClip = (c: Clip, immediate = false) => {
  if (c.process) return loadProcessed(c.process, immediate ? { immediate: true } : undefined);
  const hit = findCoveringSound(c);
  if (hit) return Promise.resolve(hit.sound);
  const plan = planClipSlice(c);
  return plan ? loadRequest(c.name, plan) : load(c.name);
};
type ClipSource = Pick<Clip, "name" | "process"> & { cacheKey?: string };
const sourceFailure = ({ name, process, cacheKey }: ClipSource) => {
  if (!process) return (cacheKey ? soundFailures.get(cacheKey) : undefined) ?? soundFailures.get(name);
  const entry = processStatus(process);
  if (entry?.status === "error") return entry.retryable ? "retryable" : "missing";
};
const waitForSource = (request: Promise<Sound | null>, source: ClipSource) =>
  request.then((sound) => {
    if (!sound && sourceFailure(source) === "retryable")
      throw new Error("The audio source could not be loaded yet");
  });
const EDITOR_LOOKAHEAD = 15;
const COLD_START_WINDOW = 0.25;
const warmWindow = (now: number, speed: number) =>
  now + (window.__live ? EDITOR_LOOKAHEAD : LOOKAHEAD) * speed;
export const canWarmProcessed = (from: number, to: number) =>
  from < warmWindow(S.t, get().rate) && S.t < to;

let hadProcessSpecs = false;
const pinClips = (nearby: Clip[], missing: ReadonlySet<string>) => {
  plannedSounds = missing.size ? new Set(missing) : new Set();
  let specs: ProcessSpec[] | null = null;
  for (const clip of nearby) {
    if (clip.process) {
      specs ??= [];
      specs.push(clip.process);
    } else {
      const hit = findCoveringSound(clip);
      plannedSounds.add(hit ? hit.key : (planClipSlice(clip)?.key ?? clip.name));
    }
  }
  trimDecoded();
  if (specs) {
    hadProcessSpecs = true;
    planProcessed(specs);
  } else if (hadProcessSpecs) {
    hadProcessSpecs = false;
    planProcessed([]);
  }
};

const plannedClips = (
  lanes: Lanes,
  now: number,
  until: number,
  observeMissing?: (name: string, at: number) => void,
) => {
  const missing = new Set<string>();
  const nearby = clips(lanes, {
    range: { now, until },
    requestRaw: (name, at) => {
      missing.add(name);
      observeMissing?.(name, at);
    },
  }).filter((c) => c.t0 < until && now < c.t1);
  pinClips(nearby, missing);
  for (const name of missing) void load(name);
  return nearby;
};

export const warmLiveClips = () => {
  const lanes = isLiveOn() ? liveSource()?.lanes() : null;
  if (!lanes) return;
  const now = S.t,
    from = Math.max(0, now - 1),
    until = warmWindow(now, get().rate);
  for (const clip of plannedClips(lanes, from, until)) void loadClip(clip, true);
};

const prepareWindow = (
  lanes: Lanes,
  now: number,
  until: number,
  opts?: { pinFrom?: number; pinUntil?: number },
): Promise<void> | null => {
  const pinFrom = Math.min(now, opts?.pinFrom ?? Math.max(0, now - 1));
  const pinUntil = Math.max(until, opts?.pinUntil ?? until);
  const missing = new Set<string>();
  const immediateMissing = new Set<string>();
  const inPin = (c: Clip) => c.t0 < pinUntil && pinFrom < c.t1;
  const inStart = (c: Clip) => c.t0 < until && now < c.t1;
  const warmNearby = clips(lanes, {
    range: { now: pinFrom, until: pinUntil },
    requestRaw: (name, at) => {
      missing.add(name);
      if (at < until) immediateMissing.add(name);
    },
  }).filter(inPin);
  pinClips(warmNearby, missing);
  const pendingClip = (c: Clip) =>
    waitForSource(loadClip(c, true), {
      name: c.name,
      process: c.process,
      cacheKey: c.process ? undefined : (planClipSlice(c)?.key ?? c.name),
    });
  const jobs: Promise<void>[] = [];
  for (const c of warmNearby) {
    if (soundFor(c, false)) continue;
    if (inStart(c)) jobs.push(pendingClip(c));
    else void loadClip(c, true);
  }
  const raw: Promise<void>[] = [];
  for (const name of missing) {
    if (immediateMissing.has(name)) raw.push(waitForSource(load(name), { name }));
    else void load(name);
  }
  if (!jobs.length && !raw.length) return null;
  return Promise.all([...jobs, ...raw]).then(async () => {
    if (!raw.length) return;
    const resolved = clips(lanes, { range: { now: pinFrom, until: pinUntil }, requestRaw: () => {} })
      .filter(inPin);
    pinClips(resolved, missing);
    await Promise.all(
      resolved.filter((c) => inStart(c) && !soundFor(c, false)).map(pendingClip),
    );
  });
};

export const prepareLivePlayback = (now: number, speed: number, end: number) => {
  if (now < 0 || now >= end || (!isLiveOn() && now < DURATION)) return null;
  const lanes = liveSource()?.lanes();
  if (!lanes) return null;
  const immediateUntil = Math.min(end, now + COLD_START_WINDOW);
  const pinFrom = Math.max(0, now - 1);
  const pinUntil = Math.min(end, Math.max(immediateUntil, warmWindow(now, speed)));
  return prepareWindow(lanes, now, immediateUntil, { pinFrom, pinUntil });
};

let seekWarmTimer = 0;
S.watch("time", () => {
  if (S.playing || !isLiveOn()) return;
  clearTimeout(seekWarmTimer);
  seekWarmTimer = window.setTimeout(() => {
    if (!S.playing) warmLiveClips();
  }, 120);
});

const OFFLINE_SOURCE_CONCURRENCY = 4;
const mapOfflineSources = async <Item, Result>(
  items: Item[],
  read: (item: Item) => Promise<Result>,
): Promise<Result[]> => {
  const results: Result[] = Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(items.length, OFFLINE_SOURCE_CONCURRENCY) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await read(items[i]);
    }
  }));
  return results;
};

const resolveOfflineClips = async (l: Lanes, until: number, all = false) => {
  const missing = new Map<string, boolean>();
  const range = { now: -Infinity, until };
  let selected = clips(l, {
    all,
    range,
    requestRaw: (name, _at, needsBuffer) => {
      missing.set(name, missing.get(name) === true || needsBuffer);
    },
  });
  const buffers = new Map<string, Sound | null>();
  if (missing.size) {
    for (const clip of selected) {
      if (!clip.process && missing.has(clip.name)) missing.set(clip.name, true);
    }
    await mapOfflineSources([...missing], async ([name, needsBuffer]) => {
      const sample = await load(name);
      if (needsBuffer) buffers.set(name, sample);
    });
    selected = clips(l, { all, range, requestRaw: () => {} });
  }
  return { selected, buffers };
};

const loadOfflineClips = (selected: Clip[], buffers: Map<string, Sound | null>) => {
  const reads = new Map<string, Promise<Sound | null>>();
  return mapOfflineSources(selected, (clip) => {
    if (!clip.process && buffers.has(clip.name)) return Promise.resolve(buffers.get(clip.name)!);
    const rawKey = clip.process
      ? ""
      : (findCoveringSound(clip)?.key ?? planClipSlice(clip)?.key ?? clip.name);
    const key = clip.process ? `processed:${JSON.stringify(clip.process)}` : `raw:${rawKey}`;
    let job = reads.get(key);
    if (!job) {
      job = loadClip(clip, true);
      reads.set(key, job);
    }
    return job;
  });
};

const customClipIrs = (selected: Clip[]) => [...new Set(selected.flatMap((clip) => {
  const space = clip.reverb?.space;
  return space && !isPresetSpace(space) ? [space] : [];
}))];

interface Voice {
  srcs: AudioBufferSourceNode[];
  gain: GainNode;
  updateSpatial?: (tFilm: number, nowCtx: number) => void;
}
let voices: Voice[] = [];
const started = new Set<string>();
const duckWindowCache = new WeakMap<
  readonly { s: number; e: number }[],
  ReturnType<typeof duckWindows>
>();
const cachedDuckWindows = (lines: readonly { s: number; e: number }[]) => {
  let cached = duckWindowCache.get(lines);
  if (!cached) {
    cached = duckWindows(lines.map((l) => [l.s, l.e]));
    duckWindowCache.set(lines, cached);
  }
  return cached;
};
const play = (
  ctx: BaseAudioContext,
  bus: AudioNode,
  c: Clip,
  s: Sound,
  at: number,
  w: Pick<Window, "speed" | "when" | "ctxAt"> & { until?: number },
  offline?: boolean,
  sampled?: SceneTargetSampler,
): Voice | null => {
  const u0 = at - c.t0;
  const sliceStart = s.sliceStart ?? 0;
  const sliceFull = s.full !== false;
  const offset = c.start + u0 - sliceStart;
  const useLoop = c.loop && sliceFull;
  if (!useLoop && (offset < -1e-4 || offset >= s.buf.duration)) return null;
  // the mix's aformat makes a mono file stereo the ffmpeg way, the center at -3 dB in each side; Web Audio copies it at full level
  const head = ctx.createGain(),
    gain = ctx.createGain(),
    lin = s.buf.numberOfChannels === 1 ? Math.SQRT1_2 : 1;
  const begin = Math.round(w.when(at) * ctx.sampleRate) / ctx.sampleRate,
    ctxAt = (u: number) => w.ctxAt(c.t0 + u);
  let srcs: AudioBufferSourceNode[];
  if (useLoop) srcs = loopSources(ctx, s.buf, c.start, c.t1 - c.t0, u0, begin, ctxAt, w.speed, head);
  else {
    const src = ctx.createBufferSource();
    src.buffer = s.buf;
    src.playbackRate.value = w.speed;
    src.connect(head);
    src.start(begin, Math.max(0, offset));
    src.stop(Math.max(begin, ctxAt(c.t1 - c.t0)));
    srcs = [src];
  }
  let pts = envelopePoints(u0, c.t1 - c.t0, c.fadeIn, c.fadeOut, c.length);
  if (c.duck > 0) {
    const lines = liveSource()?.voice() ?? S.voiceOut;
    const w = cachedDuckWindows(lines);
    const us = [
      ...new Set([
        ...pts.map((p) => p[0]),
        ...duckCorners(c.t0 + u0, c.t1, w).map((t) => t - c.t0),
      ]),
    ].sort((a, b) => a - b);
    pts = us.map((u) => [
      u,
      envelope(u, c.fadeIn, c.fadeOut, c.length) * duckGain(c.t0 + u, w, c.duck),
    ]);
  }
  gain.gain.setValueAtTime(lin * pts[0][1], begin);
  for (const [u, v] of pts.slice(1))
    gain.gain.linearRampToValueAtTime(lin * v, Math.max(begin, w.ctxAt(c.t0 + u)));
  let tail: AudioNode = head;
  for (const spec of c.filters) tail = attach(ctx, tail, spec);
  const volume = ctx.createGain();
  scheduleGain(volume.gain, { gain: c.db, gainKeys: c.gainKeys }, u0, c.t1 - c.t0, (u) =>
    Math.max(begin, w.ctxAt(c.t0 + u)),
  );
  tail = tail.connect(volume);
  tail = tail.connect(gain);
  if (c.pan) {
    const p = ctx.createStereoPanner();
    p.channelCountMode = "explicit";
    p.channelCount = 2;
    p.pan.value = c.pan;
    tail = tail.connect(p);
  }
  let updateSpatial: Voice["updateSpatial"];
  const spatialSource = liveSource();
  if (
    c.spatial &&
    isSpatialActive(c.spatial) &&
    spatialSource?.camPose &&
    typeof ctx.createBiquadFilter === "function"
  ) {
    const spSpec = c.spatial;
    const isOffline =
      offline ?? (typeof OfflineAudioContext !== "undefined" && ctx instanceof OfflineAudioContext);
    const sampleSpatial = (tFilm: number) => {
      const sample = sampled?.(spSpec.target, tFilm);
      const cam = sample?.camera ?? spatialSource.camPose!(tFilm, { offline: isOffline });
      const rawSrc = spSpec.target
        ? (sample?.at ??
          spatialSource.targetPos?.(spSpec.target, tFilm, { offline: isOffline }) ??
          spSpec.at)
        : spSpec.at;
      if (!rawSrc && isOffline && spSpec.target) {
        throw new Error(
          `Spatial target '${spSpec.target}' is unavailable at ${tFilm.toFixed(3)}s. Add spatial.at for a fallback.`,
        );
      }
      return rawSrc
        ? computeSpatialParams(cam, offsetPosition(rawSrc, spSpec.offset), spSpec)
        : { cutoffHz: 20000, gain: 1, pan: 0 };
    };
    const lpf = ctx.createBiquadFilter();
    lpf.type = "lowpass";
    // Web Audio lowpass Q is specified in dB: 10^(-3.0103/20) = 1/sqrt(2) (Butterworth)
    lpf.Q.value = -20 * Math.log10(Math.SQRT2);
    const spGain = ctx.createGain();
    const spPan = ctx.createStereoPanner();
    spPan.channelCountMode = "explicit";
    spPan.channelCount = 2;

    const init = sampleSpatial(at);
    lpf.frequency.setValueAtTime(Math.max(250, Math.min(20000, init.cutoffHz)), begin);
    spGain.gain.setValueAtTime(init.gain, begin);
    spPan.pan.setValueAtTime(init.pan, begin);

    if (isOffline) {
      const step = 1 / 30;
      const sourceEnd = useLoop ? c.t1 : c.t0 + sliceStart + s.buf.duration - c.start;
      const last = Math.min(c.t1, sourceEnd, w.until ?? c.t1) - 1 / ctx.sampleRate;
      const rampSpatial = (t: number) => {
        const ct = Math.max(begin, w.ctxAt(t));
        const sp = sampleSpatial(t);
        spGain.gain.linearRampToValueAtTime(sp.gain, ct);
        spPan.pan.linearRampToValueAtTime(sp.pan, ct);
        lpf.frequency.exponentialRampToValueAtTime(Math.max(250, Math.min(20000, sp.cutoffHz)), ct);
      };
      for (let t = at + step; t < last; t += step) rampSpatial(t);
      if (last > at) rampSpatial(last);
    } else {
      updateSpatial = (tFilm: number, nowCtx: number) => {
        const sp = sampleSpatial(tFilm);
        spGain.gain.setTargetAtTime(sp.gain, nowCtx, 0.015);
        spPan.pan.setTargetAtTime(sp.pan, nowCtx, 0.015);
        lpf.frequency.setTargetAtTime(Math.max(250, Math.min(20000, sp.cutoffHz)), nowCtx, 0.015);
      };
    }
    tail = tail.connect(lpf).connect(spGain).connect(spPan);
  }

  const conv = c.reverb ? sharedConvolver(ctx, bus, c.reverb.space) : null;
  if (conv && c.reverb) {
    const dryGain = ctx.createGain();
    const wetGain = ctx.createGain();
    dryGain.gain.value = 1 - c.reverb.wet;
    wetGain.gain.value = c.reverb.wet;
    tail.connect(dryGain).connect(bus);
    if (c.reverb.preDelayMs > 0 && typeof ctx.createDelay === "function") {
      const preDelay = ctx.createDelay(1.0);
      preDelay.delayTime.value = c.reverb.preDelayMs / 1000;
      tail.connect(preDelay).connect(wetGain).connect(conv);
    } else {
      tail.connect(wetGain).connect(conv);
    }
  } else {
    tail.connect(bus);
  }
  return { srcs, gain, updateSpatial };
};
const hush = (list: Voice[]) => {
  if (!list.length || !hasAudio()) return;
  const t = getAudioCtx().currentTime;
  for (const v of list) {
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setTargetAtTime(0, t, 0.004);
    for (const src of v.srcs)
      try {
        src.stop(t + 0.03);
      } catch {}
  }
};

addPlayer({
  reset: () => {
    started.clear();
    voices = [];
    const stageNow = currentLiveStage();
    if (stageNow) resetBusConvolvers(stageNow.bus);
  },
  tick: (w, clock) => {
    if (routing.status === "attached" && routing.graph) levelMix();
    const l =
      isLiveOn() || (clock === "timeline" && w.now >= DURATION) ? liveSource()?.lanes() : null;
    if (!l) return;
    const ctx = getAudioCtx(),
      live = getLive();
    const end = audioClock.endTime();
    const scheduledUntil = Math.min(end, w.until);
    if (scheduledUntil <= w.now) return;
    const pinFrom = Math.max(0, w.now - 1);
    const until = Math.min(end, Math.max(w.until, warmWindow(w.now, w.speed)));
    const nearby = plannedClips(l, pinFrom, until);
    for (const c of nearby) {
      if (started.has(c.key)) continue;
      const s = soundFor(c, false);
      if (!s) {
        void loadClip(c, true);
        continue;
      }
      if (c.t0 >= scheduledUntil || c.t1 <= w.now) continue;
      const v = play(ctx, live.bus, c, s, Math.max(w.now, c.t0), w);
      started.add(c.key);
      if (v) {
        v.srcs.forEach(track);
        voices.push(v);
        v.srcs.at(-1)!.addEventListener("ended", () => {
          voices = voices.filter((x) => x !== v);
        });
      }
    }
    for (const v of voices) v.updateSpatial?.(w.now, ctx.currentTime);
    window.__lanes = { sounding: voices.length, at: +w.now.toFixed(3), plans };
  },
});

let replanTimer = 0,
  plans = 0;
export const replan = () => {
  if (!isLiveOn()) return;
  clearTimeout(replanTimer);
  replanTimer = window.setTimeout(() => {
    hush(voices);
    voices = [];
    started.clear();
    plans++;
    const l = liveSource()?.lanes();
    if (l) {
      const stageNow = currentLiveStage();
      if (stageNow) stageNow.drive.gain.value = 10 ** (Number(l.drive ?? 0) / 20);
      setLaneGroups(groups(l));
      retainProcessed(clips(l, { all: true, requestRaw: () => {} }).flatMap((c) => (c.process ? [c.process] : [])));
    }
  }, 60);
};

const auditioning: Voice[] = [];
let auditionRequest = 0;
const previewSrcs = new Set<AudioScheduledSourceNode>();
export const hasPreviewSounding = () => previewSrcs.size > 0;
const trackPreview = (srcs: readonly AudioScheduledSourceNode[]) => {
  if (!srcs.length) return;
  for (const s of srcs) {
    previewSrcs.add(s);
    s.addEventListener(
      "ended",
      () => {
        previewSrcs.delete(s);
      },
      { once: true },
    );
  }
  wake("audio");
};
const audition = async (name: string) => {
  const request = ++auditionRequest;
  const l = liveSource()?.lanes();
  if (!l) return;
  const all = clips(l).filter((c) => {
    const [list, i] = c.key.split(":") as ["beds" | "sfx", string];
    return l[list][+i].name === name;
  });
  if (!all.length) return;
  const c = all.reduce((p, q) => (Math.abs(q.t0 - S.t) < Math.abs(p.t0 - S.t) ? q : p));
  const s = await loadClip(c, true);
  if (!s || request !== auditionRequest) return;
  hush(auditioning.splice(0));
  const ctx = getAudioCtx(),
    from = Math.min(Math.max(S.t, c.t0), Math.max(c.t0, c.t1 - 2.5)),
    to = Math.min(c.t1, from + 2.5),
    t0 = ctx.currentTime + 0.02;
  const w = {
    speed: 1,
    ctxAt: (t: number) => t0 + t - from,
    when: (t: number) => Math.max(t0, t0 + t - from),
  };
  const v = play(ctx, getLive().bus, { ...c, t1: to }, s, from, w);
  if (!v) return;
  v.gain.gain.setTargetAtTime(0, w.ctxAt(to) - 0.08, 0.02);
  auditioning.push(v);
  trackPreview(v.srcs);
};
const groups = (l: Lanes): Record<string, LaneGroup> => {
  const src = liveSource();
  if (!src) return {};
  const lib = new Map(src.library().map((x) => [x.name, x]));
  const out: Record<string, LaneGroup> = {};
  for (const [list, kind] of [
    ["beds", "bed"],
    ["sfx", "sfx"],
  ] as const) {
    l[list].forEach((e, i) => {
      if (!e.try?.length) return;
      out[e.name] ??= {
        title: `${e.name.replace(/_/g, " ")} (${kind})`,
        options: [e.name, ...e.try].map((id) => ({
          id,
          title: lib.get(id)?.title ?? id,
          source: lib.get(id)?.url ?? "",
        })),
        spans: [],
        audition: () => {
          audition(e.name);
        },
      };
      out[e.name].spans.push(src.span({ list, i }));
    });
  }
  return out;
};

interface SkimEntry {
  out: GainNode;
  srcs: AudioScheduledSourceNode[];
  cancelAuto: () => void;
}
type SkimState = { kind: "idle"; seq: number } | { kind: "active"; seq: number; entry: SkimEntry };

let skimState: SkimState = { kind: "idle", seq: 0 };
const skimCleanupTimers = new Map<number, SkimEntry>();
const disposeSkim = (entry: SkimEntry) => {
  entry.cancelAuto();
  for (const src of entry.srcs) {
    try {
      src.stop();
    } catch {}
  }
  resetBusConvolvers(entry.out);
  try {
    entry.out.disconnect();
  } catch {}
};
export const stopMixerPreviews = () => {
  auditionRequest++;
  hush(auditioning.splice(0));
  skimState = { kind: "idle", seq: skimState.seq + 1 };
  for (const [id, entry] of skimCleanupTimers) {
    clearTimeout(id);
    disposeSkim(entry);
  }
  skimCleanupTimers.clear();
};
const endSkim = (at: number) => {
  if (skimState.kind !== "active") return;
  const old = skimState.entry;
  skimState = { kind: "idle", seq: skimState.seq };
  old.cancelAuto();
  old.out.gain.cancelScheduledValues(at);
  old.out.gain.setTargetAtTime(0, at, 0.003);
  for (const s of old.srcs) {
    try {
      s.stop(at + 0.02);
    } catch {}
  }
  const now = old.out.context?.currentTime ?? at;
  const delayMs = Math.max(30, Math.ceil((at - now + 0.04) * 1000));
  const timer = window.setTimeout(() => {
    skimCleanupTimers.delete(timer);
    disposeSkim(old);
  }, delayMs);
  skimCleanupTimers.set(timer, old);
};
export const playSlice = async (t: number, len: number) => {
  const mine = ++skimState.seq;
  const live = isLiveOn();
  const liveLanes = liveSource()?.lanes() ?? null;
  mixDecodedActive++;
  let mix: AudioBuffer | null = null;
  try {
    mix = await mixBuffer(live ? liveLanes : null);
  } finally {
    mixDecodedActive--;
  }
  if (mine !== skimState.seq) return;
  const l = live || (t >= DURATION && (!mix || t >= mix.duration)) ? liveLanes : null;
  const pending =
    l &&
    prepareWindow(l, t, t + len, {
      pinFrom: Math.max(0, t - 1),
      pinUntil: Math.max(t + len, warmWindow(t, get().rate)),
    });
  if (pending) await pending.catch(() => {});
  if (mine !== skimState.seq) return;
  const { ctx, master } = getAudio(),
    t0 = ctx.currentTime + 0.01,
    end = t0 + len,
    out = ctx.createGain(),
    srcs: AudioScheduledSourceNode[] = [];
  endSkim(t0);
  out.gain.setValueAtTime(0, t0);
  out.gain.linearRampToValueAtTime(1, t0 + 0.004);
  out.gain.setValueAtTime(1, end - 0.012);
  out.gain.linearRampToValueAtTime(0, end);
  out.connect(live ? getLive().bus : master);
  if (mix && !get().solo.length && t < mix.duration) {
    const s = ctx.createBufferSource();
    s.buffer = mix;
    s.connect(out);
    s.start(t0, t);
    srcs.push(s);
  }
  if (l) {
    const w = {
      speed: 1,
      ctxAt: (x: number) => t0 + x - t,
      when: (x: number) => Math.max(t0, t0 + x - t),
    };
    for (const c of clips(l, { range: { now: t, until: t + len } })) {
      if (!(c.t0 <= t && t < c.t1)) continue;
      const s = soundFor(c, false);
      if (!s) {
        void loadClip(c, true);
        continue;
      }
      const v = play(ctx, out, c, s, t, w);
      if (v) srcs.push(...v.srcs);
    }
  }
  for (const s of srcs) s.stop(end);
  const autoDelayMs = Math.max(40, Math.ceil((end - ctx.currentTime + 0.08) * 1000));
  let doneTimer = 0;
  const entry: SkimEntry = {
    out,
    srcs,
    cancelAuto: () => {
      if (doneTimer) {
        clearTimeout(doneTimer);
        skimCleanupTimers.delete(doneTimer);
        doneTimer = 0;
      }
    },
  };
  doneTimer = window.setTimeout(() => {
    skimCleanupTimers.delete(doneTimer);
    doneTimer = 0;
    if (skimState.kind === "active" && skimState.entry === entry) {
      skimState = { kind: "idle", seq: skimState.seq };
    }
    disposeSkim(entry);
  }, autoDelayMs);
  skimCleanupTimers.set(doneTimer, entry);
  skimState = { kind: "active", seq: skimState.seq, entry };
  trackPreview(srcs);
};

export const setLive = (live_: boolean, src: Source) => {
  const wasLive = isLiveOn();
  if (routing.status === "idle") {
    const attached: Extract<RoutingState, { status: "attached" }> = {
      status: "attached",
      live: live_,
      source: src,
      unsubAudio: () => {},
      graph: null,
    };
    routing = attached;
    attached.unsubAudio = onAudioReady(() => {
      ensureRouting();
    });
  } else {
    routing = { ...routing, live: live_, source: src };
    if (hasAudio()) ensureRouting();
  }
  if (live_ !== wasLive && !live_) {
    plannedSounds.clear();
    trimDecoded();
    planProcessed([]);
    hush(voices);
    voices = [];
    started.clear();
    const stageNow = currentLiveStage();
    if (stageNow) resetBusConvolvers(stageNow.bus);
    setLaneGroups({});
  }
  levelMix();
  const l = src.lanes();
  if (live_ && l) {
    warmLiveClips();
    void preloadReverbIrs(collectCustomSpaces(l), hasAudio() ? getAudioCtx() : undefined).then((loadedNew) => {
      if (loadedNew && isLiveOn()) replan();
    });
    replan();
  }
};

const sampleNamedTargets = (all: Clip[], from: number, to: number, signal?: AbortSignal) =>
  liveSource()?.prepareTargets?.(
    all.flatMap((clip) => {
      if (!clip.spatial || clip.t0 >= to || clip.t1 <= from) return [];
      return [
        {
          name: clip.spatial.target,
          from: Math.max(clip.t0, from),
          to: Math.min(clip.t1, to),
          fallback: !!clip.spatial.at,
        },
      ];
    }),
    signal,
  );

const SPAN_SAMPLE_RATE = 48000;

const renderLanesSpan = async (
  l: Lanes,
  from: number,
  to: number,
  frames: number,
  voice?: AudioBuffer | null,
  signal?: AbortSignal,
): Promise<AudioBuffer | null> => {
  if (signal?.aborted) return null;
  const { selected, buffers } = await resolveOfflineClips(l, to);
  if (signal?.aborted) return null;

  const rate = SPAN_SAMPLE_RATE;
  const preceding = selected.filter((c) => c.t0 < from && c.reverb);
  const precedingIrs = customClipIrs(preceding);
  const decoder = precedingIrs.length ? new OfflineAudioContext(2, 1, rate) : null;
  if (decoder) await preloadReverbIrs(precedingIrs, decoder);
  if (signal?.aborted) return null;
  const customIrs = decoder ? irCtxBuffers.get(decoder) : undefined;

  let start = from;
  for (const { t0, t1, reverb } of preceding) {
    if (!reverb) continue;
    const { space, preDelayMs } = reverb;
    const response =
      isPresetSpace(space) && space !== "dry"
        ? SPACE_PRESETS[space].durationSec
        : customIrs?.get(space)?.duration;
    if (!response) continue;
    const history = response + preDelayMs / 1000 + ATTACK + RELEASE;
    if (t1 + history > from) start = Math.min(start, Math.max(t0, from - history));
  }
  const preroll = Math.ceil((from - start) * rate);
  start = from - preroll / rate;
  const all = selected.filter((c) => c.t1 > start);
  const loaded = await loadOfflineClips(all, buffers);
  if (signal?.aborted || loaded.some((s) => !s)) return null;
  const ctx = new OfflineAudioContext(2, frames + preroll, rate);
  if (customIrs) irCtxBuffers.set(ctx, customIrs);
  const st = stage(ctx, ctx.destination);
  st.drive.gain.value = 10 ** (Number(l.drive ?? 0) / 20);
  await Promise.all([st.ready, preloadReverbIrs(customClipIrs(all), ctx)]);
  if (signal?.aborted) return null;
  let sampled: SceneTargetSampler | undefined;
  try {
    sampled = await sampleNamedTargets(all, start, to, signal);
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) return null;
    throw err;
  }
  if (signal?.aborted) return null;
  const voiceStart = Math.max(0, start);
  if (voice && voiceStart < voice.duration) {
    const v = ctx.createBufferSource();
    v.buffer = voice;
    v.connect(st.bus);
    v.start(0, voiceStart, Math.min((frames + preroll) / rate, voice.duration - voiceStart));
  }
  const w = {
    speed: 1,
    ctxAt: (t: number) => t - start,
    until: to,
    when: (t: number) => Math.max(0, t - start),
  };
  all.forEach((c, i) => {
    const sample = loaded[i];
    if (sample) play(ctx, st.bus, c, sample, Math.max(start, c.t0), w, true, sampled);
  });
  if (signal?.aborted) return null;
  const rendered = await ctx.startRendering();
  if (signal?.aborted) return null;
  if (!preroll) return rendered;
  const out = ctx.createBuffer(2, frames, rate);
  for (let c = 0; c < 2; c++)
    out.getChannelData(c).set(rendered.getChannelData(c).subarray(preroll, preroll + frames));
  return out;
};

window.__lanesRender = async (from: number, to: number) => {
  const l = liveSource()?.lanes();
  if (!l || to <= from) return null;
  const out = await renderLanesSpan(l, from, to, Math.ceil((to - from) * SPAN_SAMPLE_RATE));
  if (!out) return null;
  const hop = SPAN_SAMPLE_RATE / 2,
    rms: number[] = [];
  let peak = 0;
  for (let i = 0; i < out.length; i += hop) {
    let sum = 0,
      n = 0;
    for (let c = 0; c < 2; c++) {
      const d = out.getChannelData(c);
      for (let k = i; k < Math.min(out.length, i + hop); k++) {
        sum += d[k] * d[k];
        n++;
        peak = Math.max(peak, Math.abs(d[k]));
      }
    }
    rms.push(+(10 * Math.log10(sum / n || 1e-12)).toFixed(2));
  }
  return { rms, peak: +peak.toFixed(4) };
};

export const audibleMixFingerprint = (): string | null => {
  const l = liveSource()?.lanes();
  if (!isLiveOn() || !l) return null;
  const mutedTracks = new Set((l.tracks ?? []).filter((t) => t.mute).map((t) => t.id));
  const hasDuck = l.beds.some((b) => !b.muted && (!b.track || !mutedTracks.has(b.track)) && (b.duck ?? 0) > 0);
  return JSON.stringify({
    d: DURATION,
    tr: S.timesRev,
    mix: hasBackingMix(l) ? (S.el?.audio?.currentSrc ?? "") : "",
    drive: l.drive ?? 0,
    lufs: l.lufs ?? -14,
    voice: l.voice ?? true,
    voiceGain: l.voiceGain ?? 0,
    narration: l.narration ?? "",
    reverb: l.reverb ?? null,
    spaces: l.spaces ?? null,
    tracks: (l.tracks ?? []).map((t) => [t.id, !!t.mute, t.gain ?? 0, t.filters ?? null]),
    beds: l.beds.flatMap((b) => {
      if (b.muted || (b.track && mutedTracks.has(b.track))) return [];
      const pick = b.try?.length ? lanePick(b.name) : null;
      if (pick?.set === "off") return [];
      return [[
        b.name,
        pick?.set ?? null,
        pick?.gain ?? 1,
        b.from,
        b.to,
        b.start ?? 0,
        b.gain,
        b.gainKeys ?? null,
        b.fadeIn ?? 0,
        b.fadeOut ?? 0,
        b.duck ?? 0,
        b.pan ?? 0,
        b.filters ?? null,
        b.rate ?? 1,
        b.pitch ?? 0,
        !!b.changePitch,
        !!b.reverse,
        b.voiceFilter ?? "none",
        b.voiceStrength ?? 100,
        !!b.dialogue,
        b.reverb ?? null,
        b.spatial ?? null,
        b.track ?? "",
        b.__timing ?? null,
      ]];
    }),
    sfx: l.sfx.flatMap((s) => {
      if (s.muted || (s.track && mutedTracks.has(s.track))) return [];
      const pick = s.try?.length ? lanePick(s.name) : null;
      if (pick?.set === "off") return [];
      return [[
        s.name,
        pick?.set ?? null,
        pick?.gain ?? 1,
        s.at,
        s.start ?? 0,
        s.length ?? null,
        s.gain,
        s.gainKeys ?? null,
        s.fadeIn ?? 0,
        s.fadeOut ?? 0,
        s.pan ?? 0,
        s.filters ?? null,
        s.rate ?? 1,
        s.pitch ?? 0,
        !!s.changePitch,
        !!s.reverse,
        s.voiceFilter ?? "none",
        s.voiceStrength ?? 100,
        !!s.dialogue,
        s.reverb ?? null,
        s.spatial ?? null,
        s.track ?? "",
        s.__timing ?? null,
      ]];
    }),
    voiceDuck: hasDuck ? (liveSource()?.voice() ?? S.voiceOut).map((v) => [v.s, v.e]) : null,
  });
};

export const renderFilm = async (
  into: (ctx: OfflineAudioContext) => Promise<AudioNode>,
  opts?: { shouldAbort?: () => boolean; signal?: AbortSignal },
): Promise<Lanes | null> => {
  const aborted = () => Boolean(opts?.signal?.aborted || opts?.shouldAbort?.());
  const l = liveSource()?.lanes();
  if (!isLiveOn() || !l || aborted()) return null;
  const duration = DURATION;
  const hadRaw = new Set(ready.keys());
  const hadProcessed = decodedProcessedKeys();
  const hadMix = mixDecoded !== null;
  mixDecodedActive++;
  try {
    const { selected, buffers } = await resolveOfflineClips(l, duration, true);
    if (aborted()) return null;
    const all = selected.filter((clip) => clip.t1 > 0);
    const [voice, loaded] = await Promise.all([mixBuffer(l), loadOfflineClips(all, buffers)]);
    if (aborted() || loaded.some((s) => !s)) return null;
    const rate = 48000,
      ctx = new OfflineAudioContext(1, Math.ceil(duration * rate), rate),
      st = stage(ctx, await into(ctx));
    st.drive.gain.value = 10 ** (Number(l.drive ?? 0) / 20);
    await Promise.all([st.ready, preloadReverbIrs(customClipIrs(all), ctx)]);
    if (aborted()) return null;
    let sampled: SceneTargetSampler | undefined;
    try {
      sampled = await sampleNamedTargets(all, 0, duration, opts?.signal);
    } catch (err) {
      if (aborted() || (err instanceof DOMException && err.name === "AbortError")) return null;
      throw err;
    }
    if (aborted()) return null;
    if (voice) {
      const v = ctx.createBufferSource();
      v.buffer = voice;
      v.connect(st.bus);
      v.start(0);
    }
    const w = {
      speed: 1,
      ctxAt: (t: number) => t,
      until: duration,
      when: (t: number) => Math.max(0, t),
    };
    all.forEach((c, i) => {
      const s = loaded[i];
      if (s) play(ctx, st.bus, c, s, Math.max(0, c.t0), w, true, sampled);
    });
    if (aborted()) return null;
    await ctx.startRendering();
    if (aborted()) return null;
    return l;
  } finally {
    mixDecodedActive--;
    for (const key of ready.keys()) {
      if (!hadRaw.has(key) && !plannedSounds.has(key)) deleteReady(key);
    }
    releaseTemporaryProcessed(hadProcessed);
    if (!hadMix && !mixDecodedActive) dropMixDecoded();
  }
};

export const renderAudioSpan = async (
  from: number,
  to: number,
  signal?: AbortSignal,
): Promise<AudioBuffer | null> => {
  if (signal?.aborted) return null;
  const dur = Math.max(0, to - from);
  if (dur <= 1e-3) return null;
  const frames = Math.max(1, Math.round(dur * SPAN_SAMPLE_RATE)),
    l = liveSource()?.lanes();
  const hadRaw = new Set(ready.keys());
  const hadProcessed = decodedProcessedKeys();
  const hadMix = mixDecoded !== null;
  mixDecodedActive++;
  try {
    const voice = await mixBuffer(isLiveOn() ? l : null);
    if (signal?.aborted) return null;
    if (isLiveOn() && l) {
      const rendered = await renderLanesSpan(l, from, to, frames, voice, signal);
      if (signal?.aborted) return null;
      if (rendered) return rendered;
    }
    if (!voice || signal?.aborted) return null;
    const startSample = Math.max(0, Math.floor(from * voice.sampleRate)),
      sampleCount = Math.max(1, Math.round(dur * voice.sampleRate)),
      out = new AudioBuffer({
        numberOfChannels: 2,
        length: sampleCount,
        sampleRate: voice.sampleRate,
      }),
      chCount = Math.min(2, voice.numberOfChannels);
    for (let ch = 0; ch < 2; ch++) {
      const src = voice.getChannelData(Math.min(ch, chCount - 1));
      const dst = out.getChannelData(ch);
      const available = Math.min(sampleCount, Math.max(0, src.length - startSample));
      if (available > 0) dst.set(src.subarray(startSample, startSample + available));
    }
    return out;
  } finally {
    mixDecodedActive--;
    for (const key of ready.keys()) {
      if (!hadRaw.has(key) && !plannedSounds.has(key)) deleteReady(key);
    }
    releaseTemporaryProcessed(hadProcessed);
    if (!hadMix && !mixDecodedActive) dropMixDecoded();
  }
};
