import { expect, test } from "bun:test";

import { Group } from "three";

import { createFirstPersonHands } from "../src/first-person";

test("swing and food use match camera-space sample poses from Java 26.3 on seek", () => {
  const pov = createFirstPersonHands();
  const model = new Group();
  const swing = { right: { model, swing: 0.25, lowered: 0.25 } };
  pov.update(swing);
  const first = pov.right.matrix.toArray();
  expect(first[0]).toBeCloseTo(0.7609251, 4);
  expect(first[12]).toBeCloseTo(0.16, 4);
  expect(first[14]).toBeCloseTo(-0.8614214, 4);

  pov.update({ left: { model, lowered: 0.25, consume: { elapsed: 0.7, duration: 1.6 } } });
  expect(pov.right.visible).toBe(false);
  const eat = pov.left.matrix.elements;
  expect(eat[12]).toBeCloseTo(0.16119732, 4);
  expect(eat[13]).toBeCloseTo(-0.67064905, 4);
  expect(eat[14]).toBeCloseTo(-0.8199742, 4);

  pov.update(swing);
  expect(pov.right.matrix.toArray()).toEqual(first);
  expect(model.parent).toBe(pov.right);
});
