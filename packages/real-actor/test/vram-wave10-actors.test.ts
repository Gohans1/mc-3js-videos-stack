import { describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { castCanine } from "../src/canine";
import { castHuman, type PersonSpec } from "../src/characters";
import { buildCrowd } from "../src/crowd";
import { applyRealisticEyes, disposeRealisticEyesHandle, getRealisticEyesHandle, hasEyeMaterialRecord } from "../src/eyes";
import { castPerson, releaseGltfAssets, releasePeople } from "../src/perform";
import {
  cloneGeometryIsolatingUnshared, disposePersonClone, ensureFaceMorphs, isSharedMaterial,
  makeShallowGeometry, markSharedCacheAssets, markSharedGeometry, parkLazyMorphs,
  peekLazyMorphGeometry, registerLazyMorphFactory, registerLazyMorphOverlay,
} from "../src/person";
import { markOwnedCanvasTexture } from "../src/skin";
import { fadeCut } from "../src/strand-hair";
import { swapHead } from "../src/wardrobe";
import { makeBone, makeCanineRig, makeFakeCanvas, makeRocketboxRig, makeSolidTex, skinGeo, trackDispose } from "./vram-wave8-helpers";

type GltfResult = Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
const gltf = (scene: THREE.Object3D): GltfResult => ({ scene, animations: [] }) as unknown as GltfResult;

function makeBitmapBackedTex() {
  const closed = { count: 0 };
  const tex = new THREE.Texture({ width: 16, height: 16, close: () => closed.count++ } as unknown as ImageBitmap);
  tex.needsUpdate = true;
  return { tex, closed };
}

function withFakeOffscreenCanvas<T>(fn: () => Promise<T>): Promise<T> {
  const g = globalThis as unknown as { OffscreenCanvas?: unknown; document?: unknown };
  const [prevOffscreen, prevDocument] = [g.OffscreenCanvas, g.document];
  g.OffscreenCanvas = class {
    constructor(public width: number, public height: number) {}
    getContext() {
      return makeFakeCanvas(this.width, this.height).getContext("2d");
    }
  };
  g.document = { createElement: () => makeFakeCanvas(16, 16) };
  return fn().finally(() => {
    if (prevOffscreen === undefined) delete g.OffscreenCanvas;
    else g.OffscreenCanvas = prevOffscreen;
    if (prevDocument === undefined) delete g.document;
    else g.document = prevDocument;
  });
}

const makeHumanSpec = (overrides: Partial<PersonSpec> = {}): PersonSpec => ({
  body: "http://localhost/w10-human-body.glb",
  wear: () => null,
  hair: { base: "#2c1f17", seed: 7, scalp: { count: 24, cut: fadeCut } },
  ...overrides,
});

describe("Wave-10 actor UAF, lazy morph, swapHead, and partial-failure cleanup fixes", () => {
  test("Bug 1: swapHead and castHuman share donor ownership across in-flight releasePeople + donor dispose", async () => {
    const bodyRig = makeRocketboxRig("W10Body", false);
    const headRig = makeRocketboxRig("W10Head", false);
    const { tex: headTex, closed: headBitmapClosed } = makeBitmapBackedTex();
    headRig.headMat.map = headTex;
    const headGeoState = trackDispose(headRig.headMesh.geometry);
    const headTexState = trackDispose(headTex);
    const bodyUrl = "http://localhost/w10-swap-body.glb";
    const headUrl = "http://localhost/w10-swap-head.glb";
    let resolveHead!: (v: GltfResult) => void;

    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation((url) =>
      url === bodyUrl ? Promise.resolve(gltf(bodyRig.root)) : new Promise((r) => (resolveHead = r)),
    );

    try {
      const body = await castPerson(bodyUrl, { realism: false, eagerMorphs: true, leanFace: false });
      const donorPromise = castPerson(headUrl, { realism: false, eagerMorphs: true, leanFace: false });
      releasePeople(headUrl);
      resolveHead(gltf(headRig.root));
      const donor = await donorPromise;

      swapHead(body, donor, { headPattern: /_head$/ });
      disposePersonClone(donor);
      expect([headGeoState.count, headTexState.count, headBitmapClosed.count]).toEqual([0, 0, 0]);

      disposePersonClone(body);
      expect([headGeoState.count, headTexState.count, headBitmapClosed.count]).toEqual([1, 1, 1]);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }

    const castBodyRig = makeRocketboxRig("W10CastBody", false);
    const castHeadRig = makeRocketboxRig("W10CastHead", false);
    const { tex: castHeadTex, closed: castBitmapClosed } = makeBitmapBackedTex();
    castHeadRig.headMat.map = castHeadTex;
    const castHeadGeoState = trackDispose(castHeadRig.headMesh.geometry);
    const castHeadTexState = trackDispose(castHeadTex);
    const castBodyUrl = "http://localhost/w10-casthuman-body.glb";
    const castHeadUrl = "http://localhost/w10-casthuman-head.glb";
    let resolveCastHead!: (v: GltfResult) => void;
    let markHeadStarted!: () => void;
    const headStarted = new Promise<void>((r) => {
      markHeadStarted = r;
    });

    const castSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation((url) =>
      url === castBodyUrl
        ? Promise.resolve(gltf(castBodyRig.root))
        : new Promise((r) => {
            resolveCastHead = r;
            markHeadStarted();
          }),
    );

    await withFakeOffscreenCanvas(async () => {
      try {
        const humanPromise = castHuman(
          "W10Survivor",
          makeHumanSpec({ body: castBodyUrl, head: castHeadUrl }),
        );
        await headStarted;
        releasePeople(castHeadUrl);
        resolveCastHead(gltf(castHeadRig.root));

        const human = await humanPromise;
        expect([castHeadGeoState.count, castHeadTexState.count, castBitmapClosed.count]).toEqual([0, 0, 0]);
        human.dispose();
        expect([castHeadGeoState.count, castHeadTexState.count, castBitmapClosed.count]).toEqual([1, 1, 1]);
      } finally {
        releasePeople();
        castSpy.mockRestore();
      }
    });
  });

  test("Bug 2: markSharedGeometry registers morphAttributes and cloneGeometryIsolatingUnshared stays lazy", () => {
    const sharedFull = new THREE.BoxGeometry(0.2, 0.2, 0.2);
    sharedFull.morphTargetsRelative = true;
    const vCount = sharedFull.getAttribute("position").count;
    const sharedMorphPos = new THREE.BufferAttribute(new Float32Array(vCount * 3).fill(0.01), 3);
    const sharedMorphNorm = new THREE.BufferAttribute(new Float32Array(vCount * 3).fill(0.02), 3);
    sharedFull.morphAttributes.position = [sharedMorphPos];
    sharedFull.morphAttributes.normal = [sharedMorphNorm];
    markSharedGeometry(sharedFull);

    const unsharedOverlay = makeShallowGeometry(sharedFull, true);
    const customMorphPos = new THREE.BufferAttribute(new Float32Array(vCount * 3).fill(0.05), 3);
    unsharedOverlay.morphAttributes.position = [sharedMorphPos, customMorphPos];

    const eagerClone = cloneGeometryIsolatingUnshared(unsharedOverlay);
    expect(eagerClone.morphAttributes.position?.[0]).toBe(sharedMorphPos);
    expect(eagerClone.morphAttributes.normal?.[0]).toBe(sharedMorphNorm);
    expect(eagerClone.morphAttributes.position?.[1]).not.toBe(customMorphPos);
    expect(Array.from(eagerClone.morphAttributes.position![1]!.array)).toEqual(
      Array.from(customMorphPos.array),
    );

    const lazyRoot = new THREE.Group();
    const parkedMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.2, 0.2),
      new THREE.MeshStandardMaterial({ name: "LazyHead" }),
    );
    const lazyVCount = parkedMesh.geometry.getAttribute("position").count;
    const cachedLazyAttr = new THREE.BufferAttribute(new Float32Array(lazyVCount * 3).fill(0.03), 3);
    parkedMesh.geometry.morphTargetsRelative = true;
    parkedMesh.geometry.morphAttributes.position = [cachedLazyAttr];
    parkedMesh.morphTargetDictionary = { smile: 0 };
    parkedMesh.morphTargetInfluences = [0];
    lazyRoot.add(parkedMesh);
    parkLazyMorphs(lazyRoot);
    markSharedCacheAssets(lazyRoot);

    const overlayMorphFree = makeShallowGeometry(parkedMesh.geometry, false);
    registerLazyMorphOverlay(overlayMorphFree, parkedMesh.geometry, { smile: 0 });

    let factoryCalls = 0;
    const customLazyGeo = new THREE.BoxGeometry(0.2, 0.2, 0.2);
    const customLazyAttr = new THREE.BufferAttribute(
      new Float32Array(customLazyGeo.getAttribute("position").count * 3).fill(0.04),
      3,
    );
    registerLazyMorphFactory(customLazyGeo, { grin: 0 }, () => {
      factoryCalls++;
      const full = makeShallowGeometry(customLazyGeo, false);
      full.morphTargetsRelative = true;
      full.morphAttributes.position = [customLazyAttr];
      return full;
    });

    const clonedOverlay = cloneGeometryIsolatingUnshared(overlayMorphFree);
    const clonedCustomLazy = cloneGeometryIsolatingUnshared(customLazyGeo);
    expect(peekLazyMorphGeometry(overlayMorphFree)).toBeNull();
    expect(peekLazyMorphGeometry(clonedOverlay)).toBeNull();
    expect(factoryCalls).toBe(0);
    expect(peekLazyMorphGeometry(clonedCustomLazy)).toBeNull();

    const holder = new THREE.Group();
    const overlayMesh = new THREE.Mesh(clonedOverlay, new THREE.MeshStandardMaterial());
    const customMesh = new THREE.Mesh(clonedCustomLazy, new THREE.MeshStandardMaterial());
    holder.add(overlayMesh, customMesh);

    expect(ensureFaceMorphs(holder)).toBe(2);
    expect(factoryCalls).toBe(1);
    expect(overlayMesh.geometry.morphAttributes.position?.[0]).toBe(cachedLazyAttr);
    expect(customMesh.geometry.morphAttributes.position?.[0]).not.toBe(customLazyAttr);
    expect(Array.from(customMesh.geometry.morphAttributes.position![0]!.array)).toEqual(
      Array.from(customLazyAttr.array),
    );
    disposePersonClone(holder);
    eagerClone.dispose();
  });

  test("Bug 3: swapHead validates donor bones upfront and rolls back cleanly on mid-loop failure", () => {
    const bodyRig = makeRocketboxRig("W10GuardBody", false);
    const donorRig = makeRocketboxRig("W10GuardDonor", false);
    const bodyLeftEye = bodyRig.root.getObjectByName("mixamorigLeftEye")!;
    const origEyePos = bodyLeftEye.position.clone();
    donorRig.root.getObjectByName("mixamorigLeftEye")!.position.set(0.99, 0.88, 0.77);

    const missingBone = makeBone("mixamorigMissingExtra", [0, 0.2, 0], donorRig.root);
    donorRig.root.updateMatrixWorld(true);
    const badSkel = new THREE.Skeleton([missingBone]);
    badSkel.calculateInverses();
    const badHeadMesh = new THREE.SkinnedMesh(
      skinGeo(new THREE.BoxGeometry(0.1, 0.1, 0.1), 0),
      new THREE.MeshPhysicalMaterial({ name: "W10GuardDonor_head" }),
    );
    badHeadMesh.bind(badSkel);
    donorRig.root.add(badHeadMesh);

    const donorTex = makeSolidTex(120, 90, 80);
    markOwnedCanvasTexture(donorTex, donorRig.root);
    donorRig.headMat.map = donorTex;
    const oldHeadParent = bodyRig.headMesh.parent;

    expect(() =>
      swapHead(bodyRig.root, donorRig.root, { headPattern: /_head$/, keepNeck: true }),
    ).toThrow(/has no bone mixamorigMissingExtra/);
    expect(bodyRig.headMesh.parent).toBe(oldHeadParent);
    expect(bodyRig.root.getObjectByName("Neck")).toBeUndefined();
    expect(bodyLeftEye.position.toArray()).toEqual(origEyePos.toArray());

    badHeadMesh.removeFromParent();
    badSkel.dispose();
    badHeadMesh.geometry.dispose();
    (badHeadMesh.material as THREE.Material).dispose();

    const donorEyeMesh = new THREE.SkinnedMesh(
      skinGeo(new THREE.BoxGeometry(0.05, 0.05, 0.05), 0),
      new THREE.MeshStandardMaterial({ name: "W10Donor_eyes" }),
    );
    donorEyeMesh.bind(donorRig.headMesh.skeleton);
    donorRig.root.add(donorEyeMesh);
    applyRealisticEyes(donorRig.root);

    const boomMesh = new THREE.SkinnedMesh(
      skinGeo(new THREE.BoxGeometry(0.1, 0.1, 0.1), 0),
      new THREE.MeshPhysicalMaterial({ name: "W10GuardDonor_head" }),
    );
    boomMesh.bind(donorRig.headMesh.skeleton);
    boomMesh.clone = () => {
      throw new Error("simulated mid-loop clone failure");
    };
    donorRig.root.add(boomMesh);

    const matSpy = spyOn(THREE.Material.prototype, "dispose");
    const geoSpy = spyOn(THREE.BufferGeometry.prototype, "dispose");
    const texSpy = spyOn(THREE.Texture.prototype, "dispose");
    try {
      expect(() =>
        swapHead(bodyRig.root, donorRig.root, { headPattern: /_(head|eyes)$/, keepNeck: true }),
      ).toThrow(/simulated mid-loop clone failure/);
      expect(bodyRig.headMesh.parent).toBe(oldHeadParent);
      expect(bodyRig.root.getObjectByName("Neck")).toBeUndefined();
      expect(bodyLeftEye.position.toArray()).toEqual(origEyePos.toArray());
      expect(geoSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(matSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(texSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    } finally {
      matSpy.mockRestore();
      geoSpy.mockRestore();
      texSpy.mockRestore();
      disposePersonClone(bodyRig.root);
      disposePersonClone(donorRig.root);
    }
  });

  test("Bug 4a: castHuman disposes person, coats, metric skin, and ownership on partial failure", async () => {
    const bodyRig = makeRocketboxRig("W10FailBody", false);
    const { tex: bodyTex, closed: bodyBitmapClosed } = makeBitmapBackedTex();
    bodyRig.bodyMesh.material = new THREE.MeshPhysicalMaterial({
      name: "W10FailBody_body",
      map: bodyTex,
    });
    const bodyGeoState = trackDispose(bodyRig.bodyMesh.geometry);
    const bodyTexState = trackDispose(bodyTex);
    const bodyUrl = "http://localhost/w10-fail-body.glb";
    let resolveBody!: (v: GltfResult) => void;

    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation((url) =>
      url === bodyUrl
        ? new Promise((r) => (resolveBody = r))
        : Promise.reject(new Error("404 head missing")),
    );

    try {
      const p = castHuman(
        "FailOnHead",
        makeHumanSpec({ body: bodyUrl, head: "http://localhost/w10-missing-head.glb" }),
      );
      releasePeople(bodyUrl);
      resolveBody(gltf(bodyRig.root));
      await expect(p).rejects.toThrow(/404 head missing/);
      expect([bodyGeoState.count, bodyTexState.count, bodyBitmapClosed.count]).toEqual([1, 1, 1]);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }

    const bodyRig2 = makeRocketboxRig("W10ClothesFail", false);
    const loadSpy2 = spyOn(GLTFLoader.prototype, "loadAsync").mockResolvedValue(gltf(bodyRig2.root));

    await withFakeOffscreenCanvas(async () => {
      const geoSpy = spyOn(THREE.BufferGeometry.prototype, "dispose");
      try {
        await expect(
          castHuman(
            "FailOnClothes",
            makeHumanSpec({
              body: "http://localhost/w10-clothes-fail.glb",
              clothes: () => {
                throw new Error("clothes boom");
              },
            }),
          ),
        ).rejects.toThrow(/clothes boom/);
        expect(geoSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
      } finally {
        geoSpy.mockRestore();
        releasePeople();
        loadSpy2.mockRestore();
      }
    });
  });

  test("Bug 4b: castCanine disposes coat, eyes, eye textures, wet nose hook, and ownership on partial failure", async () => {
    const wolfModel = makeCanineRig("wolf");
    wolfModel.getObjectByName("head")!.name = "head_missing_for_test";
    const bodyMesh = wolfModel.getObjectsByProperty("isSkinnedMesh", true)[0] as THREE.SkinnedMesh;
    const geoSpy = spyOn(THREE.BufferGeometry.prototype, "dispose");
    const matSpy = spyOn(THREE.Material.prototype, "dispose");
    const texSpy = spyOn(THREE.Texture.prototype, "dispose");

    try {
      await expect(
        castCanine("FailWolf", "wolf", {
          count: 40,
          loadModel: async () => wolfModel,
          createCanvas: (w, h) => makeFakeCanvas(w, h),
        }),
      ).rejects.toThrow();
      expect((bodyMesh.material as THREE.Material).customProgramCacheKey()).not.toContain(
        "ra-canine-wet-nose",
      );
      expect(geoSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(matSpy.mock.calls.length).toBeGreaterThanOrEqual(4);
      expect(texSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    } finally {
      geoSpy.mockRestore();
      matSpy.mockRestore();
      texSpy.mockRestore();
      releaseGltfAssets();
    }

    const evictedModel = makeCanineRig("corgi");
    (evictedModel.getObjectsByProperty("isSkinnedMesh", true)[0] as THREE.SkinnedMesh).removeFromParent();
    const { tex: corgiTex, closed: corgiClosed } = makeBitmapBackedTex();
    const dummyGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    evictedModel.add(new THREE.Mesh(dummyGeo, new THREE.MeshStandardMaterial({ map: corgiTex })));
    const dummyGeoState = trackDispose(dummyGeo);
    const corgiTexState = trackDispose(corgiTex);
    let resolveCorgi!: (v: GltfResult) => void;
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(
      () => new Promise((r) => (resolveCorgi = r)),
    );

    try {
      const p = castCanine("FailCorgi", "corgi", {
        modelUrl: "http://localhost/w10-corgi-no-skinned.glb",
        count: 20,
      });
      releaseGltfAssets();
      resolveCorgi(gltf(evictedModel));
      await expect(p).rejects.toThrow(/has no SkinnedMesh/);
      expect([dummyGeoState.count, corgiTexState.count, corgiClosed.count]).toEqual([1, 1, 1]);
    } finally {
      releaseGltfAssets();
      loadSpy.mockRestore();
    }
  });

  test("Bug 4c: buildCrowd disposes already-loaded gaits, skeletons, and clone ownership when a later gait fails", async () => {
    const gait1Rig = makeRocketboxRig("W10CrowdG1", false);
    const { tex: g1Tex, closed: g1BitmapClosed } = makeBitmapBackedTex();
    gait1Rig.headMat.map = g1Tex;
    const g1GeoState = trackDispose(gait1Rig.headMesh.geometry);
    const g1TexState = trackDispose(g1Tex);
    const gait1Url = "http://localhost/w10-crowd-gait1.glb";
    const gait2Url = "http://localhost/w10-crowd-gait2.glb";
    let resolveG1!: (v: GltfResult) => void;

    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation((url) =>
      url === gait1Url
        ? new Promise((r) => (resolveG1 = r))
        : Promise.reject(new Error("404 gait2 missing")),
    );
    const walkClip = new THREE.AnimationClip("Walk", 1, [
      new THREE.QuaternionKeyframeTrack("mixamorigSpine2.quaternion", [0, 1], [0, 0, 0, 1, 0, 0.05, 0, 0.998]),
    ]);
    const skelSpy = spyOn(THREE.Skeleton.prototype, "dispose");
    try {
      const crowdPromise = buildCrowd(
        {
          gaits: [
            { file: gait1Url, act: "walk", stride: 1.2 },
            { file: gait2Url, act: "walk", stride: 1.2 },
          ],
          lasts: 4,
          areas: [{ tries: 8, x0: -2, x1: 2, z0: -2, z1: 2, headings: [0] }],
          paces: [0.9, 1.1],
        },
        (file) => {
          const p = castPerson(file, { realism: false, leanFace: false });
          if (file === gait1Url) {
            releasePeople(gait1Url);
            resolveG1(gltf(gait1Rig.root));
          }
          return p;
        },
        { walk: { motion: walkClip, speed: 1.2 } },
      );

      await expect(crowdPromise).rejects.toThrow(/404 gait2 missing/);
      expect([g1GeoState.count, g1TexState.count, g1BitmapClosed.count]).toEqual([1, 1, 1]);
      expect(skelSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    } finally {
      skelSpy.mockRestore();
      releasePeople();
      loadSpy.mockRestore();
    }
  });

  test("Bug 5: repeated applyRealisticEyes disposes prior handle and restores shared eye material", () => {
    const root = new THREE.Group();
    const sharedEyeMat = new THREE.MeshStandardMaterial({ name: "m01_eyes" });
    const eyeMesh = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), sharedEyeMat);
    eyeMesh.name = "Eyes";
    root.add(eyeMesh);
    markSharedCacheAssets(root);
    expect(isSharedMaterial(sharedEyeMat)).toBe(true);

    const h1 = applyRealisticEyes(root, { pupilDilation: 0.25 });
    const firstClonedMat = eyeMesh.material as THREE.MeshStandardMaterial;
    const firstDisposeState = trackDispose(firstClonedMat);
    const h2 = applyRealisticEyes(root, { pupilDilation: 0.65 });
    const secondClonedMat = eyeMesh.material as THREE.MeshStandardMaterial;
    expect(firstDisposeState.count).toBe(1);
    expect(secondClonedMat).not.toBe(sharedEyeMat);
    expect(secondClonedMat).not.toBe(firstClonedMat);
    expect(getRealisticEyesHandle(root)).toBe(h2);
    expect([hasEyeMaterialRecord(secondClonedMat), hasEyeMaterialRecord(firstClonedMat)]).toEqual([true, false]);

    const secondDisposeState = trackDispose(secondClonedMat);
    disposeRealisticEyesHandle(root);
    expect(secondDisposeState.count).toBe(1);
    expect(eyeMesh.material).toBe(sharedEyeMat);
    expect(getRealisticEyesHandle(root)).toBeUndefined();
    expect(hasEyeMaterialRecord(secondClonedMat)).toBe(false);
    h1.dispose();
    eyeMesh.geometry.dispose();
    sharedEyeMat.dispose();
  });
});
