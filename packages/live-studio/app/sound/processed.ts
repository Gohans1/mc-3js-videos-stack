import type { TimingSegment } from "../../src/timing.mjs";
import { SMALL_SOUND } from "../core/device";
import { FileRequestError } from "../core/net";
import { say } from "../core/store";
import { scheduleTimelineDraw } from "../timeline/timeline";
import { getAudioCtx } from "./clock";
import type { AudioProcessing } from "./retime";
import type { Peaks } from "./sound";

export interface ProcessSpec extends AudioProcessing {
  name: string;
  start: number;
  duration: number;
  loop: boolean;
  timeline?: TimingSegment[];
}
interface Analysis {
  peaks: Peaks;
  mean: number;
}
interface Result extends Analysis {
  buf: AudioBuffer;
}
type Entry =
  | { status: "loading" }
  | { status: "ready"; analysis: Analysis }
  | { status: "error"; message: string; retryable: boolean; analysis?: Analysis };
const cache = new Map<string, Entry>();
const reads = new Map<string, { token: symbol; job: Promise<Result | null>; wake?: () => void }>();
const decoded = new Map<string, Result>();
const DECODED_AUDIO_BUDGET = 64 * 1024 * 1024;
let totalDecodedBytes = 0;
let planned = new Set<string>();
const failedRequests = new Set<string>();
const specKeyCache = new WeakMap<ProcessSpec, string>();
const specKey = (spec: ProcessSpec) => {
  let key = specKeyCache.get(spec);
  if (key === undefined) {
    key = JSON.stringify(spec);
    specKeyCache.set(spec, key);
  }
  return key;
};
const listeners = new Set<() => void>();
let revision = 0;
const changed = () => {
  revision++;
  for (const fn of listeners) fn();
};
export const subscribeProcessed = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const processedRevision = () => revision;
const sizeOf = (buf: AudioBuffer) => buf.length * buf.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
const dropDecoded = (key: string) => {
  const existing = decoded.get(key);
  if (existing) totalDecodedBytes -= sizeOf(existing.buf);
  decoded.delete(key);
};
const trimDecoded = () => {
  if (totalDecodedBytes <= DECODED_AUDIO_BUDGET) return;
  let unpinnedBytes = 0;
  for (const [key, value] of decoded) {
    if (!planned.has(key)) unpinnedBytes += sizeOf(value.buf);
  }
  if (unpinnedBytes <= DECODED_AUDIO_BUDGET) return;
  for (const [key, value] of decoded) {
    if (unpinnedBytes <= DECODED_AUDIO_BUDGET) break;
    if (planned.has(key)) continue;
    unpinnedBytes -= sizeOf(value.buf);
    dropDecoded(key);
  }
};
const cachedResult = (key: string) => {
  const value = decoded.get(key);
  if (value) {
    decoded.delete(key);
    decoded.set(key, value);
  }
  return value;
};
export const planProcessed = (specs: Iterable<ProcessSpec>) => {
  const next = new Set<string>();
  for (const spec of specs) next.add(specKey(spec));
  let unchanged = next.size === planned.size;
  if (unchanged) {
    for (const key of next) {
      if (!planned.has(key)) {
        unchanged = false;
        break;
      }
    }
  }
  if (unchanged) return;
  planned = next;
  trimDecoded();
};
export const decodedProcessedKeys = () => new Set(decoded.keys());
export const releaseTemporaryProcessed = (keep: ReadonlySet<string>) => {
  for (const key of decoded.keys()) {
    if (!keep.has(key) && !planned.has(key)) dropDecoded(key);
  }
};
const filmRetimed = (c: AudioProcessing) =>
  c.__timing?.timeline.some(
    (s) =>
      s.blank || s.kind !== "play" || s.rate0 !== 1 || s.rate1 !== 1 || s.from !== s.sourceFrom,
  );
export const needsProcessing = (c: AudioProcessing) =>
  !!filmRetimed(c) ||
  !!c.dialogue ||
  (c.rate ?? 1) !== 1 ||
  !!c.pitch ||
  !!c.reverse ||
  (!!c.voiceFilter && c.voiceFilter !== "none" && (c.voiceStrength ?? 100) > 0);
export const processSpec = (
  c: AudioProcessing & { name: string; start?: number },
  duration: number,
  loop: boolean,
): ProcessSpec => ({
  name: c.name,
  start: c.start ?? 0,
  duration: c.__timing?.duration ?? duration,
  loop,
  rate: c.rate ?? 1,
  pitch: c.pitch ?? 0,
  changePitch: !!c.changePitch,
  reverse: !!c.reverse,
  voiceFilter: c.voiceFilter ?? "none",
  voiceStrength: c.voiceStrength ?? 100,
  dialogue: !!c.dialogue,
  ...(filmRetimed(c) ? { timeline: c.__timing!.timeline } : {}),
});

