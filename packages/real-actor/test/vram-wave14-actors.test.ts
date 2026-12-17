import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { FBXLoader as JsmFBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";

import { loadSource, releaseSources } from "../../mc-actor/src/clips";
import { fbxClipFacts } from "../src/clip-facts";
import { groomHair } from "../src/hair";
import {
  clearSharedPersonTextures,
  createSkeletonFbxLoader,
  disposePersonClone,
  isSharedCacheTexture,
  loadMotions,
  loadPerson,
  markSharedCacheAssets,
} from "../src/person";
import { fbxPoseStrip } from "../src/pose-strip";
import {
  isOwnedCanvasTexture,
  markOwnedCanvasTexture,
  markPersistentTexture,
  markSharedTextureSource,
  unmarkSharedTextureSource,
} from "../src/skin";
import { swapHead } from "../src/wardrobe";
import {
  collectBones,
  makeBone,
  makeDrawableTex,
  makeRocketboxRig,
  skinGeo,
  trackDispose,
} from "./vram-wave8-helpers";

type GltfResult = Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
const gltf = (scene: THREE.Object3D): GltfResult =>
  ({ scene, animations: [] }) as unknown as GltfResult;

function makeBitmapTex(name: string) {
  const closed = { count: 0 };
  const bitmap = {
    width: 16,
    height: 16,
    close: () => {
      closed.count++;
    },
  };
  const tex = new THREE.Texture(bitmap as unknown as ImageBitmap);
  tex.name = name;
  tex.needsUpdate = true;
  return { tex, closed, state: trackDispose(tex) };
}

function makeLoadPersonRig(prefix: string) {
  const { root, bodyMesh, headMesh, headMat } = makeRocketboxRig(prefix, false);
  const bodyMat = bodyMesh.material as THREE.MeshPhysicalMaterial;
  bodyMat.map?.dispose();
  headMat.map?.dispose();

  const bodyMap = makeBitmapTex(`${prefix}_body_map`);
  const bodyNorm = makeBitmapTex(`${prefix}_body_norm`);
  const headMap = makeBitmapTex(`${prefix}_head_map`);
  bodyMat.map = bodyMap.tex;
  bodyMat.normalMap = bodyNorm.tex;
  headMat.map = headMap.tex;

  const skel = headMesh.skeleton;
  const headBoneIdx = skel.bones.findIndex((b) => b.name === "mixamorigHead");
  const hairGeo = skinGeo(new THREE.BoxGeometry(0.2, 0.16, 0.2, 2, 2, 2), Math.max(0, headBoneIdx));
  const hairMap = makeBitmapTex(`${prefix}_hair_map`);
  const hairNorm = makeBitmapTex(`${prefix}_hair_norm`);
  const hairBump = makeBitmapTex(`${prefix}_hair_bump`);
  const hairCcNorm = makeBitmapTex(`${prefix}_hair_cc_norm`);
  const hairMat = new THREE.MeshPhysicalMaterial({
    name: `${prefix}_hair`,
    map: hairMap.tex,
    normalMap: hairNorm.tex,
    bumpMap: hairBump.tex,
    clearcoatNormalMap: hairCcNorm.tex,
  });
  const hairMesh = new THREE.SkinnedMesh(hairGeo, hairMat);
  hairMesh.name = "HairMesh";
  hairMesh.userData.MhObjectType = "Hair";
  hairMesh.bind(skel);
  root.add(hairMesh);

  return {
    root,
    bodyMesh,
    headMesh,
    hairMesh,
    bodyMap,
    bodyNorm,
    headMap,
    hairMap,
    hairNorm,
    hairBump,
    hairCcNorm,
  };
}

function makeFbxRigWithMesh(withAnim: boolean) {
  const root = new THREE.Group();
  const hips = makeBone("mixamorigHips", [0, 95, 0], root);
  const spine = makeBone("mixamorigSpine", [0, 15, 0], hips);
  makeBone("mixamorigHead", [0, 45, 0], spine);
  root.updateMatrixWorld(true);
  const skel = new THREE.Skeleton(collectBones(root));
  skel.calculateInverses();

  const geo = skinGeo(new THREE.BoxGeometry(10, 20, 10), 0);
  const tex = makeBitmapTex("fbx_embedded");
  const mat = new THREE.MeshStandardMaterial({ name: "FbxBody", map: tex.tex });
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.name = "FbxSkinMesh";
  mesh.bind(skel);
  root.add(mesh);

  if (withAnim) {
    root.animations = [
      new THREE.AnimationClip("MixamoClip", 1, [
        new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 95, 0, 0, 95, 50]),
        new THREE.QuaternionKeyframeTrack("mixamorigHips.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
      ]),
    ];
  }
  return {
    root,
    mesh,
    geoState: trackDispose(geo),
    matState: trackDispose(mat),
    tex,
    skel,
  };
}

const prevFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = prevFetch;
  mock.restore();
  clearSharedPersonTextures();
  releaseSources();
});

describe("Wave-14 real-actor & mc-actor VRAM fixes", () => {
  test("Finding 1: loadPerson disposes GLB textures & unshared bitmaps on disposePersonClone (dedup false/true, swapHead, catch)", async () => {
    const unsharedRig = makeLoadPersonRig("Unshared");
    spyOn(GLTFLoader.prototype, "loadAsync").mockResolvedValueOnce(gltf(unsharedRig.root));
    const p = await loadPerson("/mock/unshared.glb", { dedupTextures: false, realism: false });
    expect(isSharedCacheTexture(unsharedRig.bodyMap.tex)).toBe(false);
    expect(unsharedRig.bodyMap.state.count).toBe(0);
    expect(unsharedRig.bodyMap.closed.count).toBe(0);

    disposePersonClone(p);
    expect(unsharedRig.bodyMap.state.count).toBe(1);
    expect(unsharedRig.bodyMap.closed.count).toBe(1);
    expect(unsharedRig.bodyNorm.state.count).toBe(1);
    expect(unsharedRig.bodyNorm.closed.count).toBe(1);
    expect(unsharedRig.headMap.state.count).toBe(1);
    expect(unsharedRig.headMap.closed.count).toBe(1);

    disposePersonClone(p);
    expect(unsharedRig.bodyMap.state.count).toBe(1);
    expect(unsharedRig.bodyMap.closed.count).toBe(1);

    const dedup1 = makeLoadPersonRig("Dedup");
    const dedup2 = makeLoadPersonRig("Dedup");
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");
    loadSpy.mockResolvedValueOnce(gltf(dedup1.root));
    loadSpy.mockResolvedValueOnce(gltf(dedup2.root));

    const p1 = await loadPerson("/mock/dedup.glb", { dedupTextures: true, realism: false });
    const p2 = await loadPerson("/mock/dedup.glb", { dedupTextures: true, realism: false });
    expect(dedup2.bodyMap.tex.source).toBe(dedup1.bodyMap.tex.source);

    disposePersonClone(p1);
    expect(dedup1.bodyMap.state.count).toBe(1);
    expect(dedup1.bodyMap.closed.count).toBe(0);

    const p2BeforeDispose = dedup2.bodyMap.state.count;
    expect(p2BeforeDispose).toBe(1);
    clearSharedPersonTextures("/mock/dedup.glb");
    disposePersonClone(p2);
    expect(dedup2.bodyMap.state.count).toBe(p2BeforeDispose + 1);
    expect(dedup1.bodyMap.closed.count).toBe(1);

    const donorRig = makeLoadPersonRig("Donor");
    const bodyRig = makeLoadPersonRig("Body");
    loadSpy.mockResolvedValueOnce(gltf(donorRig.root));
    loadSpy.mockResolvedValueOnce(gltf(bodyRig.root));

    const donor = await loadPerson("/mock/donor.glb", { dedupTextures: false, realism: false });
    const body = await loadPerson("/mock/body.glb", { dedupTextures: false, realism: false });
    swapHead(body, donor);
    expect(isSharedCacheTexture(donorRig.headMap.tex)).toBe(true);

    disposePersonClone(donor);
    expect(donorRig.headMap.state.count).toBe(0);
    expect(donorRig.headMap.closed.count).toBe(0);

    disposePersonClone(body);
    expect(donorRig.headMap.state.count).toBe(1);
    expect(donorRig.headMap.closed.count).toBe(1);
    expect(bodyRig.bodyMap.state.count).toBe(1);
    expect(bodyRig.bodyMap.closed.count).toBe(1);

    const failRig = makeLoadPersonRig("Fail");
    loadSpy.mockResolvedValueOnce(gltf(failRig.root));
    await expect(
      loadPerson("/mock/fail.glb", {
        dedupTextures: false,
        realism: false,
        dye: { nonexistent_material: 0xff0000 },
      }),
    ).rejects.toThrow(/nonexistent_material/);
    expect(failRig.bodyMap.state.count).toBe(1);
    expect(failRig.bodyMap.closed.count).toBe(1);
    expect(failRig.headMap.state.count).toBe(1);
    expect(failRig.headMap.closed.count).toBe(1);
  });

  test("Finding 2: groomHair disposes dropped normal/bump/clearcoatNormal maps while sparing shared, surviving, and persistent textures", async () => {
    const root = new THREE.Group();
    const hairMap = makeBitmapTex("hair_albedo");
    const hairNorm = makeBitmapTex("hair_norm");
    const hairBump = makeBitmapTex("hair_bump");
    const hairCc = makeBitmapTex("hair_cc");
    const hairMat = new THREE.MeshPhysicalMaterial({
      name: "Character_hair",
      map: hairMap.tex,
      normalMap: hairNorm.tex,
      bumpMap: hairBump.tex,
      clearcoatNormalMap: hairCc.tex,
    });
    const hairMatState = trackDispose(hairMat);
    const hairMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), hairMat);
    hairMesh.userData.MhObjectType = "Hair";
    root.add(hairMesh);

    const ownedBump = makeDrawableTex();
    const ownedBumpState = trackDispose(ownedBump);
    markOwnedCanvasTexture(ownedBump, root);
    const hair2Mat = new THREE.MeshStandardMaterial({
      name: "Character_hair_2",
      bumpMap: ownedBump,
    });
    const hair2Mesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), hair2Mat);
    hair2Mesh.userData.MhObjectType = "Hair";
    root.add(hair2Mesh);

    const sharedSurvivingNorm = makeBitmapTex("shared_surviving_norm");
    const sharedSourceBitmap = makeBitmapTex("shared_source_base");
    const aliasDroppedNorm = new THREE.Texture(sharedSourceBitmap.tex.image as ImageBitmap);
    aliasDroppedNorm.source = sharedSourceBitmap.tex.source;
    const aliasDroppedState = trackDispose(aliasDroppedNorm);
    const persistentNorm = makeBitmapTex("persistent_norm");
    markPersistentTexture(persistentNorm.tex);
    const sharedSrcNorm = makeBitmapTex("shared_src_norm");
    markSharedTextureSource(sharedSrcNorm.tex.source);

    const bodyMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, 0.3, 0.3),
      new THREE.MeshStandardMaterial({
        name: "Body",
        map: sharedSourceBitmap.tex,
        normalMap: sharedSurvivingNorm.tex,
      }),
    );
    root.add(bodyMesh);

    const guardedHairMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.2, 0.2),
      new THREE.MeshPhysicalMaterial({
        name: "Guarded_hair",
        normalMap: sharedSurvivingNorm.tex,
        bumpMap: aliasDroppedNorm,
        clearcoatNormalMap: persistentNorm.tex,
      }),
    );
    guardedHairMesh.userData.MhObjectType = "Hair";
    root.add(guardedHairMesh);

    const sharedSrcHairMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.2, 0.2),
      new THREE.MeshStandardMaterial({
        name: "SharedSrc_hair",
        normalMap: sharedSrcNorm.tex,
      }),
    );
    sharedSrcHairMesh.userData.MhObjectType = "Hair";
    root.add(sharedSrcHairMesh);

    groomHair(root);
    expect(hairMatState.count).toBe(1);
    expect([hairNorm.state.count, hairNorm.closed.count]).toEqual([1, 1]);
    expect([hairBump.state.count, hairBump.closed.count]).toEqual([1, 1]);
    expect([hairCc.state.count, hairCc.closed.count]).toEqual([1, 1]);
    expect([hairMap.state.count, hairMap.closed.count]).toEqual([0, 0]);

    expect(ownedBumpState.count).toBe(1);
    expect(isOwnedCanvasTexture(ownedBump)).toBe(false);

    expect([sharedSurvivingNorm.state.count, sharedSurvivingNorm.closed.count]).toEqual([0, 0]);
    expect(aliasDroppedState.count).toBe(1);
    expect(sharedSourceBitmap.closed.count).toBe(0);
    expect([persistentNorm.state.count, persistentNorm.closed.count]).toEqual([0, 0]);
    expect([sharedSrcNorm.state.count, sharedSrcNorm.closed.count]).toEqual([0, 0]);
    unmarkSharedTextureSource(sharedSrcNorm.tex.source);
    disposePersonClone(root);

    const cachedRoot = new THREE.Group();
    const cachedNorm = makeBitmapTex("cached_hair_norm");
    const cachedMat = new THREE.MeshPhysicalMaterial({
      name: "Cached_hair",
      normalMap: cachedNorm.tex,
    });
    const cachedMatState = trackDispose(cachedMat);
    const cachedMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), cachedMat);
    cachedMesh.userData.MhObjectType = "Hair";
    cachedRoot.add(cachedMesh);
    markSharedCacheAssets(cachedRoot);
    groomHair(cachedRoot);
    expect(cachedMatState.count).toBe(0);
    expect([cachedNorm.state.count, cachedNorm.closed.count]).toEqual([0, 0]);
    unmarkSharedTextureSource(cachedNorm.tex.source);

    const personRig = makeLoadPersonRig("GroomedPerson");
    spyOn(GLTFLoader.prototype, "loadAsync").mockResolvedValueOnce(gltf(personRig.root));
    const person = await loadPerson("/mock/groomed.glb", { dedupTextures: false, realism: false });
    groomHair(person);
    expect([personRig.hairNorm.state.count, personRig.hairNorm.closed.count]).toEqual([1, 1]);
    expect([personRig.hairBump.state.count, personRig.hairBump.closed.count]).toEqual([1, 1]);
    expect([personRig.hairCcNorm.state.count, personRig.hairCcNorm.closed.count]).toEqual([1, 1]);
    expect([personRig.hairMap.state.count, personRig.hairMap.closed.count]).toEqual([0, 0]);

    disposePersonClone(person);
    expect([personRig.hairNorm.state.count, personRig.hairNorm.closed.count]).toEqual([1, 1]);
    expect([personRig.hairBump.state.count, personRig.hairBump.closed.count]).toEqual([1, 1]);
    expect([personRig.hairCcNorm.state.count, personRig.hairCcNorm.closed.count]).toEqual([1, 1]);
    expect([personRig.hairMap.state.count, personRig.hairMap.closed.count]).toEqual([1, 1]);

    const swapDonorRig = makeLoadPersonRig("SwapHairDonor");
    const swapBodyRig = makeLoadPersonRig("SwapHairBody");
    const loadSpy2 = spyOn(GLTFLoader.prototype, "loadAsync");
    loadSpy2.mockResolvedValueOnce(gltf(swapDonorRig.root));
    loadSpy2.mockResolvedValueOnce(gltf(swapBodyRig.root));
    const swapDonor = await loadPerson("/mock/sd.glb", { dedupTextures: false, realism: false });
    const swapBody = await loadPerson("/mock/sb.glb", { dedupTextures: false, realism: false });
    swapHead(swapBody, swapDonor, { headPattern: /_(?:head|hair)$/ });
    groomHair(swapBody);
    expect([swapDonorRig.hairNorm.state.count, swapDonorRig.hairNorm.closed.count]).toEqual([0, 0]);
    disposePersonClone(swapDonor);
    expect([swapDonorRig.hairNorm.state.count, swapDonorRig.hairNorm.closed.count]).toEqual([0, 0]);
    disposePersonClone(swapBody);
    expect([swapDonorRig.hairNorm.state.count, swapDonorRig.hairNorm.closed.count]).toEqual([1, 1]);
  });

  test("Finding 3: skeleton-only FBX parses use blob-revoking LoadingManager and strip rig meshes", async () => {
    const revoked: string[] = [];
    const origRevoke = URL.revokeObjectURL;
    spyOn(URL, "revokeObjectURL").mockImplementation((url: string) => {
      revoked.push(url);
      return origRevoke.call(URL, url);
    });

    const loader = createSkeletonFbxLoader();
    expect(loader.manager).not.toBe(THREE.DefaultLoadingManager);
    const handler = loader.manager.getHandler(".png") as unknown as {
      path: string;
      setPath: (p: string | undefined) => unknown;
      load: (u: string) => THREE.Texture;
    };
    expect(handler).not.toBeNull();
    expect(loader.manager.getHandler(".tga")).not.toBeNull();
    expect(loader.manager.getHandler(".webp")).not.toBeNull();
    expect(loader.manager.getHandler(".jpg")).not.toBeNull();
    handler.setPath("/base/");
    handler.setPath(undefined);
    const blobUrl = URL.createObjectURL(new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }));
    const placeholder = handler.load(blobUrl);
    const placeholder2 = handler.load(blobUrl);
    expect(placeholder).toBeInstanceOf(THREE.Texture);
    expect(placeholder2).toBeInstanceOf(THREE.Texture);
    expect(revoked).toEqual([blobUrl]);
    placeholder.dispose();
    placeholder2.dispose();

    const seenManagers: THREE.LoadingManager[] = [];
    const factsRig = makeFbxRigWithMesh(true);
    const failFactsRig = makeFbxRigWithMesh(false);
    const stripRig = makeFbxRigWithMesh(true);
    const motionRig = makeFbxRigWithMesh(true);
    const rigs = [factsRig.root, failFactsRig.root, stripRig.root, motionRig.root];
    let rigIdx = 0;

    spyOn(FBXLoader.prototype, "parse").mockImplementation(function (this: FBXLoader) {
      seenManagers.push(this.manager);
      return rigs[rigIdx++] as unknown as THREE.Group;
    });

    const buf = new ArrayBuffer(8);
    const facts = fbxClipFacts(buf);
    expect(facts.seconds).toBe(1);
    expect(factsRig.mesh.parent).toBeNull();
    expect(factsRig.geoState.count).toBe(1);
    expect(factsRig.matState.count).toBe(1);
    expect(factsRig.tex.state.count).toBe(1);
    expect(factsRig.tex.closed.count).toBe(1);

    expect(() => fbxClipFacts(buf)).toThrow(/no animation/);
    expect(failFactsRig.mesh.parent).toBeNull();
    expect(failFactsRig.geoState.count).toBe(1);
    expect(failFactsRig.matState.count).toBe(1);
    expect(failFactsRig.tex.state.count).toBe(1);
    expect(failFactsRig.tex.closed.count).toBe(1);

    const svg = fbxPoseStrip(buf);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(stripRig.mesh.parent).toBeNull();
    expect(stripRig.geoState.count).toBe(1);
    expect(stripRig.matState.count).toBe(1);
    expect(stripRig.tex.state.count).toBe(1);
    expect(stripRig.tex.closed.count).toBe(1);

    globalThis.fetch = (async () =>
      new Response(new Uint8Array(8), { status: 200 })) as unknown as typeof fetch;
    await loadMotions("/mock/walk.fbx");
    expect(motionRig.mesh.parent).toBeNull();
    expect(motionRig.geoState.count).toBe(1);
    expect(motionRig.tex.state.count).toBe(1);

    expect(seenManagers.length).toBe(4);
    for (const mgr of seenManagers) {
      expect(mgr).not.toBe(THREE.DefaultLoadingManager);
      expect(mgr.getHandler(".png")).not.toBeNull();
    }

    const mcManagers: THREE.LoadingManager[] = [];
    const mcStripRig = makeFbxRigWithMesh(true);
    const mcKeepRig = makeFbxRigWithMesh(true);
    const mcRigs = [mcStripRig.root, mcKeepRig.root];
    let mcIdx = 0;
    const jsmParseSpy = spyOn(JsmFBXLoader.prototype, "parse").mockImplementation(function (
      this: JsmFBXLoader,
    ) {
      mcManagers.push(this.manager);
      return mcRigs[mcIdx++] as unknown as THREE.Group;
    });

    const strippedSrc = await loadSource("mixamo/TestWalk", [buf]);
    expect(strippedSrc.clip.name).toBe("MixamoClip");
    expect(mcStripRig.mesh.parent).toBeNull();
    expect(mcStripRig.geoState.count).toBe(1);
    expect(mcStripRig.tex.state.count).toBe(1);
    expect(mcManagers[0]).not.toBe(THREE.DefaultLoadingManager);
    const mcHandler = mcManagers[0]!.getHandler(".png") as unknown as {
      setPath: (p: string | undefined) => unknown;
      load: (u: string) => THREE.Texture;
    };
    expect(mcHandler).not.toBeNull();
    const mcBlobUrl = URL.createObjectURL(new Blob([new Uint8Array([9, 8, 7])], { type: "image/png" }));
    mcHandler.setPath(undefined);
    const mcTex = mcHandler.load(mcBlobUrl);
    expect(revoked).toContain(mcBlobUrl);
    mcTex.dispose();

    const keptSrc = await loadSource("mixamo/TestWalk", [buf], { keepMeshes: true });
    expect(keptSrc.root).toBe(mcKeepRig.root);
    expect(mcKeepRig.mesh.parent).toBe(mcKeepRig.root);
    expect(mcKeepRig.geoState.count).toBe(0);
    expect(mcKeepRig.tex.state.count).toBe(0);
    expect(mcManagers[1]).toBe(THREE.DefaultLoadingManager);

    jsmParseSpy.mockRestore();
    disposePersonClone(mcKeepRig.root);
  });
});
