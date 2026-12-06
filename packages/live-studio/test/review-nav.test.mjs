import { describe, expect, test } from "bun:test";

import { pickSnapshotSource } from "../app/notes/review-nav.ts";

describe("pickSnapshotSource", () => {
  test("selects final when finalAt and at match playhead (including FPS-snapped timestamps), else render or null", () => {
    for (const t of [26.42, 0.75, 0.85, 1.65]) {
      const snapped = Math.round(t * 30) / 30;
      expect(
        pickSnapshotSource({
          at: t,
          playhead: snapped,
          finalAt: snapped,
          hasFinal: true,
          hasRender: true,
        }),
      ).toBe("final");
    }
    const nextFrame = Math.round(26.47 * 30) / 30;
    expect(
      pickSnapshotSource({
        at: 26.42,
        playhead: nextFrame,
        finalAt: nextFrame,
        hasFinal: true,
        hasRender: true,
      }),
    ).toBe("render");
    expect(
      pickSnapshotSource({ at: 12, playhead: 12, finalAt: 4, hasFinal: true, hasRender: true }),
    ).toBe("render");
    expect(
      pickSnapshotSource({ at: 12, playhead: 12, finalAt: 12, hasFinal: false, hasRender: true }),
    ).toBe("render");
    expect(
      pickSnapshotSource({ at: 12, playhead: 12, finalAt: -1, hasFinal: false, hasRender: false }),
    ).toBeNull();
  });
});
