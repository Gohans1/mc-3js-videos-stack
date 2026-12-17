import { Document, NodeIO } from "@gltf-transform/core";
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  CROCODILE_RIG_SEGMENTS,
  bakeCrocodileDrop,
  crocodileHookSpot,
} from "./crocodile-drop.ts";

const REAL_CROC_MODEL = resolve(
  import.meta.dir,
  "../../../films/homesick-crocodile/assets/public/models/nile-crocodile-4k.glb",
);

const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function createSyntheticCrocodileGlb(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "croc-drop-test-"));
  tempDirs.push(dir);
  const outPath = join(dir, "synthetic-croc.glb");

  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene("Scene");

  const root = doc.createNode("Root").setTranslation([0, 0, 0]);
  scene.addChild(root);

  const jointPositions: Record<string, [number, number, number]> = {
    Root: [0, 0, 0],
    Sacrum: [0, 0.08, -0.02],
    Dorsal_01: [0, 0.08, 0.013],
    Dorsal_02: [0, 0.08, 0.07],
    Dorsal_03: [0, 0.08, 0.132],
    Cervical_01: [0, 0.08, 0.19],
    Cervical_02: [0, 0.08, 0.24],
    Skull: [0, 0.08, 0.29],
    Mandible: [0, 0.06, 0.31],
    Caudal_01: [0, 0.08, -0.07],
    Caudal_02: [0, 0.08, -0.11],
    Caudal_03: [0, 0.08, -0.15],
    Caudal_04: [0, 0.08, -0.19],
    Caudal_05: [0, 0.08, -0.23],
    Caudal_06: [0, 0.08, -0.27],
    Caudal_07: [0, 0.08, -0.31],
    Caudal_08: [0, 0.08, -0.35],
    Caudal_09: [0, 0.08, -0.39],
    Caudal_10: [0, 0.08, -0.43],
    HumerusL: [0.06, 0.06, 0.13],
    Radius_UlnaL: [0.07, 0.03, 0.13],
    ManusL: [0.08, 0.0, 0.15],
    HumerusR: [-0.06, 0.06, 0.13],
    Radius_UlnaR: [-0.07, 0.03, 0.13],
    ManusR: [-0.08, 0.0, 0.15],
    FemurL: [0.06, 0.06, -0.02],
    Tibia_FibulaL: [0.07, 0.03, -0.02],
    PesL: [0.08, 0.0, 0.0],
    FemurR: [-0.06, 0.06, -0.02],
    Tibia_FibulaR: [-0.07, 0.03, -0.02],
    PesR: [-0.08, 0.0, 0.0],
  };

  const parentOf: Record<string, string> = {
    Sacrum: "Root",
    Dorsal_01: "Sacrum",
    Dorsal_02: "Dorsal_01",
    Dorsal_03: "Dorsal_02",
    Cervical_01: "Dorsal_03",
    Cervical_02: "Cervical_01",
    Skull: "Cervical_02",
    Mandible: "Skull",
    Caudal_01: "Sacrum",
    Caudal_02: "Caudal_01",
    Caudal_03: "Caudal_02",
    Caudal_04: "Caudal_03",
    Caudal_05: "Caudal_04",
    Caudal_06: "Caudal_05",
    Caudal_07: "Caudal_06",
    Caudal_08: "Caudal_07",
    Caudal_09: "Caudal_08",
    Caudal_10: "Caudal_09",
    HumerusL: "Dorsal_03",
    Radius_UlnaL: "HumerusL",
    ManusL: "Radius_UlnaL",
    HumerusR: "Dorsal_03",
    Radius_UlnaR: "HumerusR",
    ManusR: "Radius_UlnaR",
    FemurL: "Sacrum",
    Tibia_FibulaL: "FemurL",
    PesL: "Tibia_FibulaL",
    FemurR: "Sacrum",
    Tibia_FibulaR: "FemurR",
    PesR: "Tibia_FibulaR",
  };

  const nodes = new Map<string, ReturnType<Document["createNode"]>>([["Root", root]]);
  for (const [name, parentName] of Object.entries(parentOf)) {
    const pos = jointPositions[name]!;
    const pPos = jointPositions[parentName]!;
    const node = doc
      .createNode(name)
      .setTranslation([pos[0] - pPos[0], pos[1] - pPos[1], pos[2] - pPos[2]]);
    nodes.get(parentName)!.addChild(node);
    nodes.set(name, node);
  }

  const jointOrder = Object.keys(jointPositions);
  const joints = jointOrder.map((name) => nodes.get(name)!);
  const ibmData = new Float32Array(joints.length * 16);
  for (let j = 0; j < joints.length; j++) {
    const p = jointPositions[jointOrder[j]!]!;
    const o = j * 16;
    ibmData[o + 0] = 1;
    ibmData[o + 5] = 1;
    ibmData[o + 10] = 1;
    ibmData[o + 12] = -p[0];
    ibmData[o + 13] = -p[1];
    ibmData[o + 14] = -p[2];
    ibmData[o + 15] = 1;
  }

  const skin = doc
    .createSkin("CrocSkin")
    .setSkeleton(root)
    .setInverseBindMatrices(doc.createAccessor().setType("MAT4").setArray(ibmData).setBuffer(buffer));
  for (const j of joints) skin.addJoint(j);

  const cornerOffsets: [number, number, number][] = [
    [-0.025, -0.025, -0.025],
    [0.025, -0.025, -0.025],
    [-0.025, 0.025, -0.025],
    [0.025, 0.025, -0.025],
    [-0.025, -0.025, 0.025],
    [0.025, -0.025, 0.025],
    [-0.025, 0.025, 0.025],
    [0.025, 0.025, 0.025],
  ];

  const positions: number[] = [];
  const jointIndices: number[] = [];
  const weights: number[] = [];
  const indices: number[] = [];

  for (const seg of Object.values(CROCODILE_RIG_SEGMENTS)) {
    const boneName = seg.bones[0]!;
    const jIdx = jointOrder.indexOf(boneName);
    const center = jointPositions[boneName]!;
    const baseVertex = positions.length / 3;
    for (const [dx, dy, dz] of cornerOffsets) {
      positions.push(center[0] + dx, center[1] + dy, center[2] + dz);
      jointIndices.push(jIdx, 0, 0, 0);
      weights.push(1, 0, 0, 0);
    }
    indices.push(baseVertex, baseVertex + 1, baseVertex + 2, baseVertex + 4, baseVertex + 5, baseVertex + 6);
  }

  const prim = doc
    .createPrimitive()
    .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array(positions)).setBuffer(buffer))
    .setAttribute("JOINTS_0", doc.createAccessor().setType("VEC4").setArray(new Uint16Array(jointIndices)).setBuffer(buffer))
    .setAttribute("WEIGHTS_0", doc.createAccessor().setType("VEC4").setArray(new Float32Array(weights)).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint16Array(indices)).setBuffer(buffer));
  const mesh = doc.createMesh("CrocMesh").addPrimitive(prim);
  const meshNode = doc.createNode("CrocMeshNode").setMesh(mesh).setSkin(skin);
  scene.addChild(meshNode);

  const times = doc.createAccessor().setType("SCALAR").setArray(new Float32Array([0, 1])).setBuffer(buffer);
  const quats = doc
    .createAccessor()
    .setType("VEC4")
    .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1]))
    .setBuffer(buffer);
  const sampler = doc.createAnimationSampler().setInput(times).setOutput(quats);
  const channel = doc
    .createAnimationChannel()
    .setTargetNode(nodes.get("Sacrum")!)
    .setTargetPath("rotation")
    .setSampler(sampler);
  doc
    .createAnimation("Idle_Blink_Nictitating")
    .addSampler(sampler)
    .addChannel(channel);

  const io = new NodeIO();
  await io.write(outPath, doc);
  return outPath;
}

