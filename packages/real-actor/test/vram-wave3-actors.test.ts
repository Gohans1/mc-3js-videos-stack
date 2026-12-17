import { describe, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";

import { EYE_HANDLE_USERDATA_KEY, getRealisticEyesHandle } from "../src/eyes";
import { setFace } from "../src/face";
import { groomHair } from "../src/hair";
import { castPerson, releasePeople } from "../src/perform";
import {
  capPersonTextures,
  clearSharedPersonTextures,
  dedupPersonTextures,
  disposePersonClone,
  dressPerson,
  ensureFaceMorphs,
  loadMotions,
  markSharedCacheAssets,
  peekLazyMorphGeometry,
  stripAllMorphs,
  stripOpaqueSpecularMap,
} from "../src/person";
import { applyFaceGloss } from "../src/skin";
import {
  drapeLap,
  dropHems,
  fatten,
  roundOffGeometry,
  subdividePhong,
  taperLegs,
} from "../src/wardrobe";

function makeBone(name: string, pos: [number, number, number], parent?: THREE.Object3D): THREE.Bone {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...pos);
  parent?.add(b);
  return b;
}

function makeTrackedBitmap(w: number, h: number) {
  let closeCount = 0;
  const img = {
    width: w,
    height: h,
    close() {
      closeCount++;
    },
  };
  return { img: img as unknown as HTMLImageElement, get closeCount() { return closeCount; } };
}

function makeSkinnedRig(withMorphs = true) {
  const root = new THREE.Group();
  root.name = "Wave3Rig";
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
  const spineIdx = bones.indexOf(spine1);
  const headIdx = bones.indexOf(head);
  const legIdx = bones.indexOf(root.getObjectByName("mixamorigLeftUpLeg") as THREE.Bone);
  const skel = new THREE.Skeleton(bones);
  skel.calculateInverses();

  const buildMesh = (name: string, mat: THREE.Material, boneIdx: number, yOffset: number) => {
    const geo = new THREE.BoxGeometry(0.3, 0.5, 0.2, 2, 3, 2);
    geo.translate(0, yOffset, 0);
    const count = geo.getAttribute("position").count;
    const si = new Uint16Array(count * 4);
    const sw = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      si[i * 4] = i % 3 === 0 ? legIdx : boneIdx;
      sw[i * 4] = 1;
    }
    geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
    geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
    if (withMorphs) {
      const mPos = new Float32Array(count * 3);
      const mNorm = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        mPos[i * 3 + 1] = 0.015 * ((i % 5) + 1) * 0.2;
        mPos[i * 3 + 2] = 0.01;
        mNorm[i * 3] = 0.02;
      }
      geo.morphTargetsRelative = true;
      geo.morphAttributes.position = [new THREE.BufferAttribute(mPos, 3)];
      geo.morphAttributes.normal = [new THREE.BufferAttribute(mNorm, 3)];
    }
    const mesh = new THREE.SkinnedMesh(geo, mat);
    mesh.name = name;
    if (withMorphs) {
      mesh.morphTargetDictionary = { mouthPucker: 0, eyeBlinkLeft: 0 };
      mesh.morphTargetInfluences = [0];
    }
    mesh.bind(skel);
    return mesh;
  };

  const bodyMesh = buildMesh("body", new THREE.MeshPhysicalMaterial({ name: "m01_body" }), spineIdx, 0.8);
  bodyMesh.userData.MhObjectType = "Basemesh";
  const hairMesh = buildMesh("hair", new THREE.MeshPhysicalMaterial({ name: "m01_opacity" }), headIdx, 1.5);
  hairMesh.userData.MhObjectType = "Hair";
  const eyeTex = new THREE.Texture({
    width: 16,
    height: 16,
    toDataURL: () => "data:image/png;base64,FAKEEYEBASE64",
  } as unknown as HTMLCanvasElement);
  const eyeMat = new THREE.MeshPhysicalMaterial({ name: "brown_eye", map: eyeTex });
  const eyeMesh = buildMesh("eyes", eyeMat, headIdx, 1.48);
  eyeMesh.userData.MhObjectType = "Eyes";

  root.add(bodyMesh, hairMesh, eyeMesh);
  root.updateMatrixWorld(true);
  return { root, bodyMesh, hairMesh, eyeMesh, eyeMat, eyeTex, skel };
}

