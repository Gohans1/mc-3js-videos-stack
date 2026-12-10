import { describe, expect, test } from "bun:test";

import {
  fabFile,
  fabFound,
  fabLoadPath,
  fabPieces,
  fabShelfMeta,
  freeOffer,
  gltfPieceLayout,
  searchFab,
} from "../real-asset/fab";

const offered = [
  { name: "Mossy_Rock_tgjmbbqfa_low.zip", size: 1, uid: "f1" },
  { name: "Mossy_Rock_tgjmbbqfa_mid.zip", size: 2, uid: "f2" },
  { name: "Mossy_Rock_tgjmbbqfa_raw.zip", size: 8, uid: "f8" },
];

describe("fabFile picks the glTF zip for a resolution", () => {
  test("the tier named for the asked resolution", () => {
    expect(fabFile(offered, "2k")).toMatchObject({ uid: "f2", res: "2k" });
    expect(fabFile(offered, "8k")).toMatchObject({ uid: "f8", res: "8k" });
  });

  test("the largest tier below it when that one is missing, never a larger one", () => {
    expect(fabFile(offered, "4k")).toMatchObject({ uid: "f2", res: "2k" });
    expect(() => fabFile(offered.slice(1), "1k")).toThrow(/no glTF zip at 1k.*_mid\.zip/);
  });
});

describe("fabLoadPath names the glTF three.js should load", () => {
  test("a plant's alpha-tested standard/*_nonUE.gltf over the UE one", () => {
    expect(
      fabLoadPath(["Fern_tier_2.gltf", "standard/Fern_nonUE.gltf", "standard/Fern.gltf"]),
    ).toBe("standard/Fern_nonUE.gltf");
  });

  test("the top-level glTF of a solid scan", () => {
    expect(fabLoadPath(["textures/a.jpg", "Rock.bin", "Rock_tier_2.gltf"])).toBe(
      "Rock_tier_2.gltf",
    );
  });
});

describe("freeOffer finds the offer Fab gives away", () => {
  const listing = (price: number) => ({
    uid: "u",
    title: "Rock",
    licenses: [
      { slug: "professional", offerId: "pro", priceTier: { price: 0 } },
      { slug: "personal", offerId: "personal", priceTier: { price } },
    ],
  });

  test("the personal offer when it costs nothing", () => {
    expect(freeOffer(listing(0))).toBe("personal");
  });

  test("none when the personal offer has a price", () => {
    expect(freeOffer(listing(19.99))).toBeUndefined();
  });
});

describe("fabFound keeps the free Megascans glTF listings of the type searched for", () => {
  const listing = (uid: string, listingType: string, sellerName = "Quixel Megascans") => ({
    uid,
    title: uid,
    listingType,
    user: { sellerName },
    assetFormats: [{ assetFormatType: { code: "gltf" } }],
  });
  const results = [
    listing("rock", "3d-model"),
    listing("asphalt", "material"),
    listing("stain", "decal"),
    listing("leaves", "atlas"),
    listing("other-seller", "material", "Someone"),
  ];

  test("a texture search gets the surfaces, decals and atlases", () => {
    expect(fabFound(results, "texture", 8).map((r) => r.id)).toEqual([
      "fab:asphalt",
      "fab:stain",
      "fab:leaves",
    ]);
  });

  test("a model search gets the scans", () => {
    expect(fabFound(results, "model", 8).map((r) => r.id)).toEqual(["fab:rock"]);
  });
});

