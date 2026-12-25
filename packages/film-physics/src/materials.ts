import type { MaterialName, MaterialSpec, QuatTuple, RotInput } from "./types.ts";

export const MATERIALS: Record<MaterialName, MaterialSpec> = {
  wood: { density: 650, friction: 0.55, restitution: 0.15 },
  hardwood: { density: 820, friction: 0.5, restitution: 0.2 },
  metal: { density: 7850, friction: 0.35, restitution: 0.3 },
  concrete: { density: 2400, friction: 0.75, restitution: 0.1 },
  glass: { density: 2500, friction: 0.25, restitution: 0.35 },
  plastic: { density: 1100, friction: 0.4, restitution: 0.28 },
  cardboard: { density: 280, friction: 0.65, restitution: 0.08 },
  rubber: { density: 1150, friction: 0.92, restitution: 0.68 },
  cloth: { density: 220, friction: 0.78, restitution: 0.04 },
  dirt: { density: 1500, friction: 0.85, restitution: 0.05 },
  paper: { density: 750, friction: 0.6, restitution: 0.05 },
};

/** Draw `n`, counted from 1, of `mulberry32(seed)`, without making the generator. */
export function mulberryAt(seed: number, n: number): number {
  const state = (seed + Math.imul(n, 0x6d2b79f5)) >>> 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function mulberry32(seed: number): () => number {
  const start = seed >>> 0;
  let n = 0;
  return () => mulberryAt(start, ++n);
}

export function roundNum(value: number, digits = 5): number {
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

export function normalizeQuat(q: QuatTuple): QuatTuple {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (len <= 1e-12) return [0, 0, 0, 1];
  const inv = 1 / len;
  return [q[0] * inv, q[1] * inv, q[2] * inv, q[3] * inv];
}

export function toQuat(rot?: RotInput): QuatTuple {
  if (!rot) return [0, 0, 0, 1];
  if (rot.length === 4) return normalizeQuat(rot);
  const [x, y, z] = rot;
  const cx = Math.cos(x * 0.5);
  const sx = Math.sin(x * 0.5);
  const cy = Math.cos(y * 0.5);
  const sy = Math.sin(y * 0.5);
  const cz = Math.cos(z * 0.5);
  const sz = Math.sin(z * 0.5);
  return normalizeQuat([
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ]);
}
