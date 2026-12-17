import { afterEach, describe, expect, test } from "bun:test";
import * as THREE from "three";

import { disposeSceneResources } from "../../../templates/film/lab/dispose";
import { createSmartphone } from "../src/electronics";
import { createPaddockFence } from "../src/farm/fence";
import { clearMaterialCache, setBundledTextureLoaderForTest } from "../src/materials";
import { clearSharedPropCache, disposeObject3D, isMarkedShared } from "../src/shared";

interface Spies {
  allocatedGeos: Set<THREE.BufferGeometry>;
  disposedGeos: Set<THREE.BufferGeometry>;
  allocatedMats: Set<THREE.Material>;
  disposedMats: Set<THREE.Material>;
  disposedTexs: Set<THREE.Texture>;
}

function withThreeSpies<T>(fn: (s: Spies) => T): T {
  const prevGeoDispose = THREE.BufferGeometry.prototype.dispose;
  const prevGeoSetAttr = THREE.BufferGeometry.prototype.setAttribute;
  const prevGeoClone = THREE.BufferGeometry.prototype.clone;
  const prevMatDispose = THREE.Material.prototype.dispose;
  const prevMatSetValues = THREE.Material.prototype.setValues;
  const prevTexDispose = THREE.Texture.prototype.dispose;

  const allocatedGeos = new Set<THREE.BufferGeometry>();
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const allocatedMats = new Set<THREE.Material>();
  const disposedMats = new Set<THREE.Material>();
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
      disposedTexs,
    });
  } finally {
    THREE.BufferGeometry.prototype.dispose = prevGeoDispose;
    THREE.BufferGeometry.prototype.setAttribute = prevGeoSetAttr;
    THREE.BufferGeometry.prototype.clone = prevGeoClone;
    THREE.Material.prototype.dispose = prevMatDispose;
    THREE.Material.prototype.setValues = prevMatSetValues;
    THREE.Texture.prototype.dispose = prevTexDispose;
  }
}

function undisposed<T extends { userData?: Record<string, unknown> }>(
  allocated: Set<T>,
  disposed: Set<T>,
): T[] {
  return [...allocated].filter((item) => !isMarkedShared(item) && !disposed.has(item));
}

function spriteSingletonGeometry(): THREE.BufferGeometry {
  const probe = new THREE.Sprite();
  const geo = probe.geometry;
  probe.material.dispose();
  return geo;
}

