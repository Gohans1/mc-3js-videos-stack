import assert from "node:assert/strict";
import { test } from "node:test";

import { quantize, stepDecimals } from "../app/components/Slider.tsx";

test("slider quantizes scientific-notation steps without losing precision", () => {
  assert.equal(stepDecimals(1e-7), 7);
  assert.equal(stepDecimals(2.5e-4), 5);
  assert.equal(quantize(3e-7, 0, 1, 1e-7), 3e-7);
  assert.equal(quantize(5e-6, 1e-6, 1e-5, 2e-6), 5e-6);
});
