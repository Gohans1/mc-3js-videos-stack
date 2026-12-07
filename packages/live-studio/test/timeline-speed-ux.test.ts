import assert from "node:assert/strict";
import { afterAll, beforeAll, describe, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fileURLToPath } from "node:url";

import {
  CLEAR_PICKS,
  resolveDetailsDefaultTab,
  resolveDetailsGroup,
  resolveExplicitDetailsGroup,
  resolveNarrowTab,
  type SelectionAction,
  type SelectionFields,
  type Side,
  transitionSelection,
} from "../app/core/selection.ts";
import { projectedRetimedLength } from "../app/sound/retime.ts";
import {
  applyLayerBatchSpeed,
  applyTextBatchSpeed,
  type BatchAudioClipInput,
  ContextEaseStrip,
  ContextSpeedSection,
  FREEZE_PRESETS,
  neighborMaxEnd,
  planBatchAudioRetime,
  scaleFxByFactor,
  scaleGroupSpansBySpeed,
  scaleKeyTimesBySpeed,
  scaleRowKeyTimesBySpeed,
  scaleSpanBySpeed,
  scaleSpeedValue,
  SPEED_PRESETS,
} from "../app/timeline/ContextSpeedSection.tsx";
import { sampleSpeedCurve, smoothSpeedCurve } from "../src/speed-curve.mjs";
import { compileTiming } from "../src/timing.mjs";

const DIRTY: SelectionFields & { side: Side } = {
  freezePick: 2,
  layerPicks: ["layer-a"],
  camKey: 1,
  camPicks: [1, 2],
  shotPick: 0,
  shotPicks: [0, 1],
  clips: [{ list: "sfx", i: 0 }],
  clip: { list: "sfx", i: 0 },
  keyPicks: [{ f: 0, path: ["torch", "keys"], i: 0 }],
  textPicks: [3],
  object: "torch",
  side: "notes",
};

const applyPick = (state: SelectionFields & { side: Side }, action: SelectionAction) => ({
  ...state,
  ...transitionSelection(action, state.side),
});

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

describe("transitionSelection default Speed tab", () => {
  test("routes camera shots, keyframes, multi-select, and freezes to speed by default", () => {
    assert.equal(applyPick(DIRTY, { kind: "shot", index: 2 }).side, "speed");
    assert.equal(applyPick(DIRTY, { kind: "camKey", index: 1 }).side, "speed");
    assert.equal(
      applyPick(DIRTY, { kind: "camKeys", indices: [1, 2], shots: [0, 1] }).side,
      "speed",
    );
    assert.equal(applyPick(DIRTY, { kind: "freeze", index: 0 }).side, "speed");
  });

  test("preserves explicit side overrides on shot, keys, and adjustTarget", () => {
    assert.equal(
      applyPick(DIRTY, { kind: "shot", index: 2, side: "transition" }).side,
      "transition",
    );
    assert.equal(applyPick(DIRTY, { kind: "shot", index: 2, side: "anim" }).side, "anim");
    assert.equal(applyPick(DIRTY, { kind: "shot", index: 2, side: "cam" }).side, "cam");
    assert.equal(applyPick(DIRTY, { kind: "adjustTarget", target: "layer-a" }).side, "adjust");
    assert.equal(applyPick(DIRTY, { kind: "adjustTarget", target: 1 }).side, "adjust");
    assert.equal(
      applyPick(DIRTY, {
        kind: "keys",
        refs: [{ f: 0, path: ["HeroCube", "keys"], i: 0 }],
        ownObject: "HeroCube",
        side: "objects",
      }).side,
      "objects",
    );
  });

  test("routes single and multi audio clips to audioSpeed", () => {
    const c0 = { list: "sfx" as const, i: 0 };
    const c1 = { list: "beds" as const, i: 1 };
    assert.equal(applyPick(DIRTY, { kind: "clips", clips: [c0] }).side, "audioSpeed");
    assert.equal(applyPick(DIRTY, { kind: "clips", clips: [c0, c1] }).side, "audioSpeed");
  });

  test("routes layers, text, keys, and objects to speed", () => {
    const keyRef = { f: 0, path: ["lamp", "keys"], i: 0 };
    assert.equal(applyPick(DIRTY, { kind: "layers", ids: ["adj-1"] }).side, "speed");
    assert.equal(applyPick(DIRTY, { kind: "text", indices: [0] }).side, "speed");
    assert.equal(
      applyPick(DIRTY, { kind: "keys", refs: [keyRef], ownObject: "lamp" }).side,
      "speed",
    );
    assert.equal(applyPick(DIRTY, { kind: "keys", refs: [keyRef], ownObject: null }).side, "speed");
    assert.equal(applyPick(DIRTY, { kind: "object", name: "chest" }).side, "speed");
  });

  test("routes across selections to audioSpeed ONLY when audio is the sole non-empty bucket", () => {
    const c0 = { list: "sfx" as const, i: 0 };
    const k0 = { f: 0, path: ["Hero", "keys"], i: 0 };
    const audioOnly = applyPick(DIRTY, {
      kind: "across",
      layers: [],
      text: [],
      shots: [],
      cam: [],
      keys: [],
      clips: [c0],
    });
    assert.equal(audioOnly.side, "audioSpeed");

    for (const action of [
      { kind: "across", layers: [], text: [0], shots: [], cam: [], keys: [], clips: [c0] },
      { kind: "across", layers: ["l1"], text: [], shots: [], cam: [], keys: [], clips: [c0] },
      { kind: "across", layers: [], text: [], shots: [], cam: [], keys: [k0], clips: [c0] },
      { kind: "across", layers: [], text: [0], shots: [], cam: [2], keys: [], clips: [c0] },
    ] as const) {
      assert.equal(applyPick(DIRTY, action).side, "speed");
    }
  });
});

