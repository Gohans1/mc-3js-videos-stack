import { hfovOf, mmOf, vfovOf } from "film-kit/lens";
import type { CameraChannel, CameraMotion, FocusTargetSpec } from "film-stage/camera";
import { cameraKeyOptics, cameraRailU, canMatchCameraSpeed, lensAspect } from "film-stage/camera";
import { EDIT, fromSource, toSource } from "film/edit";

import {
  type CameraClock,
  cameraShotAtBoundary,
  type CameraSpan,
  canPlaceCameraCut,
  compileCameraClock,
} from "../../src/camera-clock.mjs";
import { pairOf } from "../../render/target";
import { frameCountOf } from "../../src/frame";
import { cameraTimesAt, clockForTimeline, timingClock } from "../../src/timing-state.mjs";
import { lightEdit } from "../activity/activity";
import { together } from "../core/doc";
import {
  alignedEntryCurve,
  alignedExitCurve,
  type Bezier,
  type Ease,
  easeFn,
  easeToBezier,
  endSlope,
  entryHandleForSlope,
  exitHandleForSlope,
  startSlope,
} from "../core/ease";
import type { FreeView } from "../core/engine";
import { DURATION, SHOTS_OUT } from "../core/filmMeta";
import { cameraSelection, transitionSelection } from "../core/selection";
import { S } from "../core/state";
import { get, say, set, showError } from "../core/store";
import { FPS, pasteTargets, r3, SAME, stamp } from "../core/time";
import { createTimedDoc, type TimedProjection } from "../core/timed-doc";
import { liveFreeCamera } from "../picture/film-camera";
import { readSceneFrame } from "../picture/render";
import { seekExact } from "../playback/transport";
import { divideCameraEase } from "./camera-ease-split";
import {
  type CameraFieldGroup,
  cameraKeyNavigation,
  cameraSegmentAt,
  cameraTailIndex,
  type CameraView,
  copyCameraFields,
  createHoldCameraKey,
  type HandheldSpec,
  joinableCameraKeysInShot,
  keyAtTime,
  normalizeFocusSpec,
  normalizeHandheldSpec,
  redundantLinearCameraKeys,
  replaceCameraFraming,
  selectedCameraKeyAt,
  stripInvalidMatchSpeed,
} from "./camera-edit";
import {
  cameraTimeInSpan,
  canKeyOpticsHere,
  editOpticsLane,
  mergeShotOptics,
  putOpticsKey,
  redirectOpticsContext,
  remapOpticsSpan,
  splitOpticsContext,
} from "./camera-optics-track";
import { activeCameraRig, cameraShotIndex, visibleCameraShotFrame } from "./camera-rig";
import { mergeShotHits, repartitionAdjacentHits, type ShotHit, splitShotHits } from "./shot-hits";
import { type ShotRow, shotsDoc } from "./shots";

export type { HandheldSpec };
export type Point = [number, number, number] | Record<string, unknown>;
export interface CamKey {
  id?: string;
  __timing?: { source: number; output: number; alias?: string | number; sourceRow?: number };
  t: number;
  p: Point;
  l: Point;
  fov?: number;
  mm?: number;
  dollyZoomScale?: number;
  fstop?: number;
  focus?: unknown;
  handheld?: unknown;
  bob?: number;
  roll?: number;
  wave?: number;
  motion?: CameraMotion;
  reversePath?: boolean;
  cut?: boolean;
  tailId?: string | false;
  keepTailOnMerge?: true;
  locked?: boolean;
  muted?: boolean;
  color?: "amber" | "blue" | "green" | "pink";
  inHandle?: [number, number, number];
  outHandle?: [number, number, number];
  railU?: number;
  reason?: string;
  ease?: Ease;
  matchSpeed?: boolean;
  easeChannels?: Partial<Record<CameraChannel, Ease>>;
  [k: string]: unknown;
}

const newRowId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

export interface CameraKeyIdentity {
  id?: string;
  t: number;
  source?: number;
  sourceRow?: number;
  cut?: boolean;
}

const cameraSourceTime = (key: CamKey, clock = clockForTimeline("cam")) =>
  key.__timing?.source ?? clock.sourceAt(key.t, key.cut ? "after" : "before");

export const cameraKeyIdentity = (
  key: CamKey,
  clock = clockForTimeline("cam"),
): CameraKeyIdentity => ({
  id: key.id,
  t: key.t,
  source: cameraSourceTime(key, clock),
  sourceRow: key.__timing?.sourceRow,
  cut: !!key.cut,
});

const matchesIdentity = (
  candidate: { id?: string; cut?: boolean },
  source: number,
  sourceRow: number | undefined,
  target: CameraKeyIdentity,
) =>
  target.id !== undefined
    ? candidate.id === target.id
    : candidate.id === undefined &&
      sourceRow === target.sourceRow &&
      !!candidate.cut === !!target.cut &&
      Math.abs(source - (target.source ?? target.t)) < 1e-7;

export const cameraKeyMatches = (
  candidate: CamKey,
  target: CameraKeyIdentity,
  clock = clockForTimeline("cam"),
) =>
  matchesIdentity(
    candidate,
    cameraSourceTime(candidate, clock),
    candidate.__timing?.sourceRow,
    target,
  );

export const findCameraKeyIndex = (
  target: CameraKeyIdentity,
  tolerance = SAME,
  clock = clockForTimeline("cam"),
) => {
  let closest = -1;
  keys.forEach((row, index) => {
    if (!cameraKeyMatches(row, target, clock)) return;
    const distance = Math.abs(row.t - target.t);
    if (distance >= tolerance) return;
    if (closest < 0 || distance < Math.abs(keys[closest].t - target.t)) closest = index;
  });
  return closest;
};

const sourceCameraKeyIndex = (rows: readonly CamKey[], key: CamKey | undefined) => {
  if (!key) return -1;
  const target = cameraKeyIdentity(key);
  return rows.findIndex((row, index) => {
    const sourceRow =
      rows[index - 1]?.t === row.t || rows[index + 1]?.t === row.t ? index : undefined;
    return matchesIdentity(row, row.t, sourceRow, target);
  });
};

export let keys: CamKey[] = [];
const initialKeyTimes = new Map<string, number>();
let previewBatchDepth = 0;
let previewBatchDirty = false;
let previewBatchAsPreview = true;
let previewBatchPrevious: TimedProjection<CamKey[]> | undefined;
const publishCamChange = (previous?: TimedProjection<CamKey[]>, isPreview = false) => {
  const source = doc.source ?? [];
  (EDIT as Record<string, unknown>).cam = isPreview ? source.slice() : structuredClone(source);
  (EDIT as Record<string, unknown>).camPreview = isPreview;
  S.dirty = true;
  S.finalAt = -1;
  const { camKey, camPicks, camRev } = get();
  const nextIndex = (i: number) => {
    if (!previous) return keys[i] ? i : -1;
    const old = previous.data[i];
    return old ? findCameraKeyIndex(cameraKeyIdentity(old, previous.clock), Infinity) : -1;
  };
  const selected = camKey === null ? camPicks : [camKey];
  const visible = previous
    ? [...new Set(selected.map(nextIndex).filter((i) => i >= 0))].sort((a, b) => a - b)
    : selected.filter((i) => !!keys[i]);
  const nextSel = cameraSelection(visible);
  const selectionChanged =
    nextSel.camKey !== camKey ||
    nextSel.camPicks.length !== camPicks.length ||
    nextSel.camPicks.some((idx, i) => idx !== camPicks[i]);
  set(selectionChanged ? { camRev: camRev + 1, ...nextSel } : { camRev: camRev + 1 });
};
const changed = (previous?: TimedProjection<CamKey[]>, isPreview = false) => {
  keys = doc.data ?? [];
  if (previewBatchDepth > 0) {
    if (!previewBatchDirty) previewBatchPrevious = previous;
    previewBatchDirty = true;
    previewBatchAsPreview = isPreview;
    return;
  }
  publishCamChange(previous, isPreview);
};
export const batchCameraPreview = (run: () => void) => {
  previewBatchDepth++;
  try {
    run();
  } finally {
    previewBatchDepth--;
    if (previewBatchDepth === 0 && previewBatchDirty) {
      const previous = previewBatchPrevious;
      const asPreview = previewBatchAsPreview;
      previewBatchPrevious = undefined;
      previewBatchDirty = false;
      previewBatchAsPreview = true;
      publishCamChange(previous, asPreview);
    }
  }
};
const doc = createTimedDoc<CamKey[]>("cam", {
  label: "camera",
  recoveryKey: "studio.draft:cam",
  changed,
  received: () => lightEdit("cam"),
  saved: (camSaved) => set({ camSaved }),
  replaced: (was) => {
    if (was?.length !== doc.source?.length && (get().camKey !== null || get().camPicks.length))
      setKey(null);
  },
});
export const { sourceSnapshot: snapshot, restoreSource: restore } = doc;
export const setCameraTrackLocked = (locked: boolean) => {
  set({
    cameraTrackLocked: locked,
    ...(locked && {
      camKey: null,
      camPicks: [],
      cameraPick: null,
      shotPick: null,
      shotPicks: [],
      freezePick: null,
    }),
  });
  S.dirty = true;
};
export const canEditCamera = (notify = true) => {
  if (!get().cameraTrackLocked) return true;
  if (notify) say("Unlock the Camera track to edit it");
  return false;
};
export const takeCamera = (next: CamKey[]) => {
  if (!canEditCamera()) return;
  const current = doc.source;
  if (!current?.length || !next.length) return;
  const cuts = (rows: CamKey[]) =>
    rows.filter((key, index) => index === 0 || key.cut).map((key) => key.t);
  if (JSON.stringify(cuts(current)) !== JSON.stringify(cuts(next)))
    return say("This take uses different shot cuts. Save a take with the current cuts first");
  const locked = (rows: CamKey[]) => rows.filter((key) => key.locked);
  if (JSON.stringify(locked(current)) !== JSON.stringify(locked(next)))
    return say("Unlock differing keys before applying this take");
  doc.editSource((rows) => rows.splice(0, rows.length, ...structuredClone(next)));
  setKey(null);
  return true;
};
const protectLocked = (change: (rows: CamKey[]) => void) => (rows: CamKey[]) => {
  const locked = rows.filter((key) => key.locked).map((key) => JSON.stringify(key));
  if (!locked.length) return change(rows);
  const next = structuredClone(rows);
  change(next);
  const after = next.filter((key) => key.locked).map((key) => JSON.stringify(key));
  if (locked.length === after.length && locked.every((key, i) => key === after[i]))
    rows.splice(0, rows.length, ...next);
};
export const edit: typeof doc.edit = (change, clock) => {
  if (canEditCamera()) doc.edit(protectLocked(change), clock);
};
export const preview: typeof doc.preview = (change, clock) => {
  if (!get().cameraTrackLocked) doc.preview(protectLocked(change), clock);
};
export const setKeyLocked = (i: number, locked: boolean) => {
  if (!canEditCamera()) return;
  doc.edit((rows) => {
    if (locked) rows[i].locked = true;
    else delete rows[i].locked;
  });
};
export const opticsOfKey = (i: number) => {
  const rows = doc.source ?? [];
  const key = keys[i];
  const at = sourceCameraKeyIndex(rows, key);
  return cameraKeyOptics(
    rows,
    at,
    S.tools?.camera?.aspect || 16 / 9,
    activeCameraRig(key ? cameraKeyShotIndex(i) : 0)?.fovAxis,
  );
};
export const loadCam = async () => {
  const ok = !!(await doc.load());
  initialKeyTimes.clear();
  if (ok) {
    for (const k of keys) {
      if (k.id) initialKeyTimes.set(k.id, k.t);
    }
  }
  set({ cam: ok });
};
export const initialKeyTime = (i: number): number | undefined => {
  const id = keys[i]?.id;
  return id ? initialKeyTimes.get(id) : undefined;
};

