import * as THREE from "three";

export type AnimalAct = "graze" | "startle" | "jump" | "sneak";

export interface AnimalCue {
  t: number;
  at: readonly [x: number, z: number];
  yaw?: number;
  act?: AnimalAct;
  look?: THREE.Vector3 | readonly [x: number, y: number, z: number] | null;
}

export interface PathSpot {
  x: number;
  z: number;
  v: number;
  heading: number;
}

const SAME = 1e-3;
const DIVISIONS = 64;
const ACCEL = 2.5;
const BOLT = 7;
const BACK = 2.2;

export const turnSeconds = (angle: number) => Math.abs(angle) / 1.8 + 0.2;
export const wrap = (a: number) => THREE.MathUtils.euclideanModulo(a + Math.PI, Math.PI * 2) - Math.PI;

interface Span {
  t: number;
  end: number;
  from: number;
  v0: number;
  cruise: number;
  v1: number;
  up: number;
  down: number;
}

const ramped = (x: number) => x * x * x - (x * x * x * x) / 2;
const eased = (x: number) => x * x * (3 - 2 * x);

function span(t: number, end: number, from: number, metres: number, v0: number, v1: number, accel: number): Span {
  const T = end - t;
  let cruise = metres / T;
  let up = 0;
  let down = 0;
  for (let i = 0; i < 4; i++) {
    up = THREE.MathUtils.clamp((1.5 * Math.abs(cruise - v0)) / accel, 0.1, 0.45 * T);
    down = THREE.MathUtils.clamp((1.5 * Math.abs(cruise - v1)) / accel, 0.1, 0.45 * T);
    cruise = Math.max(0, (metres - (up * v0 + down * v1) / 2) / (T - (up + down) / 2));
  }
  return { t, end, from, v0, cruise, v1, up, down };
}

function along(s: Span, t: number): { d: number; v: number } {
  const T = s.end - s.t;
  const u = THREE.MathUtils.clamp(t - s.t, 0, T);
  const rise = s.up > 0 ? Math.min(1, u / s.up) : 1;
  let d = s.v0 * Math.min(u, s.up) + (s.cruise - s.v0) * s.up * ramped(rise);
  let v = s.v0 + (s.cruise - s.v0) * eased(rise);
  if (u > s.up) {
    d += s.cruise * (Math.min(u, T - s.down) - s.up);
    v = s.cruise;
  }
  if (u > T - s.down && s.down > 0) {
    const x = (u - (T - s.down)) / s.down;
    d += s.cruise * (u - (T - s.down)) + (s.v1 - s.cruise) * s.down * ramped(x);
    v = s.cruise + (s.v1 - s.cruise) * eased(x);
  }
  return { d: s.from + d, v };
}

