import { PHONE } from "../core/device";
import { S } from "../core/state";
import { stored } from "../core/storage";
import { get, say, set, ui } from "../core/store";
import { SAME, stamp } from "../core/time";
import {
  activeCompareNoteSource,
  activeCompareVideo,
  checkCompareFeedbackRange,
  compareHooks,
} from "../picture/compare-video";
import { composeMatchesStageSpace, noteMatchesStageSpace } from "../picture/compare-video-model";
import { lookOnPlane } from "../picture/look";
import { picturePoint } from "../picture/preview-state";
import { tone } from "../timeline/canvas";
import { IDLE_INK_GESTURE, type InkGesture, stepInk } from "./ink-gesture";
import type { ComposeOrigin } from "./notes";
import { spanFade } from "./pinfade";
import { shapeOf } from "./shape";
import {
  type Hit,
  type InkKind,
  isComposeDirty,
  type Mark,
  type Note,
  noteComposeOf,
  type NoteComposeState,
  noteDraftOf,
  noteRefsOf,
  noteSavingOf,
  type StageAnchor,
} from "./slice";

export let inkMarks: Mark[] = [];
export const inkHooks = {
  changed: () => {},
  anchor: (_a: StageAnchor) => {},
  cancelEmpty: () => {},
};
const said = () => {
  if (!inkMarks.length) return "";
  const t = inkTimes(inkMarks);
  return `${inkMarks.length} ${inkMarks.length === 1 ? "stroke" : "strokes"}${t.length > 1 ? ` across ${t.length} moments: ${stamp(t[0])} → ${stamp(t.at(-1)!)}` : ""}`;
};
const keep = () => {
  set({ inkSaid: said() });
  stored.set("noteInk", JSON.stringify(inkMarks));
  inkHooks.changed();
  S.dirty = true;
};
export const restoreInk = () => {
  try {
    inkMarks = JSON.parse(stored.get("noteInk") ?? "[]");
  } catch {
    inkMarks = [];
  }
  set({ inkSaid: said() });
};
export const clearInk = () => {
  inkMarks = [];
  keep();
};
let resetActiveInk = () => {};
export const setInk = (tool: InkKind | null) => {
  if (tool && get().compareVideoMode && (!activeCompareVideo() || get().compareVideo.status === "error")) {
    say("Load a compare video or click Compare to return to Live 3D before drawing", 3500);
    return;
  }
  if (!tool) resetActiveInk();
  set({ ink: tool });
  S.dirty = true;
  if (!tool && get().composeState.status !== "closed" && !PHONE) ui.focusNote();
};
compareHooks.clearInk = () => setInk(null);

export const INK_KEYS: Partial<Record<string, InkKind>> = { 2: "arrow", 3: "box", 4: "path" };
export const inkShortcut = (tool: InkKind) =>
  Object.keys(INK_KEYS).find((key) => INK_KEYS[key] === tool);
export const toolsOpen = (s: {
  ink: InkKind | null;
  composeState: NoteComposeState;
  playing: boolean;
}) => {
  const compose = noteComposeOf(s);
  return !!s.ink || !!(compose?.kind === "create" && compose.pin && !s.playing);
};

export const inkTimes = (marks: Mark[]) => {
  const all = marks.flatMap((m) => m.ts ?? [m.t]).sort((a, b) => a - b);
  return all.filter((t, i) => i === 0 || t - all[i - 1] > SAME);
};
export const inkSpan = (marks: Mark[]): [number, number] | null => {
  const t = inkTimes(marks);
  return t.length ? [t[0], t.at(-1)!] : null;
};
export const undoInk = () => {
  const last = inkMarks.at(-1);
  if (!last) return false;
  if (last.kind === "path" && last.pts.length > 1) {
    last.pts.pop();
    last.ts!.pop();
    last.hits?.pop();
  } else inkMarks.pop();
  keep();
  return true;
};

