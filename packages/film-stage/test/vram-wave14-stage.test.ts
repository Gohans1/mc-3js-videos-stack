import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { loadSurface, releaseTextureCache } from "../src/assets";
import {
  bakeLightWash,
  createFootShadows,
  createRoundShade,
  disposeContactCaches,
} from "../src/contact";
import { SkinSSSPass, VolumetricFogPass } from "../src/post-optics";
import {
  createProceduralPlaster,
  createProceduralPoolTile,
  createProceduralStone,
  disposeProceduralPbrCaches,
} from "../src/procedural-pbr";
import { createVdbVolume } from "../src/vdb";

function countDisposes(target: THREE.EventDispatcher): () => number {
  let count = 0;
  target.addEventListener("dispose", () => {
    count++;
  });
  return () => count;
}

function makeMockRenderer() {
  const boundTargets: (THREE.WebGLRenderTarget | null)[] = [];
  let current: THREE.WebGLRenderTarget | null = null;
  const renderer = {
    setRenderTarget(t: THREE.WebGLRenderTarget | null) {
      current = t;
      boundTargets.push(t);
    },
    getRenderTarget: () => current,
    render() {},
  } as unknown as THREE.WebGLRenderer;
  return { renderer, boundTargets };
}

function makeMockBitmap(width = 8, height = 8) {
  let closed = 0;
  const bitmap = {
    width,
    height,
    close: () => void closed++,
  };
  return { bitmap, closed: () => closed };
}

function makeMock2dCanvas(w = 64, h = 64) {
  const noop = () => {};
  const grad = { addColorStop: noop };
  const ctx = {
    filter: "none", fillStyle: "", strokeStyle: "", globalAlpha: 1,
    clearRect: noop, fillRect: noop, createRadialGradient: () => grad,
    beginPath: noop, moveTo: noop, lineTo: noop, arc: noop, closePath: noop,
    fill: noop, save: noop, restore: noop, setTransform: noop,
  };
  return { width: w, height: h, getContext: (id: string) => (id === "2d" ? ctx : null) };
}

function withMock2dCanvas<T>(fn: () => T): T {
  const g = globalThis as { document?: unknown; OffscreenCanvas?: unknown };
  const [prevDoc, prevOff] = [g.document, g.OffscreenCanvas];
  g.document = { createElement: () => makeMock2dCanvas() };
  g.OffscreenCanvas = class {
    constructor(w: number, h: number) { return makeMock2dCanvas(w, h); }
  };
  try {
    return fn();
  } finally {
    if (prevDoc === undefined) delete g.document; else g.document = prevDoc;
    if (prevOff === undefined) delete g.OffscreenCanvas; else g.OffscreenCanvas = prevOff;
  }
}

function makeCharacterBones(includeRight: boolean): THREE.Group {
  const person = Object.assign(new THREE.Group(), { name: "Hero" });
  person.add(
    Object.assign(new THREE.Bone(), { name: "mixamorigLeftFoot" }),
    Object.assign(new THREE.Bone(), { name: "mixamorigLeftToeBase" }),
  );
  if (includeRight) {
    person.add(
      Object.assign(new THREE.Bone(), { name: "mixamorigRightFoot" }),
      Object.assign(new THREE.Bone(), { name: "mixamorigRightToeBase" }),
    );
  }
  return person;
}

