import assert from "node:assert/strict";
import { test } from "node:test";

import { pictureCutTimes, setTiming } from "../src/timing-state.mjs";

const pose = (x, turned = 0, zoom = 2) => ({
  at: [x, 1.6, 0],
  facing: [0, Math.sin(turned / 2), 0, Math.cos(turned / 2)],
  zoom,
});

test("a shot row the lens runs straight through is not a picture cut", async () => {
  setTiming({}, 12, []);
  const drifting = async (t) => pose(t * 0.4);
  const whipping = async (t) => pose(0, t * 6);
  assert.deepEqual(await pictureCutTimes([2, 4], [], [], drifting, 30), []);
  assert.deepEqual(await pictureCutTimes([2, 4], [], [], whipping, 30), []);
});

test("a shot row where the lens jumps, turns or zooms in one frame is a picture cut", async () => {
  setTiming({}, 12, []);
  const codeCamera = async (t) => pose(t < 2 ? 0 : 6, t < 4 ? 0 : 0.5, t < 6 ? 2 : 2.6);
  assert.deepEqual(await pictureCutTimes([2, 4, 6, 8], [], [], codeCamera, 30), [2, 4, 6]);
});

test("a camera cut key and a transition count as cuts without looking at the lens", async () => {
  setTiming({}, 12, []);
  const still = async () => pose(0);
  const camKeys = [
    { t: 0, p: [0, 0, 0] },
    { t: 3, p: [0, 0, 0], cut: true },
    { t: 5.5, p: [0, 0, 0], cut: true },
  ];
  assert.deepEqual(await pictureCutTimes([3, 4, 7], camKeys, [4], still, 30), [3, 4, 5.5]);
});
