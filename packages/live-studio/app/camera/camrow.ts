import { cameraMotionSpans, cameraTrackOptions } from "film-stage/camera";
import { EDIT } from "film/edit";

import type { CameraSpan } from "../../src/camera-clock.mjs";
import { cameraSpeed } from "../../src/camera-speed.mjs";
import { clockForTimeline, timing, timingClock } from "../../src/timing-state.mjs";
import {
  compileTiming,
  frameVisible,
  freezeRange,
  freezesOf,
  moveFreeze,
  playRanges,
  segmentAt,
} from "../../src/timing.mjs";
import { onClipActivity, paintActivityMark } from "../activity/timeline-activity";
import { BLADE_CURSOR } from "../components/cursor";
import { together } from "../core/doc";
import { shotIndex } from "../core/film";
import { DURATION, SHOTS_OUT } from "../core/filmMeta";
import { toggleShotPick, transitionSelection } from "../core/selection";
import { S } from "../core/state";
import { get, noSnap, say, set } from "../core/store";
import { makeSnapper, r3, snappedTo, snapTo, stamp } from "../core/time";
import { noteMarks } from "../notes/notes";
import { seek, setPlaying } from "../playback/transport";
import { beatTimes } from "../sound/sound";
import { type Along, alongWith, inBox, pickAcross, picked } from "../timeline/across";
import { bladeLine } from "../timeline/blade";
import { keyReach, REACH, sized, tone, UI_FONT } from "../timeline/canvas";
import { boxEnd, boxMove, boxRect, boxStart } from "../timeline/rowbox";
import { snapLine } from "../timeline/snapline";
import {
  beginPlayheadScrub,
  beginTimelineBlockDrag,
  marks,
  type PlayheadScrub,
  onPlayhead,
  playheadDragHit,
  timeAt,
  timelineWheel,
  view,
} from "../timeline/timeline";
import {
  originalShot,
  relocateFreeze,
  setFreezeDuration,
  shotSpeed,
  shotVelocity,
  sourceShot,
  timingDoc,
} from "../timeline/timing";
import { isElementShown, onShownResize } from "../timeline/visible";
import {
  animOf,
  clockOf,
  fxOf,
  lenOf,
  metricsOf,
  outputAnimationSpans,
  pickShot,
  setAmount,
  type ShotAnim,
  shotSourceOf,
  shotSpan,
} from "./anim";
import {
  animationTrimDuration,
  animBandOnSegment,
  type AnimHandleCandidate,
  applyAnimDuration,
  clampHandleX,
  disambiguateSeamSlot,
  pickAnimEdge,
  tidyAnimSet,
} from "./anim-math";
import {
  batchCameraPreview,
  type CamKey,
  canMatchCameraKey,
  groupRoom,
  holds,
  isHardCut,
  keys,
  movable,
  preview,
  previewRoll,
  restore,
  retimable,
  retime,
  rollable,
  rollCut,
  rollRoom,
  room,
  setKey,
  shiftCamKeys,
  snapshot,
  splitShot,
} from "./cam";
import { cameraKeyColors } from "./camera-key-style";
import { activeCameraRig } from "./camera-rig";
import { shotsDoc } from "./shots";
import {
  pickTransition,
  setTransitionDuration,
  setTransitionEdge,
  transitionDuration,
  transitionOf,
  transitionSpan,
} from "./transitions";

const PAD = 2,
  HEAD = 15,
  BAND = 4,
  FOOT = 3;
const TRANSITION_TOP = HEAD + 1;

const DRAG_STATUS_INTERVAL_MS = 100;
let lastDragStatus = "";
let lastDragStatusAt = 0;
let pendingDragStatus: string | null = null;
let pendingDragStatusHold = 1500;
let dragStatusTimer = 0;
const sayDragStatus = (text: string, hold = 1500) => {
  if (text === lastDragStatus && pendingDragStatus === null) return;
  const now = performance.now();
  const elapsed = now - lastDragStatusAt;
  if (elapsed >= DRAG_STATUS_INTERVAL_MS) {
    if (dragStatusTimer) {
      clearTimeout(dragStatusTimer);
      dragStatusTimer = 0;
    }
    pendingDragStatus = null;
    lastDragStatus = text;
    lastDragStatusAt = now;
    say(text, hold);
    return;
  }
  pendingDragStatus = text;
  pendingDragStatusHold = hold;
  if (!dragStatusTimer) {
    dragStatusTimer = window.setTimeout(() => {
      dragStatusTimer = 0;
      const next = pendingDragStatus;
      const nextHold = pendingDragStatusHold;
      pendingDragStatus = null;
      if (next !== null && next !== lastDragStatus) {
        lastDragStatus = next;
        lastDragStatusAt = performance.now();
        say(next, nextHold);
      }
    }, DRAG_STATUS_INTERVAL_MS - elapsed);
  }
};
const flushDragStatus = (commit: boolean) => {
  if (dragStatusTimer) {
    clearTimeout(dragStatusTimer);
    dragStatusTimer = 0;
  }
  const next = pendingDragStatus;
  const nextHold = pendingDragStatusHold;
  pendingDragStatus = null;
  if (commit && next !== null && next !== lastDragStatus) {
    say(next, nextHold);
  }
  lastDragStatus = "";
  lastDragStatusAt = 0;
};

const transitionBox = (i: number, w: number) => {
  const { a, v } = view(),
    [from, to] = transitionSpan(i),
    center = (((from + to) / 2 - a) / v) * w,
    width = Math.max(14, ((to - from) / v) * w);
  return { left: center - width / 2, right: center + width / 2 };
};
const transitionUnder = (x: number, y: number, w: number) => {
  if (y < TRANSITION_TOP) return -1;
  return SHOTS_OUT.findIndex((_, i) => {
    if (!transitionOf(i)) return false;
    const b = transitionBox(i, w);
    return x >= b.left && x <= b.right;
  });
};
export const cutAtPointer = (e: { clientX: number }) => {
  const r = S.el.camrow.getBoundingClientRect(),
    x = e.clientX - r.left,
    { a, v } = view();
  let best = -1,
    distance = 24;
  SHOTS_OUT.forEach((shot, i) => {
    const d = Math.abs(((shot.t - a) / v) * r.width - x);
    if (i && d < distance) {
      best = i;
      distance = d;
    }
  });
  return best;
};

let xs: number[] = [];
let hover = -1;
let freezeGhost: { index: number; from: number; to: number } | null = null;
const picks = () => {
  const { camKey: k, camPicks: ps } = get();
  return ps.length ? ps : k !== null ? [k] : [];
};

const owner = (i: number) => shotIndex(Math.max(0, keys[i].cut ? keys[i].t : keys[i].t - 1e-4));
const shotAtX = (x: number, w: number) => {
  const t = timeAt(x, w);
  return t < 0 ||
    t > DURATION ||
    !SHOTS_OUT.length ||
    (get().timing && !frameVisible(timingClock, t))
    ? -1
    : shotIndex(t);
};