describe("Wave-18 VRAM & lifecycle regression fixes (props & templates)", () => {
  afterEach(() => {
    setBundledTextureLoaderForTest(null);
    clearSharedPropCache();
    clearMaterialCache();
  });

  test("1: createSmartphone and disposeObject3D preserve Sprite._geometry singleton while disposing SpriteMaterial and ownedGeometry", () => {
    const singletonGeo = spriteSingletonGeometry();

    withThreeSpies(({ allocatedGeos, disposedGeos, allocatedMats, disposedMats, disposedTexs }) => {
      const phone = createSmartphone();
      let glintSprite: THREE.Sprite | null = null;
      phone.group.traverse((obj) => {
        if (obj instanceof THREE.Sprite) glintSprite = obj;
      });
      expect(glintSprite).not.toBeNull();
      expect(glintSprite!.userData.borrowedGeometry).toBe(true);
      const glintMat = glintSprite!.material;
      const glintMap = glintMat.map;

      phone.dispose();
      expect(disposedGeos.has(singletonGeo)).toBe(false);
      expect(disposedMats.has(glintMat)).toBe(true);
      if (glintMap) expect(disposedTexs.has(glintMap)).toBe(true);
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const defaultSpriteMat = new THREE.SpriteMaterial({ color: "#ffffff" });
      const defaultSprite = new THREE.Sprite(defaultSpriteMat);
      expect(defaultSprite.geometry).toBe(singletonGeo);
      disposeObject3D(defaultSprite);
      expect(disposedGeos.has(singletonGeo)).toBe(false);
      expect(disposedMats.has(defaultSpriteMat)).toBe(true);

      const customGeo = new THREE.BufferGeometry();
      customGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
      const ownedSpriteMat = new THREE.SpriteMaterial({ color: "#ffcc00" });
      const ownedSprite = new THREE.Sprite(ownedSpriteMat);
      ownedSprite.geometry = customGeo;
      ownedSprite.userData.ownedGeometry = true;
      disposeObject3D(ownedSprite);
      expect(disposedGeos.has(singletonGeo)).toBe(false);
      expect(disposedGeos.has(customGeo)).toBe(true);
      expect(disposedMats.has(ownedSpriteMat)).toBe(true);
    });
  });

  test("2: disposeSceneResources skips Sprite._geometry singleton and borrowedGeometry while disposing owned geometries and materials", () => {
    const singletonGeo = spriteSingletonGeometry();

    withThreeSpies(({ disposedGeos, disposedMats }) => {
      const root = new THREE.Group();

      const defaultSpriteMat = new THREE.SpriteMaterial({ color: "#abcdef" });
      const defaultSprite = new THREE.Sprite(defaultSpriteMat);
      expect(defaultSprite.geometry).toBe(singletonGeo);
      root.add(defaultSprite);

      const ownedGeo = new THREE.BufferGeometry();
      ownedGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
      const ownedSpriteMat = new THREE.SpriteMaterial({ color: "#123456" });
      const ownedSprite = new THREE.Sprite(ownedSpriteMat);
      ownedSprite.geometry = ownedGeo;
      ownedSprite.userData.ownedGeometry = true;
      root.add(ownedSprite);

      const borrowedGeo = new THREE.BoxGeometry(1, 1, 1);
      const borrowedMeshMat = new THREE.MeshStandardMaterial({ color: "#445566" });
      const borrowedMesh = new THREE.Mesh(borrowedGeo, borrowedMeshMat);
      borrowedMesh.userData.borrowedGeometry = true;
      root.add(borrowedMesh);

      const regularGeo = new THREE.BoxGeometry(1, 1, 1);
      const regularMat = new THREE.MeshStandardMaterial({ color: "#778899" });
      const regularMesh = new THREE.Mesh(regularGeo, regularMat);
      root.add(regularMesh);

      disposeSceneResources(root);

      expect(disposedGeos.has(singletonGeo)).toBe(false);
      expect(disposedGeos.has(borrowedGeo)).toBe(false);
      expect(disposedGeos.has(ownedGeo)).toBe(true);
      expect(disposedGeos.has(regularGeo)).toBe(true);
      expect(disposedMats.has(defaultSpriteMat)).toBe(true);
      expect(disposedMats.has(ownedSpriteMat)).toBe(true);
      expect(disposedMats.has(borrowedMeshMat)).toBe(true);
      expect(disposedMats.has(regularMat)).toBe(true);

      borrowedGeo.dispose();
    });
  });

  test("3: createPaddockFence handles skipInside excluding all stations without throwing or leaking material and disposes normal fences", () => {
    withThreeSpies(({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
      const empty = createPaddockFence({
        path: [
          [0, 0],
          [5, 0],
        ],
        skipInside: () => true,
      });
      expect(empty.posts).toHaveLength(0);
      expect(empty.group.children).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);
      empty.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const gateOnly = createPaddockFence({
        path: [
          [0, 0],
          [6, 0],
        ],
        gates: [{ at: [3, 0], width: 2.4 }],
        skipInside: () => true,
      });
      expect(gateOnly.group.children).toHaveLength(1);
      gateOnly.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const active = createPaddockFence({
        path: [
          [0, 0],
          [5, 0],
          [10, 2],
        ],
      });
      expect(active.posts.length).toBeGreaterThan(0);
      expect(active.group.children.length).toBeGreaterThan(0);
      active.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });
});
