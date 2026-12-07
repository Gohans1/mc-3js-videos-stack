import { EDIT } from "film/edit";

import { remapOutputTime } from "../../src/layer-timing.mjs";
import { recordLinkage, timingPlan as plan } from "../../src/linkage.mjs";
import { insertMainFreeze } from "../../src/main-track.mjs";
import { equalJson } from "../../src/merge-edits.mjs";
import type { SpeedCurveValue } from "../../src/speed-curve.mjs";
import {
  cameraTimesAt,
  clockForTimeline,
  layerClock,
  setTiming,
  timing,
  timingClock,
} from "../../src/timing-state.mjs";
import type { Timing } from "../../src/timing.mjs";
import {
  closeTimingGaps,
  deleteFreeze,
  frameAt,
  frameVisible,
  freezeRange,
  freezesOf,
  joinRanges,
  moveFreeze,
  replaceSpeed,
  resizeFreeze,
  speedRange,
  visibleSourceRange,
} from "../../src/timing.mjs";
import { type Velocity, velocityAt, velocityCurve } from "../../src/velocity.mjs";
import { warp } from "../../src/warp.mjs";
import { lightEdit } from "../activity/activity";
import { type ChangeMeta, createDoc } from "../core/doc";
import { shotIndex } from "../core/film";
import { DURATION, SHOTS } from "../core/filmMeta";
import { pruneFreezeSelection, transitionSelection } from "../core/selection";
import { S } from "../core/state";
import { get, say, set, setPref } from "../core/store";
import { refreshTimedDocs } from "../core/timed-doc";
import { seek, setPlaying } from "../playback/transport";
import { scaleSpeedValue } from "./speed-batch";
import { refreshTimes } from "./timeline";

const sameVelocity = (a: ReturnType<typeof velocityAt>, b: ReturnType<typeof velocityAt>) =>
  a === b ||
  (!!a &&
    !!b &&
    a.effect === b.effect &&
    Math.abs(a.amount - b.amount) < 1e-6 &&
    Math.abs(a.phase - b.phase) < 1e-6 &&
    a.beatIndex === b.beatIndex);

