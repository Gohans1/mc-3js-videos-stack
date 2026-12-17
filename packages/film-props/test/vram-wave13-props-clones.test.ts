import { afterEach, describe, expect, test } from "bun:test";
import { clearAssetCaches } from "film-stage/assets";
import * as THREE from "three";

import { applyTealVelvet, createDiamondRug, createRollerBlinds } from "../src/home";
import { clearMaterialCache, preloadPropTextures, setBundledTextureLoaderForTest } from "../src/materials";
import { createCampfire, createChainFence, createRawSteak } from "../src/outdoor-kit";
import { clearSharedPropCache, cloneBorrowedMaterial, disposeObject3D } from "../src/shared";
import { createUrbanRoad } from "../src/street";

interface DisposeSpies {
  disposedGeos: Set<THREE.BufferGeometry>;
  disposedMats: Set<THREE.Material>;
  disposedTexs: Set<THREE.Texture>;
}

async function withThreeDisposeSpies<T>(fn: (spies: DisposeSpies) => Promise<T> | T): Promise<T> {
  const prevGeoDispose = THREE.BufferGeometry.prototype.dispose;
  const prevMatDispose = THREE.Material.prototype.dispose;
  const prevTexDispose = THREE.Texture.prototype.dispose;

  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  const disposedTexs = new Set<THREE.Texture>();

  THREE.BufferGeometry.prototype.dispose = function () {
    disposedGeos.add(this);
    return prevGeoDispose.call(this);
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
    return await fn({ disposedGeos, disposedMats, disposedTexs });
  } finally {
    THREE.BufferGeometry.prototype.dispose = prevGeoDispose;
    THREE.Material.prototype.dispose = prevMatDispose;
    THREE.Texture.prototype.dispose = prevTexDispose;
  }
}

