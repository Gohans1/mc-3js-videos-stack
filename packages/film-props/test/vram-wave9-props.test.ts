import { afterEach, describe, expect, test } from "bun:test";
import { clearAssetCaches } from "film-stage/assets";
import * as THREE from "three";

import { createCementBag } from "../src/construction";
import {
  clearMaterialCache,
  pbrFabric,
  pbrWood,
  setBundledTextureLoaderForTest,
} from "../src/materials";
import { createCampfire } from "../src/outdoor-kit";
import { createForestClearingSet, createLivingRoomHomeSet, createSavannaEnclosureSet, createSavannaPlainsSet } from "../src/sets";
import { collectOwnedMaterialTextures, disposeObject3D } from "../src/shared";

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

function findBurningLogMaterial(root: THREE.Object3D): THREE.MeshStandardMaterial {
  let found: THREE.MeshStandardMaterial | null = null;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !Array.isArray(obj.material) && obj.material.name === "Burning log") {
      found = obj.material as THREE.MeshStandardMaterial;
    }
  });
  if (!found) throw new Error("Burning log material not found");
  return found;
}

function findCementBagMaterial(root: THREE.Object3D): THREE.MeshStandardMaterial {
  let found: THREE.MeshStandardMaterial | null = null;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !Array.isArray(obj.material)) {
      found = obj.material as THREE.MeshStandardMaterial;
    }
  });
  if (!found) throw new Error("Cement bag material not found");
  return found;
}

