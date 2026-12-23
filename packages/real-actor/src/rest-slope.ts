import * as THREE from "three";

import { CORE, type SkinProxy } from "./skin-proxy";

const STEEPEST = 0.55;

export function slopeUnder(
  proxy: SkinProxy,
  points: Float32Array,
  height: (x: number, z: number) => number,
  size: number,
  normal: THREE.Vector3,
) {
  let n = 0;
  let mx = 0;
  let mz = 0;
  let my = 0;
  for (let i = 0; i < proxy.count; i++) {
    if (proxy.part[i] !== CORE) continue;
    n++;
    mx += points[i * 3]!;
    mz += points[i * 3 + 2]!;
    my += height(points[i * 3]!, points[i * 3 + 2]!);
  }
  mx /= n;
  mz /= n;
  my /= n;
  const ridge = n * (0.05 * size) ** 2;
  let xx = ridge;
  let zz = ridge;
  let xz = 0;
  let xy = 0;
  let zy = 0;
  for (let i = 0; i < proxy.count; i++) {
    if (proxy.part[i] !== CORE) continue;
    const x = points[i * 3]! - mx;
    const z = points[i * 3 + 2]! - mz;
    const y = height(points[i * 3]!, points[i * 3 + 2]!) - my;
    xx += x * x;
    zz += z * z;
    xz += x * z;
    xy += x * y;
    zy += z * y;
  }
  const det = xx * zz - xz * xz;
  const a = THREE.MathUtils.clamp((xy * zz - zy * xz) / det, -STEEPEST, STEEPEST);
  const b = THREE.MathUtils.clamp((zy * xx - xy * xz) / det, -STEEPEST, STEEPEST);
  return normal.set(-a, 1, -b).normalize();
}
