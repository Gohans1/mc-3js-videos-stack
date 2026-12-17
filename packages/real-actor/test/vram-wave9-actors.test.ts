import { describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import {
  applyBossHeadSheen,
  feetOnDeskPhoneCallActs,
} from "../src/beats/feet-on-desk-phone-call";
import { castCanine } from "../src/canine";
import { dullScalp } from "../src/hair";
import {
  castPerson,
  releaseMotionLibraries,
  releasePeople,
} from "../src/perform";
import {
  disposePersonClone,
  dressPerson,
  ensureFaceMorphs,
  isSharedMaterial,
  leanFace,
  markSharedCacheAssets,
  MIXAMO_TO_MIXAMO,
  parkLazyMorphs,
  splitStaticMorphMesh,
  stripAllMorphs,
} from "../src/person";
import { applyRealisticSkin, attachMaterialShaderHook } from "../src/skin";
import { swapHead } from "../src/wardrobe";
import {
  makeBone,
  makeCanineRig,
  makeFakeCanvas,
  makeRocketboxRig,
  makeSolidTex,
  trackDispose,
} from "./vram-wave8-helpers";

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}

function makeBitmapBackedTex() {
  const closed = { count: 0 };
  const bitmap = {
    width: 16,
    height: 16,
    close() {
      closed.count++;
    },
  };
  const tex = new THREE.Texture(bitmap as unknown as ImageBitmap);
  tex.needsUpdate = true;
  return { tex, closed };
}

function makeMinimalMixamoSource(): {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
} {
  const scene = new THREE.Group();
  const hips = makeBone("mixamorigHips", [0, 0.9, 0], scene);
  for (const name of Object.values(MIXAMO_TO_MIXAMO)) {
    if (name !== "mixamorigHips") makeBone(name, [0, 0.05, 0], hips);
  }
  scene.updateMatrixWorld(true);
  const clip = new THREE.AnimationClip("Action", 2, [
    new THREE.QuaternionKeyframeTrack(
      "mixamorigSpine2.quaternion",
      [0, 2],
      [0, 0, 0, 1, 0, 0.1, 0, 0.995],
    ),
    new THREE.QuaternionKeyframeTrack(
      "mixamorigLeftUpLeg.quaternion",
      [0, 2],
      [0, 0, 0, 1, 0, 0, 0, 1],
    ),
  ]);
  return { scene, animations: [clip] };
}

function makeMorphTestMesh(
  mode: "mixedZero" | "partialSplit" | "basic",
): { root: THREE.Group; mesh: THREE.Mesh; geo: THREE.BufferGeometry } {
  const root = new THREE.Group();
  const geo =
    mode === "partialSplit"
      ? new THREE.BoxGeometry(0.4, 0.4, 0.4, 4, 4, 4)
      : new THREE.BoxGeometry(0.4, 0.4, 0.4, 1, 1, 1);
  geo.morphTargetsRelative = true;
  const count = geo.getAttribute("position").count;
  const activeDelta = new Float32Array(count * 3);
  if (mode === "partialSplit") {
    const pos = geo.getAttribute("position");
    for (let i = 0; i < count; i++) {
      if (pos.getY(i) > 0.15) activeDelta[i * 3 + 1] = 0.02;
    }
  } else {
    activeDelta.fill(0.01);
  }
  const zeroDelta = new Float32Array(count * 3);
  geo.morphAttributes.position =
    mode === "mixedZero"
      ? [new THREE.BufferAttribute(activeDelta, 3), new THREE.BufferAttribute(zeroDelta, 3)]
      : [new THREE.BufferAttribute(activeDelta, 3)];
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: "Head" }));
  mesh.name = "FaceMesh";
  mesh.morphTargetDictionary =
    mode === "mixedZero" ? { smile: 0, empty: 1 } : { smile: 0 };
  mesh.morphTargetInfluences = mode === "mixedZero" ? [0, 0] : [0];
  root.add(mesh);
  return { root, mesh, geo };
}

