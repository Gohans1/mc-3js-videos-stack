import { describe, expect, test } from "bun:test";

import { polyhavenTextureFile, textureMaps } from "../real-asset/polyhaven";
import { surfaceOf } from "../real-asset/surface";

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
  ])("variants spelt %s and %s land as colour variants 1 and 2 for loadSurface", (one, two) => {
    const maps = textureMaps({ [one]: offer, [two]: offer, arm: offer, Rough: offer });
    const files = Object.keys(maps).map((name) => `leather_${name}_1k.jpg`);
    expect(surfaceOf(files).colors).toEqual(["leather_col_1_1k.jpg", "leather_col_2_1k.jpg"]);
    expect(Object.values(maps)).toEqual([one, two, "arm"]);
  });

  test("a texture without arm falls back to Rough and AO", () => {
    const maps = textureMaps({
      Diffuse: offer,
      nor_gl: offer,
      nor_dx: offer,
      me_arm: offer,
      AO: offer,
      Rough: offer,
      Displacement: offer,
    });
    expect(maps).toEqual({
      diff: "Diffuse",
      nor_gl: "nor_gl",
      disp: "Displacement",
      rough: "Rough",
      ao: "AO",
    });
  });

  test("a texture with arm ignores separate Rough and AO", () => {
    const maps = textureMaps({
      Diffuse: offer,
      nor_gl: offer,
      arm: offer,
      Rough: offer,
      AO: offer,
    });
    expect(maps).toEqual({ diff: "Diffuse", nor_gl: "nor_gl", arm: "arm" });
  });

  test("a texture with no colour map at all is refused by name", () => {
    expect(() => textureMaps({ nor_gl: offer })).toThrow(/colour.*nor_gl/);
  });
});

describe("polyhavenTextureFile normalizes shelf filenames for surfaceOf", () => {
  test.each([
    ["forest_leaves_02_diffuse_2k.jpg", "forest_leaves_02", "leaves", "leaves_diff_2k.jpg"],
    ["brown_leather_albedo_2k.jpg", "brown_leather", "leather", "leather_diff_2k.jpg"],
    ["rocks_ground_02_col_2k.jpg", "rocks_ground_02", "rocks", "rocks_diff_2k.jpg"],
    ["rocks_ground_02_height_2k.jpg", "rocks_ground_02", "rocks", "rocks_disp_2k.jpg"],
    ["brick_wall_001_displacement_2k.jpg", "brick_wall_001", "brick", "brick_disp_2k.jpg"],
    [
      "leather_red_02_coll1_2k.jpg",
      "leather_red_02",
      "leather_red_02",
      "leather_red_02_col_1_2k.jpg",
    ],
    ["book_pattern_col2_2k.jpg", "book_pattern", "book", "book_col_2_2k.jpg"],
    ["gravel_concrete_nor_gl_2k.jpg", "gravel_concrete", "gravel", "gravel_nor_gl_2k.jpg"],
    ["gravel_concrete_rough_2k.jpg", "gravel_concrete", "gravel", "gravel_rough_2k.jpg"],
    ["gravel_concrete_ao_2k.jpg", "gravel_concrete", "gravel", "gravel_ao_2k.jpg"],
  ])("%s -> %s", (shelfFile, id, name, expected) => {
    expect(polyhavenTextureFile(`polyhaven/file/${shelfFile}`, id, name)).toBe(expected);
  });
});