let loaded = false;
const changed = (meta?: ChangeMeta) => {
  const isPreview = Boolean(meta?.preview);
  const external = Boolean(meta?.external);
  const before = timingClock,
    beforeLayer = layerClock,
    beforeAdj = clockForTimeline("adjustment"),
    beforeLights = clockForTimeline("lights"),
    beforeOpenFilm = clockForTimeline("openfilm"),
    was = S.t,
    wasPlaying = S.playing,
    prevSceneDirty = S.sceneDirty;
  const keepFrame = loaded;
  const canSkipScene =
    isPreview && keepFrame && !wasPlaying && !prevSceneDirty && !get().preview.motionBlur;
  const beforeCam = canSkipScene ? cameraTimesAt(was) : null;
  const beforeShot = canSkipScene ? shotIndex(was) : -1;
  const beforeVisible = canSkipScene ? frameVisible(before, was) : false;
  const beforeLayerVisible = canSkipScene ? frameVisible(beforeLayer, was) : false;
  const beforeAdjVisible = canSkipScene ? frameVisible(beforeAdj, was) : false;
  const beforeLightsVisible = canSkipScene ? frameVisible(beforeLights, was) : false;
  const beforeOpenFilmVisible = canSkipScene ? frameVisible(beforeOpenFilm, was) : false;
  const beforeLayers = canSkipScene ? beforeLayer.sourceAt(was) : 0;
  const beforeAdjTime = canSkipScene ? beforeAdj.sourceAt(was) : 0;
  const beforeLightsTime = canSkipScene ? frameAt(beforeLights, was) : 0;
  const beforeOpenFilmTime = canSkipScene ? beforeOpenFilm.sourceAt(was) : 0;
  const beforeVel = canSkipScene && beforeCam ? velocityAt(timing.velocity, beforeCam.world) : null;
  loaded = true;
  if (!external && wasPlaying) setPlaying(false);
  setTiming(timingDoc.data ?? {});
  refreshTimes(isPreview, !canSkipScene);
  refreshTimedDocs(isPreview);
  const state = get();
  set({
    timingRev: state.timingRev + 1,
    ...pruneFreezeSelection(state.freezePick, freezesOf(timing)),
  });
  if (external) {
    const limit = Math.max(0, DURATION - 0.01);
    if (DURATION > 0 && was > limit) {
      if (S.el) seek(limit);
      else S.t = limit;
    }
  } else if (S.el) {
    seek(Math.min(DURATION, keepFrame ? remapOutputTime(before, timingClock, was) : was));
  }
  if (canSkipScene && beforeCam) {
    const now = S.t;
    const afterCam = cameraTimesAt(now);
    const afterAdj = clockForTimeline("adjustment");
    const afterLights = clockForTimeline("lights");
    const afterOpenFilm = clockForTimeline("openfilm");
    const sameFrame =
      Math.abs(afterCam.world - beforeCam.world) < 1e-5 &&
      Math.abs(afterCam.camera - beforeCam.camera) < 1e-5 &&
      shotIndex(now) === beforeShot &&
      frameVisible(timingClock, now) === beforeVisible &&
      frameVisible(layerClock, now) === beforeLayerVisible &&
      frameVisible(afterAdj, now) === beforeAdjVisible &&
      frameVisible(afterLights, now) === beforeLightsVisible &&
      frameVisible(afterOpenFilm, now) === beforeOpenFilmVisible &&
      Math.abs(layerClock.sourceAt(now) - beforeLayers) < 1e-5 &&
      Math.abs(afterAdj.sourceAt(now) - beforeAdjTime) < 1e-5 &&
      Math.abs(frameAt(afterLights, now) - beforeLightsTime) < 1e-5 &&
      Math.abs(afterOpenFilm.sourceAt(now) - beforeOpenFilmTime) < 1e-5 &&
      sameVelocity(beforeVel, velocityAt(timing.velocity, afterCam.world)) &&
      (!state.compareVideoMode || now === was) &&
      (now === was || (state.linkage && state.linkageKinds.overlays));
    if (sameFrame) {
      S.sceneDirty = false;
      S.timelineDirty = true;
      S.tracksDirty = true;
      S.overlayDirty = true;
      return;
    }
  }
  S.finalAt = -1;
  S.sceneDirty = true;
};
export const timingDoc = createDoc<Timing>("timing", {
  label: "timing",
  recoveryKey: "studio.draft:timing",
  changed,
  received: () => lightEdit("speed"),
  saved: (timingSaved) => set({ timingSaved }),
  replaced: () => set({ freezePick: null }),
});
const cameraTimingLocked = (preview = false) => {
  if (!get().cameraTrackLocked) return false;
  if (!preview) say("Unlock the Camera track to edit picture timing");
  return true;
};
const changeTiming = (
  change: (data: Timing) => void,
  preview = false,
  link = get().linkage,
  fromSnapshot?: string,
) => {
  const apply = (data: Timing) => {
    const before = plan(data);
    change(data);
    const after = plan(data);
    if (equalJson(before, after)) return;
    recordLinkage(data, before, after, link, get().linkageKinds);
  };
  if (preview && fromSnapshot !== undefined) timingDoc.previewFrom(fromSnapshot, apply);
  else if (preview) timingDoc.preview(apply);
  else timingDoc.edit(apply);
};
export const loadTiming = async () => {
  set({ timing: !!(await timingDoc.load()) });
};
export const originalShot = (i: number): [number, number] => {
  if (!SHOTS[i]) return [0, 0];
  const heard = (t: number) => warp(EDIT.voice.warp, t, 0, 1);
  return [heard(SHOTS[i].t), SHOTS[i + 1] ? heard(SHOTS[i + 1].t) : timingClock.sourceDuration];
};
export const sourceShot = (i: number): [number, number] => {
  const [from, to] = originalShot(i);
  return visibleSourceRange(timingClock, from, to);
};
export const shotSpeed = (i: number) => {
  const [from, to] = sourceShot(i);
  if (to <= from) return;
  const effect = timing.speeds?.find((s) => s.from <= from && s.to >= to);
  return effect ? speedRange(effect, from, to) : undefined;
};
export const setShotsSpeed = (
  shots: readonly number[],
  speed: { rate: number } | SpeedCurveValue | null,
  preview = false,
  fromSnapshot?: string,
) => {
  if (cameraTimingLocked(preview)) return;
  const ranges = [...new Set(shots)]
    .sort((a, b) => a - b)
    .map((i) => sourceShot(i))
    .filter(([from, to]) => to > from);
  if (!ranges.length) return;
  changeTiming(
    (data) => {
      for (const [from, to] of ranges) {
        data.speeds = replaceSpeed(
          data.speeds ?? [],
          from,
          to,
          speed ? structuredClone(speed) : null,
        );
        data.velocity = withoutVelocity(data.velocity, from, to);
      }
    },
    preview,
    get().linkage,
    fromSnapshot,
  );
};
export const setShotSpeed = (
  i: number,
  speed: { rate: number } | SpeedCurveValue | null,
  preview = false,
  fromSnapshot?: string,
) => setShotsSpeed([i], speed, preview, fromSnapshot);