describe("Side details group, narrow layout, and default tab resolution", () => {
  test("resolves openfilm group when openfilm item is selected even with side=speed", () => {
    assert.equal(resolveDetailsGroup({ ...CLEAR_PICKS, side: "speed" }, true), "openfilm");
    assert.equal(resolveExplicitDetailsGroup({ ...CLEAR_PICKS, side: "speed" }), null);
    assert.equal(resolveExplicitDetailsGroup({ ...CLEAR_PICKS, side: "openfilm" }), "openfilm");
  });

  test("resolves narrow-mode tab for side=speed across all track groups without misrouting to camera", () => {
    assert.equal(resolveNarrowTab("speed", "text"), "text");
    assert.equal(resolveNarrowTab("speed", "objects"), "objects");
    assert.equal(resolveNarrowTab("speed", "keys"), "keys");
    assert.equal(resolveNarrowTab("speed", "openfilm"), "openfilm");
    assert.equal(resolveNarrowTab("speed", "adjustment"), "cam");
    assert.equal(resolveNarrowTab("speed", "across"), "cam");
    assert.equal(resolveNarrowTab("speed", "cam"), "cam");
    assert.equal(resolveNarrowTab("audioSpeed", "sound"), "sound");
    assert.equal(resolveNarrowTab("text", "text"), "text");
  });

  test("resolves multi-track selection to across group with speed default tab", () => {
    const group = resolveDetailsGroup(
      {
        ...CLEAR_PICKS,
        clips: [{ list: "sfx", i: 0 }],
        textPicks: [1],
        side: "speed",
      },
      false,
    );
    assert.equal(group, "across");
    assert.equal(resolveDetailsDefaultTab("across", true, true), "speed");
  });

  test("gives explicit timeline picks priority over stale openfilm selection", () => {
    assert.equal(resolveDetailsGroup({ ...CLEAR_PICKS, shotPick: 1, side: "speed" }, true), "cam");
    assert.equal(
      resolveDetailsGroup({ ...CLEAR_PICKS, layerPicks: ["l1"], side: "speed" }, true),
      "adjustment",
    );
    assert.equal(
      resolveDetailsGroup(
        { ...CLEAR_PICKS, clips: [{ list: "sfx", i: 0 }], side: "audioSpeed" },
        true,
      ),
      "sound",
    );
    assert.equal(
      resolveDetailsGroup({ ...CLEAR_PICKS, textPicks: [0], side: "speed" }, true),
      "text",
    );
    assert.equal(
      resolveDetailsGroup({ ...CLEAR_PICKS, object: "lamp", side: "speed" }, true),
      "objects",
    );
    assert.equal(
      resolveDetailsGroup(
        { ...CLEAR_PICKS, keyPicks: [{ f: 0, path: ["a"], i: 0 }], side: "speed" },
        true,
      ),
      "keys",
    );
  });

  test("defaults inspector tabs to speed/audioSpeed for every track group", () => {
    assert.equal(resolveDetailsDefaultTab("sound", true, true), "audioSpeed");
    assert.equal(resolveDetailsDefaultTab("cam", true, true), "speed");
    assert.equal(resolveDetailsDefaultTab("cam", false, true), "light");
    assert.equal(resolveDetailsDefaultTab("text", true, true), "speed");
    assert.equal(resolveDetailsDefaultTab("adjustment", true, true), "speed");
    assert.equal(resolveDetailsDefaultTab("openfilm", true, true), "speed");
    assert.equal(resolveDetailsDefaultTab("objects", true, true), "speed");
    assert.equal(resolveDetailsDefaultTab("keys", true, true), "speed");
    assert.equal(resolveDetailsDefaultTab("across", true, true), "speed");
    assert.equal(resolveDetailsDefaultTab("transition", true, true), "transition");
  });
});

