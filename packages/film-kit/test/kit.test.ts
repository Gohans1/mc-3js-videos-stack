import { expect, test } from "bun:test";

import { spring } from "math/time";

import { curve } from "../src/curve";
import { shake } from "../src/shake";
import { follow, followTarget, springTrack } from "../src/spring";
import { chain, quintic } from "../src/transition";

const E = 1e-4;

test("curve passes through keys, preserves speed, avoids overshoot, supports stop/hold/linear/angle", () => {
  const c = curve([
    { t: 0, v: 0 },
    { t: 1, v: 1 },
    { t: 3, v: 4 },
    { t: 4, v: 5 },
  ]);
  for (const k of c.keys) expect(c(k.t) as number).toBeCloseTo(k.v as number, 9);
  const left = ((c(1) as number) - (c(1 - E) as number)) / E,
    right = ((c(1 + E) as number) - (c(1) as number)) / E;
  expect(left).toBeGreaterThan(0.5);
  expect(Math.abs(left - right)).toBeLessThan(1e-3);

  const flat = curve([
    { t: 0, v: 0 },
    { t: 1, v: 1 },
    { t: 1.2, v: 1.01 },
    { t: 3, v: 0 },
  ]);
  for (let t = 0; t <= 3; t += 0.01) expect(flat(t) as number).toBeLessThanOrEqual(1.01 + 1e-9);
  expect(flat.vel(1.2) as number).toBeCloseTo(0, 9);

  expect(
    curve([
      { t: 0, v: 0 },
      { t: 1, v: 1, stop: true },
      { t: 2, v: 2 },
    ]).vel(1) as number,
  ).toBeCloseTo(0, 9);
  const h = curve([
    { t: 0, v: 0, hold: true },
    { t: 1, v: 5 },
  ]);
  expect(h(0.99)).toBe(0);
  expect(h(1)).toBe(5);
  expect(
    curve(
      [
        { t: 0, v: 350 },
        { t: 1, v: 10 },
      ],
      { angle: true },
    )(1),
  ).toBeCloseTo(370, 9);
});

test("springTrack matches frame-by-frame spring stepping regardless of query order", () => {
  const s = springTrack(
    [
      { t: 1, to: 0 },
      { t: 2, to: 1 },
      { t: 2.5, kick: 3 },
      { t: 3, to: -1 },
    ],
    { smooth: 0.3, ratio: 0.5 },
  );
  const ref = spring.create(0);
  let target = 0,
    kicked = false;
  const dt = 1 / 1000,
    want: number[] = [];
  for (let i = 1000; i <= 4000; i++) {
    if (i > 1000) spring.update(ref, target, 0.3, 0.5, dt);
    if (i === 2000) target = 1;
    if (i === 2500 && !kicked) {
      ref.velocity += 3;
      kicked = true;
    }
    if (i === 3000) target = -1;
    if (i % 250 === 0) want.push(ref.value);
  }
  const ts = want.map((_, j) => 1 + j * 0.25);
  for (const j of [...ts.keys()].reverse()) expect(s(ts[j])).toBeCloseTo(want[j], 6);
});

test("quintic & chain switch smoothly in position and velocity", () => {
  expect(quintic(1, -2, 0.5, 0)).toBeCloseTo(1, 12);
  expect((quintic(1, -2, 0.5, E) - quintic(1, -2, 0.5, 0)) / E).toBeCloseTo(-2, 2);
  expect(quintic(1, -2, 0.5, 0.5)).toBe(0);

  const a = (t: number) => 2 * t,
    b = (t: number) => 5 - t;
  const out = chain(
    [
      { t: 0, f: a },
      { t: 1, f: b },
    ],
    0.4,
  );
  expect(out(1) as number).toBeCloseTo(2, 6);
  const vBefore = ((out(1 - E) as number) - (out(1 - 2 * E) as number)) / E;
  const vAfter = ((out(1 + 2 * E) as number) - (out(1 + E) as number)) / E;
  expect(Math.abs(vBefore - vAfter)).toBeLessThan(0.01);
  expect(out(1.4)).toBeCloseTo(b(1.4), 12);
});

test("shake: silent before hit, bounded, deterministic, decays to zero", () => {
  const s = shake(
    [
      { t: 1, amount: 0.8 },
      { t: 1.3, amount: 0.5 },
    ],
    { decay: 1, max: [2, 2, 1] },
  );
  expect(s(0.9)).toEqual([0, 0, 0]);
  expect(s.trauma(1.3)).toBeCloseTo(1, 9);
  for (let t = 1; t < 2.3; t += 0.05) {
    const [y, p, r] = s(t);
    expect(Math.abs(y)).toBeLessThanOrEqual(2);
    expect(Math.abs(p)).toBeLessThanOrEqual(2);
    expect(Math.abs(r)).toBeLessThanOrEqual(1);
  }
  expect(s(1.5)).toEqual(s(1.5));
  expect(s(2.31)).toEqual([0, 0, 0]);
});

test("follow & followTarget: chase deterministically, handle lead, zero-window, and invalid range", () => {
  const f = follow((t) => (t < 1 ? 0 : 1), { from: 0, to: 4, smooth: 0.2 });
  expect(f(1.05)).toBeLessThan(0.5);
  expect(f(3.5)).toBeCloseTo(1, 3);

  const path = (t: number): [number, number, number] => [t * 2, 1.5, Math.sin(t)];
  const lag = followTarget(path, { from: 0, to: 5, smooth: 0.25, offset: [0, 1, -3] });
  const lead = followTarget(path, {
    from: 0,
    to: 5,
    smooth: 0.25,
    offset: [0, 1, -3],
    lead: 0.4,
  });
  expect(lag(2.7)).toEqual(lag(2.7));
  expect(lead(2.0)[0]).toBeGreaterThan(lag(2.0)[0]);
  expect(() => followTarget(path, { from: 5, to: 1 })).toThrow(/to >= from/);

  expect(follow((t) => t + 3, { from: 2, to: 2, smooth: 0.2 })(3)).toBe(5);
  expect(followTarget(path, { from: 2, to: 2, offset: [0, 1, 0] })(3)).toEqual([
    4,
    2.5,
    Math.sin(2),
  ]);
});