function compileUniforms(mat: THREE.Material): Record<string, { value: unknown }> {
  const shader = {
    vertexShader: "#include <common>\n#include <project_vertex>",
    fragmentShader:
      "#include <common>\n#include <lights_physical_pars_fragment>\n#include <map_fragment>\n#include <aomap_fragment>",
    uniforms: {} as Record<string, { value: unknown }>,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader.uniforms;
}

describe("Wave-3 actor fixes: eyes WeakMap, VBO UAF, ImageBitmap leaks, releasePeople, lazy sculptors", () => {
  test("Bug 1: applyRealisticEyes stores handle in WeakMap with zero base64 userData and working independent blink occlusion on clones", async () => {
    const { root, eyeMat } = makeSkinnedRig(true);
    dressPerson(root);
    expect(root.userData[EYE_HANDLE_USERDATA_KEY]).toBeUndefined();
    expect(getRealisticEyesHandle(root)).toBeDefined();

    const rawClone = cloneSkeleton(root);
    const serialized = JSON.stringify(rawClone.userData);
    expect(serialized).not.toContain("data:image");
    expect(serialized).not.toContain(EYE_HANDLE_USERDATA_KEY);

    const rawUniforms = compileUniforms(eyeMat);
    setFace(rawClone, { eyeBlinkLeft: 0.72, mouthPucker: 0.4 });
    expect(rawUniforms.uEyeBlinkLeft?.value).toBeCloseTo(0.72, 5);

    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => ({
      scene: makeSkinnedRig(true).root,
    }) as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);
    try {
      releasePeople();
      const url = "http://localhost/wave3-eyes-cast.glb";
      const actorA = await castPerson(url);
      const actorB = await castPerson(url);
      expect(JSON.stringify(actorA.userData)).not.toContain("data:image");
      expect(JSON.stringify(actorB.userData)).not.toContain("data:image");

      const matA = (actorA.getObjectByName("eyes") as THREE.Mesh).material as THREE.MeshStandardMaterial;
      const matB = (actorB.getObjectByName("eyes") as THREE.Mesh).material as THREE.MeshStandardMaterial;
      expect(matA).not.toBe(matB);
      expect(matA.map?.source).toBe(matB.map?.source);

      const uA = compileUniforms(matA);
      const uB = compileUniforms(matB);
      setFace(actorA, { eyeBlinkLeft: 0.85 });
      setFace(actorB, { eyeBlinkLeft: 0.15 });
      expect(uA.uEyeBlinkLeft?.value).toBeCloseTo(0.85, 5);
      expect(uB.uEyeBlinkLeft?.value).toBeCloseTo(0.15, 5);

      disposePersonClone(actorA);
      expect(matB.customProgramCacheKey()).toContain("ra-eyes-v1");
      setFace(actorB, { eyeBlinkLeft: 0.55 });
      expect(uB.uEyeBlinkLeft?.value).toBeCloseTo(0.55, 5);
      disposePersonClone(actorB);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }
  });

  test("Bug 2: disposePersonClone detaches shared VBOs/IBOs/interleaved buffers on shallow wrappers and protects groomHair cache", () => {
    const base = makeSkinnedRig(true);
    const interBuf = new THREE.InterleavedBuffer(
      new Float32Array(base.bodyMesh.geometry.getAttribute("position").count * 2),
      2,
    );
    base.bodyMesh.geometry.setAttribute("uv2", new THREE.InterleavedBufferAttribute(interBuf, 2, 0));
    dressPerson(base.root, { realism: false });
    markSharedCacheAssets(base.root);

    const cloneA = cloneSkeleton(base.root);
    const cloneB = cloneSkeleton(base.root);
    const bodyA = cloneA.getObjectByName("body") as THREE.SkinnedMesh;
    const bodyB = cloneB.getObjectByName("body") as THREE.SkinnedMesh;
    const sharedPos = bodyB.geometry.getAttribute("position");
    const sharedIdx = bodyB.geometry.index!;

    stripAllMorphs(cloneA);
    const strippedGeo = bodyA.geometry;
    expect(strippedGeo).not.toBe(bodyB.geometry);
    expect(strippedGeo.getAttribute("position")).toBe(sharedPos);
    expect(strippedGeo.index).toBe(sharedIdx);

    let disposedAttrCount = -1;
    let disposedIndex: THREE.BufferAttribute | null = sharedIdx;
    strippedGeo.addEventListener("dispose", () => {
      disposedAttrCount = Object.keys(strippedGeo.attributes).length;
      disposedIndex = strippedGeo.index;
    });
    disposePersonClone(cloneA);
    expect(disposedAttrCount).toBe(0);
    expect(disposedIndex).toBeNull();
    expect(bodyB.geometry.getAttribute("position")).toBe(sharedPos);
    expect(bodyB.geometry.index).toBe(sharedIdx);

    const cloneC = cloneSkeleton(base.root);
    fatten(cloneC, 0.3);
    const fatGeo = (cloneC.getObjectByName("body") as THREE.SkinnedMesh).geometry;
    let fatDisposedKeys: string[] = [];
    fatGeo.addEventListener("dispose", () => { fatDisposedKeys = Object.keys(fatGeo.attributes).sort(); });
    disposePersonClone(cloneC);
    expect(fatDisposedKeys).toEqual(["normal", "position"]);
    expect(bodyB.geometry.getAttribute("uv")).toBeDefined();

    const cloneD = cloneSkeleton(base.root);
    const cloneE = cloneSkeleton(base.root);
    groomHair(cloneD);
    groomHair(cloneE);
    const hairD = cloneD.getObjectByName("hair") as THREE.SkinnedMesh;
    const groomedCached = hairD.geometry;
    expect((cloneE.getObjectByName("hair") as THREE.SkinnedMesh).geometry).toBe(groomedCached);
    ensureFaceMorphs(cloneD);
    const groomedFull = hairD.geometry;
    let cachedDisposed = false;
    let fullDisposed = false;
    groomedCached.addEventListener("dispose", () => { cachedDisposed = true; });
    groomedFull.addEventListener("dispose", () => { fullDisposed = true; });
    disposePersonClone(cloneD);
    expect(cachedDisposed).toBe(false);
    expect(fullDisposed).toBe(false);
    disposePersonClone(cloneE);
    disposePersonClone(cloneB);
  });

  test("Bug 3: closes unshared ImageBitmaps across stripOpaqueSpecularMap, shrinkTexture, dedupPersonTextures, stripMotionLibraryMeshes, and applyFaceGloss", async () => {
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

    try {
      const bmSpec = makeTrackedBitmap(8, 8);
      const bmShared = makeTrackedBitmap(8, 8);
      const sharedTex = new THREE.Texture(bmShared.img);
      const specRoot = new THREE.Group().add(
        new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshPhysicalMaterial({ name: "m01_body", map: sharedTex, specularIntensityMap: new THREE.Texture(bmSpec.img) })),
        new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshPhysicalMaterial({ name: "m02_body", map: sharedTex, specularIntensityMap: sharedTex })),
      );
      expect(stripOpaqueSpecularMap(specRoot)).toBe(2);
      expect(bmSpec.closeCount).toBe(1);
      expect(bmShared.closeCount).toBe(0);

      const bmShrink = makeTrackedBitmap(128, 128);
      const shrinkRoot = new THREE.Group().add(
        new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ name: "shrink_mat", map: new THREE.Texture(bmShrink.img) })),
      );
      capPersonTextures(shrinkRoot, 64);
      expect(bmShrink.closeCount).toBe(1);

      const bmFirst = makeTrackedBitmap(16, 16);
      const bmDisplaced = makeTrackedBitmap(16, 16);
      const bmStillRef = makeTrackedBitmap(16, 16);
      const dedupCache = new Map<string, THREE.Texture["source"]>();
      const d1 = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ name: "shirt", map: new THREE.Texture(bmFirst.img) })));
      const d2 = new THREE.Group().add(
        new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ name: "shirt", map: new THREE.Texture(bmDisplaced.img) })),
        new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ name: "other", map: new THREE.Texture(bmStillRef.img) })),
      );
      dedupPersonTextures(d1, "dedup-test", dedupCache);
      dedupPersonTextures(d2, "dedup-test", dedupCache);
      expect(bmFirst.closeCount).toBe(0);
      expect(bmDisplaced.closeCount).toBe(1);
      expect(bmStillRef.closeCount).toBe(0);
      clearSharedPersonTextures("dedup-test");

      const bmGlossSpec = makeTrackedBitmap(8, 8);
      const bmGlossColor = makeTrackedBitmap(8, 8);
      const bmGlossKept = makeTrackedBitmap(8, 8);
      applyFaceGloss(new THREE.MeshPhysicalMaterial({
        name: "m01_head",
        map: new THREE.Texture(bmGlossKept.img),
        specularIntensityMap: new THREE.Texture(bmGlossSpec.img),
        specularColorMap: new THREE.Texture(bmGlossColor.img),
      }));
      expect(bmGlossSpec.closeCount).toBe(1);
      expect(bmGlossColor.closeCount).toBe(1);
      expect(bmGlossKept.closeCount).toBe(0);

      const bmMotion = makeTrackedBitmap(16, 16);
      const motionSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => {
        const scene = new THREE.Group();
        scene.add(makeBone("mixamorigHips", [0, 1, 0]));
        scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ name: "mot", map: new THREE.Texture(bmMotion.img) })));
        return { scene, animations: [] } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
      });
      try {
        await loadMotions("http://localhost/wave3-motion.glb");
        expect(bmMotion.closeCount).toBe(1);
      } finally {
        motionSpy.mockRestore();
      }
    } finally {
      Object.defineProperty(globalThis, "OffscreenCanvas", { value: prevOffscreen, configurable: true, writable: true });
    }
  });

  test("Bug 4: releasePeople disposes cached geometries, lazy morphs, materials, textures, skeletons, bitmaps, isolates URLs, and handles in-flight loads", async () => {
    const records = new Map<string, { geoDisposed: boolean; matDisposed: boolean; texDisposed: boolean; skelDisposed: boolean; bm: ReturnType<typeof makeTrackedBitmap> }>();
    let resolveDeferred: (() => void) | null = null;
    const deferredGate = new Promise<void>((r) => { resolveDeferred = r; });

    const makeSceneFor = (tag: string) => {
      const rig = makeSkinnedRig(true);
      const bm = makeTrackedBitmap(32, 32);
      const tex = new THREE.Texture(bm.img);
      (rig.bodyMesh.material as THREE.MeshPhysicalMaterial).map = tex;
      rig.skel.computeBoneTexture();
      const rec = { geoDisposed: false, matDisposed: false, texDisposed: false, skelDisposed: false, bm };
      rig.bodyMesh.geometry.addEventListener("dispose", () => { rec.geoDisposed = true; });
      (rig.bodyMesh.material as THREE.Material).addEventListener("dispose", () => { rec.matDisposed = true; });
      tex.addEventListener("dispose", () => { rec.texDisposed = true; });
      rig.skel.boneTexture!.addEventListener("dispose", () => { rec.skelDisposed = true; });
      records.set(tag, rec);
      return rig.root;
    };

    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async (url) => {
      if (url.includes("inflight")) await deferredGate;
      const tag = url.includes("actorA") ? "A" : url.includes("actorB") ? "B" : "C";
      return { scene: makeSceneFor(tag) } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
    });

    try {
      releasePeople();
      const urlA = "http://localhost/wave3-actorA.glb";
      const urlB = "http://localhost/wave3-actorB.glb";
      const urlC = "http://localhost/wave3-inflight.glb";

      await castPerson(urlA, { realism: false });
      await castPerson(urlB, { realism: false });

      releasePeople(urlA);
      const recA = records.get("A")!;
      const recB = records.get("B")!;
      expect([recA.geoDisposed, recA.matDisposed, recA.texDisposed, recA.skelDisposed, recA.bm.closeCount]).toEqual([true, true, true, true, 1]);
      expect([recB.geoDisposed, recB.matDisposed, recB.texDisposed, recB.skelDisposed, recB.bm.closeCount]).toEqual([false, false, false, false, 0]);

      const inFlight = castPerson(urlC, { realism: false });
      releasePeople(urlC);
      resolveDeferred!();
      const actorC = await inFlight;
      await Promise.resolve();
      await Promise.resolve();

      const recC = records.get("C")!;
      expect([recC.geoDisposed, recC.matDisposed, recC.texDisposed, recC.bm.closeCount]).toEqual([false, false, false, 0]);
      disposePersonClone(actorC);
      expect([recC.geoDisposed, recC.matDisposed, recC.texDisposed, recC.bm.closeCount]).toEqual([true, true, true, 1]);
      expect(recB.geoDisposed).toBe(false);

      releasePeople();
      expect(recB.geoDisposed).toBe(true);
      expect(recB.bm.closeCount).toBe(1);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }
  });

  test("Bug 5: lazy subdivision & shallow sculptors avoid eager morph work/VBO duplication and match eager output bit-for-bit", async () => {
    const eagerRig = makeSkinnedRig(true);
    const lazyRig = makeSkinnedRig(true);
    dressPerson(eagerRig.root, { realism: false, eagerMorphs: true });
    dressPerson(lazyRig.root, { realism: false, eagerMorphs: false });

    const puff = (u: number, v: number) => 0.008 * u + 0.004 * v;
    subdividePhong(eagerRig.root, 2, puff);
    subdividePhong(lazyRig.root, 2, puff);

    const lazyDormantGeo = lazyRig.bodyMesh.geometry;
    expect(peekLazyMorphGeometry(lazyDormantGeo)).toBeNull();

    setFace(lazyRig.root, { mouthPucker: 0.6 });
    setFace(eagerRig.root, { mouthPucker: 0.6 });

    const lazyHydrated = lazyRig.bodyMesh.geometry;
    const eagerGeo = eagerRig.bodyMesh.geometry;
    expect(lazyHydrated.getAttribute("position")).toBe(lazyDormantGeo.getAttribute("position"));
    expect(lazyHydrated.getAttribute("normal")).toBe(lazyDormantGeo.getAttribute("normal"));
    expect(lazyHydrated.getAttribute("uv")).toBe(lazyDormantGeo.getAttribute("uv"));
    expect(lazyHydrated.index).toBe(lazyDormantGeo.index);

    expect(Array.from(lazyHydrated.getAttribute("position").array)).toEqual(Array.from(eagerGeo.getAttribute("position").array));
    expect(Array.from(lazyHydrated.getAttribute("normal").array)).toEqual(Array.from(eagerGeo.getAttribute("normal").array));
    expect(Array.from(lazyHydrated.morphAttributes.position![0]!.array)).toEqual(Array.from(eagerGeo.morphAttributes.position![0]!.array));
    expect(Array.from(lazyHydrated.morphAttributes.normal![0]!.array)).toEqual(Array.from(eagerGeo.morphAttributes.normal![0]!.array));

    const roundRig = makeSkinnedRig(true);
    const roundCount = roundRig.bodyMesh.geometry.getAttribute("position").count;
    roundRig.bodyMesh.geometry.morphAttributes.position!.unshift(new THREE.BufferAttribute(new Float32Array(roundCount * 3), 3));
    roundRig.bodyMesh.geometry.morphAttributes.normal!.unshift(new THREE.BufferAttribute(new Float32Array(roundCount * 3), 3));
    roundRig.bodyMesh.morphTargetDictionary = { zeroShape: 0, jawOpen: 1 };
    roundRig.bodyMesh.morphTargetInfluences = [0, 0];
    dressPerson(roundRig.root, { realism: false, leanFace: false });
    roundOffGeometry(roundRig.bodyMesh);
    expect(peekLazyMorphGeometry(roundRig.bodyMesh.geometry)).toBeNull();
    const roundDormant = roundRig.bodyMesh.geometry;
    setFace(roundRig.root, { jawOpen: 0.75 });
    expect(roundRig.bodyMesh.geometry.getAttribute("position")).toBe(roundDormant.getAttribute("position"));
    expect(roundRig.bodyMesh.morphTargetDictionary).toEqual({ zeroShape: 0, jawOpen: 1 });
    expect(roundRig.bodyMesh.morphTargetInfluences).toEqual([0, 0.75]);
    expect(roundRig.bodyMesh.geometry.morphAttributes.position?.length).toBe(2);
    expect(roundRig.bodyMesh.geometry.morphAttributes.position![0]!.array.every((v) => v === 0)).toBe(true);
    expect(roundRig.bodyMesh.geometry.morphAttributes.position![1]!.array.some((v) => Math.abs(v) > 1e-4)).toBe(true);

    const noLeanSub = makeSkinnedRig(true);
    const nlCount = noLeanSub.bodyMesh.geometry.getAttribute("position").count;
    noLeanSub.bodyMesh.geometry.morphAttributes.position!.unshift(new THREE.BufferAttribute(new Float32Array(nlCount * 3), 3));
    noLeanSub.bodyMesh.geometry.morphAttributes.normal!.unshift(new THREE.BufferAttribute(new Float32Array(nlCount * 3), 3));
    noLeanSub.bodyMesh.morphTargetDictionary = { zeroShape: 0, jawOpen: 1 };
    noLeanSub.bodyMesh.morphTargetInfluences = [0, 0];
    dressPerson(noLeanSub.root, { realism: false, leanFace: false });
    subdividePhong(noLeanSub.root, 1);
    setFace(noLeanSub.root, { jawOpen: 1 });
    expect(noLeanSub.bodyMesh.morphTargetDictionary).toEqual({ zeroShape: 0, jawOpen: 1 });
    expect(noLeanSub.bodyMesh.morphTargetInfluences).toEqual([0, 1]);
    expect(noLeanSub.bodyMesh.geometry.morphAttributes.position?.length).toBe(2);
    expect(noLeanSub.bodyMesh.geometry.morphAttributes.position![1]!.array.some((v) => Math.abs(v) > 1e-4)).toBe(true);

    const sculptRig = makeSkinnedRig(true);
    dressPerson(sculptRig.root, { realism: false, eagerMorphs: true });
    const origUv = sculptRig.bodyMesh.geometry.getAttribute("uv");
    const origSkinIdx = sculptRig.bodyMesh.geometry.getAttribute("skinIndex");
    const origMorph = sculptRig.bodyMesh.geometry.morphAttributes.position![0]!;
    fatten(sculptRig.root, 0.2);
    expect(sculptRig.bodyMesh.geometry.getAttribute("uv")).toBe(origUv);
    expect(sculptRig.bodyMesh.geometry.getAttribute("skinIndex")).toBe(origSkinIdx);
    expect(sculptRig.bodyMesh.geometry.morphAttributes.position![0]).toBe(origMorph);

    taperLegs(sculptRig.root);
    expect(sculptRig.bodyMesh.geometry.getAttribute("uv")).toBe(origUv);
    expect(sculptRig.bodyMesh.geometry.morphAttributes.position![0]).toBe(origMorph);

    dropHems(sculptRig.root, 0.1);
    expect(sculptRig.bodyMesh.geometry.getAttribute("uv")).toBe(origUv);
    expect(sculptRig.bodyMesh.geometry.morphAttributes.position![0]).toBe(origMorph);

    drapeLap(sculptRig.root);
    expect(sculptRig.bodyMesh.geometry.getAttribute("uv")).toBe(origUv);
    expect(sculptRig.bodyMesh.geometry.morphAttributes.position![0]).toBe(origMorph);

    const hairOrigPos = sculptRig.hairMesh.geometry.getAttribute("position");
    const hairOrigMorph = sculptRig.hairMesh.geometry.morphAttributes.position![0]!;
    groomHair(sculptRig.root);
    expect(sculptRig.hairMesh.geometry.getAttribute("position")).toBe(hairOrigPos);
    expect(sculptRig.hairMesh.geometry.morphAttributes.position![0]).toBe(hairOrigMorph);

    const glbPath = resolve(import.meta.dir, "../../../templates/real-film/assets/public/cast/man_young.glb");
    if (existsSync(glbPath)) {
      const buf = readFileSync(glbPath);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(ab, "");
      dressPerson(gltf.scene);
      const cloned = cloneSkeleton(gltf.scene);
      expect(JSON.stringify(cloned.userData)).not.toContain("data:image");
      expect(getRealisticEyesHandle(cloned)).toBeDefined();
    }
  });
});
