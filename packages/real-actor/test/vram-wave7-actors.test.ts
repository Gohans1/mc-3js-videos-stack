import { describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { bakeFabricWeaveNormalMap } from "../src/actor-fx";
import { cloneRealisticEyes, getRealisticEyesHandle } from "../src/eyes";
import { setFace } from "../src/face";
import { createFootShadowTexture } from "../src/foot-shadow";
import { frayRoots, groomHair } from "../src/hair";
import { castPerson, releasePeople } from "../src/perform";
import {
  disposeCachedPersonScenes, disposePersonClone, dressPerson, ensureFaceMorphs, leanFace, splitStaticMorphMesh,
} from "../src/person";
import { createAnimalEyeball } from "../src/quadruped";
import {
  type AtlasCanvasLike, applyRealisticSkin, attachMaterialShaderHook, darkenEyeIrises, isPersistentTexture,
} from "../src/skin";
import { dyeMaterials, fitCollar, matchSkinTone, paintClothes, recolorAtlas, swapHead } from "../src/wardrobe";

function trackDispose(target: { addEventListener: (type: "dispose", fn: () => void) => void }) {
  const state = { disposed: false };
  target.addEventListener("dispose", () => { state.disposed = true; });
  return state;
}

function makeBone(name: string, pos: [number, number, number], parent?: THREE.Object3D): THREE.Bone {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...pos);
  parent?.add(b);
  return b;
}

function makeFakeCanvas(w: number, h: number, fill: [number, number, number, number] = [200, 150, 120, 255]) {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = fill[0];
    buf[i + 1] = fill[1];
    buf[i + 2] = fill[2];
    buf[i + 3] = fill[3];
  }
  const canvas: AtlasCanvasLike & { pixels: Uint8ClampedArray } = {
    width: w, height: h, pixels: buf,
    getContext: () => ({
      drawImage() {},
      getImageData: (_x: number, _y: number, sw: number, sh: number) => ({ data: new Uint8ClampedArray(buf.subarray(0, sw * sh * 4)) }),
      putImageData(img: { data: Uint8ClampedArray }) { buf.set(img.data.subarray(0, buf.length)); },
    }),
  };
  return canvas;
}

function makeDrawableTex(w = 16, h = 16, fill: [number, number, number, number] = [200, 150, 120, 255]): THREE.Texture {
  const tex = new THREE.Texture(makeFakeCanvas(w, h, fill) as unknown as HTMLCanvasElement);
  tex.needsUpdate = true;
  return tex;
}

