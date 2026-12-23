export const quantile = (values: number[], q: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  return sorted[lo] + (sorted[Math.ceil(pos)] - sorted[lo]) * (pos - lo);
};

export const median = (values: number[]) => quantile(values, 0.5);

const mulberry32 = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export interface Summary {
  n: number;
  median: number;
  q1: number;
  q3: number;
  min: number;
  max: number;
}

export const summarize = (values: number[]): Summary => ({
  n: values.length,
  median: median(values),
  q1: quantile(values, 0.25),
  q3: quantile(values, 0.75),
  min: Math.min(...values),
  max: Math.max(...values),
});

export interface Comparison {
  baseline: number;
  candidate: number;
  diff: number;
  diffCi: [number, number];
  ratio: number | null;
  ratioCi: [number, number] | null;
}

export function compareSamples(
  baseline: number[],
  candidate: number[],
  higherIsBetter: boolean,
  paired: boolean,
  iterations = 10_000,
): Comparison {
  const random = mulberry32(12345);
  const pick = (n: number) => Array.from({ length: n }, () => Math.floor(random() * n));
  const ratioOf = (a: number, b: number) => (a > 0 && b > 0 ? (higherIsBetter ? b / a : a / b) : null);
  const diffs: number[] = [];
  const ratios: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const ia = pick(baseline.length);
    const ib = paired && baseline.length === candidate.length ? ia : pick(candidate.length);
    const a = median(ia.map((k) => baseline[k]));
    const b = median(ib.map((k) => candidate[k]));
    diffs.push(b - a);
    const ratio = ratioOf(a, b);
    if (ratio !== null) ratios.push(ratio);
  }
  const a = median(baseline);
  const b = median(candidate);
  const interval = (xs: number[]): [number, number] => [quantile(xs, 0.025), quantile(xs, 0.975)];
  return {
    baseline: a,
    candidate: b,
    diff: b - a,
    diffCi: interval(diffs),
    ratio: ratioOf(a, b),
    ratioCi: ratios.length === iterations ? interval(ratios) : null,
  };
}
