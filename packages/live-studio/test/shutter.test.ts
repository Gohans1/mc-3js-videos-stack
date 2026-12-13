import { expect, test } from "bun:test";

import { ShotsTimeline } from "../src/contract";
import {
  apertureSamples,
  compileShutterBounds,
  MAX_SHUTTER_SAMPLES,
  samplesForMotion,
  SHUTTER_TIMINGS,
  shutterBounds,
  shutterSamples,
  shutterTimes,
} from "../src/shutter";

test("centred shutter clips at a cut and distributes the surviving samples evenly", () => {
  const before = shutterTimes(0.995, 30, 4, 0, 1, { angle: 360, timing: "center" });
  const after = shutterTimes(1, 30, 4, 1, 2, { angle: 360, timing: "center" });
  expect(before).toHaveLength(4);
  expect(Math.max(...before)).toBeLessThan(1);
  expect(Math.min(...after)).toBeGreaterThan(1);
  expect(before[1] - before[0]).toBeCloseTo(before[3] - before[2], 9);
  expect(after[1] - after[0]).toBeCloseTo(after[3] - after[2], 9);
  expect(shutterTimes(1, 30, 4, 1, 2, { angle: 0, timing: "close" })).toEqual([1]);
});

test("closing shutter honours phase without sampling outside a shot", () => {
  const samples = shutterTimes(1.25, 30, 4, 1, 2, { angle: 180, timing: "close", phase: -0.25 });
  expect(Math.max(...samples)).toBeLessThan(1.25 - 0.25 / 30);
  expect(Math.min(...samples)).toBeGreaterThan(1.25 - 0.75 / 30);
});

test("aperture samples are deterministic and lie inside the pupil", () => {
  const points = apertureSamples(8);
  expect(points).toEqual(apertureSamples(8));
  expect(new Set(points.map((p) => [p?.x, p?.y].join(","))).size).toBe(8);
  expect(points.every((p) => !!p && Math.hypot(p.x, p.y) < 1)).toBe(true);
  expect(apertureSamples(1)).toEqual([undefined]);
});

test("increasing the camera turn raises or preserves the shutter sample count", () => {
  const before = { facing: [0, 0, -1] };
  const samples = (degrees: number) => {
    const radians = (degrees * Math.PI) / 180;
    const after = { facing: [Math.sin(radians), 0, -Math.cos(radians)] };
    return samplesForMotion(8, before, after, 50, 1920);
  };
  expect(samples(0.1)).toBe(8);
  expect(samples(30)).toBe(MAX_SHUTTER_SAMPLES);
  for (let angle = 0; angle < 30; angle += 0.125)
    expect(samples(angle + 0.125)).toBeGreaterThanOrEqual(samples(angle));
  expect(samplesForMotion(8, before, { facing: [Number.NaN, 0, 0] }, 50, 1920)).toBe(8);
});

test("the shutter stops at a camera key's cut inside a shot, as at a shot's start", () => {
  expect(shutterBounds(10, 0, 20, [], [5, 10.01, 15])).toEqual([5, 10.01]);
  expect(shutterBounds(10.01, 0, 20, [], [5, 10.01, 15])).toEqual([10.01, 15]);
  const [from, to] = shutterBounds(10, 0, 20, [], [10.01]);
  expect(Math.max(...shutterTimes(10, 30, 8, from, to))).toBeLessThan(10.01);
});

test.each(SHUTTER_TIMINGS)("a %s shutter never samples across a camera cut", (timing) => {
  for (const fps of [24, 30, 60]) {
    for (const cut of [0.27, 1 / 3, 19 / 24, 1.18]) {
      for (const offset of [-0.25, 0, 0.25]) {
        const t = cut + offset / fps;
        const bounds = shutterBounds(t, 0, 2, [], [cut]);
        const [from, to] = t < cut ? [0, cut] : [cut, 2];
        for (const phase of [-1, -0.25, 0, 0.25, 1]) {
          for (const angle of [0, 90, 180, 360]) {
            for (const count of [1, 2, 8, 64]) {
              const times = shutterTimes(t, fps, count, ...bounds, { timing, phase, angle });
              expect(times.length === 1 || times.length === count).toBe(true);
              expect(
                times.every((at, i) => at >= from && at < to && (!i || at >= times[i - 1])),
              ).toBe(true);
            }
          }
        }
      }
    }
  }
});

test("the render's shutter index agrees with direct lookup across discontinuities", () => {
  const placements = [
    { from: 0, sourceFrom: 0, sourceTo: 0.5 },
    { from: 0.5, sourceFrom: 0.5, sourceTo: 1 },
    { from: 1, sourceFrom: 1.3, sourceTo: 1.7 },
    { from: 1.4, sourceFrom: 1.7, sourceTo: 1.7, frame: 1.7 },
    { from: 1.6, sourceFrom: 1.7, sourceTo: 2, blank: true },
    { from: 1.9, sourceFrom: 2, sourceTo: 2.4 },
  ];
  for (const spans of [[], placements, placements.slice(0, 3), placements.slice(3)]) {
    for (const cuts of [[], [0.27], [1.4, 0.27, 1, 0.27], [1, 1.9]]) {
      const indexed = compileShutterBounds(spans, cuts);
      for (const [start, end] of [
        [0, 2.4],
        [0.25, 1.4],
        [1.4, 2],
      ]) {
        const frames = Array.from({ length: 145 }, (_, i) => i / 60).filter(
          (t) => t >= start && t < end,
        );
        for (const t of frames) {
          expect(indexed(t, start, end)).toEqual(shutterBounds(t, start, end, spans, cuts));
        }
      }
    }
  }
});