function compileShader(mat: THREE.Material) {
  const shader = {
    vertexShader: "#include <common>\n#include <begin_vertex>\n#include <project_vertex>",
    fragmentShader:
      "#include <common>\n#include <lights_physical_pars_fragment>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <lights_physical_fragment>\n#include <map_fragment>\n#include <aomap_fragment>",
    uniforms: {} as Record<string, { value: unknown }>,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader;
}

function buildWave7Rig(opts: { zeroMorph?: boolean; withEyes?: boolean; withSplitHair?: boolean } = {}) {
  const root = new THREE.Group();
  root.name = "Wave7Rig";
  const hips = makeBone("mixamorigHips", [0, 0.9, 0], root);
  const spine1 = makeBone("mixamorigSpine1", [0, 0.15, 0], makeBone("mixamorigSpine", [0, 0.15, 0], hips));
  const spine2 = makeBone("mixamorigSpine2", [0, 0.15, 0], spine1);
  const neck = makeBone("mixamorigNeck", [0, 0.12, 0], spine2);
  const head = makeBone("mixamorigHead", [0, 0.12, 0], neck);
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
  const neckIdx = bones.indexOf(neck);
  const skel = new THREE.Skeleton(bones);
  skel.calculateInverses();

  const skinGeo = (geo: THREE.BufferGeometry, boneIdx: number) => {
    const count = geo.getAttribute("position").count;
    const si = new Uint16Array(count * 4);
    const sw = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) { si[i * 4] = boneIdx; sw[i * 4] = 1; }
    geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
    geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
    return geo;
  };

  const baseGeo = skinGeo(new THREE.PlaneGeometry(0.4, 1.5, 19, 19), headIdx);
  baseGeo.translate(0, 1.0, 0.05);
  baseGeo.morphTargetsRelative = true;
  const pos = baseGeo.getAttribute("position");
  const smile = new Float32Array(pos.count * 3);
  const blink = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) > 1.45) smile[i * 3 + 1] = 0.015;
    if (pos.getY(i) > 1.55) blink[i * 3 + 1] = -0.008;
  }
  const morphList: THREE.BufferAttribute[] = [new THREE.BufferAttribute(smile, 3), new THREE.BufferAttribute(blink, 3)];
  const dict: Record<string, number> = { mouthSmileLeft: 0, eyeBlinkLeft: 1 };
  if (opts.zeroMorph) {
    morphList.push(new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3));
    dict.jawForward = 2;
  }
  baseGeo.morphAttributes.position = morphList;

  const headMat = new THREE.MeshStandardMaterial({ name: "m01_head", map: makeDrawableTex(16, 16) });
  const headMesh = new THREE.SkinnedMesh(baseGeo, headMat);
  headMesh.name = "head";
  headMesh.userData.MhObjectType = "Basemesh";
  headMesh.morphTargetDictionary = { ...dict };
  headMesh.morphTargetInfluences = morphList.map(() => 0);
  headMesh.bind(skel);
  root.add(headMesh);

  const shirtGeo = skinGeo(new THREE.CylinderGeometry(0.12, 0.14, 0.4, 12, 4), neckIdx);
  shirtGeo.translate(0, 1.25, 0);
  const shirtMat = new THREE.MeshStandardMaterial({ name: "shirt_body", map: makeDrawableTex(16, 16, [180, 130, 100, 255]) });
  const shirtMesh = new THREE.SkinnedMesh(shirtGeo, shirtMat);
  shirtMesh.name = "shirt";
  shirtMesh.userData.MhObjectType = "Clothes";
  shirtMesh.bind(skel);
  root.add(shirtMesh);

  let eyeMesh: THREE.SkinnedMesh | undefined;
  if (opts.withEyes) {
    const eyeGeo = skinGeo(new THREE.SphereGeometry(0.015, 8, 6), headIdx);
    eyeGeo.translate(0.03, 1.62, 0.08);
    eyeMesh = new THREE.SkinnedMesh(eyeGeo, new THREE.MeshStandardMaterial({ name: "m01_eyes", map: makeDrawableTex(16, 16) }));
    eyeMesh.name = "eyes";
    eyeMesh.userData.MhObjectType = "Eyes";
    eyeMesh.bind(skel);
    root.add(eyeMesh);
  }

  let hairA: THREE.SkinnedMesh | undefined;
  let hairB: THREE.SkinnedMesh | undefined;
  if (opts.withSplitHair) {
    const hairMat = new THREE.MeshStandardMaterial({ name: "m01_hair_opacity", map: makeDrawableTex(16, 16) });
    const gA = skinGeo(new THREE.SphereGeometry(0.12, 8, 6), headIdx).translate(0, 1.68, 0);
    const gB = skinGeo(new THREE.SphereGeometry(0.12, 8, 6), headIdx).translate(0, 1.69, 0);
    hairA = new THREE.SkinnedMesh(gA, hairMat);
    hairA.name = "Hair";
    hairA.userData.MhObjectType = "Hair";
    hairA.bind(skel);
    hairB = new THREE.SkinnedMesh(gB, hairMat);
    hairB.name = "Hair__morph";
    hairB.userData.MhObjectType = "Hair";
    hairB.bind(skel);
    root.add(hairA, hairB);
  }

  root.updateMatrixWorld(true);
  return { root, headMesh, shirtMesh, eyeMesh, hairA, hairB, skel };
}