export const scaleShotsSpeed = (
  shots: readonly number[],
  factor: number,
  preview = false,
  fromSnapshot?: string,
) => {
  if (cameraTimingLocked(preview)) return;
  const ranges = [...new Set(shots)]
    .sort((a, b) => a - b)
    .map((i) => sourceShot(i))
    .filter(([from, to]) => to > from);
  if (!ranges.length) return;
  changeTiming(
    (data) => {
      for (const [from, to] of ranges) {
        const effect = data.speeds?.find((s) => s.from <= from && s.to >= to);
        const current = effect ? speedRange(effect, from, to) : undefined;
        const next = scaleSpeedValue(current, factor) as { rate: number } | SpeedCurveValue | null;
        data.speeds = replaceSpeed(
          data.speeds ?? [],
          from,
          to,
          next ? structuredClone(next) : null,
        );
        data.velocity = withoutVelocity(data.velocity, from, to);
      }
    },
    preview,
    get().linkage,
    fromSnapshot,
  );
};

const withoutVelocity = (values: Velocity[] = [], from: number, to: number) =>
  values.flatMap((v) =>
    v.to <= from || v.from >= to
      ? [v]
      : [
          ...(v.from < from ? [{ ...v, to: from }] : []),
          ...(v.to > to ? [{ ...v, from: to }] : []),
        ],
  );
