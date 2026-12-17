import { expect, test } from "bun:test";

import { applyWordHighlight } from "../src/titles";
import {
  FONTS,
  fontsFor,
  resolveTextItem,
  resolveTextItems,
  stripSubtitlePunctuation,
  TEXT_PRESET_IDS,
  textPresetOf,
} from "../src/titles-catalog";

test("stripSubtitlePunctuation removes punctuation while preserving contractions, decimals, negatives, combining marks, and non-empty lines", () => {
  expect(stripSubtitlePunctuation("Wait, really?! Yes; first: go.")).toBe("Wait really Yes first go");
  expect(stripSubtitlePunctuation("But bro, it's too dark — 3.5s, 30,000 FT!")).toBe(
    "But bro it's too dark 3.5s 30,000 FT",
  );
  expect(stripSubtitlePunctuation('"Hello," he said... One—two\nWhy you,\ncan\'t.')).toBe(
    "Hello he said One two\nWhy you\ncan't",
  );
  expect(stripSubtitlePunctuation("high-speed -- test")).toBe("high-speed test");
  expect(stripSubtitlePunctuation("It dropped to -40 degrees; (-14 LUFS)!")).toBe(
    "It dropped to -40 degrees -14 LUFS",
  );
  expect(stripSubtitlePunctuation("a\u0301-b\u0301")).toBe("a\u0301-b\u0301");
  expect(stripSubtitlePunctuation("...\n...")).toBe("");
  expect(stripSubtitlePunctuation("   \n  !  \n   ")).toBe("");
  expect(stripSubtitlePunctuation("—\nWait, really?")).toBe("Wait really");
  expect(stripSubtitlePunctuation("Hello,\n...")).toBe("Hello");
  expect(stripSubtitlePunctuation("Line 1\n...\nLine 2")).toBe("Line 1\nLine 2");
});

test("titles-catalog resolves default preset only, preset:null opt-out, fontsFor, and bridgeSeamlessGaps", () => {
  expect(TEXT_PRESET_IDS).toEqual(["default"]);
  expect(textPresetOf("zack-d-films")).toBeNull();
  expect(textPresetOf("clean-caption")).toBeNull();
  expect(textPresetOf("doc-lower-third")).toBeNull();

  expect(fontsFor([{ font: "serif" }, { text: "a" }, { font: "serif" }]).map((f) => f.id)).toEqual([
    "sans",
    "serif",
  ]);
  expect(fontsFor([{ font: "serif", out: { fx: "fontCycle" } }])).toEqual(FONTS);
  expect(fontsFor({ preset: "default", items: [{ text: "hello" }] }).map((f) => f.id)).toEqual([
    "tahoma",
  ]);

  const doc = {
    preset: "default",
    defaults: { color: "#FFEEAA", stroke: { width: 6 } },
    items: [],
  };
  const merged = resolveTextItem(
    {
      from: 0,
      to: 1,
      text: "Wait, really?!",
      runs: [{ start: 6, end: 12, color: "#ffe475" }],
      stroke: { color: "#111111" },
    },
    doc,
  );
  expect(merged).toMatchObject({
    kind: "text",
    font: "tahoma",
    weight: 700,
    color: "#FFEEAA",
    text: "Wait really",
    stripPunctuation: true,
  });
  expect(merged.runs).toEqual([{ start: 5, end: 11, color: "#ffe475" }]);
  expect(merged.stroke).toEqual({ color: "#111111", width: 6, join: "miter", miterLimit: 4 });
  expect(
    resolveTextItem({ from: 0, to: 1, text: "clean", shadow: false, stroke: null }, doc).stroke,
  ).toBeUndefined();
  expect(resolveTextItem({ kind: "arrow", from: 0, to: 1 }, doc).color).toBeUndefined();
  expect(
    resolveTextItem(
      { from: 0, to: 1, text: "still", in: { fx: "none" } },
      { defaults: { kind: "text", in: { fx: "fade", len: 0.4 } }, items: [] },
    ).in,
  ).toBeUndefined();

  const detached = resolveTextItem(
    { preset: null, from: 0, to: 1, text: "Dr. Chen, 3:12 AM!", font: "mono", align: "left" },
    { preset: "default", defaults: { y: 0.76 }, items: [] },
  );
  expect(detached).toMatchObject({
    kind: "text",
    font: "mono",
    align: "left",
    text: "Dr. Chen, 3:12 AM!",
  });
  expect([detached.y, detached.stroke, detached.bold, detached.safeArea]).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);

  const bridged = resolveTextItems({
    preset: "default",
    items: [
      { from: 0, to: 0.534, text: "She jumped" },
      { from: 0.2, to: 2.0, y: 0.2, text: "30,000 FT" },
      { from: 0.567, to: 1.2, text: "from a plane" },
      { from: 1.233, to: 1.8, text: "wrong clock", timebase: "heard" },
      { from: 1.234, to: 2.0, text: "and survived" },
    ],
  });
  expect([bridged[0].to, bridged[1].to, bridged[2].to]).toEqual([0.567, 2.0, 1.234]);
});

test("resolveTextItem remaps highlight word indices and runs across dropped, split, and multiline punctuation", () => {
  const remappedDrop = resolveTextItem(
    {
      from: 0,
      to: 2,
      text: "Wait — what happened?",
      highlight: [
        [0, 0],
        [0.25, 1],
        [0.5, 2],
        [1.0, 3],
      ],
    },
    { preset: "default" },
  );
  expect(remappedDrop.text).toBe("Wait what happened");
  expect(remappedDrop.highlight).toEqual([
    [0, 0],
    [0.5, 1],
    [1.0, 2],
  ]);
  expect(applyWordHighlight(remappedDrop, 0.5).runs).toEqual([
    { start: 5, end: 9, color: "#ffe475" },
  ]);
  expect(applyWordHighlight(remappedDrop, 1.0).runs).toEqual([
    { start: 10, end: 18, color: "#ffe475" },
  ]);

  const remappedSplit = resolveTextItem(
    {
      from: 0,
      to: 2,
      text: "One—two three.",
      highlight: [
        [0, 0],
        [1.0, 1],
      ],
    },
    { preset: "default" },
  );
  expect(remappedSplit.text).toBe("One two three");
  expect(remappedSplit.highlight).toEqual([
    [0, 0],
    [1.0, 2],
  ]);
  expect(applyWordHighlight(remappedSplit, 1.0).runs).toEqual([
    { start: 8, end: 13, color: "#ffe475" },
  ]);

  const remappedMultiline = resolveTextItem(
    {
      from: 0,
      to: 2,
      text: "—\nWait, really?\n...",
      runs: [{ start: 8, end: 14, color: "#00ff88" }],
      highlight: [
        [0, 0],
        [0.5, 1],
        [1.0, 2],
        [1.5, 3],
      ],
    },
    { preset: "default" },
  );
  expect(remappedMultiline.text).toBe("Wait really");
  expect(remappedMultiline.runs).toEqual([{ start: 5, end: 11, color: "#00ff88" }]);
  expect(remappedMultiline.highlight).toEqual([
    [0.5, 0],
    [1.0, 1],
  ]);
  expect(applyWordHighlight(remappedMultiline, 1.0).runs).toEqual([
    { start: 5, end: 11, color: "#00ff88" },
    { start: 5, end: 11, color: "#ffe475" },
  ]);
});
