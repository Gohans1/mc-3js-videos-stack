import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { FBXLoader as JsmFBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFLoader as JsmGLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import {
  clipNames,
  loadClip,
  loadSource,
  releaseSources,
  withClipSources,
} from "../../mc-actor/src/clips";
import { makePlayer } from "../../mc-actor/src/player";
import { castPerson, releasePeople } from "../src/perform";
import {
  clearSharedPersonTextures,
  disposePersonClone,
  disposeTrackedMaterial,
  isSharedCacheTexture,
  isSharedMaterial,
  loadPerson,
  loadRawPerson,
} from "../src/person";
import { applyRealisticSkin } from "../src/skin";
import { swapHead } from "../src/wardrobe";
import {
  collectBones,
  makeBone,
  makeRocketboxRig,
  skinGeo,
  trackDispose,
} from "./vram-wave8-helpers";

type GltfResult = Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
const gltf = (scene: THREE.Object3D): GltfResult =>
  ({ scene, animations: [] }) as unknown as GltfResult;

function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function makeBitmapTex(name: string, sharedSource?: THREE.Texture["source"]) {
  const closed = { count: 0 };
  const tex = sharedSource
    ? new THREE.Texture()
    : new THREE.Texture({ width: 16, height: 16, close: () => closed.count++ } as unknown as ImageBitmap);
  if (sharedSource) tex.source = sharedSource;
  tex.name = name;
  tex.needsUpdate = true;
  return { tex, closed, state: trackDispose(tex) };
}

function makeActorRig(prefix: string, opts: { shareHeadBodySource?: boolean } = {}) {
  const { root, bodyMesh, headMesh, headMat } = makeRocketboxRig(prefix, false);
  const bodyMat = bodyMesh.material as THREE.MeshPhysicalMaterial;
  bodyMat.map?.dispose();
  headMat.map?.dispose();

  const bodyMap = makeBitmapTex(`${prefix}_body_map`);
  const bodyNorm = makeBitmapTex(`${prefix}_body_norm`);
  const headMap = makeBitmapTex(
    `${prefix}_head_map`,
    opts.shareHeadBodySource ? bodyMap.tex.source : undefined,
  );
  bodyMat.map = bodyMap.tex;
  bodyMat.normalMap = bodyNorm.tex;
  headMat.map = headMap.tex;

  const skel = headMesh.skeleton;
  const headIdx = Math.max(0, skel.bones.findIndex((b) => b.name === "mixamorigHead"));
  const hairMap = makeBitmapTex(`${prefix}_hair_map`);
  const hairMat = new THREE.MeshPhysicalMaterial({
    name: `${prefix}_opacity`,
    map: hairMap.tex,
    transparent: true,
    alphaTest: 0.35,
  });
  const hairMesh = new THREE.SkinnedMesh(
    skinGeo(new THREE.BoxGeometry(0.18, 0.14, 0.18), headIdx),
    hairMat,
  );
  hairMesh.name = `${prefix}_Hair`;
  hairMesh.bind(skel);
  root.add(hairMesh);
  return { root, bodyMesh, headMesh, hairMesh, bodyMap, bodyNorm, headMap, hairMap };
}

function makeStubSteveTemplate() {
  const template = new THREE.Group();
  const root = makeBone("center", [0, 0.75, 0], template);
  const body = makeBone("Body", [0, 0, 0], root);
  const chest = makeBone("Chest", [0, 0.35, 0], body);
  const head = makeBone("Head", [0, 0.35, 0], chest);
  const uaL = makeBone("ArmLeftUpper", [0.3, 0.3, 0], chest);
  const laL = makeBone("ArmLeftLower", [0, -0.35, 0], uaL);
  const uaR = makeBone("ArmRightUpper", [-0.3, 0.3, 0], chest);
  const laR = makeBone("ArmRightLower", [0, -0.35, 0], uaR);
  const ulL = makeBone("LegLeftUpper", [0.12, -0.05, 0], root);
  const llL = makeBone("LegLeftLower", [0, -0.35, 0], ulL);
  const ulR = makeBone("LegRightUpper", [-0.12, -0.05, 0], root);
  const llR = makeBone("LegRightLower", [0, -0.35, 0], ulR);
  const allBones = [root, body, chest, head, uaL, laL, uaR, laR, ulL, llL, ulR, llR];
  const geo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
  const count = geo.attributes.position!.count;
  const skinIndex = new Uint16Array(count * 4);
  const skinWeight = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    skinIndex[i * 4] = i % allBones.length;
    skinWeight[i * 4] = 1;
  }
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
  mesh.name = "BodyMesh";
  mesh.bind(new THREE.Skeleton(allBones));
  template.add(mesh);
  return template;
}

