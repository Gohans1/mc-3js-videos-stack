import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { castCanine, twinCanine } from "../src/canine";
import { teachActor } from "../src/characters";
import { CROCODILE_CLIPS, loadCrocodile } from "../src/crocodile";
import { castHerd } from "../src/kudu";
import { castLion, releaseLionTextures } from "../src/lion";
import { releaseGltfAssets } from "../src/noise";
import { castPerson, releaseMotionLibraries, releasePeople } from "../src/perform";
import {
  clearSharedPersonTextures,
  disposePersonClone,
  disposeSupersededMaterials,
  dressPerson,
  isolateSharedMaterials,
  loadPerson,
  markSharedCacheAssets,
  MIXAMO_TO_MIXAMO,
  releaseIsolatedMaterials,
} from "../src/person";
import { markPersistentTexture } from "../src/skin";
import {
  collectBones,
  makeBone,
  makeCanineRig,
  makeMockLion,
  makeRocketboxRig,
  makeSolidTex,
  skinGeo,
  trackDispose,
} from "./vram-wave8-helpers";

type GltfResult = Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
const gltf = (scene: THREE.Object3D, animations: THREE.AnimationClip[] = []): GltfResult =>
  ({ scene, animations }) as unknown as GltfResult;

function makeBitmapTex(name: string, w = 16, h = 16) {
  const closed = { count: 0 };
  const bitmap = { width: w, height: h, close: () => { closed.count++; } };
  const tex = new THREE.Texture(bitmap as unknown as ImageBitmap);
  tex.name = name;
  tex.needsUpdate = true;
  return { tex, closed, state: trackDispose(tex) };
}

