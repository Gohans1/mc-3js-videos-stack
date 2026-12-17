import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { releasePeople } from "../src/perform";
import {
  clearSharedPersonTextures,
  dedupPersonTextures,
  disposeCachedPersonScenes,
  disposeDroppedPersonTextures,
  disposePersonClone,
  hasSharedPersonTextureSource,
  loadPerson,
} from "../src/person";
import { makeRocketboxRig, trackDispose } from "./vram-wave8-helpers";

type GltfResult = Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
const gltf = (scene: THREE.Object3D): GltfResult =>
  ({ scene, animations: [] }) as unknown as GltfResult;

function makeBitmapTex(name: string, sharedSource?: THREE.Texture["source"]) {
  const closed = { count: 0 };
  const tex = sharedSource
    ? new THREE.Texture()
    : new THREE.Texture({
        width: 16,
        height: 16,
        close: () => closed.count++,
      } as unknown as ImageBitmap);
  if (sharedSource) tex.source = sharedSource;
  tex.name = name;
  tex.needsUpdate = true;
  return { tex, closed, state: trackDispose(tex) };
}

function makeBitmapActorRig(prefix: string) {
  const { root, bodyMesh, headMesh, headMat } = makeRocketboxRig(prefix, false);
  const bodyMat = bodyMesh.material as THREE.MeshPhysicalMaterial;
  bodyMat.map?.dispose();
  headMat.map?.dispose();
  const bodyMap = makeBitmapTex(`${prefix}_body_map`);
  const headMap = makeBitmapTex(`${prefix}_head_map`);
  bodyMat.map = bodyMap.tex;
  headMat.map = headMap.tex;
  return { root, bodyMesh, headMesh, bodyMat, headMat, bodyMap, headMap };
}

function makeManualRoot(name: string, texA: THREE.Texture, texB?: THREE.Texture) {
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ name: `${name}_mat`, map: texA });
  if (texB) mat.normalMap = texB;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), mat);
  mesh.name = `${name}_mesh`;
  root.add(mesh);
  return { root, mesh, mat };
}

afterEach(() => {
  mock.restore();
  releasePeople();
  clearSharedPersonTextures();
});