test("the shutter index keeps the direct lookup's zero-boundary ordering", () => {
  for (const cuts of [[0, -0], [-0, 0], [-0]]) {
    const lookup = compileShutterBounds([], cuts);
    for (const time of [-0.5, -0, 0.5]) {
      const expected = shutterBounds(time, -1, 1, [], cuts);
      const actual = lookup(time, -1, 1);
      expect(Object.is(actual[0], expected[0])).toBe(true);
      expect(Object.is(actual[1], expected[1])).toBe(true);
    }
  }
});

test("increasing a lateral camera move never reduces its shutter sampling", () => {
  for (const samples of [2, 8, 32]) {
    for (const fov of [28, 38, 60, 90]) {
      for (const height of [480, 960, 2160]) {
        for (const focusDist of [0.3, 1.4, 4]) {
          const from = { facing: [0, 0, -1], pos: [0, 0, 0], focusDist };
          let previous = samples;
          for (const x of [0, 0.001, 0.01, 0.02, 0.04, 0.08, 0.16, 1, 2]) {
            const count = samplesForMotion(samples, from, { ...from, pos: [x, 0, 0] }, fov, height);
            expect(count).toBeGreaterThanOrEqual(previous);
            expect(count).toBeLessThanOrEqual(MAX_SHUTTER_SAMPLES);
            previous = count;
          }
          expect(previous).toBe(MAX_SHUTTER_SAMPLES);
        }
      }
    }
  }
});

test("per-shot shutter.samples boosts multi-sample renders up to MAX_SHUTTER_SAMPLES without slowing 1-sample renders", () => {
  expect(shutterSamples(1, { samples: 32 })).toBe(1);
  expect(shutterSamples(8)).toBe(8);
  expect(shutterSamples(8, { samples: 32 })).toBe(32);
  expect(shutterSamples(16, { samples: 8 })).toBe(16);
  expect(shutterSamples(8, { samples: 200 })).toBe(MAX_SHUTTER_SAMPLES);
  expect(shutterSamples(8, { samples: Number.NaN })).toBe(8);
  expect(shutterSamples(8, { samples: Number.POSITIVE_INFINITY })).toBe(8);

  const ok = ShotsTimeline.safeParse([{ t: 0, shutter: { samples: 32 } }]);
  expect(ok.success).toBe(true);
  expect(ShotsTimeline.safeParse([{ t: 0, shutter: { samples: 0 } }]).success).toBe(false);
  expect(ShotsTimeline.safeParse([{ t: 0, shutter: { samples: 65 } }]).success).toBe(false);
  expect(ShotsTimeline.safeParse([{ t: 0, shutter: { samples: 12.5 } }]).success).toBe(false);
});

test("samplesForMotion boosts shutter samples for fast linear trucks and dollies, not only camera rotation", () => {
  const fwd = [0, 0, -1];
  expect(
    samplesForMotion(
      8,
      { facing: fwd, pos: [0, 0, 0], focusDist: 1.4 },
      { facing: fwd, pos: [0.017, 0, 0], focusDist: 1.4 },
      38,
      960,
    ),
  ).toBeGreaterThan(24);
  expect(
    samplesForMotion(
      8,
      { facing: fwd, pos: [0, 0, 0], focusDist: 1.4 },
      { facing: fwd, pos: [0.001, 0, 0], focusDist: 1.4 },
      38,
      960,
    ),
  ).toBe(8);
  expect(
    samplesForMotion(
      8,
      { facing: fwd, pos: [0, 0, 0], focusDist: 1.0 },
      { facing: fwd, pos: [0, 0, -0.05], focusDist: 1.0 },
      45,
      960,
    ),
  ).toBeGreaterThan(16);
  expect(
    samplesForMotion(
      8,
      { facing: [0, 0, -1], pos: [0, 0, 0], focusDist: 1.5 },
      { facing: [Number.NaN, 0, 0], pos: [0, 0, 0], focusDist: 1.5 },
      45,
      960,
    ),
  ).toBe(8);
});

test("live-studio/shutter subpath exports Halton sub-pixel jitter and cinema aperture samplers", async () => {
  const mod = await import("live-studio/shutter");
  const jitter = mod.subPixelJitter(3, 16);
  expect(jitter.x).toBeGreaterThanOrEqual(-0.5);
  expect(jitter.x).toBeLessThanOrEqual(0.5);
  expect(jitter.y).toBeGreaterThanOrEqual(-0.5);
  expect(jitter.y).toBeLessThanOrEqual(0.5);
  const samples = mod.cinemaApertureSamples(8, { blades: 6, anamorphicRatio: 0.5, catsEye: 0.2, time: 1.25 });
  expect(samples.length).toBe(8);
  for (const s of samples) {
    expect(s).toBeDefined();
    expect(Number.isFinite(s!.x) && Number.isFinite(s!.y)).toBe(true);
  }
});
