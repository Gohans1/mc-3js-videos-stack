import { describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { applyFabricWeave, applyWetSkinAndRain } from "../src/actor-fx";
import { addGrin } from "../src/expressions";
import { applyRealisticEyes, getRealisticEyesHandle } from "../src/eyes";
import { setFace } from "../src/face";
import { applyRealisticHair } from "../src/hair";
import { castPerson, releasePeople } from "../src/perform";
import { clearSharedPersonTextures, disposePersonClone, dressPerson, isSharedGeometry, isSharedMaterial, loadPerson } from "../src/person";
import { applyFaceGloss, applyRealisticSkin, isSharedTextureSource } from "../src/skin";

function makeBone(name: string, pos: [number, number, number], parent?: THREE.Object3D): THREE.Bone {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...pos);
  parent?.add(b);
  return b;
}

function makeTrackedTex(w = 128, h = 128) {
  let closeCount = 0;
  let disposed = false;
  const img = { width: w, height: h, close() { closeCount++; } };
  const tex = new THREE.Texture(img as unknown as HTMLImageElement);
  tex.addEventListener("dispose", () => { disposed = true; });
  return { tex, get closeCount() { return closeCount; }, get disposed() { return disposed; } };
}

function makeWave5Rig(opts: { withTextures?: boolean; withHiddenSkin?: boolean } = {}) {
  const root = new THREE.Group();
  root.name = "Wave5Rig";
  const hips = makeBone("mixamorigHips", [0, 0.9, 0], root);
  const spine1 = makeBone("mixamorigSpine1", [0, 0.15, 0], makeBone("mixamorigSpine", [0, 0.15, 0], hips));
  const spine2 = makeBone("mixamorigSpine2", [0, 0.15, 0], spine1);
  const head = makeBone("mixamorigHead", [0, 0.12, 0], makeBone("mixamorigNeck", [0, 0.12, 0], spine2));
  for (const [side, dir] of [["Left", 1], ["Right", -1]] as const) {
    const sh = makeBone(`mixamorig${side}Shoulder`, [0.06 * dir, 0.08, 0], spine2);
    const fore = makeBone(`mixamorig${side}ForeArm`, [0.24 * dir, 0, 0], makeBone(`mixamorig${side}Arm`, [0.14 * dir, 0, 0], sh));
    makeBone(`mixamorig${side}Hand`, [0.22 * dir, 0, 0], fore);
    const leg = makeBone(`mixamorig${side}Leg`, [0, -0.45, 0], makeBone(`mixamorig${side}UpLeg`, [0.1 * dir, -0.05, 0], hips));
    makeBone(`mixamorig${side}Foot`, [0, -0.45, 0], leg);
  }
  root.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  root.traverse((o) => { if (o instanceof THREE.Bone) bones.push(o); });
  const headIdx = bones.indexOf(head);
  const spineIdx = bones.indexOf(spine1);
  const skel = new THREE.Skeleton(bones);
  skel.calculateInverses();

  const buildMesh = (name: string, mat: THREE.Material, boneIdx: number, yOffset: number, withMorphs: boolean) => {
    const geo = new THREE.SphereGeometry(0.12, 8, 6);
    geo.translate(0, yOffset, 0);
    const count = geo.getAttribute("position").count;
    const si = new Uint16Array(count * 4);
    const sw = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) { si[i * 4] = boneIdx; sw[i * 4] = 1; }
    geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
    geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
    if (withMorphs) {
      geo.morphTargetsRelative = true;
      const smileL = new Float32Array(count * 3);
      const smileR = new Float32Array(count * 3);
      const normL = new Float32Array(count * 3);
      const normR = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        smileL[i * 3] = 0.008; smileL[i * 3 + 1] = 0.006;
        smileR[i * 3] = -0.008; smileR[i * 3 + 1] = 0.006;
        normL[i * 3 + 2] = 0.02; normR[i * 3 + 2] = 0.02;
      }
      geo.morphAttributes.position = [new THREE.BufferAttribute(smileL, 3), new THREE.BufferAttribute(smileR, 3)];
      geo.morphAttributes.normal = [new THREE.BufferAttribute(normL, 3), new THREE.BufferAttribute(normR, 3)];
    }
    const mesh = new THREE.SkinnedMesh(geo, mat);
    mesh.name = name;
    if (withMorphs) {
      mesh.morphTargetDictionary = { mouthSmileLeft: 0, mouthSmileRight: 1 };
      mesh.morphTargetInfluences = [0, 0];
    }
    mesh.bind(skel);
    return mesh;
  };

  const tracked: Record<string, ReturnType<typeof makeTrackedTex>> = {};
  const mats = {
    head: new THREE.MeshPhysicalMaterial({ name: "m01_head" }),
    shirt: new THREE.MeshPhysicalMaterial({ name: "cotton_shirt" }),
    eye: new THREE.MeshPhysicalMaterial({ name: "brown_eye" }),
    hair: new THREE.MeshPhysicalMaterial({ name: "m01_hair" }),
  };
  if (opts.withTextures) {
    for (const [k, m] of Object.entries(mats)) {
      tracked[k] = makeTrackedTex(128, 128);
      m.map = tracked[k]!.tex;
    }
  }
  const headMesh = buildMesh("head", mats.head, headIdx, 0.8, true);
  const shirtMesh = buildMesh("shirt", mats.shirt, spineIdx, 1.0, false);
  const eyeMesh = buildMesh("eyes", mats.eye, headIdx, 0.82, false);
  const hairMesh = buildMesh("hair", mats.hair, headIdx, 0.9, false);
  headMesh.userData.MhObjectType = "Basemesh";
  shirtMesh.userData.MhObjectType = "Clothes";
  eyeMesh.userData.MhObjectType = "Eyes";
  hairMesh.userData.MhObjectType = "Hair";
  root.add(headMesh, shirtMesh, eyeMesh, hairMesh);
  if (opts.withHiddenSkin) {
    tracked.hiddenRough = makeTrackedTex(32, 32);
    tracked.hiddenSpec = makeTrackedTex(32, 32);
    const hiddenMat = new THREE.MeshPhysicalMaterial({ name: "m02_head", roughnessMap: tracked.hiddenRough.tex, specularIntensityMap: tracked.hiddenSpec.tex });
    const hiddenSkinMesh = buildMesh("hidden_head", hiddenMat, headIdx, 0.8, false);
    hiddenSkinMesh.userData.MhObjectType = "Basemesh";
    hiddenSkinMesh.visible = false;
    root.add(hiddenSkinMesh);
  }
  root.updateMatrixWorld(true);
  return { root, headMesh, shirtMesh, eyeMesh, hairMesh, tracked };
}