describe("fabPieces and gltfPieceLayout inspect mesh-bearing top-level nodes", () => {
  test("keeps mesh-bearing nodes (including descendants), drops lower LODs and non-mesh curves/rigs", () => {
    const gltf = {
      scene: 0,
      scenes: [{ nodes: [0, 1, 2, 3, 4, 5] }],
      nodes: [
        { name: "SM_fern_VarA", mesh: 0 },
        { name: "SM_fern_VarA_LOD1", mesh: 0, extras: { lod: { index: 1 } } },
        { name: "Rock 01.002", children: [6] },
        { name: "flood_lights_cable_a_curve" },
        { name: "rig_cannon_01", children: [7] },
        { name: "lod_only_group", children: [8] },
        { name: "Rock_child_mesh", mesh: 0 },
        { name: "bone_root" },
        { name: "child_lod1", mesh: 0, extras: { lod: { index: 1 } } },
      ],
    };
    expect(fabPieces(gltf)).toEqual(["SM_fern_VarA", "Rock_01002"]);
  });

  test("marks rigged models as non-overlapping even with multiple mesh nodes", () => {
    const gltf = {
      scene: 0,
      scenes: [{ nodes: [0, 1, 2] }],
      nodes: [
        { name: "cannon_01_ball_01", mesh: 0 },
        { name: "cannon_01_barrel", mesh: 1 },
        { name: "rig_cannon_01" },
      ],
      skins: [{ joints: [2] }],
    };
    expect(gltfPieceLayout(gltf)).toEqual({
      pieces: ["cannon_01_ball_01", "cannon_01_barrel"],
      rigged: true,
      overlappingVariants: false,
    });
  });

  test("distinguishes _Var and stacked Megascans variants from assembled props", () => {
    expect(
      gltfPieceLayout({
        scene: 0,
        scenes: [{ nodes: [0, 1] }],
        nodes: [
          { name: "SM_fern_VarA", mesh: 0 },
          { name: "SM_fern_VarB", mesh: 1 },
        ],
      }),
    ).toEqual({
      pieces: ["SM_fern_VarA", "SM_fern_VarB"],
      rigged: false,
      overlappingVariants: true,
    });

    expect(
      gltfPieceLayout({
        scene: 0,
        scenes: [{ nodes: [0, 1, 2] }],
        nodes: [
          { name: "pdpg7_LOD0_TIER2_000", mesh: 0 },
          { name: "pdpg7_LOD0_TIER2_001", mesh: 1 },
          { name: "pdpg7_LOD0_TIER2_002", mesh: 2 },
        ],
        meshes: [
          { primitives: [{ attributes: { POSITION: 0 } }] },
          { primitives: [{ attributes: { POSITION: 1 } }] },
          { primitives: [{ attributes: { POSITION: 2 } }] },
        ],
        accessors: [
          { min: [-3, -4, -3.5], max: [3, 4, 0] },
          { min: [-3.5, -3, -5], max: [3.5, 3, 0] },
          { min: [-2.5, -2.2, -4.2], max: [2.5, 2.2, 0] },
        ],
      }),
    ).toEqual({
      pieces: ["pdpg7_LOD0_TIER2_000", "pdpg7_LOD0_TIER2_001", "pdpg7_LOD0_TIER2_002"],
      rigged: false,
      overlappingVariants: true,
    });

    expect(
      gltfPieceLayout({
        scene: 0,
        scenes: [{ nodes: [0, 1] }],
        nodes: [
          { name: "power_box_01_door", mesh: 0 },
          { name: "power_box_01_box", mesh: 1 },
        ],
      }),
    ).toEqual({
      pieces: ["power_box_01_door", "power_box_01_box"],
      rigged: false,
      overlappingVariants: false,
    });

    expect(
      gltfPieceLayout({
        scene: 0,
        scenes: [{ nodes: [0, 1, 2] }],
        nodes: [
          { name: "vmqifgedw_LOD0_TIER2_000", mesh: 0 },
          { name: "vmqifgedw_LOD0_TIER2_001", mesh: 1 },
          { name: "vmqifgedw_LOD0_TIER2_002", mesh: 2 },
        ],
        meshes: [
          { primitives: [{ attributes: { POSITION: 0 } }] },
          { primitives: [{ attributes: { POSITION: 1 } }] },
          { primitives: [{ attributes: { POSITION: 2 } }] },
        ],
        accessors: [
          { min: [-77, -3, -223], max: [77, 4, 0] },
          { min: [0, -6, -109], max: [74, 1, 109] },
          { min: [-73, -11, -109], max: [1, 5, 109] },
        ],
      }),
    ).toEqual({
      pieces: ["vmqifgedw_LOD0_TIER2_000", "vmqifgedw_LOD0_TIER2_001", "vmqifgedw_LOD0_TIER2_002"],
      rigged: false,
      overlappingVariants: false,
    });
  });
});