export function animalPath(cues: readonly AnimalCue[]): (t: number) => PathSpot {
  if (!cues.length) throw new Error("travel needs at least one cue");
  for (let i = 1; i < cues.length; i++) {
    if (!(cues[i]!.t > cues[i - 1]!.t)) throw new Error(`travel cues must rise in time: ${cues[i - 1]!.t} then ${cues[i]!.t}`);
  }
  if (cues.at(-1)!.act === "jump") throw new Error("travel: a jump cue needs a later cue to land on");
  const places: THREE.Vector3[] = [];
  const placeOf = cues.map((c) => {
    const last = places.at(-1);
    if (!last || Math.hypot(last.x - c.at[0], last.z - c.at[1]) > SAME) places.push(new THREE.Vector3(c.at[0], 0, c.at[1]));
    return places.length - 1;
  });
  if (places.length < 2) {
    const [x, z] = cues[0]!.at;
    const yaw = cues[0]!.yaw ?? 0;
    return () => ({ x, z, v: 0, heading: yaw });
  }

  const bearing = (from: number, to: number) => Math.atan2(places[to]!.x - places[from]!.x, places[to]!.z - places[from]!.z);
  const reverses = (p: number) => (p > 0 && p < places.length - 1 ? Math.abs(wrap(bearing(p, p + 1) - bearing(p - 1, p))) : 0);
  const corners = new Set<number>();
  places.forEach((_, p) => reverses(p) > BACK && corners.add(p));
  cues.forEach((c, i) => {
    const p = placeOf[i]!;
    if (i > 0 && placeOf[i - 1] === p) corners.add(p);
    if (c.act === "jump" || cues[i - 1]?.act === "jump") corners.add(p);
  });
  const path = new THREE.CurvePath<THREE.Vector3>();
  const placeAt = [0];
  let length = 0;
  let leg = [places[0]!];
  for (let j = 1; j < places.length; j++) {
    leg.push(places[j]!);
    if (!corners.has(j) && j < places.length - 1) continue;
    const curve = leg.length === 2 ? new THREE.LineCurve3(leg[0], leg[1]) : new THREE.CatmullRomCurve3(leg, false, "centripetal");
    curve.arcLengthDivisions = (leg.length - 1) * DIVISIONS;
    const lengths = curve.getLengths();
    for (let i = 1; i < leg.length; i++) placeAt.push(length + lengths[i * DIVISIONS]!);
    length += lengths.at(-1)!;
    path.add(curve);
    leg = [places[j]!];
  }

  const metres = placeOf.map((p) => placeAt[p]!);
  const lasts = (i: number) => cues[i + 1]!.t - cues[i]!.t;
  const around = cues.map((c, i) => {
    const p = placeOf[i]!;
    if (i === 0 || i === cues.length - 1 || placeOf[i - 1] === p || placeOf[i + 1] === p || reverses(p) <= BACK) return 0;
    if (c.act === "jump" || cues[i - 1]!.act === "jump") return 0;
    return Math.min(turnSeconds(reverses(p)) / 2, 0.4 * lasts(i - 1), 0.4 * lasts(i));
  });
  const facing = cues[0]!.yaw === undefined ? 0 : Math.abs(wrap(bearing(0, 1) - cues[0]!.yaw));
  const setOff = facing > 0.15 && placeOf[1] !== placeOf[0] && cues[0]!.act !== "jump" ? Math.min(turnSeconds(facing), 0.4 * lasts(0)) : 0;
  const rate = cues.slice(1).map((c, i) => (metres[i + 1]! - metres[i]!) / (c.t - cues[i]!.t));
  const speedAt = cues.map((c, i) => {
    const before = rate[i - 1] ?? 0;
    const after = rate[i] ?? 0;
    if (before < SAME || after < SAME || around[i]) return 0;
    if (c.act === "jump") return Math.min(after, 2 * before);
    if (cues[i - 1]!.act === "jump") return Math.min(before, 2 * after);
    return (2 * before * after) / (before + after);
  });
  const spans = cues.slice(1).map((c, i) => {
    const a = cues[i]!;
    const d = metres[i + 1]! - metres[i]!;
    if (a.act === "jump") {
      const v = d / (c.t - a.t);
      return { t: a.t, end: c.t, from: metres[i]!, v0: v, cruise: v, v1: v, up: 0, down: 0 };
    }
    const bolting = a.act === "startle" || cues[i - 1]?.act === "startle";
    const go = a.t + (i === 0 ? setOff : around[i]!);
    return span(go, c.t - around[i + 1]!, metres[i]!, d, speedAt[i]!, speedAt[i + 1]!, bolting ? BOLT : ACCEL);
  });

  const point = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  return (t: number) => {
    let i = spans.length - 1;
    while (i > 0 && t < spans[i]!.t) i--;
    const s = spans[i]!;
    const { d, v } = along(s, t);
    const u = THREE.MathUtils.clamp(d / length, 0, 1);
    path.getPoint(u, point);
    path.getTangent(THREE.MathUtils.clamp(u, 1e-4, 1 - 1e-4), tangent);
    const moving = t >= cues[0]!.t && t <= cues.at(-1)!.t;
    return { x: point.x, z: point.z, v: moving ? v : 0, heading: Math.atan2(tangent.x, tangent.z) };
  };
}
