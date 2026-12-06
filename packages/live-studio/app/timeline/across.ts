import { timing, timingClock } from "../../src/timing-state.mjs";
import { freezeRange } from "../../src/timing.mjs";
import * as cam from "../camera/cam";
import * as layers from "../camera/layers";
import { together } from "../core/doc";
import { transitionSelection } from "../core/selection";
import { S } from "../core/state";
import { get, say, set } from "../core/store";
import { FPS, r3 } from "../core/time";
import * as keys from "../keys/keys";
import { type KeyRef } from "../keys/slice";
import { seekExact } from "../playback/transport";
import { type ClipRef } from "../sound/slice";
import * as sound from "../sound/sound";
import { same, shiftRoom } from "../sound/tracks";
import * as text from "../text/text";
import { boxPick, type ClientRect } from "./rowbox";
import { keepNudgeView } from "./timeline";
import { relocateFreeze } from "./timing";

export interface Across {
  layers: string[];
  text: number[];
  shots: number[];
  cam: number[];
  keys: KeyRef[];
  clips: ClipRef[];
}
export type Kind = Exclude<keyof Across, "shots">;
const KINDS: readonly Kind[] = ["layers", "text", "cam", "keys", "clips"];
export const NONE: Across = { layers: [], text: [], shots: [], cam: [], keys: [], clips: [] };

export const picked = (): Across => {
  const s = get();
  return {
    layers: s.layerPicks,
    text: s.textPicks,
    shots: s.shotPicks.length ? s.shotPicks : s.shotPick !== null ? [s.shotPick] : [],
    cam: s.camPicks.length ? s.camPicks : s.camKey !== null ? [s.camKey] : [],
    keys: s.keyPicks,
    clips: s.clips,
  };
};
export const count = (p: Across) =>
  p.layers.length +
  p.text.length +
  (p.shots.length || p.cam.length) +
  p.keys.length +
  p.clips.length;

export const pickAcross = (p: Across) => {
  const c = [...new Set(p.cam)].filter((i) => !!cam.keys[i]).sort((a, b) => a - b),
    shots = [...new Set(p.shots)].sort((a, b) => a - b);
  const others = (["layers", "text", "keys", "clips"] as const).filter((k) => p[k].length > 0);
  if (others.length === 0) {
    if (!c.length && !shots.length) set(transitionSelection({ kind: "none" }, get().side));
    else if (!c.length && shots.length === 1)
      set(transitionSelection({ kind: "shot", index: shots[0] }, get().side));
    else cam.pickCamKeys(c, shots);
  } else if (others.length === 1 && !c.length && !shots.length) {
    if (p.layers.length) layers.pickLayers(p.layers);
    else if (p.clips.length) sound.setClips(p.clips);
    else if (p.keys.length) keys.pickKeys(p.keys);
    else text.pickText(p.text);
  } else {
    set(
      transitionSelection(
        {
          kind: "across",
          layers: p.layers,
          text: p.text,
          shots,
          cam: c,
          keys: p.keys,
          clips: p.clips,
        },
        get().side,
      ),
    );
  }
  S.dirty = true;
};

export const inBox: { [K in keyof Across]: (r: ClientRect) => Across[K] } = {
  layers: () => [],
  text: () => [],
  shots: () => [],
  cam: () => [],
  keys: () => [],
  clips: () => [],
};
export const attachAcross = () => {
  boxPick.picked = picked;
  boxPick.pick = (r, base) => {
    const b = base as Across,
      gs = inBox.layers(r),
      ts = inBox.text(r),
      ss = inBox.shots(r),
      cs = inBox.cam(r),
      ks = inBox.keys(r),
      ls = inBox.clips(r);
    pickAcross({
      layers: [...b.layers.filter((id) => !gs.includes(id)), ...gs],
      text: [...b.text.filter((i) => !ts.includes(i)), ...ts],
      shots: [...b.shots.filter((i) => !ss.includes(i)), ...ss],
      cam: [...b.cam.filter((k) => !cs.includes(k)), ...cs],
      keys: [...b.keys.filter((p) => !ks.some((q) => keys.sameKey(p, q))), ...ks],
      clips: [...b.clips.filter((p) => !ls.some((q) => same(p, q))), ...ls],
    });
  };
  boxPick.none = () => NONE;
  boxPick.clear = () => {
    set(transitionSelection({ kind: "none" }, get().side));
    S.dirty = true;
  };
  boxPick.done = () => {
    const p = picked(),
      n = count(p);
    if (n > 1)
      say(
        `${n} selected${p.shots.length ? ` (${p.shots.length} shots)` : ". Drag one to move them all"}`,
      );
  };
};