describe("searchFab filters server-side by seller and listing_types", () => {
  const mkListing = (uid: string, listingType: string) => ({
    uid,
    title: uid,
    listingType,
    user: { sellerName: "Quixel Megascans" },
    assetFormats: [{ assetFormatType: { code: "gltf" } }],
  });

  test("model searches pass seller=Quixel Megascans and listing_types=3d-model", async () => {
    const requested: string[] = [];
    const results = await searchFab("mossy rock", "model", 4, async (path) => {
      requested.push(path);
      return { results: [mkListing("rock-1", "3d-model"), mkListing("rock-2", "3d-model")] };
    });

    expect(requested).toHaveLength(1);
    const params = new URL(`https://www.fab.com${requested[0]}`).searchParams;
    expect(params.get("q")).toBe("mossy rock");
    expect(params.get("is_free")).toBe("1");
    expect(params.get("seller")).toBe("Quixel Megascans");
    expect(params.get("listing_types")).toBe("3d-model");
    expect(results.map((r) => r.id)).toEqual(["fab:rock-1", "fab:rock-2"]);
  });

  test("texture searches query material and decal in parallel, dedupe by uid, and cap at n", async () => {
    const requested: string[] = [];
    const results = await searchFab("brick", "texture", 3, async (path) => {
      requested.push(path);
      const listingType = new URL(`https://www.fab.com${path}`).searchParams.get("listing_types");
      if (listingType === "material")
        return {
          results: [
            mkListing("mat-1", "material"),
            mkListing("shared", "material"),
            mkListing("mat-2", "material"),
          ],
        };
      if (listingType === "decal")
        return {
          results: [
            mkListing("dec-1", "decal"),
            mkListing("shared", "decal"),
            mkListing("dec-2", "decal"),
          ],
        };
      return { results: [] };
    });

    expect(requested).toHaveLength(2);
    const types = requested
      .map((p) => new URL(`https://www.fab.com${p}`).searchParams.get("listing_types"))
      .toSorted((a, b) => String(a).localeCompare(String(b)));
    expect(types).toEqual(["decal", "material"]);
    for (const p of requested) {
      const params = new URL(`https://www.fab.com${p}`).searchParams;
      expect(params.get("seller")).toBe("Quixel Megascans");
      expect(params.get("is_free")).toBe("1");
    }
    expect(results).toHaveLength(3);
    expect(new Set(results.map((r) => r.id)).size).toBe(3);
    expect(results.some((r) => r.kind === "material")).toBe(true);
    expect(results.some((r) => r.kind === "decal")).toBe(true);
  });
});

describe("fabShelfMeta keeps listingType, detects cutout decals and reads Megascans tile size", () => {
  test("preserves category name + listingType and reads tile size for a Megascans decal", () => {
    const out = fabShelfMeta(
      {
        uid: "u1",
        title: "Small Garbage Pile",
        listingType: "decal",
        category: { name: "Debris" },
      },
      ["fab/u1/shnnqwh.json", "fab/u1/Textures/T_shnnqwh_2K_B-O.png"],
      { maps: [{ physicalSize: "0.5x0.5" }] },
    );
    expect(out).toEqual({
      categories: ["Debris", "decal"],
      size: "0.5 x 0.5 m",
    });
  });

  test("adds decal when _B-O texture is present even if listingType is atlas, and keeps material for surfaces", () => {
    expect(
      fabShelfMeta(
        {
          uid: "u2",
          title: "Wild Grass",
          listingType: "material",
          category: { name: "Vegetation" },
        },
        ["fab/u2/sfknaeoa.json", "fab/u2/Textures/T_sfknaeoa_2K_B.png"],
        { maps: [{ physicalSize: "2x2" }] },
      ),
    ).toEqual({ categories: ["Vegetation", "material"], size: "2 x 2 m" });

    expect(
      fabShelfMeta(
        {
          uid: "u3",
          title: "Leaf Scatter",
          listingType: "atlas",
          category: { name: "Debris" },
        },
        ["fab/u3/leaf.json", "fab/u3/Textures/T_leaf_2K_B-O.png"],
        { maps: [{ physicalSize: "1x1" }] },
      ),
    ).toEqual({ categories: ["Debris", "atlas", "decal"], size: "1 x 1 m" });

    expect(
      fabShelfMeta(
        {
          uid: "u4",
          title: "Lady Fern",
          listingType: "3d-model",
          category: { name: "Plants" },
        },
        ["fab/u4/standard/fern_nonUE.gltf"],
      ),
    ).toEqual({ categories: ["Plants", "3d-model"] });
  });
});
