import { afterEach, describe, expect, test } from "bun:test";
import { clearAssetCaches } from "film-stage/assets";
import * as THREE from "three";

import { createTreeBelt, growTreeVariants } from "../src/farm/trees";
import { applyTealVelvet, createRollerBlinds } from "../src/home";
import {
  clearMaterialCache,
  pbrConcrete,
  pbrFabric,
  pbrLeather,
  pbrMetal,
  pbrPlaster,
  pbrWood,
  setBundledTextureLoaderForTest,
} from "../src/materials";
import { createChainFence, createHideHut } from "../src/outdoor-kit";
import { createFarmSet, createForestClearingSet, createSavannaEnclosureSet, createSavannaPlainsSet } from "../src/sets";
import { cloneBorrowedMaterial, disposeObject3D, markBorrowedSubtree } from "../src/shared";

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

function makeSimpleTree(name: string, color: string): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.15, 0.25, 4, 6),
    new THREE.MeshStandardMaterial({ name: "bark", color: "#5e4634" }),
  );
  trunk.position.y = 2;
  const leaves = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.5, 1),
    new THREE.MeshStandardMaterial({ name: "leaves", color, alphaTest: 0.4, side: THREE.DoubleSide }),
  );
  leaves.position.y = 4.2;
  group.add(trunk, leaves);
  return group;
}