interface Mover {
  room: [number, number];
  snap: unknown;
  restore: (s: unknown) => void;
  preview: (d: number) => void;
  commit: (d: number) => void;
}
const shiftKeys = (d: number) => (r: KeyRef, ks: keys.Key[]) => {
  ks[r.i].t = r3(ks[r.i].t + d);
};
const shiftClips = (refs: ClipRef[], d: number) => (l: sound.Lanes) => {
  for (const r of refs) {
    const e = l[r.list][r.i] as { from?: number; to?: number; at?: number };
    if (r.list === "beds") {
      e.from = r3(e.from! + d);
      e.to = r3(e.to! + d);
    } else e.at = r3(e.at! + d);
  }
};
const MOVERS: { [K in Kind]: (refs: Across[K]) => Mover } = {
  layers: (ids) => ({
    room: layers.layerRoom(ids),
    snap: layers.layersDoc.snapshot(),
    restore: (s) => layers.layersDoc.restore(s as string),
    preview: (d) => layers.layersDoc.preview(layers.shiftLayers(ids, d)),
    commit: (d) => layers.layersDoc.edit(layers.shiftLayers(ids, d)),
  }),
  text: (is) => ({
    room: text.room(is),
    snap: text.snapshot(),
    restore: (s) => text.restore(s as string),
    preview: (d) => text.preview(text.shiftItems(is, d)),
    commit: (d) => text.edit(text.shiftItems(is, d)),
  }),
  cam: (is) => ({
    room: cam.groupRoom(is),
    snap: cam.snapshot(),
    restore: (s) => cam.restore(s as string),
    preview: (d) => cam.shiftCamKeys(is, d, cam.preview),
    commit: (d) => cam.shiftCamKeys(is, d),
  }),
  keys: (refs) => ({
    room: keys.room(refs),
    snap: keys.snapshot(),
    restore: (s) => keys.restore(s as string[]),
    preview: (d) => keys.preview(refs, shiftKeys(d)),
    commit: (d) => keys.editKeys(refs, shiftKeys(d)),
  }),
  clips: (refs) => {
    const [lo, hi] = shiftRoom(sound.lanes!, refs, sound.span),
      [earliest, latest] = sound.clipMoveLimits(sound.lanes!, refs);
    return {
      room: [Math.max(lo, earliest), Math.min(hi, latest)],
      snap: sound.snapshot(),
      restore: (s) => sound.restore(s as string),
      preview: (d) => sound.preview(shiftClips(refs, d)),
      commit: (d) => sound.edit(shiftClips(refs, d)),
    };
  },
};
export type Along = {
  room: [number, number];
  count: number;
  preview: (d: number) => void;
  restore: () => void;
  commit: (d: number) => void;
};
export const alongWith = (kind?: Kind): Along | null => {
  const raw = picked(),
    p = {
      ...raw,
      layers: raw.layers.filter((id) => !layers.layerLocked(id)),
      text: raw.text.filter((i) => !text.locked(i)),
      cam: raw.cam.filter(cam.movable),
      clips: raw.clips.filter((c) => !!sound.clipOf(c) && !sound.locked(c)),
    };
  const kinds = KINDS.filter((k) => k !== kind && p[k].length);
  const ms = kinds.map((k) =>
    k === "layers"
      ? MOVERS.layers(p.layers)
      : k === "cam"
        ? MOVERS.cam(p.cam)
        : k === "keys"
          ? MOVERS.keys(p.keys)
          : k === "text"
            ? MOVERS.text(p.text)
            : MOVERS.clips(p.clips),
  );
  if (!ms.length) return null;
  const restore = () => ms.forEach((m) => m.restore(m.snap));
  return {
    room: ms.reduce<[number, number]>(
      ([lo, hi], m) => [Math.max(lo, m.room[0]), Math.min(hi, m.room[1])],
      [-Infinity, Infinity],
    ),
    count: kinds.reduce((total, k) => total + p[k].length, 0),
    preview: (d) => {
      restore();
      for (const m of ms) m.preview(d);
    },
    restore,
    commit: (d) => {
      for (const m of ms) m.commit(d);
    },
  };
};

export const nudgeTimelinePicks = (direction: -1 | 1): boolean => {
  const selected = picked();
  const group = alongWith();
  if (group) {
    const [lo, hi] = group.room;
    const delta = Math.max(lo, Math.min(hi, direction / FPS));
    if (delta * direction > 1e-6) {
      keepNudgeView();
      together(() => group.commit(delta));
    }
    return true;
  }
  const index = selected.cam.length === 1 ? selected.cam[0] : undefined;
  if (index !== undefined && cam.rollable(index)) {
    keepNudgeView();
    cam.rollCut(index, cam.keys[index].t + direction / FPS);
    return true;
  }
  if (index !== undefined && cam.retimable(index)) {
    keepNudgeView();
    cam.retime(index, cam.keys[index].t + direction / FPS);
    return true;
  }
  const { freezePick } = get();
  if (freezePick === null) return count(selected) > 0;
  if (!timing.main) {
    const [from] = freezeRange(timing, timingClock, freezePick);
    const next = Math.max(0, from + direction / FPS);
    if (next !== from) {
      const playhead = S.t;
      relocateFreeze(freezePick, next);
      if (S.t !== playhead) seekExact(playhead);
    }
  }
  return true;
};
