import { EDIT, fromSource } from "film/edit";

import { mapVoice } from "../../src/timing-data.mjs";
import { clockForTimeline } from "../../src/timing-state.mjs";
import { shotEnd, shotIndex } from "../core/film";
import { applyEdit, DURATION, SHOTS_OUT as SHOTS } from "../core/filmMeta";
import { getFile } from "../core/net";
import { type Line, S, wake } from "../core/state";
import { stored } from "../core/storage";
import { get, invalidatePictures, say, set, setPref } from "../core/store";
import { AUDIO_TIME_DIGITS, AUDIO_TIME_SCALE, FPS, pad, roundAudioTime, stamp } from "../core/time";
import * as transport from "../playback/transport";
import { skimSound } from "../sound/skim";
import { studioPlaybackEnd } from "../sound/sound";
import { FAST_WPM, SLOW_WPM } from "../sound/voice-view";
import { drawPlayhead, sized, tone, UI_FONT } from "./canvas";
import { boxEnd, boxMove, boxPick, boxStart, canGrabPlayhead, isSelectionModifier } from "./rowbox";
import { LANE_H, rows, SHOTS_STRIP, WORDS_H } from "./rows";
import { invalidateShown, isElementShown, onShownResize } from "./visible";
import {
  cancelZoom,
  createZoomState,
  stepZoom,
  wheelZoomFactor,
  zoomAboutPlayhead,
  zoomAtCursor,
  zoomImmediate,
} from "./zoom";

const STILL = 6;
const MIN_FRAME_PIXELS_FOR_SUBFRAME = 48;
const HOLDS = new Set(["zz", "note1", "code", "typing"]);

type Box =
  | { type: "beat"; id: string; x0: number; x1: number; y0: number; y1: number }
  | { type: "line" | "gap"; i: number; x0: number; x1: number; y0: number; y1: number };
let boxes: Box[] = [];
let selected: { type: "beat"; id: string } | { type: "line"; i: number } | null = null;
let stuck: [number, number][] = [];
let beatRev = -1,
  beatOrder: [string, (typeof EDIT.beats)[string]][] = [];
const orderedBeats = () => {
  if (beatRev === S.timesRev) return beatOrder;
  beatRev = S.timesRev;
  return (beatOrder = Object.entries(EDIT.beats).sort((p, q) => p[1].at - q[1].at));
};
const wordWidths = new Map<string, number>();
let frozenCentre: number | null = null;
let slid:
  | { kind: "pan"; c: number; t: number }
  | { kind: "edit"; c: number; t: number; span: number }
  | null = null;
const zoomState = createZoomState();
let animatedSpan: number | null = null;
let animatedSpanBase = Number.NaN;
let zoomFrame = 0;
let zoomLastNow = 0;
let zoomFineStart = false;
let spanStoreTimer = 0;
let spanToStore = "";
const zoomSpanListeners = new Set<(span: number) => void>();

export const subscribeZoomSpan = (fn: (span: number) => void) => {
  zoomSpanListeners.add(fn);
  return () => {
    zoomSpanListeners.delete(fn);
  };
};

const notifyZoomSpan = (span: number) => {
  for (const fn of zoomSpanListeners) fn(span);
};

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const stopZoomFrame = () => {
  if (zoomFrame) {
    cancelAnimationFrame(zoomFrame);
    zoomFrame = 0;
  }
  zoomLastNow = 0;
};

const activeSpan = () => {
  const storeSpan = get().span;
  if (animatedSpan !== null && storeSpan === animatedSpanBase) return animatedSpan;
  if (animatedSpan !== null) {
    stopZoomFrame();
    cancelZoom(zoomState);
    animatedSpan = null;
  }
  return storeSpan;
};

const commitSettledSpan = (span: number) => {
  animatedSpan = null;
  animatedSpanBase = Number.NaN;
  if (get().span !== span) set({ span });
  scheduleSpanStorage(span);
  notifyZoomSpan(span);
  if (fineTimelineZoom(span) !== zoomFineStart) S.overlayDirty = true;
};

export const cancelZoomAnimation = () => {
  if (!zoomState.active && !zoomFrame && animatedSpan === null) return;
  stopZoomFrame();
  cancelZoom(zoomState);
  if (animatedSpan !== null) commitSettledSpan(animatedSpan);
};

let zoomCancelHooksBound = false;
const ensureZoomCancelHooks = () => {
  if (zoomCancelHooksBound) return;
  zoomCancelHooksBound = true;
  if (typeof transport.onSeek === "function") transport.onSeek(cancelZoomAnimation);
  if (typeof S.watch === "function") {
    S.watch("playing", () => {
      if (S.playing) cancelZoomAnimation();
    });
    S.watch("time", () => {
      if (!S.playing) cancelZoomAnimation();
    });
  }
};

const flushSpanStorage = () => {
  if (!spanStoreTimer) return;
  clearTimeout(spanStoreTimer);
  spanStoreTimer = 0;
  stored.set("span", spanToStore, sessionStorage);
};

const scheduleSpanStorage = (span: number) => {
  spanToStore = String(span);
  if (typeof window === "undefined") {
    stored.set("span", spanToStore, sessionStorage);
    return;
  }
  if (spanStoreTimer) clearTimeout(spanStoreTimer);
  spanStoreTimer = window.setTimeout(() => {
    spanStoreTimer = 0;
    stored.set("span", spanToStore, sessionStorage);
  }, 150);
};

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushSpanStorage);
}

const rulerWidth = () => {
  const ruler = S.el?.ruler;
  if (!ruler) return 0;
  return typeof ruler.getBoundingClientRect === "function"
    ? getCachedRect(ruler).width
    : (ruler.clientWidth ?? 0);
};

export const shown = () =>
  slid?.kind === "edit" && slid.t === S.t
    ? slid.span
    : Math.min(activeSpan(), studioPlaybackEnd());
export const fineTimelineZoom = (span = shown(), width = rulerWidth()) =>
  span < 6 / FPS || width >= span * FPS * MIN_FRAME_PIXELS_FOR_SUBFRAME;
export const timelineCursorTime = (time: number, fine = fineTimelineZoom()) =>
  fine ? roundAudioTime(time) : Math.round(time * FPS) / FPS;
export const seekOnTimeline = (time: number) => transport.seekExact(timelineCursorTime(time));
export const marks = {
  voice: (lines: Line[]) => mapVoice(lines, clockForTimeline("voice")),
  voiceLoaded: () => {},
  notes: () =>
    [] as {
      t: number;
      to?: number;
      done: boolean;
      check: boolean;
      asking?: boolean;
      color?: string;
    }[],
  optionRanges: () => [] as [number, number][],
  ai: () => [] as { a: number; b: number; level?: "ok" | "warn" | "fail" }[],
  lanes: () => {},
  lanesPlayback: () => {},
  cam: () => {},
  keys: () => {},
  layers: () => {},
  openfilm: () => {},
  text: () => {},
};

export const paceOf = (i: number) => {
  const l = S.voice.lines[i];
  if (!l || l.words.length < 4 || l.e <= l.s) return null;
  return (l.words.length / (l.e - l.s)) * 60 * (EDIT.voice.edits[i]?.speed ?? 1);
};
const findStuck = () => {
  const out: [number, number][] = [];
  const motionBeats = orderedBeats()
    .filter(([, m]) => m.kind === "motion")
    .map(([id, m]) => [id, fromSource(m.at), fromSource(m.at + m.dur)] as const)
    .sort((p, q) => p[1] - q[1]);
  SHOTS.forEach((s, i) => {
    if (s.pull || s.walk || s.pan) return;
    const a = s.t,
      b = shotEnd(i);
    let from = a;
    for (const [id, x, y] of motionBeats) {
      if (HOLDS.has(id) && !(id === "typing" && !s.hideMan)) continue;
      if (y <= a || x >= b) continue;
      if (x - from >= STILL) out.push([from, x]);
      from = Math.max(from, y);
    }
    if (b - from >= STILL) out.push([from, b]);
  });
  return out;
};
export const wordNear = (out: number) => {
  let best = null,
    d = 1e9;
  for (const l of S.voiceOut)
    for (const w of l.words) {
      const e = Math.abs(w.s - out);
      if (e < d) {
        d = e;
        best = w;
      }
    }
  return { word: best, gap: d };
};

