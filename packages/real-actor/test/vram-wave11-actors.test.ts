import { describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { castCanine } from "../src/canine";
import { castHerd } from "../src/kudu";
import { castLion } from "../src/lion";
import {
  clearSharedPersonTextures,
  disposePersonClone,
  hasSharedPersonTextureSource,
  isSharedGeometry,
  isSharedMaterial,
  loadPerson,
  markSharedCacheAssets,
  splitStaticMorphMesh,
} from "../src/person";
import {
  applyRealisticSkin,
  isPersistentTexture,
  isSharedTextureSource,
  markOwnedCanvasTexture,
} from "../src/skin";
import { swapHead } from "../src/wardrobe";
import {
  makeBone,
  makeCanineRig,
  makeMockLion,
  makeRocketboxRig,
  makeSolidTex,
  skinGeo,
  trackDispose,
} from "./vram-wave8-helpers";

type GltfResult = Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
const gltf = (scene: THREE.Object3D): GltfResult =>
  ({ scene, animations: [] }) as unknown as GltfResult;

function makeBitmapTex() {
  const closed = { count: 0 };
  const tex = new THREE.Texture({
    width: 16,
    height: 16,
    close: () => closed.count++,
  } as unknown as ImageBitmap);
  tex.needsUpdate = true;
  return { tex, closed };
}

function spyMaterialDisposes() {
  const disposed: THREE.Material[] = [];
  const orig = THREE.Material.prototype.dispose;
  const spy = spyOn(THREE.Material.prototype, "dispose").mockImplementation(function (
    this: THREE.Material,
  ) {
    disposed.push(this);
    return orig.call(this);
  });
  return { disposed, restore: () => spy.mockRestore() };
}

function makeMockElk(opts: { sharedGeo?: boolean; cachedMat?: boolean } = {}) {
  const root = new THREE.Group();
  const pelvis = makeBone("RigPelvis_02", [0, 1.1, 0], root);
  const neck = makeBone("RigNeck3_021", [0, 0.3, 0.6], pelvis);
  makeBone("RigLEar1_026", [0.1, 0.2, 0.1], neck);
  makeBone("RigREar1_028", [-0.1, 0.2, 0.1], neck);
  makeBone("RigTail1_035", [0, 0.05, -0.5], pelvis);
  const bodyGeo = new THREE.BoxGeometry(0.4, 0.6, 1.0).translate(0, 1.1, 0);
  const antlerGeo = new THREE.BoxGeometry(0.3, 0.4, 0.2).translate(0, 1.8, 0.7);
  if (opts.sharedGeo) {
    bodyGeo.userData = { shared: true };
    antlerGeo.userData = { shared: true };
  }
  const bodyMat = new THREE.MeshPhysicalMaterial({ name: "Body" });
  const antlerMat = new THREE.MeshPhysicalMaterial({ name: "Chifre" });
  if (opts.cachedMat) {
    bodyMat.userData = { cached: true };
    antlerMat.userData = { cached: true };
  }
  root.add(new THREE.Mesh(bodyGeo, bodyMat), new THREE.Mesh(antlerGeo, antlerMat));
  root.animations = [
    new THREE.AnimationClip("Stand_Breathing_01", 1, [
      new THREE.QuaternionKeyframeTrack("RigPelvis_02.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]),
  ];
  return { root, bodyGeo, antlerGeo, bodyMat, antlerMat };
}

function makePartialMorphHeadMesh() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0]), 3),
  );
  geo.setAttribute(
    "normal",
    new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3),
  );
  geo.setAttribute(
    "uv",
    new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 2),
  );
  geo.setIndex([0, 1, 2, 3, 4, 5]);
  geo.morphTargetsRelative = true;
  geo.morphAttributes.position = [
    new THREE.BufferAttribute(
      new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.05, 0, 0, 0.05, 0, 0, 0.05, 0]),
      3,
    ),
  ];
  const mat = new THREE.MeshPhysicalMaterial({ name: "Actor_head" });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "HeadMesh";
  mesh.userData.MhObjectType = "Basemesh";
  mesh.morphTargetDictionary = { smile: 0 };
  mesh.morphTargetInfluences = [0.4];
  const root = new THREE.Group();
  root.add(mesh);
  return { root, mesh, mat };
}