describe("Wave-13 props & clone-flag regression fixes", () => {
  afterEach(() => {
    setBundledTextureLoaderForTest(null);
    clearSharedPropCache();
    clearMaterialCache();
    clearAssetCaches();
  });

  test("createRollerBlinds disposes generated slubMap without disposing caller fabricMaterial owned textures", async () => {
    await withThreeDisposeSpies(({ disposedMats, disposedTexs }) => {
      const makeOwnedTex = () => {
        const t = new THREE.DataTexture(new Uint8Array([120, 120, 120, 255]), 1, 1, THREE.RGBAFormat);
        t.userData.owned = true;
        t.needsUpdate = true;
        return t;
      };
      const origMap = makeOwnedTex();
      const origNormal = makeOwnedTex();
      const origRoughness = makeOwnedTex();
      const origAo = makeOwnedTex();
      const fabricMaterial = new THREE.MeshStandardMaterial({
        map: origMap,
        normalMap: origNormal,
        roughnessMap: origRoughness,
        aoMap: origAo,
      });

      const blinds = createRollerBlinds({ resolution: 64, fabricMaterial, seed: 7 });
      const slubMap = blinds.material.map!;
      expect(slubMap).not.toBe(origMap);
      expect(blinds.material.userData.clonedFromBorrowed).toBe(true);

      blinds.dispose();

      expect(disposedTexs.has(slubMap)).toBe(true);
      expect(disposedMats.has(blinds.material)).toBe(true);
      expect(disposedMats.has(fabricMaterial)).toBe(false);
      expect(disposedTexs.has(origMap)).toBe(false);
      expect(disposedTexs.has(origNormal)).toBe(false);
      expect(disposedTexs.has(origRoughness)).toBe(false);
      expect(disposedTexs.has(origAo)).toBe(false);

      origMap.dispose();
      origNormal.dispose();
      origRoughness.dispose();
      origAo.dispose();
      fabricMaterial.dispose();
    });
  });

  test("clone helpers strip isPersistent and borrowed so cloned resources dispose cleanly", async () => {
    await withThreeDisposeSpies(async ({ disposedGeos, disposedMats, disposedTexs }) => {
      const srcMat = new THREE.MeshStandardMaterial({ color: "#808080" });
      srcMat.userData = { shared: true, cached: true, isPersistent: true, tag: "keep" };
      const clonedMat = cloneBorrowedMaterial(srcMat);
      expect(clonedMat.userData.shared).toBeUndefined();
      expect(clonedMat.userData.cached).toBeUndefined();
      expect(clonedMat.userData.isPersistent).toBeUndefined();
      expect(clonedMat.userData.clonedFromBorrowed).toBe(true);
      expect(clonedMat.userData.tag).toBe("keep");
      const mGroup = new THREE.Group();
      mGroup.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), clonedMat));
      disposeObject3D(mGroup);
      expect(disposedMats.has(clonedMat)).toBe(true);
      expect(disposedMats.has(srcMat)).toBe(false);

      srcMat.userData = { shared: true, cached: true, isPersistent: true };
      const blinds = createRollerBlinds({ resolution: 64, fabricMaterial: srcMat });
      expect(blinds.material.userData.isPersistent).toBeUndefined();
      blinds.dispose();
      expect(disposedMats.has(blinds.material)).toBe(true);

      const sofa = new THREE.Group();
      const sofaGeo = new THREE.BoxGeometry(1, 0.5, 0.8);
      const sofaMat = new THREE.MeshStandardMaterial({ name: "Upholstery", color: "#444" });
      sofaMat.userData = { shared: true, cached: true, isPersistent: true, borrowed: true };
      sofa.add(new THREE.Mesh(sofaGeo, sofaMat));
      const velvetMats = applyTealVelvet(sofa);
      const velvetMat = velvetMats[0]!;
      expect(velvetMat.userData.isPersistent).toBeUndefined();
      expect(velvetMat.userData.borrowed).toBeUndefined();
      disposeObject3D(sofa);
      expect(disposedMats.has(velvetMat)).toBe(true);
      sofaGeo.dispose();
      sofaMat.dispose();

      const weaveNormal = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
      weaveNormal.userData = { shared: true, cached: true, isPersistent: true };
      weaveNormal.needsUpdate = true;
      const rug = createDiamondRug({ width: 1.5, depth: 1.0, resolution: 128, weaveNormalMap: weaveNormal });
      const rugMesh = rug.group.children.find(
        (c): c is THREE.Mesh => c instanceof THREE.Mesh && (c.material as THREE.Material).name === "WoolRug",
      )!;
      const rugMat = rugMesh.material as THREE.MeshStandardMaterial;
      expect(rugMat.normalMap).not.toBe(weaveNormal);
      expect(rugMat.normalMap!.userData.isPersistent).toBeUndefined();
      const clonedNormal = rugMat.normalMap!;
      rug.dispose();
      expect(disposedTexs.has(clonedNormal)).toBe(true);
      expect(disposedTexs.has(weaveNormal)).toBe(false);
      weaveNormal.dispose();

      const persistentPavers = new THREE.DataTexture(new Uint8Array([110, 110, 110, 255]), 1, 1, THREE.RGBAFormat);
      persistentPavers.userData = { isPersistent: true };
      persistentPavers.needsUpdate = true;
      setBundledTextureLoaderForTest(async (name) => {
        if (name === "sidewalk_pavers") return persistentPavers;
        const tex = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat);
        tex.needsUpdate = true;
        return tex;
      });
      await preloadPropTextures();
      const road = createUrbanRoad({ length: 12, crosswalk: false });
      let paverMap: THREE.Texture | null = null;
      road.group.traverse((o) => {
        if (o instanceof THREE.Mesh && !Array.isArray(o.material) && o.material.name === "SidewalkPavers") {
          paverMap = (o.material as THREE.MeshStandardMaterial).map;
        }
      });
      expect(paverMap).not.toBeNull();
      expect(paverMap!).not.toBe(persistentPavers);
      expect(paverMap!.userData.isPersistent).toBeUndefined();
      road.dispose();
      expect(disposedTexs.has(paverMap!)).toBe(true);
      expect(disposedTexs.has(persistentPavers)).toBe(false);
      setBundledTextureLoaderForTest(null);
      clearMaterialCache();
      persistentPavers.dispose();

      const steelMat = new THREE.MeshStandardMaterial({ color: "#888" });
      steelMat.userData = { shared: true, cached: true, isPersistent: true };
      const fence = createChainFence({ from: 0, to: 2, metalMaterial: steelMat });
      const linkMesh = fence.group.children.find(
        (c): c is THREE.Mesh => c instanceof THREE.Mesh && !Array.isArray(c.material) && c.material.name === "Chain link",
      )!;
      const linkMat = linkMesh.material as THREE.Material;
      expect(linkMat.userData.isPersistent).toBeUndefined();
      disposeObject3D(fence.group);
      expect(disposedMats.has(linkMat)).toBe(true);
      steelMat.dispose();

      const barkMat = new THREE.MeshStandardMaterial({ color: "#543" });
      barkMat.userData = { shared: true, cached: true, isPersistent: true };
      const fire = createCampfire({ barkMaterial: barkMat, stoneCount: 2, castShadow: false });
      const logMesh = fire.group.children.find(
        (c): c is THREE.Mesh => c instanceof THREE.Mesh && !Array.isArray(c.material) && c.material.name === "Burning log",
      )!;
      const burningMat = logMesh.material as THREE.Material;
      expect(burningMat.userData.isPersistent).toBeUndefined();
      fire.dispose();
      expect(disposedMats.has(burningMat)).toBe(true);
      expect(disposedMats.has(barkMat)).toBe(false);
      barkMat.dispose();

      const srcSteakGeo = new THREE.BoxGeometry(0.18, 0.03, 0.12);
      srcSteakGeo.userData = { shared: true, cached: true, isPersistent: true };
      const srcSteakMat = new THREE.MeshStandardMaterial({ color: "#944" });
      srcSteakMat.userData = { shared: true, cached: true, isPersistent: true };
      const srcSteakModel = new THREE.Group();
      srcSteakModel.add(new THREE.Mesh(srcSteakGeo, srcSteakMat));
      const steak = createRawSteak({ model: srcSteakModel });
      const steakMesh = steak.each[0]!.children[0] as THREE.Mesh;
      expect(steakMesh.geometry.userData.isPersistent).toBeUndefined();
      expect((steakMesh.material as THREE.Material).userData.isPersistent).toBeUndefined();
      steak.dispose();
      expect(disposedGeos.has(steakMesh.geometry)).toBe(true);
      expect(disposedMats.has(steakMesh.material as THREE.Material)).toBe(true);
      expect(disposedGeos.has(srcSteakGeo)).toBe(false);
      expect(disposedMats.has(srcSteakMat)).toBe(false);
      srcSteakGeo.dispose();
      srcSteakMat.dispose();

      srcMat.dispose();
    });
  });
});