describe("Wave-14 film-stage VRAM fixes", () => {
  test("SkinSSSPass and VolumetricFogPass implement getDepthTexture and dispose without destroying shared depthTexture or borrowed maps", () => {
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const depthTex = new THREE.DepthTexture(64, 64);
    const maskTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const solarTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const inputRt = new THREE.WebGLRenderTarget(64, 64);
    const outputRt = new THREE.WebGLRenderTarget(64, 64);

    const depthDisposed = countDisposes(depthTex);
    const maskDisposed = countDisposes(maskTex);
    const solarDisposed = countDisposes(solarTex);
    const inputTexDisposed = countDisposes(inputRt.texture);

    const sssStub = makeMockRenderer();
    const sss = new SkinSSSPass(cam, { strength: 0.6, maskTexture: maskTex });
    expect(sss.getDepthTexture()).toBeNull();
    sss.setDepthTexture(depthTex);
    expect(sss.getDepthTexture()).toBe(depthTex);
    sss.setSize(64, 64);
    sss.render(sssStub.renderer, inputRt, outputRt);
    const sssTemp = sssStub.boundTargets.find((t) => t !== null && t !== outputRt) ?? null;
    expect(sssTemp).not.toBeNull();
    const sssTempDisposed = countDisposes(sssTemp!);

    sss.setDepthTexture(null as unknown as THREE.Texture);
    expect(sss.getDepthTexture()).toBeNull();
    sss.setDepthTexture(depthTex);
    expect(sss.getDepthTexture()).toBe(depthTex);

    const disposedMats = new Set<THREE.Material>();
    const disposedTexs = new Set<THREE.Texture>();
    const origMatDispose = THREE.Material.prototype.dispose;
    const origTexDispose = THREE.Texture.prototype.dispose;
    THREE.Material.prototype.dispose = function (this: THREE.Material) {
      disposedMats.add(this);
      return origMatDispose.call(this);
    };
    THREE.Texture.prototype.dispose = function (this: THREE.Texture) {
      disposedTexs.add(this);
      return origTexDispose.call(this);
    };
    try {
      sss.dispose();
      expect(sss.getDepthTexture()).toBeNull();
      expect(sssTempDisposed()).toBe(1);
      expect(depthDisposed()).toBe(0);
      expect(maskDisposed()).toBe(0);
      expect(inputTexDisposed()).toBe(0);
      expect(disposedTexs.has(depthTex)).toBe(false);
      expect(disposedTexs.has(maskTex)).toBe(false);
      expect(disposedMats.size).toBeGreaterThanOrEqual(2);

      disposedMats.clear();
      disposedTexs.clear();

      const fogStub = makeMockRenderer();
      const fog = new VolumetricFogPass(cam, {
        intensity: 0.5,
        density: 0.4,
        solarDepthTexture: solarTex,
      });
      expect(fog.getDepthTexture()).toBeNull();
      fog.setDepthTexture(depthTex);
      expect(fog.getDepthTexture()).toBe(depthTex);
      fog.setSize(64, 64);
      fog.renderToScreen = true;
      fog.intensity = 0;
      fog.render(fogStub.renderer, inputRt, outputRt);
      fog.renderToScreen = false;
      fog.intensity = 0.5;
      fog.render(fogStub.renderer, inputRt, outputRt);
      const fogTarget = fogStub.boundTargets.find((t) => t !== null && t !== outputRt) ?? null;
      expect(fogTarget).not.toBeNull();
      const fogTargetDisposed = countDisposes(fogTarget!);

      fog.setDepthTexture(null as unknown as THREE.Texture);
      expect(fog.getDepthTexture()).toBeNull();
      fog.setDepthTexture(depthTex);

      fog.dispose();
      expect(fog.getDepthTexture()).toBeNull();
      expect(fogTargetDisposed()).toBe(1);
      expect(depthDisposed()).toBe(0);
      expect(solarDisposed()).toBe(0);
      expect(inputTexDisposed()).toBe(0);
      expect(disposedTexs.has(depthTex)).toBe(false);
      expect(disposedTexs.has(solarTex)).toBe(false);
      expect(disposedTexs.size).toBeGreaterThanOrEqual(1);
      expect(disposedMats.size).toBeGreaterThanOrEqual(3);
    } finally {
      THREE.Material.prototype.dispose = origMatDispose;
      THREE.Texture.prototype.dispose = origTexDispose;
      depthTex.dispose();
      maskTex.dispose();
      solarTex.dispose();
      inputRt.dispose();
      outputRt.dispose();
    }
  });

  test("procedural stone, pool tile, and plaster clone repeat wrappers without clobbering shared cached DataTextures", () => {
    disposeProceduralPbrCaches();
    const factories = [
      (opts: { textureSize: number; repeat?: number | readonly [number, number] }) =>
        createProceduralStone({ kind: "limestone", ...opts }),
      (opts: { textureSize: number; repeat?: number | readonly [number, number] }) =>
        createProceduralPoolTile(opts),
      (opts: { textureSize: number; repeat?: number | readonly [number, number] }) =>
        createProceduralPlaster(opts),
    ];

    try {
      for (const createMat of factories) {
        const mDefault = createMat({ textureSize: 64 });
        const mOne = createMat({ textureSize: 64, repeat: [1, 1] });
        const mA = createMat({ textureSize: 64, repeat: [2, 3] });
        const mB = createMat({ textureSize: 64, repeat: 5 });

        expect(mOne.map).toBe(mDefault.map);
        expect(mDefault.map!.userData.shared).toBe(true);
        expect([mDefault.map!.repeat.x, mDefault.map!.repeat.y]).toEqual([1, 1]);
        expect([mA.map!.repeat.x, mA.map!.repeat.y]).toEqual([2, 3]);
        expect([mA.normalMap!.repeat.x, mA.normalMap!.repeat.y]).toEqual([2, 3]);
        expect([mA.roughnessMap!.repeat.x, mA.roughnessMap!.repeat.y]).toEqual([2, 3]);
        expect([mB.map!.repeat.x, mB.map!.repeat.y]).toEqual([5, 5]);
        expect([mDefault.normalMap!.repeat.x, mDefault.normalMap!.repeat.y]).toEqual([1, 1]);

        expect(mA.map).not.toBe(mDefault.map);
        expect(mB.map).not.toBe(mDefault.map);
        expect(mA.map).not.toBe(mB.map);
        expect(mA.map!.source).toBe(mDefault.map!.source);
        expect(mB.map!.source).toBe(mDefault.map!.source);
        expect([
          mA.map!.userData.shared,
          mA.map!.userData.cached,
          mA.map!.userData.isPersistent,
        ]).toEqual([undefined, undefined, undefined]);

        const sharedCounts = [
          countDisposes(mDefault.map!),
          countDisposes(mDefault.normalMap!),
          countDisposes(mDefault.roughnessMap!),
        ];
        const cloneACounts = [
          countDisposes(mA.map!),
          countDisposes(mA.normalMap!),
          countDisposes(mA.roughnessMap!),
        ];

        mA.dispose();
        mA.dispose();
        expect(cloneACounts.map((f) => f())).toEqual([1, 1, 1]);
        expect(sharedCounts.map((f) => f())).toEqual([0, 0, 0]);

        mB.dispose();
        mDefault.dispose();
        mOne.dispose();
        expect(sharedCounts.map((f) => f())).toEqual([0, 0, 0]);

        disposeProceduralPbrCaches();
        expect(sharedCounts.map((f) => f())).toEqual([1, 1, 1]);
      }
    } finally {
      disposeProceduralPbrCaches();
    }
  });

  test("loadSurface disposes all fulfilled sibling and displacement textures on partial rejection and releases ImageBitmap refcounts", async () => {
    releaseTextureCache();
    const g = globalThis as { fetch?: typeof fetch; createImageBitmap?: unknown };
    const prevFetch = g.fetch;
    const prevCreateBitmap = g.createImageBitmap;
    const origLoadAsync = THREE.TextureLoader.prototype.loadAsync;
    const origTexDispose = THREE.Texture.prototype.dispose;

    const disposedTextures: THREE.Texture[] = [];
    const createdBitmaps: { url: string; closed: () => number }[] = [];
    let failUrl = "";
    let evictAfterFirstBitmap = false;
    let evicted = false;

    THREE.Texture.prototype.dispose = function (this: THREE.Texture) {
      disposedTextures.push(this);
      return origTexDispose.call(this);
    };
    THREE.TextureLoader.prototype.loadAsync = (async (url: string) => {
      if (url === failUrl) {
        throw Object.assign(new Error(`404 ${url}`), { status: 404 });
      }
      const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
      tex.name = url;
      return tex;
    }) as typeof THREE.TextureLoader.prototype.loadAsync;

    g.createImageBitmap = async (blob: { url?: string }) => {
      const bm = makeMockBitmap();
      createdBitmaps.push({ url: blob.url ?? "", closed: bm.closed });
      if (evictAfterFirstBitmap && !evicted) {
        evicted = true;
        releaseTextureCache();
      }
      return bm.bitmap;
    };

    const surfaceJson = {
      map: "albedo.jpg",
      emissiveMap: "emit.jpg",
      normalMap: "normal.png",
      roughnessMap: "rough.png",
      displacementMap: "disp.png",
    };

    g.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("surface.json")) {
        return { ok: true, status: 200, url, json: async () => surfaceJson } as Response;
      }
      if (url === failUrl) {
        return { ok: false, status: 404, statusText: "Not Found", url } as Response;
      }
      return { ok: true, status: 200, url, blob: async () => ({ url }) } as unknown as Response;
    }) as typeof fetch;

    try {
      failUrl = "https://w14.test/a/rough.png";
      evictAfterFirstBitmap = true;
      await expect(
        loadSurface("https://w14.test/a", { displacementScale: 0.05 }),
      ).rejects.toThrow(/404/);
      releaseTextureCache();
      expect(disposedTextures.length).toBeGreaterThanOrEqual(4);
      expect(createdBitmaps.length).toBeGreaterThanOrEqual(2);
      for (const bm of createdBitmaps) expect(bm.closed()).toBe(1);

      disposedTextures.length = 0;
      createdBitmaps.length = 0;
      evicted = false;
      failUrl = "https://w14.test/b/disp.png";
      await expect(
        loadSurface("https://w14.test/b", { displacementScale: 0.05 }),
      ).rejects.toThrow(/404/);
      releaseTextureCache();
      expect(disposedTextures.length).toBeGreaterThanOrEqual(4);
      expect(createdBitmaps.length).toBe(2);
      for (const bm of createdBitmaps) expect(bm.closed()).toBe(1);

      disposedTextures.length = 0;
      createdBitmaps.length = 0;
      evictAfterFirstBitmap = false;
      failUrl = "";
      const mat = await loadSurface("https://w14.test/c", { displacementScale: 0.04 });
      expect(mat.map).not.toBeNull();
      expect(mat.displacementMap).not.toBeNull();
      expect(mat.displacementScale).toBe(0.04);
      for (const t of [mat.map, mat.emissiveMap, mat.normalMap, mat.roughnessMap, mat.displacementMap]) {
        t?.dispose();
      }
      mat.dispose();
    } finally {
      THREE.Texture.prototype.dispose = origTexDispose;
      THREE.TextureLoader.prototype.loadAsync = origLoadAsync;
      if (prevFetch === undefined) delete g.fetch;
      else g.fetch = prevFetch;
      if (prevCreateBitmap === undefined) delete g.createImageBitmap;
      else g.createImageBitmap = prevCreateBitmap;
      releaseTextureCache();
    }
  });

  test("createVdbVolume disposes placeholderTex, geometry, and material when synchronous ArrayBuffer parse fails", () => {
    const disposedGeos: THREE.BufferGeometry[] = [];
    const disposedMats: THREE.Material[] = [];
    const disposedTexs: THREE.Texture[] = [];
    const origGeoDispose = THREE.BufferGeometry.prototype.dispose;
    const origMatDispose = THREE.Material.prototype.dispose;
    const origTexDispose = THREE.Texture.prototype.dispose;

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
      const corrupt = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 1, 2, 3, 4]).buffer;
      expect(() => createVdbVolume(corrupt)).toThrow();
      expect(disposedGeos.length).toBe(1);
      expect(disposedMats.length).toBe(1);
      expect(disposedMats[0]!.name).toBe("vdb-volume");
      expect(disposedTexs.length).toBe(1);
      expect(disposedTexs[0]).toBeInstanceOf(THREE.Data3DTexture);
    } finally {
      THREE.BufferGeometry.prototype.dispose = origGeoDispose;
      THREE.Material.prototype.dispose = origMatDispose;
      THREE.Texture.prototype.dispose = origTexDispose;
    }
  });

  test("createFootShadows validates both feet before allocating, sharedRoundMaterials stays capped, and disposeContactCaches clears all caches", () => {
    withMock2dCanvas(() => {
      disposeContactCaches();
      const parent = new THREE.Group();
      const missingRight = makeCharacterBones(false);

      expect(() => createFootShadows(missingRight, parent)).toThrow(/missing Right foot\/toe bones/);
      expect(parent.children.length).toBe(0);

      const shades: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
      for (let i = 1; i <= 70; i++) {
        shades.push(createRoundShade(0.5, 0.004, i / 100));
      }
      for (let i = 0; i < 64; i++) {
        expect(shades[i]!.material.userData.shared).toBe(true);
      }
      for (let i = 64; i < 70; i++) {
        expect(shades[i]!.material.userData.shared).toBeUndefined();
        expect(shades[i]!.material.opacity).toBeCloseTo((i + 1) / 100, 3);
      }
      const reused = createRoundShade(0.5, 0.004, 0.01);
      expect(reused.material).toBe(shades[0]!.material);

      const roundDiscTex = shades[0]!.material.map!;
      const cachedRoundMat = shades[0]!.material;
      const roundDiscDisposed = countDisposes(roundDiscTex);
      const cachedRoundMatDisposed = countDisposes(cachedRoundMat);

      for (let i = 0; i < shades.length; i++) {
        shades[i]!.geometry.dispose();
        if (i >= 64) shades[i]!.material.dispose();
      }
      reused.geometry.dispose();

      const wash = bakeLightWash(parent, "pool-wash", "pool", 1, []);
      const washTex = wash.material.map!;
      const washTexDisposed = countDisposes(washTex);
      wash.dispose();

      const validPerson = makeCharacterBones(true);
      const footHandle = createFootShadows(validPerson, parent);
      expect(parent.children.length).toBe(2);
      const footPatchTex = ((parent.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial).map!;
      const footPatchDisposed = countDisposes(footPatchTex);
      footHandle.dispose();
      expect(parent.children.length).toBe(0);

      expect([
        roundDiscDisposed(),
        cachedRoundMatDisposed(),
        washTexDisposed(),
        footPatchDisposed(),
      ]).toEqual([0, 0, 0, 0]);

      disposeContactCaches();
      disposeContactCaches();

      expect([
        roundDiscDisposed(),
        cachedRoundMatDisposed(),
        washTexDisposed(),
        footPatchDisposed(),
      ]).toEqual([1, 1, 1, 1]);

      const nextRound = createRoundShade(0.5, 0.004, 0.01);
      expect(nextRound.material).not.toBe(cachedRoundMat);
      expect(nextRound.material.map).not.toBe(roundDiscTex);
      nextRound.geometry.dispose();

      const nextWash = bakeLightWash(parent, "pool-wash-2", "pool", 1, []);
      expect(nextWash.material.map).not.toBe(washTex);
      nextWash.dispose();

      const nextFeet = createFootShadows(validPerson, parent);
      const nextFootTex = ((parent.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial).map!;
      expect(nextFootTex).not.toBe(footPatchTex);
      nextFeet.dispose();

      disposeContactCaches();
    });
  });
});
