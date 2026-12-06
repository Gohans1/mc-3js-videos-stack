import { onClipActivity, paintActivityMark } from "../activity/timeline-activity";
import { BLADE_CURSOR } from "../components/cursor";
import { together } from "../core/doc";
import { SHOTS_OUT as SHOTS } from "../core/filmMeta";
import { S } from "../core/state";
import { get, noSnap, say } from "../core/store";
import {
  AUDIO_TIME_DIGITS,
  AUDIO_TIME_STEP,
  FPS,
  makeSnapper,
  r3,
  roundAudioTime,
  snappedTo,
  snapTo,
  stamp,
} from "../core/time";
import { seek } from "../playback/transport";
import {
  type Along,
  alongWith,
  count as acrossCount,
  inBox,
  pickAcross,
  picked as across,
} from "../timeline/across";
import { bladeLine } from "../timeline/blade";
import { sized, type Tone, tone, UI_FONT } from "../timeline/canvas";
import { boxEnd, boxMove, boxRect, boxStart } from "../timeline/rowbox";
import { snapLine } from "../timeline/snapline";
import {
  beginPlayheadScrub,
  beginTimelineBlockDrag,
  type PlayheadScrub,
  marks,
  onPlayhead,
  scheduleTimelineDraw,
  seekOnTimeline,
  timeAt,
  timelineWheel,
  view,
} from "../timeline/timeline";
import { isElementShown, onShownResize } from "../timeline/visible";
import { isAudioAssetDrag, resolveAudioDrop } from "./audio-assets";
import { GAIN_KEY_EPS, gainAt, gainPoints, toggleGainKey } from "./gain";
import { shotCutOverlaps } from "./jlcut";
import { ADD_H, laneLayout, rowAt, TOP, TRACK_H } from "./lane-layout";
import { canWarmProcessed } from "./mixer";
import { needsProcessing, processedPeaks, processedRevision, processSpec } from "./processed";
import { type ClipRef } from "./slice";
import {
  addAudioItems,
  addClip,
  addDraftAudioTrack,
  allClips,
  audioItemId,
  audioName,
  beatTimes,
  clipBeats,
  clipMoveLimits,
  clipOf,
  clipTrackRole,
  customTrackSplitIndex,
  cutAfter,
  cutBefore,
  edit,
  isVoiceAssetName,
  lanes,
  locked,
  newAudioClipId,
  newAudioTrackId,
  type OneShot,
  type Peaks,
  peaksOf,
  picked,
  previewFrom,
  restore,
  setClips,
  snapshot,
  span,
  spanIn,
  splitClips,
  studioPlaybackEnd,
  trackRoleOf,
} from "./sound";
import { placeShift, same, type TrackRole } from "./tracks";
import { cachedVoiceClipLabel } from "./voice-client";

const CLIP_H = 48,
  LABEL_H = 16;
const NEAR = 10 ** (-1 / 20);
const EDGE = 6,
  KNOB = 7;

const MAX_TEXT_WIDTH_CACHE = 2048;
const textWidthCache = new Map<string, number>();
const measureTextCached = (g: CanvasRenderingContext2D, text: string): number => {
  const key = `${g.font}\0${text}`;
  const cached = textWidthCache.get(key);
  if (cached !== undefined) return cached;
  const width = g.measureText(text).width;
  if (textWidthCache.size >= MAX_TEXT_WIDTH_CACHE) textWidthCache.clear();
  textWidthCache.set(key, width);
  return width;
};

type ClipTimingMeta = NonNullable<ReturnType<typeof clipOf>>["__timing"];
type ProcessedPeaksCacheEntry = {
  rev: number;
  name: string;
  start: number;
  dur: number;
  loop: boolean;
  rate: number;
  pitch: number;
  changePitch: boolean;
  reverse: boolean;
  voiceFilter: string;
  voiceStrength: number;
  dialogue: boolean;
  timing: ClipTimingMeta;
  loaded: boolean;
  peaks: Peaks | undefined;
};
const sameClipTiming = (a: ClipTimingMeta, b: ClipTimingMeta): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.duration !== b.duration || a.timeline.length !== b.timeline.length) return false;
  for (let i = 0; i < a.timeline.length; i++) {
    const x = a.timeline[i]!;
    const y = b.timeline[i]!;
    if (
      x.kind !== y.kind ||
      x.from !== y.from ||
      x.to !== y.to ||
      x.sourceFrom !== y.sourceFrom ||
      x.sourceTo !== y.sourceTo ||
      Boolean(x.blank) !== Boolean(y.blank)
    )
      return false;
    if (x.kind === "play" && y.kind === "play") {
      if (x.rate0 !== y.rate0 || x.rate1 !== y.rate1) return false;
    } else if (x.kind === "freeze" && y.kind === "freeze") {
      if (x.frame !== y.frame) return false;
    }
  }
  return true;
};
const MAX_PROCESSED_PEAKS_CACHE = 512;
const processedPeaksCache = new Map<string, ProcessedPeaksCacheEntry>();
const cachedProcessedPeaks = (
  ref: ClipRef,
  c: NonNullable<ReturnType<typeof clipOf>>,
  dur: number,
  loop: boolean,
  load: boolean,
): Peaks | undefined => {
  const rev = processedRevision();
  const key = c.id ? `id:${c.id}` : `${ref.list}:${ref.i}`;
  const start = c.start ?? 0;
  const rate = c.rate ?? 1;
  const pitch = c.pitch ?? 0;
  const changePitch = !!c.changePitch;
  const reverse = !!c.reverse;
  const voiceFilter = c.voiceFilter ?? "none";
  const voiceStrength = c.voiceStrength ?? 100;
  const dialogue = !!c.dialogue;
  const timing = c.__timing;
  const cached = processedPeaksCache.get(key);
  if (
    cached &&
    cached.rev === rev &&
    cached.name === c.name &&
    cached.start === start &&
    cached.dur === dur &&
    cached.loop === loop &&
    cached.rate === rate &&
    cached.pitch === pitch &&
    cached.changePitch === changePitch &&
    cached.reverse === reverse &&
    cached.voiceFilter === voiceFilter &&
    cached.voiceStrength === voiceStrength &&
    cached.dialogue === dialogue &&
    sameClipTiming(cached.timing, timing) &&
    (cached.loaded || !load)
  ) {
    return cached.peaks;
  }
  const peaks = processedPeaks(processSpec(c, dur, loop), load);
  if (!processedPeaksCache.has(key) && processedPeaksCache.size >= MAX_PROCESSED_PEAKS_CACHE) {
    const oldest = processedPeaksCache.keys().next().value;
    if (oldest !== undefined) processedPeaksCache.delete(oldest);
  }
  processedPeaksCache.set(key, {
    rev: processedRevision(),
    name: c.name,
    start,
    dur,
    loop,
    rate,
    pitch,
    changePitch,
    reverse,
    voiceFilter,
    voiceStrength,
    dialogue,
    timing,
    loaded: load,
    peaks,
  });
  return peaks;
};