const path = (g: CanvasRenderingContext2D, pts: [number, number][], w: number, h: number) => {
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x * w, y * h) : g.moveTo(x * w, y * h)));
};
const arrowHead = (
  g: CanvasRenderingContext2D,
  [x0, y0]: number[],
  [x1, y1]: number[],
  size: number,
) => {
  const a = Math.atan2(y1 - y0, x1 - x0);
  g.beginPath();
  g.moveTo(x1, y1);
  g.lineTo(x1 - size * Math.cos(a - 0.45), y1 - size * Math.sin(a - 0.45));
  g.lineTo(x1 - size * Math.cos(a + 0.45), y1 - size * Math.sin(a + 0.45));
  g.closePath();
  g.fill();
  g.stroke();
};
const label = (
  g: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  scale: number,
) => {
  g.font = `600 ${Math.round(11 * scale)}px system-ui,Segoe UI,sans-serif`;
  const tw = g.measureText(text).width,
    pad = 3 * scale,
    hh = 15 * scale;
  g.fillStyle = tone("scrim-strong");
  g.fillRect(x, y - hh / 2, tw + pad * 2, hh);
  g.fillStyle = color;
  g.fillText(text, x + pad, y + 0.5);
};
interface LabelBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
const words = (
  g: CanvasRenderingContext2D,
  text: string,
  [x, y]: [number, number],
  w: number,
  h: number,
  scale: number,
  placed: LabelBox[] = [],
) => {
  g.font = `600 ${Math.round(11 * scale)}px system-ui,Segoe UI,sans-serif`;
  let s = text.replace(/\s+/g, " ").trim();
  const most = Math.min(240 * scale, Math.max(40, w - 8 - 6 * scale));
  if (g.measureText(s).width > most) {
    while (s && g.measureText(`${s}…`).width > most) s = s.slice(0, -1);
    s = `${s.trimEnd()}…`;
  }
  const lw = g.measureText(s).width + 6 * scale;
  const hh = 15 * scale;
  const step = hh + 2 * scale;
  const minCy = hh / 2 + 4;
  const maxCy = Math.max(minCy, h - hh / 2 - 4);
  const left = Math.max(4, Math.min(w - lw - 4, x * w - lw / 2));
  const baseCy = Math.max(minCy, Math.min(maxCy, y * h + (y > 0.88 ? -18 : 18) * scale));
  let cy = baseCy;
  let bestOverlap = Infinity;
  const maxSteps = Math.max(4, Math.ceil((maxCy - minCy) / step));
  const offsets = [0];
  for (let k = 1; k <= maxSteps; k++) offsets.push(k * step, -k * step);
  const seen = new Set<number>();
  for (const offset of offsets) {
    const candidate = Math.round(Math.max(minCy, Math.min(maxCy, baseCy + offset)));
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    const top = candidate - hh / 2;
    let overlap = 0;
    for (const r of placed) {
      const ix = Math.min(left + lw, r.right) - Math.max(left, r.left);
      const iy = Math.min(top + hh, r.bottom) - Math.max(top, r.top);
      if (ix > 0 && iy > 0) overlap += ix * iy;
    }
    if (overlap === 0) {
      cy = candidate;
      break;
    }
    if (overlap < bestOverlap) {
      bestOverlap = overlap;
      cy = candidate;
    }
  }
  placed.push({ left, top: cy - hh / 2, right: left + lw, bottom: cy + hh / 2 });
  label(g, s, left, cy, tone("foreground"), scale);
};
export const drawMark = (
  g: CanvasRenderingContext2D,
  m: Mark,
  now: number,
  w: number,
  h: number,
  color: string,
  scale = 1,
  alpha = 1,
) => {
  g.save();
  g.lineCap = g.lineJoin = "round";
  g.textBaseline = "middle";
  const here = m.kind !== "path" && Math.abs(m.t - now) <= SAME;
  g.globalAlpha = alpha * (here || m.kind === "path" ? 1 : 0.4);
  const width = 3 * scale;
  const stroke = (draw: () => void, dashed: boolean) => {
    g.setLineDash(dashed ? [6 * scale, 5 * scale] : []);
    g.strokeStyle = tone("scrim-strong");
    g.lineWidth = width + 2.5 * scale;
    draw();
    g.stroke();
    g.strokeStyle = color;
    g.fillStyle = color;
    g.lineWidth = width;
    draw();
    g.stroke();
  };
  const P = m.pts.map(([x, y]) => [x * w, y * h]);
  if (m.kind === "pen") stroke(() => path(g, m.pts, w, h), !here);
  else if (m.kind === "box")
    stroke(() => {
      g.beginPath();
      g.rect(P[0][0], P[0][1], P[1][0] - P[0][0], P[1][1] - P[0][1]);
    }, !here);
  else if (m.kind === "arrow") {
    stroke(() => path(g, m.pts, w, h), !here);
    g.setLineDash([]);
    g.fillStyle = color;
    g.strokeStyle = color;
    g.lineWidth = width;
    arrowHead(g, P[0], P[1], 14 * scale);
  } else {
    const ts = m.ts!;
    if (P.length > 1) stroke(() => path(g, m.pts, w, h), true);
    P.forEach(([x, y], i) => {
      const on = Math.abs(ts[i] - now) <= SAME;
      g.setLineDash([]);
      g.beginPath();
      g.arc(x, y, (on ? 6 : 4.5) * scale, 0, 7);
      g.fillStyle = on ? color : tone("stage");
      g.fill();
      g.lineWidth = 2 * scale;
      g.strokeStyle = color;
      g.stroke();
      label(
        g,
        `${i + 1} · ${stamp(ts[i]).slice(3)}`,
        x + 9 * scale,
        y - 10 * scale,
        on ? tone("pick") : color,
        scale,
      );
    });
    const k = ts.findIndex((t, i) => i < ts.length - 1 && now > t + SAME && now < ts[i + 1] - SAME);
    if (k >= 0) {
      const u = (now - ts[k]) / (ts[k + 1] - ts[k]),
        x = P[k][0] + (P[k + 1][0] - P[k][0]) * u,
        y = P[k][1] + (P[k + 1][1] - P[k][1]) * u;
      g.beginPath();
      g.arc(x, y, 9 * scale, 0, 7);
      g.lineWidth = 2.5 * scale;
      g.strokeStyle = tone("pick");
      g.stroke();
    }
  }
  if (!here && m.kind !== "path")
    label(g, stamp(m.t).slice(3), P[0][0] + 6 * scale, P[0][1] - 12 * scale, color, scale);
  g.restore();
};

