import { describe, expect, test } from "bun:test";
import { EffectComposer, EffectPass, RenderPass } from "postprocessing";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

import { initRapier } from "../../film-physics/src/bake";
import { releaseModelCache } from "../src/assets";
import { createEgrets, createFlyingCrow, createStandingCrows } from "../src/birds";
import { bakeSkyFadeProbe, furnishRoomField } from "../src/bounce";
import { disposeGoboCache, getCachedGoboTexture } from "../src/gobo";
import { makeAdjustments, makeLayerAdjustments } from "../src/grade";
import { createPhysicalSkyEnvironment } from "../src/lights";
import { hasMaterialHook } from "../src/material-hooks";
import { bleedLeaves, createAcaciaTree, createSpruceTree, growSpruceSpecies, loadMangroves } from "../src/nature";
import { createFallingLeavesField, createParticleEmitter, createParticleField } from "../src/particles";
import { createCelestialDisc, createDualHdriSky } from "../src/sky";
import { loadVehicleRig } from "../src/vehicle-rig";

function countDisposes(target: THREE.EventDispatcher): () => number {
  let n = 0;
  target.addEventListener("dispose", () => void n++);
  return () => n;
}

function makeStubRenderer() {
  let target: THREE.WebGLRenderTarget | null = null;
  const size = new THREE.Vector2(64, 64);
  const ctx = { getContextAttributes: () => ({ alpha: true }), getParameter: () => 4096, getExtension: () => null };
  return {
    capabilities: { isWebGL2: true, maxTextureSize: 4096, getMaxAnisotropy: () => 8 },
    shadowMap: { enabled: true, autoUpdate: true, needsUpdate: false },
    autoClear: true,
    outputColorSpace: THREE.SRGBColorSpace,
    getContext: () => ctx,
    getDrawingBufferSize: (out: THREE.Vector2) => out.copy(size),
    getSize: (out: THREE.Vector2) => out.copy(size),
    getPixelRatio: () => 1,
    getRenderTarget: () => target,
    setRenderTarget: (t: THREE.WebGLRenderTarget | null) => void (target = t),
    getClearColor: (out: THREE.Color) => out.set(0x000000),
    getClearAlpha: () => 1,
    setClearColor() {},
    clear() {},
    copyFramebufferToTexture() {},
    render() {},
  } as unknown as THREE.WebGLRenderer;
}

function makeCloseableTex() {
  let closes = 0;
  const tex = new THREE.Texture({ width: 4, height: 4, close: () => void closes++ } as unknown as HTMLImageElement);
  return { tex, closes: () => closes, disposes: countDisposes(tex) };
}

async function runEvictedLoad<T>(scene: THREE.Group, start: () => Promise<T>): Promise<T> {
  let resolve!: (v: { scene: THREE.Group; animations: THREE.AnimationClip[] }) => void;
  const promise = new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>((r) => void (resolve = r));
  GLTFLoader.prototype.loadAsync = (() => promise) as unknown as typeof GLTFLoader.prototype.loadAsync;
  const pending = start();
  releaseModelCache();
  resolve({ scene, animations: [] });
  return pending;
}

function makeVehicleModel() {
  const root = new THREE.Group();
  const { tex, closes, disposes: texC } = makeCloseableTex();
  const [bodyGeo, tailGeo, plinthGeo] = [
    new THREE.BoxGeometry(1.8, 0.9, 4.2),
    new THREE.BoxGeometry(1.2, 0.2, 0.1),
    new THREE.BoxGeometry(2.2, 0.1, 4.6),
  ];
  const [bodyMat, tailMat, plinthMat, tireMat] = [
    new THREE.MeshStandardMaterial({ name: "Paint", map: tex }),
    new THREE.MeshStandardMaterial({ name: "TailLamp" }),
    new THREE.MeshStandardMaterial({ name: "PlinthMat" }),
    new THREE.MeshStandardMaterial({ name: "TireMat" }),
  ];
  const [body, tail, plinth] = [new THREE.Mesh(bodyGeo, bodyMat), new THREE.Mesh(tailGeo, tailMat), new THREE.Mesh(plinthGeo, plinthMat)];
  body.name = "BodyShell";
  body.position.set(0, 0.85, 0);
  tail.name = "TailLight";
  tail.position.set(0, 0.75, -2.1);
  plinth.name = "DisplayPlinth";
  root.add(body, tail, plinth);
  const tireGeos: THREE.BufferGeometry[] = [];
  for (const [i, [wx, wy, wz]] of ([[-0.85, 0.35, 1.3], [0.85, 0.35, 1.3], [-0.85, 0.35, -1.3], [0.85, 0.35, -1.3]] as const).entries()) {
    const g = new THREE.CylinderGeometry(0.35, 0.35, 0.24, 12).rotateZ(Math.PI / 2);
    tireGeos.push(g);
    const m = new THREE.Mesh(g, tireMat);
    m.name = `Wheel_${i}`;
    m.position.set(wx, wy, wz);
    root.add(m);
  }
  return {
    scene: root,
    closes,
    texC,
    geoCounts: [bodyGeo, tailGeo, plinthGeo, ...tireGeos].map(countDisposes),
    matCounts: [bodyMat, tailMat, plinthMat, tireMat].map(countDisposes),
  };
}

