import { afterEach, describe, expect, test } from "bun:test";
import { clearAssetCaches } from "film-stage/assets";
import * as THREE from "three";

import { createCupNoodle } from "../src/food";
import { createCookware } from "../src/hardware";
import { createPottedPlant, createTrashPile } from "../src/home";
import { clearMaterialCache, setBundledTextureLoaderForTest } from "../src/materials";
import { createReceptionCounter, createUmbrellaStand } from "../src/office";
import { createScienceLabSet } from "../src/sets/science-lab";
import { clearSharedPropCache, disposeObject3D, isMarkedShared } from "../src/shared";
import { createShopfront } from "../src/urban";

interface LifecycleSpies {
  allocatedGeos: Set<THREE.BufferGeometry>;
  disposedGeos: Set<THREE.BufferGeometry>;
  allocatedMats: Set<THREE.Material>;
  disposedMats: Set<THREE.Material>;
  disposedTexs: Set<THREE.Texture>;
}

async function withThreeLifecycleSpies<T>(
  fn: (spies: LifecycleSpies) => Promise<T> | T,
): Promise<T> {
  const prevGeoDispose = THREE.BufferGeometry.prototype.dispose;
  const prevGeoSetAttr = THREE.BufferGeometry.prototype.setAttribute;
  const prevGeoClone = THREE.BufferGeometry.prototype.clone;
  const prevGeoToNonIndexed = THREE.BufferGeometry.prototype.toNonIndexed;
  const prevMatDispose = THREE.Material.prototype.dispose;
  const prevMatSetValues = THREE.Material.prototype.setValues;
  const prevTexDispose = THREE.Texture.prototype.dispose;

  const allocatedGeos = new Set<THREE.BufferGeometry>();
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const allocatedMats = new Set<THREE.Material>();
  const disposedMats = new Set<THREE.Material>();
  const disposedTexs = new Set<THREE.Texture>();

  THREE.BufferGeometry.prototype.setAttribute = function (name, attribute) {
    allocatedGeos.add(this);
    return prevGeoSetAttr.call(this, name, attribute);
  };
  THREE.BufferGeometry.prototype.clone = function () {
    const out = prevGeoClone.call(this);
    allocatedGeos.add(out);
    return out;
  };
  THREE.BufferGeometry.prototype.toNonIndexed = function () {
    const out = prevGeoToNonIndexed.call(this);
    if (out !== this) allocatedGeos.add(out);
    return out;
  };
  THREE.BufferGeometry.prototype.dispose = function () {
    disposedGeos.add(this);
    return prevGeoDispose.call(this);
  };
  THREE.Material.prototype.setValues = function (values) {
    allocatedMats.add(this);
    return prevMatSetValues.call(this, values);
  };
  THREE.Material.prototype.dispose = function () {
    disposedMats.add(this);
    return prevMatDispose.call(this);
  };
  THREE.Texture.prototype.dispose = function () {
    disposedTexs.add(this);
    return prevTexDispose.call(this);
  };

  try {
    return await fn({
      allocatedGeos,
      disposedGeos,
      allocatedMats,
      disposedMats,
      disposedTexs,
    });
  } finally {
    THREE.BufferGeometry.prototype.dispose = prevGeoDispose;
    THREE.BufferGeometry.prototype.setAttribute = prevGeoSetAttr;
    THREE.BufferGeometry.prototype.clone = prevGeoClone;
    THREE.BufferGeometry.prototype.toNonIndexed = prevGeoToNonIndexed;
    THREE.Material.prototype.dispose = prevMatDispose;
    THREE.Material.prototype.setValues = prevMatSetValues;
    THREE.Texture.prototype.dispose = prevTexDispose;
  }
}

function undisposedNonShared<T extends { userData?: Record<string, unknown> }>(
  allocated: Set<T>,
  disposed: Set<T>,
): T[] {
  return [...allocated].filter((item) => !isMarkedShared(item) && !disposed.has(item));
}

