import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import {
  applyLightingRig,
  createLightingRig,
  DEFAULT_LIGHTS,
  softenSunShadow,
} from "../src/lights";

describe("softenSunShadow spreads the sun like an area light across final sub-frames", () => {
  const aimOf = (rig: ReturnType<typeof createLightingRig>) =>
    rig.key.position.clone().sub(rig.key.target.position).normalize();
  const lit = () => {
    const rig = createLightingRig(new THREE.Scene());
    applyLightingRig(rig, DEFAULT_LIGHTS);
    rig.key.target.updateMatrixWorld();
    return rig;
  };

  test("a single sample keeps the sun exactly where the rig put it", () => {
    const rig = lit();
    const before = rig.key.position.clone();
    softenSunShadow(rig, { index: 0, count: 1 }, 4);
    softenSunShadow(rig, undefined, 4);
    expect(rig.key.position.distanceTo(before)).toBe(0);
  });

  test("samples stay inside the sun disc and average back to the rig's aim", () => {
    const rig = lit();
    const aim = aimOf(rig);
    const distance = rig.key.position.distanceTo(rig.key.target.position);
    const base = rig.key.position.clone();
    const count = 16;
    const mean = new THREE.Vector3();
    let widest = 0;
    for (let index = 0; index < count; index++) {
      rig.key.position.copy(base);
      softenSunShadow(rig, { index, count }, 4);
      const dir = aimOf(rig);
      widest = Math.max(widest, THREE.MathUtils.radToDeg(dir.angleTo(aim)));
      expect(rig.key.position.distanceTo(rig.key.target.position)).toBeCloseTo(distance, 6);
      mean.add(dir);
    }
    expect(widest).toBeLessThanOrEqual(2 + 1e-6);
    expect(widest).toBeGreaterThan(1);
    expect(THREE.MathUtils.radToDeg(mean.normalize().angleTo(aim))).toBeLessThan(0.05);
  });
});
