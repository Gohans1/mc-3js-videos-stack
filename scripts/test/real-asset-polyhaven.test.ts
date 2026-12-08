import { describe, expect, test } from "bun:test";

import { textureMaps } from "../real-asset/polyhaven";

const offer = { "1k": {}, "2k": {} };

describe("textureMaps names the Poly Haven texture maps to fetch", () => {
  test("a plain texture fetches its diffuse, OpenGL normal, ARM and displacement", () => {
    const maps = textureMaps({
      Diffuse: offer,
      nor_gl: offer,
      nor_dx: offer,
      arm: offer,
      Displacement: offer,
    });
    expect(maps).toEqual({ diff: "Diffuse", nor_gl: "nor_gl", arm: "arm", disp: "Displacement" });
  });

  test("a texture sold in colour variants keeps every variant instead of failing", () => {
    const maps = textureMaps({
      col_1: offer,
      col_2: offer,
      col_03: offer,
      nor_gl: offer,
      arm: offer,
    });
    expect(maps).toEqual({
      col_1: "col_1",
      col_2: "col_2",
      col_03: "col_03",
      nor_gl: "nor_gl",
      arm: "arm",
    });
  });

  test.each([
    ["coll1", "coll2"],
    ["col1", "col2"],
  ])("variants spelt %s and %s are kept too", (one, two) => {
    expect(textureMaps({ [one]: offer, [two]: offer, Rough: offer })).toEqual({
      [one]: one,
      [two]: two,
    });
  });

  test("a texture with no colour map at all is refused by name", () => {
    expect(() => textureMaps({ nor_gl: offer })).toThrow(/colour.*nor_gl/);
  });
});
