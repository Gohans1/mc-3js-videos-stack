import { together } from "../core/doc";
import { SHOTS_OUT as SHOTS } from "../core/filmMeta";
import { S } from "../core/state";
import { get, noSnap, say } from "../core/store";
import { makeSnapper, snappedTo, stamp } from "../core/time";
import { seek } from "../playback/transport";
import { beatTimes } from "../sound/sound";
import { type Along, alongWith, inBox, pickAcross, picked } from "../timeline/across";
import { keyReach, REACH, sized, tone, UI_FONT } from "../timeline/canvas";
import { boxEnd, boxMove, boxStart } from "../timeline/rowbox";
import { snapLine } from "../timeline/snapline";
import {
  beginPlayheadScrub,
  beginTimelineBlockDrag,
  type PlayheadScrub,
  marks,
  onPlayhead,
  playheadDragHit,
  timeAt,
  timelineWheel,
  view,
} from "../timeline/timeline";
import { isElementShown, onShownResize } from "../timeline/visible";
import {
  editKeys,
  HEAD_H,
  hold,
  isPicked,
  keyOf,
  keysOf,
  lines,
  linesHeight,
  litRow,
  nameOf,
  pickKeys,
  previewFrom,
  restore,
  room,
  ROW_H,
  rowsOf,
  same,
  sameKey,
  snapshot,
} from "./keys";
import { type KeyRef } from "./slice";

const R = 4.5;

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

type Spot = { refs: KeyRef[]; x: number; y: number; height: number };
let spots: Spot[] = [];

const diamond = (g: CanvasRenderingContext2D, x: number, y: number, r: number) => {
  g.beginPath();
  g.moveTo(x, y - r);
  g.lineTo(x + r, y);
  g.lineTo(x, y + r);
  g.lineTo(x - r, y);
  g.closePath();
};

export const drawKeyRows = () => {
  const c = S.el?.keyrows;
  if (!c || !get().keyFiles?.length || !isElementShown(c)) return;
  const height = linesHeight();
  if (c.style.height !== `${height}px`) c.style.height = `${height}px`;
  const { g, w, h } = sized(c);
  if (!c.width) return;
  const { a, v } = view(),
    X = (s: number) => ((s - a) / v) * w;
  g.fillStyle = tone("track");
  g.fillRect(0, 0, w, h);
  g.font = `12px ${UI_FONT}`;
  g.textBaseline = "middle";
  spots = [];
  const lit = litRow();
  for (const l of lines()) {
    if (l.kind === "file") {
      g.fillStyle = tone("card");
      g.fillRect(0, l.y, w, HEAD_H);
      const y = l.y + HEAD_H / 2,
        columns = new Map<number, KeyRef[]>();
      for (const r of rowsOf(l.f))
        keysOf(r.f, r.path).forEach((k, i) => {
          const refs = columns.get(k.t) ?? [];
          refs.push({ f: r.f, path: r.path, i });
          columns.set(k.t, refs);
        });
      for (const [t, refs] of columns) {
        const x = X(t);
        if (x < -REACH || x > w + REACH) continue;
        spots.push({ refs, x, y, height: HEAD_H });
        diamond(g, x, y, R - 1);
        g.fillStyle = tone(refs.some(isPicked) ? "foreground" : "muted-foreground");
        g.fill();
        if (refs.every(isPicked)) {
          diamond(g, x, y, R + 2);
          g.strokeStyle = tone("pick");
          g.lineWidth = 2;
          g.stroke();
        }
      }
      continue;
    }
    if (l.row.id === lit) {
      g.fillStyle = tone("tint");
      g.fillRect(0, l.y, w, ROW_H);
    }
    const ks = keysOf(l.row.f, l.row.path),
      y = l.y + ROW_H / 2;
    for (let i = 1; i < ks.length; i++) {
      const x0 = X(ks[i - 1].t),
        x1 = X(ks[i].t);
      if (x1 < 0 || x0 > w || x1 - x0 < 1) continue;
      if (same(ks[i - 1], ks[i])) {
        const sx0 = Math.max(0, x0),
          sx1 = Math.min(w, x1);
        g.strokeStyle = tone("key-hold");
        g.lineWidth = 1;
        g.setLineDash([2, 2]);
        g.beginPath();
        g.moveTo(sx0, y + 0.5);
        g.lineTo(sx1, y + 0.5);
        g.stroke();
        g.setLineDash([]);
      } else {
        g.fillStyle = tone("muted-foreground");
        g.fillRect(Math.max(0, x0), y, Math.min(w, x1) - Math.max(0, x0), 1);
      }
    }
    ks.forEach((k, i) => {
      const x = X(k.t);
      if (x < -60 || x > w + REACH) return;
      const ref = { f: l.row.f, path: l.row.path, i };
      spots.push({ refs: [ref], x, y, height: ROW_H });
      const name = nameOf(k),
        room = (i + 1 < ks.length ? X(ks[i + 1].t) : w) - x - 10;
      if (name && room > 24) {
        g.save();
        g.beginPath();
        g.rect(x + 7, l.y, room, ROW_H);
        g.clip();
        g.fillStyle = l.row.id === lit ? tone("tint") : tone("track");
        g.fillRect(x + 6, y - 7, Math.min(room, g.measureText(name).width + 4), 14);
        g.fillStyle = tone("label");
        g.fillText(name, x + 8, y);
        g.restore();
      }
      diamond(g, x, y, R);
      g.fillStyle = tone("foreground");
      g.fill();
      if (isPicked(ref)) {
        diamond(g, x, y, R + 3);
        g.strokeStyle = tone("pick");
        g.lineWidth = 2;
        g.stroke();
      }
    });
  }
  g.fillStyle = tone("grid");
  for (const s of SHOTS) if (s.t > a && s.t < a + v) g.fillRect(X(s.t), 0, 1, h);
};

