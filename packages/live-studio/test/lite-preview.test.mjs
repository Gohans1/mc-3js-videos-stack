import { expect, test } from "bun:test";

import { smallVideoFfmpegArgs } from "../src/film.mjs";
import { litePreviewFfmpegArgs } from "../src/lite-preview.mjs";

test("disables AAC perceptual noise substitution in lite preview ffmpeg args", () => {
  const args = litePreviewFfmpegArgs("in.mp4", "out.mp4");
  const aacIdx = args.indexOf("aac");
  expect(aacIdx).toBeGreaterThan(0);
  expect(args.slice(aacIdx - 1, aacIdx + 3)).toEqual(["-c:a", "aac", "-aac_pns", "disable"]);
});

test("disables AAC perceptual noise substitution in studio smallVideo ffmpeg args", () => {
  const args = smallVideoFfmpegArgs("in.mp4", "out.mp4");
  const aacIdx = args.indexOf("aac");
  expect(aacIdx).toBeGreaterThan(0);
  expect(args.slice(aacIdx - 1, aacIdx + 3)).toEqual(["-c:a", "aac", "-aac_pns", "disable"]);
});
