import * as THREE from "three";

import type { SkinProxy } from "./skin-proxy";

const STEEPEST = 0.55;
const STEP_GRADE = [0.6, 1] as const;
const SPAN = 0.05;
const FOLLOWED = [0.02, 0.09] as const;
const EVERY = 2;

export type Ground = (x: number, z: number) => number;

export function restSurface(proxy: SkinProxy, points: Float32Array, ground: Ground, size: number) {
  const samples: number[] = [];
  for (let i = 0, found = 0; i < proxy.count; i++)
    if (proxy.trunk[i] && found++ % EVERY === 0) samples.push(i);
  const span = SPAN * size;
  const grade = (rise: number) => {
    const found = rise / (2 * span);
    return [found, 1 - THREE.MathUtils.smoothstep(Math.abs(found), ...STEP_GRADE)] as const;
  };
  let cx = 0;
  let cz = 0;
  let alongX = 0;
  let alongZ = 0;
  let countedX = 0;
  let countedZ = 0;
  const under: number[] = [];
  for (const i of samples) {
    const x = points[i * 3]!;
    const z = points[i * 3 + 2]!;
    const east = ground(x + span, z);
    const west = ground(x - span, z);
    const north = ground(x, z + span);
    const south = ground(x, z - span);
    under.push((east + west + north + south) / 4);
    const [gx, wx] = grade(east - west);
    const [gz, wz] = grade(north - south);
    cx += x / samples.length;
    cz += z / samples.length;
    alongX += gx * wx;
    alongZ += gz * wz;
    countedX += wx;
    countedZ += wz;
  }
  if (!samples.length) return null;
  const a = THREE.MathUtils.clamp(alongX / Math.max(countedX, 1), -STEEPEST, STEEPEST);
  const b = THREE.MathUtils.clamp(alongZ / Math.max(countedZ, 1), -STEEPEST, STEEPEST);

  const levels = samples
    .map((i, n) => under[n]! - a * (points[i * 3]! - cx) - b * (points[i * 3 + 2]! - cz))
    .sort((p, q) => p - q);
  const bearing = levels.slice(levels.length >> 1);
  const level = bearing.reduce((sum, y) => sum + y / bearing.length, 0);

  const plane: Ground = (x, z) => level + a * (x - cx) + b * (z - cz);
  const height: Ground = (x, z) => {
    const flat = plane(x, z);
    const off = ground(x, z) - flat;
    return flat + off * (1 - THREE.MathUtils.smoothstep(Math.abs(off), FOLLOWED[0] * size, FOLLOWED[1] * size));
  };
  return { a, b, plane, height };
}