function makeMockElk(opts: { sharedTex?: boolean; persistentTex?: boolean; rootShared?: boolean } = {}) {
  const root = new THREE.Group();
  if (opts.rootShared) root.userData = { shared: true };
  const pelvis = makeBone("RigPelvis_02", [0, 1.1, 0], root);
  const neck = makeBone("RigNeck3_021", [0, 0.3, 0.6], pelvis);
  makeBone("RigLEar1_026", [0.1, 0.2, 0.1], neck);
  makeBone("RigREar1_028", [-0.1, 0.2, 0.1], neck);
  makeBone("RigTail1_035", [0, 0.05, -0.5], pelvis);
  root.updateMatrixWorld(true);
  const bones = collectBones(root);
  const skel = new THREE.Skeleton(bones);
  skel.calculateInverses();

  const bodyMap = makeBitmapTex("elk_body_map");
  const depthMap = makeBitmapTex("elk_depth_map");
  if (opts.sharedTex) bodyMap.tex.userData = { shared: true };
  if (opts.persistentTex) markPersistentTexture(bodyMap.tex);

  const bodyMat = new THREE.MeshPhysicalMaterial({ name: "Body", map: bodyMap.tex });
  const body = new THREE.SkinnedMesh(
    skinGeo(new THREE.BoxGeometry(0.4, 0.6, 1.0), 0).translate(0, 1.1, 0),
    bodyMat,
  );
  body.customDepthMaterial = new THREE.MeshDepthMaterial({ alphaMap: depthMap.tex });
  body.bind(skel);

  const antlerMat = new THREE.MeshPhysicalMaterial({ name: "Chifre" });
  const antler = new THREE.SkinnedMesh(
    skinGeo(new THREE.BoxGeometry(0.3, 0.3, 0.2), 1).translate(0, 1.65, 0.7),
    antlerMat,
  );
  antler.bind(skel);
  root.add(body, antler);
  root.animations = [
    new THREE.AnimationClip("Stand_Breathing_01", 1, [
      new THREE.QuaternionKeyframeTrack("RigPelvis_02.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]),
  ];
  return { root, bodyMap, depthMap, bodyMat, antlerMat };
}

function makeMockCroc(opts: { omitEyelidTrack?: boolean } = {}) {
  const scene = new THREE.Group();
  const root = makeBone("Root", [0, 0, 0], scene);
  const sacrum = makeBone("Sacrum", [0, 0.1, -0.05], root);
  const d1 = makeBone("Dorsal_01", [0, 0.01, 0.05], sacrum);
  const d2 = makeBone("Dorsal_02", [0, 0.01, 0.05], d1);
  const d3 = makeBone("Dorsal_03", [0, 0.01, 0.05], d2);
  const c1 = makeBone("Cervical_01", [0, 0.01, 0.05], d3);
  const c2 = makeBone("Cervical_02", [0, 0.01, 0.05], c1);
  const skull = makeBone("Skull", [0, 0.01, 0.05], c2);
  makeBone("Mandible", [0, -0.02, 0.02], skull);
  makeBone("Eyelid_UpperL", [0.02, 0.02, 0.01], skull);
  makeBone("Eyelid_UpperR", [-0.02, 0.02, 0.01], skull);
  makeBone("Nictitating_MembraneL", [0.02, 0.01, 0.01], skull);
  makeBone("Nictitating_MembraneR", [-0.02, 0.01, 0.01], skull);
  makeBone("RibsL", [0.03, 0, 0], d2);
  makeBone("RibsR", [-0.03, 0, 0], d2);
  let tail: THREE.Object3D = sacrum;
  for (let i = 1; i <= 10; i++) {
    tail = makeBone(`Caudal_${String(i).padStart(2, "0")}`, [0, 0, -0.04], tail);
  }
  for (const side of ["L", "R"] as const) {
    const sx = side === "L" ? 0.05 : -0.05;
    const a1 = makeBone(`Humerus${side}`, [sx, -0.02, 0], d3);
    const a2 = makeBone(`Radius_Ulna${side}`, [0, -0.04, 0], a1);
    makeBone(`Manus${side}`, [0, -0.03, 0.02], a2);
    const l1 = makeBone(`Femur${side}`, [sx, -0.02, 0], sacrum);
    const l2 = makeBone(`Tibia_Fibula${side}`, [0, -0.04, 0], l1);
    makeBone(`Pes${side}`, [0, -0.03, 0.02], l2);
  }
  const skel = new THREE.Skeleton(collectBones(scene));
  const bodyMap = makeBitmapTex("croc_body_map");
  const bodyMat = new THREE.MeshStandardMaterial({ name: "Nile_Crocodile_Body", map: bodyMap.tex });
  const eyeMat = new THREE.MeshStandardMaterial({ name: "Nile_Crocodile_Eye" });
  const tongueMat = new THREE.MeshStandardMaterial({ name: "Nile_Crocodile_Tongue" });
  const mk = (mat: THREE.Material) => {
    const m = new THREE.SkinnedMesh(skinGeo(new THREE.BoxGeometry(0.1, 0.1, 0.2), 0), mat);
    m.bind(skel);
    return m;
  };
  const bodyMeshA = mk(bodyMat);
  const bodyMeshB = mk(bodyMat);
  const eyeMesh = mk(eyeMat);
  const tongueMesh = mk(tongueMat);
  scene.add(bodyMeshA, bodyMeshB, eyeMesh, tongueMesh);

  const q = [0, 0, 0, 1];
  const tr = (name: string, dur: number) =>
    new THREE.QuaternionKeyframeTrack(name, [0, dur], [...q, ...q]);
  const walkTracks = [tr("Nictitating_MembraneL.quaternion", 1.3333)];
  if (!opts.omitEyelidTrack) walkTracks.push(tr("Nictitating_MembraneR.quaternion", 1.3333));
  scene.animations = [
    new THREE.AnimationClip(CROCODILE_CLIPS.idle, 8, [tr("Sacrum.quaternion", 8)]),
    new THREE.AnimationClip(CROCODILE_CLIPS.walk, 1.3333, walkTracks),
    new THREE.AnimationClip(CROCODILE_CLIPS.swim, 1, [tr("Sacrum.quaternion", 1)]),
    new THREE.AnimationClip(CROCODILE_CLIPS.bask, 6, [tr("Sacrum.quaternion", 6)]),
    new THREE.AnimationClip(CROCODILE_CLIPS.lunge, 2, [tr("Sacrum.quaternion", 2)]),
    new THREE.AnimationClip(CROCODILE_CLIPS.thrash, 2, [tr("Sacrum.quaternion", 2)]),
  ];
  return { scene, bodyMeshA, bodyMeshB, bodyMat, eyeMat, tongueMat, bodyMap };
}

function makeRecipeMannequinRig(opts: { withBasemesh?: boolean; withFace?: boolean } = {}) {
  const root = new THREE.Group();
  root.name = "RecipeRig";
  const parts: {
    baseMat?: THREE.MeshPhysicalMaterial;
    baseMap?: ReturnType<typeof makeBitmapTex>;
    hairMat?: THREE.MeshPhysicalMaterial;
    hairMap?: ReturnType<typeof makeBitmapTex>;
    clothesMat?: THREE.MeshPhysicalMaterial;
    clothesMap?: ReturnType<typeof makeBitmapTex>;
  } = {};
  if (opts.withBasemesh) {
    parts.baseMap = makeBitmapTex("mh_base_map");
    parts.baseMat = new THREE.MeshPhysicalMaterial({ name: "skin", map: parts.baseMap.tex });
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.6, 0.3), parts.baseMat);
    base.userData.MhObjectType = "Basemesh";
    root.add(base);
  }
  if (opts.withFace) {
    parts.hairMap = makeBitmapTex("mh_hair_map");
    parts.hairMat = new THREE.MeshPhysicalMaterial({ name: "hair", map: parts.hairMap.tex });
    const hair = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), parts.hairMat);
    hair.userData.MhObjectType = "Hair";
    root.add(hair);
  }
  parts.clothesMap = makeBitmapTex("mh_clothes_map");
  parts.clothesMat = new THREE.MeshPhysicalMaterial({ name: "sweater", map: parts.clothesMap.tex });
  const clothes = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.6, 0.32), parts.clothesMat);
  clothes.userData.MhObjectType = "Clothes";
  root.add(clothes);
  return { root, ...parts };
}