describe("Wave-19 film-stage & film-physics VRAM fixes", () => {
  test("veg and particle sprite caches use shared one-shot leases without dispose monkey-patch corruption", () => {
    const a1 = createAcaciaTree({ seed: 9191, crown: "umbrella" });
    const a2 = createAcaciaTree({ seed: 9191, crown: "umbrella" });
    const [barkTex, leafTex] = [a1.wood.material.map!, a1.leaf.material.map!];
    expect([a2.wood.material.map, a2.leaf.material.map]).toEqual([barkTex, leafTex]);
    expect([barkTex.userData.shared, leafTex.userData.shared, Object.hasOwn(barkTex, "dispose"), Object.hasOwn(leafTex, "dispose")]).toEqual([true, true, false, false]);

    const [barkC, leafC] = [countDisposes(barkTex), countDisposes(leafTex)];
    bleedLeaves(a1.group);
    expect([leafC(), a2.leaf.material.map === leafTex]).toEqual([0, true]);
    a1.dispose();
    a1.dispose();
    expect([barkC(), leafC()]).toEqual([0, 0]);
    a2.dispose();
    expect([barkC(), leafC()]).toEqual([1, 1]);

    const aFresh = createAcaciaTree({ seed: 9191, crown: "umbrella" });
    expect([aFresh.wood.material.map === barkTex, aFresh.leaf.material.map === leafTex]).toEqual([false, false]);
    aFresh.dispose();

    const spTree = createSpruceTree({ seed: 9192 });
    const spSpecies = growSpruceSpecies({ seed: 9192 });
    const needleTex = spTree.leaf.material.map!;
    expect([spSpecies.leaf.material.map === needleTex, needleTex.userData.shared]).toEqual([true, true]);
    const needleC = countDisposes(needleTex);
    spTree.dispose();
    expect(needleC()).toBe(0);
    spSpecies.dispose();
    expect(needleC()).toBe(1);

    const p1 = createParticleField({ preset: "dust-motes", textureSize: 32, seed: 9193 });
    const p2 = createParticleField({ preset: "dust-motes", textureSize: 32, seed: 9193 });
    const pTex = p1.material.map!;
    expect([p2.material.map === pTex, pTex.userData.shared, Object.hasOwn(pTex, "dispose")]).toEqual([true, true, false]);
    const pTexC = countDisposes(pTex);
    p1.dispose();
    p1.dispose();
    expect(pTexC()).toBe(0);
    p2.dispose();
    expect(pTexC()).toBe(1);

    const em = createParticleEmitter({ preset: "sparks", textureSize: 32, seed: 9194 });
    const emTex = em.material.map!;
    expect([emTex.userData.shared, Object.hasOwn(emTex, "dispose")]).toEqual([true, false]);
    const emC = countDisposes(emTex);
    em.dispose();
    expect(emC()).toBe(1);

    const leavesA = createFallingLeavesField({ seed: 9195 });
    const leavesB = createParticleField({ preset: "leaves", textureSize: 64, seed: 9196 });
    const leafSprite = leavesA.material.map!;
    expect([leavesB.material.map === leafSprite, leafSprite.userData.shared]).toEqual([true, true]);
    const leafSpriteC = countDisposes(leafSprite);
    leavesA.dispose();
    expect(leafSpriteC()).toBe(0);
    leavesB.dispose();
    expect(leafSpriteC()).toBe(1);
  });

  test("makeAdjustments.dispose detaches and single-disposes grade passes and restores tail screen/dither", () => {
    const renderer = makeStubRenderer();
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const composer = new EffectComposer(renderer);
    const renderPass = new RenderPass(scene, cam);
    const tail = new EffectPass(cam);
    tail.dithering = true;
    composer.addPass(renderPass);
    composer.addPass(tail);

    const adjust = makeAdjustments(composer, cam);
    adjust(0, { basic: { exposure: 14, sharpen: 10, vignette: 20 } }, 0.5);
    expect([composer.passes.length, tail.renderToScreen, tail.dithering]).toEqual([7, false, false]);

    const gradePasses = composer.passes.slice(2);
    const passDisposes = gradePasses.map((pass) => {
      let n = 0;
      const orig = pass.dispose.bind(pass);
      pass.dispose = () => { n++; orig(); };
      return () => n;
    });
    adjust.dispose();
    expect([composer.passes, gradePasses.every((p) => p.enabled === false), passDisposes.map((f) => f())]).toEqual([[renderPass, tail], true, [1, 1, 1, 1, 1]]);
    expect([tail.renderToScreen, tail.dithering]).toEqual([true, true]);
    adjust.dispose();
    expect(passDisposes.map((f) => f())).toEqual([1, 1, 1, 1, 1]);
    composer.dispose();

    const composer2 = new EffectComposer(renderer);
    composer2.addPass(new RenderPass(scene, cam));
    const tail2 = new EffectPass(cam);
    composer2.addPass(tail2);
    const adjust2 = makeAdjustments(composer2, cam, { tailDithered: true });
    adjust2(0, { basic: { exposure: 10 } }, 0.25);
    adjust2.dispose();
    expect([tail2.renderToScreen, tail2.dithering]).toEqual([true, false]);
    composer2.dispose();

    const origMatDispose = THREE.Material.prototype.dispose;
    const matDisposeCounts = new Map<THREE.Material, number>();
    THREE.Material.prototype.dispose = function (this: THREE.Material) {
      matDisposeCounts.set(this, (matDisposeCounts.get(this) ?? 0) + 1);
      return origMatDispose.call(this);
    };
    try {
      const layerAdjust = makeLayerAdjustments(renderer);
      layerAdjust([{ grade: { basic: { exposure: 8, vignette: 15 } } }], 0.1);
      layerAdjust.release();
      layerAdjust.dispose();
      expect(Math.max(0, ...matDisposeCounts.values())).toBe(1);
    } finally {
      THREE.Material.prototype.dispose = origMatDispose;
    }
  });

  test("birds, loadMangroves, and loadVehicleRig dispose evicted resources and roll back on throw", async () => {
    releaseModelCache();
    const origLoadAsync = GLTFLoader.prototype.loadAsync;
    const [origGeoDispose, origMatDispose, origTexDispose] = [
      THREE.BufferGeometry.prototype.dispose,
      THREE.Material.prototype.dispose,
      THREE.Texture.prototype.dispose,
    ];

    const makeBirdModel = () => {
      const root = new THREE.Group();
      const { tex, closes, disposes: texC } = makeCloseableTex();
      const geo = new THREE.BoxGeometry(0.4, 0.4, 0.4);
      const mat = new THREE.MeshStandardMaterial({ name: "FeatherMat", map: tex });
      root.add(new THREE.Mesh(geo, mat));
      return { scene: root, geoC: countDisposes(geo), matC: countDisposes(mat), texC, closes };
    };
    const makeMangrove = (badSecond: boolean) => {
      const root = new THREE.Group();
      const { tex, closes, disposes: texC } = makeCloseableTex();
      const [g1, g2] = [new THREE.BoxGeometry(1, 2, 1), new THREE.BoxGeometry(1, 1, 1)];
      const [m1, m2] = [new THREE.MeshStandardMaterial({ name: "Bark", map: tex }), new THREE.MeshStandardMaterial({ name: "Leaf" })];
      const [mesh1, mesh2] = [new THREE.Mesh(g1, m1), new THREE.Mesh(g2, m2)];
      mesh1.name = "red_L0_bark";
      mesh2.name = badSecond ? "mystery_part" : "red_L0_leaf";
      root.add(mesh1, mesh2);
      return { scene: root, geoCounts: [countDisposes(g1), countDisposes(g2)], matCounts: [countDisposes(m1), countDisposes(m2)], texC, closes };
    };

    try {
      const crowModel = makeBirdModel();
      const crows = await runEvictedLoad(crowModel.scene, () => createStandingCrows({ url: "test://w19-crow.glb", count: 2 }));
      crows.dispose();
      expect([crowModel.geoC(), crowModel.matC(), crowModel.texC(), crowModel.closes()]).toEqual([1, 1, 1, 1]);

      const flyModel = makeBirdModel();
      const fly = await runEvictedLoad(flyModel.scene, () => createFlyingCrow({ url: "test://w19-fly.glb" }));
      fly.dispose();
      expect([flyModel.geoC(), flyModel.matC(), flyModel.texC(), flyModel.closes()]).toEqual([1, 1, 1, 1]);

      const flyBoom = makeBirdModel();
      await expect(runEvictedLoad(flyBoom.scene, () => createFlyingCrow({ url: "test://w19-fly-bad.glb", height: 0 }))).rejects.toThrow(
        /target height/,
      );
      expect([flyBoom.geoC(), flyBoom.matC(), flyBoom.texC(), flyBoom.closes()]).toEqual([1, 1, 1, 1]);

      const egretModel = makeBirdModel();
      const [dGeos, dMats, dTexs] = [[] as THREE.BufferGeometry[], [] as THREE.Material[], [] as THREE.Texture[]];
      THREE.BufferGeometry.prototype.dispose = function (this: THREE.BufferGeometry) {
        dGeos.push(this);
        return origGeoDispose.call(this);
      };
      THREE.Material.prototype.dispose = function (this: THREE.Material) {
        dMats.push(this);
        return origMatDispose.call(this);
      };
      THREE.Texture.prototype.dispose = function (this: THREE.Texture) {
        dTexs.push(this);
        return origTexDispose.call(this);
      };
      await expect(
        runEvictedLoad(egretModel.scene, () =>
          createEgrets({
            url: "test://w19-egret.glb",
            spots: [{ x: 0, z: 0, yaw: 0, tall: 1 }, { x: 2, z: 2, yaw: 0, tall: 1 }],
            groundAt: (x) => {
              if (x > 1) throw new Error("egret-ground-boom");
              return 0;
            },
          }),
        ),
      ).rejects.toThrow("egret-ground-boom");
      expect([egretModel.geoC(), egretModel.matC(), egretModel.texC(), egretModel.closes(), dGeos.length, dMats.length, dTexs.length]).toEqual([
        1, 1, 1, 1, 2, 2, 2,
      ]);
      THREE.BufferGeometry.prototype.dispose = origGeoDispose;
      THREE.Material.prototype.dispose = origMatDispose;
      THREE.Texture.prototype.dispose = origTexDispose;

      const mOk = makeMangrove(false);
      const mangroves = await runEvictedLoad(mOk.scene, () => loadMangroves(undefined, { url: "test://w19-m-ok.glb" }));
      expect([mOk.texC(), mOk.closes()]).toEqual([0, 0]);
      mangroves.dispose();
      expect([mOk.geoCounts.map((f) => f()), mOk.matCounts.map((f) => f()), mOk.texC(), mOk.closes()]).toEqual([[1, 1], [1, 1], 1, 1]);

      const mBad = makeMangrove(true);
      await expect(runEvictedLoad(mBad.scene, () => loadMangroves(undefined, { url: "test://w19-m-bad.glb" }))).rejects.toThrow(
        /unexpected mangrove part/,
      );
      expect([mBad.geoCounts.map((f) => f()), mBad.matCounts.map((f) => f()), mBad.texC(), mBad.closes()]).toEqual([[1, 1], [1, 1], 1, 1]);

      const vehOk = makeVehicleModel();
      const rig = await runEvictedLoad(vehOk.scene, () =>
        loadVehicleRig({ name: "EvictedCar", url: "test://w19-car-ok.glb", length: 4.2, tires: /^TireMat /, tail: /^TailLamp /, drop: /Plinth/, clearcoat: true }),
      );
      rig.dispose();
      expect([vehOk.geoCounts.every((f) => f() === 1), vehOk.matCounts.every((f) => f() === 1), vehOk.texC(), vehOk.closes()]).toEqual([true, true, 1, 1]);

      const vehFail = makeVehicleModel();
      await expect(
        runEvictedLoad(vehFail.scene, () =>
          loadVehicleRig({ name: "BrokenCar", url: "test://w19-car-fail.glb", length: 4.2, tires: /^None$/, drop: /Plinth/ }),
        ),
      ).rejects.toThrow(/found 0 wheels/);
      expect([vehFail.geoCounts.every((f) => f() === 1), vehFail.matCounts.every((f) => f() === 1), vehFail.texC(), vehFail.closes()]).toEqual([true, true, 1, 1]);
    } finally {
      GLTFLoader.prototype.loadAsync = origLoadAsync;
      THREE.BufferGeometry.prototype.dispose = origGeoDispose;
      THREE.Material.prototype.dispose = origMatDispose;
      THREE.Texture.prototype.dispose = origTexDispose;
      releaseModelCache();
    }
  });

  test("sky fallbackWhiteTex and cached gobos are marked shared and createDualHdriSky reuses one PMREMGenerator", async () => {
    const disc = createCelestialDisc({ kind: "sun" });
    const moonMap = disc.material.uniforms.uMoonMap?.value as THREE.Texture | undefined;
    expect(moonMap?.userData.shared).toBe(true);
    disc.dispose();
    try {
      expect(getCachedGoboTexture("blinds").userData.shared).toBe(true);
    } finally {
      disposeGoboCache();
    }

    const renderer = makeStubRenderer();
    const hdrData = new Float32Array(16 * 8 * 4).fill(0.5);
    const hdrTex = new THREE.DataTexture(hdrData, 16, 8, THREE.RGBAFormat, THREE.FloatType);
    hdrTex.image = { width: 16, height: 8, data: hdrData };
    const [origHdr, origFromEq, origPmremDispose] = [
      HDRLoader.prototype.loadAsync,
      THREE.PMREMGenerator.prototype.fromEquirectangular,
      THREE.PMREMGenerator.prototype.dispose,
    ];
    const seenPmrems = new Set<THREE.PMREMGenerator>();
    let pmremDisposes = 0;

    HDRLoader.prototype.loadAsync = (async () => hdrTex) as typeof HDRLoader.prototype.loadAsync;
    THREE.PMREMGenerator.prototype.fromEquirectangular = function (this: THREE.PMREMGenerator) {
      seenPmrems.add(this);
      return new THREE.WebGLRenderTarget(8, 8);
    };
    THREE.PMREMGenerator.prototype.dispose = function () {
      pmremDisposes++;
    };
    try {
      const dual = await createDualHdriSky(renderer, {
        skies: { day: { url: "test://w19-day.hdr", tint: "#ffffff" }, dusk: { url: "test://w19-dusk.hdr", tint: "#ff8844" } },
        groundBounce: false,
      });
      const [initCount, initDisposes] = [seenPmrems.size, pmremDisposes];
      const scene = new THREE.Scene();
      for (const tintTo of ["#ff6622", "#3399ff", "#66ff88"]) {
        dual.set(
          scene,
          { from: "day", to: "dusk", mix: 1, turnFrom: 0, turnTo: 0, gainFrom: 1, gainTo: 1, tintTo, haze: "#101820", hazeAmount: 0 },
          1,
        );
      }
      expect([seenPmrems.size - initCount, pmremDisposes - initDisposes]).toEqual([1, 0]);
      dual.dispose();
      expect(pmremDisposes - initDisposes).toBe(1);
    } finally {
      HDRLoader.prototype.loadAsync = origHdr;
      THREE.PMREMGenerator.prototype.fromEquirectangular = origFromEq;
      THREE.PMREMGenerator.prototype.dispose = origPmremDispose;
      hdrTex.dispose();
    }
  });

  test("furnishRoomField strips shared flags and disposes clones/hooks; bakeSkyFadeProbe, createPhysicalSkyEnvironment, and initRapier recover on throw", async () => {
    const sharedMat = new THREE.MeshStandardMaterial({ color: 0x888888 });
    sharedMat.userData = { shared: true, cached: true };
    const insideOnlyMat = new THREE.MeshStandardMaterial({ color: 0x555555 });
    const [sharedMatC, insideMatC] = [countDisposes(sharedMat), countDisposes(insideOnlyMat)];
    const geo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
    const [outsideMesh, insideSharedMesh, insideOnlyMesh] = [
      new THREE.Mesh(geo, sharedMat),
      new THREE.Mesh(geo, sharedMat),
      new THREE.Mesh(geo, insideOnlyMat),
    ];
    outsideMesh.position.set(10, 0, 10);
    insideSharedMesh.position.set(0, 1, 0);
    insideOnlyMesh.position.set(0.5, 1, 0);
    const roomRoot = new THREE.Group().add(outsideMesh, insideSharedMesh, insideOnlyMesh);

    const setRoom = furnishRoomField(roomRoot, { min: [-2, 0, -2], max: [2, 3, 2], probe: [0, 1.5, 0] });
    expect(typeof setRoom).toBe("function");
    const clonedMat = insideSharedMesh.material as THREE.MeshStandardMaterial;
    expect([clonedMat !== sharedMat, clonedMat.userData.shared, clonedMat.userData.cached]).toEqual([true, undefined, undefined]);
    expect([
      hasMaterialHook(clonedMat, "box-projected-ibl"),
      hasMaterialHook(insideOnlyMat, "box-projected-ibl"),
      hasMaterialHook(insideOnlyMat, "room-ibl-diffuse"),
    ]).toEqual([true, true, true]);

    const clonedMatC = countDisposes(clonedMat);
    setRoom(null);
    setRoom.dispose();
    setRoom.dispose();
    expect([clonedMatC(), sharedMatC(), insideMatC(), insideSharedMesh.material === sharedMat]).toEqual([1, 0, 0, true]);
    expect([hasMaterialHook(insideOnlyMat, "box-projected-ibl"), hasMaterialHook(insideOnlyMat, "room-ibl-diffuse")]).toEqual([false, false]);
    for (const r of [geo, sharedMat, insideOnlyMat]) r.dispose();

    const renderer = makeStubRenderer();
    const [origMatDispose, origTexDispose, origGeoDispose] = [
      THREE.Material.prototype.dispose,
      THREE.Texture.prototype.dispose,
      THREE.BufferGeometry.prototype.dispose,
    ];
    const [dMats, dTexs, dGeos] = [[] as THREE.Material[], [] as THREE.Texture[], [] as THREE.BufferGeometry[]];
    THREE.Material.prototype.dispose = function (this: THREE.Material) {
      dMats.push(this);
      return origMatDispose.call(this);
    };
    THREE.Texture.prototype.dispose = function (this: THREE.Texture) {
      dTexs.push(this);
      return origTexDispose.call(this);
    };
    THREE.BufferGeometry.prototype.dispose = function (this: THREE.BufferGeometry) {
      dGeos.push(this);
      return origGeoDispose.call(this);
    };
    const eq = new THREE.DataTexture(new Float32Array(16), 2, 2, THREE.RGBAFormat, THREE.FloatType);
    const bGeo = new THREE.BoxGeometry(1, 1, 1);
    const [mGood, mBoom] = [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial()];
    mBoom.clone = () => {
      throw new Error("fade-clone-boom");
    };
    const backdrop = new THREE.Group().add(new THREE.Mesh(bGeo, mGood), new THREE.Mesh(bGeo, mBoom));
    try {
      expect(() => bakeSkyFadeProbe(renderer, eq, backdrop)).toThrow("fade-clone-boom");
      expect([dTexs.length, dMats.length]).toEqual([1, 1]);

      dGeos.length = dMats.length = 0;
      const badCloudOpts = {};
      Object.defineProperty(badCloudOpts, "time", { enumerable: false, get() { throw new Error("cloud-time-boom"); } });
      expect(() => createPhysicalSkyEnvironment(renderer, {}, badCloudOpts)).toThrow("cloud-time-boom");
      expect([dGeos.length, dMats.length]).toEqual([2, 2]);
    } finally {
      THREE.Material.prototype.dispose = origMatDispose;
      THREE.Texture.prototype.dispose = origTexDispose;
      THREE.BufferGeometry.prototype.dispose = origGeoDispose;
      for (const r of [eq, bGeo, mGood, mBoom]) r.dispose();
    }

    const origWasmInstantiate = WebAssembly.instantiate;
    let wasmCalls = 0;
    WebAssembly.instantiate = (async (...args: Parameters<typeof WebAssembly.instantiate>) => {
      wasmCalls++;
      if (wasmCalls === 1) throw new Error("transient-wasm-fail");
      return (origWasmInstantiate as (...a: unknown[]) => unknown)(...args);
    }) as typeof WebAssembly.instantiate;
    try {
      await expect(initRapier()).rejects.toThrow("transient-wasm-fail");
      const [firstOk, secondOk] = [await initRapier(), await initRapier()];
      expect([firstOk === secondOk, typeof firstOk.World, wasmCalls]).toEqual([true, "function", 2]);
    } finally {
      WebAssembly.instantiate = origWasmInstantiate;
    }
  });
});
