import { afterEach, describe, expect, test } from "bun:test";
import { clearAssetCaches } from "film-stage/assets";
import type { Species } from "film-stage/nature";
import * as THREE from "three";

import {
  createCurtains,
  createDrapedTablecloth,
  createPleatedTableclothMeshes,
  createQuilt,
} from "../src/cloth";
import { createVoyageIslet } from "../src/coastal-kit";
import { createCardboardBox } from "../src/home";
import {
  clearMaterialCache,
  getMaterialCacheStats,
  pbrFabric,
  pbrPaintedMetal,
  pbrPlastic,
  preloadPropTextures,
  setBundledTextureLoaderForTest,
} from "../src/materials";
import { createTropicalBeachSet } from "../src/sets/tropical-beach";
import { clearSharedPropCache, disposeObject3D, isMarkedShared } from "../src/shared";
import {
  cloudImage,
  createMinecraftLava,
  createMinecraftWater,
} from "../../mc-assets/src/environment";
import type { ModelRendererApi } from "../../mc-assets/src/model";

interface Spies {
  allocatedGeos: Set<THREE.BufferGeometry>;
  disposedGeos: Set<THREE.BufferGeometry>;
  allocatedMats: Set<THREE.Material>;
  disposedMats: Set<THREE.Material>;
  allocatedTexs: Set<THREE.Texture>;
  disposedTexs: Set<THREE.Texture>;
}

async function withThreeSpies<T>(fn: (s: Spies) => Promise<T> | T): Promise<T> {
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
    return await fn({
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

function installBundledStub(): void {
  setBundledTextureLoaderForTest(async () => {
    const tex = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  });
}

async function withProgressEvent<T>(fn: () => Promise<T>): Promise<T> {
  const had = "ProgressEvent" in globalThis;
  if (!had) {
    Reflect.set(
      globalThis,
      "ProgressEvent",
      class ProgressEvent extends Event {
        constructor(type: string) {
          super(type);
        }
      },
    );
  }
  try {
    return await fn();
  } finally {
    if (!had) Reflect.deleteProperty(globalThis, "ProgressEvent");
  }
}

function makeUndergrowthGltf(): string {
  const pos = new Float32Array([0, 0, 0, 0.2, 0, 0, 0, 0.2, 0]);
  const norm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const uv = new Float32Array([0, 0, 1, 0, 0, 1]);
  const combined = new Float32Array(pos.length + norm.length + uv.length);
  combined.set(pos, 0);
  combined.set(norm, pos.length);
  combined.set(uv, pos.length + norm.length);
  const bytes = new Uint8Array(combined.buffer);
  const b64 = Buffer.from(bytes).toString("base64");
  return JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: "Fern_B051", mesh: 0 },
      { name: "Banana_B091", mesh: 1 },
    ],
    meshes: [
      { primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, material: 0 }] },
      { primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, material: 1 }] },
    ],
    materials: [
      { name: "Fern_Mat", pbrMetallicRoughness: { baseColorFactor: [0.4, 0.6, 0.3, 1] } },
      { name: "Banana_Mat", pbrMetallicRoughness: { baseColorFactor: [0.3, 0.5, 0.2, 1] } },
    ],
    buffers: [{ uri: `data:application/octet-stream;base64,${b64}`, byteLength: bytes.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength, target: 34962 },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: norm.byteLength, target: 34962 },
      { buffer: 0, byteOffset: pos.byteLength + norm.byteLength, byteLength: uv.byteLength, target: 34962 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [0.2, 0.2, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 2, componentType: 5126, count: 3, type: "VEC2" },
    ],
  });
}

