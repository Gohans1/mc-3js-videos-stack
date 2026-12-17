import LoudnessNode from "loudness-worklet";
import worklet from "loudness-worklet/worklet?url";

import { DURATION } from "../core/filmMeta";
import { S, wake } from "../core/state";
import { get, set } from "../core/store";
import { addModule, getMaster, hasAudio, onAudioReady, STEREO } from "./clock";
import { MIX_CEILING, normalizationDelta } from "./gain";
import { audibleMixFingerprint, renderFilm } from "./mixer";

const load = (ctx: BaseAudioContext) => addModule(ctx, worklet);
export const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-9));

type MeterNodes = {
  ctx: AudioContext;
  stereo: GainNode;
  split: ChannelSplitterNode;
  sink: GainNode;
  taps: AnalyserNode[];
};

type MeterConn =
  | { kind: "stopped"; nodes: MeterNodes | null }
  | { kind: "waiting"; nodes: MeterNodes | null }
  | { kind: "loading"; nodes: MeterNodes; seq: number }
  | {
      kind: "attached";
      nodes: MeterNodes;
      loud: LoudnessNode | null;
      metrics: Float32Array | null;
    };

const SAMPLES_LEN = 1024;
const samples = new Float32Array(SAMPLES_LEN);
const METRIC_FRAME = 1;
const METRIC_LUFS_S = 4;
const METRIC_LUFS_I = 5;
const METRIC_MAX_TP = 8;
const toLufs = (v: number) => (v <= -144 ? -Infinity : v);
let conn: MeterConn = { kind: "stopped", nodes: null };
let connSeq = 0;
let unsubAudio: (() => void) | null = null;
let lastTapCtx: AudioContext | null = null;
let lastTapTime = -1;
const rawPeak: [number, number] = [-Infinity, -Infinity];
const peakOut: [number, number] = [-Infinity, -Infinity];
const readingOut: Reading = {
  peak: peakOut,
  shortTerm: -Infinity,
  integrated: -Infinity,
  truePeak: -Infinity,
};

const ensureNodes = (ctx: AudioContext): MeterNodes => {
  if (conn.nodes && conn.nodes.ctx === ctx) return conn.nodes;
  lastTapCtx = null;
  lastTapTime = -1;
  rawPeak[0] = -Infinity;
  rawPeak[1] = -Infinity;
  const stereo = new GainNode(ctx, STEREO);
  const split = ctx.createChannelSplitter(2);
  const sink = ctx.createGain();
  stereo.connect(split);
  sink.gain.value = 0;
  sink.connect(ctx.destination);
  const taps = [0, 1].map((c) => {
    const a = ctx.createAnalyser();
    a.fftSize = SAMPLES_LEN;
    split.connect(a, c);
    return a;
  });
  return { ctx, stereo, split, sink, taps };
};
const connectMeter = async (ctx: AudioContext, master: GainNode) => {
  if (conn.kind !== "waiting") return;
  const nodes = ensureNodes(ctx);
  const seq = ++connSeq;
  conn = { kind: "loading", nodes, seq };
  master.connect(nodes.stereo);
  try {
    await load(ctx);
  } catch (err) {
    if (conn.kind === "loading" && conn.seq === seq) {
      try {
        if (hasAudio()) getMaster().disconnect(nodes.stereo);
      } catch {}
      conn = { kind: "stopped", nodes };
    }
    throw err;
  }
  if (conn.kind !== "loading" || conn.seq !== seq) return;
  conn = { kind: "attached", nodes, loud: null, metrics: null };
  resetLoudness();
  wake("audio");
};
export const startMeter = async () => {
  if (conn.kind === "loading" || conn.kind === "attached") return;
  conn = { kind: "waiting", nodes: conn.nodes };
  if (!unsubAudio)
    unsubAudio = onAudioReady((ctx, master) => {
      if (conn.kind === "waiting") {
        void connectMeter(ctx, master).catch((err) => {
          console.warn("The meter couldn't load the loudness worklet", err);
        });
      }
    });
  else if (hasAudio()) {
    const master = getMaster();
    await connectMeter(conn.nodes?.ctx ?? (master.context as AudioContext), master);
  }
};
export const stopMeter = () => {
  connSeq++;
  const prev = conn;
  conn = { kind: "stopped", nodes: prev.nodes };
  if (prev.kind !== "loading" && prev.kind !== "attached") return;
  lastTapTime = -1;
  rawPeak[0] = -Infinity;
  rawPeak[1] = -Infinity;
  if (hasAudio()) getMaster().disconnect(prev.nodes.stereo);
  if (prev.kind === "attached" && prev.loud) {
    prev.nodes.stereo.disconnect(prev.loud);
    prev.loud.disconnect();
  }
};
export const resetLoudness = () => {
  if (conn.kind !== "attached") return;
  const { nodes, loud } = conn;
  if (loud) {
    nodes.stereo.disconnect(loud);
    loud.disconnect();
  }
  const nextLoud = new LoudnessNode(nodes.ctx, STEREO);
  const nextMetrics = new Float32Array(nextLoud.metricCount);
  nodes.stereo.connect(nextLoud).connect(nodes.sink);
  conn = { kind: "attached", nodes, loud: nextLoud, metrics: nextMetrics };
};