export const DEFAULT_EASE = "smooth";
export const holds = (a: CamKey, b: CamKey) =>
  b.motion === "hold" ||
  JSON.stringify([a.p, a.l, a.fov, a.mm, a.fstop, a.focus, a.handheld, a.roll, a.wave, a.bob]) ===
    JSON.stringify([b.p, b.l, b.fov, b.mm, b.fstop, b.focus, b.handheld, b.roll, b.wave, b.bob]);
const placementRoom = (k: CamKey): [number, number] => {
  const placement = clockForTimeline("cam").cameraSpans?.find(
    (span) => k.t >= span.from && k.t < span.to,
  );
  const end = k.cut
    ? Math.floor(((frameCountOf(DURATION, FPS) - 1) * 1000) / FPS) / 1000
    : DURATION - SAME;
  const limit = placement ? Math.min(placement.to - SAME, end) : end;
  return [placement?.from ?? 0, Math.max(k.t, limit)];
};
export const room = (i: number): [number, number] => {
  const [from, to] = placementRoom(keys[i]);
  return [
    Math.max(from, i > 0 ? Math.min(keys[i].t, keys[i - 1].t + SAME) : 0),
    Math.min(to, i + 1 < keys.length ? Math.max(keys[i].t, keys[i + 1].t - SAME) : Infinity),
  ];
};
export const movable = (i: number) =>
  !get().cameraTrackLocked &&
  i > 0 &&
  !!keys[i] &&
  !keys[i].cut &&
  !keys[i].locked &&
  keys[i].__timing?.source !== 0;
const boundaryOf = (i: number) => {
  const key = keys[i];
  if (!key?.cut) return -1;
  const clock = clockForTimeline("cam");
  return clock.cameraShotStarts?.length
    ? cameraShotAtBoundary(clock, cameraSourceTime(key))
    : SHOTS_OUT.findIndex((shot) => Math.abs(shot.t - key.t) < SAME);
};
export const isHardCut = (i: number) =>
  i > 0 && !!keys[i]?.cut && keys[i].__timing?.source !== 0 && boundaryOf(i) < 0;
const deletableKey = (i: number) => movable(i) || (isHardCut(i) && !keys[i].locked);
export const canDeleteCameraKey = (i: number) => deletableKey(i) || rollable(i);
const sourceShotStarts = () => {
  const starts = clockForTimeline("cam").cameraShotStarts;
  return starts?.length ? starts : SHOTS_OUT.map((shot) => shot.t);
};
const authoredKeyTime = (key: CamKey) =>
  (key.id ? doc.source?.find((source) => source.id === key.id)?.t : undefined) ??
  (get().timing ? cameraSourceTime(key) : key.t);

export const cameraKeyShotIndex = (index: number) => {
  const key = keys[index];
  const source = authoredKeyTime(key);
  const closes = !key.cut && (doc.source ?? []).some((row) => row.cut && row.t === source);
  const shot = sourceShotStarts().findLastIndex((start) =>
    closes ? start < source : start <= source,
  );
  return Math.max(0, shot);
};
export const canConvertHardCut = (i: number) => {
  if (!isHardCut(i) || keys[i].locked) return false;
  const t = cameraSourceTime(keys[i]);
  if (sourceShotStarts().some((start) => Math.abs(start - t) < SAME)) return false;
  return (doc.source ?? []).filter((row) => Math.abs(row.t - t) < 1e-7).length === 1;
};
export const convertHardCutToKeyframe = (i: number) => {
  if (!canConvertHardCut(i)) return;
  const { id, t } = keys[i];
  const sourceTime = cameraSourceTime(keys[i]);
  if (
    !preserveRailPositions([i - 1, i], () =>
      edit((rows) => {
        delete rows[i].cut;
        delete rows[i].tailId;
        delete rows[i].keepTailOnMerge;
      }),
    )
  )
    return;
  const matches = (key: CamKey) =>
    id ? key.id === id : Math.abs(cameraSourceTime(key) - sourceTime) < 1e-7;
  const here = keys.findIndex((key) => matches(key) && Math.abs(key.t - t) < SAME);
  const next = here >= 0 ? here : keys.findIndex(matches);
  setKey(next >= 0 ? next : null);
  say("Converted to a regular keyframe. Ctrl+Z to undo");
};

export const retimable = (i: number) => deletableKey(i);
export const setKey = (i: number | null) => {
  set(transitionSelection({ kind: "camKey", index: i }, get().side));
  S.dirty = true;
};
const selectPlacement = (target: CameraKeyIdentity) => {
  const i = findCameraKeyIndex(target, SAME);
  setKey(i >= 0 ? i : null);
};
export const pickCamKeys = (is: number[], shots?: number[]) => {
  const ok = [...new Set(is)].filter((i) => !!keys[i]).sort((a, b) => a - b);
  if (ok.length < 2 && !shots?.length) {
    setKey(ok[0] ?? null);
    return;
  }
  set(transitionSelection({ kind: "camKeys", indices: ok, shots }, get().side));
  S.dirty = true;
};
export const groupRoom = (is: number[]): [number, number] => {
  is = is.filter(movable);
  let lo = -Infinity,
    hi = Infinity;
  for (const i of is) {
    const [from, to] = placementRoom(keys[i]);
    lo = Math.max(lo, from - keys[i].t);
    hi = Math.min(hi, to - keys[i].t);
    let p = i - 1,
      n = i + 1;
    while (is.includes(p)) p--;
    while (is.includes(n)) n++;
    lo = Math.max(lo, Math.min(0, (p >= 0 ? keys[p].t + SAME : 0) - keys[i].t));
    if (n < keys.length) hi = Math.min(hi, Math.max(0, keys[n].t - SAME - keys[i].t));
  }
  return [lo, hi];
};
export const shiftCamKeys = (is: number[], d: number, apply: typeof edit = edit) =>
  apply((ks) => {
    for (const i of is.filter(movable)) ks[i].t = r3(ks[i].t + d);
  });