async function withMockedFailingGroundServer(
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
    if (url.includes("fail-ground")) {
      throw new Error("Simulated ground texture failure");
    }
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

describe("Wave-10 film-props VRAM, UAF & partial-failure fixes", () => {
  afterEach(() => {
    setBundledTextureLoaderForTest(null);
    clearMaterialCache();
    clearAssetCaches();
  });

  test("Bug 1a: cloneBorrowedMaterial and direct clones of pending pbr* materials keep fallback textures alive across flushPendingUpgrades", async () => {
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

    const wood = pbrWood({ resolution: 64, seed: 1 });
    const plaster = pbrPlaster({ resolution: 64, seed: 2 });
    const leather = pbrLeather({ resolution: 64, seed: 3 });
    const concrete = pbrConcrete({ resolution: 64, seed: 4 });
    const metal = pbrMetal({ resolution: 64, seed: 5 });

    const woodClone = cloneBorrowedMaterial(wood);
    const plasterClone = cloneBorrowedMaterial(plaster);
    const concreteClone = cloneBorrowedMaterial(concrete);
    const hut = createHideHut({ leatherMaterial: leather, seed: 6 });
    const fence = createChainFence({ from: 0, to: 3, concreteMaterial: concrete, seed: 7 });

    const linkMat = fence.group.children
      .filter((c): c is THREE.Mesh => c instanceof THREE.Mesh && !Array.isArray(c.material) && c.material.name === "Chain link")
      .map((c) => c.material as THREE.MeshStandardMaterial)[0];
    const hideMat = hut.group.children
      .filter((c): c is THREE.Mesh => c instanceof THREE.Mesh && !Array.isArray(c.material) && c.material.name === "StitchedHides")
      .map((c) => c.material as THREE.MeshStandardMaterial)[0];

    expect(linkMat).toBeDefined();
    expect(hideMat).toBeDefined();

    const trackers = [
      trackDispose(woodClone.map!),
      trackDispose(woodClone.roughnessMap!),
      trackDispose(plasterClone.map!),
      trackDispose(plasterClone.bumpMap!),
      trackDispose(concreteClone.map!),
      trackDispose(hideMat!.map!),
      trackDispose(hideMat!.bumpMap!),
    ];

    releaseLoad();
    for (let i = 0; i < 10; i++) await Promise.resolve();

    for (const rec of trackers) {
      expect(rec.count).toBe(0);
    }

    woodClone.dispose();
    plasterClone.dispose();
    concreteClone.dispose();
    hut.dispose();
    disposeObject3D(fence.group);
    wood.dispose();
    plaster.dispose();
    leather.dispose();
    concrete.dispose();
    metal.dispose();
  });

  test("Bug 1b: createRollerBlinds preserves slubMap across flushPendingUpgrades and protects cloned fabricMaterial fallback maps", async () => {
    let releaseLoad!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });
    setBundledTextureLoaderForTest(async () => {
      await gate;
      const tex = new THREE.DataTexture(new Uint8Array([180, 175, 165, 255]), 1, 1);
      tex.needsUpdate = true;
      return tex;
    });

    const blindsDefault = createRollerBlinds({ resolution: 64, seed: 404 });
    const initialMap = blindsDefault.material.map;
    expect(initialMap).toBeInstanceOf(THREE.CanvasTexture);
    expect(blindsDefault.material.emissiveMap).toBe(initialMap);
    const defaultMapDispose = trackDispose(initialMap!);

    const borrowedFabric = pbrFabric({ resolution: 64, seed: 88 });
    const blindsBorrowed = createRollerBlinds({
      resolution: 64,
      fabricMaterial: borrowedFabric,
      seed: 405,
    });
    const borrowedRoughDispose = trackDispose(blindsBorrowed.material.roughnessMap!);
    const borrowedBumpDispose = trackDispose(blindsBorrowed.material.bumpMap!);

    releaseLoad();
    for (let i = 0; i < 10; i++) await Promise.resolve();

    expect(blindsDefault.material.map).toBe(initialMap);
    expect(blindsDefault.material.emissiveMap).toBe(initialMap);
    expect(defaultMapDispose.count).toBe(0);
    expect(borrowedRoughDispose.count).toBe(0);
    expect(borrowedBumpDispose.count).toBe(0);

    blindsDefault.dispose();
    expect(defaultMapDispose.count).toBe(1);
    blindsBorrowed.dispose();
    borrowedFabric.dispose();
  });

  test("Bug 2: createTreeBelt skips unused variants and createFarmSet disposes grown prototypes while keeping live textures", async () => {
    const v0 = makeSimpleTree("Tree0", "#3a6b2c");
    const v1 = makeSimpleTree("Tree1", "#4a7b3c");
    const v2 = makeSimpleTree("Tree2", "#5a8b4c");
    const belt = createTreeBelt({
      variants: [v0, v1, v2],
      spots: [{ x: 1, z: 2, height: 8, kind: 0 }],
    });
    const names = belt.group.children.map((c) => c.name);
    expect(names.every((n) => n.startsWith("Tree0_"))).toBe(true);
    expect(belt.foliage).toHaveLength(2);
    belt.dispose();
    disposeObject3D(v0);
    disposeObject3D(v1);
    disposeObject3D(v2);

    const soil = makeSolidLayerTextures(120, 100, 80);
    const cover = makeSolidLayerTextures(110, 120, 70);
    const prevMatDispose = THREE.Material.prototype.dispose;
    const prevGeoDispose = THREE.BufferGeometry.prototype.dispose;
    let matDisposalsDuringBuild = 0;
    let geoDisposalsDuringBuild = 0;
    THREE.Material.prototype.dispose = function () {
      matDisposalsDuringBuild += 1;
      return prevMatDispose.call(this);
    };
    THREE.BufferGeometry.prototype.dispose = function () {
      geoDisposalsDuringBuild += 1;
      return prevGeoDispose.call(this);
    };

    let farm: Awaited<ReturnType<typeof createFarmSet>> | null = null;
    try {
      farm = await createFarmSet({
        grass: false,
        crops: false,
        road: false,
        sheepCount: 0,
        ground: { soil: { tile: 2, textures: soil }, cover: { tile: 2, textures: cover } },
      });
      expect(matDisposalsDuringBuild).toBeGreaterThanOrEqual(8);
      expect(geoDisposalsDuringBuild).toBeGreaterThanOrEqual(8);
    } finally {
      THREE.Material.prototype.dispose = prevMatDispose;
      THREE.BufferGeometry.prototype.dispose = prevGeoDispose;
      farm?.dispose();
      for (const t of [soil.diffuse, soil.normal, soil.arm, cover.diffuse, cover.normal, cover.arm]) {
        t.dispose();
      }
    }
  });

  test("Bug 2 & 4: growTreeVariants disposes fulfilled trees when a preset rejects", async () => {
    const prevMatDispose = THREE.Material.prototype.dispose;
    const prevGeoDispose = THREE.BufferGeometry.prototype.dispose;
    let matDisposals = 0;
    let geoDisposals = 0;
    THREE.Material.prototype.dispose = function () {
      matDisposals += 1;
      return prevMatDispose.call(this);
    };
    THREE.BufferGeometry.prototype.dispose = function () {
      geoDisposals += 1;
      return prevGeoDispose.call(this);
    };

    try {
      await expect(
        growTreeVariants(["Oak Large", "InvalidPreset" as never], 7),
      ).rejects.toThrow("Unknown tree preset");
      expect(matDisposals).toBeGreaterThanOrEqual(2);
      expect(geoDisposals).toBeGreaterThanOrEqual(2);
    } finally {
      THREE.Material.prototype.dispose = prevMatDispose;
      THREE.BufferGeometry.prototype.dispose = prevGeoDispose;
    }
  });

  test("Bug 3: applyTealVelvet disposes owned replaced materials while sparing borrowed and shared materials", async () => {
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

    const ownedFabric = new THREE.MeshStandardMaterial({ color: "#5e6468" });
    const ownedWood = pbrWood({ color: "#4e3828", resolution: 64, seed: 21 });
    const ownedFabricTracked = trackDispose(ownedFabric);
    const ownedWoodTracked = trackDispose(ownedWood);
    const woodMapTracked = trackDispose(ownedWood.map!);

    const procSofa = new THREE.Group();
    procSofa.add(new THREE.Mesh(new THREE.BoxGeometry(1, 0.4, 0.8), ownedFabric));
    procSofa.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.1), ownedWood));

    const velvets = applyTealVelvet(procSofa);
    expect(velvets).toHaveLength(2);
    expect(ownedFabricTracked.count).toBe(1);
    expect(ownedWoodTracked.count).toBe(1);

    releaseLoad();
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(woodMapTracked.count).toBe(0);

    disposeObject3D(procSofa);

    const borrowedMat = new THREE.MeshStandardMaterial({ color: "#777777" });
    const sharedMat = new THREE.MeshStandardMaterial({ color: "#888888" });
    sharedMat.userData = { shared: true };
    const borrowedTracked = trackDispose(borrowedMat);
    const sharedTracked = trackDispose(sharedMat);

    const borrowedSofa = new THREE.Group();
    borrowedSofa.add(new THREE.Mesh(new THREE.BoxGeometry(1, 0.4, 0.8), borrowedMat));
    markBorrowedSubtree(borrowedSofa);
    const sharedMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 0.4, 0.8), sharedMat);
    const mixRoot = new THREE.Group().add(borrowedSofa, sharedMesh);

    const borrowedVelvets = applyTealVelvet(mixRoot);
    expect(borrowedVelvets).toHaveLength(2);
    expect(borrowedTracked.count).toBe(0);
    expect(sharedTracked.count).toBe(0);

    disposeObject3D(mixRoot);
    borrowedMat.dispose();
    sharedMat.dispose();
  });

  test("Bug 4: createFarmSet, createForestClearingSet, createSavannaEnclosureSet, and createSavannaPlainsSet clean up resources on ground rejection", async () => {
    await withMockedFailingGroundServer(async ({ baseTextures, clonedTextures }) => {
      const prevMatDispose = THREE.Material.prototype.dispose;
      const prevGeoDispose = THREE.BufferGeometry.prototype.dispose;
      let farmMatsDisposed = 0;
      let farmGeosDisposed = 0;
      THREE.Material.prototype.dispose = function () {
        farmMatsDisposed += 1;
        return prevMatDispose.call(this);
      };
      THREE.BufferGeometry.prototype.dispose = function () {
        farmGeosDisposed += 1;
        return prevGeoDispose.call(this);
      };

      try {
        await expect(
          createFarmSet({
            grass: false,
            crops: false,
            sheepCount: 0,
            ground: {
              texturePrefix: "https://fail-ground.invalid/tex",
              dirt: { tile: 3, folder: "fail-ground" },
            },
          }),
        ).rejects.toThrow();
        expect(farmMatsDisposed).toBeGreaterThan(0);
        expect(farmGeosDisposed).toBeGreaterThan(0);
      } finally {
        THREE.Material.prototype.dispose = prevMatDispose;
        THREE.BufferGeometry.prototype.dispose = prevGeoDispose;
      }

      await expect(
        createForestClearingSet({
          assetsBase: "https://example.invalid/assets",
          camp: false,
          ufo: false,
          ground: { texturePrefix: "https://fail-ground.invalid/tex" },
        }),
      ).rejects.toThrow();

      await expect(
        createSavannaEnclosureSet({
          assetsBase: "https://example.invalid/assets",
          hose: false,
          steak: false,
          ground: { texturePrefix: "https://fail-ground.invalid/tex" },
        }),
      ).rejects.toThrow();

      await expect(
        createSavannaPlainsSet({
          assetsBase: "https://example.invalid/assets",
          dust: false,
          ground: { texturePrefix: "https://fail-ground.invalid/tex" },
        }),
      ).rejects.toThrow();

      expect(clonedTextures.length).toBeGreaterThanOrEqual(16);
      for (const entry of clonedTextures) {
        expect(entry.disposed.count).toBe(1);
      }
      for (const base of baseTextures.values()) {
        expect(base.disposed.count).toBe(0);
      }
    });
  }, 20000);
});
