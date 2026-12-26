import { describe, expect, test } from "bun:test";

import { gltfPieceLayout } from "../real-asset/gltf-pieces";

describe("gltfPieceLayout inspects mesh-bearing top-level nodes", () => {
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