export const pasteCamKeys = (items: CamKey[], d: number) => {
  const ok = items
    .map((k) => ({ ...structuredClone(k), t: r3(k.t + d) }))
    .filter(
      (k) =>
        k.t >= SAME &&
        k.t <= DURATION - SAME &&
        !keys.some((x, i) => !movable(i) && Math.abs(x.t - k.t) < SAME),
    );
  if (!ok.length) {
    say(
      "Nothing pasted: these keyframes would land on a cut, the opening key, or off the film. Move the playhead",
    );
    return;
  }
  const placed: { id: string; t: number }[] = [];
  const recipients = ok.map((key) => keys.findLastIndex((candidate) => candidate.t <= key.t));
  if (
    !preserveRailPositions(recipients, () =>
      edit((ks) => {
        const pastedIds = new Set<string>();
        const targets = pasteTargets(ks, ok);
        for (const [j, k] of ok.entries()) {
          delete k.cut;
          delete k.tailId;
          delete k.keepTailOnMerge;
          delete k.__timing;
          delete k.locked;
          delete k.reason;
          const on = targets[j];
          const target = ks[on];
          const id = target?.id ?? newRowId();
          pastedIds.add(id);
          placed.push({ id, t: k.t });
          const next = { ...k, id, __timing: target?.__timing };
          if (on >= 0) ks[on] = next;
          else ks.push(next);
        }
        ks.sort((a, b) => a.t - b.t);
        stripInvalidMatchSpeed(
          ks,
          ks.flatMap((key, index) => (key.id && pastedIds.has(key.id) ? [index] : [])),
        );
      }),
    )
  )
    return;
  pickCamKeys(
    placed.map(({ id, t }) => keys.findIndex((key) => key.id === id && Math.abs(key.t - t) < 1e-6)),
  );
  say(
    `${ok.length} keyframe${ok.length > 1 ? "s" : ""} pasted at ${stamp(S.t)}${ok.length < items.length ? `, ${items.length - ok.length} left out (on a cut or off the film)` : ""}`,
  );
};
export const removeCamKeys = (is: number[]) => {
  const ok = [...new Set(is.filter(deletableKey))].sort((a, b) => b - a);
  if (!ok.length) return;
  if (
    !preserveRailPositions(
      ok.flatMap((i) => (isHardCut(i) ? [i - 1, i] : [i])),
      () =>
        edit((ks) => {
          for (const i of ok) ks.splice(i, 1);
        }),
    )
  )
    return;
  setKey(null);
  say(`${ok.length} keyframes deleted. Ctrl+Z to undo`);
};

export const simplifyCameraKeys = (picked: number[]) => {
  const rows = doc.source ?? [];
  const clock = clockForTimeline("cam");
  const selected = new Set(
    picked
      .filter((i) => movable(i) && !railAtKey(i))
      .map((i) => {
        const key = keys[i];
        if (key.id) return key.id;
        return key.__timing?.source ?? clock.sourceAt(key.t, "before");
      }),
  );
  const removed = redundantLinearCameraKeys(rows, selected, SAME);
  if (!removed.length) return say("No redundant linear keys in this selection");
  doc.editSource((rows) => removed.reverse().forEach((i) => rows.splice(i, 1)));
  setKey(null);
  say("Simplified " + removed.length + " camera keys");
};

export const nearestKey = (t: number) =>
  keys.reduce((best, k, i) => (Math.abs(k.t - t) < Math.abs(keys[best].t - t) ? i : best), 0);
const retimedTime = (i: number, t: number) => {
  const [a, b] = room(i);
  const next = r3(Math.max(a, Math.min(b, t)));
  if (!isHardCut(i)) return next;
  const key = keys[i];
  const clock = clockForTimeline("cam");
  const picture = clock.cameraPicture ?? clock;
  const to = clock.sourceAt(next);
  const from = cameraSourceTime(key);
  if (
    (!clock.cameraRateAt?.(next) && !canPlaceCameraCut(picture, next)) ||
    sourceShotStarts().some(
      (at) => at >= Math.min(from, to) - SAME && at <= Math.max(from, to) + SAME,
    )
  )
    return key.t;
  return next;
};
export const retime = (i: number, t: number, apply: typeof edit = edit) => {
  if (!retimable(i)) return keys[i]?.t ?? t;
  const was = keys[i];
  const id = was.id;
  const cut = !!was.cut;
  const next = retimedTime(i, t);
  if (next === was.t) return next;
  apply((ks) => {
    ks[i].t = next;
    if (ks[i].cut) {
      ks[i].tailId = false;
      delete ks[i].keepTailOnMerge;
    }
  });
  if (apply === edit)
    selectPlacement({
      id,
      t: next,
      cut,
      source: clockForTimeline("cam").sourceAt(next, cut ? "after" : "before"),
    });
  return next;
};
export type LensField = "fov" | "mm" | "fstop" | "roll" | "wave" | "bob";
export const cameraAxisAt = (time: number) => activeCameraRig(cameraShotIndex(time))?.fovAxis;
export const cameraLensAspect = (shot: number) =>
  lensAspect(S.tools?.camera?.aspect || 16 / 9, activeCameraRig(shot)?.fovAxis);
const fovForStorage = (fov: number, shot: number) => {
  const aspect = S.tools?.camera?.aspect || 16 / 9;
  const axis = activeCameraRig(shot)?.fovAxis;
  return axis?.mode === "horizontal" ? vfovOf(hfovOf(fov, aspect), axis.aspect) : fov;
};
export const writeLens = (
  key: CamKey,
  field: LensField,
  value: number | undefined,
  shot: number,
) => {
  if (field === "fov" || field === "mm") delete key.dollyZoomScale;
  if (field === "fov" && value !== undefined) delete key.mm;
  if (field === "mm" && value !== undefined) delete key.fov;
  if (value === undefined) delete key[field];
  else
    key[field] =
      field === "roll"
        ? Math.round(value * 1e4) / 1e4
        : r3(field === "fov" ? fovForStorage(value, shot) : value);
};
export const setLens = (
  i: number,
  field: LensField,
  v: number | undefined,
  apply: typeof edit = edit,
) =>
  apply((ks) => {
    if (!ks[i]) return;
    writeLens(ks[i], field, v, cameraKeyShotIndex(i));
  });
export const resetLens = (i: number) =>
  edit((ks) => {
    if (!ks[i]) return;
    copyCameraFields({}, ks[i], ["lens", "dof", "shake"]);
    delete ks[i].roll;
    delete ks[i].dollyZoomScale;
  });
export const resetDof = (i: number) =>
  edit((ks) => {
    if (!ks[i]) return;
    copyCameraFields({}, ks[i], ["dof"]);
  });
export const resetShake = (i: number) =>
  edit((ks) => {
    if (!ks[i]) return;
    copyCameraFields({}, ks[i], ["shake"]);
  });
export const resetLensField = (i: number, field: LensField) =>
  edit((ks) => {
    if (!ks[i]) return;
    if (field === "fov" || field === "mm") {
      delete ks[i].fov;
      delete ks[i].mm;
      delete ks[i].dollyZoomScale;
      return;
    }
    delete ks[i][field];
  });

export const setFocalLength = (i: number, mm: number | undefined, apply: typeof edit = edit) =>
  apply((ks) => {
    if (!ks[i]) return;
    writeLens(ks[i], "mm", mm === undefined ? undefined : Math.max(5, mm), cameraKeyShotIndex(i));
  });

export const setFstop = (i: number, fstop: number | undefined, apply: typeof edit = edit) =>
  apply((ks) => {
    if (!ks[i]) return;
    if (fstop === undefined) delete ks[i].fstop;
    else ks[i].fstop = Math.max(0, r3(fstop));
  });

export const setFocus = (
  i: number,
  focus: FocusTargetSpec | undefined,
  apply: typeof edit = edit,
) =>
  apply((ks) => {
    if (!ks[i]) return;
    const normalized = normalizeFocusSpec(focus);
    if (normalized === undefined) delete ks[i].focus;
    else ks[i].focus = normalized;
  });

export const setHandheld = (
  i: number,
  handheld: HandheldSpec | undefined,
  apply: typeof edit = edit,
) =>
  apply((ks) => {
    if (!ks[i]) return;
    const normalized = normalizeHandheldSpec(handheld);
    if (normalized === undefined) delete ks[i].handheld;
    else ks[i].handheld = normalized;
  });

export const setKeyPoint = (i: number, which: "p" | "l", next: Point, apply: typeof edit = edit) =>
  apply((ks) => {
    if (!ks[i]) return;
    if (Array.isArray(next)) {
      ks[i][which] = [r3(next[0]), r3(next[1]), r3(next[2])];
      return;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(next)) {
      out[k] = Array.isArray(v) ? v.map((n) => (typeof n === "number" ? r3(n) : n)) : v;
    }
    ks[i][which] = out;
  });

export const focusTargetNames = (): string[] => {
  const names = new Set<string>();
  const tools = S.tools;
  if (tools?.objects) {
    for (const entry of tools.objects) {
      const [, label] = pairOf(entry);
      if (label && label !== "cam") names.add(label);
    }
  }
  if (tools?.bones) {
    for (const boneName of Object.keys(tools.bones)) {
      if (boneName && boneName !== "cam") names.add(boneName);
    }
    if (tools.objects) {
      for (const entry of tools.objects) {
        const [obj, label] = pairOf(entry);
        if (!label) continue;
        for (const [boneName, boneObj] of Object.entries(tools.bones)) {
          let cur: { parent?: unknown } | null = boneObj;
          while (cur) {
            if (cur === obj) {
              names.add(`${label}.${boneName}`);
              break;
            }
            cur = (cur.parent as { parent?: unknown } | null | undefined) ?? null;
          }
        }
      }
    }
  }
  for (const k of keys) {
    if (typeof k.focus === "string" && k.focus.trim()) names.add(k.focus.trim());
    else if (
      k.focus &&
      typeof k.focus === "object" &&
      "target" in k.focus &&
      typeof k.focus.target === "string" &&
      k.focus.target.trim()
    ) {
      names.add(k.focus.target.trim());
    }
  }
  return [...names];
};

export { alignedEntryCurve, alignedExitCurve, endSlope, startSlope };

const canJoinBefore = (ks: CamKey[], i: number) =>
  i >= 2 &&
  !!ks[i] &&
  !!ks[i - 1] &&
  !!ks[i - 2] &&
  !ks[i].cut &&
  !ks[i - 1].cut &&
  !holds(ks[i - 2], ks[i - 1]) &&
  !holds(ks[i - 1], ks[i]);