describe("film-physics/crocodile-drop", () => {
  test("crocodileHookSpot recoils upward after release", () => {
    const held = crocodileHookSpot(0.5, 1, { height: 10, release: 0.95 });
    const later = crocodileHookSpot(3.5, 1, { height: 10, release: 0.95 });
    expect(later.y).toBeGreaterThan(held.y + 0.9);
  });

  test("bakeCrocodileDrop is deterministic, writes outputPath, and avoids NaN speeds at warmUp=0", async () => {
    const modelPath = await createSyntheticCrocodileGlb();
    const outDir = mkdtempSync(join(tmpdir(), "croc-drop-out-"));
    tempDirs.push(outDir);
    const outputPath = join(outDir, "drop-track.json");

    const opts = {
      modelPath,
      height: 2.2,
      spot: { x: 0, z: 0 },
      yaw: 0.8,
      release: 0.1,
      settle: 0.35,
      dropDuration: 1.4,
      warmUp: 0,
      hz: 60,
      substeps: 4,
      size: 0.9,
      seed: 7,
      groundAt: () => 0,
      outputPath,
    };

    const track = await bakeCrocodileDrop(opts);
    const replay = await bakeCrocodileDrop({ ...opts, outputPath: undefined });

    expect(track.hz).toBe(30);
    expect(track.impact).toBeGreaterThan(0.1);
    expect(track.impact).toBeLessThan(1.4);
    expect(Object.keys(track.bodies)).toEqual(Object.keys(CROCODILE_RIG_SEGMENTS));
    expect(track.bodies.pelvis!.poses.length).toBeGreaterThan(7 * 10);
    expect(track.belts.list.map((b) => b.name)).toEqual(["front", "rear"]);
    expect(track.belts.list[0]!.frames.length).toBeGreaterThan(0);
    expect(Math.min(...track.dent.depth)).toBeLessThan(-0.01);
    expect(track.hits.length).toBeGreaterThan(0);
    expect(track.hits.every((h) => Number.isFinite(h.speed))).toBe(true);
    expect(track.bodies.pelvis!.poses).toEqual(replay.bodies.pelvis!.poses);
    expect(track.impact).toBe(replay.impact);

    const written = JSON.parse(await Bun.file(outputPath).text());
    expect(written.impact).toBe(track.impact);
    expect(written.bodies.pelvis.poses).toEqual(track.bodies.pelvis!.poses);
  });

  test("bakeCrocodileDrop forwards opts.gravity to Rapier simulation", async () => {
    const modelPath = await createSyntheticCrocodileGlb();
    const baseOpts = {
      modelPath,
      height: 2.4,
      spot: { x: 0, z: 0 },
      yaw: 0.5,
      release: 0.05,
      settle: 0.25,
      dropDuration: 1.8,
      warmUp: 0.1,
      hz: 60,
      substeps: 4,
      size: 0.9,
      seed: 3,
      groundAt: () => 0,
    };

    const lowG = await bakeCrocodileDrop({ ...baseOpts, gravity: 3.0 });
    const highG = await bakeCrocodileDrop({ ...baseOpts, gravity: 24.0 });

    expect(lowG.impact).toBeGreaterThan(highG.impact + 0.25);
  });

  if (existsSync(REAL_CROC_MODEL)) {
    test("smoke-tests real crocodile GLB when present locally", async () => {
      const track = await bakeCrocodileDrop({
        modelPath: REAL_CROC_MODEL,
        height: 3.0,
        spot: { x: 0, z: 0 },
        yaw: 0.8,
        release: 0.15,
        settle: 0.35,
        dropDuration: 1.4,
        warmUp: 0.2,
        hz: 60,
        substeps: 4,
        size: 0.9,
        seed: 7,
        groundAt: () => 0,
      });

      expect(Object.keys(track.bodies)).toEqual(Object.keys(CROCODILE_RIG_SEGMENTS));
      expect(track.impact).toBeGreaterThan(0.15);
      expect(track.impact).toBeLessThan(1.4);
      expect(track.hits.length).toBeGreaterThan(0);
    }, 30000);
  }
});