const nearCoords: number[] = [];
const overCoords: number[] = [];

let lanesScroller: HTMLElement | null = null;
let lastLanesScrollTop = -1;
const lanesVisibleRange = (c: HTMLCanvasElement, h: number): [number, number] => {
  const scroller = lanesScroller?.isConnected
    ? lanesScroller
    : c.closest<HTMLElement>("[data-tracks-scroll]");
  lanesScroller = scroller;
  if (!scroller) return [0, h];
  const clientH = scroller.clientHeight;
  if (clientH <= 0) return [0, h];
  let offsetY = 0;
  let node: HTMLElement | null = c;
  while (node && node !== scroller) {
    offsetY += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  if (node !== scroller) {
    const sr = scroller.getBoundingClientRect();
    const cr = c.getBoundingClientRect();
    const top = sr.top - cr.top;
    return [Math.max(0, top - TRACK_H), Math.min(h, top + clientH + TRACK_H)];
  }
  const top = scroller.scrollTop - offsetY;
  return [Math.max(0, top - TRACK_H), Math.min(h, top + clientH + TRACK_H)];
};

let cutsKey = "";
let cachedCuts: number[] = [];
const shotCuts = (): readonly number[] => {
  const key = `${S.timesRev}|${get().shotsRev}|${SHOTS.length}`;
  if (cutsKey !== key) {
    cutsKey = key;
    cachedCuts = SHOTS.map((s) => s.t).filter((t) => t > 0);
  }
  return cachedCuts;
};

const DRAG_STATUS_INTERVAL_MS = 100;
let lastDragStatus = "";
let lastDragStatusAt = 0;
let pendingDragStatus: string | null = null;
let dragStatusTimer = 0;
const sayDragStatus = (text: string) => {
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
    say(text, 1500);
    return;
  }
  pendingDragStatus = text;
  if (!dragStatusTimer) {
    dragStatusTimer = window.setTimeout(() => {
      dragStatusTimer = 0;
      const next = pendingDragStatus;
      pendingDragStatus = null;
      if (next !== null && next !== lastDragStatus) {
        lastDragStatus = next;
        lastDragStatusAt = performance.now();
        say(next, 1500);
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
  pendingDragStatus = null;
  if (commit && next !== null && next !== lastDragStatus) {
    say(next, 1500);
  }
  lastDragStatus = "";
  lastDragStatusAt = 0;
};

type Box = { ref: ClipRef; x0: number; x1: number; y0: number; y1: number };
let boxes: Box[] = [];
let drop: { row: number; at: number } | null = null;
let hover: ClipRef | null = null;
let floating: { refs: ClipRef[]; grabbed: ClipRef; clientY: number; grabOffsetY: number } | null =
  null;
const gainY = (gain: number) =>
  LABEL_H + 5 + (1 - Math.max(0, Math.min(1, (gain + 60) / 96))) * (CLIP_H - LABEL_H - 9);
const fadeX = (x0: number, x1: number, x: number) => Math.max(x0 + 5, Math.min(x1 - 5, x));

const tracks = () => lanes?.tracks ?? [];

const ROLE_CLIP_TONES: Record<TrackRole, { body: Tone; tag: Tone; wave: Tone }> = {
  voice: { body: "clip-voice", tag: "clip-voice-tag", wave: "clip-voice-wave" },
  bgm: { body: "clip-bgm", tag: "clip-bgm-tag", wave: "clip-bgm-wave" },
  whoosh: { body: "clip-audio", tag: "clip-audio-tag", wave: "clip-wave" },
  riser: { body: "clip-riser", tag: "clip-riser-tag", wave: "clip-riser-wave" },
  "pop-ui": { body: "clip-pop", tag: "clip-pop-tag", wave: "clip-pop-wave" },
  impact: { body: "clip-impact", tag: "clip-impact-tag", wave: "clip-impact-wave" },
  ambience: { body: "clip-ambience", tag: "clip-ambience-tag", wave: "clip-ambience-wave" },
  custom: { body: "clip-custom", tag: "clip-custom-tag", wave: "clip-custom-wave" },
};

const clipPalette = (ref: ClipRef, trackRole: (id?: string) => TrackRole | undefined) => {
  const c = clipOf(ref);
  if (!c) return ROLE_CLIP_TONES.whoosh;
  if (c.dialogue || isVoiceAssetName(c.name)) return ROLE_CLIP_TONES.voice;
  return ROLE_CLIP_TONES[trackRole(c.track) ?? clipTrackRole(ref)];
};

const drawClip = (
  g: CanvasRenderingContext2D,
  ref: ClipRef,
  x0: number,
  x1: number,
  y: number,
  w: number,
  cuts: readonly number[],
  trackRole: (id?: string) => TrackRole | undefined,
) => {
  const c = clipOf(ref)!,
    on = picked(ref),
    pal = clipPalette(ref, trackRole);
  const cx0 = Math.max(-2, x0),
    cx1 = Math.min(w + 2, x1);
  g.fillStyle = tone(pal.body);
  g.beginPath();
  g.roundRect(cx0, y, Math.max(2, cx1 - cx0), CLIP_H, 4);
  g.fill();
  if (c.muted) {
    g.save();
    g.strokeStyle = tone("muted-foreground");
    g.lineWidth = 1;
    g.setLineDash([4, 3]);
    g.beginPath();
    g.roundRect(cx0 + 0.5, y + 0.5, Math.max(2, cx1 - cx0) - 1, CLIP_H - 1, 4);
    g.stroke();
    g.restore();
  }
  const [from, to] = span(ref),
    altered = needsProcessing(c),
    px = (x1 - x0) / Math.max(1e-3, to - from);
  const p = altered
    ? cachedProcessedPeaks(
        ref,
        c,
        to - from,
        ref.list === "beds",
        on || (hover !== null && same(hover, ref)) || canWarmProcessed(from, to),
      )
    : peaksOf(c.name);
  if (p && x1 - x0 > 6) {
    const start = altered ? 0 : (c.start ?? 0),
      peaksArr = p.peaks,
      n = peaksArr.length,
      step = p.step,
      loopLen = n * step,
      isLoopedBed = ref.list === "beds" && !altered,
      invPx = 1 / px,
      room = CLIP_H - LABEL_H - 3,
      base = y + CLIP_H - 1,
      hasGainKeys = Boolean(c.gainKeys?.length),
      constGain = hasGainKeys ? 0 : 10 ** (c.gain / 20);
    const at = (x: number) => {
      const s = (x - x0) * invPx + start;
      return Math.floor((isLoopedBed ? ((s % loopLen) + loopLen) % loopLen : s) / step);
    };
    let hasWave = false;
    let nearLen = 0;
    let overLen = 0;
    g.beginPath();
    for (let x = Math.max(Math.ceil(cx0) + 1, 1); x < cx1 - 1; x += 2) {
      const i0 = at(x),
        i1 = Math.max(i0, at(x + 2) - 1);
      let v = 0;
      for (let i = i0; i <= i1 && i < n; i++) if (i >= 0 && peaksArr[i] > v) v = peaksArr[i];
      v *= hasGainKeys ? 10 ** (gainAt(c, (x - x0) * invPx) / 20) : constGain;
      if (v <= 0) continue;
      const bar = Math.max(1, Math.min(1, v) * room);
      const topY = base - bar;
      g.rect(x, topY, 1, bar);
      hasWave = true;
      if (v >= NEAR) {
        nearCoords[nearLen++] = x;
        nearCoords[nearLen++] = topY;
      }
      if (v > 1) {
        overCoords[overLen++] = x;
        overCoords[overLen++] = topY - 1;
      }
    }
    if (hasWave) {
      g.fillStyle = tone(pal.wave);
      g.fill();
    }
    if (nearLen > 0) {
      g.beginPath();
      for (let i = 0; i < nearLen; i += 2) g.rect(nearCoords[i], nearCoords[i + 1], 1, 2);
      g.fillStyle = tone("level-near");
      g.fill();
    }
    if (overLen > 0) {
      g.beginPath();
      for (let i = 0; i < overLen; i += 2) g.rect(overCoords[i], overCoords[i + 1], 1, 1);
      g.fillStyle = tone("level-over");
      g.fill();
    }
  }
  const fi = c.fadeIn ?? 0,
    fo = c.fadeOut ?? 0;
  g.fillStyle = tone("fade-shade");
  if (fi > 0) {
    g.beginPath();
    g.moveTo(x0, y);
    g.lineTo(x0 + fi * px, y);
    g.lineTo(x0, y + CLIP_H);
    g.fill();
  }
  if (fo > 0) {
    g.beginPath();
    g.moveTo(x1, y);
    g.lineTo(x1 - fo * px, y);
    g.lineTo(x1, y + CLIP_H);
    g.fill();
  }
  if (on || (hover && same(hover, ref))) {
    const from = Math.max(0, (cx0 - x0) / px),
      to = Math.min(span(ref)[1] - span(ref)[0], (cx1 - x0) / px);
    g.strokeStyle = tone("gain-curve");
    g.lineWidth = 1;
    g.beginPath();
    for (const [i, k] of gainPoints(c, from, to).entries()) {
      const x = x0 + k.t * px,
        yy = y + gainY(k.gain);
      if (i) g.lineTo(x, yy);
      else g.moveTo(x, yy);
    }
    g.stroke();
    if (on)
      for (const k of c.gainKeys ?? []) {
        const x = x0 + k.t * px,
          yy = y + gainY(k.gain);
        if (k.t < 0 || k.t > span(ref)[1] - span(ref)[0] || x < 0 || x > w) continue;
        g.fillStyle = tone(Math.abs(S.t - span(ref)[0] - k.t) < GAIN_KEY_EPS ? "primary" : "pick");
        g.beginPath();
        g.moveTo(x, yy - 3.5);
        g.lineTo(x + 3.5, yy);
        g.lineTo(x, yy + 3.5);
        g.lineTo(x - 3.5, yy);
        g.closePath();
        g.fill();
      }
  }
  if ((on || (hover && same(hover, ref))) && x1 - x0 > KNOB * 4 && !locked(ref)) {
    g.fillStyle = tone(pal.body);
    g.strokeStyle = tone("pick");
    g.lineWidth = 1.5;
    for (const hx of [x0 + fi * px, x1 - fo * px]) {
      g.beginPath();
      g.arc(fadeX(x0, x1, hx), y + LABEL_H + 5, 3, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
  }
  const overlap = shotCutOverlaps(from, to, cuts);
  if (overlap.jLead || overlap.lTrail) {
    g.save();
    g.beginPath();
    g.rect(cx0, y, Math.max(0, cx1 - cx0 - 2), CLIP_H);
    g.clip();
    const paintOverhang = (
      cutTime: number,
      side: "j" | "l",
      tag: string,
      colorToken: "beat-sound" | "in-out",
    ) => {
      const cutX = Math.max(cx0, Math.min(cx1, x0 + (cutTime - from) * px));
      const spanW = side === "j" ? cutX - cx0 : cx1 - cutX;
      if (spanW <= 2) return;
      g.fillStyle = tone(colorToken);
      g.globalAlpha = 0.22;
      g.fillRect(side === "j" ? cx0 : cutX, y, spanW, CLIP_H);
      g.strokeStyle = tone(colorToken);
      g.globalAlpha = 0.85;
      g.lineWidth = 1;
      g.beginPath();
      g.setLineDash([2, 2]);
      g.moveTo(cutX, y + 1);
      g.lineTo(cutX, y + CLIP_H - 1);
      g.stroke();
      g.setLineDash([]);
      if (measureTextCached(g, tag) + 8 <= spanW) {
        g.globalAlpha = 0.95;
        g.fillStyle = tone(colorToken);
        g.fillText(tag, (side === "j" ? cx0 : cutX) + 4, y + CLIP_H - 7);
      }
    };
    if (overlap.jLead) {
      paintOverhang(overlap.jLead.cut, "j", `J -${overlap.jLead.amount.toFixed(1)}s`, "beat-sound");
    }
    if (overlap.lTrail) {
      paintOverhang(overlap.lTrail.cut, "l", `L +${overlap.lTrail.amount.toFixed(1)}s`, "in-out");
    }
    g.restore();
  }
  const altCount = c.try?.length ?? 0;
  if (altCount > 0) {
    g.fillStyle = tone("warn");
    g.fillRect(cx0, y + CLIP_H - 2, Math.min(24, cx1 - cx0), 2);
  }
  g.save();
  g.beginPath();
  g.rect(cx0, y, cx1 - cx0 - 2, CLIP_H);
  g.clip();
  const baseLabel =
    ref.list === "sfx" && lanes?.narration && c.name === lanes.narration
      ? cachedVoiceClipLabel(c as OneShot)
      : audioName(c.name);
  const altSuffix = altCount > 0 ? ` +${altCount}` : "";
  const label = c.muted ? `${baseLabel}${altSuffix} · Off` : `${baseLabel}${altSuffix}`;
  const lx = Math.max(x0, 0) + 3,
    maxTagW = Math.max(0, cx1 - lx - 4);
  if (maxTagW > 8) {
    const tw = Math.min(maxTagW - 8, measureTextCached(g, label));
    g.fillStyle = tone(pal.tag);
    g.beginPath();
    g.roundRect(lx, y + 2, Math.max(8, tw + 8), LABEL_H - 2, 3);
    g.fill();
    g.fillStyle = tone("clip-label");
    g.fillText(label, lx + 4, y + 1 + LABEL_H / 2);
  }
  g.restore();
  const id = audioItemId(ref.list, c);
  if (id) paintActivityMark(g, "sound", id, cx0, y + CLIP_H - 2, cx1 - cx0);
  const opacity = g.globalAlpha;
  const inset = on ? -1 : 0.5;
  g.globalAlpha = on ? opacity : Math.max(0.22, opacity * 0.36);
  g.strokeStyle = tone(on ? "pick" : "clip-label");
  g.lineWidth = on ? 2 : 1;
  g.beginPath();
  g.roundRect(cx0 + inset, y + inset, Math.max(2, cx1 - cx0) - inset * 2, CLIP_H - inset * 2, 4);
  g.stroke();
  g.globalAlpha = opacity;
  g.fillStyle = tone("primary");
  for (const t of clipBeats(ref)) {
    const x = x0 + t * px;
    if (x < 0 || x > w) continue;
    g.beginPath();
    g.moveTo(x - 3.5, y - 9);
    g.lineTo(x + 3.5, y - 9);
    g.lineTo(x + 3.5, y - 4);
    g.lineTo(x, y - 1);
    g.lineTo(x - 3.5, y - 4);
    g.closePath();
    g.fill();
  }
};

export const drawLanes = () => {
  const c = S.el?.lanes;
  if (!c || !lanes || !isElementShown(c)) return;
  const { rows, rowsByTrack, bottom } = laneLayout(lanes),
    height = bottom + ADD_H;
  if (c.style.height !== `${height}px`) c.style.height = `${height}px`;
  const { g, w, h } = sized(c);
  if (!c.width) return;
  const { a, v } = view(),
    X = (s: number) => ((s - a) / v) * w;
  const [visTop, visBottom] = lanesVisibleRange(c, h);
  if (lanesScroller) lastLanesScrollTop = lanesScroller.scrollTop;
  g.fillStyle = tone("background");
  g.fillRect(0, 0, w, h);
  g.fillStyle = tone("track");
  g.fillRect(0, 0, w, bottom);
  g.fillStyle = tone("background");
  for (const row of rows) {
    if (row.top + row.height < visTop || row.top > visBottom) continue;
    g.fillRect(0, row.top + row.height - 1, w, 1);
  }
  const splitIdx = customTrackSplitIndex();
  if (splitIdx > 0 && splitIdx < rows.length) {
    g.fillStyle = tone("hairline-strong");
    g.fillRect(0, rows[splitIdx].top - 1, w, 2);
  }
  g.fillStyle = tone("grid");
  for (const s of SHOTS) if (s.t > a && s.t < a + v) g.fillRect(X(s.t), 0, 1, h);
  g.font = `12px ${UI_FONT}`;
  g.textBaseline = "middle";
  boxes = [];
  const lit = get().soundLit,
    litSet = lit ? new Set(lit) : null,
    solo = get().solo,
    cuts = shotCuts();
  const trackRoles = new Map<string, TrackRole>();
  const trackRole = (id?: string) => {
    if (id === undefined) return undefined;
    const cached = trackRoles.get(id);
    if (cached !== undefined) return cached;
    const track = rowsByTrack.get(id)?.track;
    if (!track) return undefined;
    const role = trackRoleOf(track);
    trackRoles.set(id, role);
    return role;
  };
  for (const ref of allClips()) {
    const [s, e] = span(ref),
      clip = clipOf(ref)!,
      row = rowsByTrack.get(clip.track);
    if (!row || e <= s || e < a || s > a + v) continue;
    const x0 = X(s),
      x1 = Math.max(x0 + 4, X(e)),
      y = row.top + row.height - (TRACK_H + CLIP_H) / 2;
    boxes.push({ ref, x0, x1, y0: y, y1: y + CLIP_H });
    if (y + CLIP_H + 4 < visTop || y - 12 > visBottom) continue;
    const t = row.track,
      shine = litSet !== null && litSet.has(clip.name);
    g.globalAlpha =
      t.mute || clip.muted || (solo.length && !solo.includes(t.id)) || (litSet !== null && !shine)
        ? 0.35
        : 1;
    if (floating?.refs.some((r) => same(r, ref))) {
      g.fillStyle = tone("raised-3");
      g.beginPath();
      g.roundRect(x0, y, x1 - x0, CLIP_H, 4);
      g.fill();
    } else drawClip(g, ref, x0, x1, y, w, cuts, trackRole);
    g.globalAlpha = 1;
    if (shine) {
      g.strokeStyle = tone("pick");
      g.lineWidth = 1.5;
      g.beginPath();
      g.roundRect(
        Math.max(-2, x0) - 1.5,
        y - 1.5,
        Math.min(w + 2, x1) - Math.max(-2, x0) + 3,
        CLIP_H + 3,
        4,
      );
      g.stroke();
    }
  }
  if (floating) {
    const grabbed = boxes.find((b) => same(b.ref, floating!.grabbed));
    if (grabbed) {
      const dy =
        floating.clientY - c.getBoundingClientRect().top - floating.grabOffsetY - grabbed.y0;
      for (const b of boxes) {
        const fy = b.y0 + dy;
        if (fy + CLIP_H + 4 < visTop || fy - 12 > visBottom) continue;
        if (floating.refs.some((r) => same(r, b.ref)))
          drawClip(g, b.ref, b.x0, b.x1, fy, w, cuts, trackRole);
      }
    }
  }
  if (!rows.length) {
    g.fillStyle = tone("muted-foreground");
    g.fillText("Drop an audio file here", 8, TOP + ADD_H / 2);
  }
  if (drop) {
    const x = X(drop.at),
      row = rows[drop.row],
      y = row?.top ?? bottom,
      hh = row?.height ?? ADD_H;
    g.globalAlpha = 0.18;
    g.fillStyle = tone("primary");
    g.fillRect(0, y, w, hh);
    g.globalAlpha = 1;
    g.fillStyle = tone("primary");
    g.fillRect(x - 1, y, 2, hh);
  }
  if (get().blade && bladeLine.row === "lanes") {
    const x = Math.round(X(bladeLine.t));
    g.fillStyle = tone("stage");
    g.fillRect(x - 1, bladeLine.y0 - 3, 3, bladeLine.y1 - bladeLine.y0 + 6);
    g.fillStyle = tone("pick");
    g.fillRect(x, bladeLine.y0 - 2, 1, bladeLine.y1 - bladeLine.y0 + 4);
  }
};

const snapPoints = (skip: ClipRef[]) => {
  const out = [S.t, ...SHOTS.map((s) => s.t), ...beatTimes(skip)];
  for (const l of S.voiceOut) for (const word of l.words) out.push(word.s);
  for (const r of allClips()) if (!skip.some((k) => same(k, r))) out.push(...span(r));
  return out;
};

const hit = (x: number, y: number, touch: boolean) => {
  const reach = touch ? 8 : 0;
  return (
    boxes.findLast(
      (b) =>
        x >= b.x0 - reach && x <= b.x1 + reach && y >= b.y0 - reach / 2 && y <= b.y1 + reach / 2,
    ) ?? null
  );
};
export const clipAtPointer = (e: { clientX: number; clientY: number }) => {
  const r = S.el.lanes.getBoundingClientRect();
  return hit(e.clientX - r.left, e.clientY - r.top, false)?.ref ?? null;
};
const knobAt = (b: Box, x: number, y: number, touch: boolean): "fadeIn" | "fadeOut" | null => {
  const c = clipOf(b.ref)!,
    [from, to] = span(b.ref),
    px = (b.x1 - b.x0) / Math.max(1e-3, to - from),
    r = touch ? KNOB * 2 : KNOB;
  if (b.x1 - b.x0 <= KNOB * 4 || Math.abs(y - b.y0 - LABEL_H - 5) > r) return null;
  const di = Math.abs(x - fadeX(b.x0, b.x1, b.x0 + (c.fadeIn ?? 0) * px)),
    dout = Math.abs(x - fadeX(b.x0, b.x1, b.x1 - (c.fadeOut ?? 0) * px));
  return Math.min(di, dout) > r ? null : di <= dout ? "fadeIn" : "fadeOut";
};
const clipsInBox = (m: { x0: number; x1: number; y0: number; y1: number }) => {
  const r = boxRect(S.el.lanes);
  if (!r.height) return [];
  const x0 = m.x0 - r.left,
    x1 = m.x1 - r.left,
    y0 = m.y0 - r.top,
    y1 = m.y1 - r.top;
  return boxes
    .filter((b) => b.x1 >= x0 && b.x0 <= x1 && b.y1 >= y0 && b.y0 <= y1 && !locked(b.ref))
    .map((b) => b.ref);
};

type Drag = {
  ref: ClipRef;
  group: ClipRef[];
  mode: "move" | "start" | "end" | "fadeIn" | "fadeOut" | "gain" | "gain-key";
  gainKey: number | null;
  x: number;
  y: number;
  scroll: ReturnType<typeof beginTimelineBlockDrag>;
  snap: string;
  from: number;
  to: number;
  pts: number[];
  moved: boolean;
  alone: boolean;
  x0: number;
  x1: number;
  y0: number;
  copy: boolean;
  copyIds?: string[];
  newTrackId?: string;
  moving: ClipRef[];
  along: Along | null;
  shift: number;
  magnet: ReturnType<typeof makeSnapper>;
};

export const attachLanes = () => {
  onClipActivity("sound", drawLanes);
  const c = S.el.lanes;
  marks.lanes = drawLanes;
  marks.lanesPlayback = () => {
    if (get().clips.some((ref) => clipOf(ref)?.gainKeys?.length)) drawLanes();
  };
  inBox.clips = clipsInBox;
  const local = (e: PointerEvent) => {
    const r = c.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width };
  };
  type LanesGesture =
    | { kind: "idle" }
    | PlayheadScrub
    | { kind: "box"; add: boolean }
    | ({ kind: "drag"; pointer: number; lastPointer: PointerEvent | null } & Drag);

  let gesture: LanesGesture = { kind: "idle" };
  const localTime = (b: Pick<Box, "x0" | "x1" | "ref">, x: number) =>
    ((x - b.x0) / (b.x1 - b.x0)) * (span(b.ref)[1] - span(b.ref)[0]);
  const onGain = (b: Box, x: number, y: number) =>
    (picked(b.ref) || (!!hover && same(hover, b.ref))) &&
    Math.abs(y - b.y0 - gainY(gainAt(clipOf(b.ref)!, localTime(b, x)))) <= 3;
  const gainKeyAt = (b: Box, x: number, y: number, touch: boolean) => {
    if (!picked(b.ref)) return null;
    const duration = span(b.ref)[1] - span(b.ref)[0],
      reach = touch ? 12 : 7;
    const i =
      clipOf(b.ref)!.gainKeys?.findIndex(
        (k) =>
          k.t >= 0 &&
          k.t <= duration &&
          Math.abs(x - b.x0 - (k.t / duration) * (b.x1 - b.x0)) <= reach &&
          Math.abs(y - b.y0 - gainY(k.gain)) <= reach,
      ) ?? -1;
    return i >= 0 ? i : null;
  };
  const playheadGrab = (b: Box | null, x: number, y: number, w: number, touch: boolean) =>
    onPlayhead(x, w, touch) &&
    !(b && picked(b.ref) && acrossCount(across()) > 1) &&
    (!b ||
      (x > b.x0 + EDGE &&
        x < b.x1 - EDGE &&
        gainKeyAt(b, x, y, touch) === null &&
        !knobAt(b, x, y, touch) &&
        !onGain(b, x, y)));
  const bladeTime = (ref: ClipRef, x: number, w: number, off: boolean) => {
    const t = roundAudioTime(timeAt(x, w));
    if (off) return t;
    const { v } = view();
    return snapTo(t, snapPoints([ref]), v / w, false);
  };

  c.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const { x, y, w } = local(e),
      touch = e.pointerType === "touch",
      b = hit(x, y, touch),
      add = e.shiftKey || e.ctrlKey || e.metaKey;
    const markerBox = boxes.findLast(
      (b) => y >= b.y0 - 11 && y < b.y0 - 1 && x >= b.x0 - 5 && x <= b.x1 + 5,
    );
    if (!add && markerBox) {
      const [from, to] = span(markerBox.ref),
        mark = clipBeats(markerBox.ref).find(
          (t) =>
            Math.abs(x - markerBox.x0 - (t / (to - from)) * (markerBox.x1 - markerBox.x0)) <
            (touch ? 10 : 5),
        );
      if (mark !== undefined) {
        setClips([markerBox.ref]);
        seek(from + mark);
        return;
      }
    }
    if (get().blade) {
      if (!b) return;
      if (locked(b.ref)) {
        say("This track is locked. Unlock it in the track header to cut it");
        return;
      }
      splitClips([b.ref], bladeTime(b.ref, x, w, noSnap(e)));
      return;
    }
    c.setPointerCapture(e.pointerId);
    const grab = !add && playheadGrab(b, x, y, w, touch);
    if (!b || grab) {
      if (touch || grab) {
        if (!grab) {
          setClips([]);
          if (w) seekOnTimeline(timeAt(x, w));
        }
        gesture = beginPlayheadScrub();
      } else {
        gesture = { kind: "box", add };
        boxStart(e, add);
      }
      return;
    }
    if (add) {
      const p = across();
      pickAcross({
        ...p,
        clips: picked(b.ref) ? p.clips.filter((q) => !same(q, b.ref)) : [...p.clips, b.ref],
      });
      return;
    }
    if (locked(b.ref)) {
      setClips([b.ref]);
      if (w) seekOnTimeline(timeAt(x, w));
      say("This track is locked. Unlock it in the track header to edit");
      return;
    }
    const was = picked(b.ref);
    if (!was) setClips([b.ref]);
    const group = get().clips.filter((r) => !locked(r)),
      along = was ? alongWith("clips") : null,
      many = group.length > 1 || !!along;
    const edge = touch ? 10 : EDGE,
      wide = b.x1 - b.x0 > edge * 3,
      knob = many ? null : knobAt(b, x, y, touch);
    const gainKey = many ? null : gainKeyAt(b, x, y, touch);
    const mode =
      gainKey !== null
        ? "gain-key"
        : (knob ??
          (many || !wide
            ? "move"
            : x <= b.x0 + edge
              ? "start"
              : x >= b.x1 - edge
                ? "end"
                : onGain(b, x, y)
                  ? "gain"
                  : "move"));
    const [from, to] = span(b.ref);
    if (gainKey !== null) seek(from + clipOf(b.ref)!.gainKeys![gainKey].t);
    gesture = {
      kind: "drag",
      pointer: e.pointerId,
      lastPointer: e,
      ref: b.ref,
      group,
      mode,
      gainKey,
      x,
      y,
      scroll: beginTimelineBlockDrag(x, w, (pointer) => {
        cancelDragFrame();
        move(gesture.kind === "drag" ? (gesture.lastPointer ?? pointer) : pointer, false);
      }),
      snap: snapshot(),
      from,
      to,
      pts: snapPoints(group),
      moved: false,
      alone: was && many,
      x0: b.x0,
      x1: b.x1,
      y0: b.y0,
      copy: false,
      moving: group,
      along,
      shift: 0,
      magnet: makeSnapper(),
    };
  });

  const edgeScroll = (e: PointerEvent) => {
    const box = c.closest<HTMLElement>("[data-tracks-scroll]"),
      r = box?.getBoundingClientRect();
    if (!box || !r) return;
    if (e.clientY > r.bottom - 18) box.scrollTop += 10;
    else if (e.clientY < r.top + 18) box.scrollTop -= 10;
  };
  const move = (e: PointerEvent, scroll = true) => {
    if (gesture.kind === "box") {
      boxMove(e);
      return;
    }
    if (gesture.kind === "drag") {
      gesture.lastPointer = e;
      if (gesture.moved && scroll) edgeScroll(e);
    }
    const { x, y, w } = local(e);
    if (gesture.kind === "scrub") {
      gesture.move(x, w);
      return;
    }
    if (gesture.kind === "idle" && get().blade) {
      const b = hit(x, y, false);
      c.style.cursor = !b ? "default" : locked(b.ref) ? "not-allowed" : BLADE_CURSOR;
      bladeLine.row = b && !locked(b.ref) ? "lanes" : null;
      if (b) Object.assign(bladeLine, { t: bladeTime(b.ref, x, w, noSnap(e)), y0: b.y0, y1: b.y1 });
      drawLanes();
      return;
    }
    if (gesture.kind !== "drag") {
      const b = hit(x, y, false),
        edge =
          b &&
          get().clips.length < 2 &&
          b.x1 - b.x0 > EDGE * 3 &&
          (x <= b.x0 + EDGE || x >= b.x1 - EDGE);
      const knob = b && get().clips.length < 2 && !locked(b.ref) && knobAt(b, x, y, false);
      c.style.cursor = playheadGrab(b, x, y, w, false)
        ? "ew-resize"
        : !b
          ? "default"
          : locked(b.ref)
            ? "not-allowed"
            : gainKeyAt(b, x, y, false) !== null
              ? "default"
              : knob
                ? "ew-resize"
                : edge
                  ? "col-resize"
                  : onGain(b, x, y)
                    ? "ns-resize"
                    : "default";
      if (hover && b ? !same(hover, b.ref) : hover !== (b?.ref ?? null)) {
        hover = b?.ref ?? null;
        drawLanes();
      }
      return;
    }
    const drag = gesture;
    if (
      !drag.moved &&
      Math.abs(x - drag.x) < 3 &&
      Math.abs(y - drag.y) < (drag.mode.startsWith("gain") ? 1 : 6)
    )
      return;
    if (!drag.moved) {
      drag.copy = e.altKey && drag.mode === "move" && !drag.along;
      if (drag.copy) drag.copyIds = drag.group.map(newAudioClipId);
    }
    drag.moved = true;
    c.style.cursor = drag.copy
      ? "copy"
      : drag.mode === "move" || drag.mode === "gain-key"
        ? "default"
        : drag.mode === "gain"
          ? "ns-resize"
          : drag.mode.startsWith("fade")
            ? "ew-resize"
            : "col-resize";
    const perPx = view().v / w,
      d = drag.mode === "gain" ? 0 : drag.scroll.move(e, x, w),
      off = noSnap(e),
      { ref, group, from, to, pts } = drag;
    if (drag.mode === "gain" || drag.mode === "gain-key") {
      const change = (((drag.y - y) * 96) / (CLIP_H - LABEL_H - 9)) * (e.shiftKey ? 0.1 : 1);
      const result: { gain: number; keyTime: number | null } = { gain: 0, keyTime: null };
      previewFrom(drag.snap, (l) => {
        const c = l[ref.list][ref.i];
        const key = drag.gainKey;
        const [a, b] = spanIn(l, ref);
        const clipTime = ((drag.x - drag.x0) / (drag.x1 - drag.x0)) * (b - a);
        const base = key === null ? gainAt(c, clipTime) : c.gainKeys![key].gain;
        const gain = Math.round(Math.max(-60, Math.min(36, base + change)) * 10) / 10;
        result.gain = gain;
        if (key !== null) {
          const keys = c.gainKeys!;
          const t = r3(
            Math.max(
              0,
              (keys[key - 1]?.t ?? -1 / FPS) + 1 / FPS,
              Math.min(
                to - from,
                (keys[key + 1]?.t ?? to - from + 1 / FPS) - 1 / FPS,
                Math.round((keys[key].t + d) * FPS) / FPS,
              ),
            ),
          );
          keys[key] = { t, gain };
          result.keyTime = t;
        } else if (c.gainKeys?.length) {
          for (const k of c.gainKeys)
            k.gain = Math.round(Math.max(-60, Math.min(36, k.gain + gain - base)) * 10) / 10;
        } else c.gain = gain;
      });
      if (result.keyTime !== null) seek(from + result.keyTime);
      sayDragStatus(`Volume: ${result.gain.toFixed(1)} dB (Shift: fine adjustment)`);
      return;
    }
    if (drag.mode === "fadeIn" || drag.mode === "fadeOut") {
      const key = drag.mode;
      let len = 0;
      previewFrom(drag.snap, (l) => {
        const clip = l[ref.list][ref.i];
        const other = clip[key === "fadeIn" ? "fadeOut" : "fadeIn"] ?? 0;
        const raw = (clip[key] ?? 0) + (key === "fadeIn" ? d : -d);
        len = Math.max(0, Math.min(to - from - other, raw));
        clip[key] = Math.round(len * 100) / 100;
      });
      sayDragStatus(
        `${clipOf(ref)!.name}: ${key === "fadeIn" ? "fade in" : "fade out"} ${len.toFixed(2)} s`,
      );
      return;
    }
    let target: number | null = null,
      valid = true;
    previewFrom(drag.snap, (l) => {
      if (drag.mode === "move") {
        const moving = (drag.moving = drag.copy
          ? group.map((r, i): ClipRef => {
              const list = l[r.list];
              const clip = structuredClone(list[r.i]);
              clip.id = drag.copyIds![i];
              (list as (typeof clip)[]).push(clip);
              return { list: r.list, i: list.length - 1 };
            })
          : group);
        const spanOf = (r: ClipRef) => spanIn(l, r);
        const [earliest, latest] = clipMoveLimits(l, moving);
        const room = drag.along?.room ?? [-Infinity, Infinity];
        const layout = laneLayout(l),
          rows = moving.map((r) => layout.rowsByTrack.get(l[r.list][r.i].track)?.index ?? -1),
          n = l.tracks.length;
        const dk = Math.max(
          -Math.min(...rows),
          Math.min(n - Math.max(...rows), rowAt(layout.rows, y) - rowAt(layout.rows, drag.y)),
        );
        const fresh = rows.some((k) => k + dk === n)
          ? addDraftAudioTrack(l, clipTrackRole(ref, l), n, (drag.newTrackId ??= newAudioTrackId())).id
          : "";
        if (dk) {
          moving.forEach((r, k) => {
            const index = rows[k] + dk;
            l[r.list][r.i].track = index === n ? fresh : l.tracks[index].id;
          });
        }
        const snapped =
          dk && Math.abs(d) < 3 * perPx
            ? { time: from, target: null }
            : drag.magnet(roundAudioTime(from + d), [0, to - from], pts, perPx, off);
        target = snapped.target;
        const lo = Math.max(earliest, room[0]),
          hi = Math.min(latest, room[1]);
        const desired = Math.max(lo, Math.min(hi, snapped.time - from));
        const shift = placeShift(l, moving, spanOf, desired, dk ? [desired, desired] : [lo, hi]);
        if (shift === null) {
          valid = false;
          return;
        }
        if (dk && !drag.copy) {
          const occupied = new Set([...l.beds, ...l.sfx].map((clip) => clip.track));
          for (const index of new Set(rows)) {
            const source = l.tracks[index];
            if (source && !occupied.has(source.id)) source.keepEmpty = true;
          }
        }
        drag.shift = shift;
        const grabbed = moving[group.findIndex((r) => same(r, ref))];
        floating = { refs: moving, grabbed, clientY: e.clientY, grabOffsetY: drag.y - drag.y0 };
        if (shift) {
          for (const r of moving) {
            if (r.list === "beds") {
              const bed = l.beds[r.i];
              bed.from += shift;
              bed.to += shift;
            } else {
              const clip = l.sfx[r.i];
              clip.at += shift;
            }
          }
        }
        return;
      }
      const clip = l[ref.list][ref.i];
      const neighbours = allClips(l)
        .filter((r) => !same(r, ref) && l[r.list][r.i].track === clip.track)
        .map((r) => spanIn(l, r));
      if (drag.mode === "end") {
        const snapped = drag.magnet(roundAudioTime(to + d), [0], pts, perPx, off);
        target = snapped.target;
        const next = Math.min(
          Infinity,
          ...neighbours.filter(([a, b]) => a >= to - 0.02 && b > to).map(([a]) => a),
        );
        const e2 = Math.min(next, Math.max(from + AUDIO_TIME_STEP, snapped.time));
        cutAfter(clip, ref.list, e2);
      } else {
        const snapped = drag.magnet(roundAudioTime(from + d), [0], pts, perPx, off);
        target = snapped.target;
        const prev = Math.max(
          0,
          ...neighbours.filter(([a, b]) => b <= from + 0.02 && a < from).map(([, b]) => b),
        );
        const s0 = Math.max(prev, Math.min(to - AUDIO_TIME_STEP, snapped.time));
        cutBefore(clip, ref.list, s0);
      }
    });
    if (!valid) {
      floating = null;
      restore(drag.snap);
      drag.along?.restore();
      drag.moving = group;
      drag.shift = 0;
      snapLine(null);
      c.style.cursor = "not-allowed";
      drawLanes();
      flushDragStatus(false);
      say(
        group.length > 1 ? "These clips don't fit on those tracks" : "This clip doesn't fit here",
        1500,
      );
      return;
    }
    if (drag.mode === "move" && drag.along) {
      if (drag.shift) drag.along.preview(drag.shift);
      else drag.along.restore();
    }
    const others = drag.mode === "move" ? group.length - 1 + (drag.along?.count ?? 0) : 0;
    const [a0, a1] = span(drag.moving[group.indexOf(ref)] ?? ref),
      many = others ? ` + ${others} more` : "";
    snapLine(
      target === null
        ? null
        : snappedTo(drag.mode === "move" ? [a0, a1] : drag.mode === "start" ? [a0] : [a1], [
            target,
          ]),
    );
    sayDragStatus(
      `${drag.copy ? "Copy of " : ""}${clipOf(ref)!.name}${many}: ${stamp(a0, AUDIO_TIME_DIGITS)} → ${stamp(a1, AUDIO_TIME_DIGITS)}${off ? "" : " (Shift: no snapping)"}`,
    );
  };
  let dragFrame = 0;
  const cancelDragFrame = () => {
    if (dragFrame) cancelAnimationFrame(dragFrame);
    dragFrame = 0;
  };
  const queueDrag = (e: PointerEvent, scroll = true) => {
    if (gesture.kind !== "drag") return;
    gesture.lastPointer = e;
    if (dragFrame) return;
    dragFrame = requestAnimationFrame(() => {
      dragFrame = 0;
      if (gesture.kind === "drag" && gesture.lastPointer) move(gesture.lastPointer, scroll);
    });
  };
  c.addEventListener("pointermove", (e) => {
    if (gesture.kind === "drag") queueDrag(e);
    else move(e);
  });
  const scroller = c.closest<HTMLElement>("[data-tracks-scroll]");
  scroller?.addEventListener(
    "scroll",
    () => {
      if (scroller.scrollTop !== lastLanesScrollTop) {
        lastLanesScrollTop = scroller.scrollTop;
        scheduleTimelineDraw(["lanes"]);
      }
      if (
        gesture.kind === "drag" &&
        gesture.moved &&
        gesture.mode === "move" &&
        gesture.lastPointer
      )
        queueDrag(gesture.lastPointer, false);
    },
    { passive: true },
  );

  const up = (e: PointerEvent) => {
    cancelDragFrame();
    if (gesture.kind === "drag" && e.type === "pointerup") move(e, false);
    const active = gesture;
    gesture = { kind: "idle" };
    if (active.kind === "scrub") {
      active.end();
      return;
    }
    if (active.kind === "box") {
      boxEnd(e);
      return;
    }
    if (active.kind !== "drag") return;
    flushDragStatus(e.type === "pointerup" && active.moved);
    active.scroll.end();
    snapLine(null);
    floating = null;
    const { snap, moved, alone, ref, copy, moving, along, shift, gainKey } = active;
    c.style.cursor = "";
    if (!moved) {
      if (e.type === "pointerup") {
        if (alone) setClips([ref]);
        if (gainKey === null) {
          const { x, w } = local(e);
          if (w) seekOnTimeline(timeAt(x, w));
        }
      }
      return;
    }
    const after = snapshot(),
      projected = structuredClone(lanes!);
    restore(snap);
    along?.restore();
    if (after === snap || e.type !== "pointerup") {
      drawLanes();
      return;
    }
    together(() => {
      edit((l) => {
        l.beds = projected.beds;
        l.sfx = projected.sfx;
        l.tracks = projected.tracks;
      });
      if (shift) along?.commit(shift);
    });
    if (copy) setClips(moving);
  };
  c.addEventListener("pointerup", up);
  c.addEventListener("dblclick", (e) => {
    const r = c.getBoundingClientRect(),
      x = e.clientX - r.left,
      y = e.clientY - r.top,
      b = hit(x, y, false);
    if (!b || locked(b.ref) || !onGain(b, x, y)) return;
    const t = r3(
      Math.max(
        0,
        Math.min(span(b.ref)[1] - span(b.ref)[0], Math.round(localTime(b, x) * FPS) / FPS),
      ),
    );
    edit((l) => toggleGainKey(l[b.ref.list][b.ref.i], t));
    seek(span(b.ref)[0] + t);
  });
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || gesture.kind !== "drag") return;
      const active = gesture;
      gesture = { kind: "idle" };
      cancelDragFrame();
      flushDragStatus(false);
      active.scroll.end();
      e.preventDefault();
      e.stopPropagation();
      snapLine(null);
      floating = null;
      restore(active.snap);
      active.along?.restore();
      c.style.cursor = "";
      if (c.hasPointerCapture(active.pointer)) c.releasePointerCapture(active.pointer);
      drawLanes();
    },
    true,
  );
  c.addEventListener("pointerleave", () => {
    if (bladeLine.row === "lanes") {
      bladeLine.row = null;
      drawLanes();
    }
    if (hover && gesture.kind !== "drag") {
      hover = null;
      drawLanes();
    }
  });
  c.addEventListener("pointercancel", up);
  c.addEventListener("lostpointercapture", up);
  c.addEventListener("wheel", timelineWheel, { passive: false });
  attachAssetDrop(c);
  onShownResize(c, drawLanes);
};