const canJoinAfter = (ks: CamKey[], i: number) =>
  i >= 1 &&
  i + 1 < ks.length &&
  !!ks[i] &&
  !!ks[i + 1] &&
  !ks[i].cut &&
  !ks[i + 1].cut &&
  !holds(ks[i], ks[i + 1]);

const spanMismatch = (ks: CamKey[], idx: number) => {
  if (!canJoinBefore(ks, idx)) return 0;
  const fPrev = easeFn(ks[idx - 1].ease, DEFAULT_EASE);
  const fCurr = easeFn(ks[idx].ease, DEFAULT_EASE);
  if (!fPrev || !fCurr) return 0;
  const dtPrev = Math.max(1e-4, ks[idx - 1].t - ks[idx - 2].t);
  const dtCurr = Math.max(1e-4, ks[idx].t - ks[idx - 1].t);
  return Math.abs(endSlope(fPrev) / dtPrev - startSlope(fCurr) / dtCurr);
};

export const joinMismatch = (i: number) =>
  Math.max(spanMismatch(keys, i), canJoinAfter(keys, i) ? spanMismatch(keys, i + 1) : 0);

const syncPair = (ks: CamKey[], rightIdx: number) => {
  if (!canJoinBefore(ks, rightIdx)) return;
  ks[rightIdx].ease = alignedEntryCurve({
    prevCurve: ks[rightIdx - 1].ease,
    prevDuration: ks[rightIdx - 1].t - ks[rightIdx - 2].t,
    currCurve: ks[rightIdx].ease,
    currDuration: ks[rightIdx].t - ks[rightIdx - 1].t,
  });
};

export const setEase = (i: number, ease: Ease | undefined) =>
  edit((ks) => {
    if (ease === undefined) delete ks[i].ease;
    else ks[i].ease = ease;
  });

export const applyAlignedCustomEase = (i: number, next: Bezier, prev?: Bezier) =>
  edit((ks) => {
    const prevBezier = prev ?? easeToBezier(ks[i].ease, DEFAULT_EASE);
    ks[i].ease = next;
    if (!get().autoConnectEase) return;
    const entryChanged =
      Math.abs(next[0] - prevBezier[0]) > 1e-4 || Math.abs(next[1] - prevBezier[1]) > 1e-4;
    const exitChanged =
      Math.abs(next[2] - prevBezier[2]) > 1e-4 || Math.abs(next[3] - prevBezier[3]) > 1e-4;
    if (entryChanged && canJoinBefore(ks, i)) {
      ks[i - 1].ease = alignedExitCurve({
        currCurve: ks[i - 1].ease,
        currDuration: ks[i - 1].t - ks[i - 2].t,
        nextCurve: next,
        nextDuration: ks[i].t - ks[i - 1].t,
      });
    }
    if ((exitChanged || !entryChanged) && canJoinAfter(ks, i)) {
      syncPair(ks, i + 1);
    }
  });

export const connectSmoothly = (i: number, glide = false) =>
  edit((ks) => {
    if (canJoinBefore(ks, i)) {
      const dtPrev = Math.max(1e-4, ks[i - 1].t - ks[i - 2].t);
      const dtCurr = Math.max(1e-4, ks[i].t - ks[i - 1].t);
      const fPrev = easeFn(ks[i - 1].ease, DEFAULT_EASE);
      const sPrev = fPrev ? endSlope(fPrev) : 0;
      if (glide || sPrev < 0.05) {
        const vPass = Math.max(sPrev / dtPrev, 0.75 / Math.max(dtPrev, dtCurr, 0.25));
        const [px1, py1] = easeToBezier(ks[i - 1].ease, DEFAULT_EASE);
        const [px2, py2] = exitHandleForSlope(vPass * dtPrev);
        const [, , cx2, cy2] = easeToBezier(ks[i].ease, DEFAULT_EASE);
        const [cx1, cy1] = entryHandleForSlope(vPass * dtCurr);
        ks[i - 1].ease = [px1, py1, px2, py2];
        ks[i].ease = [cx1, cy1, cx2, cy2];
      } else {
        syncPair(ks, i);
      }
    }
    if (canJoinAfter(ks, i)) {
      const dtCurr = Math.max(1e-4, ks[i].t - ks[i - 1].t);
      const dtNext = Math.max(1e-4, ks[i + 1].t - ks[i].t);
      const fCurr = easeFn(ks[i].ease, DEFAULT_EASE);
      const sCurr = fCurr ? endSlope(fCurr) : 0;
      if (glide && sCurr < 0.05) {
        const vPass = 0.75 / Math.max(dtCurr, dtNext, 0.25);
        const [cx1, cy1] = easeToBezier(ks[i].ease, DEFAULT_EASE);
        const [cx2, cy2] = exitHandleForSlope(vPass * dtCurr);
        ks[i].ease = [cx1, cy1, cx2, cy2];
      }
      syncPair(ks, i + 1);
    }
  });

export const connectShotSpeeds = (i: number) =>
  edit((ks) => {
    let start = i;
    while (start > 0 && !ks[start].cut) start--;
    let end = i;
    while (end + 1 < ks.length && !ks[end + 1].cut) end++;
    for (let j = start + 2; j <= end; j++) syncPair(ks, j);
  });
export const applyEasyEase = (indices: number[], incoming = false) => {
  const curve: Ease = [1 / 3, incoming ? 1 / 3 : 0, 2 / 3, 1];
  edit((rows) => {
    for (const i of indices.filter(movable)) {
      rows[i].ease = [...curve];
      if (rows[i].motion === "hold") delete rows[i].motion;
    }
  });
};
export const seekCameraKey = (index: number) => {
  if (!keys[index]) return;
  seekExact(cameraKeyFrameTime(index));
  setKey(index);
};
const cameraPicks = () => {
  const { camKey, camPicks } = get();
  return camPicks.length ? camPicks : camKey === null ? [] : [camKey];
};
export const easeCameraPicks = (incoming: boolean) => applyEasyEase(cameraPicks(), incoming);
export const nudgeCameraPicks = (direction: -1 | 1) => {
  const picked = cameraPicks().filter(movable);
  if (!picked.length) return;
  const [min, max] = groupRoom(picked);
  const offset = Math.max(min, Math.min(max, direction / FPS));
  if (offset) shiftCamKeys(picked, offset);
};
export const stepCameraKey = (direction: -1 | 1) => {
  const nav = cameraKeyNavigation(keys, S.t, get().camKey, SAME);
  const index = direction < 0 ? nav.prev : nav.next;
  if (index !== null) seekCameraKey(index);
};

export const pasteKeyAttrs = (from: CamKey, to: number[], what: CameraFieldGroup[]) =>
  edit((ks) => {
    const applied: number[] = [];
    for (const i of to) {
      if (!ks[i] || ks[i].locked) continue;
      copyCameraFields(from, ks[i], movable(i) ? what : what.filter((group) => group !== "speed"));
      applied.push(i);
    }
    stripInvalidMatchSpeed(ks, applied);
  });
export const removeKey = (i: number) => {
  if (!canEditCamera()) return;
  if (keys[i]?.locked) return say("Unlock this camera keyframe first");
  if (shotOfCut(i) > 0 && get().shots) {
    mergeShot(i);
    return;
  }
  if (!deletableKey(i)) {
    say(
      i === 0
        ? "The film's first keyframe can't be deleted"
        : "This camera keyframe marks a shot boundary",
    );
    return;
  }
  if (
    !preserveRailPositions(isHardCut(i) ? [i - 1, i] : [i], () =>
      edit((ks) => {
        ks.splice(i, 1);
      }),
    )
  )
    return;
  setKey(null);
  say(`Keyframe deleted. Ctrl+Z to undo`);
};
export const holdAfter = (i: number, secs = 1) => {
  const k = keys[i],
    next = keys[i + 1],
    [, end] = placementRoom(k);
  const t = r3(Math.min(k.t + secs, next ? next.t - SAME * 2 : Infinity, end));
  if (t - k.t < SAME * 2) {
    say("No room before the next keyframe. Move it later first");
    return;
  }
  const id = newRowId();
  const railU = railAtKey(i) ? railPositionForKey(i) : k.railU;
  if (
    !preserveRailPositions([i], () =>
      edit((ks) => {
        ks.splice(i + 1, 0, createHoldCameraKey(ks[i], id, t, railU));
      }),
    )
  )
    return;
  selectPlacement({ id, t });
  say(`Camera holds ${stamp(k.t)} → ${stamp(t)}. Drag the new keyframe to hold longer`);
};

export const keyAt = (t: number) => keyAtTime(keys, t, SAME);
export const shownKey = (t: number) => {
  const k = get().camKey;
  return k !== null && keys[k] ? k : keyAt(t);
};
export const vectorPoint = (v: { toArray(): number[] }) =>
  v.toArray().map(r3) as [number, number, number];

export const cameraKeyFrameTime = (i: number) => {
  const key = keys[i];
  return !key.cut && keys[i + 1]?.cut && keys[i + 1].t === key.t ? key.t - 1e-6 : key.t;
};
export const cameraKeySampleTime = (i: number) => {
  const marker = cameraKeyFrameTime(i);
  if (!get().timing) return marker;
  const shot = cameraKeyShotIndex(i);
  if (cameraShotIndex(marker) === shot) return marker;
  const after = timingClock.outputAt(authoredKeyTime(keys[i]), "after");
  return visibleCameraShotFrame(shot, after) ?? marker;
};

export const sourceCameraSegment = (index: number) => {
  const track = doc.source ?? [];
  return cameraSegmentAt(track, sourceCameraKeyIndex(track, keys[index]));
};

