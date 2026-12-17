import * as THREE from "three";

import { PRESET_BY_ID, PRESETS } from "../presets";
import {
  DEFAULT_PRESET_ID,
  type PresetId,
  type ShotPreset,
  type ViewMode,
  type ViewportLayout,
  type ViewportRect,
} from "../types";

export type { ViewportLayout, ViewportRect };

export const ASPECT_16_9 = 16 / 9;
const DEG2RAD = Math.PI / 180;
const GIMBAL_SIN_THRESHOLD = Math.sin(85 * DEG2RAD);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

export const computeViewportLayout = (
  widthPx: number,
  heightPx: number,
  viewMode: ViewMode,
  compareEnabled: boolean,
  cssWidth = widthPx,
): ViewportLayout => {
  const w = Math.max(2, Math.round(widthPx));
  const h = Math.max(2, Math.round(heightPx));
  const splitPx = 1;

  if (compareEnabled) {
    if (w >= h) {
      const paneW = Math.max(1, Math.floor((w - splitPx) * 0.5));
      const dividerW = Math.max(1, w - paneW * 2);
      return {
        width: w,
        height: h,
        sideBySide: true,
        cameraA: { x: 0, y: 0, w: paneW, h },
        cameraB: { x: paneW + dividerW, y: 0, w: paneW, h },
        director: null,
        divider: { x: paneW, y: 0, w: dividerW, h },
      };
    }
    const paneH = Math.max(1, Math.floor((h - splitPx) * 0.5));
    const dividerH = Math.max(1, h - paneH * 2);
    return {
      width: w,
      height: h,
      sideBySide: false,
      cameraA: { x: 0, y: paneH + dividerH, w, h: paneH },
      cameraB: { x: 0, y: 0, w, h: paneH },
      director: null,
      divider: { x: 0, y: paneH, w, h: dividerH },
    };
  }

  if (viewMode === "cam") {
    return {
      width: w,
      height: h,
      sideBySide: false,
      cameraA: { x: 0, y: 0, w, h },
      cameraB: null,
      director: null,
      divider: null,
    };
  }

  if (viewMode === "director") {
    return {
      width: w,
      height: h,
      sideBySide: false,
      cameraA: { x: 0, y: 0, w: 0, h: 0 },
      cameraB: null,
      director: { x: 0, y: 0, w, h },
      divider: null,
    };
  }

  if (cssWidth >= 768) {
    const leftW = Math.max(1, Math.floor((w - splitPx) * 0.65));
    const rightW = Math.max(1, w - leftW - splitPx);
    return {
      width: w,
      height: h,
      sideBySide: true,
      cameraA: { x: 0, y: 0, w: leftW, h },
      cameraB: null,
      director: { x: leftW + splitPx, y: 0, w: rightW, h },
      divider: { x: leftW, y: 0, w: splitPx, h },
    };
  }

  const topH = Math.max(1, Math.floor((h - splitPx) * 0.64));
  const bottomH = Math.max(1, h - topH - splitPx);
  return {
    width: w,
    height: h,
    sideBySide: false,
    cameraA: { x: 0, y: bottomH + splitPx, w, h: topH },
    cameraB: null,
    director: { x: 0, y: 0, w, h: bottomH },
    divider: { x: 0, y: bottomH, w, h: splitPx },
  };
};

export const advancePlaybackTime = (
  t: number,
  elapsedMs: number,
  durationSec: number,
  playbackRate: number,
  loop: boolean,
): { nextT: number; reachedEnd: boolean } => {
  const durMs = Math.max(250, durationSec * 1000);
  const rawNextT = t + (elapsedMs * playbackRate) / durMs;
  if (loop) {
    return { nextT: rawNextT % 1, reachedEnd: false };
  }
  if (rawNextT >= 1) {
    return { nextT: 1, reachedEnd: true };
  }
  return { nextT: Math.max(0, rawNextT), reachedEnd: false };
};

