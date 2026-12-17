import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
// @ts-expect-error: three-vdb-loader ships ESM without TypeScript declarations
import { VDBLoader } from "three-vdb-loader";
// @ts-expect-error: three-vdb-loader/sequence ships ESM without TypeScript declarations
import { VDBSequenceLoader } from "three-vdb-loader/sequence";

import { createDualCascadeSun, shareSkyLight, unshareSkyLight } from "../src/lights";
import { createCarPaintMaterial, createMacroMaterial } from "../src/pbr-presets";
import {
  acquireProceduralNoiseField,
  createPeriodicNoise3D,
  createProceduralCloth,
  createProceduralPaper,
  createProceduralPlaster,
  createProceduralPoolTile,
  createProceduralStone,
  createProceduralWood,
  disposeProceduralPbrCaches,
} from "../src/procedural-pbr";
import { configureShadowLight, createCascadedSun } from "../src/shadows";
import { createDualHdriSky } from "../src/sky";
import { createVdbVolume } from "../src/vdb";

function countDisposes(target: THREE.EventDispatcher): () => number {
  let count = 0;
  target.addEventListener("dispose", () => void count++);
  return () => count;
}

function makeMinimalRenderer() {
  let currentTarget: THREE.WebGLRenderTarget | null = null;
  return {
    capabilities: { isWebGL2: true, maxTextureSize: 4096, getMaxAnisotropy: () => 8 },
    shadowMap: { enabled: true, autoUpdate: true, needsUpdate: false },
    autoClear: true,
    getRenderTarget: () => currentTarget,
    setRenderTarget(t: THREE.WebGLRenderTarget | null) {
      currentTarget = t;
    },
    getClearColor: (out: THREE.Color) => out.set(0x000000),
    getClearAlpha: () => 1,
    setClearColor() {},
    clear() {},
    render() {},
  } as unknown as THREE.WebGLRenderer;
}

function captureHookUniforms(
  mat: THREE.Material,
  renderer: THREE.WebGLRenderer,
): Record<string, THREE.IUniform> {
  const shader = {
    shaderID: "physical",
    shaderName: "MeshPhysicalMaterial",
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: "#include <common>\n#include <begin_vertex>",
    fragmentShader:
      "#include <common>\n#include <map_fragment>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <emissivemap_fragment>\n#include <lights_physical_fragment>",
    defines: {},
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, renderer);
  return shader.uniforms;
}