const describeSelection = () => {
  if (selected?.type === "beat") {
    const b = EDIT.beats[selected.id],
      out = fromSource(b.at);
    set({ selection: [b.title, `${stamp(out)}, at the word "${wordNear(out).word?.w ?? ""}"`] });
  } else if (selected?.type === "line") {
    const i = selected.i,
      l = S.voice.lines[i],
      pace = paceOf(i),
      next = S.voice.lines[i + 1];
    set({
      selection: [
        l.text,
        `${pace ? `${Math.round(pace)} words/min · ` : ""}${(next ? next.s - l.e : 0).toFixed(2)} s pause after`,
      ],
    });
  } else {
    const off = S.voice.lines.filter((_, i) => {
      const p = paceOf(i);
      return p && (p > FAST_WPM || p < SLOW_WPM);
    }).length;
    set({
      selection: [
        `${off} sentences off pace (tinted) · ${stuck.length} stretches still for over ${STILL} s (red line)`,
        `Zoom ${((EDIT.zoomRate ?? 0) * 100).toFixed(1)}% per second`,
      ],
    });
  }
};

export const refreshVoiceTimes = (notify = true) => {
  S.voiceBase = S.voice.lines.map((l) => ({
    ...l,
    words: l.words.map((w) => ({ ...w })),
  }));
  S.voiceOut = marks.voice(S.voiceBase);
  if (notify) marks.voiceLoaded();
};
export const refreshTimes = (deferDraw = false, dirtyScene = true) => {
  applyEdit();
  S.timesRev++;
  refreshVoiceTimes();
  if (dirtyScene) S.dirty = true;
  else {
    S.overlayDirty = true;
    S.timelineDirty = true;
    S.tracksDirty = true;
  }
  stuck = findStuck();
  describeSelection();
  if (S.tools) {
    if (deferDraw) scheduleTimelineDraw();
    else drawTimelines();
  }
};

let waveCanvas: HTMLCanvasElement | null = null;
let waveKey = "";

const drawWave = (
  g: CanvasRenderingContext2D,
  a: number,
  b: number,
  w: number,
  y: number,
  h: number,
) => {
  const { peaks, step } = S.voice;
  if (!peaks.length || w <= 0 || h <= 0) return;
  const fill = tone("muted-foreground"),
    d = devicePixelRatio || 1,
    key = `${a}|${b}|${w}|${h}|${S.timesRev}|${peaks.length}|${fill}|${d}`;
  if (!waveCanvas) waveCanvas = document.createElement("canvas");
  if (waveKey !== key) {
    waveKey = key;
    const pw = Math.round(w * d),
      ph = Math.round(h * d);
    if (waveCanvas.width !== pw || waveCanvas.height !== ph) {
      waveCanvas.width = pw;
      waveCanvas.height = ph;
    }
    const wg = waveCanvas.getContext("2d")!;
    wg.setTransform(d, 0, 0, d, 0, 0);
    wg.clearRect(0, 0, w, h);
    wg.fillStyle = fill;
    const vc = clockForTimeline("voice"),
      span = b - a,
      maxI = peaks.length;
    let i0 = Math.floor(vc.sourceAt(a) / step);
    for (let x = 0; x < w; x++) {
      const nextRaw = Math.floor(vc.sourceAt(a + ((x + 1) / w) * span) / step),
        i1 = Math.max(i0 + 1, nextRaw);
      let p = 0;
      const hi = i1 < maxI ? i1 : maxI;
      for (let i = i0 > 0 ? i0 : 0; i < hi; i++) if (peaks[i] > p) p = peaks[i];
      if (p > 0.012) {
        const bar = (p * h) / 2;
        wg.fillRect(x, h / 2 - bar, 1, Math.max(1, bar * 2));
      }
      i0 = nextRaw;
    }
  }
  g.drawImage(waveCanvas, 0, 0, waveCanvas.width, waveCanvas.height, 0, y, w, h);
};
export const viewCentre = () => {
  const v = shown(),
    end = studioPlaybackEnd();
  if (slid && S.t !== slid.t) {
    if (slid.kind === "edit" || Math.abs(S.t - slid.c) > v / 2) slid = null;
    else slid.t = S.t;
  }
  if (slid?.kind === "edit") return frozenCentre ?? slid.c;
  const c = frozenCentre ?? slid?.c ?? S.t;
  return v >= end ? end / 2 : Math.max(v / 2, Math.min(end - v / 2, c));
};
export const onPlayhead = (x: number, w: number, touch: boolean) => {
  const { a, v } = view();
  return Math.abs(x - ((S.t - a) / v) * w) <= (touch ? 10 : 4);
};
export { isSelectionModifier };
export const playheadDragHit = (x: number, w: number, touch: boolean, add: boolean) =>
  canGrabPlayhead(add, onPlayhead(x, w, touch));
export const view = () => {
  const v = shown();
  return { a: viewCentre() - v / 2, v };
};
export const keepNudgeView = () => {
  if (slid?.kind === "edit" && slid.t === S.t) return;
  const { a, v } = view();
  slid = { kind: "edit", c: a + v / 2, t: S.t, span: v };
};
export const timeAt = (x: number, w: number) => {
  const { a, v } = view();
  if (v <= 0 || w <= 0) return 0;
  return a + (x / w) * v;
};
export const holdView = (on: boolean) => {
  const before = view();
  frozenCentre = on ? viewCentre() : null;
  const after = view();
  if (
    after.a !== before.a ||
    after.v !== before.v ||
    (drawnViewport !== undefined && (after.a !== drawnViewport.a || after.v !== drawnViewport.v))
  ) {
    scheduleTimelineDraw();
  }
};

export type PlayheadScrub = {
  kind: "scrub";
  move: (x: number, width: number) => void;
  end: () => void;
};

const timelineEdgeScroll = (onScroll: (a: number, v: number) => void, active = () => true) => {
  let x = 0,
    width = 0,
    frame: number | null = null,
    previousFrame = 0,
    panned = false;
  const scrollRate = () => {
    const edge = Math.min(32, width / 4);
    if (!edge) return 0;
    const offset = x < edge ? x - edge : Math.max(0, x - (width - edge));
    return Math.max(-1, Math.min(1, offset / edge));
  };
  const scroll = (now: number) => {
    frame = null;
    if (!active()) return;
    if (now <= previousFrame) {
      frame = requestAnimationFrame(scroll);
      return;
    }
    const { a, v } = view();
    const elapsed = Math.min(0.05, (now - previousFrame) / 1000);
    const start = Math.max(0, Math.min(studioPlaybackEnd() - v, a + scrollRate() * v * elapsed));
    if (start === a) return;
    frozenCentre = start + v / 2;
    panned = true;
    previousFrame = now;
    frame = requestAnimationFrame(scroll);
    onScroll(start, v);
  };
  const stopScroll = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
  return {
    move(nextX: number, nextWidth: number) {
      x = nextX;
      width = nextWidth;
      if (!scrollRate()) stopScroll();
      else if (frame === null) {
        previousFrame = performance.now();
        frame = requestAnimationFrame(scroll);
      }
    },
    end() {
      stopScroll();
      if (panned && active()) slid = { kind: "pan", c: viewCentre(), t: S.t };
    },
  };
};

export const beginTimelineBlockDrag = (
  x: number,
  width: number,
  replay: (event: PointerEvent) => void,
) => {
  cancelZoomAnimation();
  holdView(true);
  const origin = timeAt(x, width);
  let pointer: PointerEvent | null = null;
  const scroll = timelineEdgeScroll(() => {
    if (!pointer) return;
    replay(pointer);
    drawTimelines();
  });
  return {
    move(event: PointerEvent, x: number, width: number) {
      if (event.type === "pointermove") {
        pointer = event;
        scroll.move(x, width);
      }
      return timeAt(Math.max(0, Math.min(width, x)), width) - origin;
    },
    end() {
      pointer = null;
      scroll.end();
      holdView(false);
    },
  };
};

