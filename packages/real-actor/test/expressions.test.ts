import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import {
  ARKIT_EXPRESSIONS,
  bilateral,
  blendExpressions,
  chatterVisemes,
  composeFace,
  EXPRESSION_PRESET_IDS,
  gazeWeights,
  scaleExpression,
} from "../src/expressions";
import { mouthFromCues, setFace } from "../src/face";

const STANDARD_ARKIT_SHAPES = new Set([
  "eyeBlinkLeft",
  "eyeBlinkRight",
  "eyeLookDownLeft",
  "eyeLookDownRight",
  "eyeLookInLeft",
  "eyeLookInRight",
  "eyeLookOutLeft",
  "eyeLookOutRight",
  "eyeLookUpLeft",
  "eyeLookUpRight",
  "eyeSquintLeft",
  "eyeSquintRight",
  "eyeWideLeft",
  "eyeWideRight",
  "jawForward",
  "jawLeft",
  "jawRight",
  "jawOpen",
  "mouthClose",
  "mouthFunnel",
  "mouthPucker",
  "mouthLeft",
  "mouthRight",
  "mouthSmileLeft",
  "mouthSmileRight",
  "mouthFrownLeft",
  "mouthFrownRight",
  "mouthDimpleLeft",
  "mouthDimpleRight",
  "mouthStretchLeft",
  "mouthStretchRight",
  "mouthRollLower",
  "mouthRollUpper",
  "mouthShrugLower",
  "mouthShrugUpper",
  "mouthPressLeft",
  "mouthPressRight",
  "mouthLowerDownLeft",
  "mouthLowerDownRight",
  "mouthUpperUpLeft",
  "mouthUpperUpRight",
  "browDownLeft",
  "browDownRight",
  "browInnerUp",
  "browOuterUpLeft",
  "browOuterUpRight",
  "cheekPuff",
  "cheekSquintLeft",
  "cheekSquintRight",
  "noseSneerLeft",
  "noseSneerRight",
  "tongueOut",
]);

