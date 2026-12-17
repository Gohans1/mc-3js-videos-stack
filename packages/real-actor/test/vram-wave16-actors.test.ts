import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { frayRoots, groomHair } from "../src/hair";
import { castPerson, releasePeople } from "../src/perform";
import {
  capPersonTextures,
  clearSharedPersonTextures,
  disposePersonClone,
  dressPerson,
  isSharedMaterial,
  loadPerson,
  loadRawPerson,
  markSharedCacheAssets,
  stripOpaqueSpecularMap,
} from "../src/person";
import { applyFaceGloss, darkenEyeIrises, isTextureSourceRetained } from "../src/skin";
import {
  dyeMaterials,
  matchSkinTone,
  paintClothes,
  recolorAtlas,
  swapHead,
} from "../src/wardrobe";
import { makeFakeCanvas, makeRocketboxRig, trackDispose } from "./vram-wave8-helpers";

type GltfResult = Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
const gltf = (scene: THREE.Object3D): GltfResult =>
  ({ scene, animations: [] }) as unknown as GltfResult;

function makeBitmapTex(
  name: string,
  w = 16,
  h = 16,
  format: THREE.PixelFormat = THREE.RGBAFormat,
) {
  const closed = { count: 0 };
  const bitmap = {
    width: w,
    height: h,
    close: () => {
      closed.count++;
    },
  };
  const tex = new THREE.Texture(bitmap as unknown as ImageBitmap);
  tex.name = name;
  tex.format = format;
  tex.needsUpdate = true;
  return { tex, closed, state: trackDispose(tex) };
}

function makeActorRig(prefix: string, opts: { withHidden?: boolean; withHairNorm?: boolean } = {}) {
  const { root, bodyMesh, headMesh, headMat, opacityMat } = makeRocketboxRig(prefix, true);
  const bodyMat = bodyMesh.material as THREE.MeshPhysicalMaterial;
  const hairMesh = root.getObjectByName("OpacityMesh") as THREE.SkinnedMesh;
  const hairMat = opacityMat!;
  bodyMat.map?.dispose();
  headMat.map?.dispose();
  hairMat.map?.dispose();

  const bodyMap = makeBitmapTex(`${prefix}_body_map`);
  const headMap = makeBitmapTex(`${prefix}_head_map`);
  const headRough = makeBitmapTex(`${prefix}_head_rough`);
  const headSpecColor = makeBitmapTex(`${prefix}_head_spec_color`);
  const hairMap = makeBitmapTex(`${prefix}_hair_map`);
  const hairNorm = opts.withHairNorm ? makeBitmapTex(`${prefix}_hair_norm`) : undefined;

  bodyMat.map = bodyMap.tex;
  headMat.map = headMap.tex;
  headMat.roughnessMap = headRough.tex;
  headMat.specularColorMap = headSpecColor.tex;
  hairMat.map = hairMap.tex;
  if (hairNorm) hairMat.normalMap = hairNorm.tex;

  let hiddenMap: ReturnType<typeof makeBitmapTex> | undefined;
  let hiddenMesh: THREE.Mesh | undefined;
  if (opts.withHidden) {
    hiddenMap = makeBitmapTex(`${prefix}_hidden_map`);
    hiddenMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.1, 0.1),
      new THREE.MeshPhysicalMaterial({ name: `${prefix}_hidden`, map: hiddenMap.tex }),
    );
    hiddenMesh.name = `${prefix}_hidden_mesh`;
    hiddenMesh.visible = false;
    root.add(hiddenMesh);
  }

  return {
    root,
    bodyMesh,
    headMesh,
    hairMesh,
    hiddenMesh,
    bodyMat,
    headMat,
    hairMat,
    bodyMap,
    headMap,
    headRough,
    headSpecColor,
    hairMap,
    hairNorm,
    hiddenMap,
  };
}

function withFakeCanvasEnv<T>(fn: () => Promise<T>): Promise<T> {
  const g = globalThis as unknown as { OffscreenCanvas?: unknown; document?: unknown };
  const [prevOffscreen, prevDocument] = [g.OffscreenCanvas, g.document];
  g.OffscreenCanvas = class {
    constructor(
      public width: number,
      public height: number,
    ) {}
    getContext() {
      return makeFakeCanvas(this.width, this.height).getContext("2d");
    }
  };
  g.document = {
    createElement: () => makeFakeCanvas(16, 16),
  };
  return fn().finally(() => {
    if (prevOffscreen === undefined) delete g.OffscreenCanvas;
    else g.OffscreenCanvas = prevOffscreen;
    if (prevDocument === undefined) delete g.document;
    else g.document = prevDocument;
  });
}

