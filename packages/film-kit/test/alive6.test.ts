import { expect, test } from "bun:test";

import { BLINKS, blinks } from "../src/blinks";
import { drowsiness, DROWSY } from "../src/drowsy";
import { explore } from "../src/explore";
import { changeTime, EXPRESS, express } from "../src/express";
import { fixations } from "../src/gaze";

test("explore: quick wide looks after start, returning to baseline after ~2s", () => {
  const a = explore([0, 10]);
  expect(a(0)).toBe(1);
  expect(a.mean(0)).toBeLessThan(0.7);
  expect(a.wander(0)).toBeGreaterThan(2);
  expect(a(2.01)).toBe(0);
  expect(a(10.2)).toBeGreaterThan(0.9);
  let early = 0,
    late = 0;
  for (let seed = 1; seed < 30; seed++) {
    const g = fixations([], 12, { seed, mean: (t) => 0.75 * a.mean(t) });
    early += g.filter((t) => t < 2).length;
    late += g.filter((t) => t >= 4 && t < 6).length;
  }
  expect(early).toBeGreaterThan(1.2 * late);
});

test("drowsy: longer slow-reopen blinks, partial/long blinks, droop, and smooth asleep wake", () => {
  const alert = blinks(600),
    sleepy = blinks(600, { drowsy: () => 1 });
  expect(Math.abs(sleepy.times.length - alert.times.length) / alert.times.length).toBeLessThan(
    0.25,
  );
  const len = (s: { down: number; shut: number; up: number }) => s.down + s.shut + s.up;
  const normal = sleepy.shapes.filter((s) => s.depth === 1 && s.shut < 0.5);
  expect(len(normal[0]) / len(BLINKS)).toBeGreaterThan(1.8);
  expect(normal[0].up / normal[0].down).toBeGreaterThan(BLINKS.up / BLINKS.down);
  expect(sleepy.shapes.some((s) => s.shut >= 0.5)).toBe(true);
  expect(sleepy.shapes.some((s) => s.depth < 1)).toBe(true);
  expect(sleepy.droop(3)).toBeCloseTo(DROWSY.droop, 9);

  const z = blinks(20, {
    drowsy: drowsiness([
      { t: 0, k: 1 },
      { t: 10, k: 0 },
    ]),
    asleep: [
      [0, 3],
      [6, 7],
    ],
  });
  expect(z(1)).toBe(1);
  expect(z.times.every((t) => t >= 3)).toBe(true);
  let pop = 0;
  for (let t = 4; t < 9; t += 1 / 60) pop = Math.max(pop, Math.abs(z(t + 1 / 60) - z(t)));
  expect(pop).toBeLessThan(0.15);
});

test("express: onset timing by emotion, fear brows lead, cut-short change never pops", () => {
  expect(changeTime("neutral", "sad")).toBeGreaterThan(changeTime("neutral", "scared"));
  expect(changeTime("sad", "neutral")).toBeGreaterThan(changeTime("neutral", "sad"));
  const M = {
    neutral: { y: 0, open: 0.9, smile: 0 },
    scared: { y: 0.7, open: 1, smile: -1 },
    surprised: { y: 0.85, open: 1, smile: 0 },
    sad: { y: 0.2, open: 0.75, smile: -1 },
  };
  const f = express(
    [
      { t: 0, mood: "neutral" },
      { t: 1, mood: "scared" },
      { t: 4, mood: "neutral" },
    ],
    M,
  );
  f(0.2).open = 0;
  expect(f(0.5).open).toBe(0.9);
  const mid = f(1 + 0.565 * 0.25);
  expect((mid.y as number) / 0.7).toBeGreaterThan(((mid.open as number) - 0.9) / 0.1);
  expect(f(1 + 0.6).y).toBeCloseTo(0.7, 6);

  const g = express(
    [
      { t: 0, mood: "neutral" },
      { t: 1, mood: "surprised" },
      { t: 1.2, mood: "sad" },
    ],
    M,
  );
  let jump = 0;
  for (let t = 0.9; t < 3; t += 1 / 60)
    jump = Math.max(jump, Math.abs((g(t + 1 / 60).y as number) - (g(t).y as number)));
  expect(jump).toBeLessThan(0.08);
  expect(g(2.2).y).toBeCloseTo(0.2, 6);
  expect(changeTime("neutral", "surprised")).toBeCloseTo(EXPRESS.onset.surprise, 9);
});
