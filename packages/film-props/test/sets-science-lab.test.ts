import { afterEach, describe, expect, test } from "bun:test";
import * as THREE from "three";

import { createBenchGlassware, createLabGlasswareCluster } from "../src/lab-glassware";
import { clearMaterialCache } from "../src/materials";
import {
  createScienceLabSet,
  SCIENCE_LAB_ASSETS,
  SCIENCE_LAB_DOOR,
  SCIENCE_LAB_LIGHTING_SPEC,
  SCIENCE_LAB_ROOM,
  SCIENCE_LAB_SCREEN,
  type ScienceLabTrees,
} from "../src/sets/science-lab";

function trackDispose(res: THREE.EventDispatcher<{ dispose: unknown }>): { count: number } {
  const rec = { count: 0 };
  res.addEventListener("dispose", () => {
    rec.count += 1;
  });
  return rec;
}

function makeFakeChemLabModel(): {
  root: THREE.Group;
  trackedGeos: Array<{ count: number }>;
  disposables: THREE.BufferGeometry[];
  materials: THREE.Material[];
} {
  const root = new THREE.Group();
  const trackedGeos: Array<{ count: number }> = [];
  const disposables: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const rodGeo = new THREE.BoxGeometry(0.02 / 18, 0.5 / 18, 0.02 / 18);
  const rodMat = new THREE.MeshStandardMaterial({ name: "lambert1" });
  const rod = new THREE.Mesh(rodGeo, rodMat);
  rod.name = "pCube_steel_rod";
  rod.position.set(0, 1.2 / 18, 0);

  const chairGroup = new THREE.Group();
  chairGroup.name = "chair_01";
  const seatGeo = new THREE.BoxGeometry(0.4 / 18, 0.1 / 18, 0.4 / 18);
  const seatMat = new THREE.MeshStandardMaterial({ name: "lambert2" });
  const seat = new THREE.Mesh(seatGeo, seatMat);
  seat.position.set(-1.1 / 18, 0.5 / 18, 0);
  chairGroup.add(seat);

  const glassGeo = new THREE.BoxGeometry(0.3 / 18, 0.3 / 18, 0.3 / 18);
  const glassMat = new THREE.MeshStandardMaterial({ name: "blinn1" });
  const glass = new THREE.Mesh(glassGeo, glassMat);
  glass.name = "pCube_glass";
  glass.position.set(0.5 / 18, 1.2 / 18, 0);

  const cabGeo = new THREE.BoxGeometry(0.5 / 18, 1.0 / 18, 4.0 / 18);
  cabGeo.deleteAttribute("normal");
  const cabMat = new THREE.MeshStandardMaterial({ name: "lambert3" });
  const cabinet = new THREE.Mesh(cabGeo, cabMat);
  cabinet.name = "pCube_cabinet";
  cabinet.position.set(-0.4 / 18, 0.5 / 18, 0);

  const nonIdxCabGeo = new THREE.BoxGeometry(0.5 / 18, 1.0 / 18, 4.0 / 18).toNonIndexed();
  nonIdxCabGeo.deleteAttribute("normal");
  const nonIdxCabMat = new THREE.MeshStandardMaterial({ name: "lambert4" });
  const nonIdxCabinet = new THREE.Mesh(nonIdxCabGeo, nonIdxCabMat);
  nonIdxCabinet.name = "pCube_cabinet_nonidx";
  nonIdxCabinet.position.set(-0.4 / 18, 0.5 / 18, 0);

  const nonIdxRodGeo = new THREE.BoxGeometry(0.02 / 18, 0.5 / 18, 0.02 / 18).toNonIndexed();
  nonIdxRodGeo.deleteAttribute("normal");
  const nonIdxRodMat = new THREE.MeshStandardMaterial({ name: "lambert5" });
  const nonIdxRod = new THREE.Mesh(nonIdxRodGeo, nonIdxRodMat);
  nonIdxRod.name = "pCube_steel_rod_nonidx";
  nonIdxRod.position.set(0, 1.2 / 18, 0);

  root.add(rod, chairGroup, glass, cabinet, nonIdxCabinet, nonIdxRod);
  for (const g of [rodGeo, seatGeo, glassGeo, cabGeo, nonIdxCabGeo, nonIdxRodGeo]) {
    trackedGeos.push(trackDispose(g));
    disposables.push(g);
  }
  materials.push(rodMat, seatMat, glassMat, cabMat, nonIdxCabMat, nonIdxRodMat);
  return { root, trackedGeos, disposables, materials };
}