export interface Reading {
  peak: [number, number];
  shortTerm: number;
  integrated: number;
  truePeak: number;
}
export const readMeter = (
  gain: number,
  opts?: { includeLoudness?: boolean },
): Reading => {
  const nodes = conn.nodes;
  if (nodes) {
    const t = nodes.ctx.currentTime;
    const paused = nodes.ctx.state === "suspended" || nodes.ctx.state === "closed";
    if (t <= 0 || paused) {
      rawPeak[0] = -Infinity;
      rawPeak[1] = -Infinity;
      lastTapCtx = nodes.ctx;
      lastTapTime = t;
    } else if (lastTapCtx !== nodes.ctx || t !== lastTapTime) {
      lastTapCtx = nodes.ctx;
      lastTapTime = t;
      for (let c = 0; c < 2; c++) {
        nodes.taps[c].getFloatTimeDomainData(samples);
        let m = 0;
        for (let i = 0; i < samples.length; i++) {
          const v = samples[i];
          const a = v < 0 ? -v : v;
          if (a > m) m = a;
        }
        rawPeak[c] = db(m);
      }
    }
    peakOut[0] = rawPeak[0] + gain;
    peakOut[1] = rawPeak[1] + gain;
  } else {
    peakOut[0] = -Infinity;
    peakOut[1] = -Infinity;
  }
  if (conn.kind !== "attached" || !conn.loud || !conn.metrics) {
    readingOut.shortTerm = -Infinity;
    readingOut.integrated = -Infinity;
    readingOut.truePeak = -Infinity;
    return readingOut;
  }
  if (opts?.includeLoudness === false) return readingOut;
  conn.loud.getFloatLoudnessData(conn.metrics);
  const metrics = conn.metrics;
  if (metrics[METRIC_FRAME] === 0) {
    readingOut.shortTerm = -Infinity;
    readingOut.integrated = -Infinity;
    readingOut.truePeak = -Infinity;
    return readingOut;
  }
  readingOut.shortTerm = toLufs(metrics[METRIC_LUFS_S]!) + gain;
  readingOut.integrated = toLufs(metrics[METRIC_LUFS_I]!) + gain;
  readingOut.truePeak = metrics[METRIC_MAX_TP]! + gain;
  return readingOut;
};

export interface Loudness {
  before: number;
  target: number;
  gain: number;
  truePeak: number;
  held: number;
}
export type LoudnessStatus = "idle" | "deferred" | "measuring" | "measured";
type LoudnessJob =
  | { kind: "idle" }
  | { kind: "scheduled"; timer: number }
  | { kind: "running"; rerun: boolean; abort: AbortController };
