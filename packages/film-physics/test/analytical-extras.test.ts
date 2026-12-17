import { describe, expect, test } from "bun:test";

import {
  bakePaperBurst,
  samplePaperFlutter,
  sampleSurfaceJolt,
} from "../src/analytical.ts";

describe("samplePaperFlutter", () => {
  test("stays at exact origin before start+delay and settles flat on floorY after duration", () => {
    const opts = {
      start: 1.0,
      delay: 0.25,
      duration: 1.15,
      origin: [0.2, 0.42, -0.1] as const,
      dir: [0.35, 1.0] as const,
      distance: 0.8,
      floorY: 0.03,
      floorClearance: 0.002,
      loftHeight: 0.32,
      spinRad: 2.2,
      flutterAmp: 0.5,
      flutterFreq: 18,
    };

    const preStart = samplePaperFlutter(opts, 0.5);
    expect(preStart.position).toEqual([0.2, 0.42, -0.1]);
    expect(preStart.rotationOffset).toEqual([0, 0, 0]);
    expect(preStart.progress).toBe(0);
    expect(preStart.settled).toBe(false);

    const atTrigger = samplePaperFlutter(opts, 1.25);
    expect(atTrigger.position).toEqual([0.2, 0.42, -0.1]);
    expect(atTrigger.rotationOffset).toEqual([0, 0, 0]);
    expect(atTrigger.progress).toBe(0);
    expect(atTrigger.settled).toBe(false);

    const mid = samplePaperFlutter(opts, 1.25 + 0.575);
    expect(mid.progress).toBeCloseTo(0.5, 5);
    expect(mid.settled).toBe(false);
    expect(mid.position[1]).toBeGreaterThan(0.35);
    expect(mid.position[0]).toBeGreaterThan(0.2);
    expect(mid.position[2]).toBeGreaterThan(-0.1);
    expect(Math.abs(mid.rotationOffset[2])).toBeGreaterThan(0.5);

    const landed = samplePaperFlutter(opts, 1.25 + 1.15);
    expect(landed.progress).toBe(1);
    expect(landed.settled).toBe(true);
    expect(landed.position[1]).toBeCloseTo(0.032, 6);
    expect(landed.rotationOffset[0]).toBe(0);
    expect(landed.rotationOffset[1]).toBe(0);
    const dx = landed.position[0] - 0.2;
    const dz = landed.position[2] - -0.1;
    expect(Math.hypot(dx, dz)).toBeCloseTo(0.8, 5);

    const late = samplePaperFlutter(opts, 10.0);
    expect(late).toEqual(landed);
  });

  test("is seek-invariant and supports zero-alloc out parameter", () => {
    const opts = {
      origin: [0, 0.5, 0] as const,
      dir: [-0.4, 0.9] as const,
      distance: 0.6,
      floorY: 0,
    };

    const sampleA = samplePaperFlutter(opts, 0.42);
    samplePaperFlutter(opts, 3.0);
    samplePaperFlutter(opts, -1.0);
    const sampleB = samplePaperFlutter(opts, 0.42);
    expect(sampleB).toEqual(sampleA);

    const scratch = {
      position: [0, 0, 0] as [number, number, number],
      rotationOffset: [0, 0, 0] as [number, number, number],
      progress: 0,
      settled: false,
    };
    const returned = samplePaperFlutter(opts, 0.42, scratch);
    expect(returned).toBe(scratch);
    expect(scratch).toEqual(sampleA);
  });
});

