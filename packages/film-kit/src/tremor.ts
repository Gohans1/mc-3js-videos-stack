import { hash } from "./hash";
export const TREMOR = {
  forearm: 1.4,
  arm: 0.6,
  fine: [6.3, 7.4, 8.2, 8.9, 9.7, 11.3, 12.6],
  coarse: [5.3, 5.9],
  runs: [0.45, 0.9],
};
const WEIGHT = [0.5, 0.75, 1, 1, 0.8, 0.5, 0.35];

type Pose = Record<string, number[]>;
export function tremor(level: (t: number) => number, { seed = 3 } = {}) {
  const phases = (s: number) => ({
    fine: TREMOR.fine.map((_, i) => 2 * Math.PI * hash(i, seed + s)),
    coarse: TREMOR.coarse.map((_, i) => 2 * Math.PI * hash(i + 10, seed + s)),
    runs: [2 * Math.PI * hash(20, seed + s), 2 * Math.PI * hash(21, seed + s)],
  });
  const arms = ["L", "R"].map((side, h) => ({
    lower: `la${side}`,
    upper: `ua${side}`,
    bend: phases(30 * h),
    lift: phases(30 * h + 7),
    swing: phases(30 * h + 13),
  }));
  const sig = (t: number, f: number, ph: ReturnType<typeof phases>) => {
    let fine = 0,
      wsum = 0;
    for (let i = 0; i < TREMOR.fine.length; i++) {
      fine += WEIGHT[i] * Math.sin(2 * Math.PI * TREMOR.fine[i] * t + ph.fine[i]);
      wsum += WEIGHT[i];
    }
    let coarse = 0;
    for (let i = 0; i < TREMOR.coarse.length; i++)
      coarse += Math.sin(2 * Math.PI * TREMOR.coarse[i] * t + ph.coarse[i]);
    const runs =
      0.65 +
      0.35 *
        Math.sin(2 * Math.PI * TREMOR.runs[0] * t + ph.runs[0]) *
        Math.sin(2 * Math.PI * TREMOR.runs[1] * t + ph.runs[1]);
    return runs * ((fine / wsum) * 1.6 + f * f * 0.5 * coarse);
  };
  return Object.assign(
    (t: number, out: Pose = {}): Pose => {
      const f = Math.min(1, Math.max(0, level(t)));
      if (f <= 0) {
        for (const j in out) out[j].fill(0);
        return out;
      }
      for (let i = 0; i < arms.length; i++) {
        const arm = arms[i],
          lower = (out[arm.lower] ??= [0, 0, 0]),
          upper = (out[arm.upper] ??= [0, 0, 0]);
        lower[1] = lower[2] = upper[1] = 0;
        lower[0] = f * TREMOR.forearm * sig(t, f, arm.bend);
        upper[0] = f * TREMOR.arm * sig(t, f, arm.lift);
        upper[2] = f * TREMOR.arm * 0.6 * sig(t, f, arm.swing);
      }
      return out;
    },
    { level },
  );
}
