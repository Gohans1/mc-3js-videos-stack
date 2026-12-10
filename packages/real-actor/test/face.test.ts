import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { mouthFromCues, setFace } from "../src/face";

function withShapes(names: string[]) {
  const mesh = new THREE.Mesh();
  mesh.morphTargetDictionary = Object.fromEntries(names.map((n, i) => [n, i]));
  mesh.morphTargetInfluences = names.map(() => 0);
  return mesh;
}

const weight = (mesh: THREE.Mesh, name: string) =>
  mesh.morphTargetInfluences![mesh.morphTargetDictionary![name]!];

describe("setFace poses every part that carries a face shape", () => {
  function face() {
    const parts = {
      body: withShapes(["browInnerUp", "jawOpen", "mouthSmileLeft"]),
      brows: withShapes(["browInnerUp"]),
      teeth: withShapes(["jawOpen"]),
    };
    const person = new THREE.Group().add(...Object.values(parts));
    return { person, parts };
  }

  test("a raised brow moves the skin and the eyebrow hairs together", () => {
    const { person, parts } = face();
    setFace(person, { browInnerUp: 0.8, jawOpen: 0.5 });
    expect([weight(parts.body, "browInnerUp"), weight(parts.brows, "browInnerUp")]).toEqual([
      0.8, 0.8,
    ]);
    expect(weight(parts.teeth, "jawOpen")).toBe(0.5);
  });

  test("shapes left out return to rest, so any frame can be set on its own", () => {
    const { person, parts } = face();
    setFace(person, { mouthSmileLeft: 1, jawOpen: 1 });
    setFace(person, { browInnerUp: 1 });
    expect([weight(parts.body, "mouthSmileLeft"), weight(parts.teeth, "jawOpen")]).toEqual([0, 0]);
  });

  test("a misspelt shape fails and names the real ones", () => {
    const { person } = face();
    expect(() => setFace(person, { mouthSmile: 1 })).toThrow(/mouthSmile.*mouthSmileLeft/);
  });
});

describe("mouthFromCues turns Rhubarb mouth cues into visemes", () => {
  const cues: [number, string][] = [
    [1, "D"],
    [1.5, "B"],
    [2, "X"],
  ];

  test("a held wide-open D is the aa viseme, a clenched B is SS", () => {
    expect(mouthFromCues(cues, 1.2)).toEqual({ viseme_aa: 1 });
    expect(mouthFromCues(cues, 1.7)).toEqual({ viseme_SS: 1 });
  });

  test("before speech and in an X rest the mouth has no shape", () => {
    expect(mouthFromCues(cues, 0.5)).toEqual({});
    expect(mouthFromCues(cues, 3)).toEqual({});
  });

  test("the mouth starts moving into the next shape just before its cue", () => {
    const mouth = mouthFromCues(cues, 1.49);
    expect(mouth.viseme_aa).toBeGreaterThan(0);
    expect(mouth.viseme_SS).toBeGreaterThan(0);
    expect(mouth.viseme_aa! + mouth.viseme_SS!).toBeCloseTo(1);
  });

  test("duplicate timestamps blend smoothly into the active cue without NaN", () => {
    const dupes: [number, string][] = [
      [0.5, "A"],
      [1, "D"],
      [1, "B"],
      [2, "X"],
    ];

    const approaching = mouthFromCues(dupes, 0.99);
    expect(approaching.viseme_PP).toBeGreaterThan(0);
    expect(approaching.viseme_SS).toBeGreaterThan(0);
    expect(approaching.viseme_aa).toBeUndefined();
    expect(approaching.viseme_PP! + approaching.viseme_SS!).toBeCloseTo(1);

    const exact = mouthFromCues(dupes, 1);
    expect(exact).toEqual({ viseme_SS: 1 });
    expect(Object.values(exact).every(Number.isFinite)).toBe(true);
  });

  test("subnormal cue spacing never divides by zero or jumps early", () => {
    const tiny: [number, string][] = [
      [0, "D"],
      [Number.MIN_VALUE, "B"],
    ];
    expect(mouthFromCues(tiny, 0)).toEqual({ viseme_aa: 1 });
    expect(mouthFromCues(tiny, Number.MIN_VALUE)).toEqual({ viseme_SS: 1 });
  });
});