export const beginPlayheadScrub = (audition = false): PlayheadScrub => {
  cancelZoomAnimation();
  const drag = { resume: S.playing };
  S.dragging = drag;
  S.scrubbing = true;
  holdView(true);
  if (drag.resume) transport.setPlaying(false);
  else transport.stopAudioPreview();

  let grip = 0;
  let ended = false;
  const moveHead = (a: number, v: number) => {
    const time = timelineCursorTime(a + grip * v, fineTimelineZoom(v));
    const target = Math.max(a, Math.min(a + v, time));
    if (target === S.t) return;
    transport.seekExact(target);
    if (audition) skimSound(S.t);
  };
  const scroll = timelineEdgeScroll(
    (a, v) => {
      moveHead(a, v);
      scheduleTimelineDraw();
    },
    () => S.dragging === drag,
  );
  const cleanup = () => {
    if (typeof window === "undefined") return;
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    window.removeEventListener("blur", end);
  };
  const end = () => {
    if (ended) return;
    ended = true;
    cleanup();
    scroll.end();
    if (S.dragging !== drag) {
      if (!S.dragging && S.scrubbing) {
        S.scrubbing = false;
        S.sceneDirty = true;
        wake("render");
      }
      return;
    }
    S.dragging = null;
    S.scrubbing = false;
    S.sceneDirty = true;
    wake("render");
    holdView(false);
    if (drag.resume && !S.playing) transport.setPlaying(true);
  };
  if (typeof window !== "undefined") {
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
  }
  return {
    kind: "scrub",
    move(x, width) {
      if (S.dragging !== drag || !width) return;
      grip = Math.max(0, Math.min(width, x)) / width;
      const { a, v } = view();
      moveHead(a, v);
      scroll.move(x, width);
    },
    end,
  };
};

const fitCanvasText = (g: CanvasRenderingContext2D, text: string, maxW: number): string => {
  if (maxW <= 4 || g.measureText(text).width <= maxW) return text;
  if (g.measureText("…").width > maxW) return "";
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (g.measureText(`${text.slice(0, mid)}…`).width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? `${text.slice(0, lo).trimEnd()}…` : "";
};

const optionRangesKey = (ranges: readonly [number, number][]) => {
  if (!ranges.length) return "";
  let key = "";
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i]!;
    key += `${r[0]},${r[1]};`;
  }
  return key;
};

const activeWordMark = (t: number, a: number, b: number) => {
  if (!rows.voice) return "";
  let mark = "";
  for (let li = 0; li < S.voiceOut.length; li++) {
    const l = S.voiceOut[li]!;
    if (l.e < a || l.s > b || l.e < t || l.s > t) continue;
    for (let wi = 0; wi < l.words.length; wi++) {
      const word = l.words[wi]!;
      if (t >= word.s && t <= word.e) mark += `${li}:${wi};`;
    }
  }
  return mark;
};

let detailPaintedOn: WeakRef<HTMLCanvasElement> | undefined;
let detailBaseCanvas: HTMLCanvasElement | null = null;
let detailBaseCtx: CanvasRenderingContext2D | null = null;
let dcVisibleWords: { w: string; x: number; s: number; e: number }[] = [];
let dcWordsY = 0;
const handleDetailContextRestored = (e: Event) => {
  if (e.currentTarget !== S.el?.detail) return;
  detailPaintedOn = undefined;
  detailBaseCanvas = null;
  detailBaseCtx = null;
  scheduleTimelineDraw();
};
let dcW = -1,
  dcH = -1,
  dcD = -1,
  dcA = Number.NaN,
  dcV = Number.NaN,
  dcShotsH = -1,
  dcVoiceH = -1,
  dcActionH = -1,
  dcCurShot = -2,
  dcTimesRev = -1,
  dcVoiceLen = -1,
  dcPeaksLen = -1,
  dcVoiceReady = false,
  dcShotsRev = -1,
  dcSoundRev = -1;
let dcTheme = "",
  dcWordMark = "",
  dcSelType = "",
  dcSelVal: string | number = "",
  dcOptGroup = "",
  dcOptKey = "";
let dcVoiceOut: unknown = null,
  dcEdits: unknown = null,
  dcComments: unknown = null,
  dcNotes: unknown = null;

const paintDetailStatic = (
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  a: number,
  v: number,
  curShot: number,
) => {
  const b = a + v;
  const X = (s: number) => ((s - a) / v) * w;
  const { shots: SH, voiceY: VY, actionY: AY } = rows,
    VH = rows.voice - WORDS_H;
  g.fillStyle = tone("track");
  g.fillRect(0, 0, w, h);
  g.font = `12px ${UI_FONT}`;
  g.textBaseline = "middle";
  const named = SH > SHOTS_STRIP;
  SHOTS.forEach((s, i) => {
    const e = shotEnd(i);
    if (e < a || s.t > b) return;
    const x0 = Math.max(0, X(s.t)),
      x1 = Math.min(w, X(e));
    if (named) {
      g.fillStyle = i === curShot ? tone("shot-now") : i % 2 ? tone("card") : tone("main-track");
      g.fillRect(x0, 0, x1 - x0 - 1, SH);
      const maxShotW = Math.max(0, x1 - x0 - 7);
      if (maxShotW >= 12) {
        const shotText = fitCanvasText(g, `${i} ${S.comments[i] ?? ""}`.trimEnd(), maxShotW);
        if (shotText) {
          g.fillStyle = tone("foreground");
          g.fillText(shotText, x0 + 4, SH / 2);
        }
      }
    }
    g.fillStyle = tone("grid");
    g.fillRect(X(s.t), SH, 1, h - SH);
  });
  boxes = [];
  g.fillStyle = tone("stuck");
  for (const [x, y] of stuck) if (y > a && x < b) g.fillRect(X(x), SH - 2, X(y) - X(x), 3);
  if (rows.voice)
    S.voiceOut.forEach((l, i) => {
      const n = S.voiceOut[i + 1];
      if (n && n.s > a && l.e < b && X(n.s) - X(l.e) > 4)
        boxes.push({ type: "gap", i, x0: X(l.e), x1: X(n.s), y0: VY, y1: VY + VH });
      if (l.e < a || l.s > b) return;
      const pace = paceOf(i),
        on = selected?.type === "line" && selected.i === i;
      g.fillStyle = tone(
        on
          ? "pace-pick"
          : pace && pace > FAST_WPM
            ? "pace-fast"
            : pace && pace < SLOW_WPM
              ? "pace-slow"
              : "pace",
      );
      g.fillRect(X(l.s), VY, X(l.e) - X(l.s), VH);
      boxes.push({ type: "line", i, x0: X(l.s), x1: X(l.e), y0: VY, y1: VY + VH });
      if (EDIT.voice.edits[i]) {
        g.fillStyle = tone("primary");
        g.fillRect(X(l.s), VY, X(l.e) - X(l.s), 2);
      }
    });
  if (rows.voice) drawWave(g, a, b, w, VY, VH);
  const count = Math.max(2, Math.floor(rows.action / LANE_H)),
    moves = Math.max(1, Math.round(count * 0.6));
  const lanes: Record<string, number[]> = {
    motion: Array(moves).fill(-1e9),
    sound: Array(Math.max(1, count - moves)).fill(-1e9),
  };
  const BASE: Record<string, number> = { motion: AY, sound: AY + moves * LANE_H };
  g.font = `11px ${UI_FONT}`;
  for (const [id, m] of orderedBeats()) {
    const o0 = fromSource(m.at),
      o1 = fromSource(m.at + m.dur);
    if (o1 < a || o0 > b) continue;
    const row = lanes[m.kind],
      x0 = X(o0),
      x1 = Math.max(x0 + 10, X(o1));
    let lane = row.findIndex((end) => x0 >= end + 2);
    if (lane < 0) lane = 0;
    const label = HOLDS.has(id) ? x0 + 6 : x1;
    row[lane] = Math.max(x1, x0 + (m.title.length * 5.6 + 8));
    const y = BASE[m.kind] + lane * LANE_H,
      on = selected?.type === "beat" && selected.id === id;
    g.fillStyle = tone(
      m.kind === "sound"
        ? "beat-sound"
        : HOLDS.has(id)
          ? "beat-hold"
          : m.curve === "snap"
            ? "beat-snap"
            : "beat-move",
    );
    g.fillRect(x0, y, x1 - x0, 13);
    if (on) {
      g.strokeStyle = tone("pick");
      g.lineWidth = 2;
      g.strokeRect(x0 + 1, y + 1, x1 - x0 - 2, 11);
    }
    const labelSpan = Math.max(0, Math.min(w - x0 - 2, x1 - x0 - 4));
    if (labelSpan >= 10) {
      const beatLabel = fitCanvasText(g, m.title, labelSpan);
      if (beatLabel) {
        g.fillStyle = tone("foreground");
        g.fillText(beatLabel, x0 + 3, y + 7);
      }
    }
    g.fillStyle = tone("primary");
    for (const [off] of m.sounds)
      if (m.kind === "motion") g.fillRect(X(fromSource(m.at + off)), y + 10, 2, 3);
    boxes.unshift({ type: "beat", id, x0, x1: Math.min(x1, label + 60), y0: y, y1: y + 13 });
  }
  g.fillStyle = tone("warn");
  for (const [s0, s1] of marks.optionRanges())
    if (s1 >= a && s0 <= b) g.fillRect(X(s0), h - 5, Math.max(1, X(s1) - X(s0)), 4);
  dcVisibleWords = [];
  dcWordsY = VY + VH + 11;
  g.font = `12px ${UI_FONT}`;
  let right = -1;
  for (const l of rows.voice ? S.voiceOut : []) {
    if (l.e < a || l.s > b) continue;
    for (const word of l.words) {
      const x = X(word.s);
      if (x < -40 || x > w || x <= right + 3) continue;
      let wd = wordWidths.get(word.w);
      if (wd === undefined) {
        wd = g.measureText(word.w).width;
        wordWidths.set(word.w, wd);
      }
      dcVisibleWords.push({ w: word.w, x, s: word.s, e: word.e });
      right = x + wd;
    }
  }
  if (rows.voice && !S.voice.lines.length) {
    const hintX = Math.max(8, X(0) + 6);
    const rawHint = !S.voiceReady
      ? "Reading the voice track…"
      : w < 340
        ? "No voice track"
        : "No assembled voice track yet";
    const hintLabel = fitCanvasText(g, rawHint, Math.max(0, w - hintX - 4));
    if (hintLabel) {
      const hintW = g.measureText(hintLabel).width;
      g.fillStyle = tone("track");
      g.fillRect(hintX - 3, VY + VH + 4, hintW + 6, 14);
      g.fillStyle = tone("muted-foreground");
      g.fillText(hintLabel, hintX, VY + VH + 11);
    }
  }
  const noteLanes = new Map<
    string,
    { path: Path2D; color: string; alpha: number; lastX: number; runs: [number, number][] }
  >();
  for (const n of marks.notes()) {
    if ((n.to ?? n.t) < a || n.t > b) continue;
    const x = X(n.t);
    const state = n.done ? "note-done" : n.asking ? "ai" : n.check ? "warn" : "primary";
    const key = `${state}/${n.color ?? ""}`;
    let lane = noteLanes.get(key);
    if (!lane) {
      lane = {
        path: new Path2D(),
        color: n.color ?? tone(state),
        alpha: state === "primary" ? 0.4 : 0.35,
        lastX: -Infinity,
        runs: [],
      };
      noteLanes.set(key, lane);
    }
    if (n.to && !n.done) {
      g.fillStyle = lane.color;
      g.fillRect(x, SH + 1, Math.max(2, X(n.to) - x), 3);
    }
    if (x - lane.lastX >= 2) {
      lane.path.moveTo(x - 5, SH + 1);
      lane.path.lineTo(x + 5, SH + 1);
      lane.path.lineTo(x, SH + 10);
      lane.lastX = x;
    }
    if (n.done) continue;
    const px = Math.floor(x),
      run = lane.runs.at(-1);
    if (run && px <= run[1] + 1) run[1] = Math.max(run[1], px);
    else lane.runs.push([px, px]);
  }
  for (const lane of noteLanes.values()) {
    g.globalAlpha = 1;
    g.fillStyle = lane.color;
    g.fill(lane.path);
    g.globalAlpha = lane.alpha;
    for (const [x0, x1] of lane.runs) g.fillRect(x0, SH + 10, x1 - x0 + 1, h - SH - 10);
  }
  g.globalAlpha = 1;
  g.fillStyle = tone("background");
  g.fillRect(0, AY - 1, w, 1);
  g.fillRect(0, h - 1, w, 1);
};