const MOTION_SPEED_SAMPLES = 64;

const sampleSpanSpeed = (
  outFrom: number,
  outTo: number,
  from: number,
  to: number,
  ease: (u: number) => number,
) => {
  const clock = get().timing ? clockForTimeline("cam") : null;
  const speed: number[] = [];
  for (let j = 0; j <= MOTION_SPEED_SAMPLES; j++) {
    const u = Math.max(1e-7, Math.min(j / MOTION_SPEED_SAMPLES, 1 - 1e-7));
    speed.push(cameraSpeed(clock, from, to, ease, outFrom + u * (outTo - outFrom)));
  }
  return speed;
};

const paintSpeed = (
  g: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  speed: number[],
  scale: number,
  peak: number,
  top: number,
  floor: number,
) => {
  const n = speed.length - 1;
  if (n < 1) return;
  const y = (s: number) => floor - ((s * scale) / peak) * (floor - top);
  g.beginPath();
  g.moveTo(x0, floor);
  speed.forEach((s, j) => g.lineTo(x0 + (j / n) * (x1 - x0), y(s)));
  g.lineTo(x1, floor);
  g.closePath();
  g.globalAlpha = 0.32;
  g.fillStyle = tone("warn");
  g.fill();
  g.globalAlpha = 1;
  g.beginPath();
  speed.forEach((s, j) => (j ? g.lineTo : g.moveTo).call(g, x0 + (j / n) * (x1 - x0), y(s)));
  g.strokeStyle = tone("warn");
  g.lineWidth = 1;
  g.stroke();
};

const bandTop = (h: number) => h - PAD - FOOT - BAND;
const animHandles = (w: number): AnimHandleCandidate[] => {
  const { a, v } = view(),
    X = (s: number) => ((s - a) / v) * w;
  const out: AnimHandleCandidate[] = [];
  SHOTS_OUT.forEach((_, i) => {
    const an = animOf(i);
    if (!an.in && !an.out) return;
    const src = shotSourceOf(i),
      [start, end] = shotSpan(i),
      [from, to] = sourceShot(i);
    const occurrences = outputAnimationSpans(i);
    const ranges = occurrences.length
      ? occurrences
      : get().timing
        ? playRanges(timingClock, from, to)
        : [{ sourceFrom: src[0], sourceTo: src[1], from: start, to: end }];
    for (const seg of ranges) {
      const clock = clockOf(i, (seg.from + seg.to) / 2),
        m = metricsOf(i, clock);
      for (const slot of ["in", "out"] as const) {
        const band = animBandOnSegment(src, clock, m, seg, slot);
        if (!band || band.handleAt === null) continue;
        out.push({
          i,
          slot,
          x: X(band.handleAt),
          anchor: slot === "in" ? m.inSpan[0] : m.outSpan[1],
        });
      }
    }
  });
  return out;
};
const animEdgeAt = (x: number, y: number, w: number, h: number, touch: boolean) => {
  if (y < bandTop(h) - (touch ? 10 : 5)) return null;
  const { shotPick, shotPicks } = get();
  const active = new Set<number>(shotPicks);
  if (shotPick !== null) active.add(shotPick);
  if (hover >= 0) active.add(hover);
  return pickAnimEdge(animHandles(w), x, touch ? 12 : 6, active, shotPick, hover);
};

const sourceShotIndex = (sourceTime: number) =>
  Math.max(
    0,
    SHOTS_OUT.findLastIndex((_, i) => originalShot(i)[0] <= sourceTime + 1e-6),
  );

type CachedMotion = {
  camRev: number;
  camRef: CamKey[];
  segSig: string;
  holds: { outFrom: number; outTo: number }[];
  plotted: {
    outFrom: number;
    outTo: number;
    channel: string;
    length: number;
    speed: number[];
  }[];
  peaks: Record<string, number>;
};

let cachedMotionEnvKey = "";
const motionCache = new Map<string, CachedMotion>();

const motionEnvKey = () => {
  const state = get();
  const tools = S.tools;
  return `${state.shotsRev}|${state.timingRev}|${state.keysRev}|${state.timing ? 1 : 0}|${S.timesRev}|${tools?.camera?.aspect ?? ""}|${tools?.resolveCameraAnchor ? 1 : 0}|${tools?.cameraRig ? 1 : 0}|${tools?.cameraRails ? 1 : 0}|${tools?.cameraProjection ? 1 : 0}`;
};

const motionSegmentSignature = (
  sourceKeys: readonly CamKey[],
  rawFrom: number,
  rawTo: number,
) => {
  if (!sourceKeys.length) return "";
  const relevant: CamKey[][] = [];
  let cur: CamKey[] = [];
  const flush = () => {
    if (!cur.length) return;
    const first = cur[0].t;
    const last = cur[cur.length - 1].t;
    if (last > rawFrom && first < rawTo) relevant.push(cur);
  };
  for (let i = 0; i < sourceKeys.length; i++) {
    const k = sourceKeys[i];
    if (i && !k.cut && k.muted) continue;
    if (k.cut && cur.length) {
      flush();
      cur = [];
    }
    cur.push(k);
  }
  flush();
  return JSON.stringify(relevant);
};

