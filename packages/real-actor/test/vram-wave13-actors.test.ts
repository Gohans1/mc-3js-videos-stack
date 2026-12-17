import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { CANINE_SPECS, castCanine, growBrush } from "../src/canine";
import { CROCODILE_CLIPS, loadCrocodile } from "../src/crocodile";
import { buildCrowd, createVatCrowd } from "../src/crowd";
import { evictGltfAsset, loadGltfAsset, releaseGltfAssets } from "../src/noise";
import { castPerson, releasePeople } from "../src/perform";
import { disposePersonClone } from "../src/person";
import { createQuadrupedRig } from "../src/quadruped";
import { retargetClip } from "../src/retarget";
import {
  collectBones,
  makeBone,
  makeCanineRig,
  makeRocketboxRig,
  makeSolidTex,
  skinGeo,
  trackDispose,
} from "./vram-wave8-helpers";

type GltfResult = Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
const gltf = (scene: THREE.Object3D): GltfResult => ({ scene, animations: [] }) as unknown as GltfResult;

afterEach(() => {
  mock.restore();
  releasePeople();
  releaseGltfAssets();
});

function spyBaseDispose() {
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const skels: THREE.Skeleton[] = [];
  const origGeo = THREE.BufferGeometry.prototype.dispose;
  const origMat = THREE.Material.prototype.dispose;
  const origSkel = THREE.Skeleton.prototype.dispose;
  const geoSpy = spyOn(THREE.BufferGeometry.prototype, "dispose").mockImplementation(function (this: THREE.BufferGeometry) {
    geos.push(this);
    return origGeo.call(this);
  });
  const matSpy = spyOn(THREE.Material.prototype, "dispose").mockImplementation(function (this: THREE.Material) {
    mats.push(this);
    return origMat.call(this);
  });
  const skelSpy = spyOn(THREE.Skeleton.prototype, "dispose").mockImplementation(function (this: THREE.Skeleton) {
    skels.push(this);
    return origSkel.call(this);
  });
  return { geos, mats, skels, restore: () => { geoSpy.mockRestore(); matSpy.mockRestore(); skelSpy.mockRestore(); } };
}

function makeMockCrocodile(eyelidTracks = 2) {
  const root = new THREE.Group();
  root.name = "MockCroc";
  const sacrum = makeBone("Sacrum", [0, 0.3, 0], root);
  const d1 = makeBone("Dorsal_01", [0, 0, 0.3], sacrum);
  const d2 = makeBone("Dorsal_02", [0, 0, 0.3], d1);
  const d3 = makeBone("Dorsal_03", [0, 0, 0.3], d2);
  const skull = makeBone(
    "Skull",
    [0, 0, 0.25],
    makeBone("Cervical_02", [0, 0, 0.25], makeBone("Cervical_01", [0, 0, 0.25], d3)),
  );
  makeBone("Mandible", [0, -0.05, 0.1], skull);
  makeBone("Eyelid_UpperL", [0.06, 0.04, 0.1], skull);
  makeBone("Eyelid_UpperR", [-0.06, 0.04, 0.1], skull);
  makeBone("Nictitating_MembraneL", [0.06, 0.03, 0.1], skull);
  makeBone("Nictitating_MembraneR", [-0.06, 0.03, 0.1], skull);
  makeBone("RibsL", [0.15, 0, 0], d2);
  makeBone("RibsR", [-0.15, 0, 0], d2);
  for (const side of ["L", "R"] as const) {
    const sx = side === "L" ? 0.2 : -0.2;
    makeBone(`Radius_Ulna${side}`, [0, -0.15, 0], makeBone(`Humerus${side}`, [sx, -0.05, 0], d3));
    makeBone(`Tibia_Fibula${side}`, [0, -0.15, 0], makeBone(`Femur${side}`, [sx, -0.05, 0], sacrum));
  }
  let tail: THREE.Object3D = sacrum;
  for (let i = 1; i <= 10; i++) tail = makeBone(`Caudal_${String(i).padStart(2, "0")}`, [0, 0, -0.2], tail);
  root.updateMatrixWorld(true);
  const skel = new THREE.Skeleton(collectBones(root));
  skel.calculateInverses();
  const bodyGeo = skinGeo(new THREE.BoxGeometry(0.4, 0.2, 1.5), 0);
  const bodyMat = new THREE.MeshStandardMaterial({ name: "Croc_Body", map: makeSolidTex(80, 90, 50) });
  const body = new THREE.SkinnedMesh(bodyGeo, bodyMat);
  body.bind(skel);
  root.add(body);

  const qTrack = (name: string) =>
    new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]);
  const walkTracks: THREE.KeyframeTrack[] = [qTrack("Sacrum")];
  if (eyelidTracks >= 1) walkTracks.push(qTrack("Nictitating_MembraneL"));
  if (eyelidTracks >= 2) walkTracks.push(qTrack("Nictitating_MembraneR"));
  root.animations = [
    new THREE.AnimationClip(CROCODILE_CLIPS.idle, 1, [qTrack("Sacrum")]),
    new THREE.AnimationClip(CROCODILE_CLIPS.walk, 1, walkTracks),
    new THREE.AnimationClip(CROCODILE_CLIPS.swim, 1, [qTrack("Sacrum")]),
    new THREE.AnimationClip(CROCODILE_CLIPS.bask, 1, [qTrack("Sacrum")]),
    new THREE.AnimationClip(CROCODILE_CLIPS.lunge, 1, [qTrack("Sacrum")]),
    new THREE.AnimationClip(CROCODILE_CLIPS.thrash, 1, [qTrack("Sacrum")]),
  ];
  return { root, body, bodyGeo, bodyMat, skel };
}

