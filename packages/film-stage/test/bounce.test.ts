import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { capSkySun } from "../src/bounce";

const luminance = (d: ArrayLike<number>, p: number) =>
  0.2126 * d[4 * p]! + 0.7152 * d[4 * p + 1]! + 0.0722 * d[4 * p + 2]!;

function skyWithSun() {
  const pixels = 2000;
  const data = new Float32Array(pixels * 4);
  for (let p = 0; p < pixels - 1; p++) data.set([1 + p / pixels, 1 + p / pixels, 1.2, 1], 4 * p);
  data.set([50000, 40000, 30000, 1], 4 * (pixels - 1));
  const sky = new THREE.DataTexture(data, pixels, 1, THREE.RGBAFormat, THREE.FloatType);
  return { sky, data, sun: pixels - 1 };
}

describe("capSkySun keeps the HDRI's sun out of baked bounce light", () => {
  test("only the sun is dimmed, down to the sky's own brightest level, keeping its colour", () => {
    const { sky, data, sun } = skyWithSun();
    const before = data.slice();
    capSkySun(sky);
    expect(luminance(data, sun)).toBeLessThan(2.2);
    expect(data[4 * sun]! / data[4 * sun + 2]!).toBeCloseTo(50000 / 30000, 4);
    expect(Array.from(data.subarray(0, 4 * sun))).toEqual(Array.from(before.subarray(0, 4 * sun)));
  });

  test("restoring gives the exact original sky back", () => {
    const { sky, data } = skyWithSun();
    const before = data.slice();
    capSkySun(sky)();
    expect(Array.from(data)).toEqual(Array.from(before));
  });

  test("half-float HDRIs from HDRLoader are capped the same way", () => {
    const { data, sun } = skyWithSun();
    const half = new Uint16Array(data.length).map((_, i) => THREE.DataUtils.toHalfFloat(data[i]!));
    const sky = new THREE.DataTexture(
      half,
      data.length / 4,
      1,
      THREE.RGBAFormat,
      THREE.HalfFloatType,
    );
    capSkySun(sky);
    const back = Array.from(half, (h) => THREE.DataUtils.fromHalfFloat(h));
    expect(luminance(back, sun)).toBeLessThan(2.2);
  });
});
