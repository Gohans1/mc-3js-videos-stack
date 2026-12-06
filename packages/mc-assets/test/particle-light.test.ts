import { expect, test } from "bun:test";

import * as THREE from "three";

import { particleLighting } from "../src/particle-light";
import { lightmap, type SkyState } from "../src/sky";

const state = {
  ambientLight: [0, 0, 0],
  skyLightColor: [0.2, 0.3, 0.5],
  skyLightFactor: 0.5,
  blockLightTint: [1, 0.5, 0.25],
} as SkyState;

test("half emission interpolates warm block light while preserving the local sky level", () => {
  const sample = particleLighting({ sky: { state }, levels: () => ({ sky: 4, block: 3 }) });
  const below = lightmap(state, 4, 10);
  const above = lightmap(state, 4, 11);
  const encoded = below.map(
    (value, i) => (Math.round(value * 255) + Math.round(above[i]! * 255)) / 510,
  ) as [number, number, number];
  const expected = new THREE.Color().setRGB(...encoded, THREE.SRGBColorSpace);
  const actual = sample({ x: 0, y: 5, z: 0 }, 0, 5, 0, 0.5, true);
  expect(actual.r).toBeCloseTo(expected.r, 12);
  expect(actual.g).toBeCloseTo(expected.g, 12);
  expect(actual.b).toBeCloseTo(expected.b, 12);
});

test("light levels use the current tick's block while custom colors use the rendered position", () => {
  const tickPosition = { x: 1.1, y: 5.2, z: -0.1 };
  const renderedPosition = [0.95, 4.9, 0.05] as const;
  const torchlight = new THREE.Color(1, 0.5, 0.25);
  const sampleLevels = particleLighting({
    sky: { state },
    levels: (x, y, z) => ({ sky: 0, block: x === 1 && y === 5 && z === -1 ? 15 : 0 }),
  });
  const sampleColor = particleLighting((x, y, z) =>
    x === 0.95 && y === 4.9 && z === 0.05 ? torchlight : new THREE.Color(0),
  );

  expect(sampleLevels(tickPosition, ...renderedPosition, 0, false).r).toBeCloseTo(1, 12);
  expect(sampleColor(tickPosition, ...renderedPosition, 0, false)).toEqual(torchlight);
});

test("custom particle lighting accepts hex callbacks and CSS colors in the working color space", () => {
  const at = { x: 0, y: 0, z: 0 };
  const glow = 0.35;
  const white = new THREE.Color(0xffffff);
  for (const source of [() => 0xffaa88, 0, "#ffaa88"] as const) {
    const value = typeof source === "function" ? source() : source;
    const actual = particleLighting(source)(at, 0, 0, 0, glow, false);
    expect(actual.toArray()).toEqual(new THREE.Color(value).lerp(white, glow).toArray());
  }
});
