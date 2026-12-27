import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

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
import { makeRocketboxRig, skinGeo, trackDispose } from "./vram-wave8-helpers";

type GltfResult = Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
const gltf = (scene: THREE.Object3D): GltfResult =>
  ({ scene, animations: [] }) as unknown as GltfResult;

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

const prevFetch = globalThis.fetch;
const prevDoc = (globalThis as { document?: unknown }).document;

afterEach(() => {
  globalThis.fetch = prevFetch;
  if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
  else (globalThis as { document?: unknown }).document = prevDoc;
  mock.restore();
  releasePeople();
  clearSharedPersonTextures();
});

describe("Wave-18 actor VRAM fixes", () => {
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
});
