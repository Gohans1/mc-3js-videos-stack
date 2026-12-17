import { expect, test } from "bun:test";

import {
  chunksOf,
  FINAL_LONG_SIDES,
  isRenderRes,
  renderBitrateOf,
  resolveRenderRes,
  sizeOf,
  spanOf,
  stillFrameOf,
} from "../src/frame.ts";

test("a film is cut into 30 s chunks of frames, the last one holding what is left", () => {
  expect(chunksOf(75, 30, 30)).toEqual([
    [0, 899],
    [900, 1799],
    [1800, 2249],
  ]);
});

test("a film a hair past a chunk's end, under one frame, makes no empty chunk", () => {
  expect(chunksOf(30.01, 30, 30)).toEqual([[0, 899]]);
});

test("a span is drawn from whole frames, and named at the seconds those frames show", () => {
  expect(spanOf([10.01, 12.01], 30)).toEqual({ first: 300, last: 359, file: "span_10-12.mp4" });
  expect(spanOf([10.05, 12], 30)).toEqual({ first: 302, last: 359, file: "span_10.07-12.mp4" });
});

test("a span past the film's last frame ends on it, and is named by the frames it holds", () => {
  expect(spanOf([9.9, 10.05], 30, 299)).toEqual({ first: 297, last: 299, file: "span_9.9-10.mp4" });
});

test("a still in the final half-frame clamps to the film's last valid frame", () => {
  const lastFrame = chunksOf(41.395, 30, 30).at(-1)[1];
  expect(lastFrame).toBe(1240);
  expect(stillFrameOf(41.39, 30, lastFrame)).toBe(1240);
  expect(stillFrameOf(41.395, 30, lastFrame)).toBe(1240);
  expect(stillFrameOf(10, 30, 299)).toBe(299);
  expect(stillFrameOf(4, 30, 299)).toBe(120);
  expect(stillFrameOf(41.39, 30)).toBe(1242);
});

test("final resolution defaults to 1440 for both 9:16 and 16:9 with CLI > config > default precedence", () => {
  expect(resolveRenderRes(undefined, undefined)).toBe("1440");
  expect(resolveRenderRes(undefined, 1080)).toBe("1080");
  expect(resolveRenderRes("2160", 1080)).toBe("2160");
  expect(isRenderRes("1440")).toBe(true);
  expect(isRenderRes("toString")).toBe(false);
  expect(isRenderRes("constructor")).toBe(false);
  expect(sizeOf("9:16", FINAL_LONG_SIDES[resolveRenderRes(undefined, undefined)])).toEqual([
    1440, 2560,
  ]);
  expect(sizeOf("16:9", FINAL_LONG_SIDES[resolveRenderRes(undefined, undefined)])).toEqual([
    2560, 1440,
  ]);
});

test("video bitrates scale by 1.5x at 60 fps for final resolutions and draft clips", () => {
  expect(renderBitrateOf(true, "1080", 30)).toBe(16e6);
  expect(renderBitrateOf(true, "1080", 60)).toBe(24e6);
  expect(renderBitrateOf(true, "1440", 30)).toBe(32e6);
  expect(renderBitrateOf(true, "1440", 60)).toBe(48e6);
  expect(renderBitrateOf(true, "2160", 30)).toBe(60e6);
  expect(renderBitrateOf(true, "2160", 60)).toBe(90e6);
  expect(renderBitrateOf(false, "1440", 30)).toBe(4e6);
  expect(renderBitrateOf(false, "1440", 60)).toBe(6e6);
});
