import assert from "node:assert/strict";
import { describe, test } from "bun:test";

import { projectedRetimedLength } from "../app/sound/retime.ts";
import {
  applyLayerBatchSpeed,
  applyTextBatchSpeed,
  type BatchAudioClipInput,
  neighborMaxEnd,
  planBatchAudioRetime,
  scaleFxByFactor,
  scaleGroupSpansBySpeed,
  scaleKeyTimesBySpeed,
  scaleRowKeyTimesBySpeed,
  scaleSpanBySpeed,
  scaleSpeedValue,
} from "../app/timeline/ContextSpeedSection.tsx";
import { sampleSpeedCurve, smoothSpeedCurve } from "../src/speed-curve.mjs";
import { compileTiming } from "../src/timing.mjs";

describe("scaleSpanBySpeed", () => {
  test("scales duration inversely by speed factor", () => {
    const faster = scaleSpanBySpeed(2, 6, 2, 20);
    assert.equal(faster.from, 2);
    assert.equal(faster.to, 4);
    assert.equal(faster.duration, 2);
    assert.equal(faster.clamped, false);

    const slower = scaleSpanBySpeed(2, 6, 0.5, 20);
    assert.equal(slower.from, 2);
    assert.equal(slower.to, 10);
    assert.equal(slower.duration, 8);
    assert.equal(slower.clamped, false);
  });

  test("does not compound across repeated baseline tweaks and restores exact baseline on 1x reset", () => {
    const baselineFrom = 1.25;
    const baselineTo = 4.45;
    const maxEnd = 20;

    const at2x = scaleSpanBySpeed(baselineFrom, baselineTo, 2, maxEnd);
    const at15x = scaleSpanBySpeed(baselineFrom, baselineTo, 1.5, maxEnd);
    const reset = scaleSpanBySpeed(baselineFrom, baselineTo, 1, maxEnd);

    assert.equal(at2x.duration, 1.6);
    assert.equal(at15x.to, 3.383);
    assert.equal(reset.from, baselineFrom);
    assert.equal(reset.to, baselineTo);
  });

  test("clamps slower spans against neighbor maxEnd and faster spans against minLen", () => {
    const blocked = scaleSpanBySpeed(2, 4, 0.25, 5, 1 / 30);
    assert.equal(blocked.to, 5);
    assert.equal(blocked.duration, 3);
    assert.equal(blocked.clamped, true);

    const tiny = scaleSpanBySpeed(2, 2.05, 10, 10, 0.1);
    assert.equal(tiny.to, 2.1);
    assert.equal(tiny.duration, 0.1);
    assert.equal(tiny.clamped, true);
  });
});

