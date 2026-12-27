import { afterEach, describe, expect, test } from "bun:test";
import * as THREE from "three";

import { createHayFeeder, createPaddockFence, createSheepFlock } from "../src/farm";
import { createBuffetPan } from "../src/food";
import { createThreadedFasteners } from "../src/hardware";
import { clearMaterialCache } from "../src/materials";
import { clearDoorFallCache, computeDoorFall, createWoodenPier, getDoorFallCacheSize } from "../src/outdoor-kit";
import { clearSharedPropCache } from "../src/shared";
import {
  createColonialBarracks,
  createModularBuilding,
  createPhotoFacadeBuilding,
  createRoofKit,
} from "../src/urban";

function collectGroupResources(root: THREE.Object3D): {
  geos: Set<THREE.BufferGeometry>;
  mats: Set<THREE.Material>;
} {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  root.traverse((obj) => {
    const withGeo = obj as THREE.Object3D & { geometry?: THREE.BufferGeometry };
    if (withGeo.geometry) geos.add(withGeo.geometry);
    const withMat = obj as THREE.Object3D & {
      material?: THREE.Material | THREE.Material[];
      customDepthMaterial?: THREE.Material | null;
      customDistanceMaterial?: THREE.Material | null;
    };
    const addMat = (m: THREE.Material | null | undefined) => {
      if (m) mats.add(m);
    };
    if (Array.isArray(withMat.material)) {
      for (const m of withMat.material) addMat(m);
    } else {
      addMat(withMat.material);
    }
    addMat(withMat.customDepthMaterial);
    addMat(withMat.customDistanceMaterial);
  });
  return { geos, mats };
}

function withGeometryLifecycleSpies<T>(
  run: (ctx: {
    disposedGeos: Set<THREE.BufferGeometry>;
    disposedMats: Set<THREE.Material>;
    derivedGeos: Set<THREE.BufferGeometry>;
    allocatedMats: Set<THREE.Material>;
  }) => T,
): T {
  const prevGeoDispose = THREE.BufferGeometry.prototype.dispose;
  const prevMatDispose = THREE.Material.prototype.dispose;
  const prevToNonIndexed = THREE.BufferGeometry.prototype.toNonIndexed;
  const prevClone = THREE.BufferGeometry.prototype.clone;
  const prevSetValues = THREE.Material.prototype.setValues;

  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  const derivedGeos = new Set<THREE.BufferGeometry>();
  const allocatedMats = new Set<THREE.Material>();

  THREE.BufferGeometry.prototype.dispose = function () {
    disposedGeos.add(this);
    return prevGeoDispose.call(this);
  };
  THREE.Material.prototype.dispose = function () {
    disposedMats.add(this);
    return prevMatDispose.call(this);
  };
  THREE.BufferGeometry.prototype.toNonIndexed = function () {
    const out = prevToNonIndexed.call(this);
    if (out !== this) derivedGeos.add(out);
    return out;
  };
  THREE.BufferGeometry.prototype.clone = function () {
    const out = prevClone.call(this);
    derivedGeos.add(out);
    return out;
  };
  THREE.Material.prototype.setValues = function (values: THREE.MaterialParameters) {
    allocatedMats.add(this);
    return prevSetValues.call(this, values);
  };

  try {
    return run({ disposedGeos, disposedMats, derivedGeos, allocatedMats });
  } finally {
    THREE.BufferGeometry.prototype.dispose = prevGeoDispose;
    THREE.Material.prototype.dispose = prevMatDispose;
    THREE.BufferGeometry.prototype.toNonIndexed = prevToNonIndexed;
    THREE.BufferGeometry.prototype.clone = prevClone;
    THREE.Material.prototype.setValues = prevSetValues;
  }
}