let canvasSize = "";
let inked = false;
export const drawInk = (saved: () => { n: Note; span: [number, number] | null }[]) => {
  const c = S.el?.ink;
  if (!c) return;
  const s = get();
  const compose = noteComposeOf(s);
  const draft = noteDraftOf(s);
  const { rate, compareVideoMode, compareVideo } = s;
  const compareVideoPath = compareVideo.status === "none" ? null : compareVideo.path;
  const source = activeCompareNoteSource();
  const raw = S.tools?.free.on ? [] : saved();
  let here: { n: Note; marks: Mark[]; fade: number }[] | null = null;
  for (const { n, span } of raw) {
    if (!noteMatchesStageSpace(n, compareVideoMode, source)) continue;
    const fade = spanFade(span, S.t, rate);
    if (fade > 0) (here ??= []).push({ n, marks: n.marks as Mark[], fade });
  }
  const showDraftInk =
    inkMarks.length > 0 &&
    (!compose ||
      compose.kind !== "create" ||
      composeMatchesStageSpace(compose, compareVideoMode, compareVideoPath));
  if (!here && !showDraftInk) {
    if (!inked) return;
    inked = false;
  } else inked = true;
  const r = c.getBoundingClientRect(),
    d = devicePixelRatio || 1,
    size = `${r.width}x${r.height}x${d}`;
  if (size !== canvasSize) {
    canvasSize = size;
    c.width = Math.round(r.width * d);
    c.height = Math.round(r.height * d);
  }
  const g = c.getContext("2d")!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, c.width, c.height);
  g.setTransform(d, 0, 0, d, 0, 0);
  const w = r.width,
    h = r.height,
    scale = Math.max(0.75, Math.min(1.4, Math.max(w, h) / 960));
  const placedLabels: LabelBox[] = [];
  if (here) {
    for (const { n, marks, fade } of here) {
      for (const m of marks) drawMark(g, m, S.t, w, h, tone("ink-saved"), scale, fade);
      const labelText = n.text.trim();
      if (!n.pin && labelText) {
        g.globalAlpha = fade;
        words(g, labelText, marks[0].pts[0], w, h, scale, placedLabels);
        g.globalAlpha = 1;
      }
    }
  }
  if (showDraftInk) {
    for (const m of inkMarks) drawMark(g, m, S.t, w, h, tone("ink"), scale);
    if (compose && !compose.pin && draft.trim())
      words(g, draft, inkMarks[0].pts[0], w, h, scale, placedLabels);
  }
};

