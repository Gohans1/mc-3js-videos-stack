import { describe, expect, test } from "bun:test";
import * as THREE from "three";
// @ts-expect-error: three-vdb-loader/sequence ships ESM without TypeScript declarations
import { VDBSequenceLoader } from "three-vdb-loader/sequence";

import { createSpotBounceRSM } from "../src/bounce";
import { applyLightingRig, createDualCascadeSun, createLightingRig, lightsAt } from "../src/lights";
import { addMaterialHook, hasMaterialHook, removeMaterialHook } from "../src/material-hooks";
import { carveOut, gpuResidency, stripBelow } from "../src/set-kit";
import { createCascadedSun } from "../src/shadows";
import { createVdbVolume } from "../src/vdb";

function countDisposes(target: THREE.EventDispatcher): () => number {
  let count = 0;
  target.addEventListener("dispose", () => void count++);
  return () => count;
}

function makeFakeShader(): THREE.WebGLProgramParametersWithUniforms {
  return {
    shaderID: "standard",
    shaderName: "MeshStandardMaterial",
    uniforms: {},
    vertexShader: "#include <common>\n#include <begin_vertex>",
    fragmentShader: "#include <common>\n#include <lights_fragment_end>",
    defines: {},
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
}

function makeStubRenderer(onRender?: (scene: THREE.Scene) => void) {
  let currentTarget: THREE.WebGLRenderTarget | null = null;
  let clearAlpha = 1;
  const clearColor = new THREE.Color(0x000000);
  return {
    capabilities: { isWebGL2: true, maxTextureSize: 4096, getMaxAnisotropy: () => 8 },
    shadowMap: { enabled: true, autoUpdate: true, needsUpdate: false },
    autoClear: true,
    getRenderTarget: () => currentTarget,
    setRenderTarget: (t: THREE.WebGLRenderTarget | null) => void (currentTarget = t),
    getClearColor: (out: THREE.Color) => out.copy(clearColor),
    getClearAlpha: () => clearAlpha,
    setClearColor(c: THREE.ColorRepresentation, a = 1) {
      clearColor.set(c);
      clearAlpha = a;
    },
    clear() {},
    render: (scene: THREE.Scene) => onRender?.(scene),
  } as unknown as THREE.WebGLRenderer;
}

describe("Wave-17 film-stage VRAM & lifecycle fixes", () => {
  test("createCascadedSun.dispose preserves post-CSM addMaterialHook & raw chains, clears stale CSM cache key, and restores prev", () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const renderer = makeStubRenderer();
    const dual = createDualCascadeSun({ mapSize: 512 });
    const sun = createCascadedSun(scene, cam, { cascades: 2, shadowMapSize: 256 });

    const matHooked = new THREE.MeshStandardMaterial();
    sun.setupMaterial(matHooked);
    expect(matHooked.defines?.USE_CSM).toBe(1);
    expect(matHooked.customProgramCacheKey()).toContain("csm:");

    let postHookRuns = 0;
    addMaterialHook(matHooked, {
      id: "post-fog",
      key: "height-fog",
      onBeforeCompile(shader) {
        postHookRuns++;
        shader.fragmentShader += "\n#define POST_FOG_ACTIVE 1";
      },
    });
    const shaderBefore = makeFakeShader();
    matHooked.onBeforeCompile(shaderBefore, renderer);
    expect(shaderBefore.uniforms.CSM_cascades).toBeDefined();
    expect(shaderBefore.fragmentShader).toContain("POST_FOG_ACTIVE");

    const prevCompile: THREE.Material["onBeforeCompile"] = (shader) => {
      shader.fragmentShader += "\n#define PRE_HOOK 1";
    };
    const matWithPrev = new THREE.MeshStandardMaterial();
    matWithPrev.onBeforeCompile = prevCompile;
    sun.setupMaterial(matWithPrev);

    const matPlain = new THREE.MeshStandardMaterial();
    sun.setupMaterial(matPlain);

    const matRawPost = new THREE.MeshStandardMaterial();
    sun.setupMaterial(matRawPost);
    const csmInstalledRaw = matRawPost.onBeforeCompile;
    let rawPostRuns = 0;
    matRawPost.onBeforeCompile = function (shader, r) {
      csmInstalledRaw.call(this, shader, r);
      rawPostRuns++;
      shader.fragmentShader += "\n#define RAW_POST 1";
    };

    const csmShadow = sun.lights[0]!.shadow as THREE.DirectionalLightShadow & {
      mapPass?: THREE.WebGLRenderTarget | null;
    };
    const csmMap = new THREE.WebGLRenderTarget(256, 256);
    csmMap.depthTexture = new THREE.DepthTexture(256, 256);
    const csmPass = new THREE.WebGLRenderTarget(256, 256);
    csmPass.depthTexture = new THREE.DepthTexture(256, 256);
    csmShadow.map = csmMap;
    csmShadow.mapPass = csmPass;
    const csmShadowCounts = [csmMap, csmMap.depthTexture, csmPass, csmPass.depthTexture].map(countDisposes);

    sun.dispose();

    expect(csmShadowCounts.map((fn) => fn())).toEqual([1, 1, 1, 1]);
    expect([csmShadow.map, csmShadow.mapPass]).toEqual([null, null]);
    expect(THREE.ShaderChunk.lights_fragment_begin).toContain("/*dual-cascade-start*/");
    expect(matHooked.defines?.USE_CSM).toBeUndefined();
    expect(hasMaterialHook(matHooked, "post-fog")).toBe(true);
    expect(matHooked.customProgramCacheKey()).toContain("height-fog");
    expect(matHooked.customProgramCacheKey()).not.toContain("csm:");

    const shaderAfter = makeFakeShader();
    matHooked.onBeforeCompile(shaderAfter, renderer);
    expect(shaderAfter.uniforms.CSM_cascades).toBeUndefined();
    expect(shaderAfter.fragmentShader).toContain("POST_FOG_ACTIVE");
    expect(postHookRuns).toBe(2);

    expect(removeMaterialHook(matHooked, "post-fog")).toBe(true);
    expect(hasMaterialHook(matHooked, "post-fog")).toBe(false);
    expect(matHooked.onBeforeCompile).toBe(THREE.Material.prototype.onBeforeCompile);
    expect(matWithPrev.onBeforeCompile).toBe(prevCompile);
    expect(matPlain.onBeforeCompile).toBe(THREE.Material.prototype.onBeforeCompile);

    const rawShaderAfter = makeFakeShader();
    matRawPost.onBeforeCompile(rawShaderAfter, renderer);
    expect([rawPostRuns, rawShaderAfter.uniforms.CSM_cascades]).toEqual([1, undefined]);
    expect(rawShaderAfter.fragmentShader).toContain("RAW_POST");

    dual.dispose();
    for (const m of [matHooked, matWithPrev, matPlain, matRawPost]) m.dispose();
  });

  test("gpuResidency skips shared/cached/ImageBitmap/custom-dispose resources and deduplicates cross-band evictions", () => {
    const geo0 = new THREE.BoxGeometry(1, 1, 1);
    const crossGeo = new THREE.BoxGeometry(1, 1, 1);
    const sharedGeo = Object.assign(new THREE.BoxGeometry(1, 1, 1), { userData: { shared: true } });
    const cachedGeo = Object.assign(new THREE.BoxGeometry(1, 1, 1), { userData: { cached: true } });

    const px = (r: number, g: number, b: number) => new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
    const tex0 = px(255, 0, 0);
    const crossTex = px(0, 255, 0);
    const sharedTex = Object.assign(px(0, 0, 255), { userData: { shared: true } });
    const cachedTex = Object.assign(px(255, 255, 0), { userData: { cached: true } });
    const bitmapFlagTex = Object.assign(px(255, 0, 255), { userData: { isImageBitmap: true } });
    let bitmapClosed = 0;
    const closeableTex = new THREE.Texture({
      width: 2,
      height: 2,
      close: () => void bitmapClosed++,
    } as unknown as HTMLImageElement);
    const customDisposeTex = px(0, 255, 255);
    let customDisposeCalls = 0;
    customDisposeTex.dispose = function (this: THREE.Texture) {
      customDisposeCalls++;
      THREE.Texture.prototype.dispose.call(this);
    };

    const [g0C, cgC, sgC, kagC, t0C, ctC, stC, katC, bfC, clC] = [
      geo0, crossGeo, sharedGeo, cachedGeo, tex0, crossTex, sharedTex, cachedTex, bitmapFlagTex, closeableTex,
    ].map(countDisposes) as [
      () => number, () => number, () => number, () => number, () => number,
      () => number, () => number, () => number, () => number, () => number,
    ];

    const m0 = new THREE.Mesh(geo0, new THREE.MeshStandardMaterial({ map: tex0 }));
    const m1a = new THREE.Mesh(
      crossGeo,
      new THREE.MeshStandardMaterial({ map: crossTex, normalMap: sharedTex, roughnessMap: cachedTex, emissiveMap: bitmapFlagTex }),
    );
    const m1b = new THREE.Mesh(sharedGeo, new THREE.MeshStandardMaterial({ map: closeableTex, alphaMap: customDisposeTex }));
    const m2a = new THREE.Mesh(crossGeo, new THREE.MeshStandardMaterial({ map: crossTex }));
    const m2b = new THREE.Mesh(cachedGeo, new THREE.MeshStandardMaterial());
    m1a.position.x = m1b.position.x = 100;
    m2a.position.x = m2b.position.x = 200;

    const residency = gpuResidency(new THREE.Group().add(m0, m1a, m1b, m2a, m2b), [0, 100, 200]);
    const protectedCounts = () => [sgC(), kagC(), stC(), katC(), bfC(), clC(), bitmapClosed, customDisposeCalls];

    expect(residency(new THREE.Vector3(0, 0, 0))).toBe(0);
    expect([cgC(), ctC(), g0C(), t0C()]).toEqual([1, 1, 0, 0]);
    expect(protectedCounts()).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);

    residency.empty();
    expect([g0C(), t0C()]).toEqual([1, 1]);
    expect(protectedCounts()).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  test("createSpotBounceRSM.update reuses cached MeshLambertMaterials in-place and disposes them only on rsm.dispose", () => {
    const origMatDispose = THREE.Material.prototype.dispose;
    const disposedMats: THREE.Material[] = [];
    THREE.Material.prototype.dispose = function (this: THREE.Material) {
      disposedMats.push(this);
      return origMatDispose.call(this);
    };

    const scene = new THREE.Scene();
    const spot = new THREE.SpotLight(0xffffff, 4, 20, Math.PI / 4);
    spot.position.set(0, 4, 0);
    scene.add(spot, spot.target);

    const mapTex = new THREE.DataTexture(new Uint8Array([200, 120, 80, 255]), 1, 1);
    const emisTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const matA = new THREE.MeshStandardMaterial({ name: "wall", color: 0xcc8844, map: mapTex, emissive: 0x221100, emissiveIntensity: 0.75 });
    const matB = new THREE.MeshStandardMaterial({ name: "lamp", color: 0xffffff, emissive: 0xffaa33, emissiveMap: emisTex, emissiveIntensity: 3 });
    const glassMat = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.3 });

    const geo = new THREE.BoxGeometry(1, 1, 1);
    const meshA1 = new THREE.Mesh(geo, matA);
    const meshA2 = new THREE.Mesh(geo, matA);
    const meshB = new THREE.Mesh(geo, matB);
    const glass = new THREE.Mesh(geo, glassMat);
    scene.add(meshA1, meshA2, meshB, glass);

    let capA1: THREE.Material | null = null;
    let capA2: THREE.Material | null = null;
    let capB: THREE.Material | null = null;
    let glassVis = true;
    const renderer = makeStubRenderer((renderedScene) => {
      if (renderedScene !== scene) return;
      capA1 = meshA1.material as THREE.Material;
      capA2 = meshA2.material as THREE.Material;
      capB = meshB.material as THREE.Material;
      glassVis = glass.visible;
    });

    const rsm = createSpotBounceRSM({ size: 16 });
    try {
      disposedMats.length = 0;
      rsm.update(renderer, scene, spot);

      expect([glassVis, glass.visible]).toEqual([false, true]);
      expect([meshA1.material, meshA2.material, meshB.material]).toEqual([matA, matA, matB]);
      expect(capA1).toBeInstanceOf(THREE.MeshLambertMaterial);
      expect(capA1).toBe(capA2);
      expect(capB).toBeInstanceOf(THREE.MeshLambertMaterial);
      expect(disposedMats.length).toBe(0);

      const lamA = capA1 as unknown as THREE.MeshLambertMaterial;
      const lamB = capB as unknown as THREE.MeshLambertMaterial;
      expect([lamA.color.getHex(), lamA.map, lamA.emissiveIntensity, lamB.emissiveIntensity]).toEqual([0xcc8844, mapTex, 0.75, 0]);

      matA.color.setHex(0x336699);
      matA.emissiveIntensity = 1.5;
      const v0 = lamA.version;
      const before2 = new THREE.MeshBasicMaterial();
      rsm.update(renderer, scene, spot);
      const after2 = new THREE.MeshBasicMaterial();
      expect(after2.id - before2.id - 1).toBe(0);
      expect([capA1, lamA.color.getHex(), lamA.emissiveIntensity, lamA.version, disposedMats.length]).toEqual([lamA, 0x336699, 1.5, v0, 0]);
      before2.dispose();
      after2.dispose();

      matA.side = THREE.DoubleSide;
      matA.alphaTest = 0.4;
      rsm.update(renderer, scene, spot);
      expect([lamA.side, lamA.alphaTest]).toEqual([THREE.DoubleSide, 0.4]);
      expect(lamA.version).toBeGreaterThan(v0);

      disposedMats.length = 0;
      rsm.dispose();
      expect(disposedMats.filter((m) => m instanceof THREE.MeshLambertMaterial)).toEqual([lamA, lamB]);
      rsm.dispose();
      expect(disposedMats.filter((m) => m instanceof THREE.MeshLambertMaterial).length).toBe(2);
    } finally {
      THREE.Material.prototype.dispose = origMatDispose;
      rsm.dispose();
      for (const r of [geo, mapTex, emisTex, matA, matB, glassMat]) r.dispose();
    }
  });

  test("createVdbVolume unblocks preloadAll & seekAsync on mid-flight dispose and deduplicates concurrent same-frame seekAsync", async () => {
    const origSeqLoad = VDBSequenceLoader.prototype.loadAsync;
    const makeFakeSeq = () => {
      const gridTex = new THREE.Data3DTexture(new Uint8Array(8), 2, 2, 2);
      const fetchWaiters = new Map<number, { resolve: (b: ArrayBuffer) => void; reject: (e: Error) => void }>();
      const decodeWaiters = new Map<number, { resolve: (g: unknown[]) => void; reject: (e: Error) => void }>();
      const fetchHooks = new Map<number, () => void>();
      const decodeHooks = new Map<number, () => void>();
      const fetchCalls = new Map<number, number>();
      const seq = {
        grids: [{
          name: "density",
          texture: gridTex,
          bbox: new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1)),
          transform: new THREE.Matrix4(),
          valueRange: new THREE.Vector2(0, 1),
        }],
        frameCount: 4,
        fps: 24,
        loop: true,
        current: 0,
        wanted: 0,
        cache: new Map<number, unknown[]>([[0, []]]),
        pending: new Map<number, Promise<unknown[]>>(),
        options: {},
        manifest: { valueRange: {} },
        loader: { cacheSize: 8, lookahead: 0 },
        fetched(idx: number) {
          fetchCalls.set(idx, (fetchCalls.get(idx) ?? 0) + 1);
          return new Promise<ArrayBuffer>((resolve, reject) => {
            fetchWaiters.set(idx, { resolve, reject });
            fetchHooks.get(idx)?.();
          });
        },
        decode(idx: number) {
          return new Promise<unknown[]>((resolve, reject) => {
            decodeWaiters.set(idx, { resolve, reject });
            decodeHooks.get(idx)?.();
          });
        },
        show: (idx: number) => void (seq.current = idx),
        seek() {},
        dispose: () => gridTex.dispose(),
      };
      return {
        seq,
        fetchWaiters,
        decodeWaiters,
        fetchCalls,
        onFetch: (idx: number) => new Promise<void>((r) => void fetchHooks.set(idx, r)),
        onDecode: (idx: number) => new Promise<void>((r) => void decodeHooks.set(idx, r)),
      };
    };

    try {
      const s1 = makeFakeSeq();
      const enteredFrame1 = s1.onFetch(1);
      VDBSequenceLoader.prototype.loadAsync = async () => s1.seq;
      const vdbPreload = createVdbVolume({ frames: ["f0.vdb", "f1.vdb", "f2.vdb", "f3.vdb"], fps: 24 }, { preloadAll: true });
      await enteredFrame1;
      expect(s1.fetchWaiters.has(1)).toBe(true);
      vdbPreload.dispose();
      expect(await vdbPreload.ready()).toBe(vdbPreload);
      s1.fetchWaiters.get(1)?.reject(new Error("late-reject-after-dispose"));
      await Promise.resolve();

      const s2 = makeFakeSeq();
      VDBSequenceLoader.prototype.loadAsync = async () => s2.seq;
      const vdbConc = createVdbVolume({ frames: ["f0.vdb", "f1.vdb", "f2.vdb", "f3.vdb"], fps: 24 }, { preloadAll: false });
      await vdbConc.ready();

      const enteredFetch2 = s2.onFetch(2);
      const enteredDecode2 = s2.onDecode(2);
      const seekA = vdbConc.seekAsync(2 / 24);
      const seekB = vdbConc.seekAsync(2 / 24);
      await enteredFetch2;
      expect(s2.fetchCalls.get(2)).toBe(1);
      s2.fetchWaiters.get(2)?.resolve(new ArrayBuffer(4));
      await enteredDecode2;
      s2.decodeWaiters.get(2)?.resolve([]);
      await Promise.all([seekA, seekB]);
      expect(s2.seq.current).toBe(2);

      const enteredFetch3 = s2.onFetch(3);
      const seekHung = vdbConc.seekAsync(3 / 24);
      await enteredFetch3;
      vdbConc.dispose();
      await seekHung;
    } finally {
      VDBSequenceLoader.prototype.loadAsync = origSeqLoad;
    }
  });

  test("retirePractical and syncPracticals resize dispose and null shadow.mapPass and depthTextures", () => {
    const rig = createLightingRig(new THREE.Scene(), { practicalShadowMapSize: 1024 });
    const makeSpotSample = (shadowMapSize: number) =>
      lightsAt([{
        t: 0,
        practicals: [{
          id: "key-spot", kind: "spot", at: [0, 4, 0], target: [0, 0, 0],
          color: "#ffffff", intensity: 5, castShadow: true, shadowMapSize,
        }],
      }], 0);
    applyLightingRig(rig, makeSpotSample(1024), 0);
    const spot = rig.practicals.get("key-spot")!.light as THREE.SpotLight;
    const shadow = spot.shadow as THREE.SpotLightShadow & { mapPass?: THREE.WebGLRenderTarget | null };

    const attachTargets = (size: number) => {
      const mapRt = new THREE.WebGLRenderTarget(size, size);
      mapRt.depthTexture = new THREE.DepthTexture(size, size);
      const passRt = new THREE.WebGLRenderTarget(size, size);
      passRt.depthTexture = new THREE.DepthTexture(size, size);
      spot.shadow.map = mapRt;
      shadow.mapPass = passRt;
      return [mapRt, mapRt.depthTexture, passRt, passRt.depthTexture].map(countDisposes);
    };

    const resizeCounts = attachTargets(1024);
    applyLightingRig(rig, makeSpotSample(512), 0);
    expect(resizeCounts.map((fn) => fn())).toEqual([1, 1, 1, 1]);
    expect([spot.shadow.map, shadow.mapPass]).toEqual([null, null]);

    const retireCounts = attachTargets(512);
    applyLightingRig(rig, lightsAt([{ t: 0, practicals: [] }], 0), 0);
    expect(retireCounts.map((fn) => fn())).toEqual([1, 1, 1, 1]);
    expect([spot.shadow.map, shadow.mapPass]).toEqual([null, null]);

    applyLightingRig(rig, makeSpotSample(512), 0);
    const activeSpot = rig.practicals.get("key-spot")!.light as THREE.SpotLight;
    const activeShadow = activeSpot.shadow as THREE.SpotLightShadow & { mapPass?: THREE.WebGLRenderTarget | null };
    const activeMapRt = new THREE.WebGLRenderTarget(512, 512);
    activeMapRt.depthTexture = new THREE.DepthTexture(512, 512);
    const activePassRt = new THREE.WebGLRenderTarget(512, 512);
    activePassRt.depthTexture = new THREE.DepthTexture(512, 512);
    activeSpot.shadow.map = activeMapRt;
    activeShadow.mapPass = activePassRt;
    const activeDisposeCounts = [
      activeMapRt,
      activeMapRt.depthTexture,
      activePassRt,
      activePassRt.depthTexture,
    ].map(countDisposes);
    rig.dispose();
    expect(activeDisposeCounts.map((fn) => fn())).toEqual([1, 1, 1, 1]);
    expect([activeSpot.shadow.map, activeShadow.mapPass]).toEqual([null, null]);
  });

  test("carveOut and stripBelow dispose unshared orphaned resources while sparing still-referenced, shared, and cached ones", () => {
    const matOrphan = new THREE.MeshStandardMaterial({ color: 0x111111 });
    const matStillUsed = new THREE.MeshStandardMaterial({ color: 0x222222 });
    const matShared = Object.assign(new THREE.MeshStandardMaterial({ color: 0x333333 }), { userData: { shared: true } });
    const matCached = Object.assign(new THREE.MeshStandardMaterial({ color: 0x444444 }), { userData: { cached: true } });
    const mc = [matOrphan, matStillUsed, matShared, matCached].map(countDisposes);

    const g1 = new THREE.BoxGeometry(2, 2, 2);
    const mFar = new THREE.Mesh(g1, matStillUsed);
    mFar.position.set(20, 0, 20);
    const mShared = new THREE.Mesh(g1, matShared);
    const carveRoot = new THREE.Group().add(
      new THREE.Mesh(g1, matOrphan),
      new THREE.Mesh(g1, matStillUsed),
      mFar,
      mShared,
      new THREE.Mesh(g1, matCached),
    );
    expect(carveOut(carveRoot, new THREE.Box3(new THREE.Vector3(-2, -2, -2), new THREE.Vector3(2, 2, 2)))).toBe(4);
    expect(mc.map((f) => f())).toEqual([1, 0, 0, 0]);
    expect((mShared.material as THREE.Material).userData.shared).toBeUndefined();

    const makeSlopedPlane = () => {
      const geo = new THREE.PlaneGeometry(2, 2, 1, 2);
      geo.rotateX(-Math.PI / 2);
      const pos = geo.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) pos.setY(i, pos.getZ(i) > 0 ? 1 : 0);
      return geo;
    };
    const geoOrphan = makeSlopedPlane();
    const geoStillUsed = makeSlopedPlane();
    const geoShared = Object.assign(makeSlopedPlane(), { userData: { shared: true } });
    const geoCached = Object.assign(makeSlopedPlane(), { userData: { cached: true } });
    const gc = [geoOrphan, geoStillUsed, geoShared, geoCached].map(countDisposes);

    const sMat = new THREE.MeshStandardMaterial();
    const mHigh = new THREE.Mesh(geoStillUsed, sMat);
    mHigh.position.y = 5;
    const stripRoot = new THREE.Group().add(
      new THREE.Mesh(geoOrphan, sMat),
      new THREE.Mesh(geoStillUsed, sMat),
      mHigh,
      new THREE.Mesh(geoShared, sMat),
      new THREE.Mesh(geoCached, sMat),
    );
    expect(stripBelow(stripRoot, 0.25)).toBeGreaterThan(0);
    expect(gc.map((f) => f())).toEqual([1, 0, 0, 0]);

    for (const r of [g1, sMat, matStillUsed, matShared, matCached, geoStillUsed, geoShared, geoCached]) {
      r.dispose();
    }
  });
});
