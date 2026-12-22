import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

import { castCanine, twinCanine } from "../src/canine";
import { hideCoatFur } from "../src/characters";
import { bakeVatActor, buildCrowd, createVatCrowd } from "../src/crowd";
import { footShadows } from "../src/foot-shadow";
import { cloneFurCoat, metricSkin, scatterFurCoat } from "../src/fur";
import { frayRoots, groomHair } from "../src/hair";
import { castLion } from "../src/lion";
import { perform } from "../src/perform";
import { attachCloneOwnership, disposePersonClone, isSharedMaterial, leanFace } from "../src/person";
import { capturePortrait } from "../src/portraits";
import { poseFrames } from "../src/pose-strip";
import { cloneTextureWithCanvas, darkenEyeIrises, isPersistentTexture } from "../src/skin";
import { fadeCut, growStrandHair } from "../src/strand-hair";
import {
  createBalaclava, dropHems, dyeMaterials, matchSkinTone, paintClothes,
  recolorAtlas, roundOffGeometry, subdividePhong, swapHead, taperLegs,
} from "../src/wardrobe";
import {
  makeBone, makeCanineRig, makeDrawableTex, makeFakeCanvas, makeMockLion,
  makeRocketboxRig, makeSolidTex, skinGeo, trackDispose,
} from "./vram-wave8-helpers";

afterEach(() => mock.restore());

function makeZeroMorphGeo(): THREE.BufferGeometry {
  const geo = skinGeo(new THREE.BoxGeometry(0.3, 0.4, 0.3, 2, 2, 2), 0);
  const count = geo.getAttribute("position").count;
  geo.morphTargetsRelative = true;
  geo.morphAttributes.position = [new THREE.BufferAttribute(new Float32Array(count * 3), 3)];
  return geo;
}

function spyBaseDispose() {
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const origGeo = THREE.BufferGeometry.prototype.dispose;
  const origMat = THREE.Material.prototype.dispose;
  const geoSpy = spyOn(THREE.BufferGeometry.prototype, "dispose").mockImplementation(function (
    this: THREE.BufferGeometry,
  ) {
    geos.push(this);
    return origGeo.call(this);
  });
  const matSpy = spyOn(THREE.Material.prototype, "dispose").mockImplementation(function (
    this: THREE.Material,
  ) {
    mats.push(this);
    return origMat.call(this);
  });
  return {
    geos,
    mats,
    restore() {
      geoSpy.mockRestore();
      matSpy.mockRestore();
    },
  };
}

function makeSiblingPair(matNameA: string, matNameB: string) {
  const root = new THREE.Group();
  const hips = makeBone("mixamorigHips", [0, 0.9, 0], root);
  for (const [side, sx] of [["Left", 0.1], ["Right", -0.1]] as const) {
    const leg = makeBone(`mixamorig${side}UpLeg`, [sx, -0.05, 0], hips);
    const knee = makeBone(`mixamorig${side}Leg`, [0, -0.4, 0], leg);
    makeBone(`mixamorig${side}Foot`, [0, -0.4, 0], knee);
  }
  root.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });
  const skel = new THREE.Skeleton(bones);
  skel.calculateInverses();
  const sharedUnmarkedGeo = makeZeroMorphGeo();
  const buildMesh = (name: string) => {
    const m = new THREE.SkinnedMesh(sharedUnmarkedGeo, new THREE.MeshStandardMaterial({ name }));
    m.morphTargetDictionary = { zeroMorph: 0 };
    m.morphTargetInfluences = [0];
    m.bind(skel);
    return m;
  };
  const meshA = buildMesh(matNameA);
  const meshB = buildMesh(matNameB);
  root.add(meshA, meshB);
  return { root, meshA, meshB, sharedUnmarkedGeo };
}