describe("batch span, keyframe, and shot curve scaling", () => {
  test("scaleGroupSpansBySpeed scales multi-block spans proportionally around earliest start", () => {
    const items = [
      { from: 2, to: 4 },
      { from: 5, to: 7 },
    ];
    const faster = scaleGroupSpansBySpeed(items, 2, 20);
    assert.deepEqual(faster, [
      { from: 2, to: 3, duration: 1 },
      { from: 3.5, to: 4.5, duration: 1 },
    ]);
    const reset = scaleGroupSpansBySpeed(items, 1, 20);
    assert.deepEqual(reset, [
      { from: 2, to: 4, duration: 2 },
      { from: 5, to: 7, duration: 2 },
    ]);
  });

  test("scaleKeyTimesBySpeed scales relative timestamps around first key and respects maxEnd", () => {
    assert.deepEqual(scaleKeyTimesBySpeed([1, 2, 4], 2, 10), [1, 1.5, 2.5]);
    assert.deepEqual(scaleKeyTimesBySpeed([1, 2, 4], 0.25, 7), [1, 3, 7]);
    assert.deepEqual(scaleKeyTimesBySpeed([1, 2, 4], 1, 10), [1, 2, 4]);
  });

  test("scaleRowKeyTimesBySpeed keeps non-contiguous selections strictly monotonic without crossing unselected keys", () => {
    const rowTimes = [0, 1, 2, 4, 5];
    const selected = [0, 2, 4];
    const minGap = 1 / 30;

    for (const factor of [2, 0.5, 0.25, 4]) {
      const mapped = scaleRowKeyTimesBySpeed(rowTimes, selected, factor, 10, minGap);
      const nextRow = rowTimes.map((t, i) => mapped.get(i) ?? t);
      assert.equal(nextRow[1], 1);
      assert.equal(nextRow[3], 4);
      for (let i = 1; i < nextRow.length; i++) {
        assert.ok(
          nextRow[i]! >= nextRow[i - 1]!,
          `Expected monotonic row at factor ${factor}, got ${JSON.stringify(nextRow)}`,
        );
      }
      assert.ok(nextRow[0]! <= 1 - minGap + 1e-3);
      assert.ok(nextRow[2]! >= 1 + minGap - 1e-3 && nextRow[2]! <= 4 - minGap + 1e-3);
      assert.ok(nextRow[4]! >= 4 + minGap - 1e-3);
    }

    const reset = scaleRowKeyTimesBySpeed(rowTimes, selected, 1, 10, minGap);
    assert.deepEqual(
      selected.map((i) => reset.get(i)),
      [0, 2, 5],
    );
  });

  test("scaleRowKeyTimesBySpeed stays monotonic when unselected neighbors are closer than 2 * minGap", () => {
    const tightSingle = [1.0, 1.01, 1.02];
    for (const factor of [2, 0.5, 4, 0.25]) {
      const m = scaleRowKeyTimesBySpeed(tightSingle, [1], factor, 10, 1 / 30);
      const next = tightSingle.map((t, i) => m.get(i) ?? t);
      assert.ok(next[0]! <= next[1]! && next[1]! <= next[2]!, `Got ${JSON.stringify(next)}`);
    }

    const tightRun = [1.0, 1.005, 1.01, 1.02];
    for (const factor of [2, 0.5, 4, 0.25]) {
      const m = scaleRowKeyTimesBySpeed(tightRun, [1, 2], factor, 10, 1 / 30);
      const next = tightRun.map((t, i) => m.get(i) ?? t);
      for (let i = 1; i < next.length; i++) {
        assert.ok(next[i]! >= next[i - 1]!, `Expected monotonic at ${factor}, got ${JSON.stringify(next)}`);
      }
      assert.equal(next[0], 1.0);
      assert.equal(next[3], 1.02);
    }
  });

  test("scaleRowKeyTimesBySpeed supports shared origin across multiple rows", () => {
    const rowA = [1, 3, 5];
    const rowB = [2, 4];
    const mapA = scaleRowKeyTimesBySpeed(rowA, [0, 1, 2], 2, 10, 1 / 30, 1);
    const mapB = scaleRowKeyTimesBySpeed(rowB, [0, 1], 2, 10, 1 / 30, 1);
    assert.deepEqual([mapA.get(0), mapA.get(1), mapA.get(2)], [1, 2, 3]);
    assert.deepEqual([mapB.get(0), mapB.get(1)], [1.5, 2.5]);
  });

  test("applyTextBatchSpeed and applyLayerBatchSpeed do not compound across 2x -> 1.5x -> 1x reset", () => {
    const texts = [
      { from: 1, to: 3, in: { fx: "fade", len: 0.4 }, out: { fx: "fade", len: 0.6 } },
      { from: 4, to: 6, in: { fx: "fade", len: 0.2 } },
    ];
    const textBase = [
      { index: 0, from: 1, to: 3, maxEnd: 10, inLen: 0.4, outLen: 0.6 },
      { index: 1, from: 4, to: 6, maxEnd: 10, inLen: 0.2 },
    ];
    for (const ripple of [false, true]) {
      applyTextBatchSpeed(texts, textBase, 2, { ripple, timelineEnd: 10, minLen: 1 / 30 });
      assert.equal(texts[0]!.to - texts[0]!.from, 1);
      assert.equal(texts[0]!.in!.len, 0.2);
      applyTextBatchSpeed(texts, textBase, 1.5, { ripple, timelineEnd: 10, minLen: 1 / 30 });
      assert.ok(Math.abs(texts[0]!.to - texts[0]!.from - 2 / 1.5) < 0.01);
      applyTextBatchSpeed(texts, textBase, 1, { ripple, timelineEnd: 10, minLen: 1 / 30 });
      assert.equal(texts[0]!.from, 1);
      assert.equal(texts[0]!.to, 3);
      assert.equal(texts[0]!.in!.len, 0.4);
      assert.equal(texts[0]!.out!.len, 0.6);
      assert.equal(texts[1]!.from, 4);
      assert.equal(texts[1]!.to, 6);
    }

    const layers = [
      { id: "l1", from: 0, to: 4 },
      { id: "l2", from: 5, to: 7 },
    ];
    const layerBase = [
      { id: "l1", from: 0, to: 4, maxEnd: 10 },
      { id: "l2", from: 5, to: 7, maxEnd: 10 },
    ];
    applyLayerBatchSpeed(layers, layerBase, 2, { ripple: true, timelineEnd: 10, minLen: 1 / 30 });
    assert.deepEqual(layers, [
      { id: "l1", from: 0, to: 2 },
      { id: "l2", from: 2.5, to: 3.5 },
    ]);
    applyLayerBatchSpeed(layers, layerBase, 1, { ripple: true, timelineEnd: 10, minLen: 1 / 30 });
    assert.deepEqual(layers, [
      { id: "l1", from: 0, to: 4 },
      { id: "l2", from: 5, to: 7 },
    ]);
  });

  test("scaleSpeedValue scales scalar rates, curve points, Bezier handles, and cuts proportionally", () => {
    assert.deepEqual(scaleSpeedValue({ rate: 1.5 }, 2), { rate: 3 });
    assert.equal(scaleSpeedValue({ rate: 2 }, 0.5), null);
    assert.deepEqual(scaleSpeedValue(undefined, 1.5), { rate: 1.5 });

    const smooth = smoothSpeedCurve([
      [0, 1],
      [0.5, 2.4],
      [1, 1.2],
    ]);
    const scaled = scaleSpeedValue(smooth, 1.5);
    assert.ok(scaled && "curve" in scaled);
    for (const u of [0, 0.25, 0.5, 0.75, 1]) {
      const origRate = sampleSpeedCurve(smooth, u);
      const nextRate = sampleSpeedCurve(scaled, u);
      assert.ok(
        Math.abs(nextRate - origRate * 1.5) < 0.02,
        `Mismatch at u=${u}: expected ${origRate * 1.5}, got ${nextRate}`,
      );
    }

    const withCuts = scaleSpeedValue(
      {
        curve: [
          [0, 1],
          [0.5, 4],
          [1, 0.2],
        ],
        handles: [
          [1.5, 3],
          [2, 0.5],
        ],
        cuts: { "1": [1, 4] },
      },
      3,
    );
    assert.deepEqual(withCuts, {
      curve: [
        [0, 3],
        [0.5, 10],
        [1, 0.6],
      ],
      handles: [
        [4.5, 9],
        [6, 1.5],
      ],
      cuts: { "1": [3, 10] },
    });
  });

  test("scaleFxByFactor and neighborMaxEnd handle fx scaling and same-track limits", () => {
    assert.equal(scaleFxByFactor(0.6, 3, 1.5), 0.3);
    assert.equal(scaleFxByFactor(0.6, 3, 3), 0.6);
    assert.equal(scaleFxByFactor(0.6, 3, 0.1), 0.05);

    const maxEnd = neighborMaxEnd(
      2,
      4,
      [
        { from: 0, to: 1.5 },
        { from: 6.5, to: 8 },
        { from: 5, to: 6 },
      ],
      12,
    );
    assert.equal(maxEnd, 5);
    assert.equal(neighborMaxEnd(2, 4, [{ from: 0, to: 1.5 }], 12), 12);
  });
});

