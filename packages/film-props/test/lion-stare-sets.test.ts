import { afterEach, describe, expect, test } from "bun:test";
import { growAcaciaSpecies } from "film-stage/nature";
import * as THREE from "three";

import { clearMaterialCache } from "../src/materials";
import {
  clearingGroundHeight,
  createFarmSet,
  createForestClearingSet,
  createLivingRoomHomeSet,
  createSavannaEnclosureSet,
  createSavannaPlainsSet,
  enclosureGroundHeight,
  FOREST_CLEARING_ASSETS,
  LIVING_ROOM_HOME_ASSETS,
  SAVANNA_ENCLOSURE_ASSETS,
  SAVANNA_PLAINS_ASSETS,
  savannaGroundHeight,
} from "../src/sets";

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

function trackDispose(res: THREE.EventDispatcher<{ dispose: unknown }>): { count: number } {
  const rec = { count: 0 };
  res.addEventListener("dispose", () => {
    rec.count += 1;
  });
  return rec;
}

describe("Lion's Stare 4 complete world sets", () => {
  afterEach(() => {
    clearMaterialCache();
  });

  test("savanna-enclosure builds offline with procedural fallbacks, controls, and clean disposal", async () => {
    expect(SAVANNA_ENCLOSURE_ASSETS.length).toBeGreaterThanOrEqual(8);
    expect(enclosureGroundHeight(-3.3, 0)).toBeLessThan(0.1);
    expect(enclosureGroundHeight(280, 280)).toBeGreaterThan(1.0);

    const set = await createSavannaEnclosureSet({ waterJet: true });
    expect(Object.keys(set.anchors)).toEqual(["lionRest", "keeperGate", "bucket", "steak", "hoseNozzle", "boulders"]);
    expect(Object.keys(set.parts)).toEqual([
      "ground",
      "fence",
      "grass",
      "trees",
      "boulders",
      "bucket",
      "bin",
      "hose",
      "waterJet",
      "steak",
    ]);
    expect(set.recommendedLights.length).toBeGreaterThanOrEqual(2);
    expect(set.lightingPresetIds).toEqual(["enclosure", "enclosureHarsh"]);
    expect(set.parts.fence.position.x).toBe(0);
    expect(set.parts.trees.children.length).toBeGreaterThan(0);

    set.setDamp(0.85);
    set.setDrought(0.3);
    set.setWind(1.6);
    set.setShadowBounds(-2, 1, 10);
    set.setGateOpen(1.4);
    set.tread([[0, 0, 0.8, 0.6]]);
    set.update(1.5);
    expect(set.ground.uniforms.uDamp!.value).toBeCloseTo(0.85, 5);
    expect(set.ground.uniforms.uDrought!.value).toBeCloseTo(0.3, 5);
    set.dispose();
  }, 45000);

  test("savanna-enclosure & savanna-plains support 5 shared acacias without crashing or disposing caller species", async () => {
    const sharedAcacias = [21, 48, 77, 132, 205].map((seed) => growAcaciaSpecies({ seed }));
    const geoTracked = sharedAcacias.map((sp) => trackDispose(sp[0]![0]!.geometry));
    const matTracked = sharedAcacias.map((sp) => trackDispose(sp.leaf.material));
    const depthTracked = sharedAcacias.map((sp) => trackDispose(sp.leaf.depth));

    const enclosure = await createSavannaEnclosureSet({
      acacias: sharedAcacias,
      hose: false,
      steak: false,
      waterJet: true,
    });
    const plains = await createSavannaPlainsSet({ acacias: sharedAcacias });

    expect(enclosure.parts.trees.children.length).toBeGreaterThan(0);
    expect(plains.parts.trees.children.length).toBeGreaterThan(0);
    plains.tread([[1, 2, 0.7, 0.5]]);
    enclosure.update(0.5);
    plains.update(0.5);

    enclosure.dispose();
    plains.dispose();
    for (const rec of [...geoTracked, ...matTracked, ...depthTracked]) {
      expect(rec.count).toBe(0);
    }
    for (const sp of sharedAcacias) sp.dispose();
  }, 45000);

  test("savanna-enclosure accepts custom models and surfaces without disposing caller resources", async () => {
    const customMat = new THREE.MeshStandardMaterial({ color: "#807c74" });
    const matTracked = trackDispose(customMat);
    const soilTex = makeSolidLayerTextures(150, 95, 70);
    const soilTracked = trackDispose(soilTex.diffuse);
    const customBucket = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.35, 12), customMat);

    const set = await createSavannaEnclosureSet({
      hose: false,
      steak: false,
      models: { bucket: customBucket },
      surfaces: { concrete: customMat },
      ground: { soil: { tile: 2.4, textures: soilTex } },
    });

    expect(set.hose).toBeNull();
    expect(set.steakHandle).toBeNull();
    expect(set.parts.bucket.children.length).toBeGreaterThan(0);

    set.dispose();
    expect(matTracked.count).toBe(0);
    expect(soilTracked.count).toBe(0);
    customMat.dispose();
    customBucket.geometry.dispose();
    soilTex.diffuse.dispose();
    soilTex.normal.dispose();
    soilTex.arm.dispose();
  }, 45000);

  test("savanna-plains builds rolling terrain, 3-LOD golden grass, acacias, dust, and controls", async () => {
    expect(SAVANNA_PLAINS_ASSETS.length).toBeGreaterThanOrEqual(4);
    expect(Math.abs(savannaGroundHeight(0, 0))).toBeLessThan(0.1);
    expect(savannaGroundHeight(520, -520)).toBeGreaterThan(10);

    const set = await createSavannaPlainsSet({ dust: true, drought: 0.25, wind: 1.4 });
    expect(Object.keys(set.anchors)).toEqual([
      "rivalsCenter",
      "lionFight",
      "rivalFight",
      "huntStart",
      "herdSpot",
      "woodlandEdge",
    ]);
    expect(Object.keys(set.parts)).toEqual(["ground", "grass", "trees", "hunt", "dust"]);
    expect(set.recommendedLights.length).toBeGreaterThanOrEqual(2);
    expect(set.lightingPresetIds).toEqual(["savanna", "savannaHunt"]);
    expect(set.dust).not.toBeNull();
    expect(set.parts.hunt.visible).toBe(true);

    set.setDrought(0.75);
    set.setWind(2.1);
    set.setShadowBounds(-8.2, 0, 10.5);
    set.update(0.6);
    expect(set.ground.uniforms.uDrought!.value).toBeCloseTo(0.75, 5);
    set.dispose();
  }, 45000);

  test("living-room-home builds interior, exterior window neighborhood, giSpec, lamps, and roller blinds", async () => {
    expect(LIVING_ROOM_HOME_ASSETS.length).toBeGreaterThanOrEqual(15);

    const customOak = new THREE.MeshStandardMaterial({ color: "#caa880" });
    const oakTracked = trackDispose(customOak);

    const set = await createLivingRoomHomeSet({
      surfaces: { oak: customOak },
    });

    expect(Object.keys(set.anchors)).toEqual([
      "sofaSeat",
      "dogSpot",
      "windowLounge",
      "windowView",
      "coffeeTable",
      "diningTable",
      "roomCenter",
    ]);
    expect(Object.keys(set.parts)).toEqual([
      "exterior",
      "window",
      "blinds",
      "lamps",
      "furniture",
      "walls",
      "ceiling",
      "floor",
      "hearts",
    ]);
    expect(set.parts.exterior.visible).toBe(true);
    expect(set.exterior).not.toBeNull();
    expect(set.exterior!.neighbour).not.toBeNull();
    expect(set.giSpec.probePos!.x).toBeCloseTo(0.1, 5);
    expect(set.giSpec.probePos!.y).toBeCloseTo(1.25, 5);
    expect(set.giSpec.probePos!.z).toBeCloseTo(1.3, 5);
    expect(set.recommendedLights.length).toBeGreaterThanOrEqual(3);
    expect(set.lightingPresetIds).toEqual(["homeEvening"]);

    set.lamps({ table: 1.5, floor: 1.1, ceiling: 0.4, fill: 12 });
    expect(set.tableLamp.light!.intensity).toBeCloseTo(3.2 * 1.5, 5);
    expect(set.floorLamp.light!.intensity).toBeCloseTo(3.4 * 1.1, 5);
    expect(set.overheadLight.intensity).toBeCloseTo(9 * 0.4, 5);
    expect(set.frontFillLight.intensity).toBeCloseTo(12, 5);

    set.setRollerBlinds(false);
    set.setRollerBlinds(0.75, 2);
    set.update(32.9);
    expect(set.hearts!.group.visible).toBe(true);

    set.group.updateMatrixWorld(true);
    const rug = set.parts.furniture.getObjectByName("DiamondRug")!;
    const rugBox = new THREE.Box3().setFromObject(rug);
    expect(rugBox.min.y).toBeCloseTo(0, 4);

    const coffeeTable = set.parts.furniture.getObjectByName("CoffeeTable")!;
    const coffeeTop = coffeeTable.children[0]!;
    const topBox = new THREE.Box3().setFromObject(coffeeTop);
    expect(topBox.max.y - coffeeTable.position.y).toBeCloseTo(0.437, 3);

    set.dispose();
    expect(oakTracked.count).toBe(0);
    customOak.dispose();
  }, 45000);

  test("living-room-home preserves native scale & transforms on loaded books and loungeChair", async () => {
    const chairMat = new THREE.MeshStandardMaterial({ color: "#6a4e32" });
    const loungeChair = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.17, 0.8), chairMat);
    const books = new THREE.Group();
    const book1 = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.24, 0.03), chairMat);
    book1.name = "book1";
    books.add(book1);

    const set = await createLivingRoomHomeSet({
      exterior: false,
      models: { loungeChair, books },
    });

    const placedChair = set.parts.furniture.getObjectByName("LoungeChair")!;
    placedChair.updateMatrixWorld(true);
    const chairBox = new THREE.Box3().setFromObject(placedChair);
    expect(chairBox.max.y - chairBox.min.y).toBeCloseTo(1.17, 3);

    const placedBooks = set.parts.furniture.getObjectByName("BookcaseBooks0")!;
    expect(placedBooks.position.x).toBeCloseTo(-3.21, 3);
    expect(placedBooks.position.z).toBeCloseTo(-1.0 + 1.5 * ((2.64 - 0.024) / 4) + 0.28, 3);

    set.dispose();
    chairMat.dispose();
    loungeChair.geometry.dispose();
    book1.geometry.dispose();
  }, 45000);

  test("forest-clearing builds uneven clearing, spruces, boulders, toggleable camp, and disposes cleanly", async () => {
    expect(FOREST_CLEARING_ASSETS.length).toBeGreaterThanOrEqual(8);
    expect(Math.abs(clearingGroundHeight(0, 0))).toBeLessThan(0.05);
    expect(clearingGroundHeight(45, -45)).toBeGreaterThan(2.0);

    const customBark = new THREE.MeshStandardMaterial({ color: "#5e4634" });
    const barkTracked = trackDispose(customBark);

    const set = await createForestClearingSet({
      surfaces: { bark: customBark },
    });

    expect(Object.keys(set.anchors)).toEqual(["wolves", "campfire", "caveman", "gatherer", "huts"]);
    expect(Object.keys(set.parts)).toEqual(["camp", "ground", "grass", "spruces", "boulders", "logs"]);
    expect(set.recommendedLights.length).toBeGreaterThanOrEqual(3);
    expect(set.lightingPresetIds).toEqual(["wolfClearing", "prehistoricCamp"]);
    expect(set.parts.camp.visible).toBe(true);
    expect(set.fire).not.toBeNull();
    expect(set.parts.spruces.children.length).toBeGreaterThan(0);

    set.setCampVisible(false);
    expect(set.parts.camp.visible).toBe(false);
    set.setCampVisible(true);
    expect(set.parts.camp.visible).toBe(true);

    set.setShadowBounds(0, 0.8, 6.5);
    set.update(1.2);
    set.dispose();
    expect(barkTracked.count).toBe(0);
    customBark.dispose();

    const noCampSet = await createForestClearingSet({ camp: false });
    expect(noCampSet.fire).toBeNull();
    expect(noCampSet.parts.camp.children).toHaveLength(0);
    expect(noCampSet.parts.logs.children).toHaveLength(0);
    noCampSet.dispose();
  }, 45000);

  test("forest-clearing preserves scanned boulder PBR maps on pebbles and native boulder scales", async () => {
    const tex = new THREE.DataTexture(new Uint8Array([200, 190, 180, 255]), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    const texTracked = trackDispose(tex);
    const scannedBoulderMat = new THREE.MeshStandardMaterial({ color: "#ffffff", map: tex });
    const matTracked = trackDispose(scannedBoulderMat);
    const boulderModel = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.9, 1.0), scannedBoulderMat);

    const set = await createForestClearingSet({
      camp: true,
      models: { boulder: boulderModel },
    });

    const heroRock = set.parts.boulders.getObjectByName("ClearingRock0")!;
    heroRock.updateMatrixWorld(true);
    const rockBox = new THREE.Box3().setFromObject(heroRock);
    expect(rockBox.max.y - rockBox.min.y).toBeCloseTo(1.9 * 1.5, 3);

    const pebble = set.parts.boulders.getObjectByName("ClearingPebbleTemplate")!;
    let pebbleMeshMat: THREE.MeshStandardMaterial | null = null;
    pebble.traverse((o) => {
      if (o instanceof THREE.Mesh && !pebbleMeshMat) {
        pebbleMeshMat = o.material as THREE.MeshStandardMaterial;
      }
    });
    expect(pebbleMeshMat!.map).toBe(tex);
    expect(pebbleMeshMat!.color.getHexString()).toBe("77726b");

    set.dispose();
    expect(matTracked.count).toBe(0);
    expect(texTracked.count).toBe(0);
    scannedBoulderMat.dispose();
    tex.dispose();
    boulderModel.geometry.dispose();
  }, 45000);

  test("all 4 sets construct offline with zero fetch calls and accept custom loaded assets", async () => {
    let fetchCalls = 0;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (() => {
      fetchCalls += 1;
      throw new Error("unexpected network fetch in offline set test");
    }) as unknown as typeof fetch;

    try {
      const soilTex = makeSolidLayerTextures(140, 100, 75);
      const coverTex = makeSolidLayerTextures(120, 130, 70);
      const barkMat = new THREE.MeshStandardMaterial({ color: "#5e4634" });
      const sofaMesh = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.8, 0.85), new THREE.MeshStandardMaterial({ color: "#888888" }));

      const enclosure = await createSavannaEnclosureSet();
      const plains = await createSavannaPlainsSet({
        surfaces: { bark: barkMat },
        ground: { soil: { tile: 2.4, textures: soilTex }, cover: { tile: 2.2, textures: coverTex } },
      });
      const home = await createLivingRoomHomeSet({
        exterior: false,
        models: { sofa: sofaMesh },
      });
      const clearing = await createForestClearingSet({ camp: true });

      expect(fetchCalls).toBe(0);
      expect(enclosure.parts.fence.children.length).toBeGreaterThan(0);
      expect(home.parts.exterior.children).toHaveLength(0);
      expect(home.parts.furniture.getObjectByName("Sofa")).toBeDefined();
      expect(clearing.parts.camp.children.length).toBeGreaterThan(0);

      enclosure.dispose();
      plains.dispose();
      home.dispose();
      clearing.dispose();
      barkMat.dispose();
      sofaMesh.geometry.dispose();
      (sofaMesh.material as THREE.Material).dispose();
      soilTex.diffuse.dispose();
      soilTex.normal.dispose();
      soilTex.arm.dispose();
      coverTex.diffuse.dispose();
      coverTex.normal.dispose();
      coverTex.arm.dispose();
    } finally {
      globalThis.fetch = prevFetch;
    }
  }, 45000);

  test("progressive streaming emits early stages with framingBounds and aborts cleanly without GPU leaks", async () => {
    const stages: string[] = [];
    let firstRoot: THREE.Group | null = null;
    const plains = await createSavannaPlainsSet({
      progressive: {
        onStageReady: (root, label) => {
          stages.push(label);
          if (!firstRoot) {
            firstRoot = root;
            expect(root.userData.framingBounds).toBeInstanceOf(THREE.Box3);
            expect((root.userData.framingBounds as THREE.Box3).isEmpty()).toBe(false);
            expect(root.children.length).toBeGreaterThan(0);
          }
        },
        yieldFrame: () => Promise.resolve(),
      },
    });
    expect(stages[0]).toBe("ground");
    expect(stages).toContain("grass");
    expect(stages).toContain("trees");
    expect(firstRoot).toBe(plains.group);
    plains.dispose();

    const parent = new THREE.Group();
    const ac = new AbortController();
    let mountedRoot: THREE.Group | null = null;
    let groundGeoDisposed = 0;
    await expect(
      createFarmSet({
        sheepCount: 4,
        crops: false,
        progressive: {
          signal: ac.signal,
          onStageReady: (root, label) => {
            if (label === "structures") {
              mountedRoot = root;
              parent.add(root);
              root.traverse((obj) => {
                if (obj instanceof THREE.Mesh && obj.geometry) {
                  obj.geometry.addEventListener("dispose", () => {
                    groundGeoDisposed += 1;
                  });
                }
              });
              ac.abort();
            }
          },
          yieldFrame: () => Promise.resolve(),
        },
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(mountedRoot).not.toBeNull();
    expect(parent.children).toHaveLength(0);
    expect(groundGeoDisposed).toBeGreaterThan(0);

    const homeAc = new AbortController();
    const origDispose = THREE.Material.prototype.dispose;
    let disposedMaterials = 0;
    THREE.Material.prototype.dispose = function (this: THREE.Material) {
      disposedMaterials += 1;
      origDispose.call(this);
    };
    try {
      await expect(
        createLivingRoomHomeSet({
          progressive: {
            signal: homeAc.signal,
            onStageReady: (_root, label) => {
              if (label === "shell") {
                homeAc.abort();
              }
            },
            yieldFrame: () => Promise.resolve(),
          },
        }),
      ).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      THREE.Material.prototype.dispose = origDispose;
    }
    expect(disposedMaterials).toBeGreaterThanOrEqual(6);
  }, 45000);
});
