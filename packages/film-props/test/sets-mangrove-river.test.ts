import { afterEach, describe, expect, test } from "bun:test";
import type { Species } from "film-stage/nature";
import * as THREE from "three";

import { clearMaterialCache } from "../src/materials";
import {
  createMangroveRiverSet,
  MANGROVE_RIVER_ASSETS,
  mangroveRiverHeight,
} from "../src/sets/mangrove-river";
import { clearSharedPropCache } from "../src/shared";
import { createSwampBankLitterProp, createSwampDriftLogProp } from "../src/swamp";

function trackDispose(res: THREE.EventDispatcher<{ dispose: unknown }>): { count: number } {
  const rec = { count: 0 };
  res.addEventListener("dispose", () => {
    rec.count += 1;
  });
  return rec;
}

function makeSolidLayerTextures(r: number, g: number, b: number) {
  const mk = (x: number, y: number, z: number, srgb: boolean) => {
    const tex = new THREE.DataTexture(new Uint8Array([x, y, z, 255]), 1, 1, THREE.RGBAFormat);
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };
  return {
    diffuse: mk(r, g, b, true),
    normal: mk(128, 128, 255, false),
    arm: mk(255, 210, 0, false),
  };
}

function makeBorrowedSpecies(): {
  species: Species;
  tracked: Array<{ count: number }>;
  dispose: () => void;
} {
  const barkGeo = new THREE.CylinderGeometry(0.12, 0.2, 2.0, 6);
  barkGeo.translate(0, 1.0, 0);
  const leafGeo = new THREE.IcosahedronGeometry(0.9, 0);
  leafGeo.translate(0, 2.2, 0);
  const barkMat = new THREE.MeshStandardMaterial({ color: "#6a5540" });
  const leafMat = new THREE.MeshStandardMaterial({ color: "#557234" });
  const barkDepth = new THREE.MeshDepthMaterial();
  const leafDepth = new THREE.MeshDepthMaterial();

  const parts = [
    { geometry: barkGeo, material: barkMat, depth: barkDepth },
    { geometry: leafGeo, material: leafMat, depth: leafDepth },
  ];
  const species: Species = [parts, parts, parts, parts];
  const tracked = [
    trackDispose(barkGeo),
    trackDispose(leafGeo),
    trackDispose(barkMat),
    trackDispose(leafMat),
    trackDispose(barkDepth),
    trackDispose(leafDepth),
  ];

  return {
    species,
    tracked,
    dispose() {
      barkGeo.dispose();
      leafGeo.dispose();
      barkMat.dispose();
      leafMat.dispose();
      barkDepth.dispose();
      leafDepth.dispose();
    },
  };
}