describe("planBatchAudioRetime", () => {
  const baseTrack: BatchAudioClipInput[] = [
    { id: "a", track: "t1", from: 0, to: 2, rate: 1, selected: true, locked: false },
    { id: "b", track: "t1", from: 2, to: 4, rate: 2, selected: true, locked: false },
    { id: "c", track: "t1", from: 5, to: 6, rate: 1, selected: false, locked: false },
  ];

  test("Set mode overwrites mixed clip rates and succeeds in-place when speeding up adjacent clips", () => {
    const plan = planBatchAudioRetime(baseTrack, { mode: "set", value: 2, ripple: false });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.changes.length, 2);
    assert.equal(plan.changes[0]!.nextRate, 2);
    assert.equal(plan.changes[0]!.nextFrom, 0);
    assert.equal(plan.changes[0]!.nextTo, 1);
    assert.equal(plan.changes[1]!.nextRate, 2);
    assert.equal(plan.changes[1]!.nextFrom, 2);
    assert.equal(plan.changes[1]!.nextTo, 4);
    assert.deepEqual(plan.shiftedTrailing, []);
  });

  test("Scale mode multiplies each clip rate proportionally", () => {
    const plan = planBatchAudioRetime(baseTrack, { mode: "scale", value: 1.5, ripple: false });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.changes[0]!.nextRate, 1.5);
    assert.equal(plan.changes[1]!.nextRate, 3);
  });

  test("Ripple OFF blocks cleanly when slowing down expands into the next clip", () => {
    const plan = planBatchAudioRetime(baseTrack, { mode: "set", value: 0.5, ripple: false });
    assert.equal(plan.ok, false);
    if (plan.ok) return;
    assert.match(plan.reason, /Ripple/);
  });

  test("Ripple OFF ignores pre-existing overlaps between two unrelated unselected clips", () => {
    const track: BatchAudioClipInput[] = [
      { id: "u1", track: "t1", from: 0, to: 3, rate: 1, selected: false, locked: false },
      { id: "u2", track: "t1", from: 2, to: 4, rate: 1, selected: false, locked: false },
      { id: "sel", track: "t1", from: 6, to: 8, rate: 1, selected: true, locked: false },
    ];
    const plan = planBatchAudioRetime(track, { mode: "set", value: 2, ripple: false });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.changes.length, 1);
    assert.equal(plan.changes[0]!.nextTo, 7);
  });

  test("Ripple ON shifts subsequent selected clips, passes rippled nextFrom to lengthOf, and shifts unselected trailing clips", () => {
    const seenStarts: Record<string, number> = {};
    const plan = planBatchAudioRetime(baseTrack, {
      mode: "scale",
      value: 0.5,
      ripple: true,
      lengthOf: (clip, nextRate, nextFrom) => {
        seenStarts[clip.id] = nextFrom;
        return ((clip.to - clip.from) * clip.rate) / nextRate;
      },
    });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(seenStarts.a, 0);
    assert.equal(seenStarts.b, 4);
    assert.equal(plan.changes[0]!.nextFrom, 0);
    assert.equal(plan.changes[0]!.nextTo, 4);
    assert.equal(plan.changes[1]!.nextFrom, 4);
    assert.equal(plan.changes[1]!.nextTo, 8);
    assert.deepEqual(plan.shiftedTrailing, [{ id: "c", delta: 4 }]);
  });

  test("Ripple ON under non-identity film timing projects shifted clips from rippled source start and preserves gaps", () => {
    const clock = compileTiming(
      { speeds: [{ from: 0, to: 4, rate: 1.5 }], freezes: [], cuts: [] },
      12,
    );
    const metaById: Record<string, { rate: number; __timing: { source: { from: number; rate: number }; duration: number; timeline: [] } }> = {
      c1: { rate: 1, __timing: { source: { from: 0, rate: 1 }, duration: 2, timeline: [] } },
      c2: { rate: 1, __timing: { source: { from: 2, rate: 1 }, duration: 2, timeline: [] } },
      c3: { rate: 1, __timing: { source: { from: 4.667, rate: 1 }, duration: 1, timeline: [] } },
    };
    const timedTrack: BatchAudioClipInput[] = [
      { id: "c1", track: "t1", from: 0, to: clock.outputAt(2, "before"), rate: 1, selected: true, locked: false },
      {
        id: "c2",
        track: "t1",
        from: clock.outputAt(2),
        to: clock.outputAt(4, "before"),
        rate: 1,
        selected: true,
        locked: false,
      },
      {
        id: "c3",
        track: "t1",
        from: clock.outputAt(4.667),
        to: clock.outputAt(5.667, "before"),
        rate: 1,
        selected: false,
        locked: false,
      },
    ];
    const gapBefore = timedTrack[2]!.from - timedTrack[1]!.to;
    const plan = planBatchAudioRetime(timedTrack, {
      mode: "set",
      value: 0.5,
      ripple: true,
      lengthOf: (clip, nextRate, nextFrom) =>
        projectedRetimedLength(
          metaById[clip.id]!,
          clip.from,
          clip.to - clip.from,
          nextRate,
          nextFrom,
          clock,
        ),
    });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    const ch1 = plan.changes.find((c) => c.id === "c1")!;
    const ch2 = plan.changes.find((c) => c.id === "c2")!;
    const sh3 = plan.shiftedTrailing.find((s) => s.id === "c3")!;
    assert.ok(Math.abs(ch1.nextFrom - 0) < 1e-3);
    assert.ok(Math.abs(ch1.nextTo - 8 / 3) < 1e-3);
    assert.ok(Math.abs(ch2.nextFrom - 8 / 3) < 1e-3);
    assert.ok(Math.abs(ch2.nextTo - (8 / 3 + 4)) < 1e-3);
    const c3NextFrom = timedTrack[2]!.from + sh3.delta;
    assert.ok(c3NextFrom > ch2.nextTo, `Expected no overlap: c2End=${ch2.nextTo}, c3Start=${c3NextFrom}`);
    assert.ok(Math.abs(c3NextFrom - ch2.nextTo - gapBefore) < 1e-3);
  });

  test("skips locked selected clips and reports skippedLocked count", () => {
    const mixedLock: BatchAudioClipInput[] = [
      { id: "a", track: "t1", from: 0, to: 2, rate: 1, selected: true, locked: false },
      { id: "l", track: "t2", from: 0, to: 2, rate: 1, selected: true, locked: true },
    ];
    const plan = planBatchAudioRetime(mixedLock, { mode: "set", value: 2, ripple: false });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.skippedLocked, 1);
    assert.equal(plan.changes.length, 1);
    assert.equal(plan.changes[0]!.id, "a");
  });
});
