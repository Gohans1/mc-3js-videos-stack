import type RAPIER from "@dimforge/rapier3d-compat";

import { normalizeQuat } from "../materials.ts";
import type { QuatTuple, Vec3Tuple } from "../types.ts";

export function toVec(v: Vec3Tuple): RAPIER.Vector {
  return { x: v[0], y: v[1], z: v[2] };
}

export function toRapierQuat(q: QuatTuple): RAPIER.Rotation {
  return { x: q[0], y: q[1], z: q[2], w: q[3] };
}

export function rotateVec(q: QuatTuple, v: Vec3Tuple): Vec3Tuple {
  const qx = q[0];
  const qy = q[1];
  const qz = q[2];
  const qw = q[3];
  const ix = qw * v[0] + qy * v[2] - qz * v[1];
  const iy = qw * v[1] + qz * v[0] - qx * v[2];
  const iz = qw * v[2] + qx * v[1] - qy * v[0];
  const iw = -qx * v[0] - qy * v[1] - qz * v[2];
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx,
  ];
}

export function mulQuat(a: QuatTuple, b: QuatTuple): QuatTuple {
  return normalizeQuat([
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ]);
}

export function axisAngleQuat(axis: Vec3Tuple, angle: number): QuatTuple {
  const len = Math.hypot(axis[0], axis[1], axis[2]);
  if (len <= 1e-12 || Math.abs(angle) <= 1e-12) return [0, 0, 0, 1];
  const inv = 1 / len;
  const half = angle * 0.5;
  const s = Math.sin(half);
  return [axis[0] * inv * s, axis[1] * inv * s, axis[2] * inv * s, Math.cos(half)];
}

export function maskVec3(v: Vec3Tuple, lock?: [boolean, boolean, boolean]): Vec3Tuple {
  if (!lock) return v;
  return [lock[0] ? 0 : v[0], lock[1] ? 0 : v[1], lock[2] ? 0 : v[2]];
}