const overLanes = (e: Pick<MouseEvent, "clientX" | "clientY" | "shiftKey">) => {
  const c = S.el.lanes,
    r = c.getBoundingClientRect();
  if (
    !r.width ||
    e.clientX < r.left ||
    e.clientX > r.right ||
    e.clientY < r.top - 8 ||
    e.clientY > r.bottom + 8
  )
    return null;
  const { a, v } = view(),
    x = e.clientX - r.left;
  return {
    row: rowAt(laneLayout(lanes).rows, e.clientY - r.top),
    at: Math.max(
      0,
      Math.min(
        studioPlaybackEnd() - 0.05,
        snapTo(a + (x / r.width) * v, snapPoints([]), v / r.width, noSnap(e)),
      ),
    ),
  };
};

const attachAssetDrop = (canvas: HTMLCanvasElement) => {
  let frame = 0;
  let latest: DragEvent | null = null;
  const clear = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    latest = null;
    if (!drop) return;
    drop = null;
    drawLanes();
  };
  canvas.addEventListener("dragover", (event) => {
    if (!event.dataTransfer || !isAudioAssetDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    latest = event;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const place = latest ? overLanes(latest) : null;
      if (drop?.at === place?.at && drop?.row === place?.row) return;
      drop = place;
      drawLanes();
    });
  });
  canvas.addEventListener("dragleave", clear);
  canvas.addEventListener("drop", (event) => {
    const data = event.dataTransfer;
    if (!data || !isAudioAssetDrag(data)) return;
    event.preventDefault();
    clear();
    const place = overLanes(event);
    if (!place) return;
    const target = tracks()[place.row];
    const role = target && trackRoleOf(target);
    const kind = role === "voice" || role === "bgm" ? role : "sfx";
    say("Importing audio…");
    void resolveAudioDrop(data, kind)
      .then(({ items, errors }) => {
        addAudioItems(items, place.at, { kind, track: target?.id ?? "new" });
        if (errors.length) say(errors.join(" · "), 6000);
      })
      .catch((error: unknown) => say(error instanceof Error ? error.message : String(error), 6000));
  });
};

export const startCarry = (name: string, e: PointerEvent) => {
  const ghost = document.createElement("div");
  ghost.className = "carry";
  const title = audioName(name);
  ghost.textContent = title;
  document.body.append(ghost);
  const where = (d: NonNullable<typeof drop>) =>
    d.row < tracks().length ? tracks()[d.row].name : "new track";
  const move = (ev: PointerEvent) => {
    ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 8}px)`;
    drop = overLanes(ev);
    ghost.toggleAttribute("data-over", !!drop);
    ghost.textContent = drop ? `${title} → ${where(drop)} ${stamp(drop.at)}` : title;
    snapLine(drop && !noSnap(ev) ? snappedTo([drop.at], snapPoints([])) : null);
    drawLanes();
  };
  const end = (ev: PointerEvent) => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
    const place = ev.type === "pointerup" ? overLanes(ev) : null;
    ghost.remove();
    drop = null;
    snapLine(null);
    if (place) addClip(name, place.at, undefined, tracks()[place.row]?.id ?? "new");
    drawLanes();
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
  move(e);
};