afterEach(() => {
  releasePeople();
  clearSharedPersonTextures();
  mock.restore();
});

describe("Wave-16 real-actor VRAM, UAF & shared-material fixes", () => {
  test("Fix 1a/1b/1c: consumer-tracked TextureSource ownership prevents UAF and in-place cache corruption", async () => {
    await withFakeCanvasEnv(async () => {
      const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");

      const url1aA = "/mock/w16-1a-load-first.glb";
      const rigA1 = makeActorRig("W16A");
      const rigA2 = makeActorRig("W16A");
      loadSpy.mockResolvedValueOnce(gltf(rigA1.root)).mockResolvedValueOnce(gltf(rigA2.root));

      const pA = await loadPerson(url1aA, { realism: false });
      const cA = await castPerson(url1aA, { realism: false });
      expect(
        ((cA.getObjectByName(rigA2.bodyMesh.name) as THREE.Mesh).material as THREE.MeshStandardMaterial)
          .map?.source,
      ).toBe(rigA1.bodyMap.tex.source);

      releasePeople(url1aA);
      expect(rigA1.bodyMap.closed.count).toBe(0);
      expect(rigA1.headMap.closed.count).toBe(0);
      expect(isTextureSourceRetained(rigA1.bodyMap.tex.source)).toBe(true);
      disposePersonClone(cA);
      expect(rigA1.bodyMap.closed.count).toBe(0);
      disposePersonClone(pA);
      expect(rigA1.bodyMap.closed.count).toBe(1);
      expect(rigA1.headMap.closed.count).toBe(1);

      const url1aB = "/mock/w16-1a-cast-first.glb";
      const rigB1 = makeActorRig("W16B");
      const rigB2 = makeActorRig("W16B");
      loadSpy.mockResolvedValueOnce(gltf(rigB1.root)).mockResolvedValueOnce(gltf(rigB2.root));

      const cB = await castPerson(url1aB, { realism: false });
      const pB = await loadPerson(url1aB, { realism: false });
      expect(rigB2.bodyMap.tex.source).toBe(rigB1.bodyMap.tex.source);

      releasePeople(url1aB);
      expect(rigB1.bodyMap.closed.count).toBe(0);
      disposePersonClone(cB);
      expect(rigB1.bodyMap.closed.count).toBe(0);
      disposePersonClone(pB);
      expect(rigB1.bodyMap.closed.count).toBe(1);

      const url1b = "/mock/w16-1b-two-load.glb";
      const rig1b1 = makeActorRig("W16Two");
      const rig1b2 = makeActorRig("W16Two");
      loadSpy.mockResolvedValueOnce(gltf(rig1b1.root)).mockResolvedValueOnce(gltf(rig1b2.root));

      const p1 = await loadPerson(url1b, { realism: false });
      const p2 = await loadPerson(url1b, { realism: false });
      const sharedSource = rig1b1.bodyMap.tex.source;
      expect(rig1b2.bodyMap.tex.source).toBe(sharedSource);

      clearSharedPersonTextures(url1b);
      disposePersonClone(p1);
      expect(rig1b1.bodyMap.state.count).toBe(1);
      expect(rig1b1.bodyMap.closed.count).toBe(0);
      expect(isTextureSourceRetained(sharedSource)).toBe(true);

      disposePersonClone(p2);
      expect(rig1b2.bodyMap.state.count).toBeGreaterThanOrEqual(1);
      expect(rig1b1.bodyMap.closed.count).toBe(1);
      expect(isTextureSourceRetained(sharedSource)).toBe(false);

      const url1bCap = "/mock/w16-1b-cap.glb";
      const rigCap1 = makeActorRig("W16CapTwo");
      const rigCap2 = makeActorRig("W16CapTwo");
      loadSpy.mockResolvedValueOnce(gltf(rigCap1.root)).mockResolvedValueOnce(gltf(rigCap2.root));
      const pc1 = await loadPerson(url1bCap, { realism: false });
      const pc2 = await loadPerson(url1bCap, { realism: false });
      const origCapSrc = rigCap1.bodyMap.tex.source;
      const origCapData = origCapSrc.data;
      clearSharedPersonTextures(url1bCap);
      capPersonTextures(pc1, 8);
      expect(rigCap1.bodyMap.closed.count).toBe(0);
      expect(rigCap2.bodyMap.tex.source).toBe(origCapSrc);
      expect(origCapSrc.data).toBe(origCapData);
      expect(rigCap1.bodyMap.tex.source).not.toBe(origCapSrc);
      disposePersonClone(pc2);
      expect(rigCap1.bodyMap.closed.count).toBe(1);
      disposePersonClone(pc1);

      const url1c = "/mock/w16-1c-cast-cap.glb";
      const rig1c = makeActorRig("W16C", { withHidden: true });
      loadSpy.mockResolvedValueOnce(gltf(rig1c.root));

      const fullClone = await castPerson(url1c, { realism: false });
      const fullBodyMap = (
        (fullClone.getObjectByName(rig1c.bodyMesh.name) as THREE.Mesh)
          .material as THREE.MeshStandardMaterial
      ).map!;
      const fullHiddenMap = (
        (fullClone.getObjectByName(rig1c.hiddenMesh!.name) as THREE.Mesh)
          .material as THREE.MeshStandardMaterial
      ).map!;
      const origBodySource = fullBodyMap.source;
      const origBodyData = origBodySource.data;
      const origHiddenSource = fullHiddenMap.source;
      const origHiddenData = origHiddenSource.data;

      clearSharedPersonTextures();
      const cappedClone = await castPerson(url1c, { maxTextureSize: 8, realism: false });
      const cappedBodyMap = (
        (cappedClone.getObjectByName(rig1c.bodyMesh.name) as THREE.Mesh)
          .material as THREE.MeshStandardMaterial
      ).map!;

      expect(rig1c.bodyMap.closed.count).toBe(0);
      expect(rig1c.hiddenMap!.closed.count).toBe(0);
      expect(fullBodyMap.source).toBe(origBodySource);
      expect(origBodySource.data).toBe(origBodyData);
      expect((fullBodyMap.image as { width: number }).width).toBe(16);
      expect(origHiddenSource.data).toBe(origHiddenData);
      expect(cappedBodyMap.source).not.toBe(origBodySource);
      expect((cappedBodyMap.image as { width: number }).width).toBe(8);

      disposePersonClone(fullClone);
      disposePersonClone(cappedClone);
      releasePeople(url1c);
      expect(rig1c.bodyMap.closed.count).toBe(1);
      expect(rig1c.hiddenMap!.closed.count).toBe(1);
    });
  });

  test("Fix 2: disposeDroppedPersonTextures disposes and untracks dropped textures when dedupTextures is true", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");

    const rig1 = makeActorRig("W16DedupDye");
    loadSpy.mockResolvedValueOnce(gltf(rig1.root));
    const dyed = await loadPerson("/mock/w16-dedup-dye.glb", {
      dedupTextures: true,
      dye: { head: 0x334455 },
      realism: false,
    });
    expect(rig1.headMap.state.count).toBe(1);
    expect(rig1.headMap.closed.count).toBe(0);
    disposePersonClone(dyed);
    expect(rig1.headMap.state.count).toBe(1);
    expect(rig1.bodyMap.state.count).toBe(1);
    expect(rig1.bodyMap.closed.count).toBe(0);

    const rig2 = makeActorRig("W16DedupPost", { withHairNorm: true });
    loadSpy.mockResolvedValueOnce(gltf(rig2.root));
    const post = await loadPerson("/mock/w16-dedup-post.glb", {
      dedupTextures: true,
      realism: false,
    });
    applyFaceGloss(post);
    expect(rig2.headRough.state.count).toBe(1);
    expect(rig2.headRough.closed.count).toBe(0);
    expect(rig2.headSpecColor.state.count).toBe(1);
    expect(rig2.headSpecColor.closed.count).toBe(0);

    groomHair(post);
    expect(rig2.hairNorm!.state.count).toBe(1);
    expect(rig2.hairNorm!.closed.count).toBe(0);

    rig2.bodyMat.specularIntensityMap = rig2.headMap.tex;
    rig2.headMap.tex.format = THREE.RGBFormat;
    expect(stripOpaqueSpecularMap(post)).toBe(1);
    expect(rig2.headMap.state.count).toBe(0);

    rig2.headMat.map = null;
    rig2.bodyMat.specularIntensityMap = rig2.headMap.tex;
    expect(stripOpaqueSpecularMap(post)).toBe(1);
    expect(rig2.headMap.state.count).toBe(1);
    expect(rig2.headMap.closed.count).toBe(0);

    disposePersonClone(post);
    expect(rig2.headRough.state.count).toBe(1);
    expect(rig2.headSpecColor.state.count).toBe(1);
    expect(rig2.hairNorm!.state.count).toBe(1);
    expect(rig2.headMap.state.count).toBe(1);
    expect(rig2.bodyMap.state.count).toBe(1);
  });

  test("Fix 3: all 7 atlas/head mutators dispose unshared raw GLTF textures + close bitmaps while protecting shared/donor textures", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");

    const rigUnshared = makeActorRig("W16Mut");
    loadSpy.mockResolvedValueOnce(gltf(rigUnshared.root));
    const actor = await loadPerson("/mock/w16-mut-unshared.glb", {
      dedupTextures: false,
      realism: false,
    });

    expect(frayRoots(actor, { createCanvas: makeFakeCanvas })).toBe(1);
    expect([rigUnshared.hairMap.state.count, rigUnshared.hairMap.closed.count]).toEqual([1, 1]);

    expect(darkenEyeIrises(actor, { createCanvas: makeFakeCanvas })).toBe(1);
    expect([rigUnshared.headMap.state.count, rigUnshared.headMap.closed.count]).toEqual([1, 1]);

    expect(matchSkinTone(actor, { createCanvas: makeFakeCanvas })).toBe(1);
    expect([rigUnshared.bodyMap.state.count, rigUnshared.bodyMap.closed.count]).toEqual([1, 1]);

    disposePersonClone(actor);
    expect([rigUnshared.hairMap.state.count, rigUnshared.hairMap.closed.count]).toEqual([1, 1]);
    expect([rigUnshared.headMap.state.count, rigUnshared.headMap.closed.count]).toEqual([1, 1]);
    expect([rigUnshared.bodyMap.state.count, rigUnshared.bodyMap.closed.count]).toEqual([1, 1]);

    const rawRig1 = makeActorRig("W16RawA");
    loadSpy.mockResolvedValueOnce(gltf(rawRig1.root));
    const rawA = await loadRawPerson("/mock/w16-raw-a.glb");
    expect(recolorAtlas(rawA, /_head$/, () => [120, 90, 70], { createCanvas: makeFakeCanvas })).toBe(1);
    expect([rawRig1.headMap.state.count, rawRig1.headMap.closed.count]).toEqual([1, 1]);
    paintClothes(rawA, () => [80, 120, 160], { createCanvas: makeFakeCanvas });
    expect([rawRig1.bodyMap.state.count, rawRig1.bodyMap.closed.count]).toEqual([1, 1]);
    expect(dyeMaterials(rawA, /_opacity$/, 0x223344)).toBe(1);
    expect([rawRig1.hairMap.state.count, rawRig1.hairMap.closed.count]).toEqual([1, 1]);
    disposePersonClone(rawA);

    const swapBodyRig = makeActorRig("W16SwapBody");
    const swapDonorRig = makeActorRig("W16SwapDonor");
    loadSpy.mockResolvedValueOnce(gltf(swapBodyRig.root)).mockResolvedValueOnce(gltf(swapDonorRig.root));
    const swapBody = await loadPerson("/mock/w16-swap-body.glb", { dedupTextures: false, realism: false });
    const swapDonor = await loadPerson("/mock/w16-swap-donor.glb", { dedupTextures: false, realism: false });

    swapHead(swapBody, swapDonor);
    expect([swapBodyRig.headMap.state.count, swapBodyRig.headMap.closed.count]).toEqual([1, 1]);
    expect([swapBodyRig.headRough.state.count, swapBodyRig.headRough.closed.count]).toEqual([1, 1]);
    expect([swapBodyRig.hairMap.state.count, swapBodyRig.hairMap.closed.count]).toEqual([1, 1]);
    expect([swapBodyRig.bodyMap.state.count, swapBodyRig.bodyMap.closed.count]).toEqual([0, 0]);
    expect([swapDonorRig.headMap.state.count, swapDonorRig.headMap.closed.count]).toEqual([0, 0]);

    expect(darkenEyeIrises(swapBody, { createCanvas: makeFakeCanvas })).toBe(1);
    expect(frayRoots(swapBody, { createCanvas: makeFakeCanvas })).toBe(1);
    expect(recolorAtlas(swapBody, /_head$/, () => [100, 80, 60], { createCanvas: makeFakeCanvas })).toBe(1);
    expect(dyeMaterials(swapBody, /_head$/, 0x445566)).toBe(1);
    expect([swapDonorRig.headMap.state.count, swapDonorRig.headMap.closed.count]).toEqual([0, 0]);
    expect([swapDonorRig.hairMap.state.count, swapDonorRig.hairMap.closed.count]).toEqual([0, 0]);

    const swapDonor2Rig = makeActorRig("W16SwapDonor2");
    loadSpy.mockResolvedValueOnce(gltf(swapDonor2Rig.root));
    const swapDonor2 = await loadPerson("/mock/w16-swap-donor2.glb", { dedupTextures: false, realism: false });
    swapHead(swapBody, swapDonor2);
    expect([swapDonorRig.headMap.state.count, swapDonorRig.headMap.closed.count]).toEqual([0, 0]);
    expect([swapDonorRig.headRough.state.count, swapDonorRig.headRough.closed.count]).toEqual([0, 0]);
    disposePersonClone(swapDonor);
    expect([swapDonorRig.headMap.state.count, swapDonorRig.headMap.closed.count]).toEqual([0, 0]);
    disposePersonClone(swapBody);
    expect([swapDonorRig.headMap.state.count, swapDonorRig.headMap.closed.count]).toEqual([1, 1]);
    expect([swapDonor2Rig.headMap.state.count, swapDonor2Rig.headMap.closed.count]).toEqual([0, 0]);
    disposePersonClone(swapDonor2);
    expect([swapDonor2Rig.headMap.state.count, swapDonor2Rig.headMap.closed.count]).toEqual([1, 1]);

    const rawBodyRig = makeActorRig("W16RawBody");
    const rawDonorRig = makeActorRig("W16RawDonor");
    const rawDonor2Rig = makeActorRig("W16RawDonor2");
    loadSpy
      .mockResolvedValueOnce(gltf(rawBodyRig.root))
      .mockResolvedValueOnce(gltf(rawDonorRig.root))
      .mockResolvedValueOnce(gltf(rawDonor2Rig.root));
    const rawBody = await loadRawPerson("/mock/w16-raw-body.glb");
    const rawDonor = await loadRawPerson("/mock/w16-raw-donor.glb");
    const rawDonor2 = await loadRawPerson("/mock/w16-raw-donor2.glb");
    swapHead(rawBody, rawDonor);
    expect([rawBodyRig.headMap.state.count, rawBodyRig.headMap.closed.count]).toEqual([1, 1]);
    expect(darkenEyeIrises(rawBody, { createCanvas: makeFakeCanvas })).toBe(1);
    expect(dyeMaterials(rawBody, /_head$/, 0x556677)).toBe(1);
    expect(frayRoots(rawBody, { createCanvas: makeFakeCanvas })).toBe(1);
    expect([rawDonorRig.headMap.state.count, rawDonorRig.headMap.closed.count]).toEqual([0, 0]);
    expect([rawDonorRig.hairMap.state.count, rawDonorRig.hairMap.closed.count]).toEqual([0, 0]);
    swapHead(rawBody, rawDonor2);
    expect([rawDonorRig.headMap.state.count, rawDonorRig.headMap.closed.count]).toEqual([0, 0]);
    expect([rawDonorRig.headRough.state.count, rawDonorRig.headRough.closed.count]).toEqual([0, 0]);
    disposePersonClone(rawDonor);
    expect([rawDonorRig.headMap.state.count, rawDonorRig.headMap.closed.count]).toEqual([0, 0]);
    disposePersonClone(rawBody);
    expect([rawDonorRig.headMap.state.count, rawDonorRig.headMap.closed.count]).toEqual([1, 1]);
    expect([rawDonorRig.headRough.state.count, rawDonorRig.headRough.closed.count]).toEqual([1, 1]);
    expect([rawDonorRig.hairMap.state.count, rawDonorRig.hairMap.closed.count]).toEqual([1, 1]);
    expect([rawDonor2Rig.headMap.state.count, rawDonor2Rig.headMap.closed.count]).toEqual([0, 0]);
    disposePersonClone(rawDonor2);
    expect([rawDonor2Rig.headMap.state.count, rawDonor2Rig.headMap.closed.count]).toEqual([1, 1]);

    const depthGuardRoot = new THREE.Group();
    const depthTex = makeBitmapTex("depth_shared_map");
    const depthMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.1, 0.1),
      new THREE.MeshStandardMaterial({ name: "Guard_head", map: depthTex.tex }),
    );
    depthMesh.customDepthMaterial = new THREE.MeshDepthMaterial({ alphaMap: depthTex.tex });
    depthGuardRoot.add(depthMesh);
    expect(dyeMaterials(depthGuardRoot, /_head$/, 0x112233)).toBe(1);
    expect([depthTex.state.count, depthTex.closed.count]).toEqual([0, 0]);
    disposePersonClone(depthGuardRoot);
    depthTex.tex.dispose();
  });

  test("Fix 4: dressPerson main material-tuning pass isolates shared materials only when mutating and adds zero clones on unshared actors", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");
    const url = "/mock/w16-dress-shared.glb";
    const rig = makeActorRig("W16Dress");
    loadSpy.mockResolvedValueOnce(gltf(rig.root));

    const a1 = await castPerson(url, { realism: false });
    const a2 = await castPerson(url, { realism: false });

    const hair1 = a1.getObjectByName(rig.hairMesh.name) as THREE.Mesh;
    const hair2 = a2.getObjectByName(rig.hairMesh.name) as THREE.Mesh;
    const body1 = a1.getObjectByName(rig.bodyMesh.name) as THREE.Mesh;
    const body2 = a2.getObjectByName(rig.bodyMesh.name) as THREE.Mesh;

    const sharedHairMat = hair2.material as THREE.MeshPhysicalMaterial;
    const sharedBodyMat = body2.material as THREE.MeshPhysicalMaterial;
    expect(hair1.material).toBe(sharedHairMat);
    expect(isSharedMaterial(sharedHairMat)).toBe(true);
    expect(sharedHairMat.alphaHash).toBe(false);

    dressPerson(a1, { realism: false });
    expect(hair1.material).toBe(sharedHairMat);
    expect(body1.material).toBe(sharedBodyMat);

    dressPerson(a1, { cutoutMode: "alphaHash", realism: false });
    const isolatedHairMat = hair1.material as THREE.MeshPhysicalMaterial;
    expect(isolatedHairMat).not.toBe(sharedHairMat);
    expect(isSharedMaterial(isolatedHairMat)).toBe(false);
    expect(isolatedHairMat.alphaHash).toBe(true);
    expect(sharedHairMat.alphaHash).toBe(false);
    expect(hair2.material).toBe(sharedHairMat);
    expect(body1.material).toBe(sharedBodyMat);

    const isolatedHairState = trackDispose(isolatedHairMat);
    const sharedHairState = trackDispose(sharedHairMat);
    disposePersonClone(a1);
    expect(isolatedHairState.count).toBe(1);
    expect(sharedHairState.count).toBe(0);
    expect(rig.hairMap.state.count).toBe(0);
    disposePersonClone(a2);

    const cachedRoot = new THREE.Group();
    const cachedMetalMat = new THREE.MeshPhysicalMaterial({ name: "Cached_skin", metalness: 0.6, roughness: 0.1 });
    const cachedEyeMat = new THREE.MeshPhysicalMaterial({ name: "Cached_eyes", roughness: 0.5, clearcoat: 0.1 });
    const cachedMetalMesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), cachedMetalMat);
    cachedMetalMesh.userData.layer = 2;
    const cachedEyeMesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), cachedEyeMat);
    cachedRoot.add(cachedMetalMesh, cachedEyeMesh);
    markSharedCacheAssets(cachedRoot);

    dressPerson(cachedRoot, { realism: false });
    expect(cachedMetalMesh.material).not.toBe(cachedMetalMat);
    expect(cachedMetalMat.metalness).toBe(0.6);
    expect(cachedMetalMat.polygonOffset).toBe(false);
    expect((cachedMetalMesh.material as THREE.MeshPhysicalMaterial).metalness).toBe(0);
    expect((cachedMetalMesh.material as THREE.MeshPhysicalMaterial).polygonOffset).toBe(true);
    expect(cachedEyeMesh.material).not.toBe(cachedEyeMat);
    expect(cachedEyeMat.roughness).toBe(0.5);
    expect((cachedEyeMesh.material as THREE.MeshPhysicalMaterial).roughness).toBe(0.08);
    disposePersonClone(cachedRoot);

    const unsharedRig = makeActorRig("W16UnsharedDress");
    const origBodyMatRef = unsharedRig.bodyMat;
    const origHairMatRef = unsharedRig.hairMat;
    dressPerson(unsharedRig.root, { cutoutMode: "alphaHash", realism: false });
    expect(unsharedRig.bodyMesh.material).toBe(origBodyMatRef);
    expect(unsharedRig.hairMesh.material).toBe(origHairMatRef);
    expect(origHairMatRef.alphaHash).toBe(true);
    disposePersonClone(unsharedRig.root);
  });
});