function makeFakeShader(): THREE.WebGLProgramParametersWithUniforms {
  return {
    uniforms: {},
    vertexShader: [
      "#include <common>",
      "#include <beginnormal_vertex>",
      "#include <begin_vertex>",
      "#include <worldpos_vertex>",
    ].join("\n"),
    fragmentShader: [
      "#include <common>",
      "#include <lights_physical_pars_fragment>",
      "#include <color_fragment>",
      "#include <roughnessmap_fragment>",
      "#include <normal_fragment_begin>",
      "#include <normal_fragment_maps>",
      "#include <lights_physical_fragment>",
      "#include <aomap_fragment>",
      "#include <emissivemap_fragment>",
    ].join("\n"),
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
}

describe("Wave-9 actor VRAM, UAF safety, and shader fixes", () => {
  test("Bug 1a: cold in-flight releasePeople keeps concurrent same-look & cross-look actors intact until last clone dispose", async () => {
    const rig = makeRocketboxRig("Wave9Cold", false);
    const { tex: headTex, closed: bitmapClosed } = makeBitmapBackedTex();
    rig.headMat.map = headTex;
    const headGeoState = trackDispose(rig.headMesh.geometry);
    const headTexState = trackDispose(headTex);

    let resolveLoad!: (v: Awaited<ReturnType<GLTFLoader["loadAsync"]>>) => void;
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(
      () =>
        new Promise((r) => {
          resolveLoad = r;
        }),
    );
    try {
      const url = "http://localhost/wave9-cold-inflight.glb";
      const p1 = castPerson(url, { realism: false, leanFace: false, eagerMorphs: true });
      const p2 = castPerson(url, { realism: false, leanFace: false, eagerMorphs: true });
      const p3 = castPerson(url, {
        realism: false,
        leanFace: false,
        eagerMorphs: true,
        dye: { _body: "#223344" },
      });

      releasePeople(url);
      resolveLoad({
        scene: rig.root,
      } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);

      const [a1, a2, a3] = await Promise.all([p1, p2, p3]);
      await flushMicrotasks();

      expect([headGeoState.count, headTexState.count, bitmapClosed.count]).toEqual([0, 0, 0]);

      disposePersonClone(a1);
      disposePersonClone(a1);
      expect([headGeoState.count, headTexState.count, bitmapClosed.count]).toEqual([0, 0, 0]);

      disposePersonClone(a3);
      expect([headGeoState.count, headTexState.count, bitmapClosed.count]).toEqual([0, 0, 0]);

      disposePersonClone(a2);
      expect([headGeoState.count, headTexState.count, bitmapClosed.count]).toEqual([1, 1, 1]);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }
  });

  test("Bug 1b: warm-cache sync releasePeople, post-resolve microtask eviction, and waiter error cleanup", async () => {
    const warmRig = makeRocketboxRig("Wave9Warm", false);
    const warmGeoState = trackDispose(warmRig.headMesh.geometry);
    const warmTexState = trackDispose(warmRig.headMat.map!);

    const microRig = makeRocketboxRig("Wave9Micro", false);
    const microGeoState = trackDispose(microRig.headMesh.geometry);
    const microTexState = trackDispose(microRig.headMat.map!);

    const errRig = makeRocketboxRig("Wave9Err", false);
    const errGeoState = trackDispose(errRig.headMesh.geometry);

    let resolveMicro!: (v: Awaited<ReturnType<GLTFLoader["loadAsync"]>>) => void;
    let resolveErr!: (v: Awaited<ReturnType<GLTFLoader["loadAsync"]>>) => void;
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation((url: string) => {
      if (url.endsWith("warm.glb")) {
        return Promise.resolve({
          scene: warmRig.root,
        } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);
      }
      if (url.endsWith("micro.glb")) {
        return new Promise((r) => {
          resolveMicro = r;
        });
      }
      return new Promise((r) => {
        resolveErr = r;
      });
    });
    try {
      const warmUrl = "http://localhost/wave9-warm.glb";
      const opts = { realism: false, leanFace: false, eagerMorphs: true } as const;
      const seed = await castPerson(warmUrl, opts);
      disposePersonClone(seed);

      const pW1 = castPerson(warmUrl, opts);
      const pW2 = castPerson(warmUrl, opts);
      releasePeople();
      const [w1, w2] = await Promise.all([pW1, pW2]);
      await flushMicrotasks();
      expect([warmGeoState.count, warmTexState.count]).toEqual([0, 0]);
      disposePersonClone(w1);
      expect([warmGeoState.count, warmTexState.count]).toEqual([0, 0]);
      disposePersonClone(w2);
      expect([warmGeoState.count, warmTexState.count]).toEqual([1, 1]);

      const microUrl = "http://localhost/wave9-micro.glb";
      const pM = castPerson(microUrl, opts);
      resolveMicro({
        scene: microRig.root,
      } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);
      queueMicrotask(() => {
        releasePeople();
      });
      const m1 = await pM;
      await flushMicrotasks();
      expect([microGeoState.count, microTexState.count]).toEqual([0, 0]);
      disposePersonClone(m1);
      expect([microGeoState.count, microTexState.count]).toEqual([1, 1]);

      const errUrl = "http://localhost/wave9-err.glb";
      const pErr = castPerson(errUrl, { realism: false, dye: { does_not_exist: "#112233" } });
      releasePeople(errUrl);
      resolveErr({
        scene: errRig.root,
      } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);
      await expect(pErr).rejects.toThrow(/does_not_exist/);
      await flushMicrotasks();
      expect(errGeoState.count).toBe(1);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }
  });

  test("Bug 2: applyBossHeadSheen isolates shared materials + bumps version, and feetOnDeskPhoneCallActs caches motions", async () => {
    const rig = makeRocketboxRig("m008", false);
    const sharedHeadMat = rig.headMat;
    const origVersion = sharedHeadMat.version;
    markSharedCacheAssets(rig.root);

    const updated = applyBossHeadSheen(rig.root);
    expect(updated).toBe(1);
    expect(sharedHeadMat.sheen).toBe(0);
    expect(sharedHeadMat.sheenColorMap).toBeNull();
    expect(sharedHeadMat.version).toBe(origVersion);

    const isolatedMat = rig.headMesh.material as THREE.MeshPhysicalMaterial;
    expect(isolatedMat).not.toBe(sharedHeadMat);
    expect(isSharedMaterial(isolatedMat)).toBe(false);
    expect(isolatedMat.sheen).toBe(0.5);
    expect(isolatedMat.sheenColorMap).toBe(isolatedMat.map);

    const unshared = new THREE.MeshPhysicalMaterial({ name: "m008_head", map: makeSolidTex() });
    const unsharedVersionBefore = unshared.version;
    const unsharedMesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), unshared);
    expect(applyBossHeadSheen(unsharedMesh)).toBe(1);
    expect(unshared.version).toBeGreaterThan(unsharedVersionBefore);

    let loadCalls = 0;
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => {
      loadCalls++;
      return makeMinimalMixamoSource() as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
    });
    try {
      const targetRig = makeMinimalMixamoSource().scene;
      const urls = {
        sit: "http://localhost/wave9-sit.glb",
        talkSeated: "http://localhost/wave9-talk.glb",
      };
      await feetOnDeskPhoneCallActs(targetRig, urls);
      expect(loadCalls).toBe(2);
      await feetOnDeskPhoneCallActs(targetRig, urls);
      expect(loadCalls).toBe(2);
    } finally {
      releaseMotionLibraries();
      loadSpy.mockRestore();
    }
  });

  test("Bug 3: stripAllMorphs, leanFace, splitStaticMorphMesh, dressPerson(mannequin), and swapHead dispose superseded unshared resources", () => {
    const stripCase = makeMorphTestMesh("basic");
    const stripGeoState = trackDispose(stripCase.geo);
    expect(stripAllMorphs(stripCase.root)).toBe(1);
    expect(stripGeoState.count).toBe(1);
    expect(stripCase.mesh.geometry.getAttribute("position")).toBeDefined();

    const parkedStripCase = makeMorphTestMesh("basic");
    parkLazyMorphs(parkedStripCase.root);
    const parkedFreeState = trackDispose(parkedStripCase.mesh.geometry);
    const parkedFullState = trackDispose(parkedStripCase.geo);
    expect(stripAllMorphs(parkedStripCase.root)).toBe(1);
    expect([parkedFreeState.count, parkedFullState.count]).toEqual([1, 1]);

    const leanCase = makeMorphTestMesh("mixedZero");
    const leanGeoState = trackDispose(leanCase.geo);
    expect(leanFace(leanCase.root)).toBe(1);
    expect(leanGeoState.count).toBe(1);
    expect(leanCase.mesh.geometry.morphAttributes.position).toHaveLength(1);

    const splitCase = makeMorphTestMesh("partialSplit");
    const splitGeoState = trackDispose(splitCase.geo);
    expect(splitStaticMorphMesh(splitCase.root)).toBe(1);
    expect(splitGeoState.count).toBe(1);
    expect(splitCase.mesh.geometry.getAttribute("position")).toBeDefined();

    const mPerson = new THREE.Group();
    const unsharedMat = new THREE.MeshStandardMaterial({ name: "m014_body" });
    const sharedMat = new THREE.MeshStandardMaterial({ name: "m014_extra" });
    const mBody = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), unsharedMat);
    const mExtra = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), sharedMat);
    const sharedHolder = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), sharedMat));
    markSharedCacheAssets(sharedHolder);
    mPerson.add(mBody, mExtra);
    const unsharedMatState = trackDispose(unsharedMat);
    const sharedMatState = trackDispose(sharedMat);
    dressPerson(mPerson, { mannequin: true });
    expect([unsharedMatState.count, sharedMatState.count]).toEqual([1, 0]);

    const bodyRig = makeRocketboxRig("Wave9SwapBody", false);
    const donorRig = makeRocketboxRig("Wave9SwapDonor", false);
    parkLazyMorphs(bodyRig.root);
    const parkedMorphFree = bodyRig.headMesh.geometry;
    const parkedMorphFreeState = trackDispose(parkedMorphFree);
    ensureFaceMorphs(bodyRig.root);
    const hydratedFull = bodyRig.headMesh.geometry;
    expect(hydratedFull).not.toBe(parkedMorphFree);
    const hydratedFullState = trackDispose(hydratedFull);
    const oldDepth = new THREE.MeshDepthMaterial();
    const oldDist = new THREE.MeshDistanceMaterial();
    const oldDepthState = trackDispose(oldDepth);
    const oldDistState = trackDispose(oldDist);
    bodyRig.headMesh.customDepthMaterial = oldDepth;
    bodyRig.headMesh.customDistanceMaterial = oldDist;

    swapHead(bodyRig.root, donorRig.root);
    expect([
      hydratedFullState.count,
      parkedMorphFreeState.count,
      oldDepthState.count,
      oldDistState.count,
    ]).toEqual([1, 1, 1, 1]);
  });

  test("Bug 4: attachMaterialShaderHook preserves Map insertion order in customProgramCacheKey matching compiled GLSL", () => {
    const matA = new THREE.MeshPhysicalMaterial({ name: "m01_head" });
    const matB = new THREE.MeshPhysicalMaterial({ name: "m01_head" });

    attachMaterialShaderHook(matA, "real-actor-skin", "ra-skin-v1", () => {});
    attachMaterialShaderHook(matA, "real-actor-dull-scalp", "ra-dull-scalp-v1", () => {});

    attachMaterialShaderHook(matB, "real-actor-dull-scalp", "ra-dull-scalp-v1", () => {});
    attachMaterialShaderHook(matB, "real-actor-skin", "ra-skin-v1", () => {});

    expect(matA.customProgramCacheKey()).toBe("ra-skin-v1|ra-dull-scalp-v1");
    expect(matB.customProgramCacheKey()).toBe("ra-dull-scalp-v1|ra-skin-v1");
    expect(matA.customProgramCacheKey()).not.toBe(matB.customProgramCacheKey());

    const rigOrderA = makeRocketboxRig("OrderA", false);
    const rigOrderB = makeRocketboxRig("OrderB", false);
    applyRealisticSkin(rigOrderA.root, { poreStrength: 0 });
    dullScalp(rigOrderA.root);

    dullScalp(rigOrderB.root);
    applyRealisticSkin(rigOrderB.root, { poreStrength: 0 });

    const shaderA = makeFakeShader();
    const shaderB = makeFakeShader();
    rigOrderA.headMat.onBeforeCompile(shaderA, {} as THREE.WebGLRenderer);
    rigOrderB.headMat.onBeforeCompile(shaderB, {} as THREE.WebGLRenderer);
    expect(shaderA.fragmentShader).not.toBe(shaderB.fragmentShader);
    expect(rigOrderA.headMat.customProgramCacheKey()).not.toBe(
      rigOrderB.headMat.customProgramCacheKey(),
    );
  });

  test("Bug 5: growBrush skips unused body texture 2D canvas readback while producing valid tail brush fur", async () => {
    let getImageDataCalls = 0;
    const origOffscreen = globalThis.OffscreenCanvas;
    class CountingOffscreenCanvas {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        const fake = makeFakeCanvas(this.width, this.height).getContext("2d");
        return {
          ...fake,
          getImageData: (x: number, y: number, sw: number, sh: number) => {
            getImageDataCalls++;
            return fake.getImageData(x, y, sw, sh);
          },
        };
      }
    }
    (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = CountingOffscreenCanvas;
    try {
      const fox = await castCanine("Fox", "corgi", {
        count: 16,
        brushCount: 16,
        loadModel: async () => {
          const rig = makeCanineRig("corgi");
          const body = rig.getObjectsByProperty("isSkinnedMesh", true)[0] as THREE.SkinnedMesh;
          const img = { width: 16, height: 16 };
          (body.material as THREE.MeshStandardMaterial).map = new THREE.Texture(
            img as unknown as HTMLImageElement,
          );
          return rig;
        },
        createCanvas: (w, h) => makeFakeCanvas(w, h),
      });
      expect(getImageDataCalls).toBe(1);
      expect(fox.coats).toHaveLength(2);
      expect(fox.coats[1]!.geometry.instanceCount).toBeGreaterThan(0);
      fox.dispose();
    } finally {
      (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = origOffscreen;
    }
  });
});
