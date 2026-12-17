import { describe, expect, test } from "bun:test";

import { attention } from "../src/attention";
import { balance } from "../src/balance";
import { cartoon } from "../src/cartoon";
import { express } from "../src/express";
import { fixations } from "../src/gaze";
import { lean } from "../src/lean";
import { overlap } from "../src/overlap";
import { addPose, canonical, scalePose } from "../src/pose";
import { posture } from "../src/posture";
import { steady } from "../src/steady";

describe("WS-2 film-kit runtime safety", () => {
  test("express handles empty keys, unsorted keys, and zero tempo without NaN", () => {
    const moods = {
      neutral: { smile: 0 },
      happy: { smile: 1 },
      sad: { smile: -1 },
    };
    const empty = express([], moods);
    expect(empty(0)).toEqual({ smile: 0 });

    const unsorted = express(
      [
        { t: 2, mood: "sad" },
        { t: 0, mood: "neutral" },
        { t: 1, mood: "happy" },
      ],
      moods,
      { tempo: 0 },
    );
    expect(unsorted(0.5).smile).toBe(0);
    expect(unsorted(1).smile).toBe(1);
    expect(unsorted(2).smile).toBe(-1);
  });

  test("posture sorts out-of-order keys and guards zero tempo", () => {
    const p = posture(
      [
        { t: 2, mood: "sad" },
        { t: 0, mood: "neutral" },
      ],
      { tempo: 0 },
    );
    const at2 = p(2);
    expect(at2.head).toEqual([10, 0, 0]);
    expect(Number.isFinite(p.amp(2))).toBe(true);
  });

  test("addPose, scalePose, and canonical skip explicit undefined fields", () => {
    const sparse = { head: undefined, body: [0, 10, 0] };
    expect(addPose({ head: [1, 2, 3] }, sparse)).toEqual({
      head: [1, 2, 3],
      body: [0, 10, 0],
      root: {},
    });
    expect(scalePose(sparse, 2)).toEqual({ body: [0, 20, 0] });
    expect(canonical(sparse)).toEqual({ body: [0, 10, 0] });
  });

  test("curve bakers guard negative end and extreme small time constants without NaN or divergence", () => {
    const poseAt = (t: number) => ({ head: [Math.sin(t * 5) * 30, 0, 0], body: [10, 0, 0] });
    const ov = overlap(poseAt, 1, { lag: { head: 0.001 } });
    expect(Number.isFinite((ov(0.5).head as number[])[0]!)).toBe(true);
    expect(Math.abs((ov(0.5).head as number[])[0]!)).toBeLessThan(100);

    expect(Number.isFinite((overlap(poseAt, -1)(0).head as number[])[0]!)).toBe(true);
    expect(
      Number.isFinite((attention(() => ({ down: 20, yaw: 20, w: 1 }), -1, { chain: { chest: { share: 0.5, lag: 0, max: [20, 20] } } })(0).chest as number[])[0]!),
    ).toBe(true);
    expect(Number.isFinite(balance(() => [0.1, 0.1], -1, { tau: 0 })(0).root!.x!)).toBe(true);
    expect(Number.isFinite((cartoon(poseAt, -1, { sigma: 0 })(0).head as number[])[0]!)).toBe(true);
    expect(Number.isFinite((steady(poseAt, -1, { tau: 0 })(0).head as number[])[0]!)).toBe(true);
    expect(Number.isFinite(lean((t) => ({ x: t, z: 0, yaw: 0 }), -1, { smooth: 0 }).forward(0))).toBe(true);
  });

  test("fixations terminates safely when mean returns zero or negative", () => {
    const times = fixations([], 1, { mean: () => 0, min: 0 });
    expect(times.length).toBeGreaterThan(0);
    expect(times.every((t) => Number.isFinite(t))).toBe(true);
  });
});
