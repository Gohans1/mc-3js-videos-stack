import { expect, test } from "bun:test";

import { BLINKS } from "../src/blinks";
import { cartoon } from "../src/cartoon";
import { through } from "../src/curve";
import { anglesOf, BLINK, EYE, eyeTime, fixations, gaze } from "../src/gaze";
import { idle } from "../src/idle";
import { overlap } from "../src/overlap";
import { addPose, type Pose, throughPose } from "../src/pose";

const smoothstep = (u: number) => u * u * (3 - 2 * u);

test("through: smoothstep at ends, keeps speed through monotone key, stops at turn, no overshoot", () => {
  expect(through(null, 2, 6, null, 0, 1, 2, 3, 1.3)).toBeCloseTo(2 + 4 * smoothstep(0.3), 12);
  const speed = (vp: number, vn: number) =>
    (through(vp, 2, 6, vn, 0, 1, 2, 3, 1.001) - through(vp, 2, 6, vn, 0, 1, 2, 3, 1)) / 0.001;
  expect(speed(0, 9)).toBeGreaterThan(1);
  expect(Math.abs(speed(4, 9))).toBeLessThan(0.01);
  for (let t = 1; t <= 2; t += 0.05) {
    const v = through(0, 2, 6, 6.1, 0, 1, 2, 2.05, t);
    expect(v).toBeGreaterThanOrEqual(2 - 1e-9);
    expect(v).toBeLessThanOrEqual(6 + 1e-9);
  }
});

test("throughPose & addPose handle per-joint and root fields with missing joints at rest", () => {
  const A: Pose = { chest: [0, 0, 0], root: { y: 0 } },
    B: Pose = { chest: [10, 0, 0], head: [0, 20, 0], root: { y: -0.1 } };
  const mid = throughPose(null, A, B, null, [0, 0, 1, 2], 0.5);
  expect((mid.chest as number[])[0]).toBeCloseTo(5, 12);
  expect((mid.head as number[])[1]).toBeCloseTo(10, 12);
  expect(mid.root!.y).toBeCloseTo(-0.05, 12);
  const sum = addPose(B, { chest: [1, 2, 3], root: { y: 0.1 } });
  expect(sum.chest).toEqual([11, 2, 3]);
  expect(sum.root!.y).toBeCloseTo(0, 12);
});

test("overlap: zero on still pose, lags move, overshoots stop and settles; legs untouched", () => {
  const ramp = (t: number) => 60 * smoothstep(Math.min(1, Math.max(0, (t - 1) / 0.3)));
  const lagOf = overlap(
    (t) => ({ chest: [ramp(t), 0, 0], laR: [ramp(t), 0, 0], ulL: [ramp(t), 0, 0] }),
    4,
  );
  const at = (j: string, t: number) => ((lagOf(t)[j] as number[] | undefined) ?? [0])[0];
  expect(at("chest", 0.5)).toBeCloseTo(0, 9);
  expect(at("laR", 1.15)).toBeLessThan(0);
  const lagged = (t: number) => ramp(t) + at("laR", t);
  let cross = 1;
  while (lagged(cross) < 30) cross += 0.002;
  expect(cross - 1.15).toBeGreaterThan(0.07);
  expect(cross - 1.15).toBeLessThan(0.13);
  let peak = 0;
  for (let t = 1.3; t < 2; t += 0.01) peak = Math.max(peak, lagged(t));
  expect(peak).toBeGreaterThan(60.5);
  expect(peak).toBeLessThan(66);
  expect(Math.abs(at("laR", 3.5))).toBeLessThan(0.05);
  expect(lagOf(1.15).ulL).toBeUndefined();
});

