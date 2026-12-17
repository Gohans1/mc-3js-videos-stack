import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { PRESET_BY_ID, PRESETS } from "../presets";
import {
  advancePlaybackTime,
  computeCameraOrientation,
  computeViewportLayout,
  createDprLadder,
  resolveComparePresetId,
  stepDprLadder,
} from "./CameraLabEngine";
import { computeCocParams } from "./postfx";

describe("CameraLabEngine viewport layout math", () => {
  test("normal cam and director modes fill entire canvas without divider", () => {
    const cam = computeViewportLayout(1920, 1080, "cam", false, 1280);
    expect(cam.cameraA).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
    expect(cam.sideBySide).toBe(false);
    expect(cam.cameraB).toBeNull();
    expect(cam.director).toBeNull();
    expect(cam.divider).toBeNull();

    const dir = computeViewportLayout(800, 1600, "director", false, 412);
    expect(dir.director).toEqual({ x: 0, y: 0, w: 800, h: 1600 });
    expect(dir.cameraA.w).toBe(0);
    expect(dir.cameraA.h).toBe(0);
    expect(dir.divider).toBeNull();
  });

  test("split mode places Camera A left 65% on desktop and top 64% on portrait mobile", () => {
    const desktop = computeViewportLayout(2000, 1000, "split", false, 1280);
    expect(desktop.sideBySide).toBe(true);
    expect(desktop.cameraA.x).toBe(0);
    expect(desktop.cameraA.w).toBe(1299);
    expect(desktop.divider).toEqual({ x: 1299, y: 0, w: 1, h: 1000 });
    expect(desktop.director).toEqual({ x: 1300, y: 0, w: 700, h: 1000 });

    const mobile = computeViewportLayout(720, 1500, "split", false, 412);
    expect(mobile.sideBySide).toBe(false);
    expect(mobile.cameraA.y).toBeGreaterThan(mobile.director!.y);
    expect(mobile.cameraA.h / 1500).toBeCloseTo(0.64, 2);
    expect(mobile.director!.h / 1500).toBeCloseTo(0.36, 2);
    expect(mobile.divider).toEqual({ x: 0, y: mobile.director!.h, w: 720, h: 1 });
  });

  test("compare mode keeps exact equal pane dimensions on both even and odd canvas sizes", () => {
    const evenLandscape = computeViewportLayout(1472, 988, "split", true, 1472);
    expect(evenLandscape.sideBySide).toBe(true);
    expect(evenLandscape.director).toBeNull();
    expect(evenLandscape.cameraA.w).toBe(735);
    expect(evenLandscape.cameraB?.w).toBe(735);
    expect(evenLandscape.cameraA.w).toBe(evenLandscape.cameraB?.w);
    expect(evenLandscape.cameraA.h).toBe(evenLandscape.cameraB?.h);
    expect(evenLandscape.divider).toEqual({ x: 735, y: 0, w: 2, h: 988 });

    const mobileWideCanvas = computeViewportLayout(412, 364, "cam", true, 412);
    expect(mobileWideCanvas.sideBySide).toBe(true);
    expect(mobileWideCanvas.cameraA.w).toBe(mobileWideCanvas.cameraB?.w);

    const portrait = computeViewportLayout(720, 1400, "cam", true, 412);
    expect(portrait.sideBySide).toBe(false);
    expect(portrait.cameraA.h).toBe(699);
    expect(portrait.cameraB).toEqual({ x: 0, y: 0, w: 720, h: 699 });
    expect(portrait.divider).toEqual({ x: 0, y: 699, w: 720, h: 2 });
  });
});

describe("CameraLabEngine playback time stepping", () => {
  test("clamps cleanly at t=1 when loop is false and wraps when loop is true", () => {
    const mid = advancePlaybackTime(0.5, 500, 4, 1, false);
    expect(mid.nextT).toBeCloseTo(0.625, 4);
    expect(mid.reachedEnd).toBe(false);

    const end = advancePlaybackTime(0.95, 500, 4, 1, false);
    expect(end.nextT).toBe(1);
    expect(end.reachedEnd).toBe(true);

    const looped = advancePlaybackTime(0.95, 500, 4, 1, true);
    expect(looped.nextT).toBeCloseTo(0.075, 4);
    expect(looped.reachedEnd).toBe(false);
  });
});

