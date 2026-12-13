import { describe, expect, spyOn, test } from "bun:test";

import * as THREE from "three";
import { LightProbeGridWebGL } from "three/addons/lighting/LightProbeGridWebGL.js";

import { bakeBounceLight, capSkySun } from "../src/bounce";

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

describe("bakeBounceLight uses fast safe defaults and optional room inset", () => {
  test("defaults to spacing 1.0, bounces 2, cubemapSize 16 and shrinks bounds cleanly with inset", () => {
    const calls: Array<{ options: Record<string, unknown>; size: [number, number, number] }> = [];
    const spy = spyOn(LightProbeGridWebGL.prototype, "bake").mockImplementation(function (
      this: LightProbeGridWebGL,
      _renderer,
      _scene,
      options,
    ) {
      calls.push({
        options: (options ?? {}) as Record<string, unknown>,
        size: [this.boundingBox.max.x - this.boundingBox.min.x, this.boundingBox.max.y - this.boundingBox.min.y, this.boundingBox.max.z - this.boundingBox.min.z],
      });
      return this;
    });
    const scene = new THREE.Scene();
    try {
      const def = bakeBounceLight({} as THREE.WebGLRenderer, scene, {
        center: [0, 1.5, 0],
        size: [8, 3, 6],
      });
      expect(calls[0]?.options).toMatchObject({ cubemapSize: 16, bounces: 2 });
      expect(def.grid.resolution.toArray()).toEqual([8, 3, 6]);
      def.dispose();

      const insetGrid = bakeBounceLight({} as THREE.WebGLRenderer, scene, {
        center: [0, 1.5, 0],
        size: [4, 3, 4],
        inset: 0.25,
        cubemapSize: 8,
        bounces: 1,
      });
      expect(calls[1]?.options).toMatchObject({ cubemapSize: 8, bounces: 1 });
      expect(insetGrid.grid.width).toBeCloseTo(3.5, 5);
      expect(insetGrid.grid.height).toBeCloseTo(2.5, 5);
      expect(insetGrid.grid.depth).toBeCloseTo(3.5, 5);
      insetGrid.dispose();
    } finally {
      spy.mockRestore();
    }
  });
});
