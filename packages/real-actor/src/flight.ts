import * as THREE from "three";

const GRAVITY = 9.81;
const HZ = 60;
const EDGE = 0.2;
const TOUCHING = 0.08;
const LEAPS = 0.15;
const CLEARS = 0.15;
const SHORTEST = 0.1;

const GIVES_WAY = 0.08;
const RISE = 0.05;
const STEP = 0.25;
const EVERY = 0.05;

export function leavesGround(
  from: THREE.Vector3,
  to: THREE.Vector3,
  groundAt?: (x: number, z: number) => number,
) {
  if (Math.abs(to.y - from.y) <= RISE) return false;
  const floor = groundAt ?? (() => 0);
  if ([from, to].some((p) => Math.abs(p.y - floor(p.x, p.z)) > RISE)) return true;
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / EVERY);
  const along = (k: number) =>
    floor(THREE.MathUtils.lerp(from.x, to.x, k / steps), THREE.MathUtils.lerp(from.z, to.z, k / steps));
  return Array.from({ length: steps }, (_, k) => Math.abs(along(k + 1) - along(k))).some((d) => d > STEP);
}

export interface Airborne {
  off: number;
  on: number;
  floor: [number, number];
}

const sampled = (duration: number) => {
  const n = Math.max(2, Math.ceil(duration * HZ));
  return Array.from({ length: n + 1 }, (_, i) => Math.min((i / n) * duration, duration - 1e-4));
};

export function givesWayIn(hips: (time: number) => number, duration: number): Airborne | null {
  const times = sampled(duration);
  const high = times.map(hips);
  const lowest = Math.min(...high);
  const off = high.findIndex((h) => h < high[0]! - GIVES_WAY);
  if (off < 1 || lowest > high[0]! - 3 * GIVES_WAY) return null;
  const on = high.findIndex((h, i) => i > off && h < lowest + GIVES_WAY);
  if (on < 0 || times[on]! - times[off]! < SHORTEST) return null;
  return { off: times[off - 1]!, on: times[on]!, floor: [0, 0] };
}

export function airborneIn(feet: (time: number) => number, duration: number): Airborne | null {
  const times = sampled(duration);
  const n = times.length - 1;
  const low = times.map(feet);
  const span = Math.ceil((EDGE / duration) * n);
  const floor: [number, number] = [Math.min(...low.slice(0, span)), Math.min(...low.slice(-span))];
  const peak = low.indexOf(Math.max(...low));
  const leaps = low[peak]! > Math.max(floor[0], floor[1]) + LEAPS;
  if (!leaps && floor[0] - floor[1] < LEAPS) return null;
  const off = leaps
    ? low.findLastIndex((h, i) => i <= peak && h <= floor[0] + TOUCHING)
    : low.findLastIndex((h) => h >= floor[0] - TOUCHING);
  const on = low.findIndex((h, i) => i > Math.max(off, leaps ? peak : off) && h <= floor[1] + TOUCHING);
  if (off < 0 || on < 0 || times[on]! - times[off]! < SHORTEST) return null;
  return { off: times[off]!, on: times[on]!, floor };
}

export interface Flight {
  time: (elapsed: number) => number;
  height: (elapsed: number) => number;
  across: (elapsed: number) => number;
  clipFloor: (elapsed: number) => number;
  leavesAt: number;
  landsAt: number;
}

export function flight(
  air: Airborne,
  hips: (time: number) => number,
  fromY: number,
  toY: number,
): Flight {
  const { off, on, floor } = air;
  const start = fromY - floor[0] + hips(off);
  const end = toY - floor[1] + hips(on);
  const rise = end - start;
  const drawn = (hips(off) - hips(Math.max(0, off - 0.1))) / Math.max(Math.min(off, 0.1), 1e-3);
  const least = Math.sqrt(2 * GRAVITY * (Math.max(rise, 0) + CLEARS));
  const leaps = hips((off + on) / 2) > Math.max(hips(off), hips(on));
  let up = Math.max(0, drawn);
  if (rise > 0 || leaps) up = Math.max(up, leaps ? Math.min(least, (GRAVITY * (on - off)) / 2) : 0);
  if (up * up < 2 * GRAVITY * rise) up = least;
  const lasts = (up + Math.sqrt(up * up - 2 * GRAVITY * rise)) / GRAVITY;
  const across = (elapsed: number) => THREE.MathUtils.clamp((elapsed - off) / lasts, 0, 1);
  const time = (elapsed: number) =>
    elapsed <= off
      ? elapsed
      : elapsed < off + lasts
        ? off + (on - off) * across(elapsed)
        : on + (elapsed - off - lasts);
  const clipFloor = (elapsed: number) => THREE.MathUtils.lerp(floor[0], floor[1], across(elapsed));
  return {
    time,
    across,
    clipFloor,
    leavesAt: off,
    landsAt: off + lasts,
    height: (elapsed) => {
      if (elapsed <= off) return fromY;
      if (elapsed >= off + lasts) return toY;
      const s = elapsed - off;
      return start + up * s - (GRAVITY * s * s) / 2 - hips(time(elapsed)) + clipFloor(elapsed);
    },
  };
}

export function hipsSinker(person: THREE.Object3D, toPerson: THREE.Matrix3) {
  const perMetre = new THREE.Vector3(0, -1 / person.scale.y, 0).applyMatrix3(toPerson.clone().invert());
  return (positions: Float32Array, hips: number, metres: number) => {
    for (let c = 0; c < 3; c++) positions[hips * 3 + c]! += perMetre.getComponent(c) * metres;
  };
}
