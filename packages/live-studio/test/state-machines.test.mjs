import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { evalSum, IDLE_FIELD_MODE, stepNumberField } from "../app/components/NumberField.tsx";
import { readPrefs } from "../app/core/prefs.ts";
import {
  CLEAR_PICKS,
  hasAnySelection,
  pruneFreezeSelection,
  pruneShotSelection,
  toggleShotPick,
  transitionSelection,
} from "../app/core/selection.ts";
import { IDLE_INK_GESTURE, stepInk } from "../app/notes/ink-gesture.ts";
import { isComposeDirty, normalizeStoredCompose } from "../app/notes/slice.ts";
import { IDLE_VIEWPORT_GESTURE, stepViewport } from "../app/picture/gesture.ts";
import { resolvePreviewScale } from "../app/picture/preview-model.ts";
import { freezesOf } from "../src/timing.mjs";

const DIRTY = {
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
const applyPick = (state, action) => ({ ...state, ...transitionSelection(action, state.side) });

describe("transitionSelection", () => {
  test("clears competing tracks, sets singular vs multi-item picks, and defaults side to speed", () => {
    assert.deepEqual(applyPick(DIRTY, { kind: "shot", index: 4 }), {
      ...CLEAR_PICKS,
      shotPick: 4,
      side: "speed",
    });
    assert.deepEqual(applyPick({ ...DIRTY, side: "speed" }, { kind: "shot", index: 3 }), {
      ...CLEAR_PICKS,
      shotPick: 3,
      side: "speed",
    });
    assert.deepEqual(applyPick({ ...DIRTY, side: "transition" }, { kind: "none" }), {
      ...CLEAR_PICKS,
      side: "cam",
    });

    const c0 = { list: "sfx", i: 0 },
      c1 = { list: "sfx", i: 1 };
    assert.equal(
      applyPick({ ...DIRTY, side: "voiceChanger" }, { kind: "clips", clips: [c0] }).side,
      "audioSpeed",
    );
    assert.equal(
      applyPick({ ...DIRTY, side: "voiceChanger" }, { kind: "clips", clips: [c0, c1] }).side,
      "audioSpeed",
    );

    const singleAcross = applyPick(
      { ...DIRTY, side: "transition" },
      { kind: "across", layers: [], text: [0], shots: [], cam: [3], keys: [], clips: [c0] },
    );
    assert.equal(singleAcross.side, "speed");
    assert.deepEqual(singleAcross.clip, c0);
    assert.equal(singleAcross.camKey, 3);

    const multiAcross = applyPick(DIRTY, {
      kind: "across",
      layers: [],
      text: [],
      shots: [1, 2],
      cam: [3, 4],
      keys: [],
      clips: [c0, c1],
    });
    assert.equal(multiAcross.clip, null);
    assert.equal(multiAcross.camKey, null);
    assert.deepEqual(multiAcross.camPicks, [3, 4]);
  });

  test("toggleShotPick, camKeys multi-shot side preservation, prefs defaults, and resolvePreviewScale modes", () => {
    assert.deepEqual(toggleShotPick([2, 0], 1), [0, 1, 2]);
    assert.deepEqual(toggleShotPick([0, 1, 2], 1), [0, 2]);
    assert.deepEqual(toggleShotPick([2, 2], 2), []);
    for (const side of ["speed", "anim", "adjust", "light"]) {
      assert.deepEqual(
        applyPick({ ...DIRTY, side }, { kind: "camKeys", indices: [], shots: [0, 1, 2] }),
        { ...CLEAR_PICKS, shotPicks: [0, 1, 2], side: "speed" },
      );
    }
    const prefs = readPrefs();
    assert.deepEqual(
      [prefs.linkage, prefs.mainMagnet, prefs.previewResolution, prefs.livePreviewMode],
      [false, false, "half", "draft"],
    );
    const base = {
      resolution: "half",
      reducedOnPlay: true,
      playing: false,
      scrubbing: false,
      playbackScale: 0.5,
      scrubScale: 0.5,
      phone: false,
    };
    assert.equal(resolvePreviewScale(base), 0.5);
    assert.equal(
      resolvePreviewScale({ ...base, mode: "draft", playing: true, playbackScale: 0.35 }),
      0.35,
    );
    assert.equal(
      resolvePreviewScale({ ...base, mode: "full", playing: true, playbackScale: 0.35 }),
      1,
    );
    assert.equal(resolvePreviewScale({ ...base, resolution: "quarter", playing: true }), 0.25);
    assert.equal(resolvePreviewScale({ ...base, resolution: "quarter", phone: true }), 1);
  });

  test("empty selection actions never force side outside transition and hasAnySelection tracks all fields", () => {
    assert.equal(hasAnySelection(CLEAR_PICKS), false);
    assert.equal(hasAnySelection({ ...CLEAR_PICKS, shotPicks: [1] }), true);
    assert.equal(hasAnySelection({ ...CLEAR_PICKS, clip: { list: "sfx", i: 0 } }), true);
    for (const act of [
      { kind: "camKey", index: null },
      { kind: "shot", index: null },
      { kind: "clips", clips: [] },
      { kind: "keys", refs: [], ownObject: null },
    ]) {
      assert.equal("side" in transitionSelection(act, "notes"), false);
    }
  });

  test("pruneShotSelection and pruneFreezeSelection drop invalid picks while keeping active ones", () => {
    assert.deepEqual(
      pruneShotSelection({ shotPick: 26, shotPicks: [0, 25, 26], side: "transition" }, 26),
      { shotPick: null, shotPicks: [0, 25], side: "cam" },
    );
    assert.deepEqual(pruneFreezeSelection(0, [{ at: 2, duration: 3, blank: true }]), {
      freezePick: null,
    });
    const mainFreezes = freezesOf({
      main: [
        { id: "c1", kind: "clip", sourceFrom: 0, sourceTo: 2 },
        { id: "f1", kind: "freeze", frame: 2, duration: 3 },
      ],
    });
    assert.deepEqual(pruneFreezeSelection(0, mainFreezes), {});
  });
});

describe("stepNumberField and evalSum", () => {
  test("scrubbing commits changed clamped values, cancels on return/Escape/pointerCancel, and ignores mismatched pointerId", () => {
    const down = stepNumberField(IDLE_FIELD_MODE, {
      type: "pointerDown",
      id: 1,
      x: 100,
      base: 10,
      from: 10,
    }).mode;
    const fine = stepNumberField(down, {
      type: "pointerMove",
      id: 1,
      x: 109,
      step: 0.5,
      digits: 2,
      fine: true,
    });
    assert.equal(fine.liveValue, 10.15);
    assert.equal(
      stepNumberField(fine.mode, {
        type: "pointerMove",
        id: 2,
        x: 200,
        step: 1,
        digits: 0,
        fine: false,
      }).liveValue,
      null,
    );
    assert.deepEqual(stepNumberField(fine.mode, { type: "pointerUp", id: 1 }).release, {
      kind: "commit",
      value: 10.15,
    });
    assert.deepEqual(stepNumberField(fine.mode, { type: "escape" }).release, { kind: "cancel" });
    assert.deepEqual(stepNumberField(fine.mode, { type: "pointerCancel", id: 1 }).release, {
      kind: "cancel",
    });

    const pinned = stepNumberField(IDLE_FIELD_MODE, {
      type: "pointerDown",
      id: 1,
      x: 100,
      base: 0,
      from: 0,
    }).mode;
    const clamped = stepNumberField(pinned, {
      type: "pointerMove",
      id: 1,
      x: 40,
      step: 1,
      digits: 0,
      fine: false,
      min: 0,
      max: 10,
    });
    assert.deepEqual(stepNumberField(clamped.mode, { type: "pointerUp", id: 1 }).release, {
      kind: "cancel",
    });
  });

  test("focus/change/blur/arrow/escape prevents duplicate or stale blur saves", () => {
    const focused = stepNumberField(IDLE_FIELD_MODE, { type: "focus" }).mode;
    assert.equal(stepNumberField(focused, { type: "blur" }).shouldSave, false);
    const dirty = stepNumberField(focused, { type: "change" }).mode;
    assert.equal(stepNumberField(dirty, { type: "blur" }).shouldSave, true);
    const arrow = stepNumberField(dirty, { type: "arrow" });
    assert.equal(stepNumberField(arrow.mode, { type: "blur" }).shouldSave, false);
    const esc = stepNumberField(dirty, { type: "escape" });
    assert.equal(stepNumberField(esc.mode, { type: "blur" }).shouldSave, false);
    assert.equal(
      stepNumberField(dirty, { type: "pointerDown", id: 1, x: 40, base: 10, from: 10 }).mode.kind,
      "editing",
    );
  });

  test("evalSum evaluates arithmetic/comma-decimal and rejects unsafe or non-finite inputs", () => {
    assert.equal(evalSum("12 + 3 * 2"), 18);
    assert.equal(evalSum("1,5 + 0,25"), 1.75);
    assert.equal(evalSum(""), null);
    assert.equal(evalSum("1/0"), null);
    assert.equal(evalSum("alert(1)"), null);
  });
});

describe("normalizeStoredCompose and isComposeDirty", () => {
  test("migrates legacy drafts, strips malformed pins/compareVideo, rejects invalid timestamps, and computes dirtiness", () => {
    assert.equal(
      normalizeStoredCompose({
        open: true,
        t: 3.5,
        shot: 1,
        shotName: "Intro",
        pin: { x: 0.2, y: 0.4, what: "Steve" },
      })?.kind,
      "create",
    );
    assert.equal(normalizeStoredCompose({ editing: "n-7", t: 3.5, shot: 1 })?.kind, "edit");
    assert.equal(normalizeStoredCompose({ kind: "create", t: Number.NaN, shot: 0 }), null);
    assert.equal(normalizeStoredCompose({ kind: "edit", id: "", t: 1, shot: 0 }), null);
    const badPin = normalizeStoredCompose({
      kind: "create",
      t: 2,
      shot: 0,
      pin: { x: "bad", y: 0.5, what: 123 },
      compareVideo: { path: "", category: "bogus", layout: "hstack" },
    });
    assert.equal(badPin?.pin, null);
    assert.equal(badPin?.kind === "create" ? badPin.compareVideo : "err", undefined);

    assert.equal(
      isComposeDirty(
        { kind: "create", t: 1, shot: 0, shotName: "", pin: null, resume: false },
        "",
        true,
      ),
      true,
    );
    assert.equal(
      isComposeDirty(
        {
          kind: "edit",
          id: "n1",
          time: "0",
          original: "same",
          t: 1,
          shot: 0,
          shotName: "",
          pin: null,
          resume: false,
        },
        "  same  ",
        false,
      ),
      false,
    );
    assert.equal(
      isComposeDirty(
        {
          kind: "edit",
          id: "n1",
          time: "0",
          original: "same",
          t: 1,
          shot: 0,
          shotName: "",
          pin: null,
          resume: false,
        },
        "edited",
        false,
      ),
      true,
    );
  });
});

describe("stepViewport", () => {
  test("routes touch tap, left-drag look/orbit, middle pan, and right/drawOnLeft sketching while guarding chorded releases and blur/cancel", () => {
    const tap = stepViewport(IDLE_VIEWPORT_GESTURE, {
      type: "press",
      id: 1,
      pointerType: "touch",
      button: 0,
      x: 200,
      y: 150,
      free: true,
      shiftKey: false,
    }).gesture;
    const up = stepViewport(tap, { type: "windowUp", id: 1, x: 201, y: 150, buttons: 0 });
    assert.deepEqual(up.gesture, { kind: "pending_click", x: 200, y: 150 });
    assert.deepEqual(stepViewport(up.gesture, { type: "cancel", id: 1 }).gesture, {
      kind: "pending_click",
      x: 200,
      y: 150,
    });

    const orbit = stepViewport(
      stepViewport(IDLE_VIEWPORT_GESTURE, {
        type: "press",
        id: 3,
        pointerType: "mouse",
        button: 0,
        x: 100,
        y: 100,
        free: true,
        shiftKey: true,
      }).gesture,
      { type: "move", id: 3, x: 112, y: 100, canWake: true },
    );
    assert.equal(orbit.gesture.kind === "cam_drag" && orbit.gesture.mode, "orbit");

    const sketch = stepViewport(
      stepViewport(IDLE_VIEWPORT_GESTURE, {
        type: "press",
        id: 7,
        pointerType: "mouse",
        button: 2,
        x: 50,
        y: 50,
        free: false,
        shiftKey: false,
        raw: {},
      }).gesture,
      { type: "move", id: 7, x: 60, y: 50, canWake: true },
    );
    assert.equal(sketch.gesture.kind, "sketching");
    assert.equal(
      stepViewport(sketch.gesture, { type: "windowUp", id: 7, x: 60, y: 50, buttons: 2 })
        .dropSketch,
      false,
    );
    assert.equal(
      stepViewport(sketch.gesture, { type: "windowUp", id: 7, x: 60, y: 50, buttons: 0 })
        .dropSketch,
      true,
    );
    assert.deepEqual(stepViewport(sketch.gesture, { type: "blur" }), {
      gesture: IDLE_VIEWPORT_GESTURE,
      dropSketch: true,
    });

    const leftSketch = stepViewport(
      stepViewport(IDLE_VIEWPORT_GESTURE, {
        type: "press",
        id: 9,
        pointerType: "mouse",
        button: 0,
        x: 50,
        y: 50,
        free: false,
        shiftKey: false,
        drawOnLeft: true,
        raw: {},
      }).gesture,
      { type: "move", id: 9, x: 64, y: 50, canWake: false },
    );
    assert.deepEqual(leftSketch.gesture, { kind: "sketching", id: 9, button: 0 });
    assert.equal(
      stepViewport(leftSketch.gesture, { type: "windowUp", id: 9, x: 64, y: 50, buttons: 1 })
        .dropSketch,
      false,
    );

    const pan = stepViewport(IDLE_VIEWPORT_GESTURE, {
      type: "press",
      id: 5,
      pointerType: "mouse",
      button: 1,
      x: 100,
      y: 200,
      free: false,
      shiftKey: false,
      pan: { panX: 12, panY: -8 },
    });
    assert.equal(pan.gesture.kind, "pan");
    assert.equal(
      stepViewport(pan.gesture, { type: "windowUp", id: 5, x: 140, y: 210, buttons: 4 }).gesture
        .kind,
      "pan",
    );
    assert.deepEqual(stepViewport(pan.gesture, { type: "blur" }).gesture, IDLE_VIEWPORT_GESTURE);
  });
});

describe("stepInk", () => {
  test("enforces tool/button masks, pointerId isolation, path commit guard, and cancel/blur drop", () => {
    assert.equal(
      stepInk(IDLE_INK_GESTURE, { type: "down", id: 1, button: 0, tool: "pen", x: 10, y: 10 })
        .effect,
      "none",
    );
    const draw = stepInk(IDLE_INK_GESTURE, {
      type: "down",
      id: 1,
      button: 2,
      pointerType: "mouse",
      tool: "pen",
      x: 10,
      y: 10,
    });
    assert.equal(draw.effect, "start_stroke");
    assert.equal(
      stepInk(draw.gesture, { type: "up", id: 1, buttons: 2, tool: "pen" }).effect,
      "none",
    );
    assert.equal(
      stepInk(draw.gesture, { type: "up", id: 1, buttons: 0, tool: "pen" }).effect,
      "end_stroke",
    );
    assert.equal(stepInk(draw.gesture, { type: "cancel", id: 99 }).effect, "none");
    assert.equal(stepInk(draw.gesture, { type: "blur" }).effect, "drop");

    const path = stepInk(IDLE_INK_GESTURE, {
      type: "down",
      id: 2,
      button: 2,
      pointerType: "mouse",
      tool: "path",
      x: 10,
      y: 10,
    }).gesture;
    assert.equal(
      stepInk(path, { type: "up", id: 2, buttons: 0, tool: "path" }).effect,
      "commit_path",
    );
    assert.equal(stepInk(path, { type: "up", id: 2, buttons: 0, tool: null }).effect, "none");

    const touchDraw = stepInk(IDLE_INK_GESTURE, {
      type: "down",
      id: 4,
      button: 0,
      pointerType: "touch",
      tool: "pen",
      x: 10,
      y: 10,
    });
    assert.equal(touchDraw.effect, "start_stroke");
    const leftBox = stepInk(IDLE_INK_GESTURE, {
      type: "down",
      id: 5,
      button: 0,
      pointerType: "mouse",
      drawOnLeft: true,
      tool: "box",
      x: 10,
      y: 10,
    });
    assert.equal(leftBox.effect, "start_stroke");
  });
});