describe("Wave-12 real-actor VRAM fixes", () => {
  test("Finding 1: stripSharedUserData strips shared/cached flags on cloned textures & materials", () => {
    const srcTex = makeDrawableTex(8, 8);
    srcTex.userData = { shared: true, cached: true };
    expect(isPersistentTexture(srcTex)).toBe(true);

    const root = new THREE.Group();
    const clonedTex = cloneTextureWithCanvas(srcTex, makeFakeCanvas(8, 8), root);
    expect(isPersistentTexture(clonedTex)).toBe(false);
    expect(clonedTex.userData.shared).toBeUndefined();
    expect(clonedTex.userData.cached).toBeUndefined();
    root.add(
      new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.1, 0.1),
        new THREE.MeshStandardMaterial({ name: "skin_head", map: clonedTex }),
      ),
    );
    const srcTexState = trackDispose(srcTex);
    const clonedTexState = trackDispose(clonedTex);
    disposePersonClone(root);
    expect([srcTexState.count, clonedTexState.count]).toEqual([0, 1]);
    srcTex.dispose();

    const { root: rig, bodyMesh, headMesh } = makeRocketboxRig("StripTest", true);
    const hairMesh = rig.getObjectByName("OpacityMesh") as THREE.SkinnedMesh;
    const sharedTex = makeDrawableTex(16, 16);
    sharedTex.userData = { shared: true };
    const bodyMat = bodyMesh.material as THREE.MeshStandardMaterial;
    const headMat = headMesh.material as THREE.MeshStandardMaterial;
    const hairMat = hairMesh.material as THREE.MeshStandardMaterial;
    for (const m of [bodyMat, headMat, hairMat]) {
      m.map = sharedTex;
      m.userData = { shared: true, cached: true };
    }
    const origStates = [bodyMat, headMat, hairMat, sharedTex].map(trackDispose);
    const fake16 = () => makeFakeCanvas(16, 16);

    expect(recolorAtlas(rig, /_body$/, (r, g, b) => [r, g, b], { createCanvas: fake16 })).toBe(1);
    const bodyAfterRecolor = bodyMesh.material as THREE.MeshStandardMaterial;
    expect(bodyAfterRecolor).not.toBe(bodyMat);
    expect(isSharedMaterial(bodyAfterRecolor)).toBe(false);
    expect(isPersistentTexture(bodyAfterRecolor.map!)).toBe(false);

    expect(darkenEyeIrises(rig, { materialMatch: /_head$/, createCanvas: fake16 })).toBe(1);
    const headAfterIris = headMesh.material as THREE.MeshStandardMaterial;
    expect(headAfterIris).not.toBe(headMat);
    expect(isSharedMaterial(headAfterIris)).toBe(false);
    expect(isPersistentTexture(headAfterIris.map!)).toBe(false);

    expect(groomHair(rig).length).toBeGreaterThan(0);
    const hairAfterGroom = hairMesh.material as THREE.MeshStandardMaterial;
    expect(hairAfterGroom).not.toBe(hairMat);
    expect(isSharedMaterial(hairAfterGroom)).toBe(false);

    hairAfterGroom.userData = { shared: true };
    expect(
      frayRoots(rig, { bands: [[0.1, 1, 0, 0.5]], materialMatch: /opacity|hair/i, createCanvas: fake16 }),
    ).toBe(1);
    expect(isSharedMaterial(hairMesh.material as THREE.Material)).toBe(false);

    bodyAfterRecolor.userData = { cached: true };
    expect(dyeMaterials(rig, /_body$/, "#334455")).toBe(1);
    const bodyAfterDye = bodyMesh.material as THREE.MeshStandardMaterial;
    expect(isSharedMaterial(bodyAfterDye)).toBe(false);

    bodyAfterDye.map = sharedTex;
    bodyAfterDye.userData = { shared: true };
    paintClothes(rig, () => [120, 90, 80], { materialMatch: /_body$/, createCanvas: fake16 });
    const bodyAfterPaint = bodyMesh.material as THREE.MeshStandardMaterial;
    expect(isSharedMaterial(bodyAfterPaint)).toBe(false);

    bodyAfterPaint.userData = { shared: true };
    matchSkinTone(rig, { createCanvas: fake16 });
    expect(isSharedMaterial(bodyMesh.material as THREE.Material)).toBe(false);

    const knitSrc = new THREE.MeshStandardMaterial({ name: "shared_knit" });
    knitSrc.userData = { shared: true };
    const mask = createBalaclava(rig, { material: knitSrc });
    expect(isSharedMaterial(mask.material as THREE.Material)).toBe(false);
    const knitState = trackDispose(mask.material as THREE.Material);

    const { root: donor } = makeRocketboxRig("Donor", false);
    expect(swapHead(rig, donor, { keepNeck: true }).length).toBeGreaterThan(0);
    const neckMesh = rig.getObjectByName("Neck") as THREE.SkinnedMesh | undefined;
    expect(neckMesh).toBeDefined();
    expect(isSharedMaterial(neckMesh!.material as THREE.Material)).toBe(false);
    const neckMatState = trackDispose(neckMesh!.material as THREE.Material);

    const furCoat = scatterFurCoat(bodyMesh, {
      count: 8,
      segments: 2,
      tuft: (_skin, out) => Boolean(out.flow.set(0, -1, 0.2)),
    });
    furCoat.material.userData = { shared: true };
    const twinTarget = new THREE.SkinnedMesh(furCoat.geometry, furCoat.material);
    twinTarget.bind(bodyMesh.skeleton);
    const twinFur = cloneFurCoat(furCoat, twinTarget);
    expect(isSharedMaterial(twinFur.material)).toBe(false);
    twinFur.coat.dispose();
    furCoat.coat.dispose();

    const vatMat = new THREE.MeshStandardMaterial({ name: "vat_shared" });
    vatMat.userData = { shared: true };
    const bakedGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    bakedGeo.userData = { shared: true };
    const poses = new THREE.DataTexture(new Float32Array(16), 2, 2, THREE.RGBAFormat, THREE.FloatType);
    const vat = createVatCrowd(
      { geometry: bakedGeo, poses, actNames: ["idle"], framesPerAct: 2, lasts: { idle: 1 }, vertexCount: 2 },
      [{ x: 0, z: 0, yaw: 0 }],
      { material: vatMat },
    );
    expect(isSharedMaterial(vat.mesh.material as THREE.Material)).toBe(false);
    expect(vat.mesh.geometry.userData.shared).toBeUndefined();
    vat.dispose();
    poses.dispose();
    bakedGeo.dispose();
    vatMat.dispose();

    disposePersonClone(rig);
    disposePersonClone(donor);
    expect([knitState.count, neckMatState.count]).toEqual([1, 1]);
    expect(origStates.map((s) => s.count)).toEqual([0, 0, 0, 0]);
    for (const r of [bodyMat, headMat, hairMat, sharedTex, knitSrc]) r.dispose();
  });

  test("Finding 2: deferred leanFace prevents premature GPU geometry UAF when sibling meshes share unshared origGeo", () => {
    const cases: [string, string, (r: THREE.Group) => void][] = [
      ["Actor_opacity", "Actor_other", (r) => void groomHair(r)],
      ["Actor_body", "Actor_prop", (r) => void roundOffGeometry(r, { materialMatch: /_body$/ })],
      ["Actor_body", "Actor_prop", (r) => void subdividePhong(r, 1, { materialMatch: /_body$/ })],
      ["Actor_body", "Actor_prop", (r) => void taperLegs(r, { materialMatch: /_body$/ })],
      ["Actor_body", "Actor_prop", (r) => void dropHems(r, 0.2, { materialMatch: /_body$/ })],
    ];
    for (const [matA, matB, run] of cases) {
      const pair = makeSiblingPair(matA, matB);
      const state = trackDispose(pair.sharedUnmarkedGeo);
      run(pair.root);
      expect(pair.meshB.geometry).toBe(pair.sharedUnmarkedGeo);
      expect(state.count).toBe(0);
      disposePersonClone(pair.root);
      expect(state.count).toBe(1);
    }

    const solo = new THREE.Mesh(makeZeroMorphGeo(), new THREE.MeshStandardMaterial());
    solo.morphTargetDictionary = { zeroMorph: 0 };
    solo.morphTargetInfluences = [0];
    const soloGeo = solo.geometry;
    const soloState = trackDispose(soloGeo);
    const out: THREE.BufferGeometry[] = [];
    leanFace(solo, out);
    expect(out).toContain(soloGeo);
    expect(soloState.count).toBe(0);
    soloGeo.dispose();
    solo.geometry.dispose();
    (solo.material as THREE.Material).dispose();
  });

  test("Finding 3: perform().dispose(), buildCrowd().dispose(), bakeVatActor(), and poseFrames() uncache AnimationMixers", async () => {
    const { root: rig, headMesh } = makeRocketboxRig("MixerActor", false);
    const posCount = headMesh.geometry.getAttribute("position").count;
    headMesh.name = "HeadMesh";
    headMesh.geometry.morphTargetsRelative = true;
    headMesh.geometry.morphAttributes.position = [
      new THREE.BufferAttribute(new Float32Array(posCount * 3).fill(0.01), 3),
    ];
    headMesh.morphTargetDictionary = { smile: 0 };
    headMesh.morphTargetInfluences = [0];

    const clip = new THREE.AnimationClip("Smile", 1, [
      new THREE.QuaternionKeyframeTrack("mixamorigHips.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
      new THREE.NumberKeyframeTrack("HeadMesh.morphTargetInfluences[0]", [0, 1], [0, 1]),
    ]);

    const uncacheRoots: THREE.Object3D[] = [];
    const origUncache = THREE.AnimationMixer.prototype.uncacheRoot;
    const uncacheSpy = spyOn(THREE.AnimationMixer.prototype, "uncacheRoot").mockImplementation(
      function (this: THREE.AnimationMixer, r: THREE.Object3D) {
        uncacheRoots.push(r);
        return origUncache.call(this, r);
      },
    );
    const stopSpy = spyOn(THREE.AnimationMixer.prototype, "stopAllAction");

    const act = perform(rig, { smile: { motion: clip } }, [{ t: 0, at: [0, 0], act: "smile" }]);
    const beforeAct = uncacheRoots.length;
    act.dispose();
    act.dispose();
    expect(uncacheRoots.length).toBe(beforeAct + 1);
    expect(uncacheRoots.at(-1)).toBe(rig);
    expect(stopSpy.mock.calls.length).toBeGreaterThanOrEqual(1);

    const beforeVat = uncacheRoots.length;
    const baked = bakeVatActor(rig, { smile: clip }, { framesPerAct: 2 });
    expect(uncacheRoots.slice(beforeVat)).toContain(rig);
    baked.geometry.dispose();
    baked.poses.dispose();

    const beforeCrowd = uncacheRoots.length;
    const scaleClip = new THREE.AnimationClip("smile", 1, [
      new THREE.QuaternionKeyframeTrack("mixamorigHips.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
      new THREE.VectorKeyframeTrack("mixamorigHead.scale", [0, 1], [1, 1, 1, 1.05, 1.05, 1.05]),
    ]);
    const crowd = await buildCrowd(
      {
        gaits: [{ file: "unused.glb", act: "smile", stride: 1 }],
        lasts: 1,
        areas: [{ tries: 2, x0: -1, x1: 1, z0: -1, z1: 1, headings: [0] }],
        paces: [1],
      },
      async () => makeRocketboxRig("CrowdActor", false).root,
      { smile: { motion: scaleClip } },
    );
    crowd.dispose();
    expect(uncacheRoots.length).toBeGreaterThan(beforeCrowd);

    const beforeFail = uncacheRoots.length;
    expect(() =>
      perform(rig, { smile: { motion: clip } }, [{ t: 0, at: [0, 0], act: "smile" }], {
        groundAt: () => {
          throw new Error("groundAt boom");
        },
      }),
    ).toThrow(/groundAt boom/);
    expect(uncacheRoots.slice(beforeFail)).toContain(rig);

    const beforePose = uncacheRoots.length;
    expect(poseFrames(rig, clip, 3).length).toBe(3);
    expect(uncacheRoots.slice(beforePose)).toContain(rig);

    uncacheSpy.mockRestore();
    stopSpy.mockRestore();
    disposePersonClone(rig);
  });

  test("Finding 4: partial-failure rollbacks across portraits, canine/lion, characters, strand-hair, crowd, and foot-shadow", async () => {
    const pmremDispose = spyOn(THREE.PMREMGenerator.prototype, "dispose");
    const pmremFromScene = spyOn(THREE.PMREMGenerator.prototype, "fromScene").mockImplementation(() => {
      throw new Error("pmrem boom");
    });
    const roomDispose = spyOn(RoomEnvironment.prototype, "dispose");
    const portTracker = spyBaseDispose();
    let renderCalls = 0;
    const fakeRenderer = {
      shadowMap: { enabled: false },
      getRenderTarget: () => null,
      setRenderTarget() {},
      clear() {},
      render() {
        renderCalls++;
        if (renderCalls === 2) throw new Error("copy quad render boom");
      },
    } as unknown as THREE.WebGLRenderer;
    expect(() =>
      capturePortrait(fakeRenderer, [{ person: new THREE.Group() }], { useRoomEnvironment: true }),
    ).toThrow(/copy quad render boom/);
    expect([pmremDispose.mock.calls.length, roomDispose.mock.calls.length]).toEqual([1, 1]);
    expect(portTracker.geos.some((g) => g instanceof THREE.PlaneGeometry)).toBe(true);
    expect(portTracker.mats.some((m) => m instanceof THREE.MeshBasicMaterial)).toBe(true);
    pmremDispose.mockRestore();
    pmremFromScene.mockRestore();
    roomDispose.mockRestore();
    portTracker.restore();

    const wolfModel = makeCanineRig("wolf");
    const wolfBody = wolfModel.getObjectsByProperty("isSkinnedMesh", true)[0] as THREE.SkinnedMesh;
    const wolfOrigGeo = wolfBody.geometry;
    const wolfOrigMat = wolfBody.material as THREE.Material;
    const wolfOrigSkel = wolfBody.skeleton;
    const wolfGeoState = trackDispose(wolfOrigGeo);
    const wolfMatState = trackDispose(wolfOrigMat);
    const wolfSkelDispose = spyOn(wolfOrigSkel, "dispose");
    wolfModel.getObjectByName("head")!.name = "missing_head";
    const canineTracker = spyBaseDispose();
    await expect(
      castCanine("WolfRollback", "wolf", { count: 16, loadModel: async () => wolfModel, createCanvas: () => null }),
    ).rejects.toThrow();
    expect(wolfBody.material).toBe(wolfOrigMat);
    expect([wolfGeoState.count, wolfMatState.count, wolfSkelDispose.mock.calls.length]).toEqual([0, 0, 0]);
    expect(canineTracker.mats.some((m) => m !== wolfOrigMat && m.name === "wolf_body")).toBe(true);
    canineTracker.restore();
    wolfSkelDispose.mockRestore();
    wolfOrigGeo.dispose();
    wolfOrigMat.dispose();
    wolfOrigSkel.dispose();

    const rootSharedWolf = makeCanineRig("wolf");
    rootSharedWolf.userData = { shared: true };
    const rwBody = rootSharedWolf.getObjectsByProperty("isSkinnedMesh", true)[0] as THREE.SkinnedMesh;
    const rwOrigMat = rwBody.material as THREE.Material;
    const rwStates = [rwBody.geometry, rwOrigMat].map(trackDispose);
    const rootWolf = await castCanine("WolfRootShared", "wolf", {
      count: 16,
      loadModel: async () => rootSharedWolf,
      createCanvas: () => null,
    });
    const rwClonedState = trackDispose(rootWolf.body.material as THREE.Material);
    rootWolf.dispose();
    expect([...rwStates.map((s) => s.count), rwClonedState.count]).toEqual([0, 0, 1]);
    rwBody.geometry.dispose();
    rwOrigMat.dispose();

    const rootSharedLion = makeMockLion();
    rootSharedLion.userData = { cached: true };
    const lionOrigStates: { count: number }[] = [];
    rootSharedLion.traverse((o) => {
      if (!(o instanceof THREE.SkinnedMesh)) return;
      lionOrigStates.push(trackDispose(o.geometry), trackDispose(o.material as THREE.Material));
    });
    const lionTex = makeSolidTex(180, 140, 100);
    const rootLion = await castLion("LionRootCached", {
      mane: 16,
      nape: 16,
      body: 16,
      face: 16,
      loadModel: async () => rootSharedLion,
      loadTexture: async () => lionTex,
    });
    rootLion.dispose();
    expect(lionOrigStates.every((s) => s.count === 0)).toBe(true);
    lionTex.dispose();

    const sourceWolf = await castCanine("WolfSource", "wolf", {
      count: 16,
      loadModel: async () => makeCanineRig("wolf"),
      createCanvas: () => null,
    });
    let ownershipFinalized = 0;
    attachCloneOwnership(sourceWolf.model, () => {
      ownershipFinalized++;
    });
    const likeStates = [sourceWolf.body.geometry, sourceWolf.body.material as THREE.Material].map(trackDispose);
    const origHeadName = sourceWolf.bone("head").name;
    sourceWolf.bone("head").name = "broken_head_for_twin";
    const twinTracker = spyBaseDispose();
    expect(() => twinCanine("WolfTwinFail", sourceWolf, 0.5, "#cccccc")).toThrow();
    sourceWolf.bone("head").name = origHeadName;
    expect(likeStates.map((s) => s.count)).toEqual([0, 0]);
    expect(twinTracker.mats.some((m) => m !== sourceWolf.body.material)).toBe(true);
    expect(ownershipFinalized).toBe(0);
    twinTracker.restore();
    sourceWolf.dispose();
    expect(ownershipFinalized).toBe(1);

    const badRig = makeRocketboxRig("HideActorFail", false).root;
    const hideTracker = spyBaseDispose();
    const origSetAttr = THREE.BufferGeometry.prototype.setAttribute;
    const hideAttrSpy = spyOn(THREE.BufferGeometry.prototype, "setAttribute").mockImplementation(
      function (this: THREE.BufferGeometry, name: string, attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) {
        if (name === "aRoot") throw new Error("hide fur failure");
        return origSetAttr.call(this, name, attr);
      },
    );
    expect(() =>
      hideCoatFur({ color: "#6b5038", seed: 1, from: 0.4, to: 1.4, wide: 0.3, count: 16 })(badRig),
    ).toThrow(/hide fur failure/);
    hideAttrSpy.mockRestore();
    expect(hideTracker.geos.length).toBeGreaterThanOrEqual(1);
    hideTracker.restore();
    disposePersonClone(badRig);

    const { root: hairRig, headMesh: hairHead } = makeRocketboxRig("StrandActor", false);
    const headMetric = metricSkin(hairHead, hairRig);
    const strandTracker = spyBaseDispose();
    let instancedCreated = 0;
    const setAttrSpy = spyOn(THREE.BufferGeometry.prototype, "setAttribute").mockImplementation(
      function (this: THREE.BufferGeometry, name: string, attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) {
        if (name === "aRoot" && ++instancedCreated === 2) throw new Error("beard coat failure");
        return origSetAttr.call(this, name, attr);
      },
    );
    expect(() =>
      growStrandHair(
        headMetric,
        { color: "#221810", seed: 3, scalp: { count: 16, cut: fadeCut }, beard: { count: 16, cheek: 0.01, chin: 0.02 } },
        hairRig,
      ),
    ).toThrow(/beard coat failure/);
    setAttrSpy.mockRestore();
    strandTracker.restore();
    expect(hairRig.getObjectByName("Hair")).toBeUndefined();
    expect(strandTracker.geos.length).toBeGreaterThanOrEqual(1);
    headMetric.dispose();
    disposePersonClone(hairRig);

    const { root: vatRig } = makeRocketboxRig("VatFailActor", false);
    const vatTracker = spyBaseDispose();
    expect(() =>
      bakeVatActor(vatRig, {
        broken: { motion: { source: new THREE.Group(), clips: [], rig: "mixamo" }, clip: "nonexistent" },
      }),
    ).toThrow();
    vatTracker.restore();
    expect(vatTracker.geos.length).toBeGreaterThanOrEqual(1);
    disposePersonClone(vatRig);

    const footRig = new THREE.Group();
    makeBone("mixamorigLeftFoot", [0.1, 0.08, 0], footRig);
    makeBone("mixamorigLeftToeBase", [0.1, 0.02, 0.12], footRig);
    const shadowParent = new THREE.Group();
    const footTracker = spyBaseDispose();
    expect(() => footShadows(footRig, shadowParent)).toThrow(/no Right foot bones/);
    footTracker.restore();
    expect(shadowParent.children.length).toBe(0);
    expect(footTracker.geos.some((g) => g instanceof THREE.PlaneGeometry)).toBe(true);
    expect(footTracker.mats.some((m) => m instanceof THREE.MeshBasicMaterial)).toBe(true);
  });
});