describe("ARKIT_EXPRESSIONS catalog", () => {
  test("contains all 28 calibrated presets with valid ARKit names and [0, 1] weights", () => {
    expect(EXPRESSION_PRESET_IDS.length).toBe(28);
    expect(new Set(EXPRESSION_PRESET_IDS).size).toBe(28);
    expect(Object.keys(ARKIT_EXPRESSIONS)).toEqual([...EXPRESSION_PRESET_IDS]);

    for (const id of EXPRESSION_PRESET_IDS) {
      const weights = ARKIT_EXPRESSIONS[id];
      for (const [shape, value] of Object.entries(weights)) {
        expect(STANDARD_ARKIT_SHAPES.has(shape)).toBe(true);
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
      if (id !== "neutral") {
        expect(Object.keys(weights).length).toBeGreaterThan(0);
      }
    }
    expect(ARKIT_EXPRESSIONS.neutral).toEqual({});
  });

  test("distinguishes calibrated emotions without extreme teeth-clipping defaults", () => {
    expect(ARKIT_EXPRESSIONS.smile.mouthSmileLeft!).toBeGreaterThan(
      ARKIT_EXPRESSIONS.calm.mouthSmileLeft!,
    );
    expect(ARKIT_EXPRESSIONS.laugh.jawOpen!).toBeGreaterThan(0.2);
    expect(ARKIT_EXPRESSIONS.smile.jawOpen ?? 0).toBeLessThan(0.1);
    expect(ARKIT_EXPRESSIONS.holdBreath.cheekPuff!).toBeGreaterThan(0.5);
    expect(ARKIT_EXPRESSIONS.angry.browDownLeft!).toBeGreaterThan(0.5);
  });
});

describe("bilateral, scaleExpression, and blendExpressions", () => {
  test("bilateral expands base shape into clamped Left and Right pairs", () => {
    expect(bilateral("mouthSmile", 0.6)).toEqual({
      mouthSmileLeft: 0.6,
      mouthSmileRight: 0.6,
    });
    expect(bilateral("eyeBlink", 1.8)).toEqual({
      eyeBlinkLeft: 1,
      eyeBlinkRight: 1,
    });
    expect(bilateral("eyeBlink", -0.2)).toEqual({
      eyeBlinkLeft: 0,
      eyeBlinkRight: 0,
    });
  });

  test("scaleExpression scales linearly within [0, 1] and returns empty for non-positive scale", () => {
    const base = { mouthSmileLeft: 0.6, jawOpen: 0.8 };
    expect(scaleExpression(base, 0.5)).toEqual({ mouthSmileLeft: 0.3, jawOpen: 0.4 });
    expect(scaleExpression(base, 2)).toEqual({ mouthSmileLeft: 1, jawOpen: 1 });
    expect(scaleExpression(base, 0)).toEqual({});
    expect(scaleExpression(base, -1)).toEqual({});
    expect(base).toEqual({ mouthSmileLeft: 0.6, jawOpen: 0.8 });
  });

  test("blendExpressions interpolates between presets and custom weights with clamped t", () => {
    expect(blendExpressions("neutral", "smile", 0)).toEqual({});
    expect(blendExpressions("neutral", "smile", 1)).toEqual(ARKIT_EXPRESSIONS.smile);

    const mid = blendExpressions(
      { jawOpen: 0.2, mouthSmileLeft: 0.8 },
      { jawOpen: 0.6, browInnerUp: 0.4 },
      0.5,
    );
    expect(mid.jawOpen!).toBeCloseTo(0.4, 6);
    expect(mid.mouthSmileLeft!).toBeCloseTo(0.4, 6);
    expect(mid.browInnerUp!).toBeCloseTo(0.2, 6);

    expect(blendExpressions("calm", "angry", -0.5)).toEqual(ARKIT_EXPRESSIONS.calm);
    expect(blendExpressions("calm", "angry", 1.5)).toEqual(ARKIT_EXPRESSIONS.angry);
  });

  test("blendExpressions throws a descriptive error on unknown preset name", () => {
    expect(() =>
      blendExpressions("nonexistent_mood" as unknown as "neutral", "smile", 0.5),
    ).toThrow(/nonexistent_mood/);
  });
});

describe("gazeWeights", () => {
  test("maps horizontal yaw symmetrically to anatomically opposing In/Out shapes", () => {
    const left = gazeWeights(-0.6, 0);
    expect(left.eyeLookOutLeft).toBeCloseTo(0.6, 6);
    expect(left.eyeLookInRight).toBeCloseTo(0.6, 6);
    expect(left.eyeLookInLeft).toBeUndefined();
    expect(left.eyeLookOutRight).toBeUndefined();

    const right = gazeWeights(0.45, 0);
    expect(right.eyeLookInLeft).toBeCloseTo(0.45, 6);
    expect(right.eyeLookOutRight).toBeCloseTo(0.45, 6);
    expect(right.eyeLookOutLeft).toBeUndefined();
    expect(right.eyeLookInRight).toBeUndefined();
  });

  test("maps vertical pitch and clamps out-of-range inputs", () => {
    expect(gazeWeights(0, 0)).toEqual({});
    expect(gazeWeights(2, 1.5)).toEqual({
      eyeLookInLeft: 1,
      eyeLookOutRight: 1,
      eyeLookUpLeft: 1,
      eyeLookUpRight: 1,
    });
    expect(gazeWeights(0, -0.7)).toEqual({
      eyeLookDownLeft: 0.7,
      eyeLookDownRight: 0.7,
    });
  });
});

describe("chatterVisemes", () => {
  test("is deterministic and seek-independent across forward and backward time scrubs", () => {
    const firstAtT = chatterVisemes(2.35, { rate: 7, seed: 3 });
    const later = chatterVisemes(14.8, { rate: 7, seed: 3 });
    const scrubbedBack = chatterVisemes(2.35, { rate: 7, seed: 3 });

    expect(scrubbedBack).toEqual(firstAtT);
    expect(later).not.toEqual({});

    const visemeKeys = Object.keys(firstAtT).filter((k) => k.startsWith("viseme_"));
    expect(visemeKeys.length).toBeLessThanOrEqual(1);
    for (const v of Object.values(firstAtT)) {
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  test("returns empty when inactive and produces distinct patterns per seed", () => {
    expect(chatterVisemes(1.2, { active: 0 })).toEqual({});
    const a = chatterVisemes(1.07, { seed: 1 });
    const b = chatterVisemes(1.07, { seed: 9 });
    expect(a).not.toEqual(b);
  });
});

describe("composeFace", () => {
  test("merges layers, ignores nullish entries, clamps [0, 1], and resolves jawOpen/mouthClose conflict", () => {
    const lowJaw = composeFace(
      "holdBreath",
      null,
      undefined,
      gazeWeights(-0.5, 0.2),
      { mouthClose: 0.2 },
    );
    expect(lowJaw.cheekPuff).toBeCloseTo(0.95, 6);
    expect(lowJaw.mouthClose).toBeCloseTo(0.65, 6);
    expect(lowJaw.eyeLookOutLeft).toBeCloseTo(0.5, 6);

    const highJaw = composeFace("holdBreath", { jawOpen: 0.85, mouthClose: 0.5 });
    expect(highJaw.jawOpen).toBeCloseTo(0.85, 6);
    expect(highJaw.mouthClose ?? 0).toBe(0);

    const midJaw = composeFace({ jawOpen: 0.4, mouthClose: 0.8 });
    expect(midJaw.mouthClose!).toBeGreaterThan(0);
    expect(midJaw.mouthClose!).toBeLessThan(0.8);
  });

  test("damps eyeWide during eyeBlink and drives real Three.js morph targets via setFace", () => {
    const blinking = composeFace("panic", { eyeBlinkLeft: 1, eyeBlinkRight: 1 });
    expect(blinking.eyeBlinkLeft).toBe(1);
    expect(blinking.eyeWideLeft ?? 0).toBe(0);
    expect(blinking.eyeWideRight ?? 0).toBe(0);

    const cues = mouthFromCues([[0, "D"]], 0.2);
    const composed = composeFace("smile", gazeWeights(0.3, -0.2), cues);
    const shapeNames = [
      ...STANDARD_ARKIT_SHAPES,
      "viseme_aa",
      "viseme_PP",
      "viseme_SS",
      "viseme_E",
      "viseme_O",
      "viseme_U",
      "viseme_FF",
      "viseme_nn",
    ];
    const mesh = new THREE.Mesh();
    mesh.morphTargetDictionary = Object.fromEntries(shapeNames.map((n, i) => [n, i]));
    mesh.morphTargetInfluences = shapeNames.map(() => 0);

    setFace(mesh, composed);
    expect(mesh.morphTargetInfluences[mesh.morphTargetDictionary.viseme_aa!]).toBe(1);
    expect(mesh.morphTargetInfluences[mesh.morphTargetDictionary.mouthSmileLeft!]).toBeCloseTo(
      ARKIT_EXPRESSIONS.smile.mouthSmileLeft!,
      6,
    );
    expect(mesh.morphTargetInfluences.every(Number.isFinite)).toBe(true);
  });
});
