import { expect, test } from "bun:test";

import {
  type AudioClip,
  isPristineNarrationClips,
  narrationBricks,
} from "../../packages/live-studio/src/narration-bricks.ts";

const placed = [
  { id: "a", start: 0, spokenStart: 0, spokenEnd: 1, naturalEnd: 1.2, words: [] },
  { id: "b", start: 1.4, spokenStart: 1.4, spokenEnd: 2, naturalEnd: 2.2, words: [] },
];
const laid = (existing: AudioClip[] = []) =>
  narrationBricks({ beds: [], sfx: [] }, "narration", existing, placed as never, placed as never, 3);

test.each([
  ["reverb", { reverb: { space: "hall" } }],
  ["a field no code knows yet", { sparkle: 1 }],
  ["a mute the other brick does not have", { muted: true }],
])("a brick a person gave %s is not re-laid", (_, change) => {
  const [first, second] = laid();

  expect(isPristineNarrationClips([{ ...first!, ...change }, second!], placed, true)).toBe(false);
});

test("fields left at their defaults do not make a brick hand-made", () => {
  const bricks = laid().map((c, i) => ({ ...c, id: `voice-${i}`, rate: 1, fadeIn: 0, filters: [] }));

  expect(isPristineNarrationClips(bricks, placed, true)).toBe(true);
});

test("a narration muted as a whole is re-laid and stays muted", () => {
  const muted = laid().map((c) => ({ ...c, muted: true }));

  expect(isPristineNarrationClips(muted, placed, true)).toBe(true);
  expect(laid(muted).map((c) => c.muted)).toEqual([true, true]);
});