describe("ContextSpeedSection and ContextEaseStrip rendering", () => {
  test("renders speed presets, active readout, duration preview, badge, and unlock action", () => {
    const html = renderToStaticMarkup(
      createElement(ContextSpeedSection, {
        label: "Shot speed",
        value: 1.5,
        badge: "Curve",
        durationPreview: { from: 1.6, to: 1.07 },
        statusNote: "Camera track is locked",
        statusAction: { label: "Unlock Camera track", onClick: () => {} },
        disabled: true,
        onCommit: () => {},
      }),
    );
    assert.match(html, /Shot speed/);
    assert.match(html, /1\.50x/);
    assert.match(html, /Curve/);
    assert.match(html, /1\.60s → 1\.07s/);
    assert.match(html, /Unlock Camera track/);
    for (const preset of SPEED_PRESETS) {
      assert.match(html, new RegExp(`${preset}x`));
    }
  });

  test("renders batch mode Set/Scale and Ripple toggles when enabled", () => {
    const html = renderToStaticMarkup(
      createElement(ContextSpeedSection, {
        label: "Clip speed (3)",
        value: 1,
        mode: "scale",
        onModeChange: () => {},
        ripple: true,
        onRippleChange: () => {},
        onCommit: () => {},
      }),
    );
    assert.match(html, /Set/);
    assert.match(html, /Scale ×/);
    assert.match(html, /Ripple/);
    assert.match(html, /×1\.5/);
  });

  test("renders freeze presets and ease strip cleanly", () => {
    const freezeHtml = renderToStaticMarkup(
      createElement(ContextSpeedSection, {
        label: "Freeze duration",
        value: 0.5,
        min: 1 / 30,
        max: 30,
        step: 0.05,
        unit: "s",
        presets: FREEZE_PRESETS,
        resetValue: 1,
        resetLabel: "1s",
        onCommit: () => {},
      }),
    );
    assert.match(freezeHtml, /Freeze duration/);
    for (const preset of FREEZE_PRESETS) {
      assert.match(freezeHtml, new RegExp(`${preset}s`));
    }

    const easeHtml = renderToStaticMarkup(
      createElement(ContextEaseStrip, {
        value: "smooth",
        onPick: () => {},
      }),
    );
    assert.match(easeHtml, /Linear/);
    assert.match(easeHtml, /Smooth/);
    assert.match(easeHtml, /Ease In/);
    assert.match(easeHtml, /Ease Out/);
  });
});

