import assert from "node:assert/strict";
import { test } from "node:test";

import { frozenDissolves } from "../src/frozen-dissolve.mjs";

const shots = (fx = "dissolve") => [{ t: 0 }, { t: 2, transition: { fx, len: 0.5 } }];
const key = (t, x, more) => ({ t, p: [x, 1, 5], l: [x, 1, 0], fov: 40, ease: "linear", ...more });
const nextAngle = key(2, 30, { cut: true });
const flagged = (keys, { fx, heard = (t) => t } = {}) =>
  frozenDissolves(shots(fx), keys, { aspect: 9 / 16, heard }).map((d) => d.i);

test("a dissolve is named when the camera it leaves is still moving at the cut", () => {
  const panning = [key(0, 0), key(1.999, 2), nextAngle];
  assert.deepEqual(flagged(panning), [1]);
  assert.deepEqual(flagged(panning, { fx: "dissolveByCut" }), []);
});

test("a camera that stands, creeps or has come to rest is not named", () => {
  assert.deepEqual(flagged([key(0, 0), nextAngle]), []);
  assert.deepEqual(flagged([key(0, 0), key(1.999, 0.1), nextAngle]), []);
  assert.deepEqual(flagged([key(0, 0), key(1.5, 2), key(1.999, 2), nextAngle]), []);
});

test("a step of a frame or two just before the cut is not a moving camera", () => {
  const held = [key(0, 0), key(1.97, 5, { motion: "hold" }), nextAngle];
  assert.deepEqual(flagged(held), []);
  assert.deepEqual(flagged([key(0, 0), key(1.95, 0), key(1.99, 5), nextAngle]), []);
});

test("nothing is claimed where the move cannot be seen or measured", () => {
  const panning = [key(0, 0), key(1.999, 2), nextAngle];
  assert.deepEqual(flagged(panning, { heard: (t) => Math.min(t, 1.5) }), []);
  assert.deepEqual(flagged([key(0, 0), key(1.99, 2), key(1.995, 30, { cut: true })]), []);
  const onActor = key(0, 0, { l: { target: "boss" } });
  assert.deepEqual(flagged([onActor, key(1.999, 2), nextAngle]), []);
});
