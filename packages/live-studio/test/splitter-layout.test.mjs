import { describe, expect, test } from "bun:test";

import {
  clampSplitterLayout,
  parseStoredSize,
  sanitizeStoredSize,
} from "../app/components/splitter-layout";

describe("splitter-layout invariants", () => {
  test("parseStoredSize and sanitizeStoredSize reject malformed/NaN/Infinity/negative values and clamp sub-min", () => {
    for (const bad of [null, "", "   ", "NaN", "-50", "Infinity"]) {
      expect(parseStoredSize(bad)).toBeNull();
    }
    expect(Object.is(parseStoredSize("-0"), 0)).toBe(true);
    expect(parseStoredSize("340.6")).toBe(341);

    expect(sanitizeStoredSize(Number.NaN, 260)).toBeNull();
    expect(sanitizeStoredSize(Number.POSITIVE_INFINITY, 260)).toBeNull();
    expect(sanitizeStoredSize(-10, 260)).toBeNull();
    expect(sanitizeStoredSize(0, 260)).toBe(0);
    expect(sanitizeStoredSize(0, 280, false)).toBe(280);
    expect(sanitizeStoredSize(45, 260)).toBe(260);
  });

  test("clampSplitterLayout keeps Stage >= minimum width across wide=3, folded panes, and viewport resize", () => {
    const w3 = clampSplitterLayout({
      vw: 1440,
      vh: 900,
      wideAttr: "3",
      rawLibW: 900,
      rawSideW: 600,
      rawEditH: null,
      rawReviewW: null,
      editMin: 142,
    });
    expect(w3.libW).toBeLessThanOrEqual(w3.libMax);
    expect(w3.sideW).toBeLessThanOrEqual(w3.sideMax);
    expect(1440 - 24 - (w3.libW ?? 0) - (w3.sideW ?? 0)).toBeGreaterThanOrEqual(320);

    const folded = clampSplitterLayout({
      vw: 1440,
      vh: 900,
      wideAttr: "3",
      rawLibW: 1100,
      rawSideW: 0,
      rawEditH: 0,
      rawReviewW: 0,
      editMin: 144,
    });
    expect(folded.sideW).toBe(0);
    expect(folded.editH).toBe(0);
    expect(folded.reviewW).toBe(280);

    const resized = clampSplitterLayout({
      vw: 1264,
      vh: 625,
      wideAttr: undefined,
      rawLibW: null,
      rawSideW: null,
      rawEditH: 680,
      rawReviewW: 1200,
      editMin: 142,
    });
    expect(resized.editH).toBe(resized.editMax);
    expect(resized.reviewW).toBe(resized.reviewMax);
  });
});