describe("CameraLabEngine gimbal-lock orientation math", () => {
  const quat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const tgt = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const up = new THREE.Vector3();
  const mat = new THREE.Matrix4();
  const rollQ = new THREE.Quaternion();

  test("switches up axis cleanly when pitch exceeds 85 deg without NaN", () => {
    const res = computeCameraOrientation(
      [0, 5.8, 0.02],
      [0, 0.9, 0],
      0,
      quat,
      pos,
      tgt,
      fwd,
      up,
      mat,
      rollQ,
    );
    expect(res.gimbalLocked).toBe(true);
    expect(Number.isFinite(quat.x)).toBe(true);
    expect(Number.isFinite(quat.y)).toBe(true);
    expect(Number.isFinite(quat.z)).toBe(true);
    expect(Number.isFinite(quat.w)).toBe(true);

    const worldForward = new THREE.Vector3(0, 0, -1).applyQuaternion(quat);
    expect(worldForward.y).toBeLessThan(-0.99);

    const worldUp = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
    expect(worldUp.z).toBeLessThan(-0.99);
  });

  test("applies Dutch roll around forward view axis on level and top-down shots", () => {
    const level = computeCameraOrientation(
      [0, 1.5, 3],
      [0, 1.5, 0],
      25,
      quat,
      pos,
      tgt,
      fwd,
      up,
      mat,
      rollQ,
    );
    expect(level.gimbalLocked).toBe(false);
    const tiltedUp = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
    expect(tiltedUp.x).toBeGreaterThan(0.35);
    expect(tiltedUp.y).toBeGreaterThan(0.85);
    expect(Math.abs(tiltedUp.z)).toBeLessThan(1e-5);
  });
});

describe("CameraLabEngine adaptive DPR ladder", () => {
  test("caps Pixel 6 mobile at 1.75, steps down after >18.5ms for 1.5s, and recovers after <14.5ms for 6s", () => {
    const ladder = createDprLadder(true, 2.625);
    expect(ladder.rungs).toEqual([1.75, 1.5, 1.25, 1.0]);
    expect(ladder.rungs[ladder.rungIndex]).toBe(1.75);

    let dpr = 1.75;
    for (let i = 0; i < 40; i++) {
      dpr = stepDprLadder(ladder, 24, 50).dpr;
    }
    expect(dpr).toBe(1.5);

    for (let i = 0; i < 40; i++) {
      dpr = stepDprLadder(ladder, 24, 50).dpr;
    }
    expect(dpr).toBe(1.25);

    for (let i = 0; i < 160; i++) {
      dpr = stepDprLadder(ladder, 10, 50).dpr;
    }
    expect(dpr).toBe(1.5);
  });

  test("caps desktop at 2.0", () => {
    const ladder = createDprLadder(false, 3.0);
    expect(ladder.rungs).toEqual([2.0, 1.5, 1.25, 1.0]);
  });
});

describe("PostFx CoC optical blur math", () => {
  test("bypasses deep focus f/16 and activates strong bokeh at f/1.4", () => {
    const deep = computeCocParams(46, 3.6, 16, 915);
    expect(deep.active).toBe(false);
    expect(deep.dofStrength).toBe(0);

    const shallow = computeCocParams(22, 2.55, 1.4, 915);
    expect(shallow.active).toBe(true);
    expect(shallow.pxRadiusInf).toBeGreaterThan(10);
    expect(shallow.cocScale).toBeGreaterThan(1.5);
    expect(shallow.maxRadiusUv).toBeGreaterThan(0.01);

    const medium = computeCocParams(32, 3.0, 2.8, 915);
    expect(shallow.pxRadiusInf).toBeGreaterThan(medium.pxRadiusInf * 3);
  });
});

describe("CameraLabEngine compare pairing guard", () => {
  test("never pairs a preset with itself and prefers preset.compareWith when refreshing", () => {
    for (const preset of PRESETS) {
      const resolvedSelf = resolveComparePresetId(preset, preset.id);
      expect(resolvedSelf).not.toBe(preset.id);

      const resolvedNull = resolveComparePresetId(preset, null);
      expect(resolvedNull).not.toBe(preset.id);
      if (preset.compareWith) {
        expect(resolvedNull).toBe(preset.compareWith);
      }
    }

    const shallow = PRESET_BY_ID["shallow-dof"];
    expect(resolveComparePresetId(shallow, null)).toBe("deep-focus");
    expect(resolveComparePresetId(shallow, "dolly-in")).toBe("dolly-in");
    expect(resolveComparePresetId(shallow, "shallow-dof")).toBe("deep-focus");
  });
});
