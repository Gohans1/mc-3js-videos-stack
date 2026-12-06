import { expect, test } from "bun:test";

import { reaches } from "../src/handeye";
import { hesitation, stretch } from "../src/hesitate";
import { fitts, reachK, reachShape } from "../src/reach";
import { TREMOR, tremor } from "../src/tremor";

const speeds = (f: (u: number) => number, n = 400) =>
  Array.from({ length: n }, (_, i) => (f((i + 1) / n) - f(i / n)) * n);

test("reach: Fitts scaling, two-bell non-negative velocity profile, and reachK endpoints", () => {
  expect(fitts(0.8)).toBeGreaterThan(fitts(0.4));
  expect(fitts(0.4, 0.02)).toBeGreaterThan(fitts(0.4));
  expect(reachShape(0)).toBe(0);
  expect(reachShape(1)).toBeCloseTo(1, 9);
  const v = speeds((u) => reachShape(u));
  const maxima = v.filter(
    (x, i) => i > 0 && i < v.length - 1 && x > v[i - 1] && x >= v[i + 1] && x > 0.01,
  );
  expect(maxima.length).toBe(2);
  expect(Math.min(...v)).toBeGreaterThanOrEqual(-1e-9);
  expect(reachK(0.5, 0, 2, { dist: 0.4 })).toBe(0);
  expect(reachK(2, 0, 2, { dist: 0.4 })).toBeCloseTo(1, 9);
});

test("hesitation & stretch: draws back before committing and never exceeds 1x clip speed", () => {
  const p = hesitation(2, 1);
  expect(p(0.2)).toBe(0);
  let first = 0,
    low = 1;
  for (let s = 0; s < 2; s += 0.02) {
    if (p(s) > 0.39) {
      first = s;
      break;
    }
  }
  for (let s = first; s < first + 0.6; s += 0.02) low = Math.min(low, p(s));
  expect(low).toBeLessThan(0.3);
  expect(p(2)).toBeCloseTo(1, 9);

  const s = stretch(10, 0.6, 1);
  expect(s.time(9)).toBe(9);
  expect(s.time(10 + 0.6 + s.extra)).toBeCloseTo(10.6, 6);
  let fastest = 0;
  for (let t = 9; t < 13; t += 0.005)
    fastest = Math.max(fastest, (s.time(t + 0.005) - s.time(t)) / 0.005);
  expect(fastest).toBeLessThan(1.01);

  const to: [number, number, number] = [-0.3, 1.0, 0.6],
    from: [number, number, number] = [-0.2, 0.6, 0.1];
  const R = reaches(
    (t) => {
      const k = t < 1 ? 0 : t > 3 ? 1 : p(t - 1);
      return from.map((x, i) => x + (to[i] - x) * k) as [number, number, number];
    },
    5,
    { rest: from },
  );
  expect(R.length).toBe(1);
});

test("tremor: zero without fear, grows with fear, 6-12 Hz out of phase across hands", () => {
  expect(tremor(() => 0)(1)).toEqual({});
  const amp = (f: number) => {
    const s = tremor(() => f);
    let m = 0;
    for (let t = 0; t < 4; t += 1 / 240) m = Math.max(m, Math.abs(s(t).laR![0]));
    return m;
  };
  expect(amp(1)).toBeGreaterThan(2 * amp(0.4));
  expect(amp(1)).toBeLessThan(2.5 * TREMOR.forearm);
  const s = tremor(() => 1);
  let z = 0,
    prev = s(0).laR![0],
    same = 0,
    n = 0;
  for (let t = 1 / 240; t < 4; t += 1 / 240) {
    const pt = s(t),
      x = pt.laR![0];
    if (Math.sign(x) !== Math.sign(prev)) z++;
    prev = x;
    same += Math.sign(x) === Math.sign(pt.laL![0]) ? 1 : 0;
    n++;
  }
  expect(z / 8).toBeGreaterThan(5);
  expect(z / 8).toBeLessThan(12);
  expect(same / n).toBeLessThan(0.7);
});