describe("Wave-7 actor VRAM sharing, UAF safety, and cleanup", () => {
  test("Bug 1: applyRealisticSkin caches shared curvature geos across castPerson variants and reuses matching smoothPasses post-cast", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => ({
      scene: buildWave7Rig({ zeroMorph: false }).root,
    }) as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);

    try {
      const url = "http://localhost/wave7-bug1-zerofree.glb";
      const red = await castPerson(url, { dye: { shirt: "#cc2222" } });
      const blue = await castPerson(url, { dye: { shirt: "#2244cc" } });
      const redStatic = red.getObjectByName("head") as THREE.SkinnedMesh;
      const blueStatic = blue.getObjectByName("head") as THREE.SkinnedMesh;
      const redMorph = red.getObjectByName("head__morph") as THREE.SkinnedMesh;
      const blueMorph = blue.getObjectByName("head__morph") as THREE.SkinnedMesh;

      expect(redStatic.geometry).toBe(blueStatic.geometry);
      expect(redMorph.geometry).toBe(blueMorph.geometry);
      expect(redStatic.geometry.getAttribute("aSkinCurvature")).toBeDefined();
      expect(redMorph.geometry.getAttribute("aSkinCurvature")).toBeDefined();

      ensureFaceMorphs(red);
      ensureFaceMorphs(blue);
      expect(redMorph.geometry).toBe(blueMorph.geometry);

      const preStaticGeo = redStatic.geometry;
      const preMorphGeo = redMorph.geometry;
      const postHandle = applyRealisticSkin(red, { wetness: 0.65 });
      expect([redStatic.geometry === preStaticGeo, redMorph.geometry === preMorphGeo]).toEqual([true, true]);
      postHandle.dispose();

      const smooth4A = applyRealisticSkin(red, { smoothPasses: 4 });
      const geo4 = redStatic.geometry;
      expect(geo4).not.toBe(preStaticGeo);
      expect(geo4.getAttribute("aSkinCurvature")).toBeDefined();
      const smooth4B = applyRealisticSkin(blue, { smoothPasses: 4 });
      expect(blueStatic.geometry).toBe(geo4);
      const smooth4Reused = applyRealisticSkin(red, { smoothPasses: 4 });
      expect(redStatic.geometry).toBe(geo4);
      smooth4Reused.dispose();

      const split4Rig = buildWave7Rig({ zeroMorph: false });
      const hSplit4 = applyRealisticSkin(split4Rig.root, { smoothPasses: 4 });
      expect(splitStaticMorphMesh(split4Rig.root)).toBe(1);
      const s4Static = (split4Rig.root.getObjectByName("head") as THREE.SkinnedMesh).geometry;
      const s4Curv = s4Static.getAttribute("aSkinCurvature");
      const hSplit4Again = applyRealisticSkin(split4Rig.root, { smoothPasses: 4 });
      expect((split4Rig.root.getObjectByName("head") as THREE.SkinnedMesh).geometry.getAttribute("aSkinCurvature")).toBe(s4Curv);
      hSplit4Again.dispose();
      hSplit4.dispose();
      disposePersonClone(split4Rig.root);

      const geo4State = trackDispose(geo4);
      smooth4A.dispose();
      smooth4B.dispose();
      expect([geo4State.disposed, redStatic.geometry === preStaticGeo]).toEqual([false, true]);

      disposePersonClone(red);
      disposePersonClone(blue);
      releasePeople();
      expect(geo4State.disposed).toBe(true);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }
  });

  test("Bug 2: leanMorphCache and splitMorphCache mark derived geos shared without UAF on disposePersonClone, and isolate non-shared clones", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => ({
      scene: buildWave7Rig({ zeroMorph: true }).root,
    }) as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);

    try {
      const leanUrl = "http://localhost/wave7-bug2-lean.glb";
      const l1 = await castPerson(leanUrl, { leanFace: false, eagerMorphs: true, realism: false });
      const l2 = await castPerson(leanUrl, { leanFace: false, eagerMorphs: true, realism: false });
      leanFace(l1);
      leanFace(l2);
      const h2 = l2.getObjectByName("head") as THREE.SkinnedMesh;
      const l2State = trackDispose(h2.geometry);

      disposePersonClone(l1);
      expect(l2State.disposed).toBe(false);
      expect(Object.keys(h2.geometry.attributes).length).toBeGreaterThan(0);
      expect(h2.geometry.index).not.toBeNull();

      const l3 = await castPerson(leanUrl, { realism: false });
      const h3 = l3.getObjectByName("head") as THREE.SkinnedMesh;
      expect(Object.keys(h3.geometry.attributes).length).toBeGreaterThan(0);
      expect(h3.geometry.index).not.toBeNull();

      const splitUrl = "http://localhost/wave7-bug2-split.glb";
      const sp1 = await castPerson(splitUrl, { leanFace: false, eagerMorphs: true, realism: false });
      const sp2 = await castPerson(splitUrl, { leanFace: false, eagerMorphs: true, realism: false });
      expect([splitStaticMorphMesh(sp1), splitStaticMorphMesh(sp2)]).toEqual([1, 1]);
      const sp2Static = sp2.getObjectByName("head") as THREE.SkinnedMesh;
      const sp2Morph = sp2.getObjectByName("head__morph") as THREE.SkinnedMesh;
      const sp2StaticState = trackDispose(sp2Static.geometry);
      const sp2MorphState = trackDispose(sp2Morph.geometry);

      disposePersonClone(sp1);
      expect([sp2StaticState.disposed, sp2MorphState.disposed]).toEqual([false, false]);
      expect(Object.keys(sp2Static.geometry.attributes).length).toBeGreaterThan(0);
      expect(Object.keys(sp2Morph.geometry.attributes).length).toBeGreaterThan(0);

      for (const a of [l2, l3, sp2]) disposePersonClone(a);
      releasePeople();
      expect([l2State.disposed, sp2StaticState.disposed, sp2MorphState.disposed]).toEqual([true, true, true]);

      const s1 = buildWave7Rig({ zeroMorph: true }).root;
      const s2 = buildWave7Rig({ zeroMorph: true }).root;
      leanFace(s1);
      leanFace(s2);
      splitStaticMorphMesh(s1);
      splitStaticMorphMesh(s2);
      const s2State = trackDispose((s2.getObjectByName("head") as THREE.SkinnedMesh).geometry);
      disposePersonClone(s1);
      expect(s2State.disposed).toBe(false);
      disposePersonClone(s2);
      expect(s2State.disposed).toBe(true);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }
  });

  test("Bug 3: cloneRealisticEyes strips inherited real-actor-eyes hook while preserving other hooks and cleans up completely on dispose", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => ({
      scene: buildWave7Rig({ withEyes: true }).root,
    }) as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);

    try {
      const url = "http://localhost/wave7-bug3-eyes.glb";
      const a1 = await castPerson(url);
      const a2 = await castPerson(url);
      const mat1 = (a1.getObjectByName("eyes") as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial;
      const mat2 = (a2.getObjectByName("eyes") as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial;

      attachMaterialShaderHook(mat1, "custom-extra", "ra-extra-v1", (shader) => {
        shader.uniforms.uExtraFlag = { value: 42 };
      });
      const h1 = getRealisticEyesHandle(a1)!;
      h1.setBlinkOcclusion(0.75);
      expect(compileShader(mat1).uniforms.uEyeBlinkLeft?.value).toBeCloseTo(0.75, 5);
      expect(compileShader(mat2).uniforms.uEyeBlinkLeft?.value).toBe(0);

      const chainedTarget = a1.clone();
      const chainedHandle = cloneRealisticEyes(a1, chainedTarget, { cloneMaterials: true })!;
      const chainedMat = (chainedTarget.getObjectByName("eyes") as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial;
      expect(chainedMat.customProgramCacheKey()).toContain("ra-eyes-v1");
      expect(chainedMat.customProgramCacheKey()).toContain("ra-extra-v1");

      h1.dispose();
      expect(mat1.customProgramCacheKey()).toBe("ra-extra-v1");
      const compiledAfter1 = compileShader(mat1);
      expect(compiledAfter1.fragmentShader).not.toContain("uEyeBlinkLeft");
      expect(compiledAfter1.uniforms.uEyeBlinkLeft).toBeUndefined();
      expect(compiledAfter1.uniforms.uExtraFlag?.value).toBe(42);

      chainedHandle.setBlinkOcclusion(0.4);
      expect(compileShader(chainedMat).uniforms.uEyeBlinkLeft?.value).toBeCloseTo(0.4, 5);
      chainedHandle.dispose();
      expect(chainedMat.customProgramCacheKey()).toBe("ra-extra-v1");
      expect(compileShader(chainedMat).uniforms.uEyeBlinkLeft).toBeUndefined();

      getRealisticEyesHandle(a2)!.dispose();
      expect(mat2.customProgramCacheKey()).not.toContain("ra-eyes-v1");
      expect(mat2.customProgramCacheKey).toBe(THREE.Material.prototype.customProgramCacheKey);
      expect(compileShader(mat2).uniforms.uEyeBlinkLeft).toBeUndefined();

      for (const a of [a1, a2, chainedTarget]) disposePersonClone(a);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }
  });

  test("Bug 4: swapHead isolates donor resources against disposePersonClone(donor), rebinds eyes for setFace, and disposes unshared oldHeads", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => ({
      scene: buildWave7Rig({ withEyes: true }).root,
    }) as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);

    try {
      const url = "http://localhost/wave7-bug4-swap.glb";
      const body = await castPerson(url);
      const donor = await castPerson(url);
      expect(darkenEyeIrises(donor, { createCanvas: (w, h) => makeFakeCanvas(w, h) })).toBeGreaterThan(0);

      const oldBodyEyeMatState = trackDispose((body.getObjectByName("eyes") as THREE.SkinnedMesh).material as THREE.Material);
      const donorEyeMat = (donor.getObjectByName("eyes") as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial;
      const donorHeadMat = (donor.getObjectByName("head") as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial;
      const donorHeadMap = donorHeadMat.map!;
      const donorEyeState = trackDispose(donorEyeMat);
      const donorHeadMapState = trackDispose(donorHeadMap);

      expect(swapHead(body, donor, { headPattern: /head|eye/i }).length).toBeGreaterThan(0);
      expect(oldBodyEyeMatState.disposed).toBe(true);

      const swappedEyeMat = (body.getObjectByName("eyes") as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial;
      const swappedHeadMat = (body.getObjectByName("head") as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial;
      const swappedHeadMap = swappedHeadMat.map!;
      expect([swappedEyeMat !== donorEyeMat, swappedHeadMat !== donorHeadMat, swappedHeadMap !== donorHeadMap]).toEqual([true, true, true]);

      const swappedEyeState = trackDispose(swappedEyeMat);
      const swappedMapState = trackDispose(swappedHeadMap);
      disposePersonClone(donor);
      expect([donorEyeState.disposed, donorHeadMapState.disposed, swappedEyeState.disposed, swappedMapState.disposed]).toEqual([true, true, false, false]);

      setFace(body, { eyeBlinkLeft: 0.8 });
      expect(compileShader(swappedEyeMat).uniforms.uEyeBlinkLeft?.value).toBeCloseTo(0.8, 5);
      disposePersonClone(body);
      expect([swappedEyeState.disposed, swappedMapState.disposed]).toEqual([true, true]);

      const standBody = buildWave7Rig().root;
      const standDonor = buildWave7Rig().root;
      const oldGeoState = trackDispose((standBody.getObjectByName("head") as THREE.SkinnedMesh).geometry);
      const oldMatState = trackDispose((standBody.getObjectByName("head") as THREE.SkinnedMesh).material as THREE.Material);
      swapHead(standBody, standDonor, { headPattern: /_head$/ });
      expect([oldGeoState.disposed, oldMatState.disposed]).toEqual([true, true]);

      const swappedGeo = (standBody.getObjectByName("head") as THREE.SkinnedMesh).geometry;
      const swappedGeoState = trackDispose(swappedGeo);
      disposePersonClone(standDonor);
      expect(swappedGeoState.disposed).toBe(false);
      expect(Object.keys(swappedGeo.attributes).length).toBeGreaterThan(0);
      disposePersonClone(standBody);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }
  });

  test("Bug 5: persistent module singleton textures survive mannequin dressPerson and cache eviction", () => {
    const rig = buildWave7Rig();
    rig.headMesh.userData = {};
    rig.shirtMesh.userData = {};

    const collar = fitCollar(rig.root, { bodyMatch: /shirt_body/ });
    const strap = collar.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && (c.material as THREE.Material).name === "Collar strap",
    )!;
    const webbing = (strap.material as THREE.MeshStandardMaterial).bumpMap!;
    const weave = bakeFabricWeaveNormalMap("plain", 64);
    const footShadow = createFootShadowTexture();
    const irisTex = (createAnimalEyeball(0.015, "#553311", { createCanvas: () => null }).material as THREE.MeshPhysicalMaterial).map!;

    const persistent = [webbing, weave, footShadow, irisTex];
    expect(persistent.every((t) => isPersistentTexture(t))).toBe(true);
    const states = persistent.map((t) => trackDispose(t));

    dressPerson(rig.root, { mannequin: true });
    expect(states.some((s) => s.disposed)).toBe(false);

    const cacheScene = new THREE.Group();
    cacheScene.add(
      new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: webbing, normalMap: weave })),
      new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: footShadow, roughnessMap: irisTex })),
    );
    disposeCachedPersonScenes([cacheScene], []);
    expect(states.some((s) => s.disposed)).toBe(false);
  });

  test("Bug 6: paintClothes deduplicates split meshes on one canvas, dyeMaterials disposes owned maps, and all 7 repainters dispose superseded unshared materials", () => {
    const rig = buildWave7Rig({ withSplitHair: true });
    const splitA = rig.shirtMesh;
    const splitB = new THREE.SkinnedMesh(splitA.geometry.clone().translate(0, 0.25, 0), splitA.material);
    splitB.name = "shirt__morph";
    splitB.bind(rig.skel);
    rig.root.add(splitB);
    rig.root.updateMatrixWorld(true);

    let paintCanvasCount = 0;
    const paintCanvases: ReturnType<typeof makeFakeCanvas>[] = [];
    const origBodyState = trackDispose(splitA.material as THREE.Material);
    paintClothes(rig.root, (pos) => (pos.y > 1.35 ? [10, 220, 40] : [220, 30, 10]), {
      materialMatch: /shirt_body/,
      createCanvas: (w, h) => {
        paintCanvasCount++;
        const c = makeFakeCanvas(w, h, [180, 130, 100, 255]);
        paintCanvases.push(c);
        return c;
      },
    });
    expect([paintCanvasCount, splitA.material === splitB.material, origBodyState.disposed]).toEqual([1, true, true]);
    let hasUpper = false;
    let hasLower = false;
    const px = paintCanvases[0]!.pixels;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 1]! > 180 && px[i]! < 80) hasUpper = true;
      if (px[i]! > 180 && px[i + 1]! < 80) hasLower = true;
    }
    expect([hasUpper, hasLower]).toEqual([true, true]);

    const paintedMat = splitA.material as THREE.MeshStandardMaterial;
    const paintedState = [trackDispose(paintedMat), trackDispose(paintedMat.map!)];
    expect(recolorAtlas(rig.root, /shirt_body/, () => [190, 140, 110], { createCanvas: (w, h) => makeFakeCanvas(w, h) })).toBe(1);
    expect(paintedState.map((s) => s.disposed)).toEqual([true, true]);

    const recoloredMat = splitA.material as THREE.MeshStandardMaterial;
    const recoloredState = [trackDispose(recoloredMat), trackDispose(recoloredMat.map!)];
    expect(matchSkinTone(rig.root, { bodyMatch: /shirt_body/, headMatch: /_head$/, createCanvas: (w, h) => makeFakeCanvas(w, h) })).toBe(1);
    expect(recoloredState.map((s) => s.disposed)).toEqual([true, true]);

    const toneMat = splitA.material as THREE.MeshStandardMaterial;
    const toneState = [trackDispose(toneMat), trackDispose(toneMat.map!)];
    expect(dyeMaterials(rig.root, /shirt_body/, "#334455")).toBe(1);
    expect(toneState.map((s) => s.disposed)).toEqual([true, true]);

    const headMatState = trackDispose(rig.headMesh.material as THREE.Material);
    expect(darkenEyeIrises(rig.root, { createCanvas: (w, h) => makeFakeCanvas(w, h) })).toBe(1);
    expect(headMatState.disposed).toBe(true);

    const hairOrigState = trackDispose(rig.hairA!.material as THREE.Material);
    expect(frayRoots(rig.root, { createCanvas: (w, h) => makeFakeCanvas(w, h) })).toBe(1);
    expect(hairOrigState.disposed).toBe(true);

    const frayedHairState = trackDispose(rig.hairA!.material as THREE.Material);
    expect(groomHair(rig.root).length).toBe(2);
    expect([rig.hairA!.material === rig.hairB!.material, frayedHairState.disposed]).toEqual([true, true]);
  });
});
