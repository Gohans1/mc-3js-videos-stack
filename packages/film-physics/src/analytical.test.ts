import { describe, expect, test } from "bun:test";

import { bakeDoorFall, sampleBallisticArc, sampleImpactShake } from "./analytical.ts";

describe("bakeDoorFall", () => {
  test("accelerates monotonically to slamTime and rebounds with damped peaks", () => {
    const endAngle = Math.PI / 2 - 0.035;
    const door = bakeDoorFall({
      height: 2.0,
      startAngleRad: 0,
      endAngleRad: endAngle,
      initialAngularVel: 2.5,
      restitution: 0.35,
      maxSeconds: 2.0,
    });

    expect(door.slamTime).toBeGreaterThan(0.1);
    expect(door.slamTime).toBeLessThan(1.2);
    expect(door.bounces.length).toBeGreaterThanOrEqual(2);
    expect(door.bounces[0]).toBeCloseTo(door.slamTime, 5);

    expect(door.angleAt(-0.5)).toBe(0);
    expect(door.angleAt(0)).toBe(0);

    let prev = door.angleAt(0);
    for (let t = 0.02; t <= door.slamTime - 0.01; t += 0.02) {
      const cur = door.angleAt(t);
      expect(cur).toBeGreaterThan(prev);
      prev = cur;
    }

    expect(door.angleAt(door.slamTime)).toBeCloseTo(endAngle, 2);

    const firstBounceMin = (() => {
      let minA = endAngle;
      const tEnd = door.bounces[1]!;
      for (let t = door.bounces[0]!; t <= tEnd; t += 0.002) {
        minA = Math.min(minA, door.angleAt(t));
      }
      return minA;
    })();
    expect(firstBounceMin).toBeLessThan(endAngle - 0.005);

    if (door.bounces.length >= 3) {
      let secondBounceMin = endAngle;
      for (let t = door.bounces[1]!; t <= door.bounces[2]!; t += 0.002) {
        secondBounceMin = Math.min(secondBounceMin, door.angleAt(t));
      }
      expect(endAngle - secondBounceMin).toBeLessThan(endAngle - firstBounceMin);
    }

    expect(door.angleAt(door.duration)).toBeCloseTo(endAngle, 2);
  });

  test("rejects non-positive height or inverted angle bounds", () => {
    expect(() => bakeDoorFall({ height: 0 })).toThrow();
    expect(() => bakeDoorFall({ height: -1 })).toThrow();
    expect(() => bakeDoorFall({ height: 2, startAngleRad: 1, endAngleRad: 0.5 })).toThrow();
  });
});

describe("sampleImpactShake", () => {
  test("returns exact zero before start, peaks hop cleanly, and decays rocking", () => {
    const spec = {
      start: 1.5,
      freq: 40,
      decay: 6,
      hopHeight: 0.08,
      hopDuration: 0.3,
      rockAngle: 0.15,
      toppleAngle: Math.PI / 2,
      toppleDuration: 0.4,
    };

    expect(sampleImpactShake(spec, 0)).toEqual({ offsetY: 0, rockRad: 0, toppleRad: 0 });
    expect(sampleImpactShake(spec, 1.5)).toEqual({ offsetY: 0, rockRad: 0, toppleRad: 0 });

    const midHop = sampleImpactShake(spec, 1.65);
    expect(midHop.offsetY).toBeCloseTo(0.08, 4);
    expect(midHop.toppleRad).toBeGreaterThan(0);
    expect(midHop.toppleRad).toBeLessThan(Math.PI / 2);

    const postHop = sampleImpactShake(spec, 1.85);
    expect(postHop.offsetY).toBe(0);

    const settled = sampleImpactShake(spec, 3.5);
    expect(settled.offsetY).toBe(0);
    expect(Math.abs(settled.rockRad)).toBeLessThan(1e-4);
    expect(settled.toppleRad).toBeCloseTo(Math.PI / 2, 6);
  });

  test("is deterministic and seek-invariant across arbitrary scrub order", () => {
    const spec = { start: 0.5, hopHeight: 0.05, rockAngle: 0.2, toppleAngle: 1.2 };
    const forward = sampleImpactShake(spec, 0.72);
    sampleImpactShake(spec, 4.0);
    sampleImpactShake(spec, 0.1);
    const revisited = sampleImpactShake(spec, 0.72);
    expect(revisited).toEqual(forward);
  });
});

describe("sampleBallisticArc", () => {
  test("returns exact origin before start and matches vacuum parabola when drag is zero", () => {
    const opts = {
      start: 2.0,
      origin: [1, 3, -2] as [number, number, number],
      velocity: [4, 5, -2] as [number, number, number],
      drag: 0,
      gravity: 9.81,
      groundY: 0,
      spinSpeed: 6,
    };

    const pre = sampleBallisticArc(opts, 1.5);
    expect(pre.position).toEqual([1, 3, -2]);
    expect(pre.spinRad).toBe(0);
    expect(pre.bounces).toBe(0);
    expect(pre.grounded).toBe(false);

    const dt = 0.5;
    const mid = sampleBallisticArc(opts, 2.0 + dt);
    expect(mid.position[0]).toBeCloseTo(1 + 4 * dt, 5);
    expect(mid.position[1]).toBeCloseTo(3 + 5 * dt - 0.5 * 9.81 * dt * dt, 4);
    expect(mid.position[2]).toBeCloseTo(-2 - 2 * dt, 5);
    expect(mid.spinRad).toBeCloseTo(6 * dt, 5);
    expect(mid.bounces).toBe(0);
  });

  test("bounces on groundY with restitution, applies friction, and settles deterministically", () => {
    const opts = {
      start: 0,
      origin: [0, 1.2, 0] as [number, number, number],
      velocity: [3, 0, 0] as [number, number, number],
      drag: 0.2,
      gravity: 9.81,
      groundY: 0.1,
      restitution: 0.4,
      friction: 0.6,
      spinSpeed: 10,
    };

    const late = sampleBallisticArc(opts, 3.0);
    expect(late.bounces).toBeGreaterThanOrEqual(1);
    expect(late.grounded).toBe(true);
    expect(late.position[1]).toBeCloseTo(0.1, 4);
    expect(late.position[0]).toBeGreaterThan(0.5);

    const forward = sampleBallisticArc(opts, 0.75);
    sampleBallisticArc(opts, 5.0);
    const rewind = sampleBallisticArc(opts, 0.75);
    expect(rewind).toEqual(forward);
  });
});
