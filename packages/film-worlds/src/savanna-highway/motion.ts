import * as THREE from "three";

export interface Key {
  t: number;
  at: [number, number];
  yaw?: number;
  turn?: number;
}

export interface Stride {
  metres: number;
  seconds: number;
}

export interface Gait {
  weights: (speed: number) => number[];
  strides: Stride[];
}

export interface Moment {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  walked: number;
  cycles: number;
  turning: number;
}

const HZ = 120;
const TURN = { running: 2.6, standing: 2.2 };

export function route(keys: Key[], gait: Gait): (t: number) => Moment {
  if (keys.length < 2) throw new Error("a route needs two keys at least");
  for (let i = 1; i < keys.length; i++) if (keys[i]!.t <= keys[i - 1]!.t) throw new Error(`route keys must rise in time: ${keys[i - 1]!.t} then ${keys[i]!.t}`);
  const places: THREE.Vector3[] = [];
  const placeOf: number[] = [];
  for (const k of keys) {
    const last = places.at(-1);
    if (!last || Math.hypot(last.x - k.at[0], last.z - k.at[1]) > 1e-3) places.push(new THREE.Vector3(k.at[0], 0, k.at[1]));
    placeOf.push(places.length - 1);
  }
  if (places.length < 2) places.push(places[0]!.clone().add(new THREE.Vector3(0, 0, 1e-3)));
  const stops = new Set(placeOf.filter((p, i) => i > 0 && placeOf[i - 1] === p));
  const path = new THREE.CurvePath<THREE.Vector3>();
  const placeAt = [0];
  let length = 0;
  let leg = [places[0]!];
  for (let j = 1; j < places.length; j++) {
    leg.push(places[j]!);
    if (!stops.has(j) && j < places.length - 1) continue;
    const curve = leg.length === 2 ? new THREE.LineCurve3(leg[0], leg[1]) : new THREE.CatmullRomCurve3(leg, false, "centripetal");
    curve.arcLengthDivisions = (leg.length - 1) * 64;
    const lengths = curve.getLengths();
    for (let i = 1; i < leg.length; i++) placeAt.push(length + lengths[i * 64]!);
    length += lengths.at(-1)!;
    path.add(curve);
    leg = [places[j]!];
  }
  const along = placeOf.map((p) => placeAt[p]!);
  const times = keys.map((k) => k.t);
  const slope = along.map((_, i) => {
    if (i === 0 || i === along.length - 1) return 0;
    const a = (along[i]! - along[i - 1]!) / (times[i]! - times[i - 1]!);
    const b = (along[i + 1]! - along[i]!) / (times[i + 1]! - times[i]!);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  const distance = (t: number) => {
    const i = THREE.MathUtils.clamp(times.findLastIndex((k) => t >= k), 0, times.length - 2);
    const h = times[i + 1]! - times[i]!;
    const u = THREE.MathUtils.clamp((t - times[i]!) / h, 0, 1);
    const [a, b, ma, mb] = [along[i]!, along[i + 1]!, slope[i]! * h, slope[i + 1]! * h];
    const d = (2 * u ** 3 - 3 * u ** 2 + 1) * a + (u ** 3 - 2 * u ** 2 + u) * ma + (-2 * u ** 3 + 3 * u ** 2) * b + (u ** 3 - u ** 2) * mb;
    const v = t < times[0]! || t > times.at(-1)! ? 0 : ((6 * u ** 2 - 6 * u) * a + (3 * u ** 2 - 4 * u + 1) * ma + (-6 * u ** 2 + 6 * u) * b + (3 * u ** 2 - 2 * u) * mb) / h;
    return { d, v: Math.max(0, v) };
  };

  const t0 = times[0]!;
  const n = Math.ceil((times.at(-1)! - t0) * HZ) + 1;
  const baked = new Float32Array(n * 7);
  const p = new THREE.Vector3();
  const tan = new THREE.Vector3();
  let yaw = NaN;
  let cycles = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + i / HZ;
    const { d, v } = distance(t);
    const u = THREE.MathUtils.clamp(d / length, 0, 1);
    path.getPoint(u, p);
    path.getTangent(THREE.MathUtils.clamp(u, 1e-4, 1 - 1e-4), tan);
    const ahead = Math.atan2(tan.x, tan.z);
    const last = keys.findLast((k) => k.t <= t);
    const standing = last?.yaw;
    const want = v > 0.15 || Number.isNaN(yaw) ? ahead : (standing ?? yaw);
    if (Number.isNaN(yaw)) yaw = want;
    const off = THREE.MathUtils.euclideanModulo(want - yaw + Math.PI, Math.PI * 2) - Math.PI;
    const rate = Math.min(last?.turn ?? THREE.MathUtils.lerp(TURN.standing, TURN.running, Math.min(1, v / 2)), Math.abs(off) * 8);
    const turn = Math.sign(off) * Math.min(Math.abs(off), rate / HZ);
    yaw += turn;
    const weights = gait.weights(v);
    const moving = weights.reduce((a, b) => a + b, 0);
    const metres = moving > 1e-4 ? weights.reduce((a, w, j) => a + w * gait.strides[j]!.metres, 0) / moving : gait.strides[0]!.metres;
    const turning = v < 0.4 ? Math.min(1, (Math.abs(turn) * HZ) / 1.2) : 0;
    cycles += v / HZ / metres + (turning * Math.abs(turn)) / 1.6;
    baked.set([p.x, p.z, yaw, v, d, cycles, turning], i * 7);
  }

  const out: Moment = { x: 0, z: 0, yaw: 0, speed: 0, walked: 0, cycles: 0, turning: 0 };
  return (t: number) => {
    const f = THREE.MathUtils.clamp((t - t0) * HZ, 0, n - 1);
    const i = Math.min(n - 2, Math.floor(f));
    const k = n > 1 ? f - i : 0;
    const at = (j: number) => THREE.MathUtils.lerp(baked[i * 7 + j]!, baked[Math.min(n - 1, i + 1) * 7 + j]!, k);
    const ya = baked[i * 7 + 2]!;
    const yb = baked[Math.min(n - 1, i + 1) * 7 + 2]!;
    out.x = at(0);
    out.z = at(1);
    out.yaw = ya + (yb - ya) * k;
    out.speed = t < t0 || t > times.at(-1)! ? 0 : at(3);
    out.walked = at(4);
    out.cycles = at(5);
    out.turning = at(6);
    return out;
  };
}

export const deerWeights = (speed: number) => {
  const moving = Math.min(1, speed / 0.5);
  const trot = THREE.MathUtils.smoothstep(speed, 1.7, 2.6);
  const run = THREE.MathUtils.smoothstep(speed, 3.6, 5);
  return [moving * (1 - trot), moving * trot * (1 - run), moving * run];
};
export const walkWeights = (speed: number) => [Math.min(1, speed / 0.4)];
export const catWeights = (speed: number) => {
  const moving = Math.min(1, speed / 0.4);
  const run = THREE.MathUtils.smoothstep(speed, 3, 4.5);
  return [moving * (1 - run), moving * run];
};
