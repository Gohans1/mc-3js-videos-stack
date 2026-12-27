import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit, Mat, V3 } from "../kit";
import { cushion } from "./seat";
import { grid } from "./shell";

const smooth = THREE.MathUtils.smoothstep;

export const creased = (v: THREE.Vector3, seed: number, deep: number) => {
  const [a, b] = [v.x * 15 + seed * 1.7, v.z * 13 + v.y * 14 + seed * 2.9];
  return deep * (1 - 2 * Math.abs(Math.sin(a + 1.6 * Math.sin(b * 0.8)) * Math.sin(b + 1.3 * Math.sin(a * 0.7))));
};

/** Height of somebody lying on their back under the quilt, `z` metres below the top of the head. */
function underneath(x: number, z: number) {
  const legs = smooth(z, 0.85, 1.1);
  const wide = THREE.MathUtils.lerp(0.25, 0.2, legs);
  const high = z < 0.3 ? 0 : z < 0.85 ? 0.285 : THREE.MathUtils.lerp(0.285, 0.24, legs) + 0.07 * Math.exp(-(((z - 1.72) / 0.12) ** 2));
  const between = legs * (1 - smooth(z, 1.5, 1.62)) * 0.035 * Math.exp(-((x / 0.045) ** 2));
  return high * Math.sqrt(Math.max(0, 1 - (Math.abs(x) / (wide + 0.09)) ** 2.4)) - between;
}

interface Quilt {
  w: number;
  /** From and to, metres below the top of the sleeper's head. */
  from: number;
  to: number;
  body?: boolean;
  seed?: number;
  /** Folds of the turned-down top edge, in this cloth. */
  sheet?: Mat;
}

/** A quilt on a bed whose top is y 0; the sleeper's head is at z 0 and the feet towards -z. */
export function quilt(k: Kit, mat: Mat, { w, from, to, body = false, seed = 1, sheet = "fabric#ece9e1" }: Quilt) {
  const random = mulberry32(seed * 31 + 5);
  const waves = Array.from({ length: 9 }, () => [random() * Math.PI, 6 + random() * 15, random() * 6.28] as const);
  const [nx, nz] = [46, Math.round((to - from) * 34)];
  const height = (u: number, z: number) => {
    const x = u * (w / 2);
    let folds = 0;
    for (const [a, f, p] of waves) folds += Math.sin((x * Math.cos(a) + z * Math.sin(a)) * f + p + 1.2 * Math.sin(z * 3 + p));
    const ridge = 1 - Math.abs(folds / 4.2);
    const rise = body ? underneath(x, z) : 0.012 * Math.sin(z * 5 + seed);
    const side = 1 - smooth(Math.abs(u), 0.82, 1);
    const end = smooth(to - z, 0, 0.05);
    return (0.035 + rise + (body ? 0.013 : 0.018) * ridge) * (0.12 + 0.88 * side) * (0.2 + 0.8 * end);
  };
  const place = (u: number, z: number, lift = 0): V3 => [u * (w / 2) + 0.012 * Math.sin(z * 9 + seed), Math.max(0.004, height(u, z)) + lift, -z];
  const rows = Array.from({ length: nz + 1 }, (_, j) => Array.from({ length: nx + 1 }, (_, i) => place((i / nx) * 2 - 1, from + ((to - from) * j) / nz)));
  grid(k, mat, rows, false);
  const turned = Array.from({ length: 9 }, (_, j) => Array.from({ length: nx + 1 }, (_, i) => {
    const a = (j / 8) * Math.PI;
    const z = from + 0.19 * (j < 3 ? (Math.sin(a) - 0.1) * 0.15 : (j - 2) / 6);
    return place((i / nx) * 2 - 1, z + 0.008 * Math.sin(i * 0.6 + seed), 0.006 + 0.012 * Math.sin(a));
  }));
  grid(k, sheet, turned, false);
}

export function pillow(k: Kit, mat: Mat, w: number, d: number, h: number, seed = 1, dent = 0) {
  k.geo(mat, cushion(w, h, d, h * 0.48, [22, 8, 16], (v) => {
    const r = Math.max(Math.abs(v.x) / (w / 2), Math.abs(v.z) / (d / 2));
    v.y *= 1 - 0.45 * smooth(r, 0.55, 1);
    if (v.y > 0) v.y -= dent * Math.exp(-((v.x / 0.12) ** 2 + (v.z / 0.09) ** 2));
    v.y += creased(v, seed, 0.004) * (v.y > 0 ? 1 : 0.2);
    v.multiplyScalar(1 - 0.03 * smooth(Math.hypot(v.x / (w / 2), v.z / (d / 2)), 1, 1.4));
  }), new THREE.Matrix4().setPosition(0, h / 2, 0));
}

export function foldedQuilt(k: Kit, mat: Mat, w: number, d: number, h: number, seed = 1) {
  for (let i = 0; i < 3; i++) k.geo(mat, cushion(w - i * 0.008, h / 3 + 0.006, d - i * 0.012, h / 7, [14, 4, 14], (v) => {
    v.y += creased(v, seed + i, 0.004);
    v.x += 0.004 * Math.sin(v.z * 12 + i + seed);
  }), new THREE.Matrix4().makeRotationY(0.015 * (i - 1)).setPosition(0, (h / 3) * (i + 0.5), 0));
}