test("gaze: fixations >= 0.25s, lead 60ms before shift, saccades jump in 50ms and big turns blink", () => {
  const f = fixations([], 200);
  const gaps = f.slice(1).map((t, i) => t - f[i]);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(0.25);
  const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  expect(avg).toBeGreaterThan(0.65);
  expect(avg).toBeLessThan(0.85);
  expect(fixations([10], 30)).toContain(9.94);

  const eyes = gaze([5], 10);
  const aim = (fx: number) =>
    fx >= 4.9 ? ([EYE.yaw / 2, 0] as [number, number]) : ([0, 0] as [number, number]);
  expect(eyes(4.93, aim).look[0]).toBe(0);
  expect(eyes(4.94 + 0.05, aim).look[0]).toBeCloseTo(0.5, 9);
  expect(eyes(5.1, () => [200, -200]).look).toEqual([1, -1]);
  expect(eyeTime(4.94, () => 9)).toBeCloseTo(5.5, 9);
  expect(anglesOf([1, 0, 1])![0]).toBeCloseTo(45, 9);
  expect(anglesOf([0, -0.1, 0.05])).toBeNull();

  const eyes2 = gaze([], 200);
  let bigBlinks = 0,
    smallBlinks = 0;
  for (let i = 1; i < f.length - 1 && f[i] < 190; i++) {
    const turn = (fx: number) => [fx >= f[i] ? 40 : 0, 0] as [number, number];
    const nudge = (fx: number) => [fx >= f[i] ? 10 : 0, 0] as [number, number];
    if (eyes2(f[i] + BLINKS.down + 0.01, turn).blink > 0.9) bigBlinks++;
    if (eyes2(f[i] + BLINKS.down + 0.01, nudge).blink > 0) smallBlinks++;
    if (f[i + 1] > f[i] + BLINK + 0.02) expect(eyes2(f[i] + BLINK + 0.01, turn).blink).toBe(0);
  }
  expect(bigBlinks).toBe(f.filter((t) => t > 0 && t < 190).length);
  expect(smallBlinks).toBe(0);
});

const bend = (t: number) =>
  40 *
  smoothstep(Math.min(1, Math.max(0, (t - 2) / 0.3))) *
  (1 - smoothstep(Math.min(1, Math.max(0, (t - 5) / 0.3))));

test("cartoon: anticipation before move and overshoot past stop; zero on held pose", () => {
  const toon = cartoon((t) => ({ chest: [bend(t), 0, 0] }), 8);
  const out = (t: number) => bend(t) + (toon(t).chest as number[])[0];
  let low = 0,
    high = 0;
  for (let t = 1.6; t < 2.05; t += 0.01) low = Math.min(low, out(t));
  for (let t = 2.2; t < 2.8; t += 0.01) high = Math.max(high, out(t));
  expect(low).toBeLessThan(-1.2);
  expect(high).toBeGreaterThan(41.2);
  expect(Math.abs((toon(3.5).chest as number[])[0])).toBeLessThan(0.01);
  expect(toon(2).ulL).toBeUndefined();
});

test("idle: breathes faster/deeper after effort, shifts weight standing only, dips chest on stop", () => {
  const effortPose = (t: number): Pose => ({
    chest: [t > 20 && t < 26 ? 30 * Math.sin(2 * Math.PI * 2 * t) : 0, 0, 0],
  });
  const life = idle(effortPose, 60, { sway: 0, settle: 0 });
  const breaths = (from: number, to: number) => {
    let n = 0,
      was = (life(from).chest as number[])[0];
    for (let t = from; t < to; t += 1 / 60) {
      const c = (life(t).chest as number[])[0];
      if (was > -0.6 && c <= -0.6) n++;
      was = c;
    }
    return n / ((to - from) / 60);
  };
  expect(breaths(4, 20)).toBeGreaterThan(13);
  expect(breaths(4, 20)).toBeLessThan(17);
  expect(breaths(26, 34)).toBeGreaterThan(28);
  expect(life.effort(26)).toBeGreaterThan(0.9);
  expect(life.effort(51)).toBeLessThan(0.45);

  const pose = (t: number): Pose => ({ chest: [bend(t), 0, 0] });
  const standing = idle(pose, 30, { breath: 0, standing: () => 1 }),
    kneeling = idle(pose, 30, { breath: 0, standing: () => 0 });
  let flips = 0,
    was = Math.sign(standing(6).root!.x);
  for (let t = 6; t < 30; t += 0.05) {
    const s = Math.sign(standing(t).root!.x);
    if (s && s !== was) {
      flips++;
      was = s;
    }
  }
  expect(flips).toBeGreaterThan(2);
  expect(flips).toBeLessThan(8);
  expect(kneeling(12).root!.x).toBe(0);
  expect(standing.stops.length).toBe(2);
  let dip = 0;
  for (let t = 2.3; t < 3.2; t += 0.02) dip = Math.max(dip, (standing(t).chest as number[])[0]);
  expect(dip).toBeGreaterThan(0.5);
  expect(dip).toBeLessThan(3.01);
});