export const canMatchCameraKey = (index: number) => {
  const segment = sourceCameraSegment(index);
  return !!(segment && canMatchCameraSpeed(segment.active, segment.at));
};

export const setCameraKeyMatchSpeed = (index: number, on: boolean) =>
  edit((rows) => {
    if (!rows[index]) return;
    if (on) rows[index].matchSpeed = true;
    else delete rows[index].matchSpeed;
  });

export const canMatchAllInShot = (index: number) =>
  joinableCameraKeysInShot(keys, index).some((key) => !key.matchSpeed);

export const matchAllInShot = (index: number) => {
  const targets = joinableCameraKeysInShot(keys, index);
  if (!targets.length) {
    say("No joinable interior keyframes in this shot to match");
    return false;
  }
  if (!targets.some((key) => !key.matchSpeed)) {
    say("Every joinable keyframe in this shot already matches speed");
    return true;
  }
  edit((rows) => {
    for (const key of joinableCameraKeysInShot(rows, index)) key.matchSpeed = true;
  });
  say(`Matched speed across ${targets.length} keyframe${targets.length === 1 ? "" : "s"} in shot`);
  return true;
};

export const railPositionForKey = (i: number) => {
  const segment = sourceCameraSegment(i);
  return segment && segment.at >= 0
    ? cameraRailU(keys[i], segment.at, segment.active.length)
    : keys[i].railU;
};

const railAtKey = (i: number) => keys[i] && activeCameraRig(cameraKeyShotIndex(i))?.rail;

const preserveRailPositions = (indices: number[], change: () => void) => {
  if (!canEditCamera()) return false;
  const track = doc.source ?? [];
  const positions = new Map<CamKey, number>();
  const visited = new Set<CamKey>();
  for (const i of indices) {
    if (!keys[i]) continue;
    const shot = cameraKeyShotIndex(i);
    if (!activeCameraRig(shot)?.rail) continue;
    const active = sourceCameraSegment(i)?.active ?? [];
    if (!active.length || visited.has(active[0])) continue;
    visited.add(active[0]);
    active.forEach((key, index) => {
      if (index === 0 && key.locked) return;
      if (key.railU === undefined) positions.set(key, cameraRailU(key, index, active.length));
    });
  }
  if (!positions.size) {
    change();
    return true;
  }
  if ([...positions.keys()].some((key) => key.locked)) {
    say("Unlock camera keys with an inherited rail position before changing the shot’s keys");
    return false;
  }
  const values = track.map((row) => positions.get(row));
  together(() => {
    doc.editSource((rows) =>
      rows.forEach((row, index) => {
        const u = values[index];
        if (u !== undefined) row.railU = u;
      }),
    );
    change();
  });
  return true;
};

export const setCameraKeyMuted = (i: number, muted: boolean) =>
  preserveRailPositions([i], () =>
    edit((rows) => {
      rows[i].muted = muted || undefined;
    }),
  );

export const cameraKeyIsAnchored = (key?: CamKey) =>
  !!key && (!Array.isArray(key.p) || !Array.isArray(key.l));

const CLIP_EXPORT_CAMERA_MSG = "Finish or cancel the clip export before editing the camera";
const CLIP_EXPORT_ADD_KEY_MSG = "Finish or cancel the clip export before adding a camera key";
const CLIP_EXPORT_UPDATE_MSG = "Finish or cancel the clip export before updating the camera";
const CLIP_EXPORT_SPLIT_MSG = "Finish or cancel the clip export before splitting the shot";

export const editCameraKeyInScene = (
  i: number,
  needsScene: boolean,
  change: (index: number, key: CamKey) => void,
): Promise<void> => {
  const selected = keys[i];
  if (!selected || selected.locked) return Promise.resolve();
  if (!needsScene) {
    change(i, selected);
    return Promise.resolve();
  }
  if (S.clipExporting) {
    say(CLIP_EXPORT_CAMERA_MSG);
    return Promise.resolve();
  }
  const target = cameraKeyIdentity(selected);
  let ran = false;
  return readSceneFrame(cameraKeySampleTime(i), () => {
    ran = true;
    const at = findCameraKeyIndex(target, 1e-9);
    if (at >= 0 && !keys[at].locked) change(at, keys[at]);
  })
    .then(() => {
      if (!ran && S.clipExporting) say(CLIP_EXPORT_CAMERA_MSG);
    })
    .catch(showError);
};

const viewFromFree = (): CameraView => {
  const f = liveFreeCamera(S.tools!.free)!;
  const touched = get().freeTouched;
  return {
    p: vectorPoint(f.p),
    l: vectorPoint(f.l),
    fov: Math.round(f.fov * 10) / 10,
    ...(f.roll ? { roll: Math.round(f.roll * 1e4) / 1e4 } : touched.roll ? { roll: 0 } : {}),
    ...(f.wave ? { wave: r3(f.wave) } : touched.wave ? { wave: 0 } : {}),
    ...(f.bob ? { bob: r3(f.bob) } : touched.bob ? { bob: 0 } : {}),
    ...(f.fstop ? { fstop: r3(f.fstop) } : touched.fstop ? { fstop: 0 } : {}),
    ...(f.focus !== undefined
      ? { focus: structuredClone(f.focus) }
      : touched.focus
        ? { focus: null }
        : {}),
    ...(f.handheld
      ? { handheld: structuredClone(f.handheld) }
      : touched.handheld
        ? { handheld: false }
        : {}),
  };
};
const withFraming = (key: CamKey, view: CameraView, shot = cameraShotIndex(key.t)) => {
  const tools = S.tools!;
  const aspect = cameraLensAspect(shot);
  const saved = replaceCameraFraming(key, view, aspect, tools.moveCameraAnchor);
  if (saved) {
    if (key.fov !== undefined) key.fov = r3(fovForStorage(view.fov, shot));
    if (view.roll !== undefined) {
      if (view.roll) key.roll = view.roll;
      else delete key.roll;
    }
    if (view.wave !== undefined) key.wave = view.wave;
    if (view.bob !== undefined) {
      if (view.bob) key.bob = view.bob;
      else delete key.bob;
    }
    if (view.fstop !== undefined) {
      if (view.fstop > 0) key.fstop = view.fstop;
      else delete key.fstop;
    }
    if ("focus" in view) {
      const norm = normalizeFocusSpec(view.focus);
      if (norm === undefined) delete key.focus;
      else key.focus = norm;
    }
    if ("handheld" in view) {
      if (view.handheld === false) delete key.handheld;
      else key.handheld = structuredClone(view.handheld);
    }
  }
  return saved;
};
const capturedKey = (t: number, view: CameraView, before?: CamKey, incoming?: CamKey) => {
  const previous: Partial<CamKey> = before ?? {};
  const {
    id: _id,
    cut: _cut,
    tailId: _tail,
    keepTailOnMerge: _keepTail,
    ease: _ease,
    matchSpeed: _match,
    easeChannels: _channels,
    motion: _motion,
    __timing: _timing,
    locked: _locked,
    muted: _muted,
    inHandle: _incoming,
    outHandle: _outgoing,
    railU: _rail,
    reason: _reason,
    ...fields
  } = structuredClone(previous);
  const key: CamKey = { ...fields, ...view, id: newRowId(), t };
  if (before) {
    key.p = before.p;
    key.l = before.l;
  }
  if (incoming && !incoming.cut) {
    key.motion = incoming.motion;
    key.ease = structuredClone(incoming.ease);
    key.easeChannels = structuredClone(incoming.easeChannels);
  }
  return withFraming(key, view) ? key : null;
};
const anchorUnavailable = () =>
  say(
    "This film cannot move the camera anchor. Choose a fixed point or provide a camera anchor editor.",
  );

const cameraTimeMatchesSource = (time: number) =>
  Math.abs(cameraTimesAt(time).camera - clockForTimeline("cam").sourceAt(time)) < 1e-7;

const neutralSubdivision = (i: number, time: number, view: CameraView) => {
  if (
    !S.tools?.cameraSample ||
    view.fstop === undefined ||
    view.roll === undefined ||
    view.wave === undefined ||
    view.bob === undefined ||
    !("focus" in view)
  )
    return null;
  const clock = clockForTimeline("cam");
  const source = sourceCameraSegment(i);
  if (!source || clock.cameraPicture || railAtKey(i - 1)) return null;
  const { active, at } = source;
  const before = active[at - 1];
  const after = active[at];
  if (!keys[i - 1] || !before || !after || keys[i].cut || after.locked || after.dollyZoomScale)
    return null;
  if (Math.abs(cameraSourceTime(keys[i - 1]) - before.t) >= 1e-7) return null;
  if (![before.p, before.l, after.p, after.l].every(Array.isArray)) return null;
  if (active.some((key) => key.matchSpeed || key.handheld || key.bob)) return null;
  if (JSON.stringify(before.focus) !== JSON.stringify(after.focus)) return null;
  const isSmooth = (key: CamKey | undefined) => !!key && (key.motion ?? "smooth") === "smooth";
  if (after.motion === "linear") {
    if ((at > 1 && isSmooth(before)) || isSmooth(active[at + 1])) return null;
  } else if (!isSmooth(after) || active.length !== 2 || before.outHandle || after.inHandle) {
    return null;
  }
  return divideCameraEase(after, (clock.sourceAt(time) - before.t) / (after.t - before.t));
};