describe("Wave-14 props & sets VRAM regression fixes", () => {
  afterEach(() => {
    setBundledTextureLoaderForTest(null);
    clearSharedPropCache();
    clearMaterialCache();
    clearAssetCaches();
  });

  test("createScienceLabSet progressive abort at shell and casework leaves 0 undisposed geometries", async () => {
    for (const abortStage of ["shell", "casework"] as const) {
      await withThreeLifecycleSpies(async ({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
        const ac = new AbortController();
        let caught: unknown;
        try {
          await createScienceLabSet({
            bays: 1,
            areaLights: false,
            exterior: false,
            pottedPlants: false,
            progressive: {
              signal: ac.signal,
              onStageReady: (_root, stage) => {
                if (stage === abortStage) ac.abort();
              },
            },
          });
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(Error);
        expect((caught as Error).name).toBe("AbortError");
        expect(allocatedGeos.size).toBeGreaterThan(0);
        expect(undisposedNonShared(allocatedGeos, disposedGeos)).toHaveLength(0);
        expect(undisposedNonShared(allocatedMats, disposedMats)).toHaveLength(0);
      });
    }
  }, 30000);

  test("createPottedPlant default compact and styled variants leave 0 undisposed materials", async () => {
    await withThreeLifecycleSpies(({ allocatedMats, disposedMats }) => {
      const compact = createPottedPlant();
      expect(allocatedMats.size).toBe(3);
      disposeObject3D(compact);
      expect(undisposedNonShared(allocatedMats, disposedMats)).toHaveLength(0);
    });

    await withThreeLifecycleSpies(({ allocatedMats, disposedMats }) => {
      const ficus = createPottedPlant({ style: "ficus" });
      expect(allocatedMats.size).toBe(4);
      disposeObject3D(ficus);
      expect(undisposedNonShared(allocatedMats, disposedMats)).toHaveLength(0);
    });

    await withThreeLifecycleSpies(({ allocatedMats, disposedMats }) => {
      const monstera = createPottedPlant({ style: "monstera" });
      expect(allocatedMats.size).toBe(4);
      disposeObject3D(monstera);
      expect(undisposedNonShared(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });

  test("createShopfront() and createShopfront({ length: 6 }) leave 0 undisposed materials", async () => {
    await withThreeLifecycleSpies(({ allocatedMats, disposedMats, disposedTexs }) => {
      const front = createShopfront();
      expect(allocatedMats.size).toBeGreaterThanOrEqual(9);
      const ownedTexs = new Set<THREE.Texture>();
      for (const mat of allocatedMats) {
        const std = mat as THREE.MeshStandardMaterial;
        if (std.map?.userData?.owned === true) ownedTexs.add(std.map);
        if (std.emissiveMap?.userData?.owned === true) ownedTexs.add(std.emissiveMap);
      }
      front.dispose();
      expect(undisposedNonShared(allocatedMats, disposedMats)).toHaveLength(0);
      for (const tex of ownedTexs) expect(disposedTexs.has(tex)).toBe(true);
    });

    await withThreeLifecycleSpies(({ allocatedMats, disposedMats, disposedTexs }) => {
      const shortFront = createShopfront({ length: 6, seed: 3 });
      expect(allocatedMats.size).toBeGreaterThanOrEqual(9);
      const ownedTexs = new Set<THREE.Texture>();
      for (const mat of allocatedMats) {
        const std = mat as THREE.MeshStandardMaterial;
        if (std.map?.userData?.owned === true) ownedTexs.add(std.map);
        if (std.emissiveMap?.userData?.owned === true) ownedTexs.add(std.emissiveMap);
      }
      shortFront.dispose();
      expect(undisposedNonShared(allocatedMats, disposedMats)).toHaveLength(0);
      for (const tex of ownedTexs) expect(disposedTexs.has(tex)).toBe(true);
    });
  });

  test("createCookware conditional lid/valves options leave 0 undisposed materials", async () => {
    await withThreeLifecycleSpies(({ allocatedMats, disposedMats }) => {
      const noLid = createCookware({ lid: false });
      expect(allocatedMats.size).toBe(3);
      disposeObject3D(noLid.group);
      expect(undisposedNonShared(allocatedMats, disposedMats)).toHaveLength(0);
    });

    await withThreeLifecycleSpies(({ allocatedMats, disposedMats }) => {
      const noValves = createCookware({ lid: true, valves: false });
      expect(allocatedMats.size).toBe(6);
      disposeObject3D(noValves.group);
      expect(undisposedNonShared(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });

  test("createReceptionCounter conditional bays/dividers options leave 0 undisposed materials", async () => {
    await withThreeLifecycleSpies(({ allocatedMats, disposedMats }) => {
      const singleBay = createReceptionCounter({ bays: 1 });
      expect(allocatedMats.size).toBe(4);
      singleBay.dispose();
      expect(undisposedNonShared(allocatedMats, disposedMats)).toHaveLength(0);
    });

    await withThreeLifecycleSpies(({ allocatedMats, disposedMats }) => {
      const noDividers = createReceptionCounter({ bays: 3, dividers: false });
      expect(allocatedMats.size).toBe(4);
      noDividers.dispose();
      expect(undisposedNonShared(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });

  test("createUmbrellaStand, createTrashPile, and createCupNoodle conditional options leave 0 undisposed materials", async () => {
    await withThreeLifecycleSpies(({ allocatedMats, disposedMats }) => {
      const stand = createUmbrellaStand({ umbrellas: 0 });
      expect(allocatedMats.size).toBe(2);
      disposeObject3D(stand);
      expect(undisposedNonShared(allocatedMats, disposedMats)).toHaveLength(0);
    });

    await withThreeLifecycleSpies(({ allocatedMats, disposedMats }) => {
      const trashOne = createTrashPile({ count: 1 });
      expect(allocatedMats.size).toBe(2);
      disposeObject3D(trashOne);
      expect(undisposedNonShared(allocatedMats, disposedMats)).toHaveLength(0);
    });

    await withThreeLifecycleSpies(({ allocatedMats, disposedMats }) => {
      const trashZero = createTrashPile({ count: 0 });
      expect(allocatedMats.size).toBe(2);
      disposeObject3D(trashZero);
      expect(undisposedNonShared(allocatedMats, disposedMats)).toHaveLength(0);
    });

    await withThreeLifecycleSpies(({ allocatedMats, disposedMats }) => {
      const noodle = createCupNoodle({ sticks: false });
      expect(allocatedMats.size).toBe(4);
      noodle.dispose();
      expect(undisposedNonShared(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });
});
