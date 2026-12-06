import assert from "node:assert/strict";
import { test } from "node:test";

import { activeStageNotes, resolvePinLayout } from "../app/notes/pinfade.ts";

test("activeStageNotes skips drawn marks notes, preserves empty-text pins, and scales fade by playback rate", () => {
  const { pins, frame } = activeStageNotes(
    [
      { t: 1, n: { id: "pin-scaled", text: "Fast", pin: { x: 0.5, y: 0.5, what: "Steve" } } },
      { t: 2, n: { id: "empty-pin", text: "   ", pin: { x: 0.5, y: 0.5, what: "Hero" } } },
      {
        t: 2,
        n: { id: "free-pin", text: "Free", pin: { x: 0.2, y: 0.2, what: "Cam" }, freeCam: true },
      },
      {
        t: 2,
        n: {
          id: "drawn",
          text: "Arrow",
          marks: [
            {
              kind: "arrow",
              t: 2,
              pts: [
                [0.1, 0.2],
                [0.4, 0.5],
              ],
            },
          ],
        },
      },
      { t: 2, n: { id: "frame", text: "Whole", marks: [] } },
      { t: 5, n: { id: "future", text: "Future", pin: null } },
    ],
    4,
    2,
  );
  assert.deepEqual(
    pins.map((p) => p.id),
    ["pin-scaled", "empty-pin"],
  );
  assert.ok(Math.abs(pins[0].fade - 0.5) < 1e-6);
  assert.deepEqual(
    frame.map((f) => f.id),
    ["frame"],
  );
  assert.ok(Math.abs(frame[0].fade - 2 / 3) < 1e-6);
});

test("resolvePinLayout guards invalid bounds/NaN and keeps >13 colliding pins inside bounds without overlapping labels or dots", () => {
  assert.deepEqual(
    resolvePinLayout([{ x: 0.5, y: 0.5, labelWidth: 100, labelHeight: 20, dotRadius: 8 }], 0, 225),
    [{ dotDx: 0, dotDy: 0, labelX: 0, labelY: 0, up: false }],
  );

  const sanitized = resolvePinLayout(
    [{ x: Number.NaN, y: Number.POSITIVE_INFINITY, labelWidth: 90, labelHeight: 20, dotRadius: 8 }],
    400,
    225,
  );
  assert.ok(
    [sanitized[0].dotDx, sanitized[0].dotDy, sanitized[0].labelX, sanitized[0].labelY].every(
      Number.isFinite,
    ),
  );

  const crowded = Array.from({ length: 16 }, () => ({
    x: 0.5,
    y: 0.5,
    labelWidth: 64,
    labelHeight: 18,
    dotRadius: 8,
  }));
  const layout = resolvePinLayout(crowded, 480, 270);
  assert.equal(layout[0].dotDx, 0);
  assert.ok(layout.slice(1).every((l) => Math.hypot(l.dotDx, l.dotDy) >= 12));
  assert.ok(layout.some((l) => Math.hypot(l.dotDx, l.dotDy) >= 28));
  for (const l of layout) {
    const left = 240 + l.dotDx + l.labelX;
    const top = 135 + l.dotDy + l.labelY;
    assert.ok(left >= 4 - 1e-6 && left + 64 <= 476 + 1e-6);
    assert.ok(top >= 4 - 1e-6 && top + 18 <= 266 + 1e-6);
  }

  const pair = resolvePinLayout(
    [
      { x: 0.5, y: 0.45, labelWidth: 120, labelHeight: 22, dotRadius: 8 },
      { x: 0.5, y: 0.52, labelWidth: 120, labelHeight: 22, dotRadius: 8 },
    ],
    400,
    300,
  );
  const d0 = { x: 200 + pair[0].dotDx, y: 135 + pair[0].dotDy };
  const d1 = { x: 200 + pair[1].dotDx, y: 156 + pair[1].dotDy };
  const touches = (d, p, other) =>
    d.x + p.labelX < other.x + 8 &&
    d.x + p.labelX + 120 > other.x - 8 &&
    d.y + p.labelY < other.y + 8 &&
    d.y + p.labelY + 22 > other.y - 8;
  assert.equal(touches(d0, pair[0], d1), false);
  assert.equal(touches(d1, pair[1], d0), false);
});