const drawMotion = (
  g: CanvasRenderingContext2D,
  { sourceFrom: rawFrom, sourceTo: rawTo, from, to }: CameraSpan,
  project: typeof timingClock.outputAt,
  X: (t: number) => number,
  w: number,
  h: number,
  shot?: number,
) => {
  const cx0 = Math.max(-4, X(from) + 1),
    cx1 = Math.min(w + 4, X(to) - 1);
  if (cx1 <= cx0) return;
  const top = PAD + HEAD + 3,
    floor = h - PAD - FOOT - BAND - 2;
  const envKey = motionEnvKey();
  if (envKey !== cachedMotionEnvKey) {
    cachedMotionEnvKey = envKey;
    motionCache.clear();
  }
  const sourceKeys = EDIT.cam as CamKey[];
  const camRev = get().camRev;
  const shotIndexForRig = shot ?? sourceShotIndex(rawFrom);
  const spanKey = `${shotIndexForRig}|${project === timingClock.outputAt ? 0 : 1}|${rawFrom}|${rawTo}|${from}|${to}`;
  let cached = motionCache.get(spanKey);
  if (!cached || cached.camRev !== camRev || cached.camRef !== sourceKeys) {
    const segSig = motionSegmentSignature(sourceKeys, rawFrom, rawTo);
    if (cached && cached.segSig === segSig) {
      cached.camRev = camRev;
      cached.camRef = sourceKeys;
    } else {
      const rig = activeCameraRig(shotIndexForRig);
      const spans = cameraMotionSpans(sourceKeys, rawFrom, rawTo, {
        aspect: S.tools?.camera?.aspect,
        resolveAnchor: S.tools?.resolveCameraAnchor,
        ...cameraTrackOptions(rig),
      });
      const holdSpans: { outFrom: number; outTo: number }[] = [];
      const plotted: CachedMotion["plotted"] = [];
      for (const span of spans) {
        if (span.to <= span.from || span.to <= rawFrom || span.from >= rawTo) continue;
        const outFrom = project(Math.max(span.from, rawFrom), "after"),
          outTo = project(Math.min(span.to, rawTo), "before");
        if (outTo <= outFrom) continue;
        if (
          span.hold ||
          (span.length <= 1e-6 && holds(span.key0 as CamKey, span.key1 as CamKey))
        ) {
          holdSpans.push({ outFrom, outTo });
          continue;
        }
        plotted.push({
          outFrom,
          outTo,
          channel: span.channel,
          length: span.length,
          speed: sampleSpanSpeed(outFrom, outTo, span.from, span.to, span.ease),
        });
      }
      const peaks: Record<string, number> = {};
      for (const item of plotted) {
        const scale = item.length > 0 ? item.length : 1;
        let peak = peaks[item.channel] ?? 1e-6;
        for (const s of item.speed) peak = Math.max(peak, s * scale);
        peaks[item.channel] = peak;
      }
      cached = { camRev, camRef: sourceKeys, segSig, holds: holdSpans, plotted, peaks };
      motionCache.set(spanKey, cached);
    }
  }
  for (const hold of cached.holds) {
    const a = X(hold.outFrom),
      b = X(hold.outTo);
    if (b <= a || b < 0 || a > w) continue;
    g.fillStyle = tone("muted-foreground");
    g.fillRect(Math.max(cx0, a), floor - 1, Math.min(cx1, b) - Math.max(cx0, a), 1);
    if (b - a > 70) {
      g.font = `11px ${UI_FONT}`;
      g.fillStyle = tone("clip-video-text");
      g.fillText("hold", Math.max(cx0, a) + 10, (top + floor) / 2);
    }
  }
  for (const item of cached.plotted) {
    const a = X(item.outFrom),
      b = X(item.outTo);
    if (b <= a || b < 0 || a > w) continue;
    const scale = item.length > 0 ? item.length : 1;
    paintSpeed(g, a, b, item.speed, scale, cached.peaks[item.channel], top, floor);
  }
};

const drawAnimationBands = (
  g: CanvasRenderingContext2D,
  i: number,
  span: import("./anim-math").PlaySegment,
  X: (t: number) => number,
  w: number,
  h: number,
) => {
  const x0 = Math.max(-4, X(span.from) + 1),
    x1 = Math.min(w + 4, X(span.to) - 1);
  if (x1 <= x0) return;
  const cx0 = x0,
    cx1 = x1,
    foot = h - PAD - FOOT - BAND;
  const selected = get().shotPick === i || get().shotPicks.includes(i) || hover === i;
  const an = animOf(i),
    clock = clockOf(i, (span.from + span.to) / 2),
    src = shotSourceOf(i),
    m = metricsOf(i, clock);
  const inBand = animBandOnSegment(src, clock, m, span, "in");
  const outBand = animBandOnSegment(src, clock, m, span, "out");
  const animLight = tone("anim-light");
  g.fillStyle = animLight;
  if (an.combo) {
    g.setLineDash([3, 3]);
    g.strokeStyle = animLight;
    g.lineWidth = BAND;
    g.beginPath();
    g.moveTo(cx0, foot + BAND / 2);
    g.lineTo(cx1, foot + BAND / 2);
    g.stroke();
    g.setLineDash([]);
  }
  if (inBand) {
    const bx0 = Math.max(x0, X(inBand.from)),
      bx1 = Math.min(x1, X(inBand.to));
    if (bx1 > bx0) g.fillRect(bx0, foot, Math.max(3, bx1 - bx0), BAND);
  }
  if (outBand) {
    const bx0 = Math.max(x0, X(outBand.from)),
      bx1 = Math.min(x1, X(outBand.to));
    if (bx1 > bx0) g.fillRect(Math.min(bx0, x1 - 3), foot, Math.max(3, bx1 - bx0), BAND);
  }
  if (selected) {
    g.fillStyle = tone("pick");
    if (inBand && inBand.handleAt !== null)
      g.fillRect(clampHandleX(X(inBand.handleAt), x0, x1), foot - 2, 3, BAND + 3);
    if (outBand && outBand.handleAt !== null)
      g.fillRect(clampHandleX(X(outBand.handleAt), x0, x1), foot - 2, 3, BAND + 3);
  }
};

const drawBlock = (
  g: CanvasRenderingContext2D,
  i: number,
  span: { sourceFrom: number; sourceTo: number; from: number; to: number },
  X: (s: number) => number,
  w: number,
  h: number,
  on: boolean,
) => {
  const { from: s, to: e } = span,
    x0 = X(s) + 1,
    x1 = X(e) - 1;
  if (x1 < 0 || x0 > w || x1 - x0 < 1) return;
  const y0 = PAD,
    y1 = h - PAD,
    cx0 = Math.max(-4, x0),
    cx1 = Math.min(w + 4, x1),
    bw = cx1 - cx0;
  g.save();
  g.beginPath();
  g.roundRect(cx0, y0, bw, y1 - y0, 4);
  g.clip();
  g.fillStyle = tone(hover === i ? "clip-video-hover" : "clip-video");
  g.fillRect(cx0, y0, bw, y1 - y0);
  if (bw > 24) {
    const name = `${i}  ${S.comments[i] || `Shot ${i}`}`,
      left = Math.max(x0, 0) + 3,
      mid = y0 + HEAD / 2 + 1;
    g.font = `11px ${UI_FONT}`;
    const nw = g.measureText(name).width;
    g.fillStyle = tone("clip-video-tag");
    g.beginPath();
    g.roundRect(left, y0 + 2, nw + 8, HEAD - 2, 3);
    g.fill();
    g.fillStyle = tone("clip-label");
    g.fillText(name, left + 4, mid);
    const speed = get().timing ? shotSpeed(i) : null,
      velocity = speed && shotVelocity(i);
    const label = speed
      ? velocity?.enabled !== false && velocity
        ? "Velocity"
        : speed.curve
          ? "Curve"
          : `${speed.rate?.toFixed(2)}×`
      : "";
    g.fillStyle = tone("clip-video-text");
    g.fillText(`${label ? `Speed ${label} · ` : ""}${(e - s).toFixed(1)}s`, left + nw + 14, mid);
  }
  if (SHOTS_OUT[i].cameraClock !== "output" || !clockForTimeline("cam").cameraSpans)
    drawMotion(g, span, timingClock.outputAt, X, w, h, i);
  if (!outputAnimationSpans(i).length) drawAnimationBands(g, i, span, X, w, h);
  g.restore();
  if (on || get().shotPick === i || get().shotPicks.includes(i)) {
    g.strokeStyle = tone("pick");
    g.lineWidth = 2;
    g.beginPath();
    g.roundRect(cx0 + 1, y0 + 1, bw - 2, y1 - y0 - 2, 3);
    g.stroke();
  }
};