export const computeCameraOrientation = (
  pos: readonly [number, number, number],
  target: readonly [number, number, number],
  rollDeg: number,
  outQuat: THREE.Quaternion,
  scratchPos: THREE.Vector3,
  scratchTarget: THREE.Vector3,
  scratchFwd: THREE.Vector3,
  scratchUp: THREE.Vector3,
  scratchMat: THREE.Matrix4,
  scratchRollQuat: THREE.Quaternion,
): { gimbalLocked: boolean } => {
  scratchPos.set(pos[0], pos[1], pos[2]);
  scratchTarget.set(target[0], target[1], target[2]);
  scratchFwd.subVectors(scratchTarget, scratchPos);
  if (scratchFwd.lengthSq() < 1e-10) {
    scratchTarget.set(pos[0], pos[1], pos[2] - 1);
    scratchFwd.set(0, 0, -1);
  } else {
    scratchFwd.normalize();
  }

  const gimbalLocked = Math.abs(scratchFwd.y) > GIMBAL_SIN_THRESHOLD;
  if (gimbalLocked) {
    scratchUp.set(0, 0, -1);
  } else {
    scratchUp.set(0, 1, 0);
  }

  scratchMat.lookAt(scratchPos, scratchTarget, scratchUp);
  outQuat.setFromRotationMatrix(scratchMat);

  if (Math.abs(rollDeg) > 1e-5) {
    scratchRollQuat.setFromAxisAngle(Z_AXIS, -rollDeg * DEG2RAD);
    outQuat.multiply(scratchRollQuat);
  }

  return { gimbalLocked };
};

export interface DprLadderState {
  rungs: readonly number[];
  rungIndex: number;
  emaMs: number;
  overBudgetMs: number;
  underBudgetMs: number;
}

export const createDprLadder = (isMobile: boolean, deviceDpr: number): DprLadderState => {
  const cap = isMobile ? 1.75 : 2.0;
  const maxDpr = Math.max(1.0, Math.min(deviceDpr || 1, cap));
  const baseRungs = isMobile ? [1.75, 1.5, 1.25, 1.0] : [2.0, 1.5, 1.25, 1.0];
  const rungs: number[] = [];
  for (const r of baseRungs) {
    const clamped = Math.min(maxDpr, r);
    if (rungs.length === 0 || Math.abs(rungs[rungs.length - 1]! - clamped) > 0.01) {
      rungs.push(clamped);
    }
  }
  if (rungs[rungs.length - 1] !== 1.0) {
    rungs.push(1.0);
  }
  return {
    rungs,
    rungIndex: 0,
    emaMs: 12,
    overBudgetMs: 0,
    underBudgetMs: 0,
  };
};

export const stepDprLadder = (
  state: DprLadderState,
  frameMs: number,
  elapsedMs: number,
): { dpr: number; changed: boolean } => {
  const safeFrame = THREE.MathUtils.clamp(frameMs, 1, 100);
  const safeElapsed = THREE.MathUtils.clamp(elapsedMs, 0, 250);
  state.emaMs = state.emaMs * 0.9 + safeFrame * 0.1;

  let changed = false;
  if (state.emaMs > 18.5) {
    state.overBudgetMs += safeElapsed;
    state.underBudgetMs = 0;
    if (state.overBudgetMs >= 1500 && state.rungIndex < state.rungs.length - 1) {
      state.rungIndex++;
      state.overBudgetMs = 0;
      changed = true;
    }
  } else if (state.emaMs < 14.5) {
    state.underBudgetMs += safeElapsed;
    state.overBudgetMs = 0;
    if (state.underBudgetMs >= 6000 && state.rungIndex > 0) {
      state.rungIndex--;
      state.underBudgetMs = 0;
      changed = true;
    }
  } else {
    state.overBudgetMs = Math.max(0, state.overBudgetMs - safeElapsed * 0.5);
    state.underBudgetMs = Math.max(0, state.underBudgetMs - safeElapsed * 0.5);
  }

  return { dpr: state.rungs[state.rungIndex] ?? 1.0, changed };
};

export const resolvePreset = (id: string | undefined): ShotPreset => {
  if (id && id in PRESET_BY_ID) {
    return PRESET_BY_ID[id as PresetId];
  }
  return PRESET_BY_ID[DEFAULT_PRESET_ID];
};

export const resolveComparePresetId = (
  preset: ShotPreset,
  requestedId?: string | null,
): PresetId => {
  if (requestedId && requestedId in PRESET_BY_ID && requestedId !== preset.id) {
    return requestedId as PresetId;
  }
  if (preset.compareWith && preset.compareWith !== preset.id) {
    return preset.compareWith;
  }
  for (const candidate of PRESETS) {
    if (candidate.id !== preset.id) {
      return candidate.id;
    }
  }
  return preset.id;
};
