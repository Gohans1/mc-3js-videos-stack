import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

import {
  applySheetTexture,
  loadModel,
  releaseModelCache,
  releaseTextureCache,
  repaintAlbedo,
} from "../src/assets";
import { createCanvas } from "../src/canvas";
import { bakeLightWash, createFootShadows, createRoundShade } from "../src/contact";
import { keepOutOfDepthPasses } from "../src/material-hooks";
import { createBiasedGround, createLayeredTerrain, cutOutAlpha } from "../src/nature";
import { createDualHdriSky } from "../src/sky";
import { buildVehicleRig } from "../src/vehicle-rig";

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

function makeHdrTexture(w = 32, h = 16): THREE.DataTexture {
  const data = new Float32Array(w * h * 4).fill(0.5);
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
  tex.image = { width: w, height: h, data };
  return tex;
}

function countDispose(obj: { dispose: () => void }): () => number {
  let count = 0;
  const orig = obj.dispose.bind(obj);
  obj.dispose = () => {
    count++;
    orig();
  };
  return () => count;
}

describe("Wave-10 ownership, partial-failure, vehicle, and bake error-path fixes", () => {
  test("userData.shared is set on shared caches, cleared on unshared clones, and evicted loadModel does not orphan materials", async () => {
    const parent = new THREE.Group();
    const wash = bakeLightWash(parent, "wash", "pool", 1, [new THREE.Matrix4()]);
    expect(wash.material.map?.userData.shared).toBe(true);
    wash.dispose();

    const round = createRoundShade(0.5);
    expect([round.material.userData.shared, round.material.map?.userData.shared]).toEqual([
      true,
      true,
    ]);
    round.geometry.dispose();

    const person = new THREE.Group();
    for (const side of ["Left", "Right"]) {
      const foot = new THREE.Object3D();
      foot.name = `mixamorig${side}Foot`;
      const toe = new THREE.Object3D();
      toe.name = `mixamorig${side}ToeBase`;
      person.add(foot, toe);
    }
    const footParent = new THREE.Group();
    const feet = createFootShadows(person, footParent);
    expect(
      ((footParent.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial).map?.userData
        .shared,
    ).toBe(true);
    feet.dispose();

    const depthMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    keepOutOfDepthPasses(depthMesh);
    expect([
      depthMesh.customDepthMaterial?.userData.shared,
      depthMesh.customDistanceMaterial?.userData.shared,
    ]).toEqual([true, true]);
    depthMesh.geometry.dispose();
    (depthMesh.material as THREE.Material).dispose();

    const srcTex = new THREE.DataTexture(new Uint8Array([120, 140, 160, 255]), 1, 1);
    srcTex.userData = { shared: true };
    const srcMat = new THREE.MeshStandardMaterial({ map: srcTex });
    srcMat.userData = { shared: true };
    const repainted = repaintAlbedo(srcMat, "#cc4422");
    expect([repainted.userData.shared, repainted.map?.userData.shared]).toEqual([
      undefined,
      undefined,
    ]);
    repainted.map?.dispose();
    repainted.dispose();

    const maskTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    maskTex.userData = { shared: true };
    const foliageMat = new THREE.MeshStandardMaterial({ map: srcTex });
    await cutOutAlpha(foliageMat, maskTex);
    expect(foliageMat.alphaMap?.userData.shared).toBeUndefined();
    foliageMat.alphaMap?.dispose();
    foliageMat.dispose();
    srcTex.dispose();
    srcMat.dispose();
    maskTex.dispose();

    const unsharedGeo = new THREE.BoxGeometry(1, 1, 1);
    const unsharedDisposed = countDispose(unsharedGeo);
    const sharedGeo = new THREE.BoxGeometry(1, 1, 1);
    sharedGeo.userData = { shared: true };
    const sharedDisposed = countDispose(sharedGeo);
    const sheetGroup = new THREE.Group();
    const m1 = new THREE.Mesh(unsharedGeo, new THREE.MeshStandardMaterial());
    const m2 = new THREE.Mesh(sharedGeo, new THREE.MeshStandardMaterial());
    sheetGroup.add(m1, m2);
    applySheetTexture(sheetGroup);
    expect([
      unsharedDisposed(),
      sharedDisposed(),
      m1.geometry.userData.shared,
      m2.geometry.userData.shared,
    ]).toEqual([1, 0, undefined, undefined]);
    m1.geometry.dispose();
    m2.geometry.dispose();
    (m1.material as THREE.Material).dispose();
    (m2.material as THREE.Material).dispose();
    sharedGeo.dispose();

    releaseModelCache();
    let resolveLoad!: (val: { scene: THREE.Group; animations: THREE.AnimationClip[] }) => void;
    const deferred = new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>(
      (res) => {
        resolveLoad = res;
      },
    );
    const origLoadAsync = GLTFLoader.prototype.loadAsync;
    GLTFLoader.prototype.loadAsync = (() =>
      deferred) as unknown as typeof GLTFLoader.prototype.loadAsync;
    const gltfScene = new THREE.Group();
    const baseGeo = new THREE.BoxGeometry(1, 1, 1);
    const baseMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
    gltfScene.add(new THREE.Mesh(baseGeo, baseMat));
    try {
      const pending = loadModel("test://evicted-inflight.glb", { sanitize: true });
      releaseModelCache();
      resolveLoad({ scene: gltfScene, animations: [] });
      const loaded = await pending;
      const loadedMesh = loaded.children[0] as THREE.Mesh;
      expect(loadedMesh.material).toBe(baseMat);
      expect(loadedMesh.geometry.userData.shared).toBeUndefined();
      baseGeo.dispose();
      baseMat.dispose();
    } finally {
      GLTFLoader.prototype.loadAsync = origLoadAsync;
      releaseModelCache();
    }
  });

  test("Promise.allSettled partial-failure cleanup in createDualHdriSky, createLayeredTerrain, and createBiasedGround", async () => {
    const renderer = makeMinimalRenderer();
    const okHdr = makeHdrTexture(32, 16);
    const okEqDisposed = countDispose(okHdr);
    let pmremDisposedCount = 0;

    const origHdr = HDRLoader.prototype.loadAsync;
    const origFromEq = THREE.PMREMGenerator.prototype.fromEquirectangular;
    const origPmremDispose = THREE.PMREMGenerator.prototype.dispose;
    HDRLoader.prototype.loadAsync = async (url: string) => {
      if (url.includes("bad")) throw new Error("sky-bad");
      return okHdr;
    };
    THREE.PMREMGenerator.prototype.fromEquirectangular = () => {
      const rt = new THREE.WebGLRenderTarget(16, 16);
      const orig = rt.dispose.bind(rt);
      rt.dispose = () => {
        pmremDisposedCount++;
        orig();
      };
      return rt;
    };
    THREE.PMREMGenerator.prototype.dispose = () => {};

    try {
      await expect(
        createDualHdriSky(renderer, {
          skies: { day: { url: "test://good.hdr" }, night: { url: "test://bad.hdr" } },
        }),
      ).rejects.toThrow("sky-bad");
      expect([pmremDisposedCount, okEqDisposed()]).toEqual([1, 1]);
    } finally {
      HDRLoader.prototype.loadAsync = origHdr;
      THREE.PMREMGenerator.prototype.fromEquirectangular = origFromEq;
      THREE.PMREMGenerator.prototype.dispose = origPmremDispose;
    }

    const origFetch = globalThis.fetch;
    const origTexLoad = THREE.TextureLoader.prototype.loadAsync;
    const origTexDispose = THREE.Texture.prototype.dispose;
    const origGeoDispose = THREE.BufferGeometry.prototype.dispose;
    let disposedTexCount = 0;
    let geoDisposes = 0;
    globalThis.fetch = (async () => ({ ok: false })) as unknown as typeof globalThis.fetch;
    THREE.TextureLoader.prototype.loadAsync = async (url: string) => {
      if (url.includes("missing")) throw new Error("tex-404");
      return new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
    };
    THREE.Texture.prototype.dispose = function () {
      disposedTexCount++;
      origTexDispose.call(this);
    };
    THREE.BufferGeometry.prototype.dispose = function () {
      geoDisposes++;
      origGeoDispose.call(this);
    };

    try {
      releaseTextureCache();
      disposedTexCount = 0;
      await expect(
        createLayeredTerrain({
          xs: [0, 1],
          zs: [0, 1],
          layers: [
            { folder: "good-layer-w10", tile: 2 },
            { folder: "missing-layer-w10", tile: 2 },
          ],
        }),
      ).rejects.toThrow();
      expect(disposedTexCount).toBe(3);
      expect(geoDisposes).toBeGreaterThanOrEqual(1);

      disposedTexCount = 0;
      const prevGeo = geoDisposes;
      await expect(
        createBiasedGround({
          xs: [0, 1],
          zs: [0, 1],
          base: { folder: "good-soil-w10", tile: 2 },
          cover: { folder: "missing-cover-w10", tile: 2 },
        }),
      ).rejects.toThrow();
      expect(disposedTexCount).toBe(3);
      expect(geoDisposes).toBeGreaterThan(prevGeo);
    } finally {
      globalThis.fetch = origFetch;
      THREE.TextureLoader.prototype.loadAsync = origTexLoad;
      THREE.Texture.prototype.dispose = origTexDispose;
      THREE.BufferGeometry.prototype.dispose = origGeoDispose;
      releaseTextureCache();
    }
  });

  test("buildVehicleRig dispose frees unshared materials, preserves shared materials, and detaches group", () => {
    const root = new THREE.Group();
    const tireMat = new THREE.MeshStandardMaterial({ name: "tire_rubber" });
    const trimMat = new THREE.MeshStandardMaterial({ name: "body_trim" });
    const sharedMat = new THREE.MeshStandardMaterial({ name: "shared_chrome" });
    sharedMat.userData = { shared: true };
    const tireDisposed = countDispose(tireMat);
    const trimDisposed = countDispose(trimMat);
    const sharedDisposed = countDispose(sharedMat);

    const bodyGeo = new THREE.BoxGeometry(1.8, 0.8, 4.2);
    const bodyMesh = new THREE.Mesh(bodyGeo, trimMat);
    bodyMesh.name = "chassis";
    bodyMesh.position.set(0, 0.8, 0);
    const chromeGeo = new THREE.BoxGeometry(0.4, 0.2, 0.2);
    const chromeMesh = new THREE.Mesh(chromeGeo, sharedMat);
    chromeMesh.name = "grille";
    chromeMesh.position.set(0, 0.7, 2.0);
    root.add(bodyMesh, chromeMesh);

    const tireGeos: THREE.BufferGeometry[] = [];
    for (const [i, [wx, wy, wz]] of (
      [
        [-0.85, 0.35, 1.3],
        [0.85, 0.35, 1.3],
        [-0.85, 0.35, -1.3],
        [0.85, 0.35, -1.3],
      ] as const
    ).entries()) {
      const g = new THREE.CylinderGeometry(0.35, 0.35, 0.24, 12).rotateZ(Math.PI / 2);
      tireGeos.push(g);
      const m = new THREE.Mesh(g, tireMat);
      m.name = `wheel_${i}`;
      m.position.set(wx, wy, wz);
      root.add(m);
    }

    const rig = buildVehicleRig(root, { name: "test-car", length: 4.2, tires: /tire|wheel/i });
    const scene = new THREE.Scene();
    scene.add(rig.group);
    rig.dispose();

    expect(rig.group.parent).toBeNull();
    expect([tireDisposed(), trimDisposed(), sharedDisposed()]).toEqual([1, 1, 0]);
    bodyGeo.dispose();
    chromeGeo.dispose();
    for (const g of tireGeos) g.dispose();
    sharedMat.dispose();
  });

  test("loadModel concurrent waiters during in-flight eviction isolate GPU handles without UAF or leaks", async () => {
    releaseModelCache();
    const origLoadAsync = GLTFLoader.prototype.loadAsync;
    const makeDeferred = () => {
      let resolve!: (v: { scene: THREE.Group; animations: THREE.AnimationClip[] }) => void;
      const promise = new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>(
        (r) => {
          resolve = r;
        },
      );
      return { promise, resolve };
    };
    const makeModelFixture = () => {
      const scene = new THREE.Group();
      const geo = new THREE.BoxGeometry(1, 1, 1);
      geo.setAttribute("position", new THREE.Int16BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3, true));
      const tex = new THREE.Texture(createCanvas(64, 64) as unknown as HTMLCanvasElement);
      const mat = new THREE.MeshStandardMaterial({ map: tex });
      scene.add(new THREE.Mesh(geo, mat));
      return {
        scene,
        geo,
        mat,
        tex,
        geoDisp: countDispose(geo),
        matDisp: countDispose(mat),
        texDisp: countDispose(tex),
      };
    };

    try {
      const defA = makeDeferred();
      const fixA = makeModelFixture();
      GLTFLoader.prototype.loadAsync = (() => defA.promise) as unknown as typeof GLTFLoader.prototype.loadAsync;
      const pRaw = loadModel("test://evict-mode-a.glb");
      const pCap = loadModel("test://evict-mode-a.glb", { maxTextureSize: 16 });
      releaseModelCache();
      defA.resolve({ scene: fixA.scene, animations: [] });
      const [rawRoot, capRoot] = await Promise.all([pRaw, pCap]);
      const mRaw = rawRoot.children[0] as THREE.Mesh;
      const mCap = capRoot.children[0] as THREE.Mesh;
      const rawMat = mRaw.material as THREE.MeshStandardMaterial;
      const capMat = mCap.material as THREE.MeshStandardMaterial;
      expect(mRaw.geometry).not.toBe(mCap.geometry);
      expect(rawMat.map).not.toBe(capMat.map);
      expect(rawMat.map).not.toBe(fixA.tex);
      expect((capMat.map!.image as { width: number }).width).toBe(16);
      expect([fixA.geoDisp(), fixA.matDisp(), fixA.texDisp()]).toEqual([1, 1, 1]);
      expect([mRaw.geometry.userData.shared, rawMat.map?.userData.shared]).toEqual([undefined, undefined]);
      mRaw.geometry.dispose();
      rawMat.map!.dispose();
      rawMat.dispose();
      mCap.geometry.dispose();
      capMat.map!.dispose();
      capMat.dispose();

      const defB = makeDeferred();
      const fixB = makeModelFixture();
      GLTFLoader.prototype.loadAsync = (() => defB.promise) as unknown as typeof GLTFLoader.prototype.loadAsync;
      const p1 = loadModel("test://evict-mode-b.glb");
      const p2 = loadModel("test://evict-mode-b.glb");
      releaseModelCache();
      defB.resolve({ scene: fixB.scene, animations: [] });
      const [r1, r2] = await Promise.all([p1, p2]);
      const m1 = r1.children[0] as THREE.Mesh;
      const m2 = r2.children[0] as THREE.Mesh;
      const mat1 = m1.material as THREE.MeshStandardMaterial;
      const mat2 = m2.material as THREE.MeshStandardMaterial;
      const m2GeoDisp = countDispose(m2.geometry);
      const m2TexDisp = countDispose(mat2.map!);
      expect(m1.geometry).not.toBe(m2.geometry);
      expect(mat1.map).not.toBe(mat2.map);
      expect([fixB.geoDisp(), fixB.matDisp(), fixB.texDisp()]).toEqual([1, 1, 1]);
      m1.geometry.dispose();
      mat1.map!.dispose();
      mat1.dispose();
      expect([m2GeoDisp(), m2TexDisp()]).toEqual([0, 0]);
      m2.geometry.dispose();
      mat2.map!.dispose();
      mat2.dispose();

      const defD = makeDeferred();
      const fixD = makeModelFixture();
      GLTFLoader.prototype.loadAsync = (() => defD.promise) as unknown as typeof GLTFLoader.prototype.loadAsync;
      const pDq = loadModel("test://evict-dequant.glb", { dequantize: true });
      releaseModelCache();
      defD.resolve({ scene: fixD.scene, animations: [] });
      const dqRoot = await pDq;
      const mDq = dqRoot.children[0] as THREE.Mesh;
      expect(mDq.geometry).toBe(fixD.geo);
      expect(mDq.geometry.getAttribute("position").array).toBeInstanceOf(Float32Array);
      expect(fixD.geoDisp()).toBe(0);
      fixD.geo.dispose();
      fixD.tex.dispose();
      fixD.mat.dispose();

      const fixErr = makeModelFixture();
      GLTFLoader.prototype.loadAsync = (async () => ({
        scene: fixErr.scene,
        animations: [],
      })) as unknown as typeof GLTFLoader.prototype.loadAsync;
      const warmHit = await loadModel("test://warm-proc-throw.glb");
      const warmMesh = warmHit.children[0] as THREE.Mesh;
      const origTexClone = fixErr.tex.clone.bind(fixErr.tex);
      fixErr.tex.clone = () => {
        throw new Error("cap-boom");
      };
      await expect(loadModel("test://warm-proc-throw.glb", { maxTextureSize: 16 })).rejects.toThrow(
        "cap-boom",
      );
      fixErr.tex.clone = origTexClone;
      expect([fixErr.geoDisp(), fixErr.texDisp(), fixErr.matDisp()]).toEqual([0, 0, 0]);
      (warmMesh.material as THREE.Material).dispose();
      releaseModelCache();
      expect([fixErr.geoDisp(), fixErr.texDisp()]).toEqual([1, 1]);

      const fixW1 = makeModelFixture();
      GLTFLoader.prototype.loadAsync = (async () => ({
        scene: fixW1.scene,
        animations: [],
      })) as unknown as typeof GLTFLoader.prototype.loadAsync;
      const w1First = await loadModel("test://warm-evict-plain.glb");
      ((w1First.children[0] as THREE.Mesh).material as THREE.Material).dispose();
      const w1Pending = loadModel("test://warm-evict-plain.glb");
      releaseModelCache();
      expect([fixW1.geoDisp(), fixW1.texDisp()]).toEqual([0, 0]);
      const w1Second = await w1Pending;
      const w1Mesh = w1Second.children[0] as THREE.Mesh;
      const w1Mat = w1Mesh.material as THREE.MeshStandardMaterial;
      expect([fixW1.geoDisp(), fixW1.texDisp()]).toEqual([1, 1]);
      expect(w1Mesh.geometry).not.toBe(fixW1.geo);
      expect(w1Mat.map).not.toBe(fixW1.tex);
      expect([w1Mesh.geometry.userData.shared, w1Mat.map?.userData.shared]).toEqual([
        undefined,
        undefined,
      ]);
      w1Mesh.geometry.dispose();
      w1Mat.map!.dispose();
      w1Mat.dispose();

      const fixW2 = makeModelFixture();
      GLTFLoader.prototype.loadAsync = (async () => ({
        scene: fixW2.scene,
        animations: [],
      })) as unknown as typeof GLTFLoader.prototype.loadAsync;
      const w2Base = await loadModel("test://warm-evict-proc.glb");
      const w2Proc = await loadModel("test://warm-evict-proc.glb", { sanitize: true });
      ((w2Base.children[0] as THREE.Mesh).material as THREE.Material).dispose();
      ((w2Proc.children[0] as THREE.Mesh).material as THREE.Material).dispose();
      const pWarmBase = loadModel("test://warm-evict-proc.glb");
      const pWarmProc = loadModel("test://warm-evict-proc.glb", { sanitize: true });
      const pColdProc = loadModel("test://warm-evict-proc.glb", { maxTextureSize: 16 });
      releaseModelCache();
      expect([fixW2.geoDisp(), fixW2.texDisp()]).toEqual([0, 0]);
      const [rWarmBase, rWarmProc, rColdProc] = await Promise.all([pWarmBase, pWarmProc, pColdProc]);
      expect([fixW2.geoDisp(), fixW2.texDisp()]).toEqual([1, 1]);
      for (const r of [rWarmBase, rWarmProc, rColdProc]) {
        const m = r.children[0] as THREE.Mesh;
        const mat = m.material as THREE.MeshStandardMaterial;
        expect([m.geometry.userData.shared, mat.map?.userData.shared]).toEqual([undefined, undefined]);
        expect(m.geometry).not.toBe(fixW2.geo);
        m.geometry.dispose();
        mat.map!.dispose();
        mat.dispose();
      }
    } finally {
      GLTFLoader.prototype.loadAsync = origLoadAsync;
      releaseModelCache();
    }
  });
});
