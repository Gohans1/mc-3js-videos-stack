import { describe, expect, test } from "bun:test";
import { fovOf } from "film-kit/lens";

import presetsManifest from "../public/presets.json";
import {
  CATEGORIES,
  createEmptyCameraSample,
  mayaWorldX,
  PARAM_DEFS,
  PRESET_BY_ID,
  PRESETS,
  PRESETS_BY_CATEGORY,
  resolveParams,
  sampleVelocityCurve,
  serializePresetsManifest,
} from "./presets";

const SAMPLE_TIMES = [0, 0.25, 0.5, 0.75, 1] as const;
const RAD = Math.PI / 180;

const apparentHeightAtMaya = (pos: readonly [number, number, number], fovDeg: number): number => {
  const dist = Math.hypot(pos[0], pos[1] - 1.46, pos[2]);
  return 1 / (2 * dist * Math.tan((fovDeg * RAD) / 2));
};

describe("Camera Lab presets registry", () => {
  test("contains all 50 presets across 6 categories with expected counts", () => {
    expect(CATEGORIES.map((c) => c.id)).toEqual([
      "angle",
      "size",
      "framing",
      "motion",
      "speed",
      "lens",
    ]);
    expect(PRESETS.length).toBe(50);
    expect(PRESETS_BY_CATEGORY.angle.length).toBe(8);
    expect(PRESETS_BY_CATEGORY.size.length).toBe(8);
    expect(PRESETS_BY_CATEGORY.framing.length).toBe(8);
    expect(PRESETS_BY_CATEGORY.motion.length).toBe(10);
    expect(PRESETS_BY_CATEGORY.speed.length).toBe(8);
    expect(PRESETS_BY_CATEGORY.lens.length).toBe(8);
  });

  test("has unique preset ids, valid compareWith links, and zero label substring collisions", () => {
    const ids = new Set<string>();
    const labels: string[] = [];
    for (const preset of PRESETS) {
      expect(ids.has(preset.id)).toBe(false);
      ids.add(preset.id);
      labels.push(preset.label);
      if (preset.compareWith) {
        expect(PRESET_BY_ID[preset.compareWith].id).toBe(preset.compareWith);
        expect(preset.compareWith).not.toBe(preset.id);
      }
      expect(preset.controls.length).toBeGreaterThan(0);
      expect(preset.controls.length).toBeLessThanOrEqual(3);
      for (const key of preset.controls) {
        expect(PARAM_DEFS[key].key).toBe(key);
      }
    }

    const allLabels = [...CATEGORIES.map((c) => c.label), ...labels];
    for (let i = 0; i < allLabels.length; i++) {
      const a = allLabels[i]!.toLowerCase();
      for (let j = 0; j < allLabels.length; j++) {
        if (i === j) continue;
        const b = allLabels[j]!.toLowerCase();
        expect(b.includes(a)).toBe(false);
      }
    }
  });

  test("evaluates finite values across all 50 presets at t = 0, 0.25, 0.5, 0.75, 1", () => {
    const out = createEmptyCameraSample();
    for (const preset of PRESETS) {
      const params = resolveParams(preset);
      const prompt = preset.directorPrompt(params);
      expect(prompt.length).toBeGreaterThan(10);

      for (const t of SAMPLE_TIMES) {
        preset.evaluate(t, params, out);
        for (let i = 0; i < 3; i++) {
          expect(Number.isFinite(out.pos[i])).toBe(true);
          expect(Number.isFinite(out.target[i])).toBe(true);
        }
        expect(Number.isFinite(out.fov)).toBe(true);
        expect(out.fov).toBeGreaterThanOrEqual(6);
        expect(out.fov).toBeLessThanOrEqual(110);
        expect(Number.isFinite(out.rollDeg)).toBe(true);
        expect(Number.isFinite(out.focusDist)).toBe(true);
        expect(out.focusDist).toBeGreaterThan(0);
        expect(Number.isFinite(out.fstop)).toBe(true);
        expect(out.fstop).toBeGreaterThanOrEqual(1.2);
        expect(Number.isFinite(out.motionBlur[0])).toBe(true);
        expect(Number.isFinite(out.motionBlur[1])).toBe(true);
        expect(Number.isFinite(out.cutFlash)).toBe(true);
        expect(Number.isFinite(out.speedNorm)).toBe(true);
        expect(out.speedNorm).toBeGreaterThanOrEqual(0);
        expect(out.speedNorm).toBeLessThanOrEqual(1);
        expect(Number.isFinite(out.actorProgress)).toBe(true);
        expect(out.actorProgress).toBeGreaterThanOrEqual(0);
        expect(out.actorProgress).toBeLessThanOrEqual(1);
      }
    }
  });

  test("dolly zoom preserves Maya apparent height while shifting distance and FOV", () => {
    const preset = PRESET_BY_ID["dolly-zoom"];
    const params = resolveParams(preset);
    const out = createEmptyCameraSample();
    const heights: number[] = [];
    const dists: number[] = [];
    const fovs: number[] = [];

    for (const t of SAMPLE_TIMES) {
      preset.evaluate(t, params, out);
      const dist = Math.hypot(out.pos[0], out.pos[1] - 1.5, out.pos[2]);
      heights.push(1 / (2 * dist * Math.tan((out.fov * RAD) / 2)));
      dists.push(dist);
      fovs.push(out.fov);
    }

    for (const h of heights) {
      expect(Math.abs(h - heights[0]!)).toBeLessThan(1e-4);
    }
    expect(fovs[0]!).toBeGreaterThan(fovs[4]! + 15);
    expect(dists[4]!).toBeGreaterThan(dists[0]! + 2);
  });

  test("wide, normal, and telephoto presets maintain Maya apparent height via distanceToFill", () => {
    const out = createEmptyCameraSample();
    const wide = PRESET_BY_ID["wide-fov"];
    const normal = PRESET_BY_ID["normal-fov"];
    const tele = PRESET_BY_ID["telephoto-fov"];

    wide.evaluate(0.25, resolveParams(wide), out);
    const hWide = apparentHeightAtMaya(out.pos, out.fov);
    const zWide = out.pos[2];

    normal.evaluate(0.25, resolveParams(normal), out);
    const hNormal = apparentHeightAtMaya(out.pos, out.fov);
    const zNormal = out.pos[2];

    tele.evaluate(0.25, resolveParams(tele), out);
    const hTele = apparentHeightAtMaya(out.pos, out.fov);
    const zTele = out.pos[2];

    expect(Math.abs(hWide - hNormal)).toBeLessThan(0.02);
    expect(Math.abs(hNormal - hTele)).toBeLessThan(0.02);
    expect(zTele).toBeGreaterThan(zNormal * 2);
    expect(zNormal).toBeGreaterThan(zWide * 2);
    expect(fovOf(20)).toBeGreaterThan(fovOf(105) * 4);
  });

  test("rack focus sweeps focus distance across watch, Maya, and colonnade planes", () => {
    const preset = PRESET_BY_ID["rack-focus"];
    const params = resolveParams(preset);
    const out = createEmptyCameraSample();

    preset.evaluate(0, params, out);
    const dNear = out.focusDist;
    preset.evaluate(0.5, params, out);
    const dMid = out.focusDist;
    preset.evaluate(1, params, out);
    const dFar = out.focusDist;

    expect(dNear).toBeLessThan(2.0);
    expect(dMid).toBeGreaterThan(3.4);
    expect(dMid).toBeLessThan(4.2);
    expect(dFar).toBeGreaterThan(8.5);
    expect(out.fstop).toBeLessThanOrEqual(2);
  });

  test("match speed tracks Maya velocity continuously along X", () => {
    const preset = PRESET_BY_ID["match-speed"];
    const params = resolveParams(preset);
    const out = createEmptyCameraSample();

    preset.evaluate(0, params, out);
    const xStart = out.pos[0];
    const mayaStart = mayaWorldX(out.actorProgress);

    preset.evaluate(0.5, params, out);
    const xMid = out.pos[0];
    const mayaMid = mayaWorldX(out.actorProgress);

    preset.evaluate(1, params, out);
    const xEnd = out.pos[0];
    const mayaEnd = mayaWorldX(out.actorProgress);

    expect(Math.abs(xStart - mayaStart)).toBeLessThan(0.01);
    expect(Math.abs(xMid - mayaMid)).toBeLessThan(0.01);
    expect(Math.abs(xEnd - mayaEnd)).toBeLessThan(0.01);
    expect(xEnd - xStart).toBeGreaterThan(6);
  });

  test("match cut and hard cut switch cleanly at midpoint, and POV toggles head/hands", () => {
    const out = createEmptyCameraSample();
    const matchCut = PRESET_BY_ID["match-cut"];
    matchCut.evaluate(0.49, resolveParams(matchCut), out);
    expect(out.sceneMode).toBe("stage");
    expect(out.pos[1]).toBeGreaterThanOrEqual(0.5);
    matchCut.evaluate(0.51, resolveParams(matchCut), out);
    expect(out.sceneMode).toBe("match-ring");
    expect(out.cutFlash).toBeGreaterThan(0.5);
    expect(out.pos[1]).toBeGreaterThanOrEqual(0.5);
    matchCut.evaluate(1, resolveParams(matchCut), out);
    expect(out.pos[1]).toBeGreaterThanOrEqual(0.5);

    const pov = PRESET_BY_ID.pov;
    pov.evaluate(0.5, resolveParams(pov), out);
    expect(out.hideHeroHead).toBe(true);
    expect(out.showPovHands).toBe(true);

    const curve = sampleVelocityCurve(PRESET_BY_ID["speed-ramp"], resolveParams(PRESET_BY_ID["speed-ramp"]), 24);
    expect(curve.length).toBe(24);
    const maxSpeed = Math.max(...curve.map((c) => c.speedNorm));
    expect(maxSpeed).toBeGreaterThan(curve[0]!.speedNorm * 2);
  });

  test("ots keeps Maya unobstructed beside Leo and rack-focus frames brass watch in frustum", () => {
    const out = createEmptyCameraSample();
    const ots = PRESET_BY_ID.ots;
    ots.evaluate(0.25, resolveParams(ots), out);
    const camToMayaX = -out.pos[0];
    const camToMayaZ = -out.pos[2];
    const len = Math.hypot(camToMayaX, camToMayaZ);
    const fx = camToMayaX / len;
    const fz = camToMayaZ / len;
    const dxLeo = 1.35 - out.pos[0];
    const dzLeo = 0.9 - out.pos[2];
    const projDepth = dxLeo * fx + dzLeo * fz;
    const perpOffset = Math.abs(dxLeo * -fz + dzLeo * fx);
    expect(projDepth).toBeGreaterThan(0.4);
    expect(perpOffset).toBeGreaterThan(0.18);

    const rack = PRESET_BY_ID["rack-focus"];
    rack.evaluate(0, resolveParams(rack), out);
    const fRawX = out.target[0] - out.pos[0];
    const fRawY = out.target[1] - out.pos[1];
    const fRawZ = out.target[2] - out.pos[2];
    const fLen = Math.hypot(fRawX, fRawY, fRawZ);
    const rfX = fRawX / fLen;
    const rfY = fRawY / fLen;
    const rfZ = fRawZ / fLen;
    const rx = -rfZ;
    const rz = rfX;
    const rLen = Math.hypot(rx, rz);
    const rightX = rx / rLen;
    const rightZ = rz / rLen;
    const upX = -rightZ * rfY;
    const upY = rightZ * rfX - rightX * rfZ;
    const upZ = rightX * rfY;
    const dwX = -0.85 - out.pos[0];
    const dwY = 0.92 - out.pos[1];
    const dwZ = 2.2 - out.pos[2];
    const watchDepth = dwX * rfX + dwY * rfY + dwZ * rfZ;
    const watchX = dwX * rightX + dwZ * rightZ;
    const watchY = dwX * upX + dwY * upY + dwZ * upZ;
    const halfV = watchDepth * Math.tan((out.fov * RAD) / 2);
    const halfH = halfV * (16 / 9);
    expect(watchDepth).toBeGreaterThan(1.0);
    expect(Math.abs(watchX)).toBeLessThan(halfH * 0.75);
    expect(Math.abs(watchY)).toBeLessThan(halfV * 0.75);
  });

  test("public/presets.json matches PRESETS registry 1:1", () => {
    const expected = serializePresetsManifest();
    expect(presetsManifest.count).toBe(PRESETS.length);
    expect(presetsManifest.presets.map((p) => p.id)).toEqual(expected.presets.map((p) => p.id));
    expect(presetsManifest.presets.map((p) => p.label)).toEqual(expected.presets.map((p) => p.label));
    expect(presetsManifest.categories.map((c) => c.id)).toEqual(expected.categories.map((c) => c.id));
  });
});