describe("Wave-12 VRAM & disposal regression fixes", () => {
  afterEach(() => {
    clearSharedPropCache();
    clearMaterialCache();
  });

  test("urban.ts disposes MeshBatch/PaneCollector/buildTiledFacadeGeometry intermediates and avoids unattached materials", () => {
    withGeometryLifecycleSpies(({ disposedGeos, disposedMats, derivedGeos, allocatedMats }) => {
      const building = createModularBuilding({
        width: 12,
        depth: 8,
        floors: 3,
        bays: 3,
        flankWindows: [1, 1],
        roofKind: "hip",
        shops: ["shutter", "awning", "arch"],
        window: { trim: "arch" },
        balcony: "bars",
        laundryChance: 1,
        seed: 7,
      });
      const roof = createRoofKit({ kind: "parapet", hvacCount: 0, seed: 2 });
      const barracks = createColonialBarracks({ length: 16, depth: 8, storeys: 2, bays: 4 });
      const facade = createPhotoFacadeBuilding({ floors: 8, roofKit: false });
      const noPaneBuilding = createModularBuilding({
        width: 8,
        depth: 6,
        floors: 1,
        bays: 2,
        shops: ["bricked"],
        balcony: undefined,
        flankWindows: [0, 0],
        roofKind: "parapet",
        seed: 9,
      });

      const handles = [building, roof, barracks, facade, noPaneBuilding];
      const retainedGeos = new Set<THREE.BufferGeometry>();
      const retainedMats = new Set<THREE.Material>();
      for (const h of handles) {
        const res = collectGroupResources(h.group);
        for (const g of res.geos) retainedGeos.add(g);
        for (const m of res.mats) retainedMats.add(m);
      }

      for (const d of derivedGeos) {
        if (!retainedGeos.has(d)) expect(disposedGeos.has(d)).toBe(true);
      }
      for (const g of retainedGeos) expect(disposedGeos.has(g)).toBe(false);
      expect(disposedGeos.size).toBeGreaterThan(200);
      expect(allocatedMats.size).toBe(retainedMats.size);
      expect(noPaneBuilding.group.getObjectByName("ModularBuilding-Glass")).toBeUndefined();

      for (const h of handles) h.dispose();

      for (const g of retainedGeos) expect(disposedGeos.has(g)).toBe(true);
      for (const m of retainedMats) expect(disposedMats.has(m)).toBe(true);
    });
  });

  test("createWoodenPier disposes timber/dark intermediates and skips darkTimber/ironMat when hasRoof=false", () => {
    withGeometryLifecycleSpies(({ disposedGeos, disposedMats, derivedGeos, allocatedMats }) => {
      const openPier = createWoodenPier({ hasRoof: false, seed: 3 });
      const openRes = collectGroupResources(openPier.group);
      expect(allocatedMats.size).toBe(openRes.mats.size);
      expect(openRes.mats.size).toBe(2);
      for (const d of derivedGeos) {
        if (!openRes.geos.has(d)) expect(disposedGeos.has(d)).toBe(true);
      }

      const openBuiltCount = disposedGeos.size;
      expect(openBuiltCount).toBeGreaterThan(15);

      const roofedPier = createWoodenPier({ hasRoof: true, seed: 4 });
      const roofRes = collectGroupResources(roofedPier.group);
      expect(roofRes.mats.size).toBe(4);
      for (const d of derivedGeos) {
        if (!openRes.geos.has(d) && !roofRes.geos.has(d)) expect(disposedGeos.has(d)).toBe(true);
      }
      expect(disposedGeos.size).toBeGreaterThan(openBuiltCount + 30);

      openPier.dispose();
      roofedPier.dispose();
      for (const g of [...openRes.geos, ...roofRes.geos]) expect(disposedGeos.has(g)).toBe(true);
      for (const m of [...openRes.mats, ...roofRes.mats]) expect(disposedMats.has(m)).toBe(true);
    });
  });

  test("createThreadedFasteners and createBuffetPan dispose all merge intermediates before handle.dispose()", () => {
    withGeometryLifecycleSpies(({ disposedGeos, disposedMats, derivedGeos }) => {
      const fasteners = createThreadedFasteners({ count: 20, seed: 5 });
      const fastRes = collectGroupResources(fasteners.group);
      expect(derivedGeos.size).toBeGreaterThanOrEqual(7);
      for (const d of derivedGeos) {
        if (!fastRes.geos.has(d)) expect(disposedGeos.has(d)).toBe(true);
      }
      for (const g of fastRes.geos) expect(disposedGeos.has(g)).toBe(false);

      const prePanCount = disposedGeos.size;
      const pan = createBuffetPan({ width: 0.32, depth: 0.5 });
      const panRes = collectGroupResources(pan.group);
      expect(disposedGeos.size - prePanCount).toBeGreaterThanOrEqual(9);
      for (const g of panRes.geos) expect(disposedGeos.has(g)).toBe(false);

      fasteners.dispose();
      pan.dispose();
      for (const g of [...fastRes.geos, ...panRes.geos]) expect(disposedGeos.has(g)).toBe(true);
      for (const m of [...fastRes.mats, ...panRes.mats]) expect(disposedMats.has(m)).toBe(true);
    });
  });

  test("farm/{fence,feeder,sheep} dispose all intermediate and indexed geometries", () => {
    withGeometryLifecycleSpies(({ disposedGeos, disposedMats, derivedGeos }) => {
      const fence = createPaddockFence({
        path: [
          [0, 0],
          [5, 0],
          [5, 5],
        ],
        gates: [{ at: [2.5, 0], width: 2.2 }],
      });
      const feeder = createHayFeeder();
      const sheep = createSheepFlock({
        spots: [
          { x: 0, z: 0, yaw: 0, pose: "graze" },
          { x: 1, z: 1, yaw: 0.5, pose: "alert" },
        ],
      });

      const retainedGeos = new Set<THREE.BufferGeometry>();
      const retainedMats = new Set<THREE.Material>();
      for (const h of [fence, feeder, sheep]) {
        const res = collectGroupResources(h.group);
        for (const g of res.geos) retainedGeos.add(g);
        for (const m of res.mats) retainedMats.add(m);
      }

      for (const d of derivedGeos) {
        if (!retainedGeos.has(d)) expect(disposedGeos.has(d)).toBe(true);
      }
      for (const g of retainedGeos) expect(disposedGeos.has(g)).toBe(false);
      expect(disposedGeos.size).toBeGreaterThan(50);

      fence.dispose();
      feeder.dispose();
      sheep.dispose();

      for (const g of retainedGeos) expect(disposedGeos.has(g)).toBe(true);
      for (const m of retainedMats) expect(disposedMats.has(m)).toBe(true);
    });
  });

  test("doorFallCache enforces bounded 64-entry LRU cap and clears via clearSharedPropCache", () => {
    clearDoorFallCache();
    expect(getDoorFallCacheSize()).toBe(0);

    for (let i = 0; i < 64; i++) {
      const res = computeDoorFall({ doorHeight: 1.5 + i * 0.01, t: 0.2 });
      expect(res.angle).toBeGreaterThan(0);
    }
    expect(getDoorFallCacheSize()).toBe(64);

    computeDoorFall({ doorHeight: 1.5, t: 0.2 });
    expect(getDoorFallCacheSize()).toBe(64);

    for (let i = 64; i < 80; i++) {
      computeDoorFall({ doorHeight: 1.5 + i * 0.01, t: 0.2 });
    }
    expect(getDoorFallCacheSize()).toBe(64);

    clearSharedPropCache();
    expect(getDoorFallCacheSize()).toBe(0);
  });
});
