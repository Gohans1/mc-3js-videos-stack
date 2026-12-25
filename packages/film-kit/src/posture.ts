import { changeTime, KIND } from "./express";
import { jointOf, type Pose, rootOf } from "./pose";

type Shape = {
  head?: number[];
  chest?: number[];
  body?: number[];
  uaL?: number[];
  uaR?: number[];
  laL?: number[];
  laR?: number[];
  root?: Record<string, number>;
};
export const POSTURE: {
  shape: Record<string, Shape>;
  amp: Record<string, number>;
  speed: Record<string, number>;
} = {
  shape: {
    sadness: { head: [10, 0, 0], chest: [5, 0, 0], body: [4, 0, 0] },
    joy: { head: [-4, 0, 0], chest: [-2, 0, 0] },
    anger: { head: [3, 0, 0], laL: [-8, 0, 0], laR: [-8, 0, 0] },
    fear: {
      uaL: [5, 0, 0],
      uaR: [5, 0, 0],
      laL: [-10, 0, 0],
      laR: [-10, 0, 0],
      root: { y: -0.02 },
    },
  },
  amp: { sadness: 0.7, joy: 1.25, anger: 1.3, fear: 0.75 },
  speed: { neutral: 1.3, sadness: 0.68, fear: 0.83, joy: 1.31, anger: 1.82 },
};

const minJerk = (u: number) => {
  const x = Math.min(1, Math.max(0, u));
  return x * x * x * (10 + x * (-15 + 6 * x));
};
const JOINTS = ["head", "chest", "body", "uaL", "uaR", "laL", "laR"] as const;
/** A mood as numbers: three angles a joint, then how far the hips drop, then how big it moves. */
const DROP = 3 * JOINTS.length,
  AMP = DROP + 1;

export function posture(
  keys: { t: number; mood: string }[],
  { kind = KIND, k = 1, tempo = 1 } = {},
) {
  const target = (mood: string): number[] => {
    const shape = POSTURE.shape[kind[mood] ?? ""] ?? {};
    return [
      ...JOINTS.flatMap((j) => shape[j] ?? [0, 0, 0]),
      shape.root?.y ?? 0,
      POSTURE.amp[kind[mood] ?? ""] ?? 1,
    ];
  };
  const sorted = [...keys].sort((a, b) => a.t - b.t);
  const from: number[][] = [],
    to = sorted.map((key) => target(key.mood)),
    dur: number[] = [];
  const share = (i: number, t: number) => {
    const T = dur[i],
      since = t - sorted[i].t;
    return i === 0 ? 0 : T > 1e-6 ? minJerk(since / T) : since >= 0 ? 1 : 0;
  };
  const mix = (i: number, part: number, u: number) =>
    from[i][part] + (to[i][part] - from[i][part]) * u;
  sorted.forEach((key, i) => {
    dur.push(i === 0 ? 0 : changeTime(sorted[i - 1].mood, key.mood, kind, tempo));
    if (i === 0) from.push(to[0]);
    else {
      const u = share(i - 1, key.t);
      from.push(to[i].map((_, part) => mix(i - 1, part, u)));
    }
  });
  const keyAt = (t: number) => {
    let i = 0;
    while (i < sorted.length - 1 && t >= sorted[i + 1].t) i++;
    return i;
  };
  const body = (t: number, out: Pose = {}): Pose => {
    const root = rootOf(out),
      i = keyAt(t),
      u = sorted.length ? share(i, t) : 0;
    for (let j = 0; j < JOINTS.length; j++) {
      const x = sorted.length ? mix(i, 3 * j, u) : 0,
        y = sorted.length ? mix(i, 3 * j + 1, u) : 0,
        z = sorted.length ? mix(i, 3 * j + 2, u) : 0;
      if (x === 0 && y === 0 && z === 0 && !out[JOINTS[j]]) continue;
      const joint = jointOf(out, JOINTS[j]);
      joint[0] = x * k;
      joint[1] = y * k;
      joint[2] = z * k;
    }
    const drop = sorted.length ? mix(i, DROP, u) : 0;
    if (drop || root.y !== undefined) root.y = drop * k;
    return out;
  };
  const amp = (t: number) => {
    const i = keyAt(t);
    return sorted.length ? mix(i, AMP, share(i, t)) : 1;
  };
  return Object.assign(body, { amp });
}
