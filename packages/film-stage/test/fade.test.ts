import { expect, test } from "bun:test";

import { EASES, hitPulse, lmix } from "../src/camera";
import { blackAt } from "../src/fade";

test("blackAt holds outside keys, interpolates between keys, and cuts cleanly on the cut frame", () => {
  expect(blackAt(undefined, 3)).toBe(0);

  const ks = [
    { t: 58, black: 0 },
    { t: 60, black: 1 },
  ];
  expect(blackAt(ks, 10)).toBe(0);
  expect(blackAt(ks, 61)).toBe(1);

  const fadeOut = [
    { t: 0, black: 1 },
    { t: 2, black: 0 },
  ];
  expect(blackAt(fadeOut, 0.5)).toBeCloseTo(1 - EASES.smooth(0.25), 9);
  expect(blackAt([fadeOut[0], { ...fadeOut[1], ease: "linear" }], 0.5)).toBeCloseTo(0.75, 9);
  expect(blackAt([fadeOut[0], { ...fadeOut[1], ease: [0.42, 0, 0.58, 1] }], 1)).toBeCloseTo(0.5, 6);

  const cutKs = [
    { t: 26.999, black: 0 },
    { t: 27, black: 1 },
    { t: 27.5, black: 0 },
  ];
  expect(blackAt(cutKs, 27 - 1 / 30)).toBe(0);
  expect(blackAt(cutKs, 27)).toBe(1);
});

test("Cinetic eases preserve boundary endpoints, anticipation, log interpolation, and hitPulse shape", () => {
  expect(EASES.jump(0.2)).toBeGreaterThan(EASES.snapOut(0.2));
  expect(EASES.snapOut(0.2)).toBeGreaterThan(EASES.settleOut(0.2));
  expect(EASES.anticipate(0.25)).toBeLessThan(0);
  expect(EASES.xpTravel(0.5)).toBeCloseTo(0.5, 5);
  expect(lmix(1, 4, 0.5)).toBeCloseTo(2, 6);
  expect(hitPulse(0)).toBe(0);
  expect(hitPulse(0.18)).toBeGreaterThan(0.7);
  expect(hitPulse(1)).toBeCloseTo(0, 6);
});