const snapPoints = () => [
  S.t,
  ...beatTimes(),
  ...SHOTS.map((s) => s.t),
  ...S.voiceOut.flatMap((l) => l.words.map((w) => w.s)),
];
const spotAt = (x: number, y: number, touch: boolean) => {
  const reach = keyReach(touch);
  let best: Spot | null = null,
    d = reach;
  for (const s of spots) {
    if (Math.abs(s.y - y) >= s.height / 2) continue;
    const e = Math.abs(s.x - x);
    if (e <= d) {
      d = e;
      best = s;
    }
  }
  return best;
};
export const keyAtPointer = (e: { clientX: number; clientY: number }): KeyRef[] => {
  const c = S.el?.keyrows;
  if (!c) return [];
  const r = c.getBoundingClientRect();
  return spotAt(e.clientX - r.left, e.clientY - r.top, false)?.refs ?? [];
};
const keysInBox = (b: { x0: number; x1: number; y0: number; y1: number }) => {
  const r = S.el.keyrows.getBoundingClientRect();
  if (!r.height) return [];
  const refs = spots
    .filter(
      (s) =>
        r.left + s.x >= b.x0 - R &&
        r.left + s.x <= b.x1 + R &&
        r.top + s.y >= b.y0 - R &&
        r.top + s.y <= b.y1 + R,
    )
    .flatMap((s) => s.refs);
  return refs.filter((ref, i) => refs.findIndex((other) => sameKey(ref, other)) === i);
};

