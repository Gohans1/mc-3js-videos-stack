import { describe, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { bakeVatActor, buildCrowd, createVatCrowd } from "../src/crowd";
import { getRealisticEyesHandle } from "../src/eyes";
import { setFace } from "../src/face";
import { combHair, dullScalp, groomHair, mattePaintedHair } from "../src/hair";
import { castPerson, type Performer, releasePeople } from "../src/perform";
import {
  disposePersonClone,
  dressPerson,
  ensureFaceMorphs,
  isSharedGeometry,
  isSharedMaterial,
  loadPerson,
  makeShallowGeometry,
  markSharedGeometry,
  peekLazyMorphGeometry,
  registerLazyMorphPair,
} from "../src/person";
import {
  applyFaceGloss,
  bakeSkinCurvature,
  cloneTextureWithCanvas,
  createFaceGlossMap,
  markSharedTextureSource,
  unmarkSharedTextureSource,
} from "../src/skin";

function makeBone(name: string, pos: [number, number, number], parent?: THREE.Object3D): THREE.Bone {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...pos);
  parent?.add(b);
  return b;
}

function makeTrackedBitmap(w: number, h: number) {
  let closeCount = 0;
  const img = { width: w, height: h, close() { closeCount++; } };
  return { img: img as unknown as HTMLImageElement, get closeCount() { return closeCount; } };
}

function makeMorphRig(opts: { withZeroMorphs?: boolean; withEyes?: boolean } = {}) {
  const root = new THREE.Group();
  root.name = "Wave4Rig";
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
    const geo = new THREE.SphereGeometry(0.12, 10, 8);
    geo.translate(0, yOffset, 0);
    const count = geo.getAttribute("position").count;
    const si = new Uint16Array(count * 4);
    const sw = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      si[i * 4] = boneIdx;
      sw[i * 4] = 1;
    }
    geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
    geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
    if (withMorphs) {
      geo.morphTargetsRelative = true;
      const smile = new Float32Array(count * 3);
      const frown = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        smile[i * 3 + 1] = 0.01;
        frown[i * 3 + 2] = -0.01;
      }
      geo.morphAttributes.position = opts.withZeroMorphs
        ? [
            new THREE.BufferAttribute(new Float32Array(count * 3), 3),
            new THREE.BufferAttribute(smile, 3),
            new THREE.BufferAttribute(new Float32Array(count * 3), 3),
            new THREE.BufferAttribute(frown, 3),
          ]
        : [new THREE.BufferAttribute(smile, 3), new THREE.BufferAttribute(frown, 3)];
    }
    const mesh = new THREE.SkinnedMesh(geo, mat);
    mesh.name = name;
    if (withMorphs) {
      mesh.morphTargetDictionary = opts.withZeroMorphs
        ? { zero0: 0, jawOpen: 1, zero2: 2, mouthPucker: 3 }
        : { jawOpen: 0, mouthPucker: 1 };
      mesh.morphTargetInfluences = opts.withZeroMorphs ? [0, 0, 0, 0] : [0, 0];
    }
    mesh.bind(skel);
    return mesh;
  };

  const headMesh = buildMesh("head", new THREE.MeshPhysicalMaterial({ name: "m06_head" }), headIdx, 1.62, true);
  const bodyMesh = buildMesh("body", new THREE.MeshPhysicalMaterial({ name: "m06_body" }), spineIdx, 1.0, false);
  const hairMesh = buildMesh("hair", new THREE.MeshPhysicalMaterial({ name: "m06_opacity" }), headIdx, 1.68, true);
  hairMesh.userData.MhObjectType = "Hair";
  root.add(bodyMesh, headMesh, hairMesh);

  let eyeMesh: THREE.SkinnedMesh | undefined;
  if (opts.withEyes) {
    eyeMesh = buildMesh("eyes", new THREE.MeshPhysicalMaterial({ name: "brown_eye" }), headIdx, 1.6, false);
    eyeMesh.userData.MhObjectType = "Eyes";
    root.add(eyeMesh);
  }
  root.updateMatrixWorld(true);
  return { root, headMesh, bodyMesh, hairMesh, eyeMesh, skel };
}