const keyY = (h: number) => PAD + HEAD + (h - PAD * 2 - HEAD - BAND - FOOT) / 2;
const insideOutputFreeze = (i: number) => {
  const key = keys[i];
  return (
    !!key &&
    segmentAt(timingClock, key.t)?.kind === "freeze" &&
    clockForTimeline("cam").cameraRateAt?.(key.t) !== undefined
  );
};
const traceKeyMarker = (
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  matched: boolean,
  hardCut: boolean,
) => {
  g.beginPath();
  if (hardCut) {
    g.rect(x - r, y - r, r - 1, r * 2);
    g.rect(x + 1, y - r, r - 1, r * 2);
    return;
  }
  if (matched) {
    g.arc(x, y, r - 0.5, 0, Math.PI * 2);
    return;
  }
  g.moveTo(x, y - r);
  g.lineTo(x + r, y);
  g.lineTo(x, y + r);
  g.lineTo(x - r, y);
};
const drawDiamonds = (
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  picked: Set<number>,
  overFreeze: boolean,
) => {
  const y = keyY(h),
    r = 5;
  keys.forEach((k, i) => {
    if (insideOutputFreeze(i) !== overFreeze) return;
    const x = xs[i];
    if (x < -REACH || x > w + REACH) return;
    const hardCut = isHardCut(i);
    const matched = !!k.matchSpeed && canMatchCameraKey(i);
    traceKeyMarker(g, x, y, r, matched, hardCut);
    const fill = k.color
      ? cameraKeyColors[k.color]
      : k.cut || i === 0
        ? tone("muted-foreground")
        : tone("foreground");
    if (k.muted && !k.cut && i > 0) {
      g.closePath();
      g.strokeStyle = fill;
      g.lineWidth = 1.4;
      g.stroke();
    } else closePathAndFill(g, fill);
    if (picked.has(i)) {
      g.strokeStyle = tone("pick");
      g.lineWidth = 2;
      if (hardCut) {
        g.beginPath();
        g.rect(x - r - 3, y - r - 3, 2 * (r + 3), 2 * (r + 3));
      } else traceKeyMarker(g, x, y, r + 3, matched, false);
      g.closePath();
      g.stroke();
    }
  });
};

export const drawCamRow = () => {
  const c = S.el?.camrow;
  if (!c || !get().cam || !isElementShown(c)) return;
  const { g, w, h } = sized(c);
  if (!c.width) return;
  const { a, v } = view(),
    X = (s: number) => ((s - a) / v) * w,
    picked = new Set(picks());
  g.fillStyle = tone("main-track");
  g.fillRect(0, 0, w, h);
  g.textBaseline = "middle";
  const all = SHOTS_OUT.map(() => true),
    any = SHOTS_OUT.map(() => false);
  keys.forEach((_, i) => {
    const j = owner(i);
    any[j] = true;
    if (!picked.has(i)) all[j] = false;
  });
  SHOTS_OUT.forEach((_, i) => {
    const [from, to] = sourceShot(i),
      [start, end] = shotSpan(i);
    const ranges = get().timing
      ? playRanges(timingClock, from, to)
      : [{ sourceFrom: from, sourceTo: to, from: start, to: end }];
    for (const span of ranges) drawBlock(g, i, span, X, w, h, any[i] && all[i]);
  });
  xs = keys.map((k) => X(k.t));
  drawDiamonds(g, w, h, picked, false);
  SHOTS_OUT.forEach((_, i) => {
    if (!transitionOf(i)) return;
    const { left, right } = transitionBox(i, w),
      on = get().side === "transition" && get().shotPick === i;
    if (right < 0 || left > w) return;
    g.fillStyle = tone("raised-3");
    g.fillRect(left, TRANSITION_TOP, right - left, h - TRANSITION_TOP - PAD);
    g.strokeStyle = tone(on ? "pick" : "muted-foreground");
    g.lineWidth = on ? 2 : 1;
    g.strokeRect(left + 1, TRANSITION_TOP + 1, right - left - 2, h - TRANSITION_TOP - PAD - 2);
    const cx = (left + right) / 2,
      cy = (TRANSITION_TOP + h - PAD) / 2;
    g.strokeStyle = tone("foreground");
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(cx - 3, cy - 4);
    g.lineTo(cx + 3, cy + 4);
    g.moveTo(cx + 3, cy - 4);
    g.lineTo(cx - 3, cy + 4);
    g.stroke();
    const sourceStart = shotsDoc.data?.[i]?.t;
    if (sourceStart !== undefined)
      paintActivityMark(
        g,
        "transition",
        String(sourceStart),
        left + 2,
        TRANSITION_TOP + 2,
        right - left - 4,
      );
    if (on && right - left > 18) {
      g.fillStyle = tone("pick");
      g.fillRect(left + 3, cy - 5, 2, 10);
      g.fillRect(right - 5, cy - 5, 2, 10);
    }
  });
  if (timing.main || timing.freezes?.some((f) => f.blank || f.padBefore || f.padAfter))
    for (const s of timingClock.segments)
      if (s.kind === "freeze" && s.blank) {
        g.fillStyle = tone("main-track");
        g.fillRect(X(s.from), 0, X(s.to) - X(s.from), h);
      }
  for (const [i, freeze] of freezesOf(timing).entries()) {
    const [from, to] = freezeRange(timing, timingClock, i),
      left = X(from) + 1,
      width = X(to) - left - 1;
    if (
      freeze.blank ||
      width < 1 ||
      left > w ||
      left + width < 0 ||
      (!timing.main && !timingClock.visible(freeze.at))
    )
      continue;
    g.save();
    if (freezeGhost?.index === i) g.globalAlpha = 0.3;
    g.beginPath();
    g.roundRect(left, PAD, width, h - PAD * 2, 3);
    g.clip();
    g.fillStyle = tone("clip-video");
    g.fillRect(left, PAD, width, h - PAD * 2);
    g.fillStyle = tone("clip-label");
    g.font = `11px ${UI_FONT}`;
    g.fillText(`Freeze · ${freeze.duration.toFixed(1)}s`, left + 4, PAD + HEAD / 2 + 1);
    g.restore();
    g.strokeStyle = tone(get().freezePick === i ? "pick" : "raised-2");
    g.lineWidth = get().freezePick === i ? 2 : 1;
    g.strokeRect(left + 1, PAD + 1, width - 2, h - PAD * 2 - 2);
  }
  for (const span of clockForTimeline("cam").cameraSpans ?? []) {
    const scale = (span.to - span.from) / (span.sourceTo - span.sourceFrom);
    drawMotion(
      g,
      span,
      (t) => span.from + (t - span.sourceFrom) * scale,
      X,
      w,
      h,
      sourceShotIndex(span.sourceFrom),
    );
  }
  SHOTS_OUT.forEach((_, i) => {
    for (const occurrence of outputAnimationSpans(i)) drawAnimationBands(g, i, occurrence, X, w, h);
  });
  drawDiamonds(g, w, h, picked, true);
  if (freezeGhost) {
    const left = X(freezeGhost.from) + 1,
      width = X(freezeGhost.to) - left - 1;
    g.fillStyle = tone("clip-video");
    g.strokeStyle = tone("pick");
    g.lineWidth = 2;
    g.beginPath();
    g.roundRect(left, PAD, Math.max(2, width), h - PAD * 2, 3);
    g.fill();
    g.stroke();
    g.save();
    g.clip();
    g.fillStyle = tone("clip-label");
    g.font = `11px ${UI_FONT}`;
    g.fillText(
      `Freeze · ${(freezeGhost.to - freezeGhost.from).toFixed(1)}s`,
      left + 4,
      PAD + HEAD / 2 + 1,
    );
    g.restore();
  }
  if (get().blade && bladeLine.row === "cam") {
    const x = Math.round(X(bladeLine.t));
    g.fillStyle = tone("stage");
    g.fillRect(x - 1, 0, 3, h);
    g.fillStyle = tone("pick");
    g.fillRect(x, 0, 1, h);
  }
};
const closePathAndFill = (g: CanvasRenderingContext2D, style: string) => {
  g.closePath();
  g.fillStyle = style;
  g.fill();
};