describe("bakePaperBurst", () => {
  test("produces deterministic seeded burst that settles all sheets cleanly on floorY", () => {
    const burstA = bakePaperBurst({
      count: 5,
      seed: 42,
      start: 0.5,
      origin: [0, 0.45, 0],
      direction: [0.3, 1],
      spreadRad: 0.8,
      floorY: 0.02,
    });
    const burstB = bakePaperBurst({
      count: 5,
      seed: 42,
      start: 0.5,
      origin: [0, 0.45, 0],
      direction: [0.3, 1],
      spreadRad: 0.8,
      floorY: 0.02,
    });

    expect(burstA.specs).toHaveLength(5);
    expect(burstA.duration).toBeGreaterThan(0.8);

    const midA = burstA.sampleAll(1.1);
    const midB = burstB.sampleAll(1.1);
    expect(midA).toEqual(midB);

    const positions = midA.map((s) => `${s.position[0].toFixed(4)},${s.position[2].toFixed(4)}`);
    expect(new Set(positions).size).toBe(5);

    const pre = burstA.sampleAll(0.4);
    for (const s of pre) {
      expect(s.position).toEqual([0, 0.45, 0]);
      expect(s.settled).toBe(false);
    }

    const staggered = bakePaperBurst({
      count: 2,
      start: 0.5,
      origin: [0, 0.4, 0],
      items: [
        { start: 0.5, delay: 0.1, duration: 0.8 },
        { start: 1.4, delay: 0.2, duration: 0.9 },
      ],
    });
    expect(staggered.duration).toBeCloseTo(2.0, 5);
    expect(staggered.sampleAt(1, 0.5 + 1.5).settled).toBe(false);
    expect(staggered.sampleAll(0.5 + staggered.duration).every((s) => s.settled)).toBe(true);

    expect(() =>
      bakePaperBurst({ count: 1, origin: [0, 0.4, 0], durationRange: [0, 1] }),
    ).toThrow();
    expect(() =>
      bakePaperBurst({ count: 1, origin: [0, 0.4, 0], items: [{ duration: -0.5 }] }),
    ).toThrow();
    expect(() =>
      bakePaperBurst({ count: 1, origin: [0, 0.4, 0], items: [{ start: Number.NaN }] }),
    ).toThrow();

    const post = burstA.sampleAll(0.5 + burstA.duration + 0.1);
    for (const s of post) {
      expect(s.settled).toBe(true);
      expect(s.rotationOffset[0]).toBe(0);
      expect(s.position[1]).toBeGreaterThanOrEqual(0.02);
      expect(s.position[1]).toBeLessThan(0.04);
    }
  });
});

describe("sampleSurfaceJolt", () => {
  test("returns exact zero rest pose at elapsed <= 0 and after duration", () => {
    const opts = { index: 2, seed: 11, duration: 1.2, hopHeight: 0.05, rattleAmp: 0.015, yawAmp: 0.1 };

    const atZero = sampleSurfaceJolt(opts, 0);
    expect(atZero).toEqual({
      offset: [0, 0, 0],
      yawRad: 0,
      rockRad: 0,
      rollRad: 0,
      active: false,
    });

    expect(sampleSurfaceJolt(opts, -0.4)).toEqual(atZero);
    expect(sampleSurfaceJolt(opts, 1.2)).toEqual(atZero);
    expect(sampleSurfaceJolt(opts, 3.5)).toEqual(atZero);
  });

  test("hops upward, differentiates indexed props deterministically, decays smoothly, and supports seek + out", () => {
    const aEarly = sampleSurfaceJolt({ index: 0, seed: 5, duration: 1.2 }, 0.06);
    const bEarly = sampleSurfaceJolt({ index: 1, seed: 5, duration: 1.2 }, 0.06);

    expect(aEarly.active).toBe(true);
    expect(aEarly.offset[1]).toBeGreaterThanOrEqual(0);
    expect(bEarly.offset[1]).toBeGreaterThanOrEqual(0);
    expect(aEarly).not.toEqual(bEarly);

    const aTail = sampleSurfaceJolt({ index: 0, seed: 5, duration: 1.2 }, 1.15);
    expect(Math.abs(aTail.offset[1])).toBeLessThan(0.003);
    expect(Math.abs(aTail.offset[0])).toBeLessThan(0.002);
    expect(Math.abs(aTail.yawRad)).toBeLessThan(0.01);

    sampleSurfaceJolt({ index: 0, seed: 5, duration: 1.2 }, 2.5);
    const revisited = sampleSurfaceJolt({ index: 0, seed: 5, duration: 1.2 }, 0.06);
    expect(revisited).toEqual(aEarly);

    const scratch = {
      offset: [1, 1, 1] as [number, number, number],
      yawRad: 9,
      rockRad: 9,
      rollRad: 9,
      active: false,
    };
    const ret = sampleSurfaceJolt({ index: 0, seed: 5, duration: 1.2 }, 0.06, scratch);
    expect(ret).toBe(scratch);
    expect(scratch).toEqual(aEarly);
  });
});
