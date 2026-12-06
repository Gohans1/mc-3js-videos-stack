import { expect, test } from "bun:test";

import { compileLayerTiming } from "../../packages/live-studio/src/layer-timing.mjs";
import { floatValveAt } from "../../templates/film/src/float-valve-motion";
import timing from "../../templates/film/src/timeline/timing.json";

test("the hook shows the result, then the float rises and seals the inlet", () => {
  const hook = floatValveAt(0);
  const filling = floatValveAt(5);
  const beforeSeal = floatValveAt(9);
  const sealed = floatValveAt(14);
  expect(hook).toEqual(sealed);
  expect(filling.level).toBeLessThan(beforeSeal.level);
  expect(filling.flow).toBe(1);
  expect(beforeSeal.flow).toBeGreaterThan(0);
  expect(sealed.flow).toBe(0);
  expect(sealed.level).toBeGreaterThan(beforeSeal.level);
  expect(floatValveAt(5)).toEqual(filling);
});

test("the demo retimes picture and narration together and keeps ambience running under the hold", () => {
  const picture = compileLayerTiming(timing, 18, "picture");
  const voice = compileLayerTiming(timing, 18, "voice");
  const ambience = compileLayerTiming(timing, 18, "audio");
  expect(picture.duration).toBeCloseTo(18.2, 2);
  expect(picture.outputAt(11)).toBeCloseTo(voice.outputAt(11), 6);
  expect(picture.outputAt(11)).toBeLessThan(11);
  expect(picture.sourceAt(13.85)).toBeCloseTo(13.8, 6);
  expect(picture.sourceAt(13.95)).toBeCloseTo(13.8, 6);
  expect(ambience.sourceAt(13.85)).toBeCloseTo(13.85, 6);
  expect(ambience.sourceAt(13.95)).toBeCloseTo(13.95, 6);
});
