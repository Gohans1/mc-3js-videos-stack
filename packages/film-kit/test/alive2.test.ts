import { expect, test } from "bun:test";

import { arc } from "../src/arc";
import { attention } from "../src/attention";
import { effort, MOOD, phrase } from "../src/effort";
import { EYE, gaze, lidOpen } from "../src/gaze";
import { idle } from "../src/idle";
import { lean } from "../src/lean";
import { micro } from "../src/micro";
import { overlap } from "../src/overlap";
import { canonical, mask, unwrap } from "../src/pose";
import { steady } from "../src/steady";

const x0 = (p: Record<string, unknown>, j: string, c = 0) =>
  ((p[j] as number[] | undefined) ?? [0, 0, 0])[c];

test("attention: trunk joins big look late and partly, chest before waist; small look stays in head", () => {
  const chain = attention((t) => (t < 1 ? null : { down: 30, yaw: 60, w: 1 }), 6);
  expect(x0(chain(5), "chest", 1)).toBeCloseTo(12.5, 1);
  expect(x0(chain(5), "body", 1)).toBeCloseTo(5, 1);
  expect(x0(chain(1.2), "chest", 1) / 12.5).toBeGreaterThan(x0(chain(1.2), "body", 1) / 5);
  expect(x0(attention(() => ({ down: 5, yaw: 8, w: 1 }), 3)(2), "chest", 1)).toBe(0);
  expect(x0(attention(() => ({ down: 0, yaw: 170, w: 1 }), 3)(2), "chest", 1)).toBeCloseTo(30, 3);
});

test("steady: head counters fast bend, keeps held bend, half undoes held sideways tilt", () => {
  const bend = (t: number) => 20 * Math.min(1, Math.max(0, (t - 1) / 0.2));
  const head = steady((t) => ({ chest: [bend(t), 0, 0] }), 5);
  expect(x0(head(1.15), "head", 0)).toBeLessThan(-3);
  expect(Math.abs(x0(head(4), "head", 0))).toBeLessThan(0.1);
  const tilt = steady((t) => ({ body: [0, 0, t > 1 ? 10 : 0] }), 5);
  expect(x0(tilt(4), "head", 2)).toBeCloseTo(-5, 1);
  expect(x0(tilt(1.05), "head", 2)).toBeLessThan(-5);
});

test("lean: forward accelerating, back braking, into turn, zero at steady walk", () => {
  const v = (t: number) =>
    t < 1 ? 0 : t < 2 ? 1.4 * (t - 1) : t < 5 ? 1.4 : t < 5.6 ? 1.4 * (1 - (t - 5) / 0.6) : 0;
  const zs = Array.from({ length: 501 }, (_, i) => {
    let s = 0;
    for (let u = 0; u < i / 60; u += 0.001) s += v(u) * 0.001;
    return s;
  });
  const walk = lean((t) => ({ x: 0, z: zs[Math.min(500, Math.round(t * 60))], yaw: 0 }), 8);
  expect(walk.forward(1.8)).toBeGreaterThan(2);
  expect(walk.forward(5.5)).toBeLessThan(-4);
  expect(Math.abs(walk.forward(4))).toBeLessThan(0.2);
  const circle = lean(
    (t) => ({ x: 1 - Math.cos(1.5 * t), z: Math.sin(1.5 * t), yaw: (1.5 * t * 180) / Math.PI }),
    6,
  );
  expect(circle.left(4)).toBeCloseTo((0.5 * Math.atan2(2.25, 9.81) * 180) / Math.PI, 1);
});

test("lids: trail eye pitch downward with slight overshoot, return without overshoot", () => {
  const down = gaze([5], 10),
    at = (f: number) => [0, f >= 4.9 ? -EYE.pitch : 0] as [number, number];
  expect(down(4.94 + 0.06, at).lid).toBeGreaterThan(-0.8);
  let low = 0;
  for (let u = 0; u < 0.6; u += 0.01) low = Math.min(low, down(4.94 + u, at).lid);
  expect(low).toBeLessThan(-1);
  expect(low).toBeGreaterThan(-1.05);
  const up = gaze([5], 10),
    from = (f: number) => [0, f >= 4.9 ? 0 : -EYE.pitch] as [number, number];
  for (let u = 0; u < 0.7; u += 0.02) expect(up(4.94 + u, from).lid).toBeLessThanOrEqual(1e-9);
  expect(lidOpen(-1)).toBeLessThan(-0.3);
  expect(lidOpen(1)).toBeGreaterThan(0);
});