const insertKey = (t: number, view: CameraView, free?: CameraView) => {
  const next = keys.findIndex((k) => k.t > t);
  const i = next < 0 ? keys.length : next;
  const key = capturedKey(t, view, keys[i - 1], keys[i]);
  if (!key || (free && !withFraming(key, free))) {
    anchorUnavailable();
    return false;
  }
  const subdivision = free ? null : neutralSubdivision(i, t, view);
  const check = !free && !subdivision && i > 0 && keys[i] && !keys[i].cut;
  if (subdivision) Object.assign(key, subdivision.left);
  if (
    !preserveRailPositions([i - 1], () =>
      edit((ks) => {
        if (subdivision) Object.assign(ks[i], subdivision.right);
        ks.splice(i, 0, key);
      }),
    )
  )
    return false;
  selectPlacement({ id: key.id, t });
  say(
    `Camera keyframe added at ${stamp(t)}. ${check ? "Check the camera motion on both sides. " : ""}Ctrl+Z to undo`,
  );
  return true;
};
const validateCameraViewPlacement = (
  t: number,
  at: number,
  pinned: boolean,
  notify: boolean,
): { shot: number; source: number } | null => {
  const warn = (message: string) => {
    if (notify) say(message);
    return null;
  };
  const shot = at >= 0 ? cameraKeyShotIndex(at) : cameraShotIndex(t);
  const rig = activeCameraRig(shot);
  if (rig?.rail) return warn("The rail sets camera position. Remove it to apply this framing");
  if (pinned && rig?.look === "one-node")
    return warn("Switch to 2-node to apply the pinned camera position");
  if (pinned && rig?.look === "tangent")
    return warn("Along path sets the camera aim. Switch to 2-node to apply this framing");
  if (pinned && rig?.lead) return warn("Set Lookahead to zero to apply the pinned camera aim");
  if (pinned && rig?.bank) return warn("Set Auto-banking to zero to apply the pinned camera roll");
  if (pinned && (!canKeyOpticsHere() || (at < 0 && !cameraTimeMatchesSource(t))))
    return warn("Move the playhead to a playing frame to apply this framing");

  const source = get().timing ? cameraTimesAt(t).camera : t;
  if (pinned) {
    const track = doc.source ?? [];
    const segment =
      at >= 0
        ? sourceCameraSegment(at)
        : cameraSegmentAt(
            track,
            track.findLastIndex((key) => key.t <= source),
          );
    if (at >= 0 && segment?.at === -1)
      return warn("Unmute this camera keyframe before applying the pin");
    if (segment) {
      const { active, at: index } = segment;
      const incoming = at >= 0 && index > 0 ? active[index] : undefined;
      const outgoing = at >= 0 ? active[index + 1] : active.find((key) => key.t > source);
      if (incoming?.dollyZoomScale !== undefined || outgoing?.dollyZoomScale !== undefined)
        return warn("This frame is in a Dolly Zoom. Apply the pin outside that span");
    }
  }
  return { shot, source };
};

const applyCameraView = (view: CameraView, only?: number, pinned = false): Promise<void> => {
  if (!canEditCamera()) return Promise.resolve();
  if (S.clipExporting) {
    say(CLIP_EXPORT_UPDATE_MSG);
    return Promise.resolve();
  }
  const t = r3(S.t);
  const at = only ?? selectedCameraKeyAt(keys, S.t, get().camKey, SAME);
  if (!validateCameraViewPlacement(t, at, pinned, true)) return Promise.resolve();

  const applyLens = (time: number, owner: number) => {
    if (!pinned || !S.tools?.cameraOpticsSample) return;
    const row = shotsDoc.data?.[owner];
    if (!row || !Object.keys(row.optics?.focalLength ?? {}).length) return;
    const mm = mmOf(view.fov, cameraLensAspect(owner));
    editOpticsLane(row, "focalLength", (records) => putOpticsKey(records, time, mm));
  };

  if (at >= 0) {
    if (keys[at].locked) {
      say("Unlock this camera keyframe first");
      return Promise.resolve();
    }
    return editCameraKeyInScene(at, cameraKeyIsAnchored(keys[at]), (i, current) => {
      if (!canEditCamera()) return;
      const next = structuredClone(current);
      const owner = cameraKeyShotIndex(i);
      const source = authoredKeyTime(current);
      if (!withFraming(next, view, owner)) return anchorUnavailable();
      together(() => {
        edit((ks) => {
          ks[i] = next;
        });
        applyLens(source, owner);
      });
      selectPlacement(cameraKeyIdentity(next));
      say("Camera keyframe updated at " + stamp(next.t));
    });
  }
  return readDrawnView(t, CLIP_EXPORT_UPDATE_MSG, (here) => {
    if (!canEditCamera(false) || r3(S.t) !== t || keyAt(t) >= 0) return;
    const fresh = validateCameraViewPlacement(t, -1, pinned, false);
    if (!fresh) return;
    together(() => {
      if (insertKey(t, here, view)) applyLens(fresh.source, fresh.shot);
    });
  });
};
export const saveView = (only?: number): Promise<void> => {
  if (!liveFreeCamera(S.tools?.free)?.on) {
    say("Turn on Free camera (F) and frame the shot first");
    return Promise.resolve();
  }
  return applyCameraView(viewFromFree(), only);
};
export const applyPinnedFraming = (view: FreeView): Promise<void> => {
  if (!S.tools || view.fov === undefined) return Promise.resolve();
  return applyCameraView(
    { p: [...view.p], l: [...view.l], fov: view.fov, roll: view.roll ?? 0 },
    undefined,
    true,
  );
};
export const applyFreeToKeyframe = saveView;
export const addKeyHere = (): Promise<void> => {
  if (liveFreeCamera(S.tools?.free)?.on) return saveView();
  if (!canEditCamera()) return Promise.resolve();
  if (S.clipExporting) {
    say(CLIP_EXPORT_ADD_KEY_MSG);
    return Promise.resolve();
  }
  if (!S.tools || keyAt(S.t) >= 0) return Promise.resolve();
  const t = r3(S.t);
  if (!cameraTimeMatchesSource(t)) {
    say("Move the playhead to a playing frame before adding a camera key");
    return Promise.resolve();
  }
  return readDrawnView(t, CLIP_EXPORT_ADD_KEY_MSG, (here) => {
    if (!canEditCamera(false) || r3(S.t) !== t || keyAt(t) >= 0 || !cameraTimeMatchesSource(t))
      return;
    insertKey(t, here);
  });
};
export const tailOf = (i: number) => cameraTailIndex(keys, i, SAME * 2);

export const easeKeyIndex = (i: number) => {
  const k = keys[i];
  if (!k) return -1;
  if (k.cut) {
    if (isHardCut(i)) return -1;
    const tail = tailOf(i);
    return tail > 0 && !keys[tail].cut ? tail : -1;
  }
  return i > 0 ? i : -1;
};
export const shotOfCut = (i: number) => {
  const shot = boundaryOf(i);
  return shot >= 0 && Math.abs(SHOTS_OUT[shot].t - keys[i].t) < SAME ? shot : -1;
};
export const rollable = (i: number) =>
  !get().cameraTrackLocked &&
  get().shots &&
  shotOfCut(i) > 0 &&
  !keys[i]?.locked &&
  !keys[tailOf(i)]?.locked;
export const rollRoom = (i: number): [number, number] => {
  const tail = tailOf(i),
    before = keys[(tail >= 0 ? tail : i) - 1];
  const margin = keys[i].tailId === false ? 0 : SAME * 3;
  return [before.t + margin, keys[i + 1] ? keys[i + 1].t - SAME : DURATION - SAME];
};
type Apply<T> = (change: (d: T) => void) => void;
const setHits = (row: ShotRow, hits: ShotHit[] | undefined) => {
  if (hits) row.hits = hits;
  else delete row.hits;
};
const applyShotAndCamera = (
  shotEdit: () => void,
  applyCamera: typeof edit,
  cameraEdit: (ks: CamKey[], usePictureCut: boolean) => void,
) => {
  const clock = clockForTimeline("cam");
  if (clock.cameraPicture) {
    shotEdit();
    applyCamera((ks) => cameraEdit(ks, true), clock);
  } else {
    applyCamera((ks) => cameraEdit(ks, false));
    shotEdit();
  }
};

const ambiguousCut = (at: number) => {
  const picture = clockForTimeline("cam").cameraPicture;
  return picture && !canPlaceCameraCut(picture, at);
};

const hasOptics = (optics?: ShotRow["optics"]) =>
  !!(
    (optics?.focus && Object.keys(optics.focus).length) ||
    (optics?.focalLength && Object.keys(optics.focalLength).length)
  );

const futureShotClocks = (sourceRows: readonly ShotRow[]) => {
  const starts = sourceShotStarts();
  return sourceRows.map((row, index) => ({
    t: starts[index] ?? timingClock.sourceAt(fromSource(row.t)),
    cameraClock: row.cameraClock,
  }));
};

const opticsSpansOfShot = (shot: number, clock: CameraClock = clockForTimeline("cam")) => {
  if (!get().timing) return [];
  const starts = clock.cameraShotStarts ?? sourceShotStarts();
  const start = starts[shot];
  const end = starts[shot + 1] ?? timingClock.sourceDuration;
  return (clock.cameraSpans ?? []).filter(
    (span) => span.sourceFrom >= start - 1e-8 && span.sourceTo <= end + 1e-8,
  );
};