afterEach(() => {
  releasePeople();
  releaseGltfAssets();
  releaseLionTextures();
  releaseMotionLibraries();
  clearSharedPersonTextures();
  mock.restore();
});

describe("Wave-17 real-actor VRAM & cache fixes", () => {
  test("Fix 1: kudu custom loadModel owns raw GLB textures/bitmaps across herd & rollback and deduplicates horn material dispose", async () => {
    const elk = makeMockElk();
    const hornDisposes = new Map<THREE.Material, number>();
    const origMatDispose = THREE.Material.prototype.dispose;
    const matSpy = spyOn(THREE.Material.prototype, "dispose").mockImplementation(function (this: THREE.Material) {
      if (this.name === "Kudu horn") hornDisposes.set(this, (hornDisposes.get(this) ?? 0) + 1);
      return origMatDispose.call(this);
    });
    try {
      const herd = await castHerd(2, [0], { loadModel: async () => elk.root });
      expect(herd.length).toBe(2);
      herd[0]!.dispose();
      expect([elk.bodyMap.state.count, elk.bodyMap.closed.count]).toEqual([0, 0]);
      expect([elk.depthMap.state.count, elk.depthMap.closed.count]).toEqual([0, 0]);
      expect([...hornDisposes.values()]).toEqual([1]);

      herd[1]!.dispose();
      expect([elk.bodyMap.state.count, elk.bodyMap.closed.count]).toEqual([1, 1]);
      expect([elk.depthMap.state.count, elk.depthMap.closed.count]).toEqual([1, 1]);
    } finally {
      matSpy.mockRestore();
    }

    const rbElk = makeMockElk();
    let clones = 0;
    const origClone = THREE.Material.prototype.clone;
    const cloneSpy = spyOn(THREE.Material.prototype, "clone").mockImplementation(function (this: THREE.Material) {
      clones++;
      if (clones === 3) throw new Error("mid-herd fail");
      return origClone.call(this);
    });
    try {
      await expect(castHerd(2, [0], { loadModel: async () => rbElk.root })).rejects.toThrow(/mid-herd fail/);
      expect([rbElk.bodyMap.state.count, rbElk.bodyMap.closed.count]).toEqual([1, 1]);
      expect([rbElk.depthMap.state.count, rbElk.depthMap.closed.count]).toEqual([1, 1]);
    } finally {
      cloneSpy.mockRestore();
    }

    for (const cfg of [{ sharedTex: true }, { persistentTex: true }, { rootShared: true }] as const) {
      const spared = makeMockElk(cfg);
      const h = await castHerd(2, [0], { loadModel: async () => spared.root });
      h[0]!.dispose();
      h[1]!.dispose();
      expect([spared.bodyMap.state.count, spared.bodyMap.closed.count]).toEqual([0, 0]);
      spared.bodyMap.tex.dispose();
      spared.depthMap.tex.dispose();
    }
  });

  test("Fix 2a: canine custom loadModel shares raw GLB textures with twinCanine, disposes detached orig once, and rolls back cleanly", async () => {
    const wolfModel = makeCanineRig("wolf");
    const body = wolfModel.getObjectsByProperty("isSkinnedMesh", true)[0] as THREE.SkinnedMesh;
    const origMat = body.material as THREE.MeshStandardMaterial;
    origMat.map?.dispose();
    const bodyMap = makeBitmapTex("wolf_map");
    const metalMap = makeBitmapTex("wolf_metal");
    origMat.map = bodyMap.tex;
    origMat.metalnessMap = metalMap.tex;
    const origMatState = trackDispose(origMat);

    const wolf = await castCanine("Wolf17", "wolf", {
      count: 16,
      loadModel: async () => wolfModel,
      createCanvas: () => null,
    });
    const clonedMatState = trackDispose(wolf.body.material as THREE.Material);
    const twin = twinCanine("Wolf17Twin", wolf, 0.5, "#cccccc");

    wolf.dispose();
    expect([origMatState.count, clonedMatState.count]).toEqual([1, 1]);
    expect([bodyMap.state.count, bodyMap.closed.count]).toEqual([0, 0]);
    expect([metalMap.state.count, metalMap.closed.count]).toEqual([0, 0]);

    twin.dispose();
    expect([bodyMap.state.count, bodyMap.closed.count]).toEqual([1, 1]);
    expect([metalMap.state.count, metalMap.closed.count]).toEqual([1, 1]);

    const rbModel = makeCanineRig("wolf");
    const rbBody = rbModel.getObjectsByProperty("isSkinnedMesh", true)[0] as THREE.SkinnedMesh;
    const rbOrigMat = rbBody.material as THREE.MeshStandardMaterial;
    rbOrigMat.map?.dispose();
    const rbMap = makeBitmapTex("wolf_rb_map");
    rbOrigMat.map = rbMap.tex;
    const rbOrigState = trackDispose(rbOrigMat);
    rbModel.getObjectByName("head")!.name = "missing_head";

    await expect(
      castCanine("Wolf17Rb", "wolf", { count: 16, loadModel: async () => rbModel, createCanvas: () => null }),
    ).rejects.toThrow();
    expect(rbBody.material).toBe(rbOrigMat);
    expect([rbOrigState.count, rbMap.state.count, rbMap.closed.count]).toEqual([0, 0, 0]);
    rbMap.tex.dispose();
    rbOrigMat.dispose();
  });

  test("Fix 2b/2c: lion and crocodile custom loadModel dispose replaced/nulled raw textures and detached orig materials once, sparing rollback", async () => {
    const lionModel = makeMockLion();
    const lionMeshes = lionModel.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[];
    const byName = (n: string) => lionMeshes.find((m) => (m.material as THREE.Material).name === n)!;
    const origHeadMat = byName("male_lion_head").material as THREE.MeshPhysicalMaterial;
    const origBodyMat = byName("male_lion_body").material as THREE.MeshPhysicalMaterial;
    const origEyeMat = byName("male_lion_eye").material as THREE.MeshPhysicalMaterial;
    const origHeadMap = makeBitmapTex("lion_orig_head_map");
    const origBodyMap = makeBitmapTex("lion_orig_body_map");
    const origBodyRough = makeBitmapTex("lion_orig_body_rough");
    const origEyeMap = makeBitmapTex("lion_orig_eye_map");
    origHeadMat.map = origHeadMap.tex;
    origBodyMat.map = origBodyMap.tex;
    origBodyMat.roughnessMap = origBodyRough.tex;
    origEyeMat.map = origEyeMap.tex;
    const lionOrigMatStates = [origHeadMat, origBodyMat, origEyeMat].map(trackDispose);

    const extTex = makeSolidTex(180, 140, 100);
    const extTexState = trackDispose(extTex);
    const lion = await castLion("Lion17", {
      mane: 16,
      nape: 16,
      body: 16,
      face: 16,
      loadModel: async () => lionModel,
      loadTexture: async () => extTex,
    });
    lion.dispose();
    expect(lionOrigMatStates.map((s) => s.count)).toEqual([1, 1, 1]);
    for (const t of [origHeadMap, origBodyMap, origBodyRough, origEyeMap]) {
      expect([t.state.count, t.closed.count]).toEqual([1, 1]);
    }
    expect(extTexState.count).toBe(0);

    const failLion = makeMockLion();
    const fHead = (failLion.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[]).find(
      (m) => (m.material as THREE.Material).name === "male_lion_head",
    )!;
    const fOrigMat = fHead.material as THREE.MeshPhysicalMaterial;
    const fOrigMap = makeBitmapTex("lion_fail_map");
    fOrigMat.map = fOrigMap.tex;
    const fOrigMatState = trackDispose(fOrigMat);
    failLion.getObjectByName("muzzle_snarl")!.name = "missing_muzzle";
    await expect(
      castLion("Lion17Fail", {
        mane: 16,
        nape: 16,
        body: 16,
        face: 16,
        loadModel: async () => failLion,
        loadTexture: async () => extTex,
      }),
    ).rejects.toThrow(/muzzle_snarl/);
    expect(fHead.material).toBe(fOrigMat);
    expect([fOrigMatState.count, fOrigMap.state.count, fOrigMap.closed.count]).toEqual([0, 0, 0]);
    fOrigMap.tex.dispose();
    extTex.dispose();

    const crocMock = makeMockCroc();
    const crocOrigStates = [crocMock.bodyMat, crocMock.eyeMat, crocMock.tongueMat].map(trackDispose);
    const croc = await loadCrocodile({ name: "Croc17", loadModel: async () => crocMock.scene });
    croc.dispose();
    expect(crocOrigStates.map((s) => s.count)).toEqual([1, 1, 1]);
    expect([crocMock.bodyMap.state.count, crocMock.bodyMap.closed.count]).toEqual([1, 1]);

    const badCroc = makeMockCroc({ omitEyelidTrack: true });
    const badBodyMatState = trackDispose(badCroc.bodyMat);
    await expect(loadCrocodile({ name: "Croc17Fail", loadModel: async () => badCroc.scene })).rejects.toThrow(
      /two inner eyelids/,
    );
    expect(badCroc.bodyMeshA.material).toBe(badCroc.bodyMat);
    expect([badBodyMatState.count, badCroc.bodyMap.state.count, badCroc.bodyMap.closed.count]).toEqual([0, 0, 0]);
    badCroc.bodyMap.tex.dispose();
  });

  test("Fix 3: mannequin loadPerson/castPerson avoids hidden-mesh double-dispose, spares shared materials, and disposes unused clay", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");

    const rb = makeRocketboxRig("Man17RB", true);
    const opMesh = rb.root.getObjectByName("OpacityMesh") as THREE.SkinnedMesh;
    const opMat = rb.opacityMat!;
    opMat.map?.dispose();
    const opMap = makeBitmapTex("rb_op_map");
    opMat.map = opMap.tex;
    const opMatState = trackDispose(opMat);
    loadSpy.mockResolvedValueOnce(gltf(rb.root));

    const loaded = await loadPerson("/mock/w17-man-rb.glb", { mannequin: true });
    expect(opMesh.visible).toBe(false);
    expect((opMesh.material as THREE.Material).name).toBe("mannequin");
    expect([opMatState.count, opMap.state.count, opMap.closed.count]).toEqual([1, 1, 1]);
    disposePersonClone(loaded);
    expect([opMatState.count, opMap.state.count, opMap.closed.count]).toEqual([1, 1, 1]);

    const mh = makeRecipeMannequinRig({ withBasemesh: true, withFace: true });
    const hairMatState = trackDispose(mh.hairMat!);
    const baseMatState = trackDispose(mh.baseMat!);
    const castUrl = "/mock/w17-man-mh.glb";
    loadSpy.mockResolvedValueOnce(gltf(mh.root));
    const castActor = await castPerson(castUrl, { mannequin: true });
    expect([hairMatState.count, mh.hairMap!.state.count, mh.hairMap!.closed.count]).toEqual([1, 1, 1]);
    expect([baseMatState.count, mh.baseMap!.state.count, mh.baseMap!.closed.count]).toEqual([1, 1, 1]);
    releasePeople(castUrl);
    disposePersonClone(castActor);
    expect([hairMatState.count, mh.hairMap!.state.count, mh.hairMap!.closed.count]).toEqual([1, 1, 1]);
    expect([baseMatState.count, mh.baseMap!.state.count, mh.baseMap!.closed.count]).toEqual([1, 1, 1]);

    const sharedRig = makeRecipeMannequinRig({ withBasemesh: false, withFace: true });
    markSharedCacheAssets(sharedRig.root);
    const sharedHairMatState = trackDispose(sharedRig.hairMat!);
    dressPerson(sharedRig.root, { mannequin: true });
    expect([sharedHairMatState.count, sharedRig.hairMap!.state.count, sharedRig.hairMap!.closed.count]).toEqual([
      0, 0, 0,
    ]);

    const clothesOnly = makeRecipeMannequinRig({ withBasemesh: false, withFace: false });
    let unusedClayDisposes = 0;
    const origDispose = THREE.Material.prototype.dispose;
    const claySpy = spyOn(THREE.Material.prototype, "dispose").mockImplementation(function (this: THREE.Material) {
      if (this.name === "mannequin") unusedClayDisposes++;
      return origDispose.call(this);
    });
    try {
      dressPerson(clothesOnly.root, { mannequin: true });
      expect(unusedClayDisposes).toBe(1);
    } finally {
      claySpy.mockRestore();
      disposePersonClone(clothesOnly.root);
    }
  });

  test("Fix 4: disposeSupersededMaterials marks isolated material disposed so releaseIsolatedMaterials skips detach and double-dispose", () => {
    const sharedOrig = new THREE.MeshPhysicalMaterial({ name: "SharedOrig" });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), sharedOrig);
    markSharedCacheAssets(mesh);

    const isoA = isolateSharedMaterials(mesh, (_m, mat): mat is THREE.MeshPhysicalMaterial => mat instanceof THREE.MeshPhysicalMaterial);
    const isoB = isolateSharedMaterials(mesh, (_m, mat): mat is THREE.MeshPhysicalMaterial => mat instanceof THREE.MeshPhysicalMaterial);
    const cloned = isoA.materials[0]!;
    expect(cloned).not.toBe(sharedOrig);
    expect(isoB.materials[0]).toBe(cloned);
    const clonedState = trackDispose(cloned);

    const replacement = new THREE.MeshPhysicalMaterial({ name: "Replacement" });
    mesh.material = replacement;
    expect(disposeSupersededMaterials(mesh, [cloned])).toBe(1);
    expect(clonedState.count).toBe(1);

    releaseIsolatedMaterials(isoA.bindings, isoA.clonedMap, undefined, isoA.owner);
    releaseIsolatedMaterials(isoB.bindings, isoB.clonedMap, undefined, isoB.owner);
    expect(clonedState.count).toBe(1);
    expect(mesh.material).toBe(replacement);
    replacement.dispose();
    mesh.geometry.dispose();
    sharedOrig.dispose();
  });

  test("Fix 5: teachActor uses motionLibrary cache so repeated actors/moves share loaded clip and hit motionForCache", async () => {
    const makeMixamoRig = (name: string) => {
      const root = new THREE.Group();
      root.name = name;
      const hips = makeBone("mixamorigHips", [0, 0.95, 0], root);
      for (const boneName of Object.values(MIXAMO_TO_MIXAMO)) {
        if (boneName !== "mixamorigHips") makeBone(boneName, [0, 0.1, 0], hips);
      }
      root.updateMatrixWorld(true);
      return root;
    };
    const makeMotionGlb = () => {
      const root = makeMixamoRig("MotionSource");
      const clip = new THREE.AnimationClip("Walk", 1, [
        new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0.95, 0, 0, 0.95, 1]),
        new THREE.QuaternionKeyframeTrack("mixamorigSpine.quaternion", [0, 1], [0, 0, 0, 1, 0, 0.1, 0, 0.995]),
      ]);
      return gltf(root, [clip]);
    };

    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => makeMotionGlb());
    const rigA = makeMixamoRig("TeachA");
    const rigB = makeMixamoRig("TeachB");

    const actorA = await teachActor(
      { person: rigA },
      { walk: ["/mock/w17-walk.glb", "none"], loop: ["/mock/w17-walk.glb", "loop"] },
    );
    const actorB = await teachActor(
      { person: rigB },
      { walk: ["/mock/w17-walk.glb", "keep"] },
    );

    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(actorA.lengths.get("walk")).toBeCloseTo(1, 4);
    expect(actorB.lengths.get("walk")).toBeCloseTo(1, 4);
    actorA.play([["walk", 1, 1]]);
    const hipsNoneZ = (rigA.getObjectByName("mixamorigHips") as THREE.Bone).position.z;
    actorB.play([["walk", 1, 1]]);
    const hipsKeepZ = (rigB.getObjectByName("mixamorigHips") as THREE.Bone).position.z;
    expect(Math.abs(hipsKeepZ - hipsNoneZ)).toBeGreaterThan(0.5);
  });
});