export const clearProcessed = () => {
  cache.clear();
  reads.clear();
  decoded.clear();
  totalDecodedBytes = 0;
  planned.clear();
  failedRequests.clear();
  changed();
};
export const retainProcessed = (specs: ProcessSpec[]) => {
  const keep = new Set(specs.map(specKey));
  for (const key of cache.keys()) {
    if (keep.has(key)) continue;
    cache.delete(key);
    reads.delete(key);
    dropDecoded(key);
    failedRequests.delete(key);
  }
};
export const releaseFailedProcessedReads = () => {
  if (!failedRequests.size) return;
  for (const key of failedRequests) {
    const entry = cache.get(key);
    if (entry?.status === "error" && entry.analysis) cache.set(key, { status: "ready", analysis: entry.analysis });
    else cache.delete(key);
  }
  failedRequests.clear();
  changed();
};
export const processStatus = (spec: ProcessSpec) => cache.get(specKey(spec));
const analyze = (buf: AudioBuffer): Analysis => {
  const hop = Math.max(1, Math.round(buf.sampleRate * 0.01));
  const peaks: Peaks = {
    step: hop / buf.sampleRate,
    peaks: Array(Math.ceil(buf.length / hop)).fill(0),
  };
  let sum = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const samples = buf.getChannelData(ch);
    for (let i = 0; i < samples.length; i++) {
      sum += samples[i] ** 2;
      const k = Math.floor(i / hop);
      peaks.peaks[k] = Math.max(peaks.peaks[k], Math.abs(samples[i]));
    }
  }
  return { peaks, mean: 10 * Math.log10(sum / (buf.length * buf.numberOfChannels) || 1e-12) };
};

export const loadProcessed = (
  spec: ProcessSpec,
  opts?: { immediate?: boolean },
): Promise<Result | null> => {
  const key = specKey(spec);
  const ready = cachedResult(key);
  if (ready) return Promise.resolve(ready);
  const pending = reads.get(key);
  if (pending) {
    if (opts?.immediate) pending.wake?.();
    return pending.job;
  }
  const entry = cache.get(key);
  if (entry?.status === "error") return Promise.resolve(null);
  const known = entry?.status === "ready" ? entry.analysis : undefined;
  const token = Symbol();
  let wakeDebounce: (() => void) | undefined;
  const job: Promise<Result | null> = (async () => {
    try {
      if (known || opts?.immediate) await Promise.resolve();
      else
        await new Promise<void>((done) => {
          const finish = () => {
            clearTimeout(timer);
            wakeDebounce = undefined;
            done();
          };
          const timer = window.setTimeout(finish, 180);
          wakeDebounce = finish;
        });
      if (reads.get(key)?.token !== token) return null;
      const url = `/api/sound/process${SMALL_SOUND ? "?small=1" : "?bits=16"}`;
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: key,
        signal: AbortSignal.timeout(255000),
      }).catch(() => {
        throw new FileRequestError(url, null);
      });
      if (!r.ok) {
        const failure = new FileRequestError(url, r.status);
        if (failure.retryable) throw failure;
        const body = await r.json().catch(() => null);
        throw new Error(body?.error ?? "Could not process this sound");
      }
      const buf = await getAudioCtx().decodeAudioData(await r.arrayBuffer());
      const analysis = known ?? analyze(buf);
      const value = { buf, ...analysis };
      if (reads.get(key)?.token === token) {
        reads.delete(key);
        cache.set(key, { status: "ready", analysis });
        const prev = decoded.get(key);
        if (prev) totalDecodedBytes -= sizeOf(prev.buf);
        decoded.set(key, value);
        totalDecodedBytes += sizeOf(value.buf);
        trimDecoded();
        if (!known) {
          changed();
          scheduleTimelineDraw();
        }
      }
      return value;
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not process this sound";
      if (reads.get(key)?.token === token) {
        reads.delete(key);
        const retryable = e instanceof FileRequestError && e.retryable;
        cache.set(key, { status: "error", message, retryable, analysis: known });
        if (retryable) failedRequests.add(key);
        changed();
        say(message, 6000);
      }
      return null;
    }
  })();
  reads.set(key, { token, job, wake: () => wakeDebounce?.() });
  if (!known) {
    cache.set(key, { status: "loading" });
    changed();
  }
  return job;
};
export const processed = (spec: ProcessSpec, load = true): Result | null => {
  const value = cachedResult(specKey(spec));
  if (!value && load) void loadProcessed(spec);
  return value ?? null;
};
export const processedPeaks = (spec: ProcessSpec, load = true): Peaks | undefined => {
  const entry = processStatus(spec);
  if (!entry && load) void loadProcessed(spec);
  return entry?.status === "ready" || entry?.status === "error" ? entry.analysis?.peaks : undefined;
};