const rollWith = (i: number, t: number, cam: typeof edit, shots: Apply<ShotRow[]>) => {
  if (!rollable(i)) return;
  const s = shotOfCut(i),
    tail = tailOf(i),
    [lo, hi] = rollRoom(i),
    at = r3(Math.max(lo, Math.min(hi, t))),
    was = keys[i].t,
    cutSource = r3(toSource(at));
  if (ambiguousCut(at)) return say("Move the cut to a playing frame");
  const sourceRows = shotsDoc.data ?? [];
  const leftRow = sourceRows[s - 1];
  const rightRow = sourceRows[s];
  const remapLeft = get().timing && leftRow?.cameraClock === "output" && hasOptics(leftRow.optics);
  const remapRight =
    get().timing && rightRow?.cameraClock === "output" && hasOptics(rightRow.optics);
  let leftBefore: CameraSpan | undefined;
  let leftAfter: CameraSpan | undefined;
  let rightBefore: CameraSpan | undefined;
  let rightAfter: CameraSpan | undefined;
  if (remapLeft || remapRight) {
    const future = futureShotClocks(sourceRows);
    future[s].t = timingClock.sourceAt(fromSource(cutSource));
    const nextClock = compileCameraClock(timingClock, future);
    const validSpan = (spans: CameraSpan[]) =>
      spans.length === 1 && spans[0].to > spans[0].from && spans[0].sourceTo > spans[0].sourceFrom;
    if (remapLeft) {
      const before = opticsSpansOfShot(s - 1);
      const after = opticsSpansOfShot(s - 1, nextClock);
      if (!validSpan(before) || !validSpan(after))
        return say("Use Scene time to roll a cut when optics cross separate playback ranges");
      leftBefore = before[0];
      leftAfter = after[0];
    }
    if (remapRight) {
      const before = opticsSpansOfShot(s);
      const after = opticsSpansOfShot(s, nextClock);
      if (!validSpan(before) || !validSpan(after))
        return say("Use Scene time to roll a cut when optics cross separate playback ranges");
      rightBefore = before[0];
      rightAfter = after[0];
    }
  }
  applyShotAndCamera(
    () =>
      shots((sh) => {
        if (!sh[s]) return;
        sh[s].t = cutSource;
        if (s > 0 && sh[s - 1]) {
          const { prev, next } = repartitionAdjacentHits(sh[s - 1].hits, sh[s].hits, cutSource);
          setHits(sh[s - 1], prev);
          setHits(sh[s], next);
          if (leftBefore && leftAfter)
            sh[s - 1].optics = remapOpticsSpan(sh[s - 1].optics, leftBefore, leftAfter);
        }
        if (rightBefore && rightAfter)
          sh[s].optics = remapOpticsSpan(sh[s].optics, rightBefore, rightAfter);
      }),
    cam,
    (ks, usePictureCut) => {
      const next = usePictureCut ? SHOTS_OUT[s].t : at;
      if (tail >= 0)
        ks[tail].t = usePictureCut ? ks[tail].t + next - was : r3(ks[tail].t + next - was);
      ks[i].t = next;
    },
  );
};
const speechAtCut = (t: number) =>
  S.voiceOut.flatMap((line) => line.words).find((word) => word.s < t && t < word.e)?.w;
export const rollCut = (i: number, t: number) => {
  const shot = shotOfCut(i);
  const was = SHOTS_OUT[shot]?.t;
  together(() => rollWith(i, t, edit, shotsDoc.edit));
  const at = SHOTS_OUT[shot]?.t;
  if (at !== undefined && at !== was) {
    const word = speechAtCut(at);
    if (word) say("Cut crosses the spoken word “" + word + "”");
  }
};
export const previewRoll = (i: number, t: number) => rollWith(i, t, preview, shotsDoc.preview);

const TAIL = 0.001;
const sampleCurrentView = (): CameraView | null => {
  const tools = S.tools;
  if (!tools) return null;
  return (
    tools.cameraSample?.() ?? {
      p: vectorPoint(tools.camera.position),
      l: vectorPoint(tools.look),
      fov: tools.camera.fov,
    }
  );
};
const readDrawnView = async (
  time: number,
  clipExportMessage: string,
  apply: (view: CameraView) => void,
): Promise<void> => {
  if (S.clipExporting) {
    say(clipExportMessage);
    return;
  }
  if (!S.tools || !S.render) return;
  let sampled = false;
  try {
    await readSceneFrame(time, () => {
      const view = sampleCurrentView();
      if (!view) return;
      sampled = true;
      apply(view);
    });
  } catch (err) {
    showError(err);
    return;
  }
  if (!sampled && S.clipExporting) say(clipExportMessage);
};
const secondName = (name: string, shots: ShotRow[]) => {
  const base = name.replace(/ \(\d+\)$/, ""),
    taken = new Set(shots.map((x) => x.name));
  let n = 2;
  while (taken.has(`${base} (${n})`)) n++;
  return `${base} (${n})`;
};
const shotOutputAt = (source: number) =>
  timingClock.outputAt(timingClock.sourceAt(fromSource(source)), "before");
const shotSourceAt = (time: number) => {
  const source = toSource(time);
  return shotOutputAt(source) <= time ? source : toSource(time - 1e-8);
};

const prepareSplitShot = (t: number, notify: boolean) => {
  const warn = (message: string) => {
    if (notify) say(message);
    return null;
  };
  const s = cameraShotIndex(t);
  const existing = keys.findIndex((key, i) => isHardCut(i) && Math.abs(key.t - t) < 0.000501);
  if (
    s < 0 ||
    t < SAME * 3 ||
    t > DURATION - SAME * 3 ||
    keys.some((k, i) => i !== existing && k.cut && Math.abs(k.t - t) < SAME * 3) ||
    Math.abs(SHOTS_OUT[s].t - t) < SAME * 3
  ) {
    return warn("A shot starts or ends here already. Move the playhead");
  }
  const cut = keys[existing];
  const splitTime = cut?.t ?? t;
  if (ambiguousCut(splitTime))
    return warn("Move the playhead to a playing frame to split the shot");
  let splitSource = cut ? shotSourceAt(splitTime) : r3(toSource(splitTime));
  const sourceRows = shotsDoc.data ?? [];
  const original = sourceRows[s];
  const stageId = original?.stageId ?? original?.id;
  const originalOptics = original?.optics;
  let leftOptics = originalOptics;
  let rightOptics = originalOptics;
  let opticCut = get().timing ? cameraTimesAt(splitTime).camera : splitTime;
  if (hasOptics(originalOptics) && original.cameraClock === "output" && get().timing) {
    const before = opticsSpansOfShot(s);
    splitSource = shotSourceAt(splitTime);
    const future = futureShotClocks(sourceRows);
    future.splice(s + 1, 0, {
      t: timingClock.sourceAt(fromSource(splitSource)),
      cameraClock: "output",
    });
    const clock = compileCameraClock(timingClock, future);
    const left = opticsSpansOfShot(s, clock);
    const right = opticsSpansOfShot(s + 1, clock);
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-8;
    if (
      before.length !== 1 ||
      left.length !== 1 ||
      right.length !== 1 ||
      !near(left[0].from, before[0].from) ||
      !near(left[0].to, splitTime) ||
      !near(right[0].from, splitTime) ||
      !near(right[0].to, before[0].to)
    )
      return warn(
        "Use Scene time to split a shot when its optics would cross separate playback ranges",
      );
    opticCut = cameraTimeInSpan(before[0], splitTime);
    leftOptics = remapOpticsSpan(originalOptics, before[0], left[0]);
    rightOptics = remapOpticsSpan(originalOptics, before[0], right[0]);
  }
  const buildSplitRows = (sourceTime: number) => (sh: ShotRow[]) => {
    const { t: _t, name, transition: _transition, hits, optics: _optics, ...rest } = sh[s];
    const { before, after } = splitShotHits(hits, sourceTime);
    setHits(sh[s], before);
    const rightId = newRowId();
    const outgoingOptics = leftOptics && structuredClone(leftOptics);
    const incomingOptics = rightOptics && structuredClone(rightOptics);
    if (originalOptics && outgoingOptics && incomingOptics) {
      const leftId = sh[s].id ?? newRowId();
      sh[s].id = leftId;
      splitOpticsContext(
        originalOptics,
        outgoingOptics,
        incomingOptics,
        opticCut,
        leftId,
        rightId,
        sh,
      );
      sh[s].optics = outgoingOptics;
    }
    sh.splice(s + 1, 0, {
      ...structuredClone(rest),
      ...(stageId && { stageId }),
      ...(incomingOptics && { optics: incomingOptics }),
      ...(after ? { hits: after } : {}),
      id: rightId,
      t: sourceTime,
      name: secondName(name ?? `Shot ${s}`, sh),
    });
  };
  return { s, cut, splitTime, splitSource, original, stageId, buildSplitRows };
};

