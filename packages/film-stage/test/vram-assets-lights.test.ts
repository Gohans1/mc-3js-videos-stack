import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import type { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import {
  loadModel,
  loadSky,
  loadSurface,
  loadTexture,
  setSurfaceTextureLoader,
} from "../src/assets";
import { createPolishedProbe, prewarmShaders } from "../src/bounce";
import { bakeToStaticTexture, createPhotoSnapshot } from "../src/canvas";
import { bakeTreeImpostorAtlas, type ImpostorSubject } from "../src/forest";
import { createTreeImpostorAtlas } from "../src/grass";
import { applyLightingRig, createLightingRig, lightsAt } from "../src/lights";
import { loadRealModel } from "../src/lookdev";
import { createAcaciaTree, createSpruceTree } from "../src/nature";
import { createParticleField, createWaterSplashes } from "../src/particles";
import { createCarPaintMaterial, createMacroMaterial } from "../src/pbr-presets";
import { gpuResidency } from "../src/set-kit";
import { createDualHdriSky } from "../src/sky";
import {
  applyGrazingSilhouetteFade,
  applyJointedGrout,
  applyRoadPaint,
  applyWeatherStreaks,
  createRoomGlass,
} from "../src/surfaces";

function makeStubRenderer(w = 1280, h = 720) {
  let currentTarget: THREE.WebGLRenderTarget | null = null;
  let clearColor = new THREE.Color(0x000000);
  let clearAlpha = 1;
  const boundTargets: (THREE.WebGLRenderTarget | null)[] = [];
  const renderer = {
    capabilities: { getMaxAnisotropy: () => 8 },
    shadowMap: { enabled: true, autoUpdate: true },
    toneMapping: THREE.NoToneMapping,
    autoClear: true,
    getRenderTarget: () => currentTarget,
    setRenderTarget(t: THREE.WebGLRenderTarget | null) {
      currentTarget = t;
      boundTargets.push(t);
    },
    getClearColor: (out: THREE.Color) => out.copy(clearColor),
    getClearAlpha: () => clearAlpha,
    setClearColor(c: THREE.ColorRepresentation, a = 1) {
      clearColor.set(c);
      clearAlpha = a;
    },
    getViewport: (out: THREE.Vector4) => out.set(0, 0, w, h),
    setViewport() {},
    getScissor: (out: THREE.Vector4) => out.set(0, 0, w, h),
    setScissor() {},
    getScissorTest: () => false,
    setScissorTest() {},
    clear() {},
    render() {},
    compileAsync: async () => {},
  } as unknown as THREE.WebGLRenderer;
  return { renderer, boundTargets };
}

describe("VRAM lossless fixes: Shadows, Static Bakes, Sky, Assets, Residency & Shaders", () => {
  test("LightingRig preserves custom practical shadow.mapSize without thrashing and disposes shadow.map on retire", () => {
    const scene = new THREE.Scene();
    const rig = createLightingRig(scene, { practicalShadowMapSize: 2048 });
    const sample1 = lightsAt(
      [
        {
          t: 0,
          practicals: [
            {
              id: "spot-a",
              kind: "spot",
              at: [0, 3, 0],
              target: [0, 0, 0],
              color: "#ffffff",
              intensity: 5,
              castShadow: true,
            },
          ],
        },
      ],
      0,
    );
    applyLightingRig(rig, sample1, 0);
    const spot = rig.practicals.get("spot-a")!.light as THREE.SpotLight;
    expect(spot.shadow.mapSize.x).toBe(2048);

    const rigDefault = createLightingRig(scene);
    applyLightingRig(rigDefault, sample1, 0);
    const spot2 = rigDefault.practicals.get("spot-a")!.light as THREE.SpotLight;
    spot2.shadow.mapSize.set(2048, 2048);
    const fakeMap = new THREE.WebGLRenderTarget(2048, 2048);
    let mapDisposed = 0;
    fakeMap.addEventListener("dispose", () => mapDisposed++);
    spot2.shadow.map = fakeMap;

    applyLightingRig(rigDefault, sample1, 0.01);
    expect(spot2.shadow.mapSize.x).toBe(2048);
    expect(mapDisposed).toBe(0);
    expect(spot2.shadow.map).toBe(fakeMap);

    const emptySample = lightsAt([{ t: 0, practicals: [] }], 0);
    applyLightingRig(rigDefault, emptySample, 0.02);
    expect(mapDisposed).toBe(1);
    expect(spot2.shadow.map).toBeNull();

    rig.dispose();
    rigDefault.dispose();
  });

  test("bakeToStaticTexture resolves MSAA into a non-MSAA depthless static RT and disposes temp RT", async () => {
    const { renderer, boundTargets } = makeStubRenderer(512, 512);
    let tempRt: THREE.WebGLRenderTarget | null = null;
    let tempDisposed = false;
    const baked = bakeToStaticTexture(
      renderer,
      256,
      128,
      (rt) => {
        tempRt = rt;
        rt.addEventListener("dispose", () => {
          tempDisposed = true;
        });
        expect(rt.samples).toBe(4);
        expect(rt.depthBuffer).toBe(true);
      },
      { samples: 4 },
    );

    expect(tempRt).not.toBeNull();
    expect(tempDisposed).toBe(true);
    const finalRt = boundTargets.find((t) => t && t !== tempRt) as THREE.WebGLRenderTarget;
    expect(finalRt.samples).toBe(0);
    expect(finalRt.depthBuffer).toBe(false);
    expect(baked.texture).toBe(finalRt.texture);
    baked.dispose();

    boundTargets.length = 0;
    const snap = await createPhotoSnapshot(renderer, 128, 64, () => {
      const c = new THREE.PerspectiveCamera(45, 2, 0.1, 10);
      c.position.set(0, 0, 2);
      return c;
    });
    const snapRt = boundTargets.find((t) => t && t.texture === snap.texture)!;
    expect(snapRt.samples).toBe(0);
    expect(snapRt.depthBuffer).toBe(false);
    snap.dispose();

    const subject: ImpostorSubject = {
      name: "tree",
      parts: [{ geometry: new THREE.BoxGeometry(1, 2, 1), material: new THREE.MeshStandardMaterial() }],
      height: 2,
      width: 1,
    };
    boundTargets.length = 0;
    const atlas = bakeTreeImpostorAtlas(renderer, [subject], { around: 4, tilts: [10, 40], cellSize: 32, samples: 4 });
    const colourRt = boundTargets.find((t) => t && t.texture === atlas.colour)!;
    const normalRt = boundTargets.find((t) => t && t.texture === atlas.normal)!;
    expect([colourRt.samples, colourRt.depthBuffer, normalRt.samples, normalRt.depthBuffer]).toEqual([0, false, 0, false]);
    atlas.dispose();
    subject.parts[0]!.geometry.dispose();
    subject.parts[0]!.material.dispose();

    const treeMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshStandardMaterial());
    boundTargets.length = 0;
    const grassAtlas = createTreeImpostorAtlas(treeMesh, { renderer, atlasSize: 64, gridSize: 2 });
    const grassRt = boundTargets.find((t) => t && t.texture === grassAtlas.texture)!;
    expect([grassRt.samples, grassRt.depthBuffer]).toEqual([0, false]);
    grassAtlas.dispose();
    treeMesh.geometry.dispose();
    (treeMesh.material as THREE.Material).dispose();
  });

  test("loadTexture & loadSurface cache without bumping source.version, support KTX2, and loadModel caches sanitized templates", async () => {
    let ktxCalls = 0;
    const fakeKtxTex = new THREE.CompressedTexture([], 4, 4);
    fakeKtxTex.source.version = 1;
    const fakeKtxLoader = {
      loadAsync: async (_url: string) => {
        ktxCalls++;
        return fakeKtxTex;
      },
    } as unknown as KTX2Loader;

    setSurfaceTextureLoader(fakeKtxLoader);
    try {
      const t1 = await loadTexture("https://example.invalid/wood-test.ktx2", { srgb: true });
      const t2 = await loadTexture("https://example.invalid/wood-test.ktx2", {
        srgb: true,
        repeat: [2, 2],
      });
      expect(ktxCalls).toBe(1);
      expect(t1.source).toBe(t2.source);
      expect(t1.source.version).toBe(1);
      expect(t2.repeat.toArray()).toEqual([2, 2]);
      t1.dispose();
      t2.dispose();
    } finally {
      setSurfaceTextureLoader(null);
    }

    const origLoadAsync = THREE.TextureLoader.prototype.loadAsync;
    let loadCount = 0;
    THREE.TextureLoader.prototype.loadAsync = async () => {
      loadCount++;
      const tex = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
      tex.needsUpdate = true;
      return tex;
    };
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ map: "albedo.jpg", tile: [1, 1] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    try {
      const m1 = await loadSurface("https://example.invalid/surf-vram-test/");
      const vAfter1 = m1.map!.source.version;
      const m2 = await loadSurface("https://example.invalid/surf-vram-test/");
      expect(loadCount).toBe(1);
      expect(m2.map!.source).toBe(m1.map!.source);
      expect(m2.map!.source.version).toBe(vAfter1);
      m1.dispose();
      m2.dispose();
    } finally {
      THREE.TextureLoader.prototype.loadAsync = origLoadAsync;
      globalThis.fetch = origFetch;
    }

    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    const origGltf = GLTFLoader.prototype.loadAsync;
    let gltfLoads = 0;
    const sharedBaseTex = new THREE.DataTexture(new Uint8Array([200, 150, 100, 255]), 1, 1);
    GLTFLoader.prototype.loadAsync = async () => {
      gltfLoads++;
      const g = new THREE.Group();
      g.add(
        new THREE.Mesh(
          new THREE.BoxGeometry(1, 1, 1),
          new THREE.MeshStandardMaterial({ roughness: 0.01, map: sharedBaseTex }),
        ),
      );
      return { scene: g, animations: [] } as never;
    };
    try {
      const a = await loadModel("https://example.invalid/cached-sanitized.glb", { sanitize: true });
      const b = await loadModel("https://example.invalid/cached-sanitized.glb", { sanitize: true });
      expect(gltfLoads).toBe(1);
      const meshA = a.children[0] as THREE.Mesh;
      const meshB = b.children[0] as THREE.Mesh;
      const matA = meshA.material as THREE.MeshStandardMaterial;
      const matB = meshB.material as THREE.MeshStandardMaterial;
      expect(matA.roughness).toBeGreaterThanOrEqual(0.15);
      expect(meshA.geometry).toBe(meshB.geometry);
      expect(matA.map).toBe(matB.map);
      expect(matA).not.toBe(matB);
      matA.roughness = 0.91;
      expect(matB.roughness).not.toBeCloseTo(0.91, 2);

      const rA = await loadRealModel("https://example.invalid/cached-real.glb", "a", { realism: { weathering: { dust: 0.4 } } });
      const rB = await loadRealModel("https://example.invalid/cached-real.glb", "b", { realism: false });
      const rC = await loadRealModel("https://example.invalid/cached-real.glb", "c", { realism: { heightFog: { density: 0.05 } } });
      const rMatA = (rA.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
      const rMatB = (rB.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
      const rMatC = (rC.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
      expect(rMatA.map).toBe(rMatB.map);
      expect(rMatA.customProgramCacheKey()).not.toBe(rMatB.customProgramCacheKey());
      expect(rMatC.customProgramCacheKey()).not.toBe(rMatA.customProgramCacheKey());
      expect(rMatC.customProgramCacheKey()).not.toBe(rMatB.customProgramCacheKey());
    } finally {
      GLTFLoader.prototype.loadAsync = origGltf;
      sharedBaseTex.dispose();
    }
  });

  test("loadSky skips/disposes equirect when backdrop is none and createDualHdriSky downscales lightEquirect & disposes tintPmrem", async () => {
    const w = 2048;
    const h = 1024;
    const makeHdr = () => {
      const data = new Float32Array(w * h * 4);
      data.fill(0.25);
      data[40] = 600;
      data[41] = 550;
      data[42] = 500;
      const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
      tex.image = { width: w, height: h, data };
      return tex;
    };

    const origHdr = HDRLoader.prototype.loadAsync;
    const origPmrem = THREE.PMREMGenerator.prototype.fromEquirectangular;
    const origPmremDispose = THREE.PMREMGenerator.prototype.dispose;
    let pmremDisposes = 0;
    HDRLoader.prototype.loadAsync = async () => makeHdr();
    THREE.PMREMGenerator.prototype.fromEquirectangular = () => {
      const cube = new THREE.CubeTexture();
      return { texture: cube, dispose() {} } as unknown as THREE.WebGLRenderTarget;
    };
    THREE.PMREMGenerator.prototype.dispose = () => {
      pmremDisposes++;
    };

    const { renderer } = makeStubRenderer(1280, 720);
    try {
      const skyNone = await loadSky(renderer, "none-test.hdr", { backdrop: "none", sun: "key", keepEquirect: false });
      expect((skyNone.equirect.image as { data: unknown }).data).toBeNull();
      skyNone.dispose();

      const skyKeep = await loadSky(renderer, "keep-test.hdr", {
        backdrop: "none",
        sun: "key",
        keepEquirect: true,
        keepLightEquirect: true,
        lightEquirectMaxWidth: 512,
      });
      expect(skyKeep.equirect.source.data).not.toBeNull();
      expect((skyKeep.lightEquirect!.image as { width: number }).width).toBe(512);
      expect((skyKeep.lightEquirect!.image as { height: number }).height).toBe(256);
      skyKeep.dispose();

      pmremDisposes = 0;
      const dual = await createDualHdriSky(renderer, {
        skies: {
          day: { url: "day.hdr", tint: "#ffffff" },
          night: { url: "night.hdr", tint: "#3060ff" },
        },
        groundBounce: false,
      });
      const pmremAfterLoad = pmremDisposes;
      dual.set(
        new THREE.Scene(),
        {
          from: "day",
          to: "night",
          mix: 1,
          turnFrom: 0,
          turnTo: 0,
          gainFrom: 1,
          gainTo: 1,
          tintTo: "#3060ff",
          haze: "#101820",
          hazeAmount: 0,
        },
        1,
      );
      expect(pmremDisposes).toBe(pmremAfterLoad);
      dual.dispose();
      expect(pmremDisposes).toBe(pmremAfterLoad + 1);
    } finally {
      HDRLoader.prototype.loadAsync = origHdr;
      THREE.PMREMGenerator.prototype.fromEquirectangular = origPmrem;
      THREE.PMREMGenerator.prototype.dispose = origPmremDispose;
    }
  });

  test("gpuResidency.empty() evicts all bands and resets active state; prewarmShaders compiles into 4x4 HalfFloat target", async () => {
    const disposed = new Set<string>();
    const texA = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1);
    const texB = new THREE.DataTexture(new Uint8Array([0, 255, 0, 255]), 1, 1);
    const geoA = new THREE.BoxGeometry(1, 1, 1);
    const geoB = new THREE.BoxGeometry(1, 1, 1);
    texA.addEventListener("dispose", () => disposed.add("texA"));
    texB.addEventListener("dispose", () => disposed.add("texB"));
    geoA.addEventListener("dispose", () => disposed.add("geoA"));
    geoB.addEventListener("dispose", () => disposed.add("geoB"));

    const mA = new THREE.Mesh(geoA, new THREE.MeshStandardMaterial({ map: texA }));
    const mB = new THREE.Mesh(geoB, new THREE.MeshStandardMaterial({ map: texB }));
    mB.position.x = 100;
    const root = new THREE.Group();
    root.add(mA, mB);

    const residency = gpuResidency(root, [0, 100]);
    residency(new THREE.Vector3(0, 0, 0));
    expect(disposed.has("texB")).toBe(true);
    expect(disposed.has("texA")).toBe(false);

    residency.empty();
    expect(disposed.has("texA")).toBe(true);
    expect(disposed.has("geoA")).toBe(true);
    expect(disposed.has("geoB")).toBe(true);

    const { renderer, boundTargets } = makeStubRenderer(640, 360);
    let compiled = false;
    let targetDuringCompile: THREE.WebGLRenderTarget | null = null;
    renderer.compileAsync = (async () => {
      compiled = true;
      targetDuringCompile = renderer.getRenderTarget();
    }) as unknown as THREE.WebGLRenderer["compileAsync"];

    await prewarmShaders(renderer, new THREE.Scene(), new THREE.PerspectiveCamera());
    expect(compiled).toBe(true);
    expect(targetDuringCompile!.width).toBe(4);
    expect(targetDuringCompile!.height).toBe(4);
    expect(targetDuringCompile!.texture.type).toBe(THREE.HalfFloatType);
    expect(renderer.getRenderTarget()).toBeNull();
    expect(boundTargets.length).toBeGreaterThanOrEqual(2);
  });

  test("7 shader hooks use static customProgramCacheKey with uniforms across parameter changes", () => {
    const checkSameKey = (a: THREE.Material, b: THREE.Material) => {
      expect(a.customProgramCacheKey()).toBe(b.customProgramCacheKey());
      a.dispose();
      b.dispose();
    };
    checkSameKey(
      createRoomGlass({ roomDepth: 2.5, emissiveGain: 0.4 }),
      createRoomGlass({ roomDepth: 5.0, emissiveGain: 1.2 }),
    );
    checkSameKey(
      applyWeatherStreaks(new THREE.MeshStandardMaterial(), { streakStrength: 0.2, sootStrength: 0.3 }),
      applyWeatherStreaks(new THREE.MeshStandardMaterial(), { streakStrength: 0.9, sootStrength: 0.8 }),
    );
    checkSameKey(
      applyJointedGrout(new THREE.MeshStandardMaterial(), { slabSize: 1.0, stripWidth: 0.002, groutColor: "#332211" }),
      applyJointedGrout(new THREE.MeshStandardMaterial(), { slabSize: 2.4, stripWidth: 0.005, groutColor: "#998877" }),
    );
    checkSameKey(
      applyRoadPaint(new THREE.MeshStandardMaterial(), { laneWidth: 3.0, laneCount: 2, roadHalfWidth: 8.0 }),
      applyRoadPaint(new THREE.MeshStandardMaterial(), { laneWidth: 3.8, laneCount: 6, roadHalfWidth: 14.0 }),
    );
    checkSameKey(
      applyGrazingSilhouetteFade(new THREE.MeshStandardMaterial(), { low: 0.05, high: 0.25 }),
      applyGrazingSilhouetteFade(new THREE.MeshStandardMaterial(), { low: 0.15, high: 0.65 }),
    );
    const bounds = {
      boxMin: new THREE.Vector3(-2, 0, -2),
      boxMax: new THREE.Vector3(2, 3, 2),
      probePos: new THREE.Vector3(0, 1.5, 0),
    };
    checkSameKey(
      createPolishedProbe(new THREE.MeshStandardMaterial(), bounds, { irradianceScale: 0.2, zeroDirectSpecular: true }),
      createPolishedProbe(new THREE.MeshStandardMaterial(), bounds, { irradianceScale: 0.7, zeroDirectSpecular: false }),
    );
    const spA = createWaterSplashes({ maxSplashes: 8, dropsPerSplash: 20 });
    const spB = createWaterSplashes({ maxSplashes: 24, dropsPerSplash: 20 });
    expect(((spA.group.children[0] as THREE.Mesh).material as THREE.Material).customProgramCacheKey()).toBe(
      ((spB.group.children[0] as THREE.Mesh).material as THREE.Material).customProgramCacheKey(),
    );
    spA.dispose();
    spB.dispose();
  });

  test("procedural textures in nature, particles, and pbr-presets share cached instances safely across disposal", () => {
    const tA = createAcaciaTree({ seed: 11, crown: "dome" });
    const tB = createAcaciaTree({ seed: 11, crown: "dome" });
    expect(tA.wood.material.map).toBe(tB.wood.material.map);
    expect(tA.leaf.material.map).toBe(tB.leaf.material.map);
    let leafDisposed = 0;
    tA.leaf.material.map!.addEventListener("dispose", () => leafDisposed++);
    tA.dispose();
    expect(leafDisposed).toBe(0);
    tB.dispose();
    expect(leafDisposed).toBe(1);

    const spA = createSpruceTree({ seed: 21 });
    const spB = createSpruceTree({ seed: 21 });
    expect(spA.leaf.material.map).toBe(spB.leaf.material.map);
    spA.dispose();
    spB.dispose();

    const pA = createParticleField({ preset: "dust-motes", count: 8 });
    const pB = createParticleField({ preset: "dust-motes", count: 8 });
    expect((pA.mesh.material as THREE.MeshBasicMaterial).map).toBe(
      (pB.mesh.material as THREE.MeshBasicMaterial).map,
    );
    pA.dispose();
    pB.dispose();

    const carA = createCarPaintMaterial({ flakeTextureSize: 64, seed: 7 });
    const carB = createCarPaintMaterial({ flakeTextureSize: 64, seed: 7 });
    expect(carA.normalMap).toBe(carB.normalMap);
    carA.dispose();
    carB.dispose();

    const clothA = createMacroMaterial("cloth", { textureSize: 32, seed: 9 });
    const clothB = createMacroMaterial("cloth", { textureSize: 32, seed: 9 });
    expect(clothA.map).toBe(clothB.map);
    expect(clothA.normalMap).toBe(clothB.normalMap);
    expect(clothA.roughnessMap).toBe(clothB.roughnessMap);
    clothA.dispose();
    clothB.dispose();
  });
});