let loudnessJob: LoudnessJob = { kind: "idle" };
let loudnessDemanded = false;
let pendingAfterIdle = false;
let pointerActive = false;
let lastFingerprint: string | null = null;
let loudnessStatus: LoudnessStatus = "idle";
const statusListeners = new Set<() => void>();

const setLoudnessStatus = (next: LoudnessStatus) => {
  if (loudnessStatus === next) return;
  loudnessStatus = next;
  for (const fn of statusListeners) fn();
};
export const getLoudnessStatus = (): LoudnessStatus => loudnessStatus;
export const subscribeLoudnessStatus = (fn: () => void) => {
  statusListeners.add(fn);
  return () => {
    statusListeners.delete(fn);
  };
};

const isBusyForLoudness = () =>
  S.playing || Boolean(S.dragging) || pointerActive || S.clipExporting;

const pauseOrAbortLoudness = () => {
  if (loudnessJob.kind === "scheduled") {
    clearTimeout(loudnessJob.timer);
    loudnessJob = { kind: "idle" };
    pendingAfterIdle = true;
    setLoudnessStatus("deferred");
    return;
  }
  if (loudnessJob.kind === "running") {
    if (!loudnessJob.abort.signal.aborted) loudnessJob.abort.abort();
    pendingAfterIdle = true;
    setLoudnessStatus("deferred");
  }
};

const resumeDeferredLoudness = (delayMs: number) => {
  if (!loudnessDemanded || !pendingAfterIdle || isBusyForLoudness()) return;
  if (loudnessJob.kind === "running") {
    loudnessJob = { ...loudnessJob, rerun: true };
    return;
  }
  if (loudnessJob.kind === "scheduled") clearTimeout(loudnessJob.timer);
  setLoudnessStatus("measuring");
  loudnessJob = { kind: "scheduled", timer: window.setTimeout(measure, delayMs) };
};

S.watch("playing", () => {
  if (S.playing) pauseOrAbortLoudness();
  else resumeDeferredLoudness(120);
});

S.watch("clipExporting", () => {
  if (S.clipExporting) pauseOrAbortLoudness();
  else resumeDeferredLoudness(120);
});

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener(
    "pointerdown",
    () => {
      pointerActive = true;
      pauseOrAbortLoudness();
    },
    { passive: true },
  );
  const onPointerEnd = () => {
    if (!pointerActive) return;
    pointerActive = false;
    resumeDeferredLoudness(1500);
  };
  window.addEventListener("pointerup", onPointerEnd, { passive: true });
  window.addEventListener("pointercancel", onPointerEnd, { passive: true });
  window.addEventListener("blur", onPointerEnd, { passive: true });
}