const runSplitShot = (companion?: () => void): Promise<void> => {
  if (!canEditCamera()) {
    if (companion) together(companion);
    return Promise.resolve();
  }
  if (S.clipExporting) {
    say(CLIP_EXPORT_SPLIT_MSG);
    return Promise.resolve();
  }
  if (!get().shots) {
    if (companion) together(companion);
    say("This film keeps its shots in code: ask the AI in a note to split one");
    return Promise.resolve();
  }
  const t = r3(S.t);
  const plan = prepareSplitShot(t, true);
  if (!plan) {
    if (companion) together(companion);
    return Promise.resolve();
  }
  if (plan.cut) {
    const { cut, splitTime, splitSource, buildSplitRows } = plan;
    const clock = clockForTimeline("cam");
    const pictureTime = (clock.cameraPicture ?? clock).sourceAt(cut.t);
    if (Math.abs(cameraSourceTime(cut) - pictureTime) > 1e-7) {
      if (companion) together(companion);
      say("The picture and camera clocks differ here. Split on a frame where they align");
      return Promise.resolve();
    }
    const needsTailOwnership = cut.tailId === undefined;
    const original = (doc.source ?? []).findIndex(
      (key) => key.cut && (cut.id ? key.id === cut.id : Math.abs(key.t - pictureTime) < 1e-7),
    );
    if (needsTailOwnership && (original < 0 || cut.locked)) {
      if (companion) together(companion);
      say("Select an unlocked camera cut before splitting here");
      return Promise.resolve();
    }
    together(() => {
      companion?.();
      if (needsTailOwnership)
        doc.editSource((rows) => {
          rows[original].tailId = false;
        });
      shotsDoc.edit(buildSplitRows(splitSource));
    });
    const next = keys.findIndex((key) => key.cut && Math.abs(key.t - splitTime) < SAME);
    setKey(next < 0 ? null : next);
    say(`Shot split at ${stamp(t)} using the existing camera cut. Ctrl+Z to undo`);
    return Promise.resolve();
  }
  const free = liveFreeCamera(S.tools?.free)?.on ? viewFromFree() : undefined;
  if (!free && !cameraTimeMatchesSource(t)) {
    if (companion) together(companion);
    say("Move the playhead to a playing frame to split the shot");
    return Promise.resolve();
  }
  return readDrawnView(t, CLIP_EXPORT_SPLIT_MSG, (here) => {
    if (!canEditCamera(false) || !get().shots || r3(S.t) !== t) return;
    const fresh = prepareSplitShot(t, false);
    if (!fresh || fresh.cut) return;
    if (!free && !cameraTimeMatchesSource(t)) return;
    const { s, original, stageId, buildSplitRows } = fresh;
    let splitSource = fresh.splitSource;
    const i = keys.findIndex((k) => k.t > t);
    const at = i < 0 ? keys.length : i;
    const before = keys[at - 1];
    const reuseKey = !!before && Math.abs(before.t - t) < 1e-6;
    if (reuseKey && before.locked && clockForTimeline("cam").cameraPicture) {
      if (companion) together(companion);
      return say("Unlock this camera keyframe before splitting at its time");
    }
    const subdivision = free || reuseKey ? null : neutralSubdivision(at, t, here);
    const rig = activeCameraRig(s);
    const shotBoundMotion = rig?.lead || rig?.bank || rig?.look === "tangent";
    if (
      !free &&
      !subdivision &&
      !shotBoundMotion &&
      stageId &&
      get().timing &&
      original.cameraClock !== "output" &&
      before &&
      keys[at] &&
      !keys[at].cut
    ) {
      splitSource = shotSourceAt(t);
      together(() => {
        companion?.();
        shotsDoc.edit(buildSplitRows(splitSource));
      });
      set(transitionSelection({ kind: "shot", index: s + 1, side: "cam" }, get().side));
      say(`Shot split at ${stamp(t)}. Camera path preserved. Ctrl+Z to undo`);
      return;
    }
    const check =
      !free &&
      (shotBoundMotion || (!subdivision && !reuseKey && before && keys[at] && !keys[at].cut));
    if (subdivision) splitSource = shotSourceAt(t);
    const tail = reuseKey
      ? null
      : capturedKey(subdivision ? t : Math.max(before?.t ?? 0, r3(t - TAIL)), here, before, keys[at]);
    if (tail && subdivision) Object.assign(tail, subdivision.left);
    const start = capturedKey(t, here, before);
    if ((!reuseKey && !tail) || !start || (free && !withFraming(start, free))) {
      if (companion) together(companion);
      return anchorUnavailable();
    }
    start.cut = true;
    start.tailId = tail?.id ?? false;
    if (subdivision) start.keepTailOnMerge = true;
    if (
      !preserveRailPositions([at - 1], () =>
        together(() => {
          companion?.();
          applyShotAndCamera(
            () => shotsDoc.edit(buildSplitRows(splitSource)),
            edit,
            (ks, usePictureCut) => {
              if (usePictureCut) {
                start.t = SHOTS_OUT[s + 1].t;
                if (reuseKey) ks[at - 1].t = start.t;
                if (tail) tail.t = Math.min(tail.t, start.t);
              }
              if (subdivision) Object.assign(ks[at], subdivision.right);
              ks.splice(at, 0, ...(tail ? [tail, start] : [start]));
            },
          );
        }),
      )
    ) {
      if (companion) together(companion);
      return;
    }
    selectPlacement({ id: start.id, t: start.t });
    const word = speechAtCut(start.t);
    if (word)
      return say(
        "Shot split at " +
          stamp(start.t) +
          ". The cut crosses “" +
          word +
          "”." +
          (check ? " Check the camera motion on both sides. Ctrl+Z to undo." : ""),
        6000,
      );
    say(
      `Shot ${s} split at ${stamp(t)}.${check ? " Check the camera motion on both sides. Ctrl+Z to undo." : free ? "" : " Frame the new shot with Free camera (F)."}`,
      6000,
    );
  });
};

export const splitShot = () => runSplitShot();
export const splitShotWith = (companion: () => void) => runSplitShot(companion);
export const canMergeShotBefore = (shot: number, cut: number) => {
  if (get().cameraTrackLocked) return false;
  if (cut >= 0) return canDeleteCameraKey(cut);
  const rows = shotsDoc.data ?? [];
  const left = rows[shot - 1];
  const right = rows[shot];
  return !!left && !!right?.stageId && right.stageId === (left.stageId ?? left.id);
};

export const mergeShotBefore = (shot: number, cut: number) => {
  if (!canEditCamera() || !canMergeShotBefore(shot, cut)) return;
  if (cut >= 0) removeKey(cut);
  else mergeShot(cut, shot);
};

const mergeShot = (i: number, s = shotOfCut(i)) => {
  const tail = i >= 0 ? tailOf(i) : -1;
  const keepTail = keys[i]?.keepTailOnMerge;
  if (keys[tail]?.locked) return say("Unlock the outgoing keyframe before merging");
  if (s <= 0) {
    say("This cut has no shot of its own in shots.json. Ask the AI in a note");
    return;
  }
  const sourceRows = shotsDoc.data ?? [];
  const leftRow = sourceRows[s - 1];
  const rightRow = sourceRows[s];
  const needsOutputOptics =
    get().timing &&
    (hasOptics(leftRow?.optics) || hasOptics(rightRow?.optics)) &&
    (leftRow?.cameraClock === "output" || rightRow?.cameraClock === "output");
  let leftSpan: CameraSpan | undefined;
  let rightSpan: CameraSpan | undefined;
  let joinedSpan: CameraSpan | null = null;
  if (needsOutputOptics) {
    const leftSpans = opticsSpansOfShot(s - 1);
    const rightSpans = opticsSpansOfShot(s);
    const future = futureShotClocks(sourceRows);
    future.splice(s, 1);
    const mergedSpans = opticsSpansOfShot(s - 1, compileCameraClock(timingClock, future));
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-8;
    const ok =
      leftRow?.cameraClock === "output" &&
      rightRow?.cameraClock === "output" &&
      leftSpans.length === 1 &&
      rightSpans.length === 1 &&
      mergedSpans.length === 1 &&
      near(leftSpans[0].to, rightSpans[0].from) &&
      near(mergedSpans[0].from, leftSpans[0].from) &&
      near(mergedSpans[0].to, rightSpans[0].to) &&
      near(mergedSpans[0].sourceFrom, leftSpans[0].sourceFrom) &&
      near(mergedSpans[0].sourceTo, rightSpans[0].sourceTo);
    if (!ok)
      return say(
        "Use Scene time to merge shots whose optics cross different clocks or playback ranges",
      );
    leftSpan = leftSpans[0];
    rightSpan = rightSpans[0];
    joinedSpan = mergedSpans[0];
  }
  const opticCut = joinedSpan
    ? cameraTimeInSpan(joinedSpan, rightSpan!.from)
    : sourceShotStarts()[s];
  const mergeRows = (sh: ShotRow[]) => {
    const removed = sh[s];
    const left = sh[s - 1];
    setHits(left, mergeShotHits(left.hits, removed?.hits));
    const leftOptics = joinedSpan ? remapOpticsSpan(left.optics, leftSpan!, joinedSpan) : left.optics;
    const rightOptics = joinedSpan
      ? remapOpticsSpan(removed?.optics, rightSpan!, joinedSpan)
      : removed?.optics;
    const optics = mergeShotOptics(leftOptics, rightOptics, opticCut, [left.id, removed.id]);
    if (optics) left.optics = optics;
    else delete left.optics;
    if (removed.id) redirectOpticsContext(sh, removed.id, () => (left.id ??= newRowId()));
    sh.splice(s, 1);
  };
  if (
    i >= 0 &&
    !preserveRailPositions([i - 1, i], () =>
      together(() =>
        applyShotAndCamera(
          () => shotsDoc.edit(mergeRows),
          edit,
          (ks) => {
            ks.splice(i, 1);
            if (tail >= 0 && !keepTail) ks.splice(tail, 1);
          },
        ),
      ),
    )
  )
    return;
  if (i < 0) shotsDoc.edit(mergeRows);
  set(transitionSelection({ kind: "clearShots" }, get().side));
  say(`Shots ${s - 1} and ${s} merged. Ctrl+Z to undo`);
};
