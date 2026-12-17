import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import {
  attachCloneAssetsOwnership,
  capPersonTextures,
  clearSharedPersonTextures,
  dedupPersonTextures,
  disposePersonClone,
  dressPerson,
  hasSharedPersonTextureSource,
  isSharedCacheTexture,
  loadPerson,
  markSharedCacheAssets,
  shareCloneOwnership,
  stripOpaqueSpecularMap,
} from "../src/person";
import {
  applyFaceGloss,
  darkenEyeIrises,
  disposeSupersededOwnedTexture,
  isOwnedCanvasTexture,
  isSharedTextureSource,
  markOwnedCanvasTexture,
  unmarkSharedTextureSource,
} from "../src/skin";
import { swapHead } from "../src/wardrobe";
import {
  makeDrawableTex,
  makeFakeCanvas,
  makeRocketboxRig,
  makeSolidTex,
  trackDispose,
} from "./vram-wave8-helpers";

type GltfResult = Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
const gltf = (scene: THREE.Object3D): GltfResult =>
  ({ scene, animations: [] }) as unknown as GltfResult;

function makeBitmapTex(name: string, w = 16, h = 16, format: THREE.PixelFormat = THREE.RGBAFormat) {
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

function makeSwapRig(prefix: string) {
  const { root, bodyMesh, headMesh, headMat } = makeRocketboxRig(prefix, false);
  const bodyMat = bodyMesh.material as THREE.MeshPhysicalMaterial;
  bodyMat.map?.dispose();
  headMat.map?.dispose();

  const bodyMap = makeBitmapTex(`${prefix}_body_map`);
  const headMap = makeBitmapTex(`${prefix}_head_map`);
  const headRough = makeBitmapTex(`${prefix}_head_rough`);
  const headSpec = makeBitmapTex(`${prefix}_head_spec`, 16, 16, THREE.RGBFormat);
  const headSpecColor = makeBitmapTex(`${prefix}_head_spec_color`);

  bodyMat.map = bodyMap.tex;
  headMat.map = headMap.tex;
  headMat.roughnessMap = headRough.tex;
  headMat.specularIntensityMap = headSpec.tex;
  headMat.specularColorMap = headSpecColor.tex;

  return {
    root,
    bodyMesh,
    headMesh,
    bodyMat,
    headMat,
    bodyMap,
    headMap,
    headRough,
    headSpec,
    headSpecColor,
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
  mock.restore();
  clearSharedPersonTextures();
});

describe("Wave-15 real-actor UAF & shared-texture fixes", () => {
  test("Finding 1a: loadPerson + swapHead donor textures survive applyFaceGloss, stripOpaqueSpecularMap, and dressPerson until final teardown", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");

    const donor1Rig = makeSwapRig("GlossDonor");
    const body1Rig = makeSwapRig("GlossBody");
    loadSpy.mockResolvedValueOnce(gltf(donor1Rig.root));
    loadSpy.mockResolvedValueOnce(gltf(body1Rig.root));
    const donor1 = await loadPerson("/mock/w15-d1.glb", { dedupTextures: false, realism: false });
    const body1 = await loadPerson("/mock/w15-b1.glb", { dedupTextures: false, realism: false });
    swapHead(body1, donor1);
    expect(isSharedCacheTexture(donor1Rig.headRough.tex)).toBe(true);
    expect(isSharedTextureSource(donor1Rig.headRough.tex.source)).toBe(false);

    applyFaceGloss(body1);
    expect([donor1Rig.headRough.state.count, donor1Rig.headRough.closed.count]).toEqual([0, 0]);
    expect([donor1Rig.headSpecColor.state.count, donor1Rig.headSpecColor.closed.count]).toEqual([0, 0]);
    disposePersonClone(donor1);
    expect([donor1Rig.headRough.state.count, donor1Rig.headRough.closed.count]).toEqual([0, 0]);
    disposePersonClone(body1);
    expect([donor1Rig.headRough.state.count, donor1Rig.headRough.closed.count]).toEqual([1, 1]);
    expect([donor1Rig.headSpecColor.state.count, donor1Rig.headSpecColor.closed.count]).toEqual([1, 1]);

    const donor2Rig = makeSwapRig("SpecDonor");
    const body2Rig = makeSwapRig("SpecBody");
    loadSpy.mockResolvedValueOnce(gltf(donor2Rig.root));
    loadSpy.mockResolvedValueOnce(gltf(body2Rig.root));
    const donor2 = await loadPerson("/mock/w15-d2.glb", { dedupTextures: false, realism: false });
    const body2 = await loadPerson("/mock/w15-b2.glb", { dedupTextures: false, realism: false });
    donor2Rig.headMat.specularIntensityMap = donor2Rig.headSpecColor.tex;
    donor2Rig.headSpecColor.tex.format = THREE.RGBFormat;
    swapHead(body2, donor2);
    expect(stripOpaqueSpecularMap(body2)).toBeGreaterThanOrEqual(1);
    expect(donor2Rig.headMat.specularIntensityMap).toBe(donor2Rig.headSpecColor.tex);
    expect([donor2Rig.headSpecColor.state.count, donor2Rig.headSpecColor.closed.count]).toEqual([0, 0]);
    disposePersonClone(donor2);
    expect([donor2Rig.headSpecColor.state.count, donor2Rig.headSpecColor.closed.count]).toEqual([0, 0]);
    disposePersonClone(body2);
    expect([donor2Rig.headSpecColor.state.count, donor2Rig.headSpecColor.closed.count]).toEqual([1, 1]);

    const donor4Rig = makeSwapRig("DressDonor");
    const body4Rig = makeSwapRig("DressBody");
    loadSpy.mockResolvedValueOnce(gltf(donor4Rig.root));
    loadSpy.mockResolvedValueOnce(gltf(body4Rig.root));
    const donor4 = await loadPerson("/mock/w15-d4.glb", { dedupTextures: false, realism: false });
    const body4 = await loadPerson("/mock/w15-b4.glb", { dedupTextures: false, realism: false });
    swapHead(body4, donor4);
    dressPerson(body4, { dye: { head: 0x334455 }, realism: false });
    expect([donor4Rig.headMap.state.count, donor4Rig.headMap.closed.count]).toEqual([0, 0]);
    dressPerson(body4, { mannequin: true });
    expect([donor4Rig.headMap.state.count, donor4Rig.headMap.closed.count]).toEqual([0, 0]);
    disposePersonClone(donor4);
    expect([donor4Rig.headMap.state.count, donor4Rig.headMap.closed.count]).toEqual([0, 0]);
    disposePersonClone(body4);
    expect([donor4Rig.headMap.state.count, donor4Rig.headMap.closed.count]).toEqual([1, 1]);
  });

  test("Finding 1b: hidden cached meshes, stripOpaqueSpecularMap shared-material isolation, owned-canvas ownership, and no loadPerson double-dispose", async () => {
    const cachedRoot = new THREE.Group();
    const hiddenMap = makeBitmapTex("hidden_map");
    const hiddenRough = makeBitmapTex("hidden_rough");
    const hiddenSpec = makeBitmapTex("hidden_spec", 16, 16, THREE.RGBFormat);
    const hiddenMat = new THREE.MeshPhysicalMaterial({
      name: "Cached_head",
      map: hiddenMap.tex,
      roughnessMap: hiddenRough.tex,
      specularIntensityMap: hiddenSpec.tex,
    });
    const hiddenMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), hiddenMat);
    hiddenMesh.visible = false;
    cachedRoot.add(hiddenMesh);
    markSharedCacheAssets(cachedRoot);
    expect(isSharedCacheTexture(hiddenSpec.tex)).toBe(true);
    expect(isSharedTextureSource(hiddenSpec.tex.source)).toBe(false);

    expect(stripOpaqueSpecularMap(cachedRoot)).toBe(1);
    expect(hiddenMesh.material).not.toBe(hiddenMat);
    expect(hiddenMat.specularIntensityMap).toBe(hiddenSpec.tex);
    expect((hiddenMesh.material as THREE.MeshPhysicalMaterial).specularIntensityMap).toBeNull();
    expect([hiddenSpec.state.count, hiddenSpec.closed.count]).toEqual([0, 0]);

    applyFaceGloss(cachedRoot);
    expect([hiddenRough.state.count, hiddenRough.closed.count]).toEqual([0, 0]);

    dressPerson(cachedRoot, { mannequin: true });
    expect([hiddenMap.state.count, hiddenMap.closed.count]).toEqual([0, 0]);
    expect([hiddenRough.state.count, hiddenRough.closed.count]).toEqual([0, 0]);
    expect([hiddenSpec.state.count, hiddenSpec.closed.count]).toEqual([0, 0]);
    disposePersonClone(cachedRoot);

    const templateRoot = new THREE.Group();
    const tplSpec = makeSolidTex(255, 255, 255, 255);
    const tplSpecState = trackDispose(tplSpec);
    const tplMat = new THREE.MeshPhysicalMaterial({
      name: "Tpl_skin",
      specularIntensityMap: tplSpec,
    });
    const tplMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), tplMat);
    templateRoot.add(tplMesh);
    markSharedCacheAssets(templateRoot);

    const cloneRoot = new THREE.Group();
    const cloneMesh = new THREE.Mesh(tplMesh.geometry, tplMat);
    cloneRoot.add(cloneMesh);
    expect(stripOpaqueSpecularMap(cloneRoot)).toBe(1);
    expect(cloneMesh.material).not.toBe(tplMat);
    expect(tplMat.specularIntensityMap).toBe(tplSpec);
    expect((cloneMesh.material as THREE.MeshPhysicalMaterial).specularIntensityMap).toBeNull();
    expect(tplSpecState.count).toBe(0);
    disposePersonClone(cloneRoot);
    unmarkSharedTextureSource(tplSpec.source);
    tplSpec.dispose();
    tplMat.dispose();
    tplMesh.geometry.dispose();

    const otherActor = new THREE.Group();
    const targetActor = new THREE.Group();
    const otherRough = makeDrawableTex();
    const otherSpec = makeDrawableTex();
    otherSpec.format = THREE.RGBFormat;
    const otherMap = makeDrawableTex();
    const ownRough = makeDrawableTex();
    const ownSpec = makeDrawableTex();
    ownSpec.format = THREE.RGBFormat;
    const ownMap = makeDrawableTex();
    markOwnedCanvasTexture(otherRough, otherActor);
    markOwnedCanvasTexture(otherSpec, otherActor);
    markOwnedCanvasTexture(otherMap, otherActor);
    markOwnedCanvasTexture(ownRough, targetActor);
    markOwnedCanvasTexture(ownSpec, targetActor);
    markOwnedCanvasTexture(ownMap, targetActor);
    const [otherRoughSt, otherSpecSt, otherMapSt] = [
      trackDispose(otherRough),
      trackDispose(otherSpec),
      trackDispose(otherMap),
    ];
    const [ownRoughSt, ownSpecSt, ownMapSt] = [
      trackDispose(ownRough),
      trackDispose(ownSpec),
      trackDispose(ownMap),
    ];
    targetActor.add(
      new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.1, 0.1),
        new THREE.MeshPhysicalMaterial({
          name: "Other_head",
          map: otherMap,
          roughnessMap: otherRough,
          specularIntensityMap: otherSpec,
        }),
      ),
      new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.1, 0.1),
        new THREE.MeshPhysicalMaterial({
          name: "Own_head",
          map: ownMap,
          roughnessMap: ownRough,
          specularIntensityMap: ownSpec,
        }),
      ),
    );
    expect(stripOpaqueSpecularMap(targetActor)).toBe(2);
    expect(otherSpecSt.count).toBe(0);
    expect(isOwnedCanvasTexture(otherSpec)).toBe(true);
    expect(ownSpecSt.count).toBe(1);
    expect(isOwnedCanvasTexture(ownSpec)).toBe(false);

    applyFaceGloss(targetActor);
    expect(otherRoughSt.count).toBe(0);
    expect(isOwnedCanvasTexture(otherRough)).toBe(true);
    expect(ownRoughSt.count).toBe(1);
    expect(isOwnedCanvasTexture(ownRough)).toBe(false);

    dressPerson(targetActor, { mannequin: true });
    expect(otherMapSt.count).toBe(0);
    expect(isOwnedCanvasTexture(otherMap)).toBe(true);
    expect(ownMapSt.count).toBe(1);
    expect(isOwnedCanvasTexture(ownMap)).toBe(false);

    disposePersonClone(targetActor);
    expect(otherMapSt.count).toBe(0);
    disposeSupersededOwnedTexture(otherRough, otherActor);
    disposeSupersededOwnedTexture(otherSpec, otherActor);
    disposeSupersededOwnedTexture(otherMap, otherActor);

    const singleRig = makeSwapRig("Single");
    spyOn(GLTFLoader.prototype, "loadAsync").mockResolvedValueOnce(gltf(singleRig.root));
    const single = await loadPerson("/mock/w15-single.glb", {
      dedupTextures: false,
      realism: false,
    });
    expect([singleRig.headSpec.state.count, singleRig.headSpec.closed.count]).toEqual([1, 1]);
    applyFaceGloss(single);
    expect([singleRig.headRough.state.count, singleRig.headRough.closed.count]).toEqual([1, 1]);
    expect([singleRig.headSpecColor.state.count, singleRig.headSpecColor.closed.count]).toEqual([1, 1]);
    dressPerson(single, { dye: { head: 0x223344 }, realism: false });
    expect([singleRig.headMap.state.count, singleRig.headMap.closed.count]).toEqual([1, 1]);
    disposePersonClone(single);
    expect([singleRig.headSpec.state.count, singleRig.headSpec.closed.count]).toEqual([1, 1]);
    expect([singleRig.headRough.state.count, singleRig.headRough.closed.count]).toEqual([1, 1]);
    expect([singleRig.headSpecColor.state.count, singleRig.headSpecColor.closed.count]).toEqual([1, 1]);
    expect([singleRig.headMap.state.count, singleRig.headMap.closed.count]).toEqual([1, 1]);
  });

  test("Finding 2: capPersonTextures isolates shared textures (loadPerson+swapHead, cloneOwned, external) and shrinkTexture preserves shared person sources", async () => {
    await withFakeCanvasEnv(async () => {
      const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");
      const donorRig = makeSwapRig("CapDonor");
      const bodyRig = makeSwapRig("CapBody");
      loadSpy.mockResolvedValueOnce(gltf(donorRig.root));
      loadSpy.mockResolvedValueOnce(gltf(bodyRig.root));

      const donor = await loadPerson("/mock/w15-cap-d.glb", { dedupTextures: false, realism: false });
      const body = await loadPerson("/mock/w15-cap-b.glb", { dedupTextures: false, realism: false });
      const origDonorHeadSource = donorRig.headMap.tex.source;
      const origDonorHeadData = origDonorHeadSource.data;
      swapHead(body, donor);

      capPersonTextures(body, 8);
      expect([donorRig.headMap.state.count, donorRig.headMap.closed.count]).toEqual([0, 0]);
      expect(donorRig.headMap.tex.source).toBe(origDonorHeadSource);
      expect(donorRig.headMap.tex.source.data).toBe(origDonorHeadData);
      expect((donorRig.headMap.tex.image as { width: number }).width).toBe(16);

      const bodyHeadMesh = body.getObjectByName(donorRig.headMesh.name) as THREE.Mesh | undefined;
      const bodyHeadMap = (bodyHeadMesh?.material as THREE.MeshPhysicalMaterial | undefined)?.map;
      expect(bodyHeadMap).toBeDefined();
      expect(bodyHeadMap).not.toBe(donorRig.headMap.tex);
      expect(isOwnedCanvasTexture(bodyHeadMap)).toBe(true);
      expect((bodyHeadMap!.image as { width: number }).width).toBe(8);
      const bodyHeadMapState = trackDispose(bodyHeadMap!);

      disposePersonClone(body);
      expect(bodyHeadMapState.count).toBe(1);
      expect([donorRig.headMap.state.count, donorRig.headMap.closed.count]).toEqual([0, 0]);
      disposePersonClone(donor);
      expect([donorRig.headMap.state.count, donorRig.headMap.closed.count]).toEqual([1, 1]);

      const dedupDonorRig = makeSwapRig("CapDedupDonor");
      const dedupBodyRig = makeSwapRig("CapDedupBody");
      loadSpy.mockResolvedValueOnce(gltf(dedupDonorRig.root));
      loadSpy.mockResolvedValueOnce(gltf(dedupBodyRig.root));
      const dedupDonor = await loadPerson("/mock/w15-cap-dd.glb", { dedupTextures: true, realism: false });
      const dedupBody = await loadPerson("/mock/w15-cap-db.glb", { dedupTextures: true, realism: false });
      const dedupDonorHeadSource = dedupDonorRig.headMap.tex.source;
      swapHead(dedupBody, dedupDonor);
      capPersonTextures(dedupBody, 8);
      expect(dedupDonorRig.headMap.state.count).toBe(0);
      expect(dedupDonorRig.headMap.tex.source).toBe(dedupDonorHeadSource);
      disposePersonClone(dedupBody);
      disposePersonClone(dedupDonor);

      const sibRoot = new THREE.Group();
      const sibTex = makeDrawableTex(16, 16);
      const sibTexState = trackDispose(sibTex);
      const origSibSource = sibTex.source;
      markOwnedCanvasTexture(sibTex, sibRoot);
      const sibMat = new THREE.MeshStandardMaterial({ name: "Sib_body", map: sibTex });
      const sibMesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), sibMat);
      sibRoot.add(sibMesh);
      attachCloneAssetsOwnership(sibRoot);
      const sibling = new THREE.Group();
      sibling.add(new THREE.Mesh(sibMesh.geometry, sibMat));
      shareCloneOwnership(sibRoot, sibling);

      capPersonTextures(sibRoot, 8);
      expect(sibTexState.count).toBe(0);
      expect(sibTex.source).toBe(origSibSource);
      expect((sibTex.image as { width: number }).width).toBe(16);
      expect((sibMesh.material as THREE.MeshStandardMaterial).map).not.toBe(sibTex);
      disposePersonClone(sibRoot);
      expect(sibTexState.count).toBe(0);
      disposePersonClone(sibling);
      expect(sibTexState.count).toBe(1);

      const extRoot = new THREE.Group();
      const extTex = makeBitmapTex("ext_shared", 16, 16);
      extTex.tex.userData.shared = true;
      const extOrigSource = extTex.tex.source;
      const extMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.1, 0.1),
        new THREE.MeshStandardMaterial({ name: "Ext", map: extTex.tex }),
      );
      extRoot.add(extMesh);
      capPersonTextures(extRoot, 8);
      expect([extTex.state.count, extTex.closed.count]).toEqual([0, 0]);
      expect(extTex.tex.source).toBe(extOrigSource);
      expect((extMesh.material as THREE.MeshStandardMaterial).map).not.toBe(extTex.tex);
      disposePersonClone(extRoot);
      extTex.tex.dispose();

      const dedupRoot = new THREE.Group();
      const sharedSrcTex = makeBitmapTex("dedup_person_src", 16, 16);
      const dedupOrigSource = sharedSrcTex.tex.source;
      const dedupOrigData = dedupOrigSource.data;
      dedupRoot.add(
        new THREE.Mesh(
          new THREE.BoxGeometry(0.1, 0.1, 0.1),
          new THREE.MeshStandardMaterial({ name: "DedupMat", map: sharedSrcTex.tex }),
        ),
      );
      dedupPersonTextures(dedupRoot, "/mock/w15-dedup");
      unmarkSharedTextureSource(dedupOrigSource);
      expect(isSharedTextureSource(dedupOrigSource)).toBe(false);
      expect(hasSharedPersonTextureSource(dedupOrigSource)).toBe(true);
      capPersonTextures(dedupRoot, 8);
      expect(sharedSrcTex.closed.count).toBe(0);
      expect(dedupOrigSource.data).toBe(dedupOrigData);
      expect(sharedSrcTex.tex.source).not.toBe(dedupOrigSource);
      disposePersonClone(dedupRoot);
      sharedSrcTex.tex.dispose();
    });
  });

  test("Finding 3: disposeSupersededOwnedTexture skips shared cloneOwnedTextures until final onEmpty teardown", () => {
    const root = new THREE.Group();
    const sharedCanvas = makeDrawableTex(32, 32);
    const sharedCanvasState = trackDispose(sharedCanvas);
    markOwnedCanvasTexture(sharedCanvas, root);
    const headMat = new THREE.MeshPhysicalMaterial({ name: "Clone_head", map: sharedCanvas });
    const headMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), headMat);
    root.add(headMesh);

    attachCloneAssetsOwnership(root);
    const sibling = new THREE.Group();
    sibling.add(new THREE.Mesh(headMesh.geometry, headMat));
    shareCloneOwnership(root, sibling);
    expect(isSharedCacheTexture(sharedCanvas)).toBe(true);

    expect(disposeSupersededOwnedTexture(sharedCanvas, root)).toBe(false);
    expect(sharedCanvasState.count).toBe(0);
    expect(isOwnedCanvasTexture(sharedCanvas)).toBe(true);

    expect(darkenEyeIrises(root, { createCanvas: makeFakeCanvas })).toBe(1);
    expect(sharedCanvasState.count).toBe(0);
    expect(isOwnedCanvasTexture(sharedCanvas)).toBe(true);
    expect(headMat.map).toBe(sharedCanvas);
    const replacedMap = (headMesh.material as THREE.MeshPhysicalMaterial).map;
    expect(replacedMap).not.toBe(sharedCanvas);
    const replacedMapState = trackDispose(replacedMap!);

    disposePersonClone(root);
    expect(replacedMapState.count).toBe(1);
    expect(sharedCanvasState.count).toBe(0);
    expect(isOwnedCanvasTexture(sharedCanvas)).toBe(true);

    disposePersonClone(sibling);
    expect(sharedCanvasState.count).toBe(1);
    expect(isOwnedCanvasTexture(sharedCanvas)).toBe(false);
  });
});