const pointSegmentDist = (p: [number, number], a: [number, number], b: [number, number]) => {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
};
const rdpSimplify = (pts: [number, number][], eps: number): [number, number][] => {
  if (pts.length <= 2) return pts.slice();
  const a = pts[0],
    b = pts[pts.length - 1];
  let best = -1,
    maxD = -1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointSegmentDist(pts[i], a, b);
    if (d > maxD) {
      maxD = d;
      best = i;
    }
  }
  if (maxD <= eps || best < 0) return [a, b];
  const left = rdpSimplify(pts.slice(0, best + 1), eps);
  const right = rdpSimplify(pts.slice(best), eps);
  return [...left.slice(0, -1), ...right];
};
export const simplifyPenPoints = (
  pts: [number, number][],
  epsilon = 0.015,
  maxPts = 6,
): [number, number][] => {
  if (pts.length <= 2) return pts.slice();
  const out = rdpSimplify(pts, epsilon);
  const cap = Math.max(2, maxPts);
  while (out.length > cap) {
    let drop = 1,
      minD = Infinity;
    for (let i = 1; i < out.length - 1; i++) {
      const d = pointSegmentDist(out[i], out[i - 1], out[i + 1]);
      if (d < minD) {
        minD = d;
        drop = i;
      }
    }
    out.splice(drop, 1);
  }
  return out;
};
type MarkWithKeyPts = Mark & { keyPts?: [number, number][] };
export const markHits = (
  m: MarkWithKeyPts,
  ray: {
    look: (x: number, y: number) => Hit | null | undefined;
    plane?: (x: number, y: number, planeY: number) => [number, number, number] | null;
  },
) => {
  const [p, q] = [m.pts[0], m.pts.at(-1)!];
  if (m.kind === "pen") {
    const keyPts = simplifyPenPoints(m.pts);
    m.keyPts = keyPts;
    m.hits = keyPts.map((pt) => ray.look(pt[0], pt[1]) ?? { what: "empty space" });
    return;
  }
  if (m.kind === "box") {
    const minX = Math.min(p[0], q[0]),
      maxX = Math.max(p[0], q[0]),
      minY = Math.min(p[1], q[1]),
      maxY = Math.max(p[1], q[1]);
    const center = ray.look((minX + maxX) / 2, (minY + maxY) / 2) ?? { what: "empty space" };
    const planeY = Number.isFinite(center.world?.[1]) ? center.world![1] : 0;
    const planeFn = ray.plane ?? lookOnPlane;
    const corner = (x: number, y: number): Hit => {
      const hit = ray.look(x, y);
      if (hit?.world) return hit;
      const world = planeFn(x, y, planeY);
      return world ? { what: hit?.what || "empty space", world } : (hit ?? { what: "empty space" });
    };
    m.hits = [
      center,
      corner(minX, minY),
      corner(maxX, minY),
      corner(maxX, maxY),
      corner(minX, maxY),
    ];
    return;
  }
  m.hits = [ray.look(...p) ?? { what: "empty space" }, ray.look(...q) ?? { what: "empty space" }];
};
let hooks: {
  look: (x: number, y: number) => Hit;
  plane?: (x: number, y: number, planeY: number) => [number, number, number] | null;
  begin: (origin?: ComposeOrigin, anchor?: StageAnchor) => void;
  pause: () => void;
} = {
  look: () => ({ what: "" }),
  plane: lookOnPlane,
  begin: () => {},
  pause: () => {},
};
type LiveStroke = {
  mark: Mark;
  smart: boolean;
  compareVideoMode: boolean;
  compareVideoPath: string | null;
};
let live: LiveStroke | null = null;
const setLiveStroke = (next: LiveStroke | null) => {
  live = next;
  const drawing = next !== null;
  if (get().inkDrawing !== drawing) set({ inkDrawing: drawing });
};
const pointerOrigin = (e: PointerEvent): ComposeOrigin => ({
  left: e.clientX,
  top: e.clientY,
  width: 0,
  height: 0,
});

