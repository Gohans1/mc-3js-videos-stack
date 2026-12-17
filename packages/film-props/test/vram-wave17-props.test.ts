import { afterEach, describe, expect, test } from "bun:test";
import * as THREE from "three";

import { createBunting, createStringLights } from "../src/home";
import { clearMaterialCache, setBundledTextureLoaderForTest } from "../src/materials";
import { createFormTray } from "../src/office";
import { createChainFence } from "../src/outdoor-kit";
import { clearSharedPropCache, disposeObject3D, isMarkedShared } from "../src/shared";
import { createSpeedHump } from "../src/street";
import { createGarbagePoint } from "../src/urban";

interface Spies {
  allocatedGeos: Set<THREE.BufferGeometry>;
  disposedGeos: Set<THREE.BufferGeometry>;
  allocatedMats: Set<THREE.Material>;
  disposedMats: Set<THREE.Material>;
  allocatedTexs: Set<THREE.Texture>;
  disposedTexs: Set<THREE.Texture>;
}

function withThreeSpies<T>(fn: (s: Spies) => T): T {
  const prevGeoDispose = THREE.BufferGeometry.prototype.dispose;
  const prevGeoSetAttr = THREE.BufferGeometry.prototype.setAttribute;
  const prevGeoClone = THREE.BufferGeometry.prototype.clone;
  const prevMatDispose = THREE.Material.prototype.dispose;
  const prevMatSetValues = THREE.Material.prototype.setValues;
  const prevTexDispose = THREE.Texture.prototype.dispose;
  const prevTexClone = THREE.Texture.prototype.clone;

  const allocatedGeos = new Set<THREE.BufferGeometry>();
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const allocatedMats = new Set<THREE.Material>();
  const disposedMats = new Set<THREE.Material>();
  const allocatedTexs = new Set<THREE.Texture>();
  const disposedTexs = new Set<THREE.Texture>();

  THREE.BufferGeometry.prototype.setAttribute = function (name, attr) {
    allocatedGeos.add(this);
    return prevGeoSetAttr.call(this, name, attr);
  };
  THREE.BufferGeometry.prototype.clone = function () {
    const out = prevGeoClone.call(this);
    allocatedGeos.add(out);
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
  THREE.Texture.prototype.clone = function () {
    const out = prevTexClone.call(this);
    allocatedTexs.add(out);
    return out;
  };
  THREE.Texture.prototype.dispose = function () {
    disposedTexs.add(this);
    return prevTexDispose.call(this);
  };

  try {
    return fn({
      allocatedGeos,
      disposedGeos,
      allocatedMats,
      disposedMats,
      allocatedTexs,
      disposedTexs,
    });
  } finally {
    THREE.BufferGeometry.prototype.dispose = prevGeoDispose;
    THREE.BufferGeometry.prototype.setAttribute = prevGeoSetAttr;
    THREE.BufferGeometry.prototype.clone = prevGeoClone;
    THREE.Material.prototype.dispose = prevMatDispose;
    THREE.Material.prototype.setValues = prevMatSetValues;
    THREE.Texture.prototype.dispose = prevTexDispose;
    THREE.Texture.prototype.clone = prevTexClone;
  }
}

function undisposed<T extends { userData?: Record<string, unknown> }>(
  allocated: Set<T>,
  disposed: Set<T>,
): T[] {
  return [...allocated].filter((item) => !isMarkedShared(item) && !disposed.has(item));
}

function collectMeshMaterials(root: THREE.Object3D): Set<THREE.Material> {
  const mats = new Set<THREE.Material>();
  root.traverse((obj) => {
    const withMat = obj as THREE.Object3D & {
      material?: THREE.Material | THREE.Material[];
      customDepthMaterial?: THREE.Material | null;
    };
    if (withMat.material) {
      const list = Array.isArray(withMat.material) ? withMat.material : [withMat.material];
      for (const m of list) mats.add(m);
    }
    if (withMat.customDepthMaterial) mats.add(withMat.customDepthMaterial);
  });
  return mats;
}

describe("Wave-17 VRAM & lifecycle regression fixes (props)", () => {
  afterEach(() => {
    setBundledTextureLoaderForTest(null);
    clearSharedPropCache();
    clearMaterialCache();
  });

  test("1: createChainFence defers concrete material for curb=false / full-span gates and preserves caller concreteMaterial", () => {
    withThreeSpies(({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
      const noCurb = createChainFence({ from: -3, to: 3, curb: false });
      noCurb.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const fullGate = createChainFence({
        from: -2,
        to: 2,
        curb: true,
        gate: { z: 0, width: 4, height: 2.2 },
      });
      fullGate.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const active = createChainFence({ from: -4, to: 4, curb: true });
      const activeMats = collectMeshMaterials(active.group);
      expect(activeMats.size).toBeGreaterThanOrEqual(4);
      active.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const callerMat = new THREE.MeshStandardMaterial({ color: "#777777" });
      const withCaller = createChainFence({ from: -3, to: 3, curb: true, concreteMaterial: callerMat });
      expect(collectMeshMaterials(withCaller.group).has(callerMat)).toBe(true);
      withCaller.dispose();
      expect(disposedMats.has(callerMat)).toBe(false);
      callerMat.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });

  test("2: createFormTray allocates stackMat only when slots === 1", () => {
    withThreeSpies(({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
      const multi = createFormTray({ slots: 3 });
      expect(collectMeshMaterials(multi).size).toBe(4);
      disposeObject3D(multi);
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const single = createFormTray({ slots: 1 });
      expect(collectMeshMaterials(single).size).toBe(3);
      disposeObject3D(single);
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });

  test("3: createStringLights lazily allocates wire and bulb resources on first emitted geometry", () => {
    withThreeSpies(({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
      const empty = createStringLights([]);
      expect(empty.children).toHaveLength(0);
      disposeObject3D(empty);
      expect(allocatedGeos.size).toBe(0);
      expect(allocatedMats.size).toBe(0);

      const degen = createStringLights([[new THREE.Vector3(0, 2, 0), new THREE.Vector3(0, 2, 0)]]);
      expect(degen.children).toHaveLength(0);
      disposeObject3D(degen);
      expect(allocatedGeos.size).toBe(0);
      expect(allocatedMats.size).toBe(0);

      const wireOnly = createStringLights(
        [[new THREE.Vector3(0, 2, 0), new THREE.Vector3(0.5, 2, 0)]],
        { step: 0.55 },
      );
      expect(wireOnly.children).toHaveLength(2);
      expect(collectMeshMaterials(wireOnly).size).toBe(1);
      disposeObject3D(wireOnly);
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const active = createStringLights([[new THREE.Vector3(0, 2, 0), new THREE.Vector3(3, 2, 0)]]);
      expect(collectMeshMaterials(active).size).toBe(3);
      disposeObject3D(active);
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });

  test("4: createBunting lazily allocates flag geometry, cord material, and per-color fabric materials", () => {
    withThreeSpies(({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
      const onePt = createBunting([new THREE.Vector3(0, 2, 0)]);
      expect(onePt.children).toHaveLength(0);
      disposeObject3D(onePt);
      expect(allocatedGeos.size).toBe(0);
      expect(allocatedMats.size).toBe(0);

      const degen = createBunting([new THREE.Vector3(0, 2, 0), new THREE.Vector3(0, 2, 0)]);
      expect(degen.children).toHaveLength(0);
      disposeObject3D(degen);
      expect(allocatedGeos.size).toBe(0);
      expect(allocatedMats.size).toBe(0);

      const shortRun = createBunting(
        [new THREE.Vector3(0, 2, 0), new THREE.Vector3(0.5, 2, 0)],
        { step: 0.35, colors: ["#283a5c", "#7c2a2c", "#b88f32", "#465842"] },
      );
      expect(shortRun.children).toHaveLength(2);
      expect(collectMeshMaterials(shortRun).size).toBe(2);
      disposeObject3D(shortRun);
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const fullRun = createBunting([new THREE.Vector3(0, 2, 0), new THREE.Vector3(3, 2, 0)]);
      expect(collectMeshMaterials(fullRun).size).toBe(5);
      disposeObject3D(fullRun);
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });

  test("5: createGarbagePoint slices bag palette to count when bagCount <= 2", () => {
    withThreeSpies(({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
      const twoBags = createGarbagePoint({ bagCount: 2 });
      expect(collectMeshMaterials(twoBags.group).size).toBe(3);
      twoBags.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const clamped = createGarbagePoint({ bagCount: 1 });
      expect(collectMeshMaterials(clamped.group).size).toBe(3);
      clamped.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const fiveBags = createGarbagePoint({ bagCount: 5 });
      expect(collectMeshMaterials(fiveBags.group).size).toBe(4);
      fiveBags.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });

  test("6: createSpeedHump defers studMat when height <= 0.021 and disposes studs when active", () => {
    withThreeSpies(({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
      const low = createSpeedHump({ height: 0.021 });
      expect(low.group.children).toHaveLength(1);
      expect(collectMeshMaterials(low.group).size).toBe(1);
      disposeObject3D(low.group);
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const active = createSpeedHump({ height: 0.09 });
      expect(active.group.children.length).toBeGreaterThan(1);
      expect(collectMeshMaterials(active.group).size).toBe(2);
      disposeObject3D(active.group);
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });
});