describe("Wave-4 actor fixes: groomHair VRAM/morphs, dullScalp/ensureFaceMorphs isolation, crowd dispose, applyFaceGloss roughnessMap", () => {
  test("Bug 1: groomHair frees cached derived geometry on releasePeople, frees standalone geometry on disposePersonClone, and aligns 2nd clone eager morph indices", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => ({
      scene: makeMorphRig({ withZeroMorphs: true }).root,
    }) as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);

    try {
      releasePeople();
      const urlA = "http://localhost/wave4-groom-a.glb";
      const urlB = "http://localhost/wave4-groom-b.glb";

      const actorA1 = await castPerson(urlA, { realism: false });
      const actorA2 = await castPerson(urlA, { realism: false });
      const actorB = await castPerson(urlB, { realism: false });

      groomHair(actorA1);
      groomHair(actorA2);
      groomHair(actorB);

      const hairA1 = actorA1.getObjectByName("hair") as THREE.SkinnedMesh;
      const hairA2 = actorA2.getObjectByName("hair") as THREE.SkinnedMesh;
      const hairB = actorB.getObjectByName("hair") as THREE.SkinnedMesh;
      const cachedGeoA = hairA1.geometry;
      const cachedGeoB = hairB.geometry;
      expect(hairA2.geometry).toBe(cachedGeoA);
      expect(isSharedGeometry(cachedGeoA)).toBe(true);

      setFace(actorA1, { jawOpen: 0.4 });
      const groomedFullA = hairA1.geometry;
      expect(groomedFullA).not.toBe(cachedGeoA);
      expect(peekLazyMorphGeometry(cachedGeoA)).toBe(groomedFullA);

      let cachedADisposed = false;
      let cachedADisposedNormal = false;
      let fullADisposed = false;
      let cachedBDisposed = false;
      cachedGeoA.addEventListener("dispose", () => {
        cachedADisposed = true;
        cachedADisposedNormal = Boolean(cachedGeoA.getAttribute("normal"));
      });
      groomedFullA.addEventListener("dispose", () => { fullADisposed = true; });
      cachedGeoB.addEventListener("dispose", () => { cachedBDisposed = true; });

      disposePersonClone(actorA1);
      expect(cachedADisposed).toBe(false);
      expect(fullADisposed).toBe(false);

      releasePeople(urlA);
      expect(cachedADisposed).toBe(true);
      expect(cachedADisposedNormal).toBe(true);
      expect(fullADisposed).toBe(true);
      expect(cachedBDisposed).toBe(false);

      releasePeople(urlB);
      expect(cachedBDisposed).toBe(true);
      disposePersonClone(actorA2);
      disposePersonClone(actorB);

      const standalone = await loadPerson("http://localhost/wave4-groom-standalone.glb", { realism: false });
      groomHair(standalone);
      const sHair = standalone.getObjectByName("hair") as THREE.SkinnedMesh;
      const sParked = sHair.geometry;
      expect(isSharedGeometry(sParked)).toBe(false);
      setFace(standalone, { jawOpen: 0.5 });
      const sFull = sHair.geometry;
      let sParkedDisposed = false;
      let sFullDisposed = false;
      sParked.addEventListener("dispose", () => { sParkedDisposed = true; });
      sFull.addEventListener("dispose", () => { sFullDisposed = true; });
      disposePersonClone(standalone);
      expect(sParkedDisposed).toBe(true);
      expect(sFullDisposed).toBe(true);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }

    const rig = makeMorphRig({ withZeroMorphs: true });
    const sharedOrig = rig.hairMesh.geometry;
    markSharedGeometry(sharedOrig);
    const mesh1 = new THREE.Mesh(sharedOrig, new THREE.MeshStandardMaterial({ name: "m06_opacity" }));
    mesh1.morphTargetDictionary = { zero0: 0, jawOpen: 1, zero2: 2, mouthPucker: 3 };
    mesh1.morphTargetInfluences = [0, 0, 0, 0];
    const mesh2 = new THREE.Mesh(sharedOrig, new THREE.MeshStandardMaterial({ name: "m06_opacity" }));
    mesh2.morphTargetDictionary = { zero0: 0, jawOpen: 1, zero2: 2, mouthPucker: 3 };
    mesh2.morphTargetInfluences = [0, 0, 0, 0];

    groomHair(mesh1);
    groomHair(mesh2);
    expect(mesh2.geometry).toBe(mesh1.geometry);
    expect(mesh2.geometry.morphAttributes.position?.length).toBe(2);
    expect(mesh2.morphTargetDictionary).toEqual({ jawOpen: 0, mouthPucker: 1 });
    expect(mesh2.morphTargetInfluences?.length).toBe(2);
    setFace(mesh2, { jawOpen: 0.25, mouthPucker: 0.75 });
    expect(mesh2.morphTargetInfluences).toEqual([0.25, 0.75]);
  });

  test("Bug 2: ensureFaceMorphs preserves post-park attributes and dullScalp/mattePaintedHair/combHair isolate shared cache on clones and Male_Adult_06.glb", async () => {
    const standalone = makeMorphRig();
    dressPerson(standalone.root, { realism: false });
    const dStandalone = dullScalp(standalone.root);
    bakeSkinCurvature(standalone.headMesh);
    const expectedScalp = Array.from((standalone.headMesh.geometry.getAttribute("scalp") as THREE.BufferAttribute).array);
    const expectedCurv = Array.from((standalone.headMesh.geometry.getAttribute("aSkinCurvature") as THREE.BufferAttribute).array);
    setFace(standalone.root, { jawOpen: 0.6 });
    expect(Array.from((standalone.headMesh.geometry.getAttribute("scalp") as THREE.BufferAttribute).array)).toEqual(expectedScalp);
    expect(Array.from((standalone.headMesh.geometry.getAttribute("aSkinCurvature") as THREE.BufferAttribute).array)).toEqual(expectedCurv);
    dStandalone.dispose();

    const sharedFull = makeMorphRig().headMesh.geometry;
    markSharedGeometry(sharedFull);
    const unsharedParked = makeShallowGeometry(sharedFull, false);
    registerLazyMorphPair(unsharedParked, sharedFull, { jawOpen: 0, mouthPucker: 1 });
    const overlayMesh = new THREE.Mesh(unsharedParked, new THREE.MeshStandardMaterial({ name: "m06_head" }));
    const count = unsharedParked.getAttribute("position").count;
    unsharedParked.setAttribute("scalp", new THREE.Float32BufferAttribute(new Float32Array(count).fill(0.5), 1));
    ensureFaceMorphs(overlayMesh);
    expect(overlayMesh.geometry).not.toBe(sharedFull);
    expect(overlayMesh.geometry.getAttribute("scalp")).toBeDefined();
    expect(sharedFull.getAttribute("scalp")).toBeUndefined();

    const glbPath = resolve(import.meta.dir, "../../../films/fortnite-dances-preview/assets/public/cast/Male_Adult_06.glb");
    const hasGlb = existsSync(glbPath);
    const glbBytes = hasGlb ? readFileSync(glbPath) : null;
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => {
      if (glbBytes) {
        const ab = glbBytes.buffer.slice(glbBytes.byteOffset, glbBytes.byteOffset + glbBytes.byteLength);
        return await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(ab, "");
      }
      return { scene: makeMorphRig().root } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
    });

    try {
      releasePeople();
      const url = "http://localhost/wave4-male-adult-06.glb";
      const actor1 = await castPerson(url, { realism: { paintedHair: false } });
      const actor2 = await castPerson(url, { realism: { paintedHair: false } });

      const getHeadMeshes = (root: THREE.Object3D) => {
        const list: THREE.Mesh[] = [];
        root.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          if (mats.some((m) => m.name.endsWith("_head"))) list.push(o);
        });
        return list;
      };

      const heads1 = getHeadMeshes(actor1);
      const heads2 = getHeadMeshes(actor2);
      expect(heads1.length).toBeGreaterThan(0);
      expect(heads1.every((m) => !m.geometry.getAttribute("scalp"))).toBe(true);
      expect(heads2.every((m) => !m.geometry.getAttribute("scalp"))).toBe(true);

      const sharedMat2 = heads2[0]!.material as THREE.Material;
      const sharedGeo2 = heads2[0]!.geometry;
      expect(isSharedMaterial(sharedMat2)).toBe(true);
      expect(isSharedGeometry(sharedGeo2)).toBe(true);

      const mHandle = mattePaintedHair(actor1);
      const cHandle = combHair(actor1);
      const dHandle = dullScalp(actor1);

      expect(heads1[0]!.material).not.toBe(sharedMat2);
      expect(sharedMat2.customProgramCacheKey()).not.toContain("ra-dull-scalp-v1");
      expect(sharedMat2.customProgramCacheKey()).not.toContain("ra-painted-hair-v1");
      expect(sharedMat2.customProgramCacheKey()).not.toContain("ra-comb-hair-v1");
      expect((heads1[0]!.material as THREE.Material).customProgramCacheKey()).toContain("ra-dull-scalp-v1");
      expect(heads1.every((m) => Boolean(m.geometry.getAttribute("scalp")))).toBe(true);
      expect(heads2.every((m) => !m.geometry.getAttribute("scalp"))).toBe(true);

      const preFaceScalps = heads1.map((m) =>
        Array.from((m.geometry.getAttribute("scalp") as THREE.BufferAttribute).array),
      );
      expect(preFaceScalps.some((arr) => arr.some((val) => val > 0.5))).toBe(true);

      setFace(actor1, { jawOpen: 0.5 });
      const morphedHeads1 = heads1.filter((m) => m.morphTargetDictionary?.jawOpen !== undefined);
      expect(morphedHeads1.length).toBeGreaterThan(0);
      if (hasGlb) expect(morphedHeads1.some((m) => m.name.endsWith("__morph"))).toBe(true);
      for (const m of morphedHeads1) {
        expect(m.morphTargetInfluences?.[m.morphTargetDictionary!.jawOpen!]).toBeCloseTo(0.5, 5);
        expect(m.geometry.getAttribute("scalp")).toBeDefined();
        const idx = heads1.indexOf(m);
        expect(Array.from((m.geometry.getAttribute("scalp") as THREE.BufferAttribute).array)).toEqual(
          preFaceScalps[idx]!,
        );
      }

      setFace(actor2, { jawOpen: 0.2 });
      expect(heads2.every((m) => !m.geometry.getAttribute("scalp"))).toBe(true);

      const actor3 = await castPerson(url);
      const head3 = getHeadMeshes(actor3)[0]!;
      const origGeo3 = head3.geometry;
      const origMat3 = head3.material as THREE.Material;
      const d3 = dullScalp(actor3);
      const clonedMat3 = head3.material as THREE.Material;
      const wrappedGeo3 = head3.geometry;
      let mat3Disposed = false;
      let geo3DisposedKeys: string[] = [];
      clonedMat3.addEventListener("dispose", () => { mat3Disposed = true; });
      wrappedGeo3.addEventListener("dispose", () => {
        geo3DisposedKeys = Object.keys(wrappedGeo3.attributes).sort();
      });
      d3.dispose();
      expect(mat3Disposed).toBe(true);
      expect(geo3DisposedKeys).toEqual(["scalp"]);
      expect(head3.material).toBe(origMat3);
      expect(head3.geometry).toBe(origGeo3);
      expect(origGeo3.getAttribute("position")).toBeDefined();

      mHandle.dispose();
      cHandle.dispose();
      dHandle.dispose();
      disposePersonClone(actor1);
      disposePersonClone(actor2);
      disposePersonClone(actor3);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }
  });

  test("Bug 3: buildCrowd.dispose frees skeletons, stripAllMorphs wrappers, cloned eye materials, canvas textures, and eye handles; createVatCrowd.dispose calls mesh.dispose", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => ({
      scene: makeMorphRig({ withEyes: true }).root,
    }) as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);

    try {
      releasePeople();
      const url = "http://localhost/wave4-crowd.glb";
      const walkClip = new THREE.AnimationClip("walk", 1, [
        new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0.9, 0, 0, 0.9, 1.2]),
        new THREE.QuaternionKeyframeTrack("mixamorigHips.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
      ]);

      let ownedTexDisposed = false;
      const crowd = await buildCrowd(
        {
          gaits: [{ file: url, act: "walk", stride: 1.2 }],
          paces: [0.9, 1.0, 1.1],
          lasts: 2,
          areas: [{ tries: 100, x0: -3, x1: 3, z0: -3, z1: 3, headings: [0] }],
          maxWalkers: 3,
        },
        async (file) => {
          const actor = await castPerson(file);
          const head = actor.getObjectByName("head") as THREE.SkinnedMesh;
          const headMat = (head.material as THREE.MeshStandardMaterial).clone();
          const ownedTex = cloneTextureWithCanvas(new THREE.Texture(), { width: 4, height: 4, getContext: () => null }, actor);
          ownedTex.addEventListener("dispose", () => { ownedTexDisposed = true; });
          headMat.map = ownedTex;
          head.material = headMat;
          return actor as Performer;
        },
        { walk: { motion: walkClip } },
      );

      expect(crowd.copies.children.length).toBe(3);
      const copy0 = crowd.copies.children[0]!;
      const head0 = copy0.getObjectByName("head") as THREE.SkinnedMesh;
      const body0 = copy0.getObjectByName("body") as THREE.SkinnedMesh;
      const eyes0 = copy0.getObjectByName("eyes") as THREE.SkinnedMesh;

      let strippedGeoDisposed = false;
      let strippedGeoAttrsAtDispose = -1;
      head0.geometry.addEventListener("dispose", () => {
        strippedGeoDisposed = true;
        strippedGeoAttrsAtDispose = Object.keys(head0.geometry.attributes).length;
      });
      let sharedBodyGeoDisposed = false;
      body0.geometry.addEventListener("dispose", () => { sharedBodyGeoDisposed = true; });
      let sharedBodyMatDisposed = false;
      (body0.material as THREE.Material).addEventListener("dispose", () => { sharedBodyMatDisposed = true; });
      let eyeMatDisposed = false;
      (eyes0.material as THREE.Material).addEventListener("dispose", () => { eyeMatDisposed = true; });

      const skelDisposed: boolean[] = [];
      for (const copy of crowd.copies.children) {
        expect(getRealisticEyesHandle(copy)).toBeDefined();
        const sm = copy.getObjectByName("body") as THREE.SkinnedMesh;
        sm.skeleton.computeBoneTexture();
        const idx = skelDisposed.length;
        skelDisposed.push(false);
        sm.skeleton.boneTexture!.addEventListener("dispose", () => { skelDisposed[idx] = true; });
      }

      const copiesList = crowd.copies.children.slice();
      crowd.dispose();

      expect(skelDisposed).toEqual([true, true, true]);
      expect(strippedGeoDisposed).toBe(true);
      expect(strippedGeoAttrsAtDispose).toBe(0);
      expect(eyeMatDisposed).toBe(true);
      expect(ownedTexDisposed).toBe(true);
      expect(sharedBodyGeoDisposed).toBe(false);
      expect(sharedBodyMatDisposed).toBe(false);
      for (const copy of copiesList) {
        expect(getRealisticEyesHandle(copy)).toBeUndefined();
      }
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }

    const vatRig = makeMorphRig();
    const walkClip = new THREE.AnimationClip("walk", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0.9, 0, 0, 0.9, 0.9]),
    ]);
    const baked = bakeVatActor(vatRig.root, { walk: walkClip }, { framesPerAct: 4 });
    const vat = createVatCrowd(baked, [{ x: 0, z: 0, yaw: 0, color: "#cccccc" }]);
    let meshDisposed = false;
    let geoDisposed = false;
    let matDisposed = false;
    let depthDisposed = false;
    vat.mesh.addEventListener("dispose", () => { meshDisposed = true; });
    vat.mesh.geometry.addEventListener("dispose", () => { geoDisposed = true; });
    vat.material.addEventListener("dispose", () => { matDisposed = true; });
    vat.depthMaterial.addEventListener("dispose", () => { depthDisposed = true; });
    vat.dispose();
    expect([meshDisposed, geoDisposed, matDisposed, depthDisposed]).toEqual([true, true, true, true]);
    baked.geometry.dispose();
    baked.poses.dispose();
  });

  test("Bug 4: applyFaceGloss disposes replaced unshared roughnessMap and bitmap while preserving ORM, shared-source, and persistent roughnessMaps", () => {
    const bmUnshared = makeTrackedBitmap(8, 8);
    const unsharedRough = new THREE.Texture(bmUnshared.img);
    let unsharedDisposed = false;
    unsharedRough.addEventListener("dispose", () => { unsharedDisposed = true; });
    const matA = new THREE.MeshPhysicalMaterial({ name: "m01_head", roughnessMap: unsharedRough });
    applyFaceGloss(matA);
    expect(unsharedDisposed).toBe(true);
    expect(bmUnshared.closeCount).toBe(1);

    const bmOrm = makeTrackedBitmap(8, 8);
    const ormTex = new THREE.Texture(bmOrm.img);
    let ormDisposed = false;
    ormTex.addEventListener("dispose", () => { ormDisposed = true; });
    const matB = new THREE.MeshPhysicalMaterial({
      name: "m02_head",
      roughnessMap: ormTex,
      metalnessMap: ormTex,
    });
    applyFaceGloss(matB);
    expect(ormDisposed).toBe(false);
    expect(bmOrm.closeCount).toBe(0);

    const bmShared = makeTrackedBitmap(8, 8);
    const sharedRough = new THREE.Texture(bmShared.img);
    markSharedTextureSource(sharedRough.source);
    let sharedDisposed = false;
    sharedRough.addEventListener("dispose", () => { sharedDisposed = true; });
    const matC = new THREE.MeshPhysicalMaterial({ name: "m03_head", roughnessMap: sharedRough });
    applyFaceGloss(matC);
    expect(sharedDisposed).toBe(false);
    expect(bmShared.closeCount).toBe(0);
    unmarkSharedTextureSource(sharedRough.source);

    const prevGloss = createFaceGlossMap({ skinRoughness: 0.5 });
    let prevGlossDisposed = false;
    prevGloss.addEventListener("dispose", () => { prevGlossDisposed = true; });
    const matD = new THREE.MeshPhysicalMaterial({ name: "m04_head", roughnessMap: prevGloss });
    applyFaceGloss(matD, { skinRoughness: 0.7 });
    expect(prevGlossDisposed).toBe(false);
  });
});