describe("Wave-11 real-actor VRAM ownership, UAF, and partial-failure fixes", () => {
  test("Bug 1a: userData.shared and userData.cached protect external assets across person, canine, and lion", async () => {
    const sharedGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    sharedGeo.userData = { shared: true };
    const cachedGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    cachedGeo.userData = { cached: true };
    const sharedMat = new THREE.MeshStandardMaterial({ name: "ext_shared" });
    sharedMat.userData = { shared: true };
    const cachedMat = new THREE.MeshStandardMaterial({ name: "ext_cached" });
    cachedMat.userData = { cached: true };
    const { tex: sharedTex, closed: sharedTexClosed } = makeBitmapTex();
    sharedTex.userData = { shared: true };
    const { tex: cachedTex, closed: cachedTexClosed } = makeBitmapTex();
    cachedTex.userData = { cached: true };

    expect([
      isSharedGeometry(sharedGeo),
      isSharedGeometry(cachedGeo),
      isSharedMaterial(sharedMat),
      isSharedMaterial(cachedMat),
      isPersistentTexture(sharedTex),
      isPersistentTexture(cachedTex),
    ]).toEqual([true, true, true, true, true, true]);

    const extGroup = new THREE.Group();
    markOwnedCanvasTexture(sharedTex, extGroup);
    sharedMat.map = sharedTex;
    cachedMat.map = cachedTex;
    const ownedGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    const ownedMat = new THREE.MeshStandardMaterial({ name: "owned_mat" });
    extGroup.add(
      new THREE.Mesh(sharedGeo, sharedMat),
      new THREE.Mesh(cachedGeo, cachedMat),
      new THREE.Mesh(ownedGeo, ownedMat),
    );
    const states = [sharedGeo, cachedGeo, sharedMat, cachedMat, sharedTex].map(trackDispose);
    const ownedStates = [ownedGeo, ownedMat].map(trackDispose);

    disposePersonClone(extGroup);
    expect([...states.map((s) => s.count), sharedTexClosed.count, cachedTexClosed.count]).toEqual([
      0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(ownedStates.map((s) => s.count)).toEqual([1, 1]);

    const wolfModel = makeCanineRig("wolf");
    const wolfBody = wolfModel.getObjectsByProperty("isSkinnedMesh", true)[0] as THREE.SkinnedMesh;
    const origWolfGeo = wolfBody.geometry;
    const origWolfMat = wolfBody.material as THREE.MeshStandardMaterial;
    origWolfGeo.userData = { shared: true };
    origWolfMat.userData = { shared: true };
    if (origWolfMat.map) origWolfMat.map.userData = { shared: true };
    const wolfGeoState = trackDispose(origWolfGeo);
    const wolfOrigMatState = trackDispose(origWolfMat);
    const wolfTexState = origWolfMat.map ? trackDispose(origWolfMat.map) : { count: 0 };

    const wolf = await castCanine("WolfExt", "wolf", {
      count: 16,
      loadModel: async () => wolfModel,
      createCanvas: () => null,
    });
    const clonedWolfMat = wolf.body.material as THREE.Material;
    expect(clonedWolfMat).not.toBe(origWolfMat);
    expect(isSharedMaterial(clonedWolfMat)).toBe(false);
    const clonedWolfMatState = trackDispose(clonedWolfMat);
    wolf.dispose();
    expect([wolfGeoState.count, wolfOrigMatState.count, wolfTexState.count]).toEqual([0, 0, 0]);
    expect(clonedWolfMatState.count).toBe(1);

    const failWolfModel = makeCanineRig("wolf");
    const failWolfBody = failWolfModel.getObjectsByProperty("isSkinnedMesh", true)[0] as THREE.SkinnedMesh;
    failWolfBody.geometry.userData = { cached: true };
    const failWolfOrigMat = failWolfBody.material as THREE.Material;
    failWolfOrigMat.userData = { shared: true };
    const failWolfGeoState = trackDispose(failWolfBody.geometry);
    const failWolfOrigMatState = trackDispose(failWolfOrigMat);
    failWolfModel.getObjectByName("head")!.name = "missing_head_trigger";

    const canineMatTracker = spyMaterialDisposes();
    try {
      await expect(
        castCanine("WolfFail", "wolf", {
          count: 16,
          loadModel: async () => failWolfModel,
          createCanvas: () => null,
        }),
      ).rejects.toThrow();
      expect([failWolfGeoState.count, failWolfOrigMatState.count]).toEqual([0, 0]);
      expect(canineMatTracker.disposed.some((m) => m !== failWolfOrigMat && m.name === "wolf_body")).toBe(true);
    } finally {
      canineMatTracker.restore();
    }

    const lionModel = makeMockLion();
    const lionSharedGeos: { count: number }[] = [];
    const lionOrigMatStates: { count: number }[] = [];
    lionModel.traverse((obj) => {
      if (!(obj instanceof THREE.SkinnedMesh)) return;
      obj.geometry.userData = { shared: true };
      lionSharedGeos.push(trackDispose(obj.geometry));
      const m = obj.material as THREE.Material;
      m.userData = { shared: true };
      lionOrigMatStates.push(trackDispose(m));
    });
    const dummyTex = makeSolidTex(180, 140, 100);
    const lion = await castLion("LionExt", {
      mane: 20,
      nape: 20,
      body: 20,
      face: 20,
      loadModel: async () => lionModel,
      loadTexture: async () => dummyTex,
    });
    const lionTracker = spyMaterialDisposes();
    try {
      lion.dispose();
      expect(lionSharedGeos.every((s) => s.count === 0)).toBe(true);
      expect(lionOrigMatStates.every((s) => s.count === 0)).toBe(true);
      expect(lionTracker.disposed.filter((m) => m.name.startsWith("male_lion_")).length).toBe(3);
    } finally {
      lionTracker.restore();
    }

    const failLionModel = makeMockLion();
    const failLionOrigMats = new Map<THREE.SkinnedMesh, THREE.Material>();
    const failLionGeoStates: { count: number }[] = [];
    failLionModel.traverse((obj) => {
      if (!(obj instanceof THREE.SkinnedMesh)) return;
      obj.geometry.userData = { shared: true };
      failLionGeoStates.push(trackDispose(obj.geometry));
      const m = obj.material as THREE.Material;
      m.userData = { shared: true };
      failLionOrigMats.set(obj, m);
    });
    failLionModel.getObjectByName("muzzle_snarl")!.name = "missing_muzzle_trigger";

    const failLionTracker = spyMaterialDisposes();
    try {
      await expect(
        castLion("LionFail", {
          mane: 20,
          nape: 20,
          body: 20,
          face: 20,
          loadModel: async () => failLionModel,
          loadTexture: async () => dummyTex,
        }),
      ).rejects.toThrow(/muzzle_snarl/);
      expect(failLionGeoStates.every((s) => s.count === 0)).toBe(true);
      const origSet = new Set(failLionOrigMats.values());
      const clonedDisposed = failLionTracker.disposed.filter(
        (m) =>
          (m.name === "male_lion_head" || m.name === "male_lion_body" || m.name === "male_lion_eye") &&
          !origSet.has(m),
      );
      expect(clonedDisposed.length).toBe(3);
      for (const [mesh, orig] of failLionOrigMats.entries()) {
        expect(mesh.material).toBe(orig);
        expect(failLionTracker.disposed.includes(orig)).toBe(false);
      }
    } finally {
      failLionTracker.restore();
      dummyTex.dispose();
    }
  });

  test("Bug 1b: castHerd custom loadModel prevents sibling UAF, disposes on last sibling/rollback, and spares userData.shared", async () => {
    const elk = makeMockElk();
    let positionAttrPresentOnDispose = false;
    const bodyGeoState = { count: 0 };
    elk.bodyGeo.addEventListener("dispose", () => {
      bodyGeoState.count++;
      positionAttrPresentOnDispose = Boolean(elk.bodyGeo.getAttribute("position"));
    });
    const antlerGeoState = trackDispose(elk.antlerGeo);
    const origBodyMatState = trackDispose(elk.bodyMat);

    const herd = await castHerd(3, [0], { loadModel: async () => elk.root });
    expect(herd.length).toBe(3);
    herd[0]!.dispose();
    expect([bodyGeoState.count, antlerGeoState.count, origBodyMatState.count]).toEqual([0, 0, 0]);
    herd[1]!.dispose();
    expect([bodyGeoState.count, antlerGeoState.count, origBodyMatState.count]).toEqual([0, 0, 0]);
    herd[2]!.dispose();
    expect([bodyGeoState.count, antlerGeoState.count, origBodyMatState.count]).toEqual([1, 1, 1]);
    expect(positionAttrPresentOnDispose).toBe(true);

    const rbElk = makeMockElk();
    const rbStates = [rbElk.bodyGeo, rbElk.antlerGeo, rbElk.bodyMat].map(trackDispose);
    let cloneCalls = 0;
    const origMatClone = THREE.Material.prototype.clone;
    const cloneSpy = spyOn(THREE.Material.prototype, "clone").mockImplementation(function (
      this: THREE.Material,
    ) {
      cloneCalls++;
      if (cloneCalls === 3) throw new Error("simulated mid-herd clone error");
      return origMatClone.call(this);
    });
    try {
      await expect(
        castHerd(2, [0], { loadModel: async () => rbElk.root }),
      ).rejects.toThrow(/simulated mid-herd clone error/);
      expect(rbStates.map((s) => s.count)).toEqual([1, 1, 1]);
    } finally {
      cloneSpy.mockRestore();
    }

    const sharedElk = makeMockElk({ sharedGeo: true, cachedMat: true });
    const extStates = [sharedElk.bodyGeo, sharedElk.antlerGeo, sharedElk.bodyMat, sharedElk.antlerMat].map(
      trackDispose,
    );
    const matTracker = spyMaterialDisposes();
    try {
      const extHerd = await castHerd(2, [0], { loadModel: async () => sharedElk.root });
      extHerd[0]!.dispose();
      extHerd[1]!.dispose();
      expect(extStates.map((s) => s.count)).toEqual([0, 0, 0, 0]);
      expect(
        matTracker.disposed.filter(
          (m) => m !== sharedElk.bodyMat && m !== sharedElk.antlerMat && m.name === "Body",
        ).length,
      ).toBe(2);
    } finally {
      matTracker.restore();
    }

    const rootSharedElk = makeMockElk();
    rootSharedElk.root.userData = { shared: true };
    const rootStates = [
      rootSharedElk.bodyGeo,
      rootSharedElk.antlerGeo,
      rootSharedElk.bodyMat,
      rootSharedElk.antlerMat,
    ].map(trackDispose);
    const rootHerd = await castHerd(2, [0], { loadModel: async () => rootSharedElk.root });
    rootHerd[0]!.dispose();
    rootHerd[1]!.dispose();
    expect(rootStates.map((s) => s.count)).toEqual([0, 0, 0, 0]);
  });

  test("Bug 2: loadPerson disposes GLB resources, closes ImageBitmaps, and rolls back sharedTextureSources on dressPerson failure", async () => {
    const url = "http://localhost/w11-loadperson-fail.glb";
    clearSharedPersonTextures(url);

    const makeRigWithBitmaps = (prefix: string) => {
      const rig = makeRocketboxRig(prefix, false);
      const body = makeBitmapTex();
      const head = makeBitmapTex();
      (rig.bodyMesh.material as THREE.MeshPhysicalMaterial).map = body.tex;
      rig.headMat.map = head.tex;
      rig.headMat.specularIntensityMap = null;
      return { rig, body, head };
    };

    const fail1 = makeRigWithBitmaps("W11Fail1");
    const fail1States = [
      fail1.rig.bodyMesh.geometry,
      fail1.rig.headMesh.geometry,
      fail1.body.tex,
      fail1.head.tex,
      fail1.rig.bodyMesh.material as THREE.Material,
      fail1.rig.headMat,
    ].map(trackDispose);

    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockResolvedValueOnce(gltf(fail1.rig.root));
    try {
      await expect(
        loadPerson(url, { dye: { W11Fail1_head: "#ff0000", MissingDye: "#00ff00" } }),
      ).rejects.toThrow(/MissingDye/);

      expect([
        hasSharedPersonTextureSource(fail1.body.tex.source),
        hasSharedPersonTextureSource(fail1.head.tex.source),
        isSharedTextureSource(fail1.body.tex.source),
        isSharedTextureSource(fail1.head.tex.source),
      ]).toEqual([false, false, false, false]);
      expect(clearSharedPersonTextures(url)).toBe(0);
      expect([fail1.body.closed.count, fail1.head.closed.count]).toEqual([1, 1]);
      expect(fail1States.map((s) => s.count)).toEqual([1, 1, 1, 1, 1, 1]);

      const live = makeRigWithBitmaps("W11Live");
      const fail2 = makeRigWithBitmaps("W11Live");
      const fail2GeoState = trackDispose(fail2.rig.bodyMesh.geometry);
      loadSpy.mockResolvedValueOnce(gltf(live.rig.root)).mockResolvedValueOnce(gltf(fail2.rig.root));

      const livePerson = await loadPerson(url, { realism: false, leanFace: false, eagerMorphs: true });
      try {
        await expect(loadPerson(url, { hair: "#222222", realism: false })).rejects.toThrow(/hair cannot be used/);
        expect(hasSharedPersonTextureSource(live.body.tex.source)).toBe(true);
        expect(isSharedTextureSource(live.body.tex.source)).toBe(true);
        expect([live.body.closed.count, live.head.closed.count]).toEqual([0, 0]);
        expect([fail2.body.closed.count, fail2.head.closed.count]).toEqual([1, 1]);
        expect(fail2GeoState.count).toBe(1);
      } finally {
        disposePersonClone(livePerson);
      }
    } finally {
      clearSharedPersonTextures(url);
      loadSpy.mockRestore();
    }
  });

  test("Bug 3: splitStaticMorphMesh registers __morph sibling in isolatedMaterials so handle.dispose restores both meshes", () => {
    const { root, mesh, mat: origMat } = makePartialMorphHeadMesh();
    markSharedCacheAssets(root);

    const skinHandle = applyRealisticSkin(root);
    const clonedMat = mesh.material as THREE.Material;
    expect(clonedMat).not.toBe(origMat);

    expect(splitStaticMorphMesh(root)).toBe(1);
    const sibling = root.getObjectByName("HeadMesh__morph") as THREE.Mesh;
    expect(sibling).toBeDefined();
    expect(sibling.material).toBe(clonedMat);

    const origMatState = trackDispose(origMat);
    const clonedMatState = trackDispose(clonedMat);
    skinHandle.dispose();
    expect([clonedMatState.count, origMatState.count]).toEqual([1, 0]);
    expect(mesh.material).toBe(origMat);
    expect(sibling.material).toBe(origMat);
  });

  test("Bug 4: swapHead isolates customDepthMaterial and customDistanceMaterial and rolls them back on mid-loop failure", () => {
    const bodyRig = makeRocketboxRig("W11SwapBody", false);
    const donorRig = makeRocketboxRig("W11SwapDonor", false);
    const donorDepth = new THREE.MeshDepthMaterial();
    const donorDist = new THREE.MeshDistanceMaterial();
    donorRig.headMesh.customDepthMaterial = donorDepth;
    donorRig.headMesh.customDistanceMaterial = donorDist;
    const donorStates = [donorDepth, donorDist].map(trackDispose);

    const [swapped] = swapHead(bodyRig.root, donorRig.root, { headPattern: /_head$/ });
    expect(swapped!.customDepthMaterial).toBeDefined();
    expect(swapped!.customDepthMaterial).not.toBe(donorDepth);
    expect(swapped!.customDistanceMaterial).toBeDefined();
    expect(swapped!.customDistanceMaterial).not.toBe(donorDist);
    const clonedStates = [swapped!.customDepthMaterial!, swapped!.customDistanceMaterial!].map(trackDispose);

    disposePersonClone(donorRig.root);
    expect(donorStates.map((s) => s.count)).toEqual([1, 1]);
    expect(clonedStates.map((s) => s.count)).toEqual([0, 0]);

    disposePersonClone(bodyRig.root);
    expect(clonedStates.map((s) => s.count)).toEqual([1, 1]);

    const rbBody = makeRocketboxRig("W11RbBody", false);
    const rbDonor = makeRocketboxRig("W11RbDonor", false);
    const rbDepth = new THREE.MeshDepthMaterial();
    const rbDist = new THREE.MeshDistanceMaterial();
    rbDonor.headMesh.customDepthMaterial = rbDepth;
    rbDonor.headMesh.customDistanceMaterial = rbDist;
    const rbStates = [rbDepth, rbDist].map(trackDispose);

    const boomMesh = new THREE.SkinnedMesh(
      skinGeo(new THREE.BoxGeometry(0.1, 0.1, 0.1), 0),
      new THREE.MeshPhysicalMaterial({ name: "W11RbDonor_head" }),
    );
    boomMesh.bind(rbDonor.headMesh.skeleton);
    boomMesh.clone = () => {
      throw new Error("simulated custom-depth rollback error");
    };
    rbDonor.root.add(boomMesh);

    const matTracker = spyMaterialDisposes();
    try {
      expect(() => swapHead(rbBody.root, rbDonor.root, { headPattern: /_head$/ })).toThrow(
        /simulated custom-depth rollback error/,
      );
      expect(rbStates.map((s) => s.count)).toEqual([0, 0]);
      expect(matTracker.disposed.some((m) => m instanceof THREE.MeshDepthMaterial && m !== rbDepth)).toBe(true);
      expect(matTracker.disposed.some((m) => m instanceof THREE.MeshDistanceMaterial && m !== rbDist)).toBe(true);
    } finally {
      matTracker.restore();
      disposePersonClone(rbBody.root);
      disposePersonClone(rbDonor.root);
    }
  });
});