const at = (e: PointerEvent): [number, number] => {
  const [x, y] = picturePoint(e, S.el.ink);
  return [+Math.min(1, Math.max(0, x)).toFixed(4), +Math.min(1, Math.max(0, y)).toFixed(4)];
};
const canDrawInCurrentSpace = () => {
  const s = get();
  const { compareVideoMode, compareVideo } = s;
  const compose = noteComposeOf(s);
  const draft = noteDraftOf(s);
  const refs = noteRefsOf(s);
  const compareVideoPath = compareVideo.status === "none" ? null : compareVideo.path;
  if (noteSavingOf(s)) return false;
  if (compareVideoMode && (!activeCompareVideo() || compareVideo.status === "error")) return false;
  if (!checkCompareFeedbackRange()) return false;
  if (compose?.kind === "edit") {
    ui.focusNote();
    say("Save or cancel the note edit before drawing", 3000);
    return false;
  }
  if (
    compose?.kind === "create" &&
    !composeMatchesStageSpace(compose, compareVideoMode, compareVideoPath) &&
    (compose.pin || isComposeDirty(compose, draft, inkMarks.length > 0 || refs.length > 0))
  ) {
    say("Finish or close your open note from the other view before drawing here", 4000);
    return false;
  }
  return true;
};
const startStroke = (
  kind: "pen" | "arrow" | "box",
  p: [number, number],
  smart = false,
  origin?: ComposeOrigin,
) => {
  if (!canDrawInCurrentSpace()) return;
  hooks.pause();
  const { compareVideoMode, compareVideo } = get();
  const compareVideoPath = compareVideo.status === "none" ? null : compareVideo.path;
  const mark: Mark = { kind, t: +S.t.toFixed(3), pts: kind === "pen" ? [p] : [p, p] };
  hooks.begin(origin, { x: p[0], y: p[1] });
  setLiveStroke({ mark, smart, compareVideoMode, compareVideoPath });
  inkMarks.push(mark);
  S.dirty = true;
};
const moveStroke = (e: PointerEvent) => {
  if (!live) return;
  const { mark } = live,
    p = at(e);
  if (mark.kind === "pen") {
    const [x, y] = mark.pts.at(-1)!,
      r = S.el.ink.getBoundingClientRect();
    if (Math.hypot((p[0] - x) * r.width, (p[1] - y) * r.height) >= 2) mark.pts.push(p);
  } else mark.pts[1] = p;
  S.dirty = true;
};
const NAMES = { pen: "Pen stroke", arrow: "Arrow", box: "Box" } as const;
const endStroke = () => {
  const active = live;
  setLiveStroke(null);
  if (!active) return;
  const { mark: m, smart } = active;
  const now = get();
  const nowPath = now.compareVideo.status === "none" ? null : now.compareVideo.path;
  const spaceChanged =
    now.compareVideoMode !== active.compareVideoMode ||
    (active.compareVideoMode && nowPath !== active.compareVideoPath);
  const r = S.el.ink.getBoundingClientRect(),
    [a, b] = [m.pts[0], m.pts.at(-1)!];
  const big =
    !spaceChanged &&
    (Math.hypot((b[0] - a[0]) * r.width, (b[1] - a[1]) * r.height) >= 8 ||
      (m.kind === "pen" && m.pts.length > 3));
  if (!big) {
    inkMarks.pop();
    S.dirty = true;
    inkHooks.cancelEmpty();
    return;
  }
  const xs = m.pts.map((pt) => pt[0]),
    ys = m.pts.map((pt) => pt[1]);
  if (smart) {
    const kind = shapeOf(m.pts.map(([x, y]) => [x * r.width, y * r.height]));
    if (kind === "arrow") m.pts = [a, b];
    if (kind === "box")
      m.pts = [
        [Math.min(...xs), Math.min(...ys)],
        [Math.max(...xs), Math.max(...ys)],
      ];
    m.kind = kind;
    say(`${NAMES[kind]} · Ctrl+Z takes it back`, 2500);
  }
  markHits(m, { look: hooks.look, plane: hooks.plane ?? lookOnPlane });
  keep();
  inkHooks.anchor({
    x: +Math.max(...xs).toFixed(4),
    y: +((Math.min(...ys) + Math.max(...ys)) / 2).toFixed(4),
  });
};
const dropStroke = () => {
  const active = live;
  setLiveStroke(null);
  if (active) {
    inkMarks.pop();
    S.dirty = true;
    inkHooks.cancelEmpty();
  }
};
export const sketch = {
  start: (e: PointerEvent, from: PointerEvent) => {
    startStroke("pen", at(from), true, pointerOrigin(from));
    moveStroke(e);
  },
  move: moveStroke,
  end: endStroke,
  drop: dropStroke,
  on: () => !!live?.smart,
};
type PathPressSpace = { compareVideoMode: boolean; compareVideoPath: string | null };
type AttachedInkState =
  | { kind: "idle" }
  | { kind: "pass"; pointerId: number }
  | { kind: "path"; gesture: Extract<InkGesture, { kind: "path_press" }>; space: PathPressSpace }
  | { kind: "drawing"; gesture: Exclude<InkGesture, { kind: "idle" | "path_press" }> };