function makeStubCanvas(w = 64, h = 64) {
  const data = new Uint8ClampedArray(w * h * 4);
  return {
    width: w,
    height: h,
    getContext: () => ({
      canvas: { width: w, height: h },
      fillStyle: "#000000",
      strokeStyle: "#000000",
      lineWidth: 1,
      globalAlpha: 1,
      save() {},
      restore() {},
      clearRect() {},
      fillRect() {},
      drawImage() {},
      getImageData: () => ({ data, width: w, height: h }),
      putImageData() {},
    }),
  };
}

function makeUal2Bundle() {
  const scene = new THREE.Group();
  const names = [
    "pelvis", "spine_02", "neck_01", "Head",
    "upperarm_l", "lowerarm_l", "hand_l",
    "upperarm_r", "lowerarm_r", "hand_r",
    "thigh_l", "calf_l", "foot_l", "ball_l",
    "thigh_r", "calf_r", "foot_r", "ball_r",
  ];
  let prev: THREE.Object3D = scene;
  for (const n of names) prev = makeBone(n, [0, 0.1, 0], prev);
  const mkClip = (name: string) =>
    new THREE.AnimationClip(name, 0.2, [
      new THREE.QuaternionKeyframeTrack("pelvis.quaternion", [0, 0.2], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]);
  return { scene, animations: [mkClip("ClipA"), mkClip("ClipB")] };
}

function makeMixamoFbxScene(name: string) {
  const root = new THREE.Group();
  const hips = makeBone("mixamorigHips", [0, 95, 0], root);
  const spine = makeBone("mixamorigSpine", [0, 15, 0], hips);
  makeBone("mixamorigHead", [0, 45, 0], spine);
  root.updateMatrixWorld(true);
  const skel = new THREE.Skeleton(collectBones(root));
  skel.calculateInverses();
  const mesh = new THREE.SkinnedMesh(
    skinGeo(new THREE.BoxGeometry(10, 20, 10), 0),
    new THREE.MeshStandardMaterial({ name }),
  );
  mesh.bind(skel);
  root.add(mesh);
  root.animations = [
    new THREE.AnimationClip(name, 0.2, [
      new THREE.QuaternionKeyframeTrack("mixamorigHips.quaternion", [0, 0.2], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]),
  ];
  return root;
}

const prevFetch = globalThis.fetch;
const prevDoc = (globalThis as { document?: unknown }).document;

afterEach(() => {
  globalThis.fetch = prevFetch;
  if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
  else (globalThis as { document?: unknown }).document = prevDoc;
  mock.restore();
  releasePeople();
  clearSharedPersonTextures();
  releaseSources();
});

describe("Wave-18 actor & clip-catalog VRAM fixes", () => {
  test("Fix 1: loadRawPerson disposes raw GLTF textures and closes bitmaps on disposePersonClone while castPerson cache stays intact", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");
    const rawRig = makeActorRig("W18Raw");
    loadSpy.mockResolvedValueOnce(gltf(rawRig.root));

    const raw = await loadRawPerson("/mock/w18-raw.glb");
    expect([rawRig.bodyMap.state.count, rawRig.bodyMap.closed.count]).toEqual([0, 0]);
    expect([rawRig.bodyNorm.state.count, rawRig.bodyNorm.closed.count]).toEqual([0, 0]);
    expect([rawRig.headMap.state.count, rawRig.headMap.closed.count]).toEqual([0, 0]);
    expect([rawRig.hairMap.state.count, rawRig.hairMap.closed.count]).toEqual([0, 0]);

    disposePersonClone(raw);
    expect([rawRig.bodyMap.state.count, rawRig.bodyMap.closed.count]).toEqual([1, 1]);
    expect([rawRig.bodyNorm.state.count, rawRig.bodyNorm.closed.count]).toEqual([1, 1]);
    expect([rawRig.headMap.state.count, rawRig.headMap.closed.count]).toEqual([1, 1]);
    expect([rawRig.hairMap.state.count, rawRig.hairMap.closed.count]).toEqual([1, 1]);

    disposePersonClone(raw);
    expect([rawRig.bodyMap.state.count, rawRig.bodyMap.closed.count]).toEqual([1, 1]);

    const castRig = makeActorRig("W18Cast");
    const castUrl = "/mock/w18-cast.glb";
    loadSpy.mockResolvedValueOnce(gltf(castRig.root));
    const a1 = await castPerson(castUrl, { realism: false });
    const a2 = await castPerson(castUrl, { realism: false });
    disposePersonClone(a1);
    expect([castRig.bodyMap.state.count, castRig.bodyMap.closed.count]).toEqual([0, 0]);
    releasePeople(castUrl);
    expect([castRig.bodyMap.state.count, castRig.bodyMap.closed.count]).toEqual([1, 1]);
    disposePersonClone(a2);
  });

  test("Fix 2: swapHead splits head textures so donor disposal frees unused body textures immediately, supports shared sources, evicted donors, and chained swaps", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");

    const bodyRig = makeActorRig("W18BodyA");
    const donorRig = makeActorRig("W18DonorA");
    loadSpy.mockResolvedValueOnce(gltf(bodyRig.root)).mockResolvedValueOnce(gltf(donorRig.root));
    const body = await loadPerson("/mock/w18-body-a.glb", { dedupTextures: false, realism: false });
    const donor = await loadPerson("/mock/w18-donor-a.glb", { dedupTextures: false, realism: false });

    swapHead(body, donor);
    expect([bodyRig.headMap.state.count, bodyRig.headMap.closed.count]).toEqual([1, 1]);
    expect([bodyRig.hairMap.state.count, bodyRig.hairMap.closed.count]).toEqual([1, 1]);
    expect(isSharedCacheTexture(donorRig.headMap.tex)).toBe(true);
    expect(isSharedCacheTexture(donorRig.bodyMap.tex)).toBe(false);

    disposePersonClone(donor);
    expect([donorRig.bodyMap.state.count, donorRig.bodyMap.closed.count]).toEqual([1, 1]);
    expect([donorRig.bodyNorm.state.count, donorRig.bodyNorm.closed.count]).toEqual([1, 1]);
    expect([donorRig.headMap.state.count, donorRig.headMap.closed.count]).toEqual([0, 0]);
    expect([donorRig.hairMap.state.count, donorRig.hairMap.closed.count]).toEqual([0, 0]);

    disposePersonClone(body);
    expect([donorRig.headMap.state.count, donorRig.headMap.closed.count]).toEqual([1, 1]);
    expect([donorRig.hairMap.state.count, donorRig.hairMap.closed.count]).toEqual([1, 1]);
    expect([donorRig.bodyMap.state.count, donorRig.bodyMap.closed.count]).toEqual([1, 1]);

    const sharedBodyRig = makeActorRig("W18SharedBody");
    const sharedDonorRig = makeActorRig("W18SharedDonor", { shareHeadBodySource: true });
    loadSpy.mockResolvedValueOnce(gltf(sharedBodyRig.root)).mockResolvedValueOnce(gltf(sharedDonorRig.root));
    const sharedBody = await loadPerson("/mock/w18-sb.glb", { dedupTextures: false, realism: false });
    const sharedDonor = await loadPerson("/mock/w18-sd.glb", { dedupTextures: false, realism: false });
    swapHead(sharedBody, sharedDonor);
    disposePersonClone(sharedDonor);
    expect([sharedDonorRig.bodyMap.state.count, sharedDonorRig.bodyMap.closed.count, sharedDonorRig.headMap.state.count]).toEqual([1, 0, 0]);
    disposePersonClone(sharedBody);
    expect([sharedDonorRig.headMap.state.count, sharedDonorRig.bodyMap.closed.count]).toEqual([1, 1]);

    const b1Rig = makeActorRig("W18Chain1B1");
    const b2Rig = makeActorRig("W18Chain1B2");
    const d1Rig = makeActorRig("W18Chain1D");
    loadSpy.mockResolvedValueOnce(gltf(b1Rig.root)).mockResolvedValueOnce(gltf(b2Rig.root)).mockResolvedValueOnce(gltf(d1Rig.root));
    const b1 = await loadPerson("/mock/w18-c1-b1.glb", { dedupTextures: false, realism: false });
    const b2 = await loadPerson("/mock/w18-c1-b2.glb", { dedupTextures: false, realism: false });
    const d1 = await loadPerson("/mock/w18-c1-d.glb", { dedupTextures: false, realism: false });
    swapHead(b1, d1);
    swapHead(b2, d1);
    disposePersonClone(d1);
    expect([d1Rig.bodyMap.state.count, d1Rig.bodyMap.closed.count]).toEqual([1, 1]);
    expect([d1Rig.headMap.state.count, d1Rig.headMap.closed.count]).toEqual([0, 0]);
    disposePersonClone(b1);
    expect([d1Rig.headMap.state.count, d1Rig.headMap.closed.count]).toEqual([0, 0]);
    disposePersonClone(b2);
    expect([d1Rig.headMap.state.count, d1Rig.headMap.closed.count]).toEqual([1, 1]);

    const c2B1Rig = makeActorRig("W18Chain2B1");
    const c2B2Rig = makeActorRig("W18Chain2B2");
    const c2DRig = makeActorRig("W18Chain2D");
    loadSpy.mockResolvedValueOnce(gltf(c2B1Rig.root)).mockResolvedValueOnce(gltf(c2B2Rig.root)).mockResolvedValueOnce(gltf(c2DRig.root));
    const c2B1 = await loadPerson("/mock/w18-c2-b1.glb", { dedupTextures: false, realism: false });
    const c2B2 = await loadPerson("/mock/w18-c2-b2.glb", { dedupTextures: false, realism: false });
    const c2D = await loadPerson("/mock/w18-c2-d.glb", { dedupTextures: false, realism: false });
    swapHead(c2B1, c2D);
    disposePersonClone(c2D);
    expect([c2DRig.bodyMap.state.count, c2DRig.bodyMap.closed.count]).toEqual([1, 1]);
    expect([c2DRig.headMap.state.count, c2DRig.hairMap.state.count]).toEqual([0, 0]);
    swapHead(c2B2, c2B1, { headPattern: /_head$/ });
    disposePersonClone(c2B1);
    expect([c2B1Rig.bodyMap.state.count, c2B1Rig.bodyMap.closed.count]).toEqual([1, 1]);
    expect([c2DRig.hairMap.state.count, c2DRig.hairMap.closed.count]).toEqual([1, 1]);
    expect([c2DRig.headMap.state.count, c2DRig.headMap.closed.count]).toEqual([0, 0]);
    disposePersonClone(c2B2);
    expect([c2DRig.headMap.state.count, c2DRig.headMap.closed.count]).toEqual([1, 1]);

    const evBodyRig = makeActorRig("W18EvBody");
    const evDonorRig = makeActorRig("W18EvDonor");
    const evBodyUrl = "/mock/w18-ev-body.glb";
    const evDonorUrl = "/mock/w18-ev-donor.glb";
    let resolveEvDonor!: (v: GltfResult) => void;
    loadSpy.mockImplementation((url) =>
      url === evBodyUrl
        ? Promise.resolve(gltf(evBodyRig.root))
        : new Promise((r) => {
            resolveEvDonor = r;
          }),
    );
    const evBody = await castPerson(evBodyUrl, { realism: false, leanFace: false, eagerMorphs: true });
    const evDonorPromise = castPerson(evDonorUrl, { realism: false, leanFace: false, eagerMorphs: true });
    releasePeople(evDonorUrl);
    resolveEvDonor(gltf(evDonorRig.root));
    const evDonor = await evDonorPromise;
    swapHead(evBody, evDonor, { headPattern: /_head$/ });
    disposePersonClone(evDonor);
    expect([evDonorRig.headMap.state.count, evDonorRig.headMap.closed.count]).toEqual([0, 0]);
    disposePersonClone(evBody);
    expect([evDonorRig.headMap.state.count, evDonorRig.headMap.closed.count]).toEqual([1, 1]);
  });

  test("Fix 3: disposePersonClone and swapHead guard isolatedMaterials against double-dispose and stale restore in skin.dispose()", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");
    const rigA = makeActorRig("W18SkinA");
    loadSpy.mockResolvedValueOnce(gltf(rigA.root));

    const actorA = await castPerson("/mock/w18-skin-dispose.glb", { realism: false, leanFace: false, eagerMorphs: true });
    const headMeshA = actorA.getObjectByName(rigA.headMesh.name) as THREE.SkinnedMesh;
    const origHeadMatA = headMeshA.material as THREE.Material;
    expect(isSharedMaterial(origHeadMatA)).toBe(true);

    const skinA = applyRealisticSkin(actorA);
    const isolatedMatA = headMeshA.material as THREE.Material;
    expect(isolatedMatA).not.toBe(origHeadMatA);
    const matAState = trackDispose(isolatedMatA);

    disposePersonClone(actorA);
    expect(matAState.count).toBe(1);
    expect(disposeTrackedMaterial(isolatedMatA)).toBe(false);
    skinA.dispose();
    expect(matAState.count).toBe(1);
    expect(headMeshA.material).toBe(isolatedMatA);

    const rigB = makeActorRig("W18SkinB");
    const donorRig = makeActorRig("W18SkinDonor");
    loadSpy.mockResolvedValueOnce(gltf(rigB.root)).mockResolvedValueOnce(gltf(donorRig.root));

    const bodyB = await castPerson("/mock/w18-skin-swap-body.glb", { realism: false, leanFace: false, eagerMorphs: true });
    const donorB = await loadPerson("/mock/w18-skin-donor.glb", { dedupTextures: false, realism: false });
    const oldHeadMeshB = bodyB.getObjectByName(rigB.headMesh.name) as THREE.SkinnedMesh;
    const origHeadMatB = oldHeadMeshB.material as THREE.Material;
    expect(isSharedMaterial(origHeadMatB)).toBe(true);

    const skinB = applyRealisticSkin(bodyB);
    const isolatedHeadMatB = oldHeadMeshB.material as THREE.Material;
    expect(isolatedHeadMatB).not.toBe(origHeadMatB);
    const matBState = trackDispose(isolatedHeadMatB);

    swapHead(bodyB, donorB, { headPattern: /_head$/ });
    expect(matBState.count).toBe(1);
    skinB.dispose();
    expect(matBState.count).toBe(1);
    expect(oldHeadMeshB.material).toBe(isolatedHeadMatB);

    disposePersonClone(donorB);
    disposePersonClone(bodyB);
  });

  test("Fix 4 & 5: withClipSources keeps UAL sources cached across macrotask yields and releases on exit; Mixamo releaseSources frees FBX per iteration", async () => {
    (globalThis as { document?: unknown }).document = {
      createElement: () => makeStubCanvas(64, 64),
    };
    const player = await makePlayer(makeStubSteveTemplate(), makeStubCanvas(64, 64), { face: "skin" });

    const fetchCounts = new Map<string, number>();
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      fetchCounts.set(url, (fetchCounts.get(url) ?? 0) + 1);
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    }) as unknown as typeof fetch;

    let parseCalls = 0;
    const parseSpy = spyOn(JsmGLTFLoader.prototype, "parseAsync").mockImplementation(async () => {
      parseCalls++;
      return makeUal2Bundle() as unknown as Awaited<ReturnType<JsmGLTFLoader["parseAsync"]>>;
    });
    const fbxSpy = spyOn(JsmFBXLoader.prototype, "parse").mockImplementation(() =>
      makeMixamoFbxScene("MixamoAnim") as unknown as ReturnType<JsmFBXLoader["parse"]>,
    );

    try {
      await withClipSources(async () => {
        expect(await clipNames("ual2")).toEqual(["ClipA", "ClipB"]);
        await yieldMacrotask();
        const a = await loadClip("ual2/ClipA", player, 30);
        await yieldMacrotask();
        const b = await loadClip("ual2/ClipB", player, 30);
        expect(a.frames.length).toBeGreaterThan(0);
        expect(b.frames.length).toBeGreaterThan(0);
      });
      const ual2Url = "motion/ual2/UAL2_Standard.glb";
      expect([fetchCounts.get(ual2Url), parseCalls]).toEqual([1, 1]);

      await yieldMacrotask();
      await loadClip("ual2/ClipA", player, 30);
      expect([fetchCounts.get(ual2Url), parseCalls]).toEqual([2, 2]);

      await yieldMacrotask();
      await expect(
        withClipSources(async () => {
          await loadClip("ual2/ClipA", player, 30);
          throw new Error("batch aborted");
        }),
      ).rejects.toThrow(/batch aborted/);
      expect(fetchCounts.get(ual2Url)).toBe(3);
      await yieldMacrotask();
      await loadClip("ual2/ClipA", player, 30);
      expect(fetchCounts.get(ual2Url)).toBe(4);
      await yieldMacrotask();

      const mixamoUrlA = "motion/mixamo/WalkA.fbx";
      const mixamoUrlB = "motion/mixamo/WalkB.fbx";
      for (const name of ["WalkA", "WalkB", "WalkA"]) {
        try {
          await loadSource(`mixamo/${name}`);
        } finally {
          releaseSources();
        }
      }
      expect([fetchCounts.get(mixamoUrlA), fetchCounts.get(mixamoUrlB)]).toEqual([2, 1]);

      const ual2BeforeSweep = fetchCounts.get(ual2Url) ?? 0;
      const parsesBeforeSweep = parseCalls;
      try {
        await loadSource("ual2/ClipA");
        await loadSource("ual2/ClipB");
        expect([fetchCounts.get(ual2Url), parseCalls]).toEqual([ual2BeforeSweep + 1, parsesBeforeSweep + 1]);
      } finally {
        releaseSources();
      }
      await loadSource("ual2/ClipA");
      expect([fetchCounts.get(ual2Url), parseCalls]).toEqual([ual2BeforeSweep + 2, parsesBeforeSweep + 2]);
      releaseSources();
    } finally {
      parseSpy.mockRestore();
      fbxSpy.mockRestore();
      player.dispose();
    }
  });
});