const drawDetail = () => {
  const c = S.el.detail;
  const backingWidth = c.width,
    backingHeight = c.height,
    { g, w, h } = sized(c);
  if (!c.width || w <= 0 || h <= 0 || g.isContextLost?.()) return;
  const { a, v } = view();
  if (v <= 0) return;
  const t = S.t,
    d = devicePixelRatio || 1,
    theme = tone("track"),
    curShot = rows.shots > SHOTS_STRIP ? shotIndex(t) : -1,
    wordMark = activeWordMark(t, a, a + v),
    st = get(),
    notesRef = marks.notes(),
    optGroup = st.groupName ?? "",
    optKey = optionRangesKey(marks.optionRanges()),
    selType = selected?.type ?? "",
    selVal = selected?.type === "beat" ? selected.id : selected?.type === "line" ? selected.i : "";

  const newCanvas = detailPaintedOn?.deref() !== c;
  const staticDirty =
    newCanvas ||
    !detailBaseCanvas ||
    !detailBaseCtx ||
    detailBaseCanvas.width !== c.width ||
    detailBaseCanvas.height !== c.height ||
    backingWidth !== c.width ||
    backingHeight !== c.height ||
    dcW !== w ||
    dcH !== h ||
    dcD !== d ||
    dcA !== a ||
    dcV !== v ||
    dcShotsH !== rows.shots ||
    dcVoiceH !== rows.voice ||
    dcActionH !== rows.action ||
    dcTheme !== theme ||
    dcCurShot !== curShot ||
    dcTimesRev !== S.timesRev ||
    dcVoiceOut !== S.voiceOut ||
    dcVoiceLen !== S.voice.lines.length ||
    dcPeaksLen !== S.voice.peaks.length ||
    dcVoiceReady !== S.voiceReady ||
    dcEdits !== EDIT.voice.edits ||
    dcComments !== S.comments ||
    dcShotsRev !== st.shotsRev ||
    dcSoundRev !== st.soundRev ||
    dcSelType !== selType ||
    dcSelVal !== selVal ||
    dcNotes !== notesRef ||
    dcOptGroup !== optGroup ||
    dcOptKey !== optKey;
  const wordDirty = dcWordMark !== wordMark;
  if (!staticDirty && !wordDirty) return;
  if (staticDirty) {
    if (newCanvas) {
      c.addEventListener("contextrestored", handleDetailContextRestored);
      detailPaintedOn = new WeakRef(c);
    }
    if (!detailBaseCanvas) detailBaseCanvas = document.createElement("canvas");
    if (detailBaseCanvas.width !== c.width) detailBaseCanvas.width = c.width;
    if (detailBaseCanvas.height !== c.height) detailBaseCanvas.height = c.height;
    if (!detailBaseCtx) detailBaseCtx = detailBaseCanvas.getContext("2d")!;
    detailBaseCtx.setTransform(d, 0, 0, d, 0, 0);
    detailBaseCtx.clearRect(0, 0, w, h);
    dcW = w;
    dcH = h;
    dcD = d;
    dcA = a;
    dcV = v;
    dcShotsH = rows.shots;
    dcVoiceH = rows.voice;
    dcActionH = rows.action;
    dcTheme = theme;
    dcCurShot = curShot;
    dcTimesRev = S.timesRev;
    dcVoiceOut = S.voiceOut;
    dcVoiceLen = S.voice.lines.length;
    dcPeaksLen = S.voice.peaks.length;
    dcVoiceReady = S.voiceReady;
    dcEdits = EDIT.voice.edits;
    dcComments = S.comments;
    dcShotsRev = st.shotsRev;
    dcSoundRev = st.soundRev;
    dcSelType = selType;
    dcSelVal = selVal;
    dcNotes = notesRef;
    dcOptGroup = optGroup;
    dcOptKey = optKey;
    paintDetailStatic(detailBaseCtx, w, h, a, v, curShot);
  }
  dcWordMark = wordMark;
  g.clearRect(0, 0, w, h);
  g.drawImage(detailBaseCanvas!, 0, 0, w, h);
  if (dcVisibleWords.length) {
    g.font = `12px ${UI_FONT}`;
    g.textBaseline = "middle";
    g.fillStyle = tone("foreground");
    for (const word of dcVisibleWords) {
      if (!(t >= word.s && t <= word.e)) g.fillText(word.w, word.x, dcWordsY);
    }
    if (wordMark) {
      g.fillStyle = tone("primary");
      for (const word of dcVisibleWords) {
        if (t >= word.s && t <= word.e) g.fillText(word.w, word.x, dcWordsY);
      }
    }
  }
};
const drawAi = (
  g: CanvasRenderingContext2D,
  X: (s: number) => number,
  a: number,
  b: number,
  h: number,
  alpha: number,
) => {
  for (const s of marks.ai()) {
    if (s.b < a || s.a > b) continue;
    const x0 = X(s.a),
      x1 = Math.max(x0 + 2, X(s.b));
    g.fillStyle = tone(s.level === "fail" ? "destructive" : s.level === "warn" ? "warn" : "ai");
    g.globalAlpha = alpha;
    g.fillRect(x0, 0, x1 - x0, h);
    g.globalAlpha = 1;
    g.fillRect(x0, 0, 2, h);
  }
  g.globalAlpha = 1;
};

