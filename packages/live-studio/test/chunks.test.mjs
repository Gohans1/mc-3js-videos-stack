import { expect, test } from "bun:test";

import { chunksOf, spanOf, stillFrameOf } from "../src/frame.ts";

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
