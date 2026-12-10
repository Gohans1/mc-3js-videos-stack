import { describe, expect, test } from "bun:test";

import { strToU8, zipSync } from "fflate";

import { acgDownload, acgKinds, acgMaps } from "../real-asset/ambientcg";

const offered = [
  { attributes: "1K-JPG", extension: "zip", url: "u1", size: 1 },
  { attributes: "2K-JPG", extension: "zip", url: "u2", size: 2 },
  { attributes: "2K-PNG", extension: "zip", url: "u2p", size: 3 },
];

describe("acgDownload picks the JPG zip for a resolution", () => {
  test("the asked resolution when it is offered", () => {
    expect(acgDownload(offered, "2k")).toMatchObject({ url: "u2", res: "2k" });
  });

  test("the largest offered below it otherwise, never a larger one", () => {
    expect(acgDownload(offered, "8k")).toMatchObject({ url: "u2", res: "2k" });
    expect(() => acgDownload(offered.slice(1), "1k")).toThrow(/no 1k.*2K-JPG/);
  });
});

describe("acgMaps keeps the maps three.js reads, named after the asset", () => {
  const zip = zipSync({
    "Carpet016_1K-JPG_Color.jpg": strToU8("c"),
    "Carpet016_1K-JPG_NormalGL.jpg": strToU8("n"),
    "Carpet016_1K-JPG_NormalDX.jpg": strToU8("dx"),
    "Carpet016_1K-JPG_Roughness.jpg": strToU8("r"),
    "Carpet016_1K-JPG.blend": strToU8("b"),
    "Carpet016_1K-JPG.mtlx": strToU8("m"),
    "Carpet016.png": strToU8("preview"),
  });

  test("OpenGL normals, colour and roughness stay; DirectX normals, previews and other engines' files go", () => {
    const maps = acgMaps(zip, "rug");
    expect(Object.keys(maps).sort()).toEqual([
      "rug_Color.jpg",
      "rug_NormalGL.jpg",
      "rug_Roughness.jpg",
    ]);
    expect(new TextDecoder().decode(maps["rug_NormalGL.jpg"])).toBe("n");
  });

  test("keeps Emission maps for lit panels and facades", () => {
    const litZip = zipSync({
      "OfficeCeiling001_2K-JPG_Color.jpg": strToU8("c"),
      "OfficeCeiling001_2K-JPG_Emission.jpg": strToU8("e"),
    });
    const maps = acgMaps(litZip, "ceiling");
    expect(Object.keys(maps).sort()).toEqual(["ceiling_Color.jpg", "ceiling_Emission.jpg"]);
    expect(new TextDecoder().decode(maps["ceiling_Emission.jpg"])).toBe("e");
  });

  test("a zip with no colour map is refused rather than placed half empty", () => {
    const bare = zipSync({ "X_1K-JPG.blend": strToU8("b") });
    expect(() => acgMaps(bare, "x")).toThrow(/Color/);
  });
});

describe("acgKinds says what a listing is good for", () => {
  test("a decal with an opacity map is a decal", () => {
    expect(acgKinds({ type: "decal", maps: ["color", "opacity"] })).toEqual(["decal"]);
  });

  test("a decal with no opacity map is marked as having no cut-out", () => {
    expect(acgKinds({ type: "decal", maps: ["color", "roughness"] })).toEqual([
      "decal",
      "no cut-out",
    ]);
  });

  test("a material needs no cut-out", () => {
    expect(acgKinds({ type: "material", maps: ["color"] })).toEqual(["material"]);
  });
});