describe("Science Lab Set & Lab Glassware", () => {
  afterEach(() => {
    clearMaterialCache();
  });

  test("createLabGlasswareCluster and createBenchGlassware build merged slots and dispose cleanly", () => {
    const cluster = createLabGlasswareCluster();
    const clusterBox = new THREE.Box3().setFromObject(cluster.group);
    const size = clusterBox.getSize(new THREE.Vector3());
    expect(clusterBox.isEmpty()).toBe(false);
    expect(size.x).toBeGreaterThan(0.85);
    expect(size.z).toBeGreaterThan(0.45);
    expect(cluster.group.getObjectByName("Glassware cluster")?.children.length).toBe(5);
    cluster.dispose();

    const bench = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.0, 4.5));
    bench.position.set(-0.2, 0.5, 0);
    const glassware = createBenchGlassware(bench, { bays: 1 });
    expect(glassware.count).toBeGreaterThan(20);
    expect(glassware.group.children.length).toBe(5);
    const glassMesh = glassware.group.getObjectByName("Glassware glass") as THREE.Mesh | undefined;
    expect(glassMesh?.castShadow).toBe(false);
    expect(glassMesh?.renderOrder).toBe(3);
    glassware.dispose();
    bench.geometry.dispose();
    (bench.material as THREE.Material).dispose();
  });

  test("createScienceLabSet builds 3-bay room offline with state, screen, cutaway, and pottedPlants clearance", async () => {
    expect(SCIENCE_LAB_ASSETS.length).toBe(8);
    expect(SCIENCE_LAB_ROOM.height).toBe(2.81);
    expect(SCIENCE_LAB_DOOR.x).toBe(-2.055);
    expect(SCIENCE_LAB_SCREEN.x).toBeCloseTo(-3.26, 4);
    expect(SCIENCE_LAB_LIGHTING_SPEC.agxLook).toBe("punchy");

    const lab = await createScienceLabSet();
    expect(lab.bounds.min.toArray()).toEqual([-3.3, 0, -4.74]);
    expect(lab.bounds.max.x).toBeCloseTo(16.23, 4);
    expect(lab.bounds.max.y).toBe(2.81);
    expect(lab.bounds.max.z).toBe(4.62);
    expect(lab.lamps.length).toBe(18);
    expect(lab.giSpec.probePos?.x).toBe(6.5);
    expect(lab.parts.glassware.children.length).toBe(5);
    expect(lab.parts.plants.children.length).toBe(0);
    expect(lab.lightingPresetIds).toEqual(["scienceLab"]);

    const screenHint = lab.recommendedLights.find((l) => l.name === "ScreenGlow");
    expect(screenHint?.intensity).toBeCloseTo(lab.screenGlow.intensity, 5);

    lab.setState({ lit: 0.5, screen: 2.2, hour: 14.5 });
    expect(lab.lamps[0]!.intensity).toBeCloseTo(5, 5);
    expect(lab.screenGlow.intensity).toBeCloseTo(0.99, 5);

    const tex = new THREE.DataTexture(new Uint8Array([32, 160, 200, 255]), 1, 1);
    tex.needsUpdate = true;
    lab.showScreen(tex);
    const tvMat = lab.tv.screen.material as THREE.MeshPhysicalMaterial;
    expect(tvMat.emissiveMap).toBe(tex);
    expect(tvMat.clearcoat).toBeCloseTo(0.15, 5);

    lab.setCutaway(true);
    expect(lab.parts.ceiling.visible).toBe(false);
    expect(lab.group.getObjectByName("Hallway ceiling")?.visible).toBe(false);
    lab.setCutaway(false);
    expect(lab.parts.ceiling.visible).toBe(true);
    expect(lab.group.getObjectByName("Hallway ceiling")?.visible).toBe(true);

    lab.dispose();
    tex.dispose();

    const lab4 = await createScienceLabSet({ bays: 4, pottedPlants: true, screen: 2.2 });
    expect(lab4.bounds.max.x).toBeCloseTo(-3.3 + 6.51 * 4, 4);
    expect(lab4.lamps.length).toBe(24);
    expect(lab4.giSpec.probePos?.x).toBeCloseTo((-3.3 + (-3.3 + 6.51 * 4)) / 2, 4);
    expect(lab4.anchors.wideCornerCam.pos.x).toBeGreaterThan(20);
    expect(lab4.parts.plants.children.length).toBe(2);
    const p1Box = new THREE.Box3().setFromObject(lab4.parts.plants.children[0]!);
    expect(p1Box.max.x).toBeLessThan(-0.53);
    expect(lab4.recommendedLights.find((l) => l.name === "ScreenGlow")?.intensity).toBeCloseTo(0.99, 5);
    lab4.dispose();
  }, 45000);

  test("dispose() never disposes caller-owned trees, chemLab model geometries, or surfaces", async () => {
    const treeGeo = new THREE.BoxGeometry(0.4, 2.0, 0.4);
    const treeMat = new THREE.MeshStandardMaterial({ color: "#4e6d36" });
    const treeDepth = new THREE.MeshDepthMaterial();
    const sharedTrees: ScienceLabTrees = {
      tall: [[{ geometry: treeGeo, material: treeMat, depth: treeDepth }]],
      red: [[{ geometry: treeGeo, material: treeMat, depth: treeDepth }]],
    };
    const treeTracks = [trackDispose(treeGeo), trackDispose(treeMat), trackDispose(treeDepth)];

    const customPlaster = new THREE.MeshStandardMaterial({ color: "#d5d6cc" });
    const customTiles = new THREE.MeshStandardMaterial({ color: "#d9d6cd" });
    const customOutside = new THREE.MeshStandardMaterial({ color: "#4e5234" });
    const customWood = new THREE.MeshStandardMaterial({ color: "#8a664b" });
    const surfaceTracks = [customPlaster, customTiles, customOutside, customWood].map(trackDispose);

    const fakeLab = makeFakeChemLabModel();

    const lab = await createScienceLabSet({
      bays: 1,
      trees: sharedTrees,
      models: { chemLab: fakeLab.root },
      surfaces: {
        plaster: customPlaster,
        tiles: customTiles,
        outside: customOutside,
        wood: customWood,
      },
    });

    for (const tr of [...treeTracks, ...surfaceTracks, ...fakeLab.trackedGeos]) {
      expect(tr.count).toBe(0);
    }

    lab.dispose();

    for (const tr of [...treeTracks, ...surfaceTracks, ...fakeLab.trackedGeos]) {
      expect(tr.count).toBe(0);
    }

    treeGeo.dispose();
    treeMat.dispose();
    treeDepth.dispose();
    for (const m of [customPlaster, customTiles, customOutside, customWood, ...fakeLab.materials]) m.dispose();
    for (const g of fakeLab.disposables) g.dispose();
  }, 45000);
});