test("micro & arc: bounded smooth drift, hand swings round pivot instead of straight line", () => {
  const drift = micro();
  let big = 0;
  for (let t = 0; t < 60; t += 1 / 15) big = Math.max(big, Math.abs(x0(drift(t), "head")));
  expect(big).toBeGreaterThan(0.2);
  expect(big).toBeLessThan(1);
  expect(x0(drift(10), "head", 0)).not.toBeCloseTo(x0(drift(10), "head", 1), 3);
  expect(Math.abs(x0(micro({ amount: 0 })(3), "head"))).toBe(0);

  const P = [0, 1.4, 0],
    down = [0, 0.75, 0.05],
    front = [0, 1.45, 0.65];
  const mid = arc(P, down, front, 0.5),
    r = (p: number[]) => Math.hypot(p[0] - P[0], p[1] - P[1], p[2] - P[2]);
  expect(r(mid)).toBeCloseTo((r(down) + r(front)) / 2, 9);
  expect(r(mid) - r(down.map((v, i) => (v + front[i]) / 2))).toBeGreaterThan(0.1);
  expect(arc(P, [0, 0.8, 0], [0, 2, 0], 0.5)[2]).toBeGreaterThan(0.5);
});

test("effort & phrase: mood presets shape parameters and phrase inserts holds except around clips", () => {
  const tense = effort(MOOD.tense),
    tired = effort(MOOD.tired);
  expect(tense.hold).toBeGreaterThan(0.25);
  expect(tense.overlap.damping).toBeGreaterThan(0.75);
  expect(tired.gaze.wander).toBeGreaterThan(1.2);
  expect((tired.posture.chest as number[])[0]).toBeGreaterThan(4);
  const keys = phrase(
    [
      { t: 0, p: "a" },
      { t: 1, p: "b" },
    ],
    0.4,
  );
  expect(keys.map((k) => [k.t, k.p])).toEqual([
    [0, "a"],
    [0.4, "a"],
    [1, "b"],
  ]);
  expect(phrase([{ t: 0 }, { t: 1, clip: "a" }, { t: 2 }], 0.4).length).toBe(3);
});

test("mocap-safe & canonical: unwrap 180 wrap and arm spelling flip without overlap jumps", () => {
  const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
  const lag = overlap((t) => ({ chest: [0, wrap(150 + 40 * t), 0] }), 3);
  for (let t = 0.5; t < 2.5; t += 0.02) expect(Math.abs(x0(lag(t), "chest", 1))).toBeLessThan(5);
  expect(unwrap(-179, 179)).toBe(181);
  const w = mask([[3, 6]], 0.3);
  expect(w(2.85)).toBeGreaterThan(0);
  expect(w(3)).toBe(0);
  expect(w(6.3)).toBe(1);

  const read = (t: number) => {
    const x = -80 - 20 * t;
    return x < -90 ? [-180 - x, 180, 180] : [x, 0, 0];
  };
  expect((canonical({ laR: read(0.6) }).laR as number[])[0]).toBeCloseTo(-92, 9);
  const armLag = overlap((t) => ({ laR: read(t) }), 2);
  for (let t = 0.1; t < 1.9; t += 0.02)
    for (const c of [1, 2]) expect(Math.abs((armLag(t).laR as number[])[c])).toBeLessThan(1);
});

test("idle effort: steady walk breathes slightly faster without accumulating to panting", () => {
  const w = (t: number) => 2 * Math.PI * 1.3 * t;
  const life = idle(
    (t) => ({
      uaL: [24 * Math.sin(w(t)), 0, 0],
      uaR: [-24 * Math.sin(w(t)), 0, 0],
      chest: [0, 8 * Math.sin(w(t)), 0],
    }),
    32,
    { sway: 0, settle: 0 },
  );
  expect(life.effort(30)).toBeGreaterThan(0.15);
  expect(life.effort(30)).toBeLessThan(0.5);
  expect(Math.abs(life.effort(30) - life.effort(15))).toBeLessThan(0.05);
  expect(life.stops.length).toBe(0);
});