export const attachKeyRows = () => {
  const c = S.el.keyrows;
  marks.keys = drawKeyRows;
  inBox.keys = keysInBox;
  const local = (e: PointerEvent) => {
    const r = c.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width };
  };
  type KeyRowsGesture =
    | { kind: "idle" }
    | PlayheadScrub
    | { kind: "box"; add: boolean }
    | {
        kind: "drag";
        ref: KeyRef;
        column: KeyRef[];
        group: KeyRef[];
        bounds: [number, number];
        along: Along | null;
        x: number;
        t: number;
        snap: string[];
        pts: number[];
        lastD: number | null;
        scroll: ReturnType<typeof beginTimelineBlockDrag>;
        moved: boolean;
        alone: boolean;
        magnet: ReturnType<typeof makeSnapper>;
      };
  let gesture: KeyRowsGesture = { kind: "idle" };
  let dragFrame = 0;
  let pendingDragEvent: PointerEvent | null = null;
  const cancelDragFrame = () => {
    if (dragFrame) cancelAnimationFrame(dragFrame);
    dragFrame = 0;
    pendingDragEvent = null;
  };

  c.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const { x, y, w } = local(e),
      touch = e.pointerType === "touch",
      add = e.shiftKey || e.ctrlKey || e.metaKey;
    const s = spotAt(x, y, touch);
    if (get().blade) {
      say("Use Split on sound clips and shots. Press V to select keyframes again");
      return;
    }
    c.setPointerCapture(e.pointerId);
    if (!s) {
      const grab = playheadDragHit(x, w, touch, add);
      if (touch || grab) {
        if (!grab) {
          pickKeys([]);
          if (w) seek(timeAt(x, w));
        }
        gesture = beginPlayheadScrub();
      } else {
        gesture = { kind: "box", add };
        boxStart(e, add);
      }
      return;
    }
    if (add) {
      const p = picked(),
        rest = p.keys.filter((q) => !s.refs.some((ref) => sameKey(q, ref)));
      pickAcross({ ...p, keys: s.refs.every(isPicked) ? rest : [...rest, ...s.refs] });
      return;
    }
    const was = s.refs.every(isPicked),
      ref = s.refs[0];
    if (!was) pickKeys(s.refs);
    const along = was ? alongWith("keys") : null;
    const group = get().keyPicks;
    gesture = {
      kind: "drag",
      ref,
      column: s.refs,
      group,
      bounds: room(group),
      along,
      x,
      t: keyOf(ref).t,
      snap: snapshot(),
      pts: snapPoints(),
      lastD: null,
      scroll: beginTimelineBlockDrag(x, w, (pointer) => {
        const next = pendingDragEvent ?? pointer;
        cancelDragFrame();
        move(next);
      }),
      moved: false,
      alone: was && (group.length > s.refs.length || !!along),
      magnet: makeSnapper(),
    };
  });
  const move = (e: PointerEvent) => {
    const { x, y, w } = local(e),
      { v } = view(),
      perPx = v / w;
    if (gesture.kind === "scrub") {
      gesture.move(x, w);
      return;
    }
    if (gesture.kind === "box") {
      boxMove(e);
      return;
    }
    if (gesture.kind !== "drag") {
      if (get().blade) {
        c.style.cursor = spotAt(x, y, false) ? "not-allowed" : "default";
        return;
      }
      c.style.cursor = !spotAt(x, y, false) && onPlayhead(x, w, false) ? "ew-resize" : "default";
      return;
    }
    const drag = gesture;
    if (!drag.moved && Math.abs(x - drag.x) < 3) return;
    if (!drag.moved) hold(true);
    drag.moved = true;
    c.style.cursor = "default";
    const { along } = drag,
      [lo, hi] = drag.bounds,
      snap = drag.magnet(drag.t + drag.scroll.move(e, x, w), [0], drag.pts, perPx, noSnap(e), true),
      want = snap.time - drag.t;
    const d = Math.max(lo, along?.room[0] ?? lo, Math.min(hi, along?.room[1] ?? hi, want));
    if (drag.lastD !== d) {
      drag.lastD = d;
      previewFrom(drag.snap, drag.group, (r, ks) => {
        ks[r.i].t = Math.round((ks[r.i].t + d) * 1000) / 1000;
      });
      along?.preview(d);
    }
    snapLine(snap.target === null ? null : snappedTo([drag.t + d], [snap.target]));
    const others = drag.group.length - 1 + (along?.count ?? 0),
      many = others ? ` + ${others} more` : "";
    sayDragStatus(
      `${drag.ref.path.join(".")}${many}: ${stamp(drag.t)} → ${stamp(drag.t + d)}${d !== want ? " (stopped by its neighbour)" : noSnap(e) ? "" : " (Shift: no snapping)"}`,
    );
  };
  const queueDrag = (e: PointerEvent) => {
    if (gesture.kind !== "drag") return;
    pendingDragEvent = e;
    if (dragFrame) return;
    dragFrame = requestAnimationFrame(() => {
      dragFrame = 0;
      const next = pendingDragEvent;
      pendingDragEvent = null;
      if (next && gesture.kind === "drag") move(next);
    });
  };
  c.addEventListener("pointermove", (e) => {
    if (gesture.kind === "drag") queueDrag(e);
    else move(e);
  });
  const up = (e: PointerEvent) => {
    const hadPending = dragFrame !== 0;
    cancelDragFrame();
    if (gesture.kind === "drag" && e.type === "pointerup" && (hadPending || gesture.moved)) move(e);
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
    const { snap, moved, alone, ref, column, group, along, t: was } = active;
    c.style.cursor = "";
    if (!moved) {
      if (e.type === "pointerup") {
        if (alone) pickKeys(column);
        seek(keyOf(ref).t);
      }
      return;
    }
    const after = group.map((r) => keyOf(r).t),
      d = Math.round((keyOf(ref).t - was) * 1000) / 1000;
    restore(snap);
    hold(false);
    along?.restore();
    if (e.type !== "pointerup" || d === 0) return;
    together(() => {
      editKeys(group, (r, ks) => {
        ks[r.i].t = after[group.findIndex((g) => sameKey(g, r))];
      });
      along?.commit(d);
    });
  };
  c.addEventListener("pointerup", up);
  c.addEventListener("pointercancel", up);
  c.addEventListener("lostpointercapture", up);
  c.addEventListener("wheel", timelineWheel, { passive: false });
  onShownResize(c, drawKeyRows);
};