const snapPoints = () => [
  S.t,
  ...SHOTS_OUT.map((shot) => shot.t),
  ...(get().inOut ?? []),
  ...noteMarks().map((note) => note.t),
  ...beatTimes(),
  ...S.voiceOut.flatMap((l) => l.words.flatMap((word) => [word.s, word.e])),
];
const freezeAt = (t: number) =>
  freezesOf(timing).findIndex((f, i) => {
    const [from, to] = freezeRange(timing, timingClock, i);
    return !f.blank && (Boolean(timing.main) || timingClock.visible(f.at)) && t >= from && t < to;
  });
const snapped = (s: number, perPx: number, off: boolean) =>
  snapTo(s, snapPoints(), perPx, off, true);
const keyAt = (x: number, touch: boolean) => {
  const reach = keyReach(touch);
  let best = -1,
    d = reach;
  xs.forEach((kx, i) => {
    const e = Math.abs(kx - x) - (rollable(i) ? 0.6 : retimable(i) ? 0.5 : 0);
    if (e <= d) {
      d = e;
      best = i;
    }
  });
  return best;
};

const keyUnder = (x: number, y: number, w: number, h: number, touch: boolean) => {
  const i = keyAt(x, touch);
  if (insideOutputFreeze(i) && Math.abs(y - keyY(h)) > (touch ? 13 : 8)) return -1;
  return i >= 0 && onPlayhead(x, w, touch) && !picks().includes(i) ? -1 : i;
};

export const cameraKeyAtPointer = (e: { clientX: number; clientY: number }) => {
  const bounds = S.el.camrow.getBoundingClientRect();
  const x = e.clientX - bounds.left;
  const y = e.clientY - bounds.top;
  if (Math.abs(y - keyY(bounds.height)) > 9) return -1;
  const index = keyAt(x, false);
  return freezeAt(timeAt(x, bounds.width)) >= 0 && !insideOutputFreeze(index) ? -1 : index;
};

export const shotAtPointer = (e: { clientX: number }) => {
  const c = S.el.camrow,
    r = c.getBoundingClientRect();
  return shotAtX(e.clientX - r.left, r.width);
};

const shotsInBox = (r: { x0: number; x1: number; y0: number; y1: number }) => {
  const c = boxRect(S.el.camrow);
  if (!c.height || r.y1 < c.top || r.y0 > c.bottom || !SHOTS_OUT.length) return [];
  const t0 = timeAt(r.x0 - c.left, c.width),
    t1 = timeAt(r.x1 - c.left, c.width);
  if (t1 < 0 || t0 > DURATION) return [];
  return SHOTS_OUT.flatMap((_, i) => {
    const [from, to] = sourceShot(i);
    return playRanges(timingClock, from, to).some((s) => s.from <= t1 && s.to >= t0) ? [i] : [];
  });
};