export const shotVelocity = (i: number) => {
  const [from, to] = sourceShot(i);
  return timing.velocity?.find((v) => v.from <= from && v.to >= to);
};
export const setShotVelocity = (
  i: number,
  value: Omit<Velocity, "from" | "to"> | null,
  preview = false,
  fromSnapshot?: string,
) => {
  if (cameraTimingLocked(preview)) return;
  if (!value && !shotVelocity(i)) return;
  const [from, to] = sourceShot(i);
  if (to <= from) return;
  changeTiming(
    (data) => {
      data.velocity = withoutVelocity(data.velocity, from, to);
      const next = value && { ...value, from, to };
      if (next) data.velocity.push(next);
      data.speeds = replaceSpeed(
        data.speeds ?? [],
        from,
        to,
        next && next.enabled !== false ? velocityCurve(next) : null,
      );
    },
    preview,
    false,
    fromSnapshot,
  );
};
export const addFreeze = () => {
  if (cameraTimingLocked()) return;
  const pressAt = S.t,
    at = timingClock.sourceAt(pressAt);
  if (!frameVisible(timingClock, pressAt)) {
    say("Move the playhead onto a clip to freeze its frame");
    return;
  }
  changeTiming((data) => {
    if (data.main) {
      insertMainFreeze(data, timingClock, pressAt, 3);
      return;
    }
    data.freezes ??= [];
    const existing = data.freezes.find((f) => Math.abs(f.at - at) < 1e-6);
    if (existing) existing.duration += 3;
    else data.freezes.push({ at, duration: 3 });
    data.freezes.sort((a, b) => a.at - b.at);
  });
  const pick = timing.main
    ? freezesOf(timing).findIndex((_, i) => {
        const [a, b] = freezeRange(timing, timingClock, i);
        return pressAt >= a - 1e-6 && pressAt <= b + 1e-6;
      })
    : timing.freezes!.findIndex((f) => Math.abs(f.at - at) < 1e-6);
  set(transitionSelection({ kind: "freeze", index: pick >= 0 ? pick : null }, get().side));
  seek(pick >= 0 ? freezeRange(timing, timingClock, pick)[0] : timingClock.outputAt(at, "before"));
};
export const setFreezeDuration = (
  i: number,
  duration: number,
  preview = false,
  edge: -1 | 1 = 1,
  fromSnapshot?: string,
) => {
  if (cameraTimingLocked(preview)) return;
  changeTiming(
    (data) => resizeFreeze(data, i, duration, get().mainMagnet, edge),
    preview,
    get().mainMagnet && get().linkage,
    fromSnapshot,
  );
};
export const relocateFreeze = (i: number, start: number) => {
  if (cameraTimingLocked()) return;
  const [from, to] = freezeRange(timing, timingClock, i),
    offset = S.t >= from && S.t < to ? S.t - from : null;
  let index = i;
  changeTiming((data) => {
    index = moveFreeze(data, i, start, timingClock.sourceDuration, get().mainMagnet);
  });
  set(transitionSelection({ kind: "freeze", index }, get().side));
  if (offset !== null) seek(freezeRange(timing, timingClock, index)[0] + offset);
};
export const removeFreeze = (i: number) => {
  if (cameraTimingLocked()) return;
  changeTiming(
    (data) => deleteFreeze(data, i, get().mainMagnet),
    false,
    get().mainMagnet && get().linkage,
  );
  set(transitionSelection({ kind: "freeze", index: null }, get().side));
};

export const removeShotTime = (i: number, side?: "left" | "right") => {
  if (!side) {
    removeShotsTime([i]);
    return;
  }
  if (cameraTimingLocked()) return;
  let [from, to] = sourceShot(i);
  const at = timingClock.sourceAt(S.t);
  if (side) {
    if (at <= from || at >= to) {
      say("Move the playhead inside the selected shot to trim it");
      return;
    }
    if (side === "left") to = at;
    else from = at;
  }
  if (to <= from) return;
  changeTiming((data) => {
    const key = get().mainMagnet ? "cuts" : "gaps";
    data[key] = joinRanges([...(data[key] ?? []), { from, to }]);
  });
  set(transitionSelection({ kind: "none" }, get().side));
  seek(Math.min(DURATION, timingClock.outputAt(from, "before")));
};

export const removeShotsTime = (indices: number[]) => {
  if (cameraTimingLocked()) return;
  const ranges = [...new Set(indices)]
    .map(sourceShot)
    .filter(([from, to]) => to > from)
    .map(([from, to]) => ({ from, to }));
  if (!ranges.length) return;
  changeTiming((data) => {
    const key = get().mainMagnet ? "cuts" : "gaps";
    data[key] = joinRanges([...(data[key] ?? []), ...ranges]);
  });
  set(transitionSelection({ kind: "clearShots" }, get().side));
  seek(Math.min(DURATION, timingClock.outputAt(Math.min(...ranges.map((r) => r.from)), "before")));
};

export const toggleMainMagnet = () => {
  const enabled = !get().mainMagnet;
  setPref("mainMagnet", enabled);
  if (
    enabled &&
    !get().cameraTrackLocked &&
    (timing.gaps?.length ||
      timing.main?.some((it) => it.kind === "gap") ||
      timing.freezes?.some((f) => f.blank || f.padBefore || f.padAfter))
  ) {
    changeTiming(closeTimingGaps);
    set(transitionSelection({ kind: "freeze", index: null }, get().side));
  }
};