describe("Wave-15 film-stage VRAM fixes", () => {
  test("createVdbVolume disposes geometry, material, placeholderTex, and sequence on async load and mid-preload rejections", async () => {
    const origVdbLoad = VDBLoader.prototype.loadAsync;
    const origSeqLoad = VDBSequenceLoader.prototype.loadAsync;
    const origGeoDispose = THREE.BufferGeometry.prototype.dispose;
    const origMatDispose = THREE.Material.prototype.dispose;
    const origTexDispose = THREE.Texture.prototype.dispose;

    const disposedGeos: THREE.BufferGeometry[] = [];
    const disposedMats: THREE.Material[] = [];
    const disposedTexs: THREE.Texture[] = [];

    THREE.BufferGeometry.prototype.dispose = function (this: THREE.BufferGeometry) {
      disposedGeos.push(this);
      return origGeoDispose.call(this);
    };
    THREE.Material.prototype.dispose = function (this: THREE.Material) {
      disposedMats.push(this);
      return origMatDispose.call(this);
    };
    THREE.Texture.prototype.dispose = function (this: THREE.Texture) {
      disposedTexs.push(this);
      return origTexDispose.call(this);
    };

    try {
      VDBLoader.prototype.loadAsync = async () => {
        throw new Error("vdb-single-boom");
      };
      const single = createVdbVolume("https://w15.test/cloud.vdb");
      await expect(single.ready()).rejects.toThrow("vdb-single-boom");
      expect([disposedGeos.length, disposedMats.length, disposedTexs.length]).toEqual([1, 1, 1]);
      expect(disposedTexs[0]).toBeInstanceOf(THREE.Data3DTexture);
      single.dispose();
      expect([disposedGeos.length, disposedMats.length, disposedTexs.length]).toEqual([1, 1, 1]);

      disposedGeos.length = disposedMats.length = disposedTexs.length = 0;
      VDBSequenceLoader.prototype.loadAsync = async () => {
        throw new Error("vdb-seq-boom");
      };
      const seqFail = createVdbVolume("https://w15.test/fire.vdb.json");
      await expect(seqFail.ready()).rejects.toThrow("vdb-seq-boom");
      expect([disposedGeos.length, disposedMats.length, disposedTexs.length]).toEqual([1, 1, 1]);

      disposedGeos.length = disposedMats.length = disposedTexs.length = 0;
      const gridTex = new THREE.Data3DTexture(new Uint8Array(8), 2, 2, 2);
      const gridTexDisposed = countDisposes(gridTex);
      let seqDisposed = 0;
      const fakeSeq = {
        grids: [
          {
            name: "density",
            texture: gridTex,
            bbox: new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1)),
            transform: new THREE.Matrix4(),
            valueRange: new THREE.Vector2(0, 1),
          },
        ],
        frameCount: 3,
        fps: 24,
        loop: true,
        current: 0,
        wanted: 0,
        cache: new Map<number, unknown>(),
        pending: new Map<number, Promise<unknown>>(),
        options: {},
        manifest: { valueRange: {} },
        loader: { cacheSize: 8, lookahead: 0 },
        fetched: async (idx: number) => {
          if (idx === 1) throw new Error("vdb-preload-frame-1-boom");
        },
        decode: async () => ({}),
        show() {},
        seek() {},
        dispose() {
          seqDisposed++;
          gridTex.dispose();
        },
      };
      VDBSequenceLoader.prototype.loadAsync = async () => fakeSeq;

      const seqPreloadFail = createVdbVolume(
        { frames: ["f0.vdb", "f1.vdb", "f2.vdb"], fps: 24 },
        { preloadAll: true },
      );
      await expect(seqPreloadFail.ready()).rejects.toThrow("vdb-preload-frame-1-boom");
      expect([seqDisposed, gridTexDisposed(), disposedGeos.length, disposedMats.length]).toEqual([
        1, 1, 1, 1,
      ]);
      expect(disposedTexs.length).toBe(2);
      seqPreloadFail.dispose();
      expect(seqDisposed).toBe(1);
    } finally {
      VDBLoader.prototype.loadAsync = origVdbLoad;
      VDBSequenceLoader.prototype.loadAsync = origSeqLoad;
      THREE.BufferGeometry.prototype.dispose = origGeoDispose;
      THREE.Material.prototype.dispose = origMatDispose;
      THREE.Texture.prototype.dispose = origTexDispose;
    }
  });

  test("pbr-presets material.clone retains refcounted texture leases across chained clones without UAF or leak", () => {
    const car1 = createCarPaintMaterial({ flakeTextureSize: 32, seed: 915 });
    const carTex = car1.normalMap!;
    const carTexDisposed = countDisposes(carTex);
    const car2 = car1.clone();
    const car3 = car2.clone();
    expect([car2.normalMap, car3.normalMap]).toEqual([carTex, carTex]);

    car1.dispose();
    car1.dispose();
    expect(carTexDisposed()).toBe(0);

    const car4 = car2.clone();
    car2.dispose();
    car3.dispose();
    expect(carTexDisposed()).toBe(0);

    car4.dispose();
    car4.dispose();
    expect(carTexDisposed()).toBe(1);

    const carFresh = createCarPaintMaterial({ flakeTextureSize: 32, seed: 915 });
    expect(carFresh.normalMap).not.toBe(carTex);
    carFresh.dispose();

    const cloth1 = createMacroMaterial("cloth", { textureSize: 32, seed: 916 });
    const clothDisposed = [
      countDisposes(cloth1.map!),
      countDisposes(cloth1.normalMap!),
      countDisposes(cloth1.roughnessMap!),
    ];
    const cloth2 = cloth1.clone();
    const cloth3 = cloth2.clone();
    cloth1.dispose();
    expect(clothDisposed.map((f) => f())).toEqual([0, 0, 0]);
    cloth2.dispose();
    expect(clothDisposed.map((f) => f())).toEqual([0, 0, 0]);
    cloth3.dispose();
    expect(clothDisposed.map((f) => f())).toEqual([1, 1, 1]);

    const clothAfterDispose = cloth1.clone();
    expect(clothAfterDispose.map).toBe(cloth1.map);
    clothAfterDispose.dispose();
    expect(clothDisposed.map((f) => f())).toEqual([2, 2, 2]);
  });

  test("procedural stone, pool tile, and plaster clone repeat wrappers independently without clobbering or leaking", () => {
    disposeProceduralPbrCaches();
    const factories = [
      (repeat?: number | readonly [number, number]) =>
        createProceduralStone({ kind: "travertine", textureSize: 64, seed: 501, repeat }),
      (repeat?: number | readonly [number, number]) =>
        createProceduralPoolTile({ textureSize: 64, seed: 502, repeat }),
      (repeat?: number | readonly [number, number]) =>
        createProceduralPlaster({ textureSize: 64, seed: 503, repeat }),
    ];

    try {
      for (const makeMat of factories) {
        const base = makeMat();
        const baseCounts = [
          countDisposes(base.map!),
          countDisposes(base.normalMap!),
          countDisposes(base.roughnessMap!),
        ];
        const m1 = makeMat([2, 3]);
        const m2 = m1.clone();
        const m3 = m2.clone();

        expect(m2.map).not.toBe(m1.map);
        expect(m3.map).not.toBe(m2.map);
        expect(m2.normalMap).not.toBe(m1.normalMap);
        expect(m2.roughnessMap).not.toBe(m1.roughnessMap);
        expect([m2.map!.repeat.x, m2.map!.repeat.y, m3.map!.repeat.x, m3.map!.repeat.y]).toEqual([
          2, 3, 2, 3,
        ]);
        expect([m2.map!.source, m3.map!.source]).toEqual([base.map!.source, base.map!.source]);
        expect([m2.map!.userData.shared, m3.map!.userData.shared]).toEqual([undefined, undefined]);

        const m1C = [countDisposes(m1.map!), countDisposes(m1.normalMap!), countDisposes(m1.roughnessMap!)];
        const m2C = [countDisposes(m2.map!), countDisposes(m2.normalMap!), countDisposes(m2.roughnessMap!)];
        const m3C = [countDisposes(m3.map!), countDisposes(m3.normalMap!), countDisposes(m3.roughnessMap!)];

        m1.dispose();
        m1.dispose();
        expect(m1C.map((f) => f())).toEqual([1, 1, 1]);
        expect(m2C.map((f) => f())).toEqual([0, 0, 0]);
        expect(m3C.map((f) => f())).toEqual([0, 0, 0]);
        expect(baseCounts.map((f) => f())).toEqual([0, 0, 0]);

        m2.dispose();
        expect(m2C.map((f) => f())).toEqual([1, 1, 1]);
        expect(m3C.map((f) => f())).toEqual([0, 0, 0]);
        m3.dispose();
        expect(m3C.map((f) => f())).toEqual([1, 1, 1]);
        expect(baseCounts.map((f) => f())).toEqual([0, 0, 0]);
        base.dispose();
      }
    } finally {
      disposeProceduralPbrCaches();
    }
  });

  test("procedural-pbr enforces bounded refcounted idle-LRU across all 7 caches while pinning live materials and clones", () => {
    disposeProceduralPbrCaches();
    const renderer = makeMinimalRenderer();
    try {
      const stoneOrig = createProceduralStone({ kind: "limestone", textureSize: 64, seed: 1000 });
      const stonePinned = stoneOrig.clone();
      const stonePinnedDisposed = countDisposes(stoneOrig.map!);
      stoneOrig.dispose();

      const stoneIdleDisposed: Array<() => number> = [];
      for (let i = 0; i < 28; i++) {
        const m = createProceduralStone({ kind: "limestone", textureSize: 64, seed: 2000 + i });
        stoneIdleDisposed.push(countDisposes(m.map!));
        m.dispose();
      }
      expect(stonePinnedDisposed()).toBe(0);
      expect(stoneIdleDisposed.slice(0, 4).map((f) => f())).toEqual([1, 1, 1, 1]);
      expect(stoneIdleDisposed.slice(4).every((f) => f() === 0)).toBe(true);
      stonePinned.dispose();
      for (let i = 0; i < 25; i++) {
        createProceduralStone({ kind: "limestone", textureSize: 64, seed: 3000 + i }).dispose();
      }
      expect(stonePinnedDisposed()).toBe(1);

      const churnMapCache = (make: (seed: number) => THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial) => {
        const orig = make(1000);
        const pinned = orig.clone();
        const pinnedDisposed = countDisposes(orig.map!);
        orig.dispose();
        const firstIdle = make(2000);
        const firstIdleDisposed = countDisposes(firstIdle.map!);
        firstIdle.dispose();
        for (let i = 1; i < 26; i++) make(2000 + i).dispose();
        expect([pinnedDisposed(), firstIdleDisposed()]).toEqual([0, 1]);
        pinned.dispose();
      };
      churnMapCache((seed) => createProceduralPoolTile({ textureSize: 64, seed }));
      churnMapCache((seed) => createProceduralPlaster({ textureSize: 64, seed }));

      const clothOrig = createProceduralCloth({ textureSize: 64, seed: 1000 });
      const clothPinned = clothOrig.clone();
      const clothInfoTex = captureHookUniforms(clothPinned, renderer).uWeaveInfo?.value as THREE.Texture;
      expect(clothInfoTex).toBeInstanceOf(THREE.DataTexture);
      const clothNormDisposed = countDisposes(clothOrig.normalMap!);
      const clothInfoDisposed = countDisposes(clothInfoTex);
      clothOrig.dispose();
      const clothIdleFirst = createProceduralCloth({ textureSize: 64, seed: 2000 });
      const clothIdleDisposed = countDisposes(clothIdleFirst.normalMap!);
      clothIdleFirst.dispose();
      for (let i = 1; i < 26; i++) createProceduralCloth({ textureSize: 64, seed: 2000 + i }).dispose();
      expect([clothNormDisposed(), clothInfoDisposed(), clothIdleDisposed()]).toEqual([0, 0, 1]);
      clothPinned.dispose();

      const paperOrig = createProceduralPaper({ textureSize: 64, seed: 1000 });
      const paperPinned = paperOrig.clone();
      const paperTex = captureHookUniforms(paperPinned, renderer).uPaperField?.value as THREE.Texture;
      expect(paperTex).toBeInstanceOf(THREE.DataTexture);
      const paperPinnedDisposed = countDisposes(paperTex);
      paperOrig.dispose();
      const paperIdleFirst = createProceduralPaper({ textureSize: 64, seed: 2000 });
      const paperIdleDisposed = countDisposes(
        captureHookUniforms(paperIdleFirst, renderer).uPaperField?.value as THREE.Texture,
      );
      paperIdleFirst.dispose();
      for (let i = 1; i < 26; i++) createProceduralPaper({ textureSize: 64, seed: 2000 + i }).dispose();
      expect([paperPinnedDisposed(), paperIdleDisposed()]).toEqual([0, 1]);
      paperPinned.dispose();

      const woodOrig = createProceduralWood({ noiseSize: 64 });
      const woodPinned = woodOrig.clone();
      const woodNoiseTex = captureHookUniforms(woodPinned, renderer).uWoodField?.value as THREE.Texture;
      expect(woodNoiseTex).toBeInstanceOf(THREE.DataTexture);
      const woodNoiseDisposed = countDisposes(woodNoiseTex);
      woodOrig.dispose();
      const cpuIdleFirst = acquireProceduralNoiseField(undefined, 65);
      const cpuIdleFirstDisposed = countDisposes(cpuIdleFirst);
      for (let s = 66; s < 92; s++) acquireProceduralNoiseField(undefined, s);
      expect([woodNoiseDisposed(), cpuIdleFirstDisposed()]).toEqual([0, 1]);
      woodPinned.dispose();

      const noise3dEntries: Array<{ tex: THREE.Data3DTexture; disposed: () => number }> = [];
      for (let i = 0; i < 28; i++) {
        const tex = createPeriodicNoise3D({ size: 16, seed: 700 + i });
        noise3dEntries.push({ tex, disposed: countDisposes(tex) });
      }
      expect(noise3dEntries.slice(0, 4).map((e) => e.disposed())).toEqual([1, 1, 1, 1]);
      expect(noise3dEntries.slice(4).every((e) => e.disposed() === 0)).toBe(true);
      expect(createPeriodicNoise3D({ size: 16, seed: 704 })).toBe(noise3dEntries[4]!.tex);
      createPeriodicNoise3D({ size: 16, seed: 799 });
      expect([noise3dEntries[4]!.disposed(), noise3dEntries[5]!.disposed()]).toEqual([0, 1]);
    } finally {
      disposeProceduralPbrCaches();
    }
  });

  test("configureShadowLight disposes mismatched shadow.map and mapPass and createCascadedSun.dispose preserves active shareSkyLight patch", () => {
    const dir = new THREE.DirectionalLight(0xffffff, 2);
    const mapRt = new THREE.WebGLRenderTarget(1024, 1024);
    mapRt.depthTexture = new THREE.DepthTexture(1024, 1024);
    const mapPassRt = new THREE.WebGLRenderTarget(1024, 1024);
    mapPassRt.depthTexture = new THREE.DepthTexture(1024, 1024);
    dir.shadow.map = mapRt;
    (dir.shadow as THREE.LightShadow & { mapPass?: THREE.WebGLRenderTarget | null }).mapPass = mapPassRt;

    const counts = [
      countDisposes(mapRt),
      countDisposes(mapRt.depthTexture),
      countDisposes(mapPassRt),
      countDisposes(mapPassRt.depthTexture),
    ];

    configureShadowLight(dir, { mapSize: 1024 });
    expect(counts.map((f) => f())).toEqual([0, 0, 0, 0]);
    expect(dir.shadow.map).toBe(mapRt);

    configureShadowLight(dir, { mapSize: 512 });
    expect(counts.map((f) => f())).toEqual([1, 1, 1, 1]);
    expect(dir.shadow.map).toBeNull();
    expect(
      (dir.shadow as THREE.LightShadow & { mapPass?: THREE.WebGLRenderTarget | null }).mapPass,
    ).toBeNull();
    expect([dir.shadow.mapSize.x, dir.shadow.mapSize.y]).toEqual([512, 512]);
    dir.dispose();

    const spot = new THREE.SpotLight(0xffffff, 2);
    const spotRt = new THREE.WebGLRenderTarget(512, 512);
    const spotRtDisposed = countDisposes(spotRt);
    spot.shadow.map = spotRt;
    configureShadowLight(spot, { mapSize: [1024, 512] });
    expect([spotRtDisposed(), spot.shadow.map, spot.shadow.mapSize.x, spot.shadow.mapSize.y]).toEqual([
      1, null, 1024, 512,
    ]);
    spot.dispose();

    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const dual = createDualCascadeSun({ mapSize: 512 });
    try {
      expect(THREE.ShaderChunk.lights_fragment_begin).toContain("/*dual-cascade-start*/");
      const csm = createCascadedSun(scene, cam, { cascades: 2, shadowMapSize: 256 });
      csm.dispose();
      expect(THREE.ShaderChunk.lights_fragment_begin).toContain("/*dual-cascade-start*/");
    } finally {
      dual.dispose();
    }
    expect(THREE.ShaderChunk.lights_fragment_begin).not.toContain("/*dual-cascade-start*/");

    shareSkyLight();
    unshareSkyLight();
    const csmOnly = createCascadedSun(scene, cam, { cascades: 2, shadowMapSize: 256 });
    csmOnly.dispose();
    expect(THREE.ShaderChunk.lights_fragment_begin).not.toContain("/*dual-cascade-start*/");
  });

  test("createDualHdriSky disposes fallbackCrisp, crispLoaded, and all loaded skies if averageUpperSky throws", async () => {
    const renderer = makeMinimalRenderer();
    const goodData = new Float32Array(32 * 16 * 4).fill(0.5);
    const goodHdr = new THREE.DataTexture(goodData, 32, 16, THREE.RGBAFormat, THREE.FloatType);
    goodHdr.image = { width: 32, height: 16, data: goodData };
    const badData = new Float32Array(0);
    const badHdr = new THREE.DataTexture(badData, 0, 0, THREE.RGBAFormat, THREE.FloatType);
    badHdr.image = { width: 0, height: 0, data: badData };
    const crispTex = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);

    const goodDisposed = countDisposes(goodHdr);
    const badDisposed = countDisposes(badHdr);
    const crispDisposed = countDisposes(crispTex);
    let pmremDisposed = 0;

    const origHdr = HDRLoader.prototype.loadAsync;
    const origTexLoad = THREE.TextureLoader.prototype.loadAsync;
    const origFromEq = THREE.PMREMGenerator.prototype.fromEquirectangular;
    const origPmremDispose = THREE.PMREMGenerator.prototype.dispose;
    const origTexDispose = THREE.Texture.prototype.dispose;
    const disposedTextures = new Set<THREE.Texture>();

    HDRLoader.prototype.loadAsync = (async (url: string) =>
      url.includes("empty") ? badHdr : goodHdr) as typeof HDRLoader.prototype.loadAsync;
    THREE.TextureLoader.prototype.loadAsync = (async () =>
      crispTex) as typeof THREE.TextureLoader.prototype.loadAsync;
    THREE.PMREMGenerator.prototype.fromEquirectangular = () => {
      const rt = new THREE.WebGLRenderTarget(16, 16);
      rt.addEventListener("dispose", () => void pmremDisposed++);
      return rt;
    };
    THREE.PMREMGenerator.prototype.dispose = () => {};
    THREE.Texture.prototype.dispose = function (this: THREE.Texture) {
      disposedTextures.add(this);
      return origTexDispose.call(this);
    };

    try {
      await expect(
        createDualHdriSky(renderer, {
          crispUrl: "test://crisp.png",
          skies: {
            day: { url: "test://good.hdr" },
            empty: { url: "test://empty.hdr" },
          },
        }),
      ).rejects.toThrow(/averageUpperSky/);

      expect([pmremDisposed, goodDisposed(), badDisposed(), crispDisposed()]).toEqual([2, 1, 1, 1]);
      const fallbackDisposed = [...disposedTextures].some(
        (t) =>
          t !== goodHdr &&
          t !== badHdr &&
          t !== crispTex &&
          t instanceof THREE.DataTexture &&
          t.format === THREE.RedFormat,
      );
      expect(fallbackDisposed).toBe(true);
    } finally {
      HDRLoader.prototype.loadAsync = origHdr;
      THREE.TextureLoader.prototype.loadAsync = origTexLoad;
      THREE.PMREMGenerator.prototype.fromEquirectangular = origFromEq;
      THREE.PMREMGenerator.prototype.dispose = origPmremDispose;
      THREE.Texture.prototype.dispose = origTexDispose;
    }
  });
});