export const attachCamRow = () => {
  const c = S.el.camrow;
  marks.cam = drawCamRow;
  onClipActivity("transition", drawCamRow);
  inBox.shots = shotsInBox;
  inBox.cam = (r) => {
    const shots = shotsInBox(r);
    return keys.flatMap((_, i) => (shots.includes(owner(i)) ? [i] : []));
  };
  const local = (e: PointerEvent) => {
    const r = c.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
  };
  type EditGesture = { pointer: number; scroll: ReturnType<typeof beginTimelineBlockDrag> } & (
    | {
        kind: "drag";
        i: number;
        group: number[];
        movableGroup: number[];
        baseTimes: number[];
        bounds: [number, number];
        along: Along | null;
        x: number;
        t: number;
        now: number;
        snap: string;
        shots: string;
        pts: number[];
        roll: boolean;
        hardCut: boolean;
        moved: boolean;
        previewed: boolean;
        magnet: ReturnType<typeof makeSnapper>;
      }
    | {
        kind: "transition";
        shot: number;
        edge: -1 | 0 | 1;
        x: number;
        len: number;
        snap: string;
      }
    | {
        kind: "anim";
        i: number;
        slot: "in" | "out";
        clock: ReturnType<typeof clockOf>;
        anchor: number;
        inAnchor: number;
        outAnchor: number;
        seam: boolean;
        startX: number;
        want: number;
        was: number;
        wasIn: number;
        wasOut: number;
        snap: string;
      }
    | {
        kind: "freeze-resize";
        i: number;
        edge: -1 | 1;
        x: number;
        duration: number;
        now: number;
        snap: string;
      }
    | {
        kind: "freeze-move";
        i: number;
        x: number;
        start: number;
        target: number;
        phase: "pending" | "dragging";
        targets: number[];
        boundaries: number[] | null;
        magnet: ReturnType<typeof makeSnapper>;
      }
  );
  type CamRowGesture =
    | { kind: "idle" }
    | PlayheadScrub
    | { kind: "press"; x: number; y: number; touch: boolean; shot: number; add: boolean }
    | EditGesture;

  let gesture: CamRowGesture = { kind: "idle" };
  let dragFrame = 0;
  let pendingDragEvent: PointerEvent | null = null;
  const isDragGesture = (g: CamRowGesture): g is EditGesture => "pointer" in g;
  const cancelDragFrame = () => {
    if (dragFrame) cancelAnimationFrame(dragFrame);
    dragFrame = 0;
    pendingDragEvent = null;
  };
  const edgeScroll = (x: number, w: number) =>
    beginTimelineBlockDrag(x, w, (pointer) => {
      const next = pendingDragEvent ?? pointer;
      cancelDragFrame();
      move(next);
    });

  c.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const { x, y, w, h } = local(e),
      touch = e.pointerType === "touch",
      i = keyUnder(x, y, w, h, touch),
      add = e.shiftKey || e.ctrlKey || e.metaKey;
    if (get().cameraTrackLocked) {
      if (playheadDragHit(x, w, touch, add)) {
        c.setPointerCapture(e.pointerId);
        gesture = beginPlayheadScrub();
      } else if (!add && w) seek(timeAt(x, w));
      return;
    }
    if (get().blade) {
      if (S.playing) setPlaying(false);
      seek(snapped(timeAt(x, w), view().v / w, noSnap(e)));
      splitShot();
      return;
    }
    c.setPointerCapture(e.pointerId);
    const t = timeAt(x, w),
      freeze = freezeAt(t),
      trim = animEdgeAt(x, y, w, h, touch);
    if (freeze >= 0 && !trim && !insideOutputFreeze(i) && !onPlayhead(x, w, touch)) {
      set(transitionSelection({ kind: "freeze", index: freeze }, get().side));
      const f = freezesOf(timing)[freeze],
        [t0, t1] = freezeRange(timing, timingClock, freeze),
        reach = (view().v / w) * (touch ? 12 : 6);
      const edge = t - t0 < reach ? -1 : t1 - t < reach ? 1 : 0;
      if (S.playing) setPlaying(false);
      if (edge)
        gesture = {
          kind: "freeze-resize",
          i: freeze,
          pointer: e.pointerId,
          edge,
          x,
          duration: f.duration,
          now: f.duration,
          snap: timingDoc.snapshot(),
          scroll: edgeScroll(x, w),
        };
      else if (!timing.main) {
        const freezes = freezesOf(timing);
        gesture = {
          kind: "freeze-move",
          i: freeze,
          pointer: e.pointerId,
          x,
          start: t0,
          target: t0,
          phase: "pending",
          targets: [
            0,
            S.t,
            ...SHOTS_OUT.map((s) => s.t),
            ...freezes.flatMap((_, idx) =>
              idx === freeze ? [] : freezeRange(timing, timingClock, idx),
            ),
          ],
          boundaries: null,
          magnet: makeSnapper(),
          scroll: edgeScroll(x, w),
        };
      }
      S.dirty = true;
      return;
    }
    const tr = transitionUnder(x, y, w);
    const edge = trim;
    const shotPicked = edge ? get().shotPick === edge.i || get().shotPicks.includes(edge.i) : false;
    if (!add && edge && !onPlayhead(x, w, touch) && (tr <= 0 || shotPicked)) {
      set({
        ...transitionSelection({ kind: "shot", index: edge.i, side: "anim" }, get().side),
        animSlot: edge.slot,
      });
      S.dirty = true;
      if (S.playing) setPlaying(false);
      const clock = clockOf(edge.i, t);
      const wasIn = lenOf(edge.i, "in", clock),
        wasOut = lenOf(edge.i, "out", clock),
        was = edge.slot === "in" ? wasIn : wasOut;
      gesture = {
        kind: "anim",
        i: edge.i,
        slot: edge.slot,
        clock,
        anchor: edge.anchor,
        inAnchor: edge.inAnchor ?? edge.anchor,
        outAnchor: edge.outAnchor ?? edge.anchor,
        seam: edge.seam,
        startX: x,
        pointer: e.pointerId,
        want: was,
        was,
        wasIn,
        wasOut,
        snap: shotsDoc.snapshot(),
        scroll: edgeScroll(x, w),
      };
      c.style.cursor = "ew-resize";
      drawCamRow();
      return;
    }
    if (!add && tr > 0 && !onPlayhead(x, w, touch)) {
      const b = transitionBox(tr, w),
        trEdge = x - b.left < 6 ? -1 : b.right - x < 6 ? 1 : 0;
      pickTransition(tr);
      gesture = {
        kind: "transition",
        shot: tr,
        pointer: e.pointerId,
        edge: trEdge,
        x,
        len: transitionDuration(tr),
        snap: shotsDoc.snapshot(),
        scroll: edgeScroll(x, w),
      };
      drawCamRow();
      return;
    }
    const nearDiamond = Math.abs(y - keyY(h)) <= (touch ? 13 : 9);
    const curPicked = add ? picked() : null;
    const preferShotAdd =
      add && (!nearDiamond || (curPicked!.shots.length > 0 && curPicked!.cam.length === 0));
    if (i < 0 || preferShotAdd) {
      if (playheadDragHit(x, w, touch, add)) {
        gesture = beginPlayheadScrub();
        return;
      }
      gesture = { kind: "press", x, y, touch, shot: shotAtX(x, w), add };
      if (!touch) boxStart(e, add);
      return;
    }
    if (add) {
      const p = picked();
      pickAcross({
        ...p,
        shots: [],
        cam: p.cam.includes(i) ? p.cam.filter((k) => k !== i) : [...p.cam, i],
      });
      return;
    }
    const along = movable(i) && picks().includes(i) ? alongWith("cam") : null,
      group =
        movable(i) && (picks().length > 1 || along) && picks().includes(i)
          ? picks().filter(movable)
          : [i];
    if (group.length === 1 && !along) setKey(i);
    if (retimable(i) || rollable(i)) {
      const roll = rollable(i);
      const hardCut = isHardCut(i);
      const movableGroup = group.filter(movable);
      gesture = {
        kind: "drag",
        pointer: e.pointerId,
        i,
        group,
        movableGroup,
        baseTimes: movableGroup.map((idx) => keys[idx].t),
        bounds: group.length > 1 || along ? groupRoom(group) : roll ? rollRoom(i) : room(i),
        along,
        x,
        t: keys[i].t,
        now: keys[i].t,
        snap: snapshot(),
        shots: shotsDoc.snapshot(),
        pts: snapPoints(),
        roll,
        hardCut,
        moved: false,
        previewed: false,
        magnet: makeSnapper(),
        scroll: edgeScroll(x, w),
      };
    } else {
      seek(keys[i].t);
      say(
        i === 0
          ? "The film's first keyframe stays at 0"
          : keys[i].locked
            ? "Unlock this camera keyframe first"
            : "This shot boundary can't be moved here",
      );
    }
  });
  const move = (e: PointerEvent) => {
    if ("pointer" in gesture && e.pointerId !== gesture.pointer) return;
    if (gesture.kind === "anim") {
      const { x, w } = local(e),
        d = gesture;
      if (d.seam) {
        if (Math.abs(x - d.startX) < 1) return;
        d.slot = disambiguateSeamSlot(x - d.startX);
        d.anchor = d.slot === "in" ? d.inAnchor : d.outAnchor;
        d.was = d.slot === "in" ? d.wasIn : d.wasOut;
        d.want = d.was;
        d.seam = false;
        set({ animSlot: d.slot });
      }
      d.scroll.move(e, x, w);
      const want = animationTrimDuration(
        d.slot,
        timeAt(x, w),
        d.anchor,
        animOf(d.i)[d.slot]?.delay ?? 0,
        d.clock,
      );
      shotsDoc.previewFrom(d.snap, (rows) => {
        const row = rows[d.i];
        if (!row) return;
        const an = (row.anim as ShotAnim | undefined) ?? {};
        if (!an[d.slot]) return;
        const nextAnim = applyAnimDuration(
          shotSourceOf(d.i),
          d.clock,
          an,
          d.slot,
          want,
          fxOf("in", an.in?.fx)?.len ?? 0.5,
          fxOf("out", an.out?.fx)?.len ?? 0.5,
        );
        const next: ShotAnim = { ...an };
        if (nextAnim.in) next.in = tidyAnimSet(nextAnim.in, fxOf("in", nextAnim.in.fx));
        else delete next.in;
        if (nextAnim.out) next.out = tidyAnimSet(nextAnim.out, fxOf("out", nextAnim.out.fx));
        else delete next.out;
        if (Object.keys(next).length) row.anim = next;
        else delete row.anim;
      });
      d.want = lenOf(d.i, d.slot, d.clock);
      c.style.cursor = "ew-resize";
      sayDragStatus(`${d.slot === "in" ? "In" : "Out"} animation: ${d.want.toFixed(2)} s`, 1200);
      return;
    }
    if (gesture.kind === "freeze-move") {
      const { x, w } = local(e),
        d = gesture,
        perPx = view().v / w;
      if (d.phase === "pending" && Math.abs(x - d.x) < 3) return;
      d.phase = "dragging";
      const freezes = freezesOf(timing);
      const snap = d.magnet(
        Math.max(0, d.start + d.scroll.move(e, x, w)),
        [0, freezes[d.i].duration],
        d.targets,
        perPx,
        noSnap(e),
        true,
      );
      d.target = snap.time;
      if (get().mainMagnet) {
        d.boundaries ??= [
          0,
          timingClock.duration,
          ...SHOTS_OUT.flatMap((_, i) =>
            playRanges(timingClock, ...sourceShot(i)).flatMap((s) => [s.from, s.to]),
          ),
        ];
        const at = timeAt(x, w),
          nearest = d.boundaries.reduce((best, t) =>
            Math.abs(t - at) < Math.abs(best - at) ? t : best,
          );
        const [from, to] = freezeRange(timing, timingClock, d.i);
        d.target = nearest >= to ? nearest - (to - from) : nearest;
      }
      const candidate = structuredClone(timing),
        index = moveFreeze(candidate, d.i, d.target, timingClock.sourceDuration, get().mainMagnet);
      const [from, to] = freezeRange(
        candidate,
        compileTiming(candidate, timingClock.sourceDuration),
        index,
      );
      freezeGhost = { index: d.i, from, to };
      snapLine(
        get().mainMagnet
          ? from
          : snap.target === null
            ? null
            : snappedTo([from, to], [snap.target]),
      );
      c.style.cursor = "default";
      drawCamRow();
      return;
    }
    if (gesture.kind === "freeze-resize") {
      const { x, w } = local(e),
        d = gesture;
      d.now = Math.max(
        1 / 30,
        Math.round((d.duration + d.scroll.move(e, x, w) * d.edge) * 30) / 30,
      );
      setFreezeDuration(d.i, d.now, true, d.edge, d.snap);
      c.style.cursor = "ew-resize";
      return;
    }
    if (gesture.kind === "press" && !gesture.touch) {
      boxMove(e);
      return;
    }
    const { x, y, w, h } = local(e),
      { v } = view();
    if (gesture.kind === "transition") {
      const { shot, edge, x: start, scroll } = gesture;
      if (edge && Math.abs(x - start) >= 2) {
        scroll.move(e, x, w);
        setTransitionEdge(shot, edge, timeAt(x, w));
      }
      return;
    }
    if (gesture.kind === "scrub") {
      gesture.move(x, w);
      return;
    }
    if (gesture.kind === "press") {
      if (Math.hypot(x - gesture.x, y - gesture.y) >= 4) {
        gesture = beginPlayheadScrub();
        gesture.move(x, w);
      }
      return;
    }
    if (gesture.kind === "idle" && get().blade) {
      c.style.cursor = get().shots ? BLADE_CURSOR : "not-allowed";
      Object.assign(bladeLine, {
        row: get().shots ? "cam" : null,
        t: snapped(timeAt(x, w), v / w, noSnap(e)),
      });
      drawCamRow();
      return;
    }
    if (gesture.kind !== "drag") {
      const t = timeAt(x, w),
        f = freezeAt(t),
        i = keyUnder(x, y, w, h, false);
      if (f >= 0 && !insideOutputFreeze(i)) {
        const [from, to] = freezeRange(timing, timingClock, f);
        c.style.cursor = (Math.min(t - from, to - t) / v) * w < 6 ? "ew-resize" : "default";
        return;
      }
      const s = shotAtX(x, w);
      if (s !== hover) {
        hover = s;
        drawCamRow();
      }
      const tr = transitionUnder(x, y, w);
      const edge = animEdgeAt(x, y, w, h, false);
      const shotPicked = edge
        ? get().shotPick === edge.i || get().shotPicks.includes(edge.i)
        : false;
      if (tr > 0 && !(edge && shotPicked) && !onPlayhead(x, w, false)) {
        const b = transitionBox(tr, w);
        c.style.cursor = x - b.left < 6 || b.right - x < 6 ? "ew-resize" : "pointer";
        return;
      }
      c.style.cursor = edge
        ? "ew-resize"
        : i < 0
          ? onPlayhead(x, w, false)
            ? "ew-resize"
            : "default"
          : rollable(i)
            ? "ew-resize"
            : "default";
      return;
    }
    const drag = gesture;
    if (!drag.moved && Math.abs(x - drag.x) < 3) return;
    drag.moved = true;
    c.style.cursor = drag.roll ? "ew-resize" : "default";
    const i = drag.i,
      snap = drag.magnet(
        drag.t + drag.scroll.move(e, x, w),
        [0],
        drag.pts,
        v / w,
        noSnap(e),
        true,
      ),
      to = snap.time;
    if (drag.group.length > 1 || drag.along) {
      const [lo, hi] = drag.bounds,
        { along } = drag,
        d = Math.max(lo, along?.room[0] ?? lo, Math.min(hi, along?.room[1] ?? hi, to - drag.t)),
        next = drag.t + d;
      if (!drag.previewed || next !== drag.now) {
        drag.now = next;
        drag.previewed = true;
        preview((ks) => {
          drag.movableGroup.forEach((idx, k) => {
            ks[idx].t = r3(drag.baseTimes[k] + d);
          });
        });
        along?.preview(d);
      }
      snapLine(snap.target === null ? null : snappedTo([drag.t + d], [snap.target]));
      sayDragStatus(
        `${drag.group.length + (along?.count ?? 0)} ${along ? "picks" : "keyframes"} ${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(2)} s${noSnap(e) ? "" : " (Shift: no snapping)"}`,
        1500,
      );
      return;
    }
    const [lo, hi] = drag.bounds,
      t = Math.max(lo, Math.min(hi, to)),
      next = r3(t);
    if (!drag.previewed || next !== drag.now) {
      drag.previewed = true;
      if (drag.roll || drag.hardCut) {
        batchCameraPreview(() => {
          if (drag.roll) shotsDoc.restore(drag.shots);
          restore(drag.snap);
          if (drag.roll) {
            drag.now = next;
            previewRoll(i, t);
          } else drag.now = retime(i, t, preview);
        });
      } else {
        drag.now = next;
        preview((ks) => {
          ks[i].t = next;
        });
      }
    }
    snapLine(snap.target === null ? null : snappedTo([drag.now], [snap.target]));
    sayDragStatus(
      `${drag.roll ? "Cut" : "Keyframe"} ${stamp(drag.t)} → ${stamp(drag.now)}${noSnap(e) ? "" : " (Shift: no snapping)"}`,
      1500,
    );
  };
  const queueDrag = (e: PointerEvent) => {
    if (!isDragGesture(gesture) || e.pointerId !== gesture.pointer) return;
    pendingDragEvent = e;
    if (dragFrame) return;
    dragFrame = requestAnimationFrame(() => {
      dragFrame = 0;
      const next = pendingDragEvent;
      pendingDragEvent = null;
      if (next && isDragGesture(gesture) && next.pointerId === gesture.pointer) move(next);
    });
  };
  c.addEventListener("pointermove", (e) => {
    if (isDragGesture(gesture)) queueDrag(e);
    else move(e);
  });
  const up = (e: PointerEvent) => {
    if ("pointer" in gesture && e.pointerId !== gesture.pointer) return;
    const hadPending = dragFrame !== 0;
    cancelDragFrame();
    if (
      isDragGesture(gesture) &&
      e.type === "pointerup" &&
      (hadPending || (gesture.kind === "drag" && gesture.moved))
    )
      move(e);
    const active = gesture;
    gesture = { kind: "idle" };
    try {
      switch (active.kind) {
        case "idle":
          return;
        case "anim":
          flushDragStatus(e.type === "pointerup" && active.want !== active.was);
          shotsDoc.restore(active.snap);
          if (e.type === "pointerup" && active.want !== active.was)
            setAmount(active.i, active.slot, active.want, true, active.clock);
          c.style.cursor = "";
          drawCamRow();
          return;
        case "freeze-move":
          flushDragStatus(false);
          freezeGhost = null;
          if (
            e.type === "pointerup" &&
            active.phase === "dragging" &&
            Math.abs(active.target - active.start) > 1e-6
          )
            relocateFreeze(active.i, active.target);
          snapLine(null);
          c.style.cursor = "";
          drawCamRow();
          return;
        case "freeze-resize":
          flushDragStatus(false);
          timingDoc.restore(active.snap);
          if (e.type === "pointerup" && active.now !== active.duration)
            setFreezeDuration(active.i, active.now, false, active.edge);
          c.style.cursor = "";
          return;
        case "transition": {
          flushDragStatus(false);
          const now = transitionDuration(active.shot);
          shotsDoc.restore(active.snap);
          if (now !== active.len && e.type === "pointerup") setTransitionDuration(active.shot, now);
          c.style.cursor = "";
          return;
        }
        case "press":
          if (boxEnd(active.shot < 0 && e.type === "pointerup" ? e : undefined)) return;
          if (e.type === "pointerup") {
            if (active.add) {
              if (active.shot >= 0) {
                const cur = picked();
                const nextShots = toggleShotPick(cur.shots, active.shot);
                pickAcross({ ...cur, cam: [], shots: nextShots });
                if (nextShots.length > 1) {
                  say(`${nextShots.length} shots selected`, 1400);
                }
              }
            } else if (active.shot < 0) {
              set(transitionSelection({ kind: "none" }, get().side));
              S.dirty = true;
            } else {
              pickShot(active.shot);
              const { x, w } = local(e);
              if (w) seek(Math.max(0, Math.min(DURATION, timeAt(x, w))));
            }
          }
          return;
        case "scrub":
          active.end();
          return;
        case "drag": {
          flushDragStatus(e.type === "pointerup" && active.moved);
          snapLine(null);
          const { snap, shots, roll, moved, i, group, along, t: was, now: t } = active;
          c.style.cursor = "";
          if (!moved) {
            if (e.type === "pointerup") {
              if (group.length > 1 || along) setKey(i);
              seek(keys[i].t);
            }
            return;
          }
          shotsDoc.restore(shots);
          restore(snap);
          along?.restore();
          if (e.type !== "pointerup" || t === was) return;
          if (along)
            together(() => {
              shiftCamKeys(group, r3(t - was));
              along.commit(r3(t - was));
            });
          else if (group.length > 1) shiftCamKeys(group, r3(t - was));
          else if (roll) rollCut(i, t);
          else retime(i, t);
          return;
        }
      }
    } finally {
      if ("scroll" in active) active.scroll.end();
    }
  };
  c.addEventListener("pointerup", up);
  c.addEventListener("pointercancel", up);
  c.addEventListener("lostpointercapture", up);
  window.addEventListener(
    "keydown",
    (e) => {
      if (
        e.key !== "Escape" ||
        gesture.kind === "idle" ||
        gesture.kind === "scrub" ||
        gesture.kind === "press"
      )
        return;
      cancelDragFrame();
      flushDragStatus(false);
      const active = gesture;
      gesture = { kind: "idle" };
      switch (active.kind) {
        case "freeze-move":
          freezeGhost = null;
          snapLine(null);
          drawCamRow();
          break;
        case "freeze-resize":
          timingDoc.restore(active.snap);
          break;
        case "transition":
          shotsDoc.restore(active.snap);
          break;
        case "anim":
          shotsDoc.restore(active.snap);
          drawCamRow();
          break;
        case "drag":
          snapLine(null);
          shotsDoc.restore(active.shots);
          restore(active.snap);
          active.along?.restore();
          break;
      }
      active.scroll.end();
      c.style.cursor = "";
      if (c.hasPointerCapture(active.pointer)) c.releasePointerCapture(active.pointer);
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
  c.addEventListener("pointerleave", () => {
    const was = hover;
    hover = -1;
    if (bladeLine.row === "cam") bladeLine.row = null;
    if (was >= 0 || get().blade) drawCamRow();
  });
  c.addEventListener("wheel", timelineWheel, { passive: false });
  onShownResize(c, drawCamRow);
};