function makeSimpleRetargetRig(prefix: string) {
  const root = new THREE.Group();
  root.name = prefix;
  const hips = makeBone(`${prefix}Hips`, [0, 1.0, 0], root);
  hips.quaternion.setFromEuler(new THREE.Euler(0.1, 0.2, 0.05));
  const spine = makeBone(`${prefix}Spine`, [0, 0.3, 0], hips);
  spine.quaternion.setFromEuler(new THREE.Euler(-0.05, 0.15, 0.08));
  const head = makeBone(`${prefix}Head`, [0, 0.35, 0], spine);
  head.quaternion.setFromEuler(new THREE.Euler(0.12, -0.07, 0.03));
  root.updateMatrixWorld(true);
  return { root, hips, spine, head };
}

describe("Wave-13 real-actor VRAM fixes", () => {
  test("Finding 1: growBrush validates tail bones before allocating tube and rolls back tail + tube + material on failure", async () => {
    const missingTailModel = makeCanineRig("corgi");
    const missingTailBody = missingTailModel.getObjectsByProperty("isSkinnedMesh", true)[0] as THREE.SkinnedMesh;
    missingTailModel.getObjectByName("tail_04")!.name = "broken_tail_04";
    const missingRig = createQuadrupedRig("MissingTail", missingTailModel, {
      rename: (n) => n.replace(/([a-z])([LR])$/, "$1.$2"),
    });
    const origSetAttr = THREE.BufferGeometry.prototype.setAttribute;
    const allocatedTubes: THREE.BufferGeometry[] = [];
    const attrSpy = spyOn(THREE.BufferGeometry.prototype, "setAttribute").mockImplementation(function (
      this: THREE.BufferGeometry,
      name: string,
      attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
    ) {
      if (this instanceof THREE.TubeGeometry) allocatedTubes.push(this);
      return origSetAttr.call(this, name, attr);
    });
    expect(() => growBrush(missingTailBody, missingRig, CANINE_SPECS.corgi, 19, 8)).toThrow(/tail_04/);
    attrSpy.mockRestore();
    expect(allocatedTubes.length).toBe(0);
    expect(missingTailModel.getObjectByName("Tail")).toBeUndefined();
    missingTailBody.geometry.dispose();
    (missingTailBody.material as THREE.Material).dispose();
    missingTailBody.skeleton.dispose();

    const corgiModel = makeCanineRig("corgi");
    const corgiBody = corgiModel.getObjectsByProperty("isSkinnedMesh", true)[0] as THREE.SkinnedMesh;
    const origGeo = corgiBody.geometry;
    const origMat = corgiBody.material as THREE.Material;
    const origSkel = corgiBody.skeleton;
    const origGeoState = trackDispose(origGeo);
    const origMatState = trackDispose(origMat);
    const tracker = spyBaseDispose();
    let rootAttrs = 0;
    const furFailSpy = spyOn(THREE.BufferGeometry.prototype, "setAttribute").mockImplementation(function (
      this: THREE.BufferGeometry,
      name: string,
      attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
    ) {
      if (name === "aRoot" && ++rootAttrs === 2) throw new Error("tail fur boom");
      return origSetAttr.call(this, name, attr);
    });
    await expect(
      castCanine("CorgiTailFail", "corgi", { count: 16, brushCount: 8, loadModel: async () => corgiModel, createCanvas: () => null }),
    ).rejects.toThrow(/tail fur boom/);
    furFailSpy.mockRestore();
    tracker.restore();
    expect(corgiModel.getObjectByName("Tail")).toBeUndefined();
    expect(corgiBody.material).toBe(origMat);
    expect([origGeoState.count, origMatState.count]).toEqual([0, 0]);
    expect(tracker.geos.some((g) => g instanceof THREE.TubeGeometry)).toBe(true);
    expect(tracker.mats.some((m) => m.name === "Tail")).toBe(true);
    origGeo.dispose();
    origMat.dispose();
    origSkel.dispose();

    const postModel = makeCanineRig("corgi");
    const postBody = postModel.getObjectsByProperty("isSkinnedMesh", true)[0] as THREE.SkinnedMesh;
    const postOrigGeo = postBody.geometry;
    const postOrigMat = postBody.material as THREE.Material;
    const postOrigSkel = postBody.skeleton;
    const postGeoState = trackDispose(postOrigGeo);
    const postMatState = trackDispose(postOrigMat);
    const postTracker = spyBaseDispose();
    const origWeakMapSet = WeakMap.prototype.set;
    const wmSpy = spyOn(WeakMap.prototype, "set").mockImplementation(function (
      this: WeakMap<object, unknown>,
      key: object,
      value: unknown,
    ) {
      if (typeof value === "symbol" && value.description === "canine:CorgiPostBrushFail") {
        throw new Error("post brush boom");
      }
      return origWeakMapSet.call(this, key, value);
    });
    await expect(
      castCanine("CorgiPostBrushFail", "corgi", { count: 16, brushCount: 8, loadModel: async () => postModel, createCanvas: () => null }),
    ).rejects.toThrow(/post brush boom/);
    wmSpy.mockRestore();
    postTracker.restore();
    expect(postModel.getObjectByName("Tail")).toBeUndefined();
    expect(postBody.material).toBe(postOrigMat);
    expect([postGeoState.count, postMatState.count]).toEqual([0, 0]);
    expect(postTracker.geos.some((g) => g instanceof THREE.TubeGeometry)).toBe(true);
    expect(postTracker.mats.some((m) => m.name === "Tail")).toBe(true);
    postOrigGeo.dispose();
    postOrigMat.dispose();
    postOrigSkel.dispose();
  });

  test("Finding 2: loadCrocodile uncaches AnimationMixer root in both dispose() and catch rollback", async () => {
    const uncached: THREE.Object3D[] = [];
    const origUncache = THREE.AnimationMixer.prototype.uncacheRoot;
    const uncacheSpy = spyOn(THREE.AnimationMixer.prototype, "uncacheRoot").mockImplementation(function (
      this: THREE.AnimationMixer,
      r: THREE.Object3D,
    ) {
      uncached.push(r);
      return origUncache.call(this, r);
    });
    const stopSpy = spyOn(THREE.AnimationMixer.prototype, "stopAllAction");

    const okMock = makeMockCrocodile(2);
    const croc = await loadCrocodile({ name: "CrocOk", loadModel: async () => okMock.root });
    const beforeDispose = uncached.length;
    croc.dispose();
    croc.dispose();
    expect(uncached.length).toBe(beforeDispose + 1);
    expect(uncached.at(-1)).toBe(okMock.root);
    expect(stopSpy.mock.calls.length).toBeGreaterThanOrEqual(1);

    const badMock = makeMockCrocodile(1);
    const origMatState = trackDispose(badMock.bodyMat);
    const tracker = spyBaseDispose();
    const beforeFail = uncached.length;
    await expect(
      loadCrocodile({ name: "CrocFail", loadModel: async () => badMock.root }),
    ).rejects.toThrow(/two inner eyelids/);
    tracker.restore();
    uncacheSpy.mockRestore();
    stopSpy.mockRestore();

    expect(uncached.slice(beforeFail)).toContain(badMock.root);
    expect(badMock.body.material).toBe(badMock.bodyMat);
    expect(origMatState.count).toBe(0);
    expect(tracker.mats.some((m) => m !== badMock.bodyMat && m.name === "Croc_Body")).toBe(true);
    badMock.bodyGeo.dispose();
    badMock.bodyMat.dispose();
    badMock.skel.dispose();
  });

  test("Finding 3: retargetClip restores source/target rigs and uncaches mixer when sampling throws", () => {
    const src = makeSimpleRetargetRig("src");
    const dst = makeSimpleRetargetRig("dst");
    const savedSrc = [src.hips, src.spine, src.head].map((b) => ({
      pos: b.position.clone(),
      quat: b.quaternion.clone(),
    }));
    const savedDst = [dst.hips, dst.spine, dst.head].map((b) => ({
      pos: b.position.clone(),
      quat: b.quaternion.clone(),
    }));

    const qStart = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.6, -0.4, 0.3));
    const qEnd = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.5, 0.8, -0.2));
    const clip = new THREE.AnimationClip("ThrowSample", 1, [
      new THREE.VectorKeyframeTrack("srcHips.position", [0, 1], [0, 1.0, 0, 0.4, 1.2, 0.6]),
      new THREE.QuaternionKeyframeTrack(
        "srcHips.quaternion",
        [0, 1],
        [qStart.x, qStart.y, qStart.z, qStart.w, qEnd.x, qEnd.y, qEnd.z, qEnd.w],
      ),
      new THREE.QuaternionKeyframeTrack(
        "srcSpine.quaternion",
        [0, 1],
        [qEnd.x, qEnd.y, qEnd.z, qEnd.w, qStart.x, qStart.y, qStart.z, qStart.w],
      ),
    ]);

    const uncached: THREE.Object3D[] = [];
    const origUncache = THREE.AnimationMixer.prototype.uncacheRoot;
    const uncacheSpy = spyOn(THREE.AnimationMixer.prototype, "uncacheRoot").mockImplementation(function (
      this: THREE.AnimationMixer,
      r: THREE.Object3D,
    ) {
      uncached.push(r);
      return origUncache.call(this, r);
    });
    const stopSpy = spyOn(THREE.AnimationMixer.prototype, "stopAllAction");
    const origSetTime = THREE.AnimationMixer.prototype.setTime;
    let calls = 0;
    const setTimeSpy = spyOn(THREE.AnimationMixer.prototype, "setTime").mockImplementation(function (
      this: THREE.AnimationMixer,
      t: number,
    ) {
      if (++calls === 3) throw new Error("retarget setTime boom");
      return origSetTime.call(this, t);
    });

    expect(() =>
      retargetClip(
        clip,
        src.root,
        dst.root,
        { srcHips: "dstHips", srcSpine: "dstSpine", srcHead: "dstHead" },
        { hips: "srcHips", fps: 10 },
      ),
    ).toThrow(/retarget setTime boom/);

    expect(stopSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(uncached).toContain(src.root);
    setTimeSpy.mockRestore();
    uncacheSpy.mockRestore();
    stopSpy.mockRestore();

    [src.hips, src.spine, src.head].forEach((b, i) => {
      expect(b.position.distanceTo(savedSrc[i]!.pos)).toBeLessThan(1e-6);
      expect(b.quaternion.angleTo(savedSrc[i]!.quat)).toBeLessThan(1e-6);
    });
    [dst.hips, dst.spine, dst.head].forEach((b, i) => {
      expect(b.position.distanceTo(savedDst[i]!.pos)).toBeLessThan(1e-6);
      expect(b.quaternion.angleTo(savedDst[i]!.quat)).toBeLessThan(1e-6);
    });
  });

  test("Finding 4: castPerson disposes partially cloned actor if dedupActorSkeletons throws after clone(variant)", async () => {
    const url = "/models/wave13-cast-person-rollback.glb";
    const rig = makeRocketboxRig("Wave13Person", false);
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockResolvedValue(gltf(rig.root));

    const first = await castPerson(url, { realism: false, leanFace: false, eagerMorphs: true });
    disposePersonClone(first);

    const baseGeoState = trackDispose(rig.bodyMesh.geometry);
    const baseMatState = trackDispose(rig.bodyMesh.material as THREE.Material);
    const tracker = spyBaseDispose();
    const origTraverse = THREE.Object3D.prototype.traverse;
    let cloneTraverses = 0;
    let tripped = false;
    const traverseSpy = spyOn(THREE.Object3D.prototype, "traverse").mockImplementation(function (
      this: THREE.Object3D,
      cb: (obj: THREE.Object3D) => void,
    ) {
      if (!tripped && this !== rig.root && this.name === rig.root.name && ++cloneTraverses === 2) {
        tripped = true;
        throw new Error("dedup boom in castPerson");
      }
      return origTraverse.call(this, cb);
    });

    await expect(
      castPerson(url, { realism: false, leanFace: false, eagerMorphs: true }),
    ).rejects.toThrow(/dedup boom in castPerson/);

    traverseSpy.mockRestore();
    tracker.restore();
    loadSpy.mockRestore();

    expect(tripped).toBe(true);
    expect(tracker.skels.length).toBeGreaterThanOrEqual(1);
    expect([baseGeoState.count, baseMatState.count]).toEqual([0, 0]);

    releasePeople(url);
    expect(baseGeoState.count).toBe(1);
  });

  test("Finding 5: createVatCrowd disposes cloned geometry, materials, and InstancedMesh when stateAt or color throws", () => {
    const bakedGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    const poses = new THREE.DataTexture(new Float32Array(16), 2, 2, THREE.RGBAFormat, THREE.FloatType);
    const baked = { geometry: bakedGeo, poses, actNames: ["idle"], framesPerAct: 2, lasts: { idle: 1 }, vertexCount: 2 };
    const bakedGeoState = trackDispose(bakedGeo);
    const posesState = trackDispose(poses);

    const tracker = spyBaseDispose();
    const meshDisposeSpy = spyOn(THREE.InstancedMesh.prototype, "dispose");
    expect(() =>
      createVatCrowd(baked, [{ x: 0, z: 0, yaw: 0, stateAt() { throw new Error("vat stateAt boom"); } }]),
    ).toThrow(/vat stateAt boom/);
    tracker.restore();
    expect(meshDisposeSpy.mock.calls.length).toBe(1);
    meshDisposeSpy.mockRestore();
    expect(tracker.geos.some((g) => g !== bakedGeo)).toBe(true);
    expect(tracker.mats.some((m) => m instanceof THREE.MeshStandardMaterial)).toBe(true);
    expect(tracker.mats.some((m) => m instanceof THREE.MeshDepthMaterial)).toBe(true);
    expect([bakedGeoState.count, posesState.count]).toEqual([0, 0]);

    const colorTracker = spyBaseDispose();
    const meshDisposeSpy2 = spyOn(THREE.InstancedMesh.prototype, "dispose");
    const origColorSet = THREE.Color.prototype.set;
    const colorSetSpy = spyOn(THREE.Color.prototype, "set").mockImplementation(function (
      this: THREE.Color,
      val: THREE.ColorRepresentation,
    ) {
      if (val === "#ff00ff") throw new Error("vat bad color boom");
      return origColorSet.call(this, val);
    });
    expect(() =>
      createVatCrowd(baked, [{ x: 0, z: 0, yaw: 0, color: "#ff00ff" }]),
    ).toThrow(/vat bad color boom/);
    colorSetSpy.mockRestore();
    colorTracker.restore();
    expect(meshDisposeSpy2.mock.calls.length).toBe(1);
    meshDisposeSpy2.mockRestore();
    expect(colorTracker.geos.some((g) => g !== bakedGeo)).toBe(true);
    expect(colorTracker.mats.some((m) => m instanceof THREE.MeshStandardMaterial)).toBe(true);
    expect(colorTracker.mats.some((m) => m instanceof THREE.MeshDepthMaterial)).toBe(true);
    expect([bakedGeoState.count, posesState.count]).toEqual([0, 0]);

    bakedGeo.dispose();
    poses.dispose();
  });

  test("Finding 6: loadGltfAsset disposes cloned root skeletons and partial materials when cloneAssetMaterials throws", async () => {
    const url = "/models/wave13-gltf-asset-rollback.glb";
    const rig = makeRocketboxRig("Wave13Gltf", false);
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockResolvedValue(gltf(rig.root));

    const warm = await loadGltfAsset(url, "WarmClone");
    disposePersonClone(warm);

    const templateGeoState = trackDispose(rig.bodyMesh.geometry);
    const templateBodyMatState = trackDispose(rig.bodyMesh.material as THREE.Material);
    const templateHeadMatState = trackDispose(rig.headMesh.material as THREE.Material);
    const tracker = spyBaseDispose();
    const origMatClone = THREE.Material.prototype.clone;
    let matClones = 0;
    const matCloneSpy = spyOn(THREE.Material.prototype, "clone").mockImplementation(function (
      this: THREE.Material,
    ) {
      if (++matClones === 2) throw new Error("cloneAssetMaterials boom");
      return origMatClone.call(this);
    });

    await expect(loadGltfAsset(url, "FailClone")).rejects.toThrow(/cloneAssetMaterials boom/);

    matCloneSpy.mockRestore();
    tracker.restore();
    loadSpy.mockRestore();

    expect(tracker.skels.length).toBeGreaterThanOrEqual(1);
    expect(tracker.mats.length).toBeGreaterThanOrEqual(1);
    expect([templateGeoState.count, templateBodyMatState.count, templateHeadMatState.count]).toEqual([
      0, 0, 0,
    ]);

    expect(evictGltfAsset(url)).toBe(true);
    expect(templateGeoState.count).toBe(1);
  });

  test("Finding 7: buildCrowd skips cast(file) when plan.paces is empty so no base actor leaks", async () => {
    const clip = new THREE.AnimationClip("Walk", 1, [
      new THREE.QuaternionKeyframeTrack("mixamorigHips.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]);
    let castCalls = 0;
    const crowd = await buildCrowd(
      {
        gaits: [{ file: "/models/unused-empty-paces.glb", act: "walk", stride: 1.2 }],
        lasts: 2,
        areas: [{ tries: 4, x0: -2, x1: 2, z0: -2, z1: 2, headings: [0] }],
        paces: [],
      },
      async () => {
        castCalls++;
        return makeRocketboxRig("ShouldNeverCast", false).root;
      },
      { walk: { motion: clip } },
    );

    expect(castCalls).toBe(0);
    expect(crowd.walkers.length).toBe(0);
    expect(crowd.copies.children.length).toBe(0);
    crowd.at(0.5);
    crowd.at(null);
    crowd.dispose();
  });
});
