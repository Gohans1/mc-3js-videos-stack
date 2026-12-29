import { describe, expect, test } from "bun:test";

import { surfaceOf } from "../real-asset/surface";

describe("surfaceOf names each downloaded texture map's role for loadSurface", () => {
  test("a Poly Haven set packs AO, roughness and metalness into one arm map", () => {
    expect(
      surfaceOf(
        ["brick_diff_2k.jpg", "brick_nor_gl_2k.jpg", "brick_arm_2k.jpg", "brick_disp_2k.jpg"],
        [2, 2],
      ),
    ).toEqual({
      tile: [2, 2],
      map: "brick_diff_2k.jpg",
      normalMap: "brick_nor_gl_2k.jpg",
      aoMap: "brick_arm_2k.jpg",
      roughnessMap: "brick_arm_2k.jpg",
      metalnessMap: "brick_arm_2k.jpg",
      displacementMap: "brick_disp_2k.jpg",
    });
  });

  test("a Poly Haven set without arm falls back to separate rough and ao maps", () => {
    expect(
      surfaceOf(
        [
          "gravel_concrete_diff_2k.jpg",
          "gravel_concrete_nor_gl_2k.jpg",
          "gravel_concrete_rough_2k.jpg",
          "gravel_concrete_ao_2k.jpg",
          "gravel_concrete_disp_2k.jpg",
        ],
        [2.12, 2.12],
      ),
    ).toEqual({
      tile: [2.12, 2.12],
      map: "gravel_concrete_diff_2k.jpg",
      normalMap: "gravel_concrete_nor_gl_2k.jpg",
      aoMap: "gravel_concrete_ao_2k.jpg",
      roughnessMap: "gravel_concrete_rough_2k.jpg",
      displacementMap: "gravel_concrete_disp_2k.jpg",
    });
  });

  test("Poly Haven colour variants: the first is the map, all are listed", () => {
    const s = surfaceOf(["fabric_col_1_1k.jpg", "fabric_col_2_1k.jpg", "fabric_nor_gl_1k.jpg"]);
    expect(s.map).toBe("fabric_col_1_1k.jpg");
    expect(s.colors).toEqual(["fabric_col_1_1k.jpg", "fabric_col_2_1k.jpg"]);
  });

  test("variants are listed in number order, col_10 after col_2, so variant N is col_N", () => {
    const files = [1, 10, 2].map((n) => `rug_col_${n}_1k.jpg`);
    expect(surfaceOf(files).colors).toEqual([
      "rug_col_1_1k.jpg",
      "rug_col_2_1k.jpg",
      "rug_col_10_1k.jpg",
    ]);
  });

  test("an ambientCG set keeps its separate maps and only the ones it has", () => {
    expect(
      surfaceOf([
        "Leaf001_Color.jpg",
        "Leaf001_NormalGL.jpg",
        "Leaf001_Roughness.jpg",
        "Leaf001_Opacity.jpg",
      ]),
    ).toEqual({
      map: "Leaf001_Color.jpg",
      normalMap: "Leaf001_NormalGL.jpg",
      roughnessMap: "Leaf001_Roughness.jpg",
      alphaMap: "Leaf001_Opacity.jpg",
    });
  });

  test("a Fab Megascans surface packs AO, roughness and metalness into one ORM map", () => {
    expect(
      surfaceOf(
        ["Textures/T_sfk_2K_B.png", "Textures/T_sfk_2K_N.png", "Textures/T_sfk_2K_ORM.png"],
        [2, 2],
      ),
    ).toEqual({
      tile: [2, 2],
      map: "Textures/T_sfk_2K_B.png",
      normalMap: "Textures/T_sfk_2K_N.png",
      aoMap: "Textures/T_sfk_2K_ORM.png",
      roughnessMap: "Textures/T_sfk_2K_ORM.png",
      metalnessMap: "Textures/T_sfk_2K_ORM.png",
    });
  });

  test("a Megascans decal carries its cut-out in the colour map's alpha", () => {
    const s = surfaceOf(["Textures/T_shn_2K_B-O.png", "Textures/T_shn_2K_N.png"]);
    expect(s.map).toBe("Textures/T_shn_2K_B-O.png");
    expect(s.decal).toBe(true);
  });

  test("an ambientCG decal is a decal though only its listing type says so", () => {
    const files = ["RoadLines007_Color.jpg", "RoadLines007_Opacity.jpg"];
    expect(surfaceOf(files, [2, 2], { decal: true }).decal).toBe(true);
    expect(surfaceOf(files, [2, 2]).decal).toBeUndefined();
  });

  test("a decal that ships no cut-out cannot draw over a surface, so it stays an opaque surface", () => {
    const files = ["Leaking012A_Color.jpg", "Leaking012A_Roughness.jpg"];
    expect(surfaceOf(files, undefined, { decal: true }).decal).toBeUndefined();
  });

  test("a folder with no colour map fails", () => {
    expect(() => surfaceOf(["x_NormalGL.jpg"])).toThrow(/colour/);
  });

  test("ignores role tokens inside --as prefixes when matching map suffixes", () => {
    expect(
      surfaceOf([
        "Room_Color_Color.jpg",
        "Room_Color_NormalGL.jpg",
        "Room_Color_Roughness.jpg",
        "Room_Color_AmbientOcclusion.jpg",
        "Room_Color_Metalness.jpg",
        "Room_Color_Opacity.jpg",
        "Room_Color_Displacement.jpg",
      ]),
    ).toEqual({
      map: "Room_Color_Color.jpg",
      normalMap: "Room_Color_NormalGL.jpg",
      roughnessMap: "Room_Color_Roughness.jpg",
      aoMap: "Room_Color_AmbientOcclusion.jpg",
      metalnessMap: "Room_Color_Metalness.jpg",
      alphaMap: "Room_Color_Opacity.jpg",
      displacementMap: "Room_Color_Displacement.jpg",
    });

    expect(
      surfaceOf([
        "Wall_B_N_diff_diff_2k.jpg",
        "Wall_B_N_diff_nor_gl_2k.exr",
        "Wall_B_N_diff_arm_2k.jpg",
        "Wall_B_N_diff_disp_2k.png",
      ]),
    ).toEqual({
      map: "Wall_B_N_diff_diff_2k.jpg",
      normalMap: "Wall_B_N_diff_nor_gl_2k.exr",
      aoMap: "Wall_B_N_diff_arm_2k.jpg",
      roughnessMap: "Wall_B_N_diff_arm_2k.jpg",
      metalnessMap: "Wall_B_N_diff_arm_2k.jpg",
      displacementMap: "Wall_B_N_diff_disp_2k.png",
    });

    const nonDecal = surfaceOf(["Track_B-O_Color.jpg", "Track_B-O_NormalGL.jpg"]);
    expect(nonDecal.map).toBe("Track_B-O_Color.jpg");
    expect(nonDecal.colors).toBeUndefined();
    expect(nonDecal.decal).toBeUndefined();
  });

  test("matches Poly Haven coll variants and Megascans _D displacement suffix", () => {
    expect(
      surfaceOf([
        "leather_coll1_2k.jpg",
        "leather_coll2_2k.jpg",
        "Textures/T_sfk_2K_N.png",
        "Textures/T_sfk_2K_D.png",
      ]),
    ).toEqual({
      map: "leather_coll1_2k.jpg",
      colors: ["leather_coll1_2k.jpg", "leather_coll2_2k.jpg"],
      normalMap: "Textures/T_sfk_2K_N.png",
      displacementMap: "Textures/T_sfk_2K_D.png",
    });
  });

  test("maps _Emission and _emit suffixes to emissiveMap without matching prefixes", () => {
    expect(
      surfaceOf([
        "OfficeCeiling001_Color.jpg",
        "OfficeCeiling001_Emission.jpg",
        "OfficeCeiling001_Roughness.jpg",
      ]),
    ).toEqual({
      map: "OfficeCeiling001_Color.jpg",
      emissiveMap: "OfficeCeiling001_Emission.jpg",
      roughnessMap: "OfficeCeiling001_Roughness.jpg",
    });

    expect(surfaceOf(["Room_Emission_Color.jpg", "Room_Emission_emit_2k.jpg"])).toEqual({
      map: "Room_Emission_Color.jpg",
      emissiveMap: "Room_Emission_emit_2k.jpg",
    });
  });

  test("reads the _col and _albedo names Poly Haven gives some colour maps", () => {
    expect(surfaceOf(["rocks_ground_02_col_2k.jpg", "rocks_ground_02_nor_gl_2k.jpg"])).toEqual({
      map: "rocks_ground_02_col_2k.jpg",
      normalMap: "rocks_ground_02_nor_gl_2k.jpg",
    });
    expect(surfaceOf(["brown_leather_albedo_2k.jpg"]).map).toBe("brown_leather_albedo_2k.jpg");
  });
});