describe("Wave-15 VRAM & lifecycle regression fixes", () => {
  afterEach(() => {
    setBundledTextureLoaderForTest(null);
    clearSharedPropCache();
    clearMaterialCache();
    clearAssetCaches();
  });

  test("1a: async bundled normal upgrade only evicts bumpMap slot without stranding map/roughnessMap", async () => {
    await withThreeSpies(async ({ disposedTexs }) => {
      let releaseLoad!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseLoad = resolve;
      });
      setBundledTextureLoaderForTest(async () => {
        await gate;
        const tex = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
        tex.needsUpdate = true;
        return tex;
      });

      const m1 = pbrPaintedMetal({ color: "#4a545e", repeat: [2, 2], resolution: 64 });
      const f1 = pbrFabric({
        color: "#5e6d7e",
        pattern: "stripe",
        accentColor: "#c89d6c",
        repeat: [2, 2],
        resolution: 64,
      });
      const m1Base = pbrPaintedMetal({ color: "#3b424a", resolution: 64 });

      const m1Map = m1.map!;
      const m1Rough = m1.roughnessMap!;
      const m1Bump = m1.bumpMap!;
      const f1Map = f1.map!;
      const f1Rough = f1.roughnessMap!;
      const f1Bump = f1.bumpMap!;
      const m1BaseBump = m1Base.bumpMap!;

      releaseLoad();
      await preloadPropTextures();

      expect(m1.bumpMap).toBeNull();
      expect(m1.normalMap).not.toBeNull();
      expect(f1.bumpMap).toBeNull();
      expect(f1.normalMap).not.toBeNull();
      expect(m1Base.bumpMap).toBeNull();
      expect(disposedTexs.has(m1Bump)).toBe(true);
      expect(disposedTexs.has(f1Bump)).toBe(true);
      expect(disposedTexs.has(m1BaseBump)).toBe(true);
      expect(disposedTexs.has(m1Map)).toBe(false);
      expect(disposedTexs.has(f1Map)).toBe(false);

      const statsBefore = getMaterialCacheStats();
      expect(statsBefore.baseMapBump).toBe(3);
      expect(statsBefore.repeatTriplet).toBe(2);

      const m2 = pbrPaintedMetal({ color: "#4a545e", repeat: [2, 2], resolution: 64 });
      const f2 = pbrFabric({
        color: "#5e6d7e",
        pattern: "stripe",
        accentColor: "#c89d6c",
        repeat: [2, 2],
        resolution: 64,
      });
      const m3 = pbrPaintedMetal({ color: "#3b424a", roughness: 0.72, resolution: 64 });

      expect(m2.map).toBe(m1Map);
      expect(m2.roughnessMap).toBe(m1Rough);
      expect(m2.bumpMap).toBeNull();
      expect(f2.map).toBe(f1Map);
      expect(f2.roughnessMap).toBe(f1Rough);
      expect(f2.bumpMap).toBeNull();
      expect(m3.map).toBe(m1Base.map);
      expect(getMaterialCacheStats().trackedTextures).toBe(statsBefore.trackedTextures + 1);
    });
  });

  test("1b: steady-state pbrPaintedMetal and patterned pbrFabric skip dead bumpMap allocation", async () => {
    installBundledStub();
    await preloadPropTextures();

    const startTracked = getMaterialCacheStats().trackedTextures;
    const metal1 = pbrPaintedMetal({ color: "#7a3b2e", resolution: 64 });
    expect(metal1.bumpMap).toBeNull();
    expect(metal1.normalMap).not.toBeNull();
    expect(getMaterialCacheStats().trackedTextures).toBe(startTracked + 2);

    const metalRep = pbrPaintedMetal({ color: "#7a3b2e", repeat: [3, 3], resolution: 64 });
    expect(metalRep.bumpMap).toBeNull();
    expect(metalRep.normalMap).not.toBeNull();
    expect(getMaterialCacheStats().trackedTextures).toBe(startTracked + 5);

    const fabricRep = pbrFabric({
      color: "#445566",
      pattern: "herringbone",
      repeat: [2, 3],
      resolution: 64,
    });
    expect(fabricRep.bumpMap).toBeNull();
    expect(fabricRep.normalMap).not.toBeNull();
    expect(getMaterialCacheStats().trackedTextures).toBe(startTracked + 10);

    const plastic = pbrPlastic({ color: "#334455", resolution: 64 });
    expect(plastic.bumpMap).toBeInstanceOf(THREE.CanvasTexture);
  });

  test("2: 5 film-props builders protect caller-owned materials on disposeObject3D and dispose()", async () => {
    await withThreeSpies(({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
      const boxMat = new THREE.MeshStandardMaterial({ color: "#906030" });
      const carton = createCardboardBox({ material: boxMat });
      disposeObject3D(carton.group);
      expect(disposedMats.has(boxMat)).toBe(false);

      const carton2 = createCardboardBox({ material: boxMat });
      carton2.dispose();
      expect(disposedMats.has(boxMat)).toBe(false);

      const woolMat = new THREE.MeshStandardMaterial({ color: "#445566" });
      const bindMat = new THREE.MeshStandardMaterial({ color: "#223344" });

      const qWoolOnly = createQuilt({ material: woolMat });
      const qWoolAutoBind = (qWoolOnly.mesh.material as THREE.Material[])[1]!;
      disposeObject3D(qWoolOnly.mesh);
      expect(disposedMats.has(woolMat)).toBe(false);
      qWoolOnly.dispose();
      expect(disposedMats.has(woolMat)).toBe(false);
      expect(disposedMats.has(qWoolAutoBind)).toBe(true);

      const qBindOnly = createQuilt({ bindingMaterial: bindMat });
      const qBindAutoWool = (qBindOnly.mesh.material as THREE.Material[])[0]!;
      qBindOnly.dispose();
      expect(disposedMats.has(bindMat)).toBe(false);
      expect(disposedMats.has(qBindAutoWool)).toBe(true);

      const qBoth = createQuilt({ material: woolMat, bindingMaterial: bindMat });
      qBoth.dispose();
      expect(disposedMats.has(woolMat)).toBe(false);
      expect(disposedMats.has(bindMat)).toBe(false);

      const qNeither = createQuilt();
      qNeither.dispose();

      const clothMat = new THREE.MeshStandardMaterial({ color: "#cccccc" });
      const pleated = createPleatedTableclothMeshes({ material: clothMat });
      disposeObject3D(pleated);
      expect(disposedMats.has(clothMat)).toBe(false);

      const draped = createDrapedTablecloth({ material: clothMat });
      disposeObject3D(draped.mesh);
      expect(disposedMats.has(clothMat)).toBe(false);
      const draped2 = createDrapedTablecloth({ material: clothMat });
      draped2.dispose();
      expect(disposedMats.has(clothMat)).toBe(false);

      const curtains = createCurtains(1.8, 2.2, { material: clothMat });
      disposeObject3D(curtains.group);
      expect(disposedMats.has(clothMat)).toBe(false);
      const curtains2 = createCurtains(1.8, 2.2, { material: clothMat });
      curtains2.dispose();
      expect(disposedMats.has(clothMat)).toBe(false);

      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      const callerSet = new Set<THREE.Material>([boxMat, woolMat, bindMat, clothMat]);
      const leakedMats = undisposed(allocatedMats, disposedMats).filter((m) => !callerSet.has(m));
      expect(leakedMats).toHaveLength(0);

      boxMat.dispose();
      woolMat.dispose();
      bindMat.dispose();
      clothMat.dispose();
    });
  });

  test("3a: createVoyageIslet rolls back terrain, procedural textures, and species on partial failure", async () => {
    await withThreeSpies(async ({ allocatedGeos, disposedGeos, allocatedMats, disposedMats, disposedTexs }) => {
      const badSpecies = [[{ geometry: null as unknown as THREE.BufferGeometry, material: new THREE.MeshBasicMaterial() }]] as unknown as Species;
      let caught: unknown;
      try {
        await createVoyageIslet({ mangroveSpecies: badSpecies });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(Error);
      const badMat = badSpecies[0]![0]!.material as THREE.Material;
      const leakedMats = undisposed(allocatedMats, disposedMats).filter((m) => m !== badMat);
      expect(leakedMats).toHaveLength(0);
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(disposedTexs.size).toBeGreaterThanOrEqual(9);
      badMat.dispose();
    });
  });

  test("3b: loadUndergrowthSpecies disposes root, cloned geometries, and foliage materials on mid-traverse throw", async () => {
    const gltf = makeUndergrowthGltf();
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        if (new URL(req.url).pathname === "/models/tropical-plants-pack-m02p.glb") {
          return new Response(gltf, { headers: { "Content-Type": "model/gltf+json" } });
        }
        return new Response("Not found", { status: 404 });
      },
    });

    try {
      await withThreeSpies(async ({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
        const origClone = THREE.BufferGeometry.prototype.clone;
        const clonedByUndergrowth: THREE.BufferGeometry[] = [];
        let undergrowthClones = 0;
        THREE.BufferGeometry.prototype.clone = function () {
          undergrowthClones += 1;
          if (undergrowthClones === 2) {
            throw new Error("Simulated undergrowth clone failure");
          }
          const out = origClone.call(this);
          clonedByUndergrowth.push(out);
          return out;
        };

        let set: Awaited<ReturnType<typeof createTropicalBeachSet>> | null = null;
        try {
          set = await withProgressEvent(() =>
            createTropicalBeachSet({
              assetsBase: `http://127.0.0.1:${server.port}`,
              texturePrefix: "",
              voyage: false,
              crows: false,
            }),
          );
        } finally {
          THREE.BufferGeometry.prototype.clone = origClone;
        }

        expect(undergrowthClones).toBe(2);
        expect(clonedByUndergrowth).toHaveLength(1);
        expect(disposedGeos.has(clonedByUndergrowth[0]!)).toBe(true);
        const depthMatsBeforeDispose = [...allocatedMats].filter(
          (m) => m instanceof THREE.MeshDepthMaterial,
        );
        expect(depthMatsBeforeDispose.length).toBeGreaterThanOrEqual(1);
        for (const dm of depthMatsBeforeDispose) {
          expect(disposedMats.has(dm)).toBe(true);
        }

        set.dispose();
        clearAssetCaches();
        expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      });
    } finally {
      server.stop(true);
    }
  });

  test("4: mc-assets fluidSurface and cloudImage dispose materials and textures on failure", async () => {
    await withThreeSpies(async ({ disposedMats, disposedTexs }) => {
      const failingRenderer: ModelRendererApi = {
        parseBlockstate: async () => [],
        parseItemDefinition: async () => [],
        resolveModelData: async () => ({}),
        loadModel: async () => new THREE.Group(),
        readTexture: async () => {
          throw new Error("Texture load failed");
        },
      };

      const matsBefore = disposedMats.size;
      await expect(
        createMinecraftWater([], { color: "#3f76e4", renderer: failingRenderer }),
      ).rejects.toThrow("Texture load failed");
      expect(disposedMats.size).toBe(matsBefore + 1);

      await expect(createMinecraftLava([], { renderer: failingRenderer })).rejects.toThrow(
        "Texture load failed",
      );
      expect(disposedMats.size).toBe(matsBefore + 2);

      const badImgRenderer: ModelRendererApi = {
        ...failingRenderer,
        readTexture: async () => ({
          image: { width: 4, height: 4 } as unknown as ImageBitmap,
          frames: null,
          times: null,
          interpolate: false,
        }),
      };
      const texsBefore = disposedTexs.size;
      await expect(cloudImage([], { renderer: badImgRenderer })).rejects.toThrow();
      expect(disposedTexs.size).toBe(texsBefore + 1);
    });
  });
});