describe("ContextSpeedSection interactive keyboard behavior", () => {
  let server: { stop: () => void; url: URL } | undefined;
  let page:
    | {
        navigate: (url: string) => Promise<void>;
        evaluate: (code: string) => Promise<unknown>;
        close: () => void;
      }
    | undefined;

  beforeAll(async () => {
    const componentPath = fileURLToPath(
      new URL("../app/timeline/ContextSpeedSection.tsx", import.meta.url),
    );
    const entrySource = `
      import { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { ContextSpeedSection } from ${JSON.stringify(componentPath)};

      window.__commits = [];
      window.__cancels = 0;

      function App() {
        const [val, setVal] = useState(1);
        const [mode, setMode] = useState("set");
        return (
          <ContextSpeedSection
            label="Clip speed"
            value={val}
            mode={mode}
            onModeChange={setMode}
            onCommit={(v) => {
              window.__commits.push(v);
              setVal(v);
            }}
            onCancel={() => {
              window.__cancels += 1;
            }}
          />
        );
      }

      createRoot(document.getElementById("root")).render(<App />);
    `;
    const entryPath = fileURLToPath(
      new URL("./__context-speed-fixture.tsx", import.meta.url),
    );
    const bundle = await Bun.build({
      entrypoints: [entryPath],
      files: { [entryPath]: entrySource },
      target: "browser",
    });
    if (!bundle.success) {
      throw new Error(bundle.logs.map((l) => l.message).join("\n"));
    }
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      routes: {
        "/": new Response(
          `<!doctype html><div id="root"></div><script type="module" src="/app.js"></script>`,
          { headers: { "Content-Type": "text/html" } },
        ),
        "/app.js": new Response(bundle.outputs[0], {
          headers: { "Content-Type": "text/javascript" },
        }),
      },
    });
    page = new Bun.WebView({ width: 480, height: 320, backend: { type: "chrome" } });
    await page.navigate(server.url.href);
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      if (await page.evaluate(`Boolean(document.querySelector('[aria-label="Clip speed value"]'))`)) {
        break;
      }
      await Bun.sleep(20);
    }
  }, 30000);

  afterAll(() => {
    page?.close();
    server?.stop();
  });

  test("Enter commits strictly once without double-commit on blur, and Escape cancels without committing", async () => {
    const res = (await page!.evaluate(`(async () => {
      const input = document.querySelector('[aria-label="Clip speed value"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      const tick = () => new Promise((r) => setTimeout(r, 20));

      input.focus();
      await tick();
      input.blur();
      await tick();
      const afterUntouchedBlur = { commits: [...window.__commits], cancels: window.__cancels };

      input.focus();
      await tick();
      setter.call(input, '2.5');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await tick();
      const afterEnter = { commits: [...window.__commits], cancels: window.__cancels, value: input.value };

      input.focus();
      await tick();
      setter.call(input, '7.5');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      const afterEscape = { commits: [...window.__commits], cancels: window.__cancels, value: input.value };

      const scaleBtn = Array.from(document.querySelectorAll('[role="radio"]')).find((el) => el.textContent.includes('Scale'));
      input.focus();
      await tick();
      setter.call(input, '9.1');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      const md = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      scaleBtn.dispatchEvent(md);
      if (!md.defaultPrevented) input.blur();
      scaleBtn.click();
      await tick();
      const afterModeSwitch = { commits: [...window.__commits], value: input.value, mdPrevented: md.defaultPrevented };

      return { afterUntouchedBlur, afterEnter, afterEscape, afterModeSwitch };
    })()`)) as {
      afterUntouchedBlur: { commits: number[]; cancels: number };
      afterEnter: { commits: number[]; cancels: number; value: string };
      afterEscape: { commits: number[]; cancels: number; value: string };
      afterModeSwitch: { commits: number[]; value: string; mdPrevented: boolean };
    };

    assert.deepEqual(res.afterUntouchedBlur.commits, []);
    assert.equal(res.afterUntouchedBlur.cancels, 0);
    assert.deepEqual(res.afterEnter.commits, [2.5]);
    assert.equal(res.afterEnter.cancels, 0);
    assert.deepEqual(res.afterEscape.commits, [2.5]);
    assert.equal(res.afterEscape.cancels, 1);
    assert.equal(res.afterEscape.value, "2.50");
    assert.equal(res.afterModeSwitch.mdPrevented, true);
    assert.deepEqual(res.afterModeSwitch.commits, [2.5]);
    assert.equal(res.afterModeSwitch.value, "2.50");
  });
});