async function withMockedSurfaceServer(
  run: (ctx: {
    baseTextures: Map<string, { tex: THREE.Texture; disposed: { count: number } }>;
    clonedTextures: Array<{ url: string; tex: THREE.Texture; disposed: { count: number } }>;
  }) => Promise<void>,
): Promise<void> {
  clearAssetCaches();
  const prevFetch = globalThis.fetch;
  const prevLoadAsync = THREE.TextureLoader.prototype.loadAsync;
  const prevClone = THREE.Texture.prototype.clone;

  const baseTextures = new Map<string, { tex: THREE.Texture; disposed: { count: number } }>();
  const clonedTextures: Array<{ url: string; tex: THREE.Texture; disposed: { count: number } }> = [];
  const texUrlByTex = new WeakMap<THREE.Texture, string>();

  THREE.TextureLoader.prototype.loadAsync = async function (url: string) {
    let entry = baseTextures.get(url);
    if (!entry) {
      const tex = new THREE.DataTexture(new Uint8Array([160, 140, 120, 255]), 1, 1, THREE.RGBAFormat);
      tex.needsUpdate = true;
      texUrlByTex.set(tex, url);
      entry = { tex, disposed: trackDispose(tex) };
      baseTextures.set(url, entry);
    }
    return entry.tex;
  };

  THREE.Texture.prototype.clone = function () {
    const cloned = prevClone.call(this);
    const url = texUrlByTex.get(this);
    if (url) {
      clonedTextures.push({ url, tex: cloned, disposed: trackDispose(cloned) });
    }
    return cloned;
  };

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith("/surface.json")) {
      return new Response(
        JSON.stringify({
          map: "diff.jpg",
          normalMap: "nor.jpg",
          roughnessMap: "rough.jpg",
          aoMap: "ao.jpg",
          tile: [1, 1],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  try {
    await run({ baseTextures, clonedTextures });
  } finally {
    THREE.TextureLoader.prototype.loadAsync = prevLoadAsync;
    THREE.Texture.prototype.clone = prevClone;
    globalThis.fetch = prevFetch;
    clearAssetCaches();
  }
}

describe("Wave-9 film-props VRAM & UAF fixes", () => {
  afterEach(() => {
    setBundledTextureLoaderForTest(null);
    clearMaterialCache();
    clearAssetCaches();
  });

  test("Bug 1: createBurningLogMaterial registers fallback texture users for both owned and borrowed pbrWood", async () => {
    let releaseLoad!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });
    setBundledTextureLoaderForTest(async () => {
      await gate;
      const tex = new THREE.DataTexture(new Uint8Array([140, 140, 140, 255]), 1, 1);
      tex.needsUpdate = true;
      return tex;
    });

    const ownedFire = createCampfire({ seed: 14 });
    const borrowedBark = pbrWood({ color: "#5e4634", roughness: 0.9, resolution: 128, seed: 22 });
    const borrowedFire = createCampfire({ seed: 15, barkMaterial: borrowedBark });

    const ownedLogMat = findBurningLogMaterial(ownedFire.group);
    const borrowedLogMat = findBurningLogMaterial(borrowedFire.group);

    expect(ownedLogMat.map).toBeInstanceOf(THREE.CanvasTexture);
    expect(borrowedLogMat.map).toBeInstanceOf(THREE.CanvasTexture);

    const trackers = [
      trackDispose(ownedLogMat.map!),
      trackDispose(ownedLogMat.roughnessMap!),
      trackDispose(ownedLogMat.bumpMap!),
      trackDispose(borrowedLogMat.map!),
      trackDispose(borrowedLogMat.roughnessMap!),
      trackDispose(borrowedLogMat.bumpMap!),
    ];

    releaseLoad();
    for (let i = 0; i < 10; i++) await Promise.resolve();

    for (const rec of trackers) {
      expect(rec.count).toBe(0);
    }

    ownedFire.dispose();
    borrowedFire.dispose();
    borrowedBark.dispose();
  });

  test("Bug 2: createCementBag keeps fallback bumpMap/roughnessMap alive across flushPendingUpgrades and forwards normalMap when bundled", async () => {
    let releaseLoad!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });
    setBundledTextureLoaderForTest(async () => {
      await gate;
      const tex = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
      tex.needsUpdate = true;
      return tex;
    });

    const bagGroup = createCementBag({ seed: 7 });
    const bagMat = findCementBagMaterial(bagGroup);
    expect(bagMat.bumpMap).toBeInstanceOf(THREE.CanvasTexture);
    expect(bagMat.roughnessMap).toBeInstanceOf(THREE.CanvasTexture);

    const bumpTracker = trackDispose(bagMat.bumpMap!);
    const roughTracker = trackDispose(bagMat.roughnessMap!);

    releaseLoad();
    for (let i = 0; i < 10; i++) await Promise.resolve();

    expect(bumpTracker.count).toBe(0);
    expect(roughTracker.count).toBe(0);
    disposeObject3D(bagGroup);

    const warm = pbrFabric({ resolution: 64 });
    for (let i = 0; i < 6; i++) await Promise.resolve();
    warm.dispose();

    const bundledBag = createCementBag({ seed: 9 });
    const bundledMat = findCementBagMaterial(bundledBag);
    expect(bundledMat.normalMap).not.toBeNull();
    expect(bundledMat.bumpMap).toBeNull();
    expect(bundledMat.roughnessMap).toBeNull();
    expect(bundledMat.roughness).toBeCloseTo(0.88, 5);
    disposeObject3D(bundledBag);
  });

  test("Bug 3: living-room-home disposes all cloned loadSurface textures including nulled plasterLoaded.map and sidingLoaded.map while sparing cached bases", async () => {
    await withMockedSurfaceServer(async ({ baseTextures, clonedTextures }) => {
      const set = await createLivingRoomHomeSet({
        assetsBase: "https://example.invalid/assets",
        exterior: false,
      });

      const surfaceClones = clonedTextures.filter((c) => !c.url.includes("Fabric032_NormalGL") && !c.url.includes("keeper-photo"));
      expect(surfaceClones.length).toBeGreaterThanOrEqual(32);

      const plasterBaseClones = clonedTextures.filter((c) => c.url.includes("painted_plaster_wall/diff.jpg"));
      const sidingBaseClones = clonedTextures.filter((c) => c.url.includes("weathered_planks/diff.jpg"));
      expect(plasterBaseClones.length).toBe(1);
      expect(sidingBaseClones.length).toBe(1);

      set.dispose();

      for (const entry of clonedTextures) {
        expect(entry.disposed.count).toBe(1);
      }
      for (const base of baseTextures.values()) {
        expect(base.disposed.count).toBe(0);
      }
    });
  }, 20000);

  test("Bug 3: forest-clearing, savanna-enclosure, and savanna-plains dispose all cloned loadSurface textures while sparing caller/shared/cached bases", async () => {
    await withMockedSurfaceServer(async ({ baseTextures, clonedTextures }) => {
      const soil = makeSolidLayerTextures(120, 100, 80);
      const cover = makeSolidLayerTextures(110, 120, 70);
      const sharedCallerTex = new THREE.DataTexture(new Uint8Array([200, 180, 160, 255]), 1, 1);
      sharedCallerTex.userData = { shared: true };
      const sharedCallerMat = new THREE.MeshStandardMaterial({ map: sharedCallerTex });
      const callerTexTracked = trackDispose(sharedCallerTex);
      const callerMatTracked = trackDispose(sharedCallerMat);

      const clearing = await createForestClearingSet({
        assetsBase: "https://example.invalid/assets",
        camp: false,
        ufo: false,
        ground: { soil: { tile: 2.5, textures: soil }, cover: { tile: 2.5, textures: cover } },
      });
      const enclosure = await createSavannaEnclosureSet({
        assetsBase: "https://example.invalid/assets",
        hose: false,
        steak: false,
        surfaces: { concrete: sharedCallerMat },
        ground: { soil: { tile: 2.5, textures: soil }, cover: { tile: 2.5, textures: cover } },
      });
      const plains = await createSavannaPlainsSet({
        assetsBase: "https://example.invalid/assets",
        dust: false,
        ground: { soil: { tile: 2.5, textures: soil }, cover: { tile: 2.5, textures: cover } },
      });

      expect(clonedTextures.length).toBeGreaterThanOrEqual(18);

      clearing.dispose();
      enclosure.dispose();
      plains.dispose();

      for (const entry of clonedTextures) {
        expect(entry.disposed.count).toBe(1);
      }
      for (const base of baseTextures.values()) {
        expect(base.disposed.count).toBe(0);
      }
      expect(callerTexTracked.count).toBe(0);
      expect(callerMatTracked.count).toBe(0);

      sharedCallerMat.dispose();
      sharedCallerTex.dispose();
      for (const t of [soil.diffuse, soil.normal, soil.arm, cover.diffuse, cover.normal, cover.arm]) {
        t.dispose();
      }
    });
  }, 20000);

  test("Bug 3: collectOwnedMaterialTextures collects unshared cloned textures across all PBR slots while sparing shared, persistent, and cached fallback textures", () => {
    const ownedMap = new THREE.DataTexture(new Uint8Array([1, 2, 3, 255]), 1, 1);
    const ownedEmissive = new THREE.DataTexture(new Uint8Array([4, 5, 6, 255]), 1, 1);
    const sharedNormal = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    sharedNormal.userData = { shared: true };
    const persistentRough = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
    persistentRough.userData = { isPersistent: true };
    const rt = new THREE.WebGLRenderTarget(2, 2);

    const fallbackWood = pbrWood({ resolution: 64, seed: 3 });
    const mat = new THREE.MeshStandardMaterial({
      map: ownedMap,
      emissiveMap: ownedEmissive,
      normalMap: sharedNormal,
      roughnessMap: persistentRough,
      aoMap: rt.texture,
      bumpMap: fallbackWood.bumpMap,
    });

    const collected: THREE.Texture[] = [];
    collectOwnedMaterialTextures(mat, collected);

    expect(collected).toEqual([ownedMap, ownedEmissive]);

    mat.dispose();
    fallbackWood.dispose();
    ownedMap.dispose();
    ownedEmissive.dispose();
    sharedNormal.dispose();
    persistentRough.dispose();
    rt.dispose();
  });
});
