import { describe, expect, test } from "bun:test";

import { fbm, noise2 } from "../src/nature";

const hash = (x: number, y: number) => {
  const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

function noiseWithoutMemory(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const u = (x - ix) * (x - ix) * (3 - 2 * (x - ix));
  const v = (y - iy) * (y - iy) * (3 - 2 * (y - iy));
  const a = hash(ix, iy) * (1 - u) + hash(ix + 1, iy) * u;
  const b = hash(ix, iy + 1) * (1 - u) + hash(ix + 1, iy + 1) * u;
  return (a * (1 - v) + b * v) * 2 - 1;
}

function fbmWithoutMemory(x: number, y: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noiseWithoutMemory(x, y);
    [x, y] = [x * 1.62 + y * 1.18 + 17.3, -x * 1.18 + y * 1.62 - 9.1];
    amp *= 0.5;
  }
  return sum;
}

describe("fbm remembers cell corners without changing a bit", () => {
  test("ordered grids taking turns, far more cells than are remembered, and odd coordinates", () => {
    const points: [number, number][] = [];
    for (let i = 0; i < 120; i++)
      for (let j = 0; j < 120; j++) points.push([j * 0.13 - 7, i * 0.13 - 7], [j * 3.7 - 200, -i * 2.9]);
    const odd = [0, -0, 1, -1, 16, -0.5, 1e9 + 0.25, -3e9, 2 ** 40 + 0.5, 1e300, NaN, Infinity];
    for (const x of odd) for (const y of odd) points.push([x, y]);
    for (const [x, y] of [...points, ...points.toReversed()]) {
      expect(fbm(x, y, 1)).toBe(fbmWithoutMemory(x, y, 1));
      expect(fbm(x, y, 5)).toBe(fbmWithoutMemory(x, y, 5));
      expect(noise2(x, y)).toBe(noiseWithoutMemory(x, y));
    }
  });
});
