import { expect, test } from "bun:test";

import { droppedItem, fly } from "../src/mcmotion";

test("an arrow sweep catches a wall inside a tick and stays at the contact on seek", () => {
  const arrow = fly("arrow", [0, 1, 0], [3, 0, 0], {
    t0: 1,
    trace: ([x0], [x1]) => (x0 < 1 && x1 >= 1 ? (1 - x0) / (x1 - x0) : undefined),
  });

  expect(arrow.impact?.p).toEqual([1, 1, 0]);
  expect(arrow.impact?.t).toBeCloseTo(1 + 1 / 60, 12);
  expect(arrow(1.01).p[0]).toBeCloseTo(0.6, 12);
  expect(arrow(2).p).toEqual([1, 1, 0]);
  expect(arrow(1.01).p[0]).toBeCloseTo(0.6, 12);
});

test("ground contact wins when the traced obstacle is behind the floor", () => {
  const arrow = fly("arrow", [0, 1, 0], [2, -2, 0], {
    ground: 0,
    ticks: 2,
    trace: ([x0], [x1]) => (x0 < 1.5 && x1 >= 1.5 ? (1.5 - x0) / (x1 - x0) : undefined),
  });
  expect(arrow.impact).toBeUndefined();
  expect(arrow.landings).toEqual([{ t: 0.05, v: 2 }]);
  expect(arrow(1).p[1]).toBe(0);
});

test("a dropped item's model bobs and spins above its landed position", () => {
  const item = droppedItem([0, 1, 0], [0, 0, 0], { ground: 0, minY: -0.2 });
  expect(item(-0.1).visible).toBe(false);
  const landed = item(2);
  expect(landed.visible).toBe(true);
  expect(landed.p[1]).toBeCloseTo(0.2625 + 0.1 * Math.sin(4) + 0.1, 9);
  expect(landed.yaw).toBe(2);
});

test("pickup travels quadratically toward the actor for three ticks and replays on seek", () => {
  const item = droppedItem([0, 0, 0], [0, 0, 0], {
    ground: 0,
    pickup: { at: 1, target: () => [4, 1, 0] },
  });
  const middle = item(1.075);
  expect(middle.p[0]).toBeCloseTo(1);
  expect(middle.yaw).toBe(1);
  expect(item(1.15).visible).toBe(false);
  expect(item(1.075)).toEqual(middle);
});