const inkGestureOf = (state: AttachedInkState): InkGesture =>
  state.kind === "path" || state.kind === "drawing" ? state.gesture : IDLE_INK_GESTURE;

export const attachInk = (opts: typeof hooks) => {
  const c = S.el.ink;
  hooks = opts;
  let state: AttachedInkState = { kind: "idle" };
  const forwardToCanvas = (e: PointerEvent) => {
    try {
      S.el.canvas?.dispatchEvent(new PointerEvent(e.type, e));
    } catch {}
  };
  resetActiveInk = () => {
    const res = stepInk(inkGestureOf(state), { type: "reset" });
    state = { kind: "idle" };
    if (res.effect === "drop") dropStroke();
  };
  c.addEventListener("contextmenu", (e) => e.preventDefault());
  c.addEventListener("pointerdown", (e) => {
    const tool = get().ink;
    const prevGesture = inkGestureOf(state);
    const res = stepInk(prevGesture, {
      type: "down",
      id: e.pointerId,
      button: e.button,
      pointerType: e.pointerType,
      drawOnLeft: get().compareVideoMode,
      tool,
      x: e.clientX,
      y: e.clientY,
    });
    if (res.gesture === prevGesture) {
      if (state.kind === "idle" && e.pointerType === "mouse" && e.button !== 2) {
        state = { kind: "pass", pointerId: e.pointerId };
        forwardToCanvas(e);
      }
      return;
    }
    if (!canDrawInCurrentSpace()) return;
    e.preventDefault();
    try {
      c.setPointerCapture(e.pointerId);
    } catch {}
    if (res.gesture.kind === "path_press") {
      const p = at(e);
      hooks.pause();
      hooks.begin(pointerOrigin(e), { x: p[0], y: p[1] });
      const { compareVideoMode, compareVideo } = get();
      state = {
        kind: "path",
        gesture: res.gesture,
        space: {
          compareVideoMode,
          compareVideoPath: compareVideo.status === "none" ? null : compareVideo.path,
        },
      };
    } else if (res.gesture.kind !== "idle") {
      state = { kind: "drawing", gesture: res.gesture };
      if (res.effect === "start_stroke" && tool && tool !== "path")
        startStroke(tool, at(e), false, pointerOrigin(e));
    }
  });
  c.addEventListener("pointermove", (e) => {
    if (state.kind === "pass") {
      if (e.pointerId === state.pointerId) forwardToCanvas(e);
      return;
    }
    if (state.kind === "idle") return;
    const res = stepInk(state.gesture, { type: "move", id: e.pointerId, x: e.clientX, y: e.clientY });
    if (res.gesture.kind === "idle") {
      state = { kind: "idle" };
    } else if (res.gesture.kind === "path_press" && state.kind === "path") {
      state = { kind: "path", gesture: res.gesture, space: state.space };
    } else if (res.gesture.kind !== "path_press") {
      state = { kind: "drawing", gesture: res.gesture };
    }
    if (res.effect === "move_stroke") moveStroke(e);
  });
  const up = (e: PointerEvent) => {
    if (state.kind === "pass") {
      if (e.pointerId === state.pointerId) {
        state = { kind: "idle" };
        forwardToCanvas(e);
      }
      return;
    }
    if (state.kind === "idle") return;
    const startedSpace = state.kind === "path" ? state.space : null;
    const res = stepInk(state.gesture, {
      type: "up",
      id: e.pointerId,
      buttons: e.buttons,
      tool: get().ink,
    });
    if (res.gesture.kind === "idle") {
      state = { kind: "idle" };
    } else if (res.gesture.kind === "path_press" && startedSpace) {
      state = { kind: "path", gesture: res.gesture, space: startedSpace };
    } else if (res.gesture.kind !== "path_press") {
      state = { kind: "drawing", gesture: res.gesture };
    }
    if (res.effect === "end_stroke") {
      endStroke();
      return;
    }
    if (res.effect === "commit_path") {
      const now = get();
      const nowPath = now.compareVideo.status === "none" ? null : now.compareVideo.path;
      const spaceChanged =
        startedSpace !== null &&
        (now.compareVideoMode !== startedSpace.compareVideoMode ||
          (startedSpace.compareVideoMode && nowPath !== startedSpace.compareVideoPath));
      if (spaceChanged || !canDrawInCurrentSpace()) {
        inkHooks.cancelEmpty();
        return;
      }
      const p = at(e);
      let m = inkMarks.find((x) => x.kind === "path");
      if (!m) {
        m = { kind: "path", t: +S.t.toFixed(3), pts: [], ts: [], hits: [] };
        inkMarks.push(m);
      }
      const hit = hooks.look(...p),
        same = m.ts!.findIndex((t) => Math.abs(t - S.t) <= SAME);
      if (same >= 0) {
        m.pts[same] = p;
        m.hits![same] = hit;
      } else {
        const i = m.ts!.findIndex((t) => t > S.t),
          k = i < 0 ? m.ts!.length : i;
        m.pts.splice(k, 0, p);
        m.ts!.splice(k, 0, +S.t.toFixed(3));
        m.hits!.splice(k, 0, hit);
      }
      m.t = m.ts![0];
      keep();
      inkHooks.anchor({ x: p[0], y: p[1] });
      say(
        m.pts.length === 1
          ? "Point 1. Now jump to another second and click the next point"
          : `Point ${m.pts.length} at ${stamp(S.t)}`,
        4000,
      );
    }
  };
  const cancel = (e: PointerEvent) => {
    if (state.kind === "pass") {
      if (e.pointerId === state.pointerId) {
        state = { kind: "idle" };
        forwardToCanvas(e);
      }
      return;
    }
    if (state.kind === "idle") return;
    const res = stepInk(state.gesture, { type: "cancel", id: e.pointerId });
    if (res.gesture.kind === "idle") state = { kind: "idle" };
    if (res.effect === "drop") dropStroke();
  };
  const dropCapture = (e: PointerEvent) => {
    if (state.kind !== "path" && state.kind !== "drawing") return;
    const res = stepInk(state.gesture, { type: "cancel", id: e.pointerId });
    if (res.gesture.kind === "idle") state = { kind: "idle" };
    if (res.effect === "drop") dropStroke();
  };
  const clearPassOnWindow = (e: PointerEvent) => {
    if (state.kind === "pass" && e.pointerId === state.pointerId) state = { kind: "idle" };
  };
  c.addEventListener("pointerup", up);
  c.addEventListener("pointercancel", cancel);
  c.addEventListener("lostpointercapture", dropCapture);
  addEventListener("pointerup", clearPassOnWindow);
  addEventListener("pointercancel", clearPassOnWindow);
  addEventListener("blur", () => {
    const res = stepInk(inkGestureOf(state), { type: "blur" });
    state = { kind: "idle" };
    if (res.effect === "drop") dropStroke();
  });
};

export const inkWords = (marks: Mark[]) =>
  marks
    .map((m) => {
      const what = (h?: Hit) => h?.what ?? "?";
      if (m.kind === "path")
        return `path ${m.ts!.map((t, i) => `${stamp(t)} ${what(m.hits?.[i])}`).join(" → ")}`;
      const name = { pen: "pen stroke", arrow: "arrow", box: "box" }[m.kind];
      return `${name} ${stamp(m.t)}: ${m.kind === "arrow" ? `${what(m.hits?.[0])} → ${what(m.hits?.[1])}` : m.kind === "box" ? what(m.hits?.[0]) : `${what(m.hits?.[0])} … ${what(m.hits?.at(-1))}`}`;
    })
    .join("; ");