describe("Mangrove River Set & Swamp Props", () => {
  afterEach(() => {
    clearMaterialCache();
    clearSharedPropCache();
  });

  test("swamp props build offline, move drifting leaves on setWaterLevel(), and detach/dispose idempotently", () => {
    const scene = new THREE.Scene();

    const litter = createSwampBankLitterProp({ radius: 1.5, seed: 404 });
    scene.add(litter.group);
    expect(litter.mudPatch).not.toBeNull();
    expect(litter.litter.group.children.length).toBeGreaterThan(0);
    expect(litter.group.parent).toBe(scene);

    litter.dispose();
    litter.dispose();
    expect(litter.group.parent).toBeNull();

    const drift = createSwampDriftLogProp({ waterLevel: 0.25, leafCount: 18 });
    scene.add(drift.group);
    expect(drift.leaves.mesh.position.y).toBe(0);

    const initialLogY = drift.log.position.y;
    drift.setWaterLevel(2.5);
    expect(drift.leaves.mesh.position.y).toBeCloseTo(2.25, 5);
    expect(drift.log.position.y - initialLogY).toBeCloseTo(2.25, 5);
    const waterDisc = drift.group.getObjectByName("SwampWaterDisc");
    expect(waterDisc?.position.y).toBeCloseTo(2.5, 5);

    drift.update(1.2);
    drift.dispose();
    drift.dispose();
    expect(drift.group.parent).toBeNull();

    drift.setWaterLevel(9.0);
    expect(drift.leaves.mesh.position.y).toBeCloseTo(2.25, 5);
  });

  test("createMangroveRiverSet builds offline with procedural fallbacks, egret fallback, anchors, and clean idempotent dispose()", async () => {
    expect(MANGROVE_RIVER_ASSETS.length).toBe(8);

    const scene = new THREE.Scene();
    const set = await createMangroveRiverSet({
      egrets: true,
      models: { egretUrl: "missing/great-egret.glb" },
    });
    scene.add(set.group);

    expect(set.counts).toEqual({ red: 2450, tall: 597 });
    expect(set.parts.trees.children.length).toBe(2);
    expect(set.parts.mudLitter.children.length).toBe(1);
    expect(set.parts.driftingLeaves.children.length).toBe(1);
    expect(set.parts.birdFlock.children.length).toBe(1);
    expect(set.parts.egrets.getObjectByName("ProceduralEgrets")?.children.length).toBe(3);
    expect(set.anchors.reunionCam.yaw).toBeGreaterThan(0);
    expect(set.anchors.reunionCam.yaw).toBeCloseTo(1.04, 2);

    set.setWind(1.5);
    set.setDaylight(0.4);
    set.setSkyLight("#a8c8f0");
    set.setShadowBounds(-11, -58, 15);
    set.update(1.25);

    expect(set.group.parent).toBe(scene);
    set.dispose();
    set.dispose();
    expect(set.group.parent).toBeNull();

    set.update(9.9);
    set.setWind(3.0);
    set.setDaylight(0.9);
    set.setSkyLight("#ffffff");
    set.setShadowBounds(0, 0, 10);
  }, 45000);

  test("caller-owned mangroves, deadTrunk, ground layers, and drift model are never disposed and deadTrunk is grounded", async () => {
    const red = makeBorrowedSpecies();
    const tall = makeBorrowedSpecies();

    const trunkTex = new THREE.DataTexture(new Uint8Array([92, 74, 54, 255]), 1, 1, THREE.RGBAFormat);
    trunkTex.colorSpace = THREE.SRGBColorSpace;
    trunkTex.needsUpdate = true;
    const trunkGeo = new THREE.BoxGeometry(0.4, 2.0, 0.4);
    const trunkMat = new THREE.MeshStandardMaterial({ map: trunkTex });
    const trunkMesh = new THREE.Mesh(trunkGeo, trunkMat);
    trunkMesh.position.set(1.2, 5.0, -0.8);
    const trunkModel = new THREE.Group();
    trunkModel.add(trunkMesh);

    const driftTex = new THREE.DataTexture(new Uint8Array([80, 68, 48, 255]), 1, 1, THREE.RGBAFormat);
    driftTex.colorSpace = THREE.SRGBColorSpace;
    driftTex.needsUpdate = true;
    const driftGeo = new THREE.CylinderGeometry(0.18, 0.22, 2.0, 8);
    driftGeo.rotateZ(Math.PI / 2);
    const driftMat = new THREE.MeshStandardMaterial({ map: driftTex });
    const driftModel = new THREE.Mesh(driftGeo, driftMat);

    const layer0 = makeSolidLayerTextures(134, 114, 88);
    const layer1 = makeSolidLayerTextures(118, 100, 78);
    const layer2 = makeSolidLayerTextures(102, 106, 76);
    const layerTextures = [
      layer0.diffuse,
      layer0.normal,
      layer0.arm,
      layer1.diffuse,
      layer1.normal,
      layer1.arm,
      layer2.diffuse,
      layer2.normal,
      layer2.arm,
    ];

    const tracked = [
      ...red.tracked,
      ...tall.tracked,
      trackDispose(trunkGeo),
      trackDispose(trunkMat),
      trackDispose(trunkTex),
      trackDispose(driftGeo),
      trackDispose(driftMat),
      trackDispose(driftTex),
      ...layerTextures.map(trackDispose),
    ];

    const set = await createMangroveRiverSet({
      mangroves: { red: red.species, tall: tall.species },
      deadTrunk: true,
      models: { deadTrunk: trunkModel },
      ground: {
        layers: [
          { tile: 3.5, tint: "#867258", gain: 0.9, textures: layer0 },
          { tile: 3.5, tint: "#76644e", gain: 0.85, textures: layer1 },
          { tile: 3.5, tint: "#666a4c", gain: 0.8, textures: layer2 },
        ],
      },
      egrets: false,
      birdFlock: false,
      mudLitter: false,
      driftingLeaves: false,
    });

    const expectedTrunkBaseY = mangroveRiverHeight(14.2, 2.6) - 0.14;
    const trunkBox = new THREE.Box3().setFromObject(set.parts.deadTrunk);
    expect(trunkBox.isEmpty()).toBe(false);
    expect(trunkBox.min.y).toBeGreaterThan(expectedTrunkBaseY - 0.2);
    expect(trunkBox.min.y).toBeLessThan(expectedTrunkBaseY + 0.15);

    const drift = createSwampDriftLogProp({ model: driftModel });
    set.dispose();
    drift.dispose();

    for (const tr of tracked) {
      expect(tr.count).toBe(0);
    }

    red.dispose();
    tall.dispose();
    trunkGeo.dispose();
    trunkMat.dispose();
    trunkTex.dispose();
    driftGeo.dispose();
    driftMat.dispose();
    driftTex.dispose();
    for (const t of layerTextures) t.dispose();
  }, 45000);
});
