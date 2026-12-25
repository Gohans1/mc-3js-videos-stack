import { jointOf, type Pose } from "./pose";

const HZ = 60,
  SUB = 4;
export const CHAIN: Record<string, { share: number; lag: number; max: [number, number] }> = {
  chest: { share: 0.25, lag: 0.15, max: [20, 30] },
  body: { share: 0.1, lag: 0.3, max: [10, 15] },
};
export type Aim = { down: number; yaw: number; w: number } | null;

const past = (a: number, dead: number) => Math.sign(a) * Math.max(0, Math.abs(a) - dead);
const clamp = (x: number, m: number) => Math.max(-m, Math.min(m, x));

export function attention(
  aimAt: (t: number) => Aim,
  end: number,
  { chain = CHAIN, dead = 10, amount = 1 } = {},
) {
  const safeEnd = Number.isFinite(end) ? Math.max(0, end) : 0;
  const n = Math.ceil(safeEnd * HZ) + 2,
    parts = Object.keys(chain);
  const goal = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const a = aimAt(i / HZ);
    if (a) {
      goal[i * 2] = a.w * past(a.down, dead);
      goal[i * 2 + 1] = a.w * past(a.yaw, dead);
    }
  }
  const dt = 1 / HZ / SUB;
  const out = parts.map((j) => {
    const { share, lag, max } = chain[j],
      safeLag = Math.max(1e-4, Number.isFinite(lag) ? lag : 0.15),
      w = 2 / safeLag,
      denom = 1 + 2 * w * dt + w * w * dt * dt,
      o = new Float32Array(n * 2);
    for (let c = 0; c < 2; c++) {
      const target = (i: number) => clamp(share * goal[Math.min(i, n - 1) * 2 + c], max[c]);
      let y = target(0),
        v = 0;
      for (let i = 0; i < n; i++) {
        o[i * 2 + c] = y;
        const x0 = target(i),
          x1 = target(i + 1);
        for (let s = 0; s < SUB; s++) {
          const g = x0 + ((x1 - x0) * s) / SUB;
          v = (v + w * w * (g - y) * dt) / denom;
          y += v * dt;
        }
      }
    }
    return o;
  });
  return (t: number, pose: Pose = {}): Pose => {
    const x = Math.min(Math.max(t * HZ, 0), n - 1.001),
      i = Math.floor(x),
      f = x - i;
    for (let k = 0; k < parts.length; k++) {
      const o = out[k],
        joint = jointOf(pose, parts[k]);
      for (let c = 0; c < 2; c++)
        joint[c] = amount * (o[i * 2 + c] + (o[(i + 1) * 2 + c] - o[i * 2 + c]) * f);
      joint[2] = 0;
    }
    return pose;
  };
}