function compileUniforms(mat: THREE.Material): Record<string, { value: unknown }> {
  const shader = {
    vertexShader: "#include <common>\n#include <project_vertex>",
    fragmentShader:
      "#include <common>\n#include <lights_physical_pars_fragment>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <lights_physical_fragment>\n#include <map_fragment>\n#include <aomap_fragment>",
    uniforms: {} as Record<string, { value: unknown }>,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader.uniforms;
}

describe("Wave-5 actor fixes: addGrin isolation, capped castPerson bypass, post-cast FX/skin/gloss/eyes isolation, recolour dye cleanup", () => {
  test("Bug 1: addGrin derives a shared cached geometry instead of mutating shared cached geometry in-place, and disposes on releasePeople", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => ({
      scene: makeWave5Rig().root,
    }) as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);

    try {
      releasePeople();
      const urlA = "http://localhost/wave5-grin-a.glb";
      const urlB = "http://localhost/wave5-grin-b.glb";
      const urlLazy = "http://localhost/wave5-grin-lazy.glb";

      const actor1 = await castPerson(urlA, { eagerMorphs: true, realism: false });
      const actor2 = await castPerson(urlA, { eagerMorphs: true, realism: false });
      const actor3 = await castPerson(urlA, { eagerMorphs: true, realism: false });
      const actorB = await castPerson(urlB, { eagerMorphs: true, realism: false });

      const head1 = actor1.getObjectByName("head") as THREE.SkinnedMesh;
      const head2 = actor2.getObjectByName("head") as THREE.SkinnedMesh;
      const head3 = actor3.getObjectByName("head") as THREE.SkinnedMesh;
      const headB = actorB.getObjectByName("head") as THREE.SkinnedMesh;
      const origGeo = head3.geometry;
      expect(isSharedGeometry(origGeo)).toBe(true);
      expect(origGeo.morphAttributes.position?.length).toBe(2);
      expect(origGeo.morphAttributes.normal?.length).toBe(2);

      expect(addGrin(actor1)).toBe(1);
      expect(addGrin(actor2)).toBe(1);
      expect(addGrin(actorB)).toBe(1);

      const grinGeo = head1.geometry;
      const grinGeoB = headB.geometry;
      expect(grinGeo).not.toBe(origGeo);
      expect(head2.geometry).toBe(grinGeo);
      expect(isSharedGeometry(grinGeo)).toBe(true);
      expect(grinGeo.getAttribute("position")).toBe(origGeo.getAttribute("position"));
      expect(grinGeo.morphAttributes.position?.length).toBe(3);
      expect(grinGeo.morphAttributes.normal?.length).toBe(3);
      expect(grinGeo.userData.grin).toBe(2);

      expect(origGeo.morphAttributes.position?.length).toBe(2);
      expect(origGeo.morphAttributes.normal?.length).toBe(2);
      expect(origGeo.userData.grin).toBeUndefined();
      expect(head3.geometry).toBe(origGeo);
      expect(head3.morphTargetDictionary?.grin).toBeUndefined();
      expect(head3.morphTargetInfluences?.length).toBe(2);

      setFace(actor1, { grin: 0.9 });
      expect(head1.morphTargetInfluences?.[2]).toBeCloseTo(0.9, 5);
      expect(head2.morphTargetInfluences?.[2]).toBe(0);
      expect(head3.morphTargetInfluences?.length).toBe(2);

      expect(addGrin(actor1)).toBe(1);
      expect(head1.geometry).toBe(grinGeo);
      expect(grinGeo.morphAttributes.position?.length).toBe(3);

      let grinADisposed = false;
      let grinBDisposed = false;
      grinGeo.addEventListener("dispose", () => { grinADisposed = true; });
      grinGeoB.addEventListener("dispose", () => { grinBDisposed = true; });

      disposePersonClone(actor1);
      expect(grinADisposed).toBe(false);

      releasePeople(urlA);
      expect(grinADisposed).toBe(true);
      expect(grinBDisposed).toBe(false);

      const lazy1 = await castPerson(urlLazy, { realism: false });
      const lazy2 = await castPerson(urlLazy, { realism: false });
      setFace(lazy2, { mouthSmileLeft: 0.4 });
      const lazyHead1 = lazy1.getObjectByName("head") as THREE.SkinnedMesh;
      const lazyHead2 = lazy2.getObjectByName("head") as THREE.SkinnedMesh;
      const sharedFullLazy = lazyHead2.geometry;
      expect(addGrin(lazy1)).toBe(1);
      const lazyGrinGeo = lazyHead1.geometry;
      expect(lazyGrinGeo).not.toBe(sharedFullLazy);
      expect(sharedFullLazy.morphAttributes.position?.length).toBe(2);
      expect(sharedFullLazy.userData.grin).toBeUndefined();
      expect(lazyHead2.morphTargetInfluences?.length).toBe(2);

      let lazyGrinDisposed = false;
      lazyGrinGeo.addEventListener("dispose", () => { lazyGrinDisposed = true; });
      releasePeople(urlLazy);
      expect(lazyGrinDisposed).toBe(true);

      releasePeople(urlB);
      expect(grinBDisposed).toBe(true);
      for (const a of [actor2, actor3, actorB, lazy1, lazy2]) disposePersonClone(a);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }

    const standalone = makeWave5Rig();
    const unsharedGeo = standalone.headMesh.geometry;
    expect(isSharedGeometry(unsharedGeo)).toBe(false);
    expect(addGrin(standalone.headMesh)).toBe(1);
    expect(standalone.headMesh.geometry).toBe(unsharedGeo);
    expect(unsharedGeo.morphAttributes.position?.length).toBe(3);
    expect(addGrin(standalone.headMesh)).toBe(1);
    expect(unsharedGeo.morphAttributes.position?.length).toBe(3);
  });

  test("Bug 2: castPerson with maxTextureSize bypasses basePeople, closes full-res ImageBitmaps, shares shrunk sources across capped looks, and loads full-res on demand", async () => {
    const prevOffscreen = globalThis.OffscreenCanvas;
    class FakeOffscreenCanvas {
      width: number;
      height: number;
      constructor(w: number, h: number) { this.width = w; this.height = h; }
      getContext() {
        return {
          imageSmoothingQuality: "high",
          drawImage: () => {},
          getImageData: () => ({ data: new Uint8ClampedArray(this.width * this.height * 4).fill(255) }),
        };
      }
    }
    Object.defineProperty(globalThis, "OffscreenCanvas", { value: FakeOffscreenCanvas, configurable: true, writable: true });

    const loads: Record<string, ReturnType<typeof makeTrackedTex>>[] = [];
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => {
      const rig = makeWave5Rig({ withTextures: true });
      loads.push(rig.tracked);
      return { scene: rig.root } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
    });

    try {
      releasePeople();
      clearSharedPersonTextures();
      const url = "http://localhost/wave5-capped.glb";
      const headTexOf = (a: THREE.Object3D) => ((a.getObjectByName("head") as THREE.Mesh).material as THREE.MeshStandardMaterial).map!;
      const cap1 = await castPerson(url, { maxTextureSize: 64, realism: false });
      expect(loads.length).toBe(1);
      for (const item of Object.values(loads[0]!)) expect(item.closeCount).toBe(1);
      const cap1HeadTex = headTexOf(cap1);
      expect([(cap1HeadTex.image as { width: number }).width, isSharedTextureSource(cap1HeadTex.source)]).toEqual([64, true]);

      const cap2 = await castPerson(url, { maxTextureSize: 64, realism: false, dye: { shirt: "#224466" } });
      expect(loads.length).toBe(2);
      for (const item of Object.values(loads[1]!)) expect(item.closeCount).toBe(1);
      expect(headTexOf(cap2).source).toBe(cap1HeadTex.source);

      const full = await castPerson(url, { realism: false });
      expect(loads.length).toBe(3);
      for (const item of Object.values(loads[2]!)) expect(item.closeCount).toBe(0);
      expect((headTexOf(full).image as { width: number }).width).toBe(128);

      const cap3 = await castPerson(url, { maxTextureSize: 32, realism: false });
      expect([loads.length, (headTexOf(cap3).image as { width: number }).width]).toEqual([3, 32]);
      for (const item of Object.values(loads[2]!)) expect(item.closeCount).toBe(0);
      for (const a of [cap1, cap2, cap3, full]) disposePersonClone(a);
      releasePeople(url);
      for (const item of Object.values(loads[2]!)) expect(item.closeCount).toBe(1);
    } finally {
      releasePeople();
      clearSharedPersonTextures();
      loadSpy.mockRestore();
      Object.defineProperty(globalThis, "OffscreenCanvas", { value: prevOffscreen, configurable: true, writable: true });
    }
  });

  test("Bug 3: applyWetSkinAndRain, applyFabricWeave, applyRealisticSkin, applyFaceGloss, and applyRealisticEyes isolate shared materials/geometries across clones without UAF", async () => {
    const trackedList: Record<string, ReturnType<typeof makeTrackedTex>>[] = [];
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => {
      const rig = makeWave5Rig({ withTextures: true, withHiddenSkin: true });
      trackedList.push(rig.tracked);
      return { scene: rig.root } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
    });

    try {
      releasePeople();
      const url = "http://localhost/wave5-fx-isolation.glb";
      const actor1 = await castPerson(url, { realism: false });
      const actor2 = await castPerson(url, { realism: false });

      const head1 = actor1.getObjectByName("head") as THREE.SkinnedMesh;
      const head2 = actor2.getObjectByName("head") as THREE.SkinnedMesh;
      const shirt1 = actor1.getObjectByName("shirt") as THREE.SkinnedMesh;
      const shirt2 = actor2.getObjectByName("shirt") as THREE.SkinnedMesh;
      const eyes1 = actor1.getObjectByName("eyes") as THREE.SkinnedMesh;
      const eyes2 = actor2.getObjectByName("eyes") as THREE.SkinnedMesh;

      const sharedHeadMat = head2.material as THREE.MeshPhysicalMaterial;
      const sharedShirtMat = shirt2.material as THREE.MeshPhysicalMaterial;
      const sharedEyeMat = eyes2.material as THREE.MeshPhysicalMaterial;
      const sharedHeadGeo = head2.geometry;
      expect([isSharedMaterial(sharedHeadMat), isSharedMaterial(sharedShirtMat), isSharedMaterial(sharedEyeMat), isSharedGeometry(sharedHeadGeo)]).toEqual([true, true, true, true]);

      const wet = applyWetSkinAndRain(actor1, { wetness: 0.85 });
      const wetHeadMat = head1.material as THREE.Material;
      expect(wetHeadMat).not.toBe(sharedHeadMat);
      expect(wetHeadMat.customProgramCacheKey()).toContain("ra-wet-rain-v1");
      expect(sharedHeadMat.customProgramCacheKey()).not.toContain("ra-wet-rain-v1");
      let wetMatDisposed = false;
      wetHeadMat.addEventListener("dispose", () => { wetMatDisposed = true; });
      wet.dispose();
      expect(wetMatDisposed).toBe(true);
      expect(head1.material).toBe(sharedHeadMat);

      const origSheen = sharedShirtMat.sheen;
      const weave = applyFabricWeave(actor1, { kind: "denim", sheen: 0.85 });
      const weaveMat = shirt1.material as THREE.MeshPhysicalMaterial;
      expect(weaveMat).not.toBe(sharedShirtMat);
      expect(weaveMat.sheen).toBeCloseTo(0.85, 5);
      expect(weaveMat.customProgramCacheKey()).toContain("ra-fabric-v1");
      expect(sharedShirtMat.sheen).toBe(origSheen);
      expect(sharedShirtMat.customProgramCacheKey()).not.toContain("ra-fabric-v1");
      let weaveMatDisposed = false;
      weaveMat.addEventListener("dispose", () => { weaveMatDisposed = true; });
      weave.dispose();
      expect(weaveMatDisposed).toBe(true);
      expect(shirt1.material).toBe(sharedShirtMat);

      const skin = applyRealisticSkin(actor1, { flush: 0.75 });
      const skinMat = head1.material as THREE.Material;
      const skinGeo = head1.geometry;
      expect(skinMat).not.toBe(sharedHeadMat);
      expect(skinMat.customProgramCacheKey()).toContain("ra-skin-v1");
      expect(sharedHeadMat.customProgramCacheKey()).not.toContain("ra-skin-v1");
      expect(skinGeo).not.toBe(sharedHeadGeo);
      expect(skinGeo.getAttribute("aSkinCurvature")).toBeDefined();
      expect(sharedHeadGeo.getAttribute("aSkinCurvature")).toBeUndefined();

      setFace(actor1, { mouthSmileLeft: 0.5 });
      expect(head1.geometry.getAttribute("aSkinCurvature")).toBeDefined();
      expect(head1.morphTargetInfluences?.[0]).toBeCloseTo(0.5, 5);

      let skinGeoDisposed = false;
      skinGeo.addEventListener("dispose", () => { skinGeoDisposed = true; });
      skin.dispose();
      expect(head1.material).toBe(sharedHeadMat);
      expect(skinGeoDisposed).toBe(false);
      expect(sharedHeadGeo.getAttribute("position")).toBeDefined();
      expect(head2.geometry.getAttribute("aSkinCurvature")).toBeUndefined();

      const eyes = applyRealisticEyes(actor1, { pupilDilation: 0.8 });
      const eyeMat1 = eyes1.material as THREE.Material;
      expect(eyeMat1).not.toBe(sharedEyeMat);
      expect(eyeMat1.customProgramCacheKey()).toContain("ra-eyes-v1");
      expect(sharedEyeMat.customProgramCacheKey()).not.toContain("ra-eyes-v1");
      expect(getRealisticEyesHandle(actor2)).toBeUndefined();
      const uEye1 = compileUniforms(eyeMat1);
      eyes.setBlinkOcclusion(0.65);
      expect(uEye1.uEyeBlinkLeft?.value).toBeCloseTo(0.65, 5);
      let eyeMatDisposed = false;
      eyeMat1.addEventListener("dispose", () => { eyeMatDisposed = true; });
      eyes.dispose();
      expect(eyeMatDisposed).toBe(true);
      expect(eyes1.material).toBe(sharedEyeMat);
      expect(getRealisticEyesHandle(actor1)).toBeUndefined();

      const glossUrl = "http://localhost/wave5-gloss-hidden.glb";
      const gloss1 = await castPerson(glossUrl, { maxTextureSize: 128, dedupTextures: false, realism: false });
      const gloss2 = await castPerson(glossUrl, { maxTextureSize: 128, dedupTextures: false, realism: false });
      const hidden1 = gloss1.getObjectByName("hidden_head") as THREE.SkinnedMesh;
      const hidden2 = gloss2.getObjectByName("hidden_head") as THREE.SkinnedMesh;
      const hiddenMat2 = hidden2.material as THREE.MeshPhysicalMaterial;
      const origHiddenRough = hiddenMat2.roughnessMap!;
      const origHiddenSpec = hiddenMat2.specularIntensityMap!;
      expect(isSharedTextureSource(origHiddenRough.source)).toBe(false);
      applyFaceGloss(gloss1);
      expect(hidden1.material).not.toBe(hiddenMat2);
      expect(hiddenMat2.roughnessMap).toBe(origHiddenRough);
      expect(hiddenMat2.specularIntensityMap).toBe(origHiddenSpec);
      const hiddenTracked = trackedList[1]!;
      expect([hiddenTracked.hiddenRough!.disposed, hiddenTracked.hiddenRough!.closeCount, hiddenTracked.hiddenSpec!.disposed, hiddenTracked.hiddenSpec!.closeCount]).toEqual([false, 0, false, 0]);

      const defaultUrl = "http://localhost/wave5-fx-default-realism.glb";
      const def1 = await castPerson(defaultUrl);
      const def2 = await castPerson(defaultUrl);
      const defHead1 = def1.getObjectByName("head") as THREE.SkinnedMesh;
      const defHead2 = def2.getObjectByName("head") as THREE.SkinnedMesh;
      const defShirt1 = def1.getObjectByName("shirt") as THREE.SkinnedMesh;
      const defShirt2 = def2.getObjectByName("shirt") as THREE.SkinnedMesh;
      const defHair1 = def1.getObjectByName("hair") as THREE.SkinnedMesh;
      const defHair2 = def2.getObjectByName("hair") as THREE.SkinnedMesh;
      const defSharedHead = defHead2.material as THREE.Material;
      const defSharedShirt = defShirt2.material as THREE.Material;
      const defSharedHair = defHair2.material as THREE.Material;
      expect([defHead1.material, defShirt1.material, defHair1.material]).toEqual([defSharedHead, defSharedShirt, defSharedHair]);

      const customSkin = applyRealisticSkin(def1, { flush: 0.9 });
      const customHeadMat = defHead1.material as THREE.Material;
      expect(customHeadMat).not.toBe(defSharedHead);
      expect(compileUniforms(customHeadMat).uSkinFlush?.value).toBeCloseTo(0.9, 5);
      expect(compileUniforms(defSharedHead).uSkinFlush?.value).toBe(0);
      let customHeadDisposed = false;
      customHeadMat.addEventListener("dispose", () => { customHeadDisposed = true; });
      customSkin.dispose();
      expect([customHeadDisposed, defHead1.material === defSharedHead, defSharedHead.customProgramCacheKey().includes("ra-skin-v1")]).toEqual([true, true, true]);

      const customWeave = applyFabricWeave(def1, { kind: "denim", sheen: 0.9 });
      const customShirtMat = defShirt1.material as THREE.Material;
      expect(customShirtMat).not.toBe(defSharedShirt);
      let customShirtDisposed = false;
      customShirtMat.addEventListener("dispose", () => { customShirtDisposed = true; });
      customWeave.dispose();
      expect([customShirtDisposed, defShirt1.material === defSharedShirt, defSharedShirt.customProgramCacheKey().includes("ra-fabric-v1")]).toEqual([true, true, true]);

      const customHair = applyRealisticHair(def1, { configureTransparency: false, backlitStrength: 1.2 });
      const customHairMat = defHair1.material as THREE.Material;
      expect(customHairMat).not.toBe(defSharedHair);
      let customHairDisposed = false;
      customHairMat.addEventListener("dispose", () => { customHairDisposed = true; });
      customHair.dispose();
      expect([customHairDisposed, defHair1.material === defSharedHair, defSharedHair.customProgramCacheKey().includes("ra-hair-v1")]).toEqual([true, true, true]);

      const stackedSkin = applyRealisticSkin(def1, { flush: 0.8 });
      const stackedMat = defHead1.material as THREE.Material;
      const stackedRain = applyWetSkinAndRain(def1, { wetness: 0.7 });
      let stackedMatDisposed = false;
      stackedMat.addEventListener("dispose", () => { stackedMatDisposed = true; });
      stackedSkin.dispose();
      expect([stackedMatDisposed, defHead1.material === stackedMat, stackedMat.customProgramCacheKey().includes("ra-wet-rain-v1")]).toEqual([false, true, true]);
      stackedRain.dispose();

      for (const a of [actor1, actor2, gloss1, gloss2, def1, def2]) disposePersonClone(a);
      releasePeople();
      expect(skinGeoDisposed).toBe(true);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }
  });

  test("Bug 4: recolour with look.dye disposes dropped unshared Texture and closes ImageBitmap while protecting shared/reused textures", async () => {
    const loads: Record<string, ReturnType<typeof makeTrackedTex>>[] = [];
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => {
      const rig = makeWave5Rig({ withTextures: true });
      loads.push(rig.tracked);
      return { scene: rig.root } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
    });

    try {
      releasePeople();
      clearSharedPersonTextures();

      await loadPerson("http://localhost/wave5-dye-man.glb", { mannequin: true, dye: { shirt: "#112233" } });
      expect([loads[0]!.shirt!.disposed, loads[0]!.shirt!.closeCount, loads[0]!.head!.disposed, loads[0]!.head!.closeCount]).toEqual([true, 1, true, 1]);

      await loadPerson("http://localhost/wave5-dye-nodedup.glb", { dye: { shirt: "#224466" }, dedupTextures: false, realism: false });
      expect([loads[1]!.shirt!.disposed, loads[1]!.shirt!.closeCount, loads[1]!.head!.disposed, loads[1]!.head!.closeCount]).toEqual([true, 1, false, 0]);

      const sharedUrl = "http://localhost/wave5-dye-shared-cast.glb";
      const undyed = await castPerson(sharedUrl, { realism: false });
      const dyed = await castPerson(sharedUrl, { dye: { shirt: "#aa3322" }, realism: false });
      const sharedShirtRec = loads[2]!.shirt!;
      expect([sharedShirtRec.disposed, sharedShirtRec.closeCount]).toEqual([false, 0]);
      expect(((undyed.getObjectByName("shirt") as THREE.Mesh).material as THREE.MeshStandardMaterial).map).toBe(sharedShirtRec.tex);
      expect(((dyed.getObjectByName("shirt") as THREE.Mesh).material as THREE.MeshStandardMaterial).map).toBeNull();
      disposePersonClone(undyed);
      disposePersonClone(dyed);
    } finally {
      releasePeople();
      clearSharedPersonTextures();
      loadSpy.mockRestore();
    }

    const rig = makeWave5Rig({ withTextures: true });
    const sharedTex = rig.tracked.shirt!;
    const twinMesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshPhysicalMaterial({ name: "jacket", map: sharedTex.tex }));
    twinMesh.userData.MhObjectType = "Clothes";
    rig.root.add(twinMesh);
    dressPerson(rig.root, { dye: { shirt: "#334455" }, realism: false });
    expect([sharedTex.disposed, sharedTex.closeCount]).toEqual([false, 0]);
  });
});