export const measureFinal = (opts?: { demand?: boolean; preview?: boolean }) => {
  if (opts?.preview) return;
  if (opts?.demand) loudnessDemanded = true;
  if (!loudnessDemanded) return;
  const fp = audibleMixFingerprint();
  if (fp !== null && fp === lastFingerprint) return;
  if (isBusyForLoudness()) {
    pauseOrAbortLoudness();
    pendingAfterIdle = true;
    setLoudnessStatus("deferred");
    return;
  }
  if (loudnessJob.kind === "running") {
    loudnessJob = { ...loudnessJob, rerun: true };
    return;
  }
  if (loudnessJob.kind === "scheduled") clearTimeout(loudnessJob.timer);
  setLoudnessStatus("measuring");
  loudnessJob = {
    kind: "scheduled",
    timer: window.setTimeout(measure, opts?.demand ? 120 : 1500),
  };
};
const measure = async () => {
  const { meter, ready } = get();
  if (!meter || !ready) {
    if (loudnessJob.kind === "scheduled") loudnessJob = { kind: "idle" };
    setLoudnessStatus(get().loudness ? "measured" : "idle");
    return;
  }
  if (isBusyForLoudness()) {
    if (loudnessJob.kind === "scheduled") loudnessJob = { kind: "idle" };
    pendingAfterIdle = true;
    setLoudnessStatus("deferred");
    return;
  }
  const fp = audibleMixFingerprint();
  if (fp !== null && fp === lastFingerprint) {
    if (loudnessJob.kind === "scheduled") loudnessJob = { kind: "idle" };
    pendingAfterIdle = false;
    setLoudnessStatus(get().loudness ? "measured" : "idle");
    return;
  }
  if (loudnessJob.kind === "running") {
    loudnessJob = { ...loudnessJob, rerun: true };
    return;
  }
  const abort = new AbortController();
  pendingAfterIdle = false;
  loudnessJob = { kind: "running", rerun: false, abort };
  setLoudnessStatus("measuring");
  try {
    const got: { node?: LoudnessNode } = {};
    let aborted = false;
    const shouldAbort = () => {
      if (abort.signal.aborted || isBusyForLoudness()) {
        aborted = true;
        if (!abort.signal.aborted) abort.abort();
        return true;
      }
      return false;
    };
    const lanes = await renderFilm(
      async (ctx) => {
        await load(ctx);
        got.node = new LoudnessNode(ctx, STEREO);
        got.node.connect(ctx.destination);
        return got.node;
      },
      { shouldAbort, signal: abort.signal },
    );
    if (aborted || abort.signal.aborted || isBusyForLoudness()) {
      pendingAfterIdle = true;
      if (!isBusyForLoudness()) {
        loudnessJob = { kind: "running", rerun: true, abort };
        setLoudnessStatus("measuring");
      } else {
        setLoudnessStatus("deferred");
      }
      return;
    }
    if (!lanes || !got.node) {
      if (audibleMixFingerprint() === null) lastFingerprint = fp;
      set({ loudness: null });
      setLoudnessStatus("idle");
      return;
    }
    const m = new Float32Array(got.node.metricCount);
    for (let i = 0; i < 20; i++) {
      if (abort.signal.aborted || isBusyForLoudness()) {
        pendingAfterIdle = true;
        if (!isBusyForLoudness()) {
          loudnessJob = { kind: "running", rerun: true, abort };
          setLoudnessStatus("measuring");
        } else {
          setLoudnessStatus("deferred");
        }
        return;
      }
      got.node.getFloatLoudnessData(m);
      if (LoudnessNode.from(m).currentTime >= DURATION - 0.2) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const s = LoudnessNode.from(m),
      target = Number(lanes.lufs ?? -14);
    if (!Number.isFinite(s.integratedLoudness)) {
      lastFingerprint = fp;
      set({ loudness: null });
      setLoudnessStatus("idle");
      return;
    }
    const gain =
      normalizationDelta(s.integratedLoudness, target, s.maximumTruePeakLevel, MIX_CEILING) ??
      target - s.integratedLoudness;
    lastFingerprint = fp;
    set({
      loudness: {
        before: s.integratedLoudness,
        target,
        gain,
        truePeak: s.maximumTruePeakLevel + gain,
        held: target - s.integratedLoudness - gain,
      },
    });
    setLoudnessStatus("measured");
  } catch (e) {
    if (abort.signal.aborted || isBusyForLoudness()) {
      pendingAfterIdle = true;
      if (!isBusyForLoudness()) {
        loudnessJob = { kind: "running", rerun: true, abort };
        setLoudnessStatus("measuring");
      } else {
        setLoudnessStatus("deferred");
      }
      return;
    }
    console.warn("The meter couldn't measure the film's loudness", e);
    setLoudnessStatus(get().loudness ? "measured" : "idle");
  } finally {
    const shouldRerun = loudnessJob.kind === "running" && loudnessJob.rerun;
    loudnessJob = { kind: "idle" };
    if (shouldRerun) measureFinal();
  }
};