const rulerSteps = [1, 2, 3, 5, 10, 15, ...[1, 2, 5, 10, 30, 60].map((seconds) => seconds * FPS)];
const audioRulerSteps = [5, 10, 20, 50, 100, 200, 500, 1000, 2000];
const rulerLabels = new Map<number, string>();
const rulerLabel = (s: number) => {
  let label = rulerLabels.get(s);
  if (!label) {
    label = `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
    rulerLabels.set(s, label);
  }
  return label;
};

type RulerTickLabel = { tick: number; x: number; lx: number; lw: number; label: string };
let rulerCleanCanvas: HTMLCanvasElement | null = null;
let rulerCacheKey = "";
let rulerTickLabels: RulerTickLabel[] = [];
let rulerTextColor = "";

const drawRuler = () => {
  const c = S.el.ruler,
    { g, w, h } = sized(c);
  if (!c.width || w <= 0 || h <= 0 || g.isContextLost?.()) return;
  const { a, v } = view();
  if (v <= 0) return;
  const b = a + v,
    scale = w / v,
    X = (s: number) => (s - a) * scale,
    d = devicePixelRatio || 1;
  const inOut = get().inOut;
  const aiSpans = marks.ai();
  const showEnd = DURATION > 0 && studioPlaybackEnd() > DURATION && a <= DURATION && DURATION <= b;
  const bg = tone("background"),
    textColor = tone("ruler-text");
  const inOutKey = inOut ? `${inOut[0]},${inOut[1]}` : "";
  let aiKey = "";
  for (let i = 0; i < aiSpans.length; i++) {
    const s = aiSpans[i]!;
    if (s.b < a || s.a > b) continue;
    aiKey += `${s.a},${s.b},${s.level ?? "ok"};`;
  }
  const key = `${w}|${h}|${d}|${a}|${v}|${inOutKey}|${aiKey}|${showEnd ? DURATION : -1}|${bg}|${textColor}`;
  if (rulerCacheKey !== key || !rulerCleanCanvas) {
    rulerCacheKey = key;
    rulerTextColor = textColor;
    if (!rulerCleanCanvas) rulerCleanCanvas = document.createElement("canvas");
    const pw = Math.round(w * d),
      ph = Math.round(h * d);
    if (rulerCleanCanvas.width !== pw || rulerCleanCanvas.height !== ph) {
      rulerCleanCanvas.width = pw;
      rulerCleanCanvas.height = ph;
    }
    const cg = rulerCleanCanvas.getContext("2d")!;
    cg.setTransform(d, 0, 0, d, 0, 0);
    cg.fillStyle = bg;
    cg.fillRect(0, 0, w, h);
    cg.fillStyle = tone("backdrop");
    cg.fillRect(0, 0, w, 1);
    const fine = fineTimelineZoom(v, w);
    const unitsPerSecond = fine ? AUDIO_TIME_SCALE : FPS;
    const pixelsPerUnit = scale / unitsPerSecond;
    const steps = fine ? audioRulerSteps : rulerSteps;
    const step =
      steps.find((units) => units * pixelsPerUnit >= (fine ? 84 : 72)) ?? steps[steps.length - 1];
    const minor = !fine && step < FPS ? 1 : Math.max(1, step / (step * pixelsPerUnit >= 150 ? 10 : 5));
    const first = Math.max(0, a * unitsPerSecond);
    const last = b * unitsPerSecond;
    cg.beginPath();
    for (let tick = Math.ceil(first / minor) * minor; tick <= last; tick += minor)
      cg.rect(Math.round(X(tick / unitsPerSecond)), 4, 1, 6);
    cg.fillStyle = tone("ruler-dot");
    cg.fill();
    cg.font = `11px ${UI_FONT}`;
    cg.textBaseline = "middle";
    const nextLabels: RulerTickLabel[] = [];
    cg.beginPath();
    for (let tick = Math.ceil(first / step) * step; tick <= last; tick += step) {
      const time = tick / unitsPerSecond;
      const x = Math.round(X(time));
      cg.rect(x, 4, 1, 11);
      const label = fine
        ? stamp(time, AUDIO_TIME_SCALE === 10000 ? AUDIO_TIME_DIGITS : 4)
        : step < FPS
          ? stamp(time)
          : rulerLabel(time);
      const lw = cg.measureText(label).width;
      const lx = x + 4;
      if (lx + lw <= w - 2 || tick === 0) nextLabels.push({ tick, x, lx, lw, label });
    }
    cg.fillStyle = tone("ruler-tick");
    cg.fill();
    rulerTickLabels = nextLabels;
    drawAi(cg, X, a, b, h, 0.3);
    drawInOut(cg, X, w, h);
    if (showEnd) {
      cg.fillStyle = textColor;
      cg.fillRect(Math.round(X(DURATION)), 0, 1, h);
    }
  }
  g.drawImage(rulerCleanCanvas, 0, 0, rulerCleanCanvas.width, rulerCleanCanvas.height, 0, 0, w, h);
  const playheadX = X(S.t);
  g.font = `11px ${UI_FONT}`;
  g.textBaseline = "middle";
  g.fillStyle = rulerTextColor;
  for (let i = 0; i < rulerTickLabels.length; i++) {
    const item = rulerTickLabels[i]!;
    const shiftZero = item.tick === 0 && Math.abs(playheadX - item.x) <= 6;
    const hidden = item.lx < playheadX + 6 && item.lx + item.lw > playheadX - 6;
    if (!hidden) {
      if (item.lx + item.lw <= w - 2) g.fillText(item.label, item.lx, 10);
    } else if (shiftZero) {
      const lx = Math.max(item.lx, Math.round(playheadX) + 8);
      if (lx + item.lw <= w - 2 && !(lx < playheadX + 6 && lx + item.lw > playheadX - 6)) {
        g.fillText(item.label, lx, 10);
      }
    }
  }
  const t = playheadX;
  drawPlayhead(g, t, h);
  g.beginPath();
  g.moveTo(t - 4.5, 1.5);
  g.lineTo(t + 4.5, 1.5);
  g.lineTo(t + 4.5, 9);
  g.quadraticCurveTo(t + 4.5, 11.5, t, 14);
  g.quadraticCurveTo(t - 4.5, 11.5, t - 4.5, 9);
  g.closePath();
  g.fillStyle = bg;
  g.fill();
  g.strokeStyle = tone("pick");
  g.lineWidth = 1.5;
  g.lineJoin = "round";
  g.stroke();
};
const drawInOut = (g: CanvasRenderingContext2D, X: (s: number) => number, w: number, h: number) => {
  const r = get().inOut;
  if (!r) return;
  const x0 = Math.max(-2, X(r[0])),
    x1 = Math.min(w + 2, X(r[1]));
  g.fillStyle = tone("scrim");
  if (x0 > 0) g.fillRect(0, 0, x0, h);
  if (x1 < w) g.fillRect(x1, 0, w - x1, h);
  g.fillStyle = tone("in-out");
  g.fillRect(x0, 0, Math.max(1, x1 - x0), 2);
  g.fillRect(x0, 0, 2, h);
  g.fillRect(x1 - 2, 0, 2, h);
};

let playheadDetail: HTMLElement | null = null;
let playheadScroller: HTMLElement | null = null;
let playheadLine: HTMLElement | null = null;
let playheadTop = "";
let playheadHeight = "";
let playheadWidth = "";
let playheadTranslate = "";

let aiHost: HTMLElement | null = null;
let aiTop = "";
let aiHeight = "";
let aiWidth = "";
let aiTranslate = "";
let aiRenderKey = "";

let rectCache = new WeakMap<Element, DOMRect>();
const rectObserved = new WeakSet<Element>();
let rectScroller: HTMLElement | null = null;
let scrollerClientH = -1;
const observeScrollerRows = (scroller: HTMLElement) => {
  if (!rectRo) return;
  for (const ch of scroller.children) {
    if (ch === S.el?.rowbox || rectObserved.has(ch)) continue;
    rectObserved.add(ch);
    rectRo.observe(ch);
  }
};
const resetRectCache = () => {
  rectCache = new WeakMap();
  scrollerClientH = -1;
  invalidateShown();
  if (rectScroller?.isConnected) observeScrollerRows(rectScroller);
};
export const invalidateRects = () => {
  resetRectCache();
  if (S.el?.ai && marks.ai().length) syncAi();
};
const rectRo = typeof ResizeObserver !== "undefined" ? new ResizeObserver(invalidateRects) : null;
if (typeof window !== "undefined") {
  window.addEventListener("resize", invalidateRects, { passive: true });
}
export const getCachedRect = (el: Element): DOMRect => {
  if (!rectRo) return el.getBoundingClientRect();
  let r = rectCache.get(el);
  if (!r) {
    if (!rectObserved.has(el)) {
      rectObserved.add(el);
      rectRo.observe(el);
      if (document.documentElement && !rectObserved.has(document.documentElement)) {
        rectObserved.add(document.documentElement);
        rectRo.observe(document.documentElement);
      }
    }
    r = el.getBoundingClientRect();
    rectCache.set(el, r);
  }
  return r;
};
const getScrollerHeight = (scroller: HTMLElement): number => {
  if (!rectRo) return scroller.clientHeight;
  if (scrollerClientH < 0) scrollerClientH = scroller.clientHeight;
  return scrollerClientH;
};

const trackOverlayBounds = () => {
  const { timeline, ruler, detail } = S.el;
  if (
    detail &&
    (playheadDetail !== detail || (playheadScroller !== null && !playheadScroller.isConnected))
  ) {
    playheadDetail = detail;
    playheadScroller = detail.closest<HTMLElement>("[data-tracks-scroll]");
    if (playheadScroller && rectScroller !== playheadScroller) {
      rectScroller = playheadScroller;
      playheadScroller.addEventListener("scroll", invalidateRects, { passive: true });
    }
    resetRectCache();
  }
  const scroller = detail ? playheadScroller : null;
  const { a, v } = view();
  if (!timeline || !ruler || !scroller || v <= 0 || !isElementShown(detail)) return null;
  const dr = getCachedRect(detail),
    sr = getCachedRect(scroller),
    top = Math.max(getCachedRect(ruler).bottom, sr.top),
    height = Math.max(0, sr.top + getScrollerHeight(scroller) - top);
  if (dr.width <= 0 || height <= 0) return null;
  return { a, v, timeline, dr, top, height };
};

const AI_SPAN_TONE = {
  ok: "border-ai bg-ai/12",
  warn: "border-warn bg-warn/12",
  fail: "border-destructive bg-destructive/12",
} as const;

const syncAi = () => {
  const overlay = S.el?.ai;
  if (!overlay) return;
  if (aiHost !== overlay) {
    aiHost = overlay;
    aiTop = "";
    aiHeight = "";
    aiWidth = "";
    aiTranslate = "";
    aiRenderKey = "";
  }
  const spans = marks.ai(),
    bounds = spans.length ? trackOverlayBounds() : null;
  if (!bounds) {
    if (!overlay.hidden) overlay.hidden = true;
    if (aiRenderKey !== "") {
      overlay.replaceChildren();
      aiRenderKey = "";
    }
    return;
  }
  const { a, v, timeline, dr, top, height } = bounds,
    b = a + v,
    X = (s: number) => ((s - a) / v) * dr.width;
  const box = getCachedRect(timeline),
    nextTop = `${top - box.top}px`,
    nextHeight = `${height}px`,
    nextWidth = `${dr.width}px`,
    nextTranslate = `${dr.left - box.left}px`;
  if (aiTop !== nextTop) {
    overlay.style.top = nextTop;
    aiTop = nextTop;
  }
  if (aiHeight !== nextHeight) {
    overlay.style.height = nextHeight;
    aiHeight = nextHeight;
  }
  if (aiWidth !== nextWidth) {
    overlay.style.width = nextWidth;
    aiWidth = nextWidth;
  }
  if (aiTranslate !== nextTranslate) {
    overlay.style.translate = nextTranslate;
    aiTranslate = nextTranslate;
  }
  const nextKey = `${a},${v},${dr.width}:${spans.map((s) => `${s.a},${s.b},${s.level ?? "ok"}`).join(";")}`;
  if (aiRenderKey !== nextKey) {
    const nodes: HTMLElement[] = [];
    for (const s of spans) {
      if (s.b < a || s.a > b) continue;
      const x0 = Math.max(0, X(s.a)),
        x1 = Math.min(dr.width, Math.max(X(s.a) + 2, X(s.b)));
      if (x1 <= x0) continue;
      const div = document.createElement("div");
      const toneClass =
        AI_SPAN_TONE[s.level === "fail" ? "fail" : s.level === "warn" ? "warn" : "ok"];
      div.className = `pointer-events-none absolute inset-y-0 left-0 border-s-2 ${toneClass}`;
      div.style.translate = `${x0}px 0`;
      div.style.width = `${x1 - x0}px`;
      nodes.push(div);
    }
    overlay.replaceChildren(...nodes);
    aiRenderKey = nextKey;
  }
  if (overlay.hidden !== (overlay.childElementCount === 0)) {
    overlay.hidden = overlay.childElementCount === 0;
  }
};

const syncPlayhead = () => {
  const line = S.el?.playhead;
  if (!line) return;
  if (playheadLine !== line) {
    playheadLine = line;
    playheadTop = "";
    playheadHeight = "";
    playheadWidth = "";
    playheadTranslate = "";
  }
  const bounds = trackOverlayBounds();
  if (!bounds) {
    if (!line.hidden) line.hidden = true;
    return;
  }
  const { a, v, timeline, dr, top, height } = bounds,
    cx = ((S.t - a) / v) * dr.width,
    x0 = Math.max(0, cx - 0.75),
    x1 = Math.min(dr.width, cx + 0.75);
  if (x1 <= x0) {
    if (!line.hidden) line.hidden = true;
    return;
  }
  const box = getCachedRect(timeline),
    nextTop = `${top - box.top}px`,
    nextHeight = `${height}px`,
    nextWidth = `${x1 - x0}px`,
    nextTranslate = `${dr.left + x0 - box.left}px`;
  if (playheadTop !== nextTop) {
    line.style.top = nextTop;
    playheadTop = nextTop;
  }
  if (playheadHeight !== nextHeight) {
    line.style.height = nextHeight;
    playheadHeight = nextHeight;
  }
  if (playheadWidth !== nextWidth) {
    line.style.width = nextWidth;
    playheadWidth = nextWidth;
  }
  if (playheadTranslate !== nextTranslate) {
    line.style.translate = nextTranslate;
    playheadTranslate = nextTranslate;
  }
  if (line.hidden) line.hidden = false;
};
export const drawTimelineActivity = () => {
  if (!S.el?.detail) return;
  drawRuler();
  drawDetail();
  syncAi();
};

export type TimelineTrack =
  | "ruler"
  | "lanes"
  | "cam"
  | "keys"
  | "text"
  | "layers"
  | "openfilm"
  | "detail";

let timelineFrame = 0;
let pendingTracks: Set<string> | "all" | null = null;
let drawnViewport: { a: number; v: number } | undefined;

export const scheduleTimelineDraw = (tracks: readonly string[] | "all" = "all") => {
  if (tracks === "all" || pendingTracks === "all") pendingTracks = "all";
  else if (pendingTracks === null) pendingTracks = new Set(tracks);
  else for (const track of tracks) pendingTracks.add(track);
  if (S.el?.detail && !timelineFrame)
    timelineFrame = requestAnimationFrame(() => flushTimelineDraw("scheduled"));
};

const flushTimelineDraw = (reason: "edit" | "playback" | "scheduled") => {
  const queued = pendingTracks;
  pendingTracks = null;
  if (timelineFrame) cancelAnimationFrame(timelineFrame);
  timelineFrame = 0;
  if (!S.el?.detail) return;
  const viewport = view();
  const viewportChanged = viewport.a !== drawnViewport?.a || viewport.v !== drawnViewport?.v;
  drawnViewport = viewport;
  const allTracks = reason === "edit" || viewportChanged || queued === "all";
  if (allTracks) {
    drawTimelineActivity();
    marks.layers();
    marks.openfilm();
    marks.text();
    marks.cam();
    marks.keys();
    marks.lanes();
    syncPlayhead();
    return;
  }
  if (reason === "playback") {
    drawTimelineActivity();
    if (queued?.has("layers")) marks.layers();
    if (queued?.has("openfilm")) marks.openfilm();
    if (queued?.has("text")) marks.text();
    if (queued?.has("cam")) marks.cam();
    if (queued?.has("keys")) marks.keys();
    if (queued?.has("lanes")) marks.lanes();
    else marks.lanesPlayback();
    syncPlayhead();
    return;
  }
  if (!queued || queued.size === 0) return;
  if (queued.has("ruler")) drawRuler();
  if (queued.has("detail")) {
    drawDetail();
    syncAi();
  }
  if (queued.has("layers")) marks.layers();
  if (queued.has("openfilm")) marks.openfilm();
  if (queued.has("text")) marks.text();
  if (queued.has("cam")) marks.cam();
  if (queued.has("keys")) marks.keys();
  if (queued.has("lanes")) marks.lanes();
  syncPlayhead();
};

export const drawTimelines = (reason: "edit" | "playback" = "edit") => flushTimelineDraw(reason);
export const ZOOM_MIN = 0.04;

const timelineAxisWidth = () => {
  const el = S.el?.detail ?? S.el?.ruler;
  if (!el) return 0;
  return typeof el.getBoundingClientRect === "function"
    ? getCachedRect(el).width
    : (el.clientWidth ?? 0);
};

const zoomBounds = () => ({
  width: timelineAxisWidth() || 1000,
  duration: studioPlaybackEnd(),
  minSpan: ZOOM_MIN,
});

const applyZoomViewport = (span: number, scroll: number, settled: boolean, duration: number) => {
  if (settled && span >= duration - 1e-6) slid = null;
  else slid = { kind: "pan", c: scroll + span / 2, t: S.t };
  if (settled) {
    commitSettledSpan(span);
  } else {
    animatedSpan = span;
    animatedSpanBase = get().span;
    notifyZoomSpan(span);
  }
};

const tickZoom = (now: number) => {
  zoomFrame = 0;
  if (!zoomState.active) {
    zoomLastNow = 0;
    return;
  }
  const dt = zoomLastNow > 0 ? Math.max(1 / 240, (now - zoomLastNow) / 1000) : 1 / 60;
  zoomLastNow = now;
  const bounds = zoomBounds();
  const res = stepZoom(zoomState, dt, bounds, prefersReducedMotion());
  applyZoomViewport(res.span, res.scroll, res.settled, bounds.duration);
  flushTimelineDraw("scheduled");
  if (!res.settled) zoomFrame = requestAnimationFrame(tickZoom);
  else zoomLastNow = 0;
};

const finishOrScheduleZoom = (
  span: number,
  scroll: number,
  settled: boolean,
  duration: number,
) => {
  ensureZoomCancelHooks();
  if (settled) {
    stopZoomFrame();
    applyZoomViewport(span, scroll, true, duration);
    if (typeof requestAnimationFrame === "function") {
      if (S.el?.ruler) drawRuler();
      scheduleTimelineDraw();
    } else {
      drawTimelines();
    }
    return;
  }
  animatedSpan = span;
  animatedSpanBase = get().span;
  if (!zoomFrame) {
    zoomLastNow = performance.now();
    zoomFrame = requestAnimationFrame(tickZoom);
  }
};

const startCursorZoom = (ppsFactor: number, anchorNormX: number) => {
  if (!zoomState.active && animatedSpan === null) zoomFineStart = fineTimelineZoom();
  if (slid?.kind === "edit") slid = null;
  const bounds = zoomBounds();
  const cur = view();
  const reduced = prefersReducedMotion() || typeof requestAnimationFrame !== "function";
  const res = zoomAtCursor(zoomState, {
    ppsFactor,
    anchorNormX,
    currentSpan: cur.v,
    currentScroll: cur.a,
    bounds,
    reducedMotion: reduced,
  });
  finishOrScheduleZoom(res.span, res.scroll, res.settled, bounds.duration);
};

const startPlayheadZoom = (opts: {
  ppsFactor?: number;
  targetSpan?: number;
  targetScroll?: number;
}) => {
  if (!zoomState.active && animatedSpan === null) zoomFineStart = fineTimelineZoom();
  if (slid?.kind === "edit") slid = null;
  const bounds = zoomBounds();
  const cur = view();
  const reduced = prefersReducedMotion() || typeof requestAnimationFrame !== "function";
  const res = zoomAboutPlayhead(zoomState, {
    ...opts,
    playheadT: S.t,
    currentSpan: cur.v,
    currentScroll: cur.a,
    bounds,
    reducedMotion: reduced,
  });
  finishOrScheduleZoom(res.span, res.scroll, res.settled, bounds.duration);
};

export const zoomTo = (s: number, opts?: { immediate?: boolean }) => {
  if (opts?.immediate) {
    const wasFine = fineTimelineZoom();
    stopZoomFrame();
    cancelZoom(zoomState);
    if (slid?.kind === "edit") slid = null;
    const bounds = zoomBounds();
    const span = Math.max(ZOOM_MIN, Math.min(bounds.duration, s));
    const center = viewCentre();
    const scroll =
      span >= bounds.duration
        ? 0
        : Math.max(0, Math.min(bounds.duration - span, center - span / 2));
    zoomImmediate(zoomState, { targetSpan: span, targetScroll: scroll, bounds });
    animatedSpan = null;
    animatedSpanBase = Number.NaN;
    if (span >= bounds.duration - 1e-6) slid = null;
    if (get().span !== span) set({ span });
    if (typeof requestAnimationFrame === "function") {
      scheduleSpanStorage(span);
      if (S.el?.ruler) drawRuler();
      scheduleTimelineDraw();
    } else {
      stored.set("span", String(span), sessionStorage);
      drawTimelines();
    }
    notifyZoomSpan(span);
    if (fineTimelineZoom(span) !== wasFine) S.overlayDirty = true;
    return;
  }
  startPlayheadZoom({ targetSpan: s });
};
export const zoomSpan = (k: number) => {
  if (!Number.isFinite(k) || k <= 0) return;
  startPlayheadZoom({ ppsFactor: 1 / k });
};
export const zoomToFit = () =>
  startPlayheadZoom({ targetSpan: studioPlaybackEnd(), targetScroll: 0 });
export const toggleMagnet = () => {
  const on = !get().magnet;
  setPref("magnet", on);
  say(on ? "Auto snapping on" : "Auto snapping off");
};

const handledWheelEvents = new WeakSet<WheelEvent>();

export const timelineWheel = (e: WheelEvent) => {
  if (e.defaultPrevented || handledWheelEvents.has(e)) return;
  if (e.ctrlKey || e.metaKey) {
    handledWheelEvents.add(e);
    e.preventDefault();
    if (!e.deltaY) return;
    const factor = wheelZoomFactor(e.deltaY, e.deltaMode);
    if (factor === 1) return;
    const ruler = S.el?.ruler;
    const axisEl =
      ruler && (e.currentTarget === ruler || e.target === ruler)
        ? ruler
        : (S.el?.detail ?? ruler ?? (e.currentTarget instanceof Element ? e.currentTarget : null));
    if (axisEl) {
      const rect =
        typeof axisEl.getBoundingClientRect === "function"
          ? getCachedRect(axisEl)
          : { left: 0, width: (axisEl as HTMLElement).clientWidth ?? 0 };
      if (rect.width > 0 && e.clientX >= rect.left && e.clientX <= rect.left + rect.width) {
        startCursorZoom(factor, (e.clientX - rect.left) / rect.width);
        return;
      }
    }
    startPlayheadZoom({ ppsFactor: factor });
    return;
  }
  const side =
    e.altKey || e.shiftKey
      ? e.deltaY || e.deltaX
      : Math.abs(e.deltaX) > Math.abs(e.deltaY)
        ? e.deltaX
        : 0;
  if (!side) return;
  handledWheelEvents.add(e);
  e.preventDefault();
  cancelZoomAnimation();
  const centre = viewCentre();
  const releasingEdit = slid?.kind === "edit";
  if (releasingEdit) slid = null;
  const detailEl = S.el.detail;
  const v = shown(),
    w =
      (detailEl
        ? typeof detailEl.getBoundingClientRect === "function"
          ? getCachedRect(detailEl).width
          : detailEl.clientWidth
        : 0) || 1,
    px = side * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? w : 1);
  const end = studioPlaybackEnd();
  if (v >= end) {
    if (releasingEdit) scheduleTimelineDraw();
    return;
  }
  slid = {
    kind: "pan",
    c: Math.max(v / 2, Math.min(end - v / 2, centre + (px / w) * v)),
    t: S.t,
  };
  scheduleTimelineDraw();
};

const boxAt = (e: PointerEvent) => {
  const r = getCachedRect(S.el.detail),
    x = e.clientX - r.left,
    y = e.clientY - r.top;
  const reach = e.pointerType === "touch" ? 9 : 0;
  let best: Box | null = null,
    d = 1e9;
  for (const b of boxes) {
    const dx = Math.max(b.x0 - reach - x, 0, x - b.x1 - reach),
      dy = Math.max(b.y0 - reach - y, 0, y - b.y1 - reach);
    if (dx || dy) continue;
    const e2 = Math.abs(y - (b.y0 + b.y1) / 2) + (b.type === "line" || b.type === "gap" ? 20 : 0);
    if (e2 < d) {
      d = e2;
      best = b;
    }
  }
  return best;
};

export const attachTimeline = () => {
  ensureZoomCancelHooks();
  const { ruler, detail } = S.el,
    scroller = detail.closest<HTMLElement>("[data-tracks-scroll]");
  type ScrubGesture =
    | { kind: "idle" }
    | { kind: "captured" }
    | { kind: "touch_press"; x: number; y: number }
    | PlayheadScrub;
  const local = (c: HTMLElement, e: PointerEvent) => {
    const r = getCachedRect(c);
    return { x: e.clientX - r.left, w: r.width };
  };
  const scrub = (
    c: HTMLElement,
    axis: HTMLElement = c,
    grab: (e: PointerEvent) => boolean = () => true,
    active: (e: PointerEvent) => boolean = () => true,
  ) => {
    let gesture: ScrubGesture = { kind: "idle" };
    const start = (e: PointerEvent) => {
      gesture = beginPlayheadScrub(true);
      const { x, w } = local(axis, e);
      seekOnTimeline(timeAt(x, w));
      skimSound(S.t);
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !active(e)) return;
      c.setPointerCapture(e.pointerId);
      if (grab(e)) start(e);
      else if (e.pointerType === "touch")
        gesture = { kind: "touch_press", x: e.clientX, y: e.clientY };
      else gesture = { kind: "captured" };
    };
    const up = (e: PointerEvent) => {
      const prev = gesture;
      if (prev.kind === "idle") return;
      gesture = { kind: "idle" };
      if (prev.kind === "touch_press" && e.type === "pointerup" && !S.dragging) {
        const { x, w } = local(axis, e);
        seekOnTimeline(timeAt(x, w));
        return;
      }
      if (prev.kind === "scrub") prev.end();
    };
    const move = (e: PointerEvent) => {
      if (gesture.kind !== "idle") {
        if (
          gesture.kind === "touch_press" &&
          Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) >= 4
        ) {
          start(e);
          return;
        }
        if (gesture.kind !== "scrub") return;
        if (!(e.buttons & 1)) up(e);
        else {
          const { x, w } = local(axis, e);
          gesture.move(x, w);
        }
        return;
      }
      if (!S.dragging && e.pointerType === "mouse" && !e.buttons)
        c.style.cursor = active(e) && grab(e) ? "ew-resize" : "";
    };
    c.addEventListener("pointerdown", down);
    c.addEventListener("pointermove", move);
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"] as const)
      c.addEventListener(t, up);
  };
  type DetailPress = { kind: "idle" } | { kind: "empty" } | { kind: "thing"; add: boolean };
  let detailPress: DetailPress = { kind: "idle" };
  detail.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const b = boxAt(e);
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    detailPress = b ? { kind: "thing", add } : { kind: "empty" };
    selected =
      b?.type === "beat"
        ? { type: "beat", id: b.id }
        : b && (b.type === "line" || b.type === "gap")
          ? { type: "line", i: b.i }
          : null;
    describeSelection();
    const r = getCachedRect(detail);
    if (e.pointerType !== "touch" && !playheadDragHit(e.clientX - r.left, r.width, false, add))
      boxStart(e, add);
  });
  detail.addEventListener("pointermove", boxMove);
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"])
    detail.addEventListener(t, (e) => {
      const ev = e as PointerEvent;
      const prev = detailPress;
      detailPress = { kind: "idle" };
      const wasThing = prev.kind === "thing";
      const boxed = boxEnd(wasThing ? undefined : ev);
      if (wasThing && !prev.add && !boxed && ev.type === "pointerup" && !isSelectionModifier(ev))
        boxPick.seek(ev.clientX);
    });
  boxPick.seek = (x) => {
    const r = getCachedRect(detail);
    if (r.width) seekOnTimeline(timeAt(x - r.left, r.width));
  };
  scrub(ruler);
  scrub(
    detail,
    detail,
    (e) => {
      const { x, w } = local(detail, e);
      return playheadDragHit(x, w, e.pointerType === "touch", isSelectionModifier(e));
    },
  );
  for (const c of [ruler, detail]) c.addEventListener("wheel", timelineWheel, { passive: false });
  if (scroller) {
    scroller.addEventListener("wheel", timelineWheel, { passive: false });
    const gapHit = (e: PointerEvent) => {
      if (
        !scroller.contains(e.target as Node) ||
        (e.target as Element).closest("button, input, canvas, [role=separator]")
      )
        return null;
      const r = getCachedRect(detail);
      return r.width > 0 && e.clientX >= r.left && e.clientX <= r.right
        ? { x: e.clientX - r.left, w: r.width }
        : null;
    };
    let gapBox = false;
    scrub(
      scroller,
      detail,
      (e) => {
        const hit = gapHit(e);
        return (
          !!hit && playheadDragHit(hit.x, hit.w, e.pointerType === "touch", isSelectionModifier(e))
        );
      },
      (e) => {
        const hit = gapHit(e);
        return (
          !!hit &&
          !isSelectionModifier(e) &&
          (e.pointerType !== "touch" || onPlayhead(hit.x, hit.w, true))
        );
      },
    );
    scroller.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !scroller.contains(e.target as Node)) return;
      if ((e.target as Element).closest("button, input, canvas, [role=separator]")) return;
      const hit = gapHit(e);
      if (!hit) {
        boxPick.clear();
        return;
      }
      const add = isSelectionModifier(e);
      if (e.pointerType !== "touch" && !playheadDragHit(hit.x, hit.w, false, add)) {
        try {
          if (!scroller.hasPointerCapture(e.pointerId)) scroller.setPointerCapture(e.pointerId);
        } catch {}
        gapBox = true;
        boxStart(e, add);
      }
    });
    scroller.addEventListener("pointermove", (e) => {
      if (!gapBox) return;
      if (!(e.buttons & 1)) {
        gapBox = false;
        boxEnd();
        return;
      }
      boxMove(e);
    });
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"])
      scroller.addEventListener(t, (e) => {
        if (!gapBox) return;
        gapBox = false;
        boxEnd(e.type === "pointerup" ? (e as PointerEvent) : undefined);
      });
  }
  invalidateRects();
  const ro = new ResizeObserver(() => {
    invalidateRects();
    drawTimelines();
  });
  ro.observe(S.el.timeline);
  if (scroller) {
    ro.observe(scroller);
    observeScrollerRows(scroller);
  }
  if (S.el.detail) onShownResize(S.el.detail, drawTimelines);
  window.__editor ??= {
    boxes: () => boxes,
    seek: transport.seek,
    duration: studioPlaybackEnd,
    clear: () => {
      selected = null;
      describeSelection();
    },
    words: () => S.voice.lines.flatMap((l) => l.words.map((w) => w.s)),
  };
};

export const loadVoice = async () => {
  const r = await getFile("/api/voice_map.json").catch(() => null);
  S.voiceReady = true;
  if (r?.ok) {
    S.voice = await r.json();
    refreshTimes();
    invalidatePictures();
  } else scheduleTimelineDraw(["detail"]);
};
