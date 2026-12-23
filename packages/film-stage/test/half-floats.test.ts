import { describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";

import { halfFloats } from "../src/hdri-sun";

const EDGES = [0, -0, 2 ** -25, 2 ** -24, 2 ** -15, 2 ** -14, 0.1, 1, 65503, 65504, 65520, 1e38];
const VALUES = [...EDGES, ...EDGES.map((v) => -v), Infinity, -Infinity, NaN];

function edgesAndOneBitEitherSide(): Float32Array {
  const bits = new Uint32Array(Float32Array.from(VALUES).buffer);
  return new Float32Array(Uint32Array.from([...bits].flatMap((b) => [b - 1, b, b + 1])).buffer);
}

const three = (data: ArrayLike<number>) =>
  Uint16Array.from(data, (v) => THREE.DataUtils.toHalfFloat(Math.min(v, 65504)));

describe("halfFloats gives the bits three's toHalfFloat gives", () => {
  test("at every edge, through a view with an offset, and from other kinds of array", () => {
    using _warn = spyOn(console, "warn").mockImplementation(() => {});
    const floats = edgesAndOneBitEitherSide();
    expect(halfFloats(floats)).toEqual(three(floats));
    const view = floats.subarray(5, floats.length - 2);
    expect(halfFloats(view)).toEqual(three(view));
    const plain = [...VALUES, 65504.001, 2 ** -14 - 1e-12, -1e-50];
    for (const other of [plain, Float64Array.from(plain), Uint16Array.of(0, 1, 15360, 65535)])
      expect(halfFloats(other as unknown as Float32Array)).toEqual(three(other));
  });
});