describe("Wave-19 actor shared-texture deferred ImageBitmap closing", () => {
  test("Edge case 1: clearSharedPersonTextures closes deferred bitmaps of disposed loadPerson actors (by URL and clear-all)", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");
    const rigA = makeBitmapActorRig("W19Case1A");
    const urlA = "/mock/w19-case1-a.glb";
    loadSpy.mockResolvedValueOnce(gltf(rigA.root));

    const pA = await loadPerson(urlA, { realism: false });
    expect(hasSharedPersonTextureSource(rigA.bodyMap.tex.source)).toBe(true);
    expect([rigA.bodyMap.state.count, rigA.bodyMap.closed.count]).toEqual([0, 0]);
    expect([rigA.headMap.state.count, rigA.headMap.closed.count]).toEqual([0, 0]);

    disposePersonClone(pA);
    expect([rigA.bodyMap.state.count, rigA.bodyMap.closed.count]).toEqual([1, 0]);
    expect([rigA.headMap.state.count, rigA.headMap.closed.count]).toEqual([1, 0]);

    expect(clearSharedPersonTextures(urlA)).toBeGreaterThan(0);
    expect(hasSharedPersonTextureSource(rigA.bodyMap.tex.source)).toBe(false);
    expect([rigA.bodyMap.state.count, rigA.bodyMap.closed.count]).toEqual([1, 1]);
    expect([rigA.headMap.state.count, rigA.headMap.closed.count]).toEqual([1, 1]);

    expect(clearSharedPersonTextures(urlA)).toBe(0);
    expect([rigA.bodyMap.closed.count, rigA.headMap.closed.count]).toEqual([1, 1]);

    const rigB = makeBitmapActorRig("W19Case1B");
    loadSpy.mockResolvedValueOnce(gltf(rigB.root));
    const pB = await loadPerson("/mock/w19-case1-b.glb", { realism: false });
    disposePersonClone(pB);
    expect([rigB.bodyMap.closed.count, rigB.headMap.closed.count]).toEqual([0, 0]);

    expect(clearSharedPersonTextures()).toBeGreaterThan(0);
    expect([rigB.bodyMap.closed.count, rigB.headMap.closed.count]).toEqual([1, 1]);
  });

  test("Edge case 2: releasePeople(url) and releasePeople() close deferred bitmaps of disposed loadPerson actors", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");
    const rigA = makeBitmapActorRig("W19Case2A");
    const rigB = makeBitmapActorRig("W19Case2B");
    const urlA = "/mock/w19-case2-a.glb";
    const urlB = "/mock/w19-case2-b.glb";
    loadSpy.mockResolvedValueOnce(gltf(rigA.root)).mockResolvedValueOnce(gltf(rigB.root));

    const pA = await loadPerson(urlA, { realism: false });
    const pB = await loadPerson(urlB, { realism: false });
    disposePersonClone(pA);
    disposePersonClone(pB);
    expect([rigA.bodyMap.closed.count, rigA.headMap.closed.count]).toEqual([0, 0]);
    expect([rigB.bodyMap.closed.count, rigB.headMap.closed.count]).toEqual([0, 0]);

    releasePeople(urlA);
    expect([rigA.bodyMap.closed.count, rigA.headMap.closed.count]).toEqual([1, 1]);
    expect([rigB.bodyMap.closed.count, rigB.headMap.closed.count]).toEqual([0, 0]);

    releasePeople();
    expect([rigB.bodyMap.closed.count, rigB.headMap.closed.count]).toEqual([1, 1]);
  });

  test("Edge case 3: live sibling actor p2 prevents bitmap close on clearSharedPersonTextures(url) and closes once when p2 disposes", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");
    const url = "/mock/w19-case3-shared.glb";
    const rig1 = makeBitmapActorRig("W19Case3");
    const rig2 = makeBitmapActorRig("W19Case3");
    loadSpy.mockResolvedValueOnce(gltf(rig1.root)).mockResolvedValueOnce(gltf(rig2.root));

    const p1 = await loadPerson(url, { realism: false });
    const p2 = await loadPerson(url, { realism: false });
    expect(rig2.bodyMap.tex.source).toBe(rig1.bodyMap.tex.source);
    expect(rig2.headMap.tex.source).toBe(rig1.headMap.tex.source);
    expect([rig2.bodyMap.closed.count, rig2.headMap.closed.count]).toEqual([1, 1]);
    expect([rig1.bodyMap.closed.count, rig1.headMap.closed.count]).toEqual([0, 0]);

    disposePersonClone(p1);
    expect([rig1.bodyMap.state.count, rig1.bodyMap.closed.count]).toEqual([1, 0]);
    expect([rig1.headMap.state.count, rig1.headMap.closed.count]).toEqual([1, 0]);

    clearSharedPersonTextures(url);
    expect(hasSharedPersonTextureSource(rig1.bodyMap.tex.source)).toBe(false);
    expect([rig1.bodyMap.closed.count, rig1.headMap.closed.count]).toEqual([0, 0]);

    disposePersonClone(p2);
    expect([rig1.bodyMap.closed.count, rig1.headMap.closed.count]).toEqual([1, 1]);

    const urlBoth = "/mock/w19-case3-both.glb";
    const rig3 = makeBitmapActorRig("W19Case3Both");
    const rig4 = makeBitmapActorRig("W19Case3Both");
    loadSpy.mockResolvedValueOnce(gltf(rig3.root)).mockResolvedValueOnce(gltf(rig4.root));
    const p3 = await loadPerson(urlBoth, { realism: false });
    const p4 = await loadPerson(urlBoth, { realism: false });
    disposePersonClone(p3);
    disposePersonClone(p4);
    expect([rig3.bodyMap.closed.count, rig3.headMap.closed.count]).toEqual([0, 0]);
    clearSharedPersonTextures(urlBoth);
    expect([rig3.bodyMap.closed.count, rig3.headMap.closed.count]).toEqual([1, 1]);
  });

  test("Edge case 4: external dedupPersonTextures without disposePersonClone never closes bitmap on clearSharedPersonTextures", () => {
    const texA = makeBitmapTex("W19ManualA");
    const texB = makeBitmapTex("W19ManualB");
    const manualA = makeManualRoot("W19ManualA", texA.tex);
    const manualB = makeManualRoot("W19ManualB", texB.tex);

    dedupPersonTextures(manualA.root, "/mock/w19-manual-a.glb");
    dedupPersonTextures(manualB.root, "/mock/w19-manual-b.glb");
    expect(hasSharedPersonTextureSource(texA.tex.source)).toBe(true);
    expect(hasSharedPersonTextureSource(texB.tex.source)).toBe(true);

    clearSharedPersonTextures("/mock/w19-manual-a.glb");
    expect(hasSharedPersonTextureSource(texA.tex.source)).toBe(false);
    expect(texA.closed.count).toBe(0);

    clearSharedPersonTextures();
    expect(hasSharedPersonTextureSource(texB.tex.source)).toBe(false);
    expect(texB.closed.count).toBe(0);

    manualA.mesh.geometry.dispose();
    manualA.mat.dispose();
    texA.tex.dispose();
    manualB.mesh.geometry.dispose();
    manualB.mat.dispose();
    texB.tex.dispose();
  });

  test("Edge case 5: same source under two URL prefixes stays open when only one prefix is cleared, then closes on the second", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");
    const urlA = "/mock/w19-dual-a.glb";
    const urlB = "/mock/w19-dual-b.glb";
    const rigA = makeBitmapActorRig("W19DualA");
    loadSpy.mockResolvedValueOnce(gltf(rigA.root));

    const pA = await loadPerson(urlA, { realism: false });
    const aliasBodyTex = makeBitmapTex("W19AliasBody", rigA.bodyMap.tex.source);
    const aliasHeadTex = makeBitmapTex("W19AliasHead", rigA.headMap.tex.source);
    const alias = makeManualRoot("W19Alias", aliasBodyTex.tex, aliasHeadTex.tex);
    dedupPersonTextures(alias.root, urlB);

    disposePersonClone(pA);
    expect([rigA.bodyMap.closed.count, rigA.headMap.closed.count]).toEqual([0, 0]);

    clearSharedPersonTextures(urlA);
    expect(hasSharedPersonTextureSource(rigA.bodyMap.tex.source)).toBe(true);
    expect(hasSharedPersonTextureSource(rigA.headMap.tex.source)).toBe(true);
    expect([rigA.bodyMap.closed.count, rigA.headMap.closed.count]).toEqual([0, 0]);

    clearSharedPersonTextures(urlB);
    expect(hasSharedPersonTextureSource(rigA.bodyMap.tex.source)).toBe(false);
    expect(hasSharedPersonTextureSource(rigA.headMap.tex.source)).toBe(false);
    expect([rigA.bodyMap.closed.count, rigA.headMap.closed.count]).toEqual([1, 1]);

    alias.mesh.geometry.dispose();
    alias.mat.dispose();
    aliasBodyTex.tex.dispose();
    aliasHeadTex.tex.dispose();
  });

  test("disposeDroppedPersonTextures and disposeCachedPersonScenes defer close when shared and skip defer while stillUsed/keepSources retain the source", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync");
    const dropUrl = "/mock/w19-drop.glb";
    const dropRig = makeBitmapActorRig("W19Drop");
    loadSpy.mockResolvedValueOnce(gltf(dropRig.root));
    const pDrop = await loadPerson(dropUrl, { realism: false });

    expect(disposeDroppedPersonTextures([dropRig.bodyMap.tex], new Set())).toBe(1);
    expect([dropRig.bodyMap.state.count, dropRig.bodyMap.closed.count]).toEqual([1, 0]);

    clearSharedPersonTextures(dropUrl);
    expect(dropRig.bodyMap.closed.count).toBe(1);
    expect(dropRig.headMap.closed.count).toBe(0);
    disposePersonClone(pDrop);
    expect(dropRig.headMap.closed.count).toBe(1);

    const sharedSrcTex1 = makeBitmapTex("W19StillUsed1");
    const sharedSrcTex2 = makeBitmapTex("W19StillUsed2", sharedSrcTex1.tex.source);
    const manualDrop = makeManualRoot("W19ManualDrop", sharedSrcTex1.tex, sharedSrcTex2.tex);
    dedupPersonTextures(manualDrop.root, "/mock/w19-still-used.glb");
    expect(disposeDroppedPersonTextures([sharedSrcTex1.tex], new Set([sharedSrcTex2.tex]))).toBe(1);
    clearSharedPersonTextures("/mock/w19-still-used.glb");
    expect(sharedSrcTex1.closed.count).toBe(0);
    manualDrop.mesh.geometry.dispose();
    manualDrop.mat.dispose();
    sharedSrcTex2.tex.dispose();

    const cachedTex = makeBitmapTex("W19CachedEvict");
    const cachedScene = makeManualRoot("W19CachedEvict", cachedTex.tex);
    dedupPersonTextures(cachedScene.root, "/mock/w19-cached-evict.glb");
    disposeCachedPersonScenes([cachedScene.root], []);
    expect([cachedTex.state.count, cachedTex.closed.count]).toEqual([1, 0]);
    clearSharedPersonTextures("/mock/w19-cached-evict.glb");
    expect(cachedTex.closed.count).toBe(1);

    const keptTexA = makeBitmapTex("W19CachedKeepA");
    const keptTexB = makeBitmapTex("W19CachedKeepB", keptTexA.tex.source);
    const evictedScene = makeManualRoot("W19EvictedKeep", keptTexA.tex);
    const keepScene = makeManualRoot("W19KeepScene", keptTexB.tex);
    dedupPersonTextures(evictedScene.root, "/mock/w19-cached-keep.glb");
    disposeCachedPersonScenes([evictedScene.root], [keepScene.root]);
    expect([keptTexA.state.count, keptTexA.closed.count]).toEqual([1, 0]);
    clearSharedPersonTextures("/mock/w19-cached-keep.glb");
    expect(keptTexA.closed.count).toBe(0);
    keepScene.mesh.geometry.dispose();
    keepScene.mat.dispose();
    keptTexB.tex.dispose();
  });
});
