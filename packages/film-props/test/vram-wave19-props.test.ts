import { afterEach, describe, expect, test } from "bun:test";
import * as THREE from "three";

import { createFlagCloth } from "../src/cloth";
import { createKamidana, createRollerBlinds } from "../src/home";
import {
  borrowPbrDetailMaps,
  cancelPendingTextureUpgrade,
  clearMaterialCache,
  getMaterialCacheStats,
  pbrCeramic,
  pbrConcrete,
  pbrFabric,
  pbrPaintedMetal,
  pbrPaper,
  pbrPlastic,
  setBundledTextureLoaderForTest,
} from "../src/materials";
import { createTableSign } from "../src/office";
import { createForestClearingSet } from "../src/sets/forest-clearing";
import { createLivingRoomHomeSet } from "../src/sets/living-room-home";
import { createMangroveRiverSet } from "../src/sets/mangrove-river";
import { createPoliceStationSet } from "../src/sets/police-station";
import { createSavannaEnclosureSet } from "../src/sets/savanna-enclosure";
import {
  clearSharedPropCache,
  cloneBorrowedMaterial,
  cloneBorrowedModel,
  disposeObject3D,
  isMarkedShared,
} from "../src/shared";
import { createSwampDriftLogProp } from "../src/swamp";

interface Spies {
  allocatedGeos: Set<THREE.BufferGeometry>;
  disposedGeos: Set<THREE.BufferGeometry>;
  allocatedMats: Set<THREE.Material>;
  disposedMats: Set<THREE.Material>;
  disposedTexs: Set<THREE.Texture>;
  clonedTexs: THREE.Texture[];
}

function withThreeSpies<T>(fn: (s: Spies) => T): T {
  const prevGeoDispose = THREE.BufferGeometry.prototype.dispose;
  const prevGeoSetAttr = THREE.BufferGeometry.prototype.setAttribute;
  const prevGeoClone = THREE.BufferGeometry.prototype.clone;
  const prevMatDispose = THREE.Material.prototype.dispose;
  const prevMatSetValues = THREE.Material.prototype.setValues;
  const prevTexDispose = THREE.Texture.prototype.dispose;
  const prevTexClone = THREE.Texture.prototype.clone;

  const allocatedGeos = new Set<THREE.BufferGeometry>();
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const allocatedMats = new Set<THREE.Material>();
  const disposedMats = new Set<THREE.Material>();
  const disposedTexs = new Set<THREE.Texture>();
  const clonedTexs: THREE.Texture[] = [];

  THREE.BufferGeometry.prototype.setAttribute = function (name, attr) {
    allocatedGeos.add(this);
    return prevGeoSetAttr.call(this, name, attr);
  };
  THREE.BufferGeometry.prototype.clone = function () {
    const out = prevGeoClone.call(this);
    allocatedGeos.add(out);
    return out;
  };
  THREE.BufferGeometry.prototype.dispose = function () {
    disposedGeos.add(this);
    return prevGeoDispose.call(this);
  };
  THREE.Material.prototype.setValues = function (values) {
    allocatedMats.add(this);
    return prevMatSetValues.call(this, values);
  };
  THREE.Material.prototype.dispose = function () {
    disposedMats.add(this);
    return prevMatDispose.call(this);
  };
  THREE.Texture.prototype.dispose = function () {
    disposedTexs.add(this);
    return prevTexDispose.call(this);
  };
  THREE.Texture.prototype.clone = function () {
    const out = prevTexClone.call(this);
    clonedTexs.push(out);
    return out;
  };

  const restore = (): void => {
    THREE.BufferGeometry.prototype.dispose = prevGeoDispose;
    THREE.BufferGeometry.prototype.setAttribute = prevGeoSetAttr;
    THREE.BufferGeometry.prototype.clone = prevGeoClone;
    THREE.Material.prototype.dispose = prevMatDispose;
    THREE.Material.prototype.setValues = prevMatSetValues;
    THREE.Texture.prototype.dispose = prevTexDispose;
    THREE.Texture.prototype.clone = prevTexClone;
  };

  try {
    const result = fn({ allocatedGeos, disposedGeos, allocatedMats, disposedMats, disposedTexs, clonedTexs });
    if (result instanceof Promise) {
      return result.finally(restore) as T;
    }
    restore();
    return result;
  } catch (err) {
    restore();
    throw err;
  }
}

function undisposed<T extends { userData?: Record<string, unknown> }>(
  allocated: Set<T>,
  disposed: Set<T>,
): T[] {
  return [...allocated].filter((item) => !isMarkedShared(item) && !disposed.has(item));
}

function trackDispose(res: THREE.EventDispatcher<{ dispose: unknown }>): { count: number } {
  const rec = { count: 0 };
  res.addEventListener("dispose", () => { rec.count += 1; });
  return rec;
}

function makeSkinnedTemplate(name: string): {
  root: THREE.Group;
  skeleton: THREE.Skeleton;
  boneTexDisposed: { count: number };
  cleanup: () => void;
} {
  const root = new THREE.Group();
  root.name = name;
  const bone = new THREE.Bone();
  const geo = new THREE.BoxGeometry(0.4, 0.8, 0.4);
  const count = geo.attributes.position!.count;
  const skinWeight = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) skinWeight[i * 4] = 1;
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(new Uint16Array(count * 4), 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));
  const mat = new THREE.MeshStandardMaterial({ color: "#7a6f62" });
  const skinned = new THREE.SkinnedMesh(geo, mat);
  skinned.name = `${name}_Skinned`;
  skinned.add(bone);
  const skeleton = new THREE.Skeleton([bone]);
  skinned.bind(skeleton);
  skeleton.computeBoneTexture();
  const boneTexDisposed = trackDispose(skeleton.boneTexture!);
  root.add(skinned);
  return { root, skeleton, boneTexDisposed, cleanup: () => { skeleton.dispose(); geo.dispose(); mat.dispose(); } };
}

function collectClonedSkeletonTrackers(
  container: THREE.Object3D,
  sourceSkeleton: THREE.Skeleton,
): { count: number }[] {
  const trackers: { count: number }[] = [];
  const seen = new Set<THREE.Skeleton>();
  container.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh) {
      expect(obj.userData.borrowedResources).toBe(true);
      expect(obj.userData.ownedSkeleton).toBe(true);
      expect(obj.skeleton).not.toBe(sourceSkeleton);
      if (!seen.has(obj.skeleton)) {
        seen.add(obj.skeleton);
        obj.skeleton.computeBoneTexture();
        trackers.push(trackDispose(obj.skeleton.boneTexture!));
      }
    }
  });
  return trackers;
}

function installDeferredBundledLoader(): () => void {
  let releaseLoad!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseLoad = resolve;
  });
  setBundledTextureLoaderForTest(async () => {
    await gate;
    const tex = new THREE.DataTexture(new Uint8Array([150, 150, 150, 255]), 1, 1);
    tex.needsUpdate = true;
    return tex;
  });
  return releaseLoad;
}

describe("Wave-19 VRAM & lifecycle regression fixes (film-props)", () => {
  afterEach(() => {
    setBundledTextureLoaderForTest(null);
    clearSharedPropCache();
    clearMaterialCache();
  });

  test("1a: disposeObject3D evicts solo pending fallback textures and prevents post-dispose upgrade and repeat-clone allocation", async () => {
    const releaseLoad = installDeferredBundledLoader();

    const deadMat = pbrConcrete({ color: "#808284", repeat: [4, 5], resolution: 64 });
    const initialMap = deadMat.map;
    expect(initialMap).toBeInstanceOf(THREE.CanvasTexture);
    const deadMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), deadMat);
    const mapDisposed = trackDispose(initialMap!);

    expect(getMaterialCacheStats().trackedTextures).toBeGreaterThan(0);
    disposeObject3D(deadMesh);
    expect(mapDisposed.count).toBe(1);
    expect(getMaterialCacheStats().trackedTextures).toBe(0);
    expect(getMaterialCacheStats().baseMapBump).toBe(0);
    expect(getMaterialCacheStats().roughness).toBe(0);
    expect(getMaterialCacheStats().repeatTriplet).toBe(0);

    const liveRepeat = pbrConcrete({ color: "#66686a", repeat: [6, 7], resolution: 64 });
    await withThreeSpies(async ({ clonedTexs }) => {
      const clonesBefore = clonedTexs.length;
      releaseLoad();
      for (let i = 0; i < 10; i++) await Promise.resolve();
      expect(deadMat.map).toBe(initialMap);
      expect(deadMat.normalMap).toBeNull();
      const postFlushClones = clonedTexs.slice(clonesBefore);
      expect(postFlushClones.some((t) => t.repeat.x === 6 && t.repeat.y === 7)).toBe(true);
      expect(postFlushClones.some((t) => t.repeat.x === 4 && t.repeat.y === 5)).toBe(false);
    });
    liveRepeat.dispose();
  });

  test("1b: releasing a disposed material keeps shared fallbacks alive for live clones, borrowPbrDetailMaps targets, and cancelPendingTextureUpgrade callers", async () => {
    const releaseLoad = installDeferredBundledLoader();

    const deadMat = pbrConcrete({ color: "#787a7c", repeat: [3, 3], resolution: 64 });
    const liveClone = cloneBorrowedMaterial(deadMat);
    const liveCloneMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), liveClone);
    const cloneMapDisposed = trackDispose(liveClone.map!);

    const deadMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), deadMat);
    disposeObject3D(deadMesh);
    expect(cloneMapDisposed.count).toBe(0);

    const fabricSrc = pbrFabric({ color: "#a49c90", repeat: [2, 2], resolution: 64 });
    const srcMapDisposed = trackDispose(fabricSrc.map!);
    const borrowTarget = new THREE.MeshPhysicalMaterial({ color: "#ffffff" });
    borrowPbrDetailMaps(borrowTarget, fabricSrc, { roughnessMap: true });
    const targetBumpDisposed = trackDispose(borrowTarget.bumpMap!);
    const targetRoughDisposed = trackDispose(borrowTarget.roughnessMap!);
    fabricSrc.dispose();
    expect(srcMapDisposed.count).toBe(1);
    expect(targetBumpDisposed.count).toBe(0);
    expect(targetRoughDisposed.count).toBe(0);

    const blinds = createRollerBlinds({ resolution: 64, seed: 42 });
    const blindBumpDisposed = trackDispose(blinds.material.bumpMap!);
    const blindRoughDisposed = trackDispose(blinds.material.roughnessMap!);
    cancelPendingTextureUpgrade(blinds.material);
    expect(blindBumpDisposed.count).toBe(0);
    expect(blindRoughDisposed.count).toBe(0);

    const flag = createFlagCloth(0.8, 0.5);
    const flagBumpDisposed = trackDispose(flag.mesh.material.bumpMap!);

    releaseLoad();
    for (let i = 0; i < 10; i++) await Promise.resolve();

    expect(cloneMapDisposed.count).toBe(0);
    expect(targetBumpDisposed.count).toBe(0);
    expect(targetRoughDisposed.count).toBe(0);
    expect(blindBumpDisposed.count).toBe(0);
    expect(blindRoughDisposed.count).toBe(0);
    expect(flagBumpDisposed.count).toBe(0);

    disposeObject3D(liveCloneMesh);
    expect(cloneMapDisposed.count).toBe(1);
    disposeObject3D(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), borrowTarget));
    expect(targetBumpDisposed.count).toBe(1);
    expect(targetRoughDisposed.count).toBe(1);
    blinds.dispose();
    expect(blindBumpDisposed.count).toBe(1);
    expect(blindRoughDisposed.count).toBe(1);
    flag.dispose();
    expect(flagBumpDisposed.count).toBe(1);
  });

  test("1c: post-load partial-bundled materials and non-fallback clones/borrowers never cause premature live texture eviction", async () => {
    const releaseLoad = installDeferredBundledLoader();

    const pm1 = pbrPaintedMetal({ color: "#284478", resolution: 64 });
    const pf1 = pbrFabric({ color: "#a04040", pattern: "stripe", resolution: 64 });
    const pmRep1 = pbrPaintedMetal({ color: "#345678", repeat: [1, 1], resolution: 64 });

    releaseLoad();
    for (let i = 0; i < 10; i++) await Promise.resolve();

    const pm2 = pbrPaintedMetal({ color: "#284478", resolution: 64 });
    const pf2 = pbrFabric({ color: "#a04040", pattern: "stripe", resolution: 64 });
    const pmRep2 = pbrPaintedMetal({ color: "#345678", repeat: [2, 2], resolution: 64 });
    expect(pm2.map).toBe(pm1.map);
    expect(pf2.map).toBe(pf1.map);

    const liveTrackers = [
      trackDispose(pm2.map!),
      trackDispose(pm2.roughnessMap!),
      trackDispose(pf2.map!),
      trackDispose(pf2.roughnessMap!),
      trackDispose(pmRep1.map!),
    ];
    pm1.dispose();
    pf1.dispose();
    pmRep1.dispose();
    for (const tr of liveTrackers) expect(tr.count).toBe(0);

    pm2.dispose();
    pf2.dispose();
    pmRep2.dispose();
    for (const tr of liveTrackers) expect(tr.count).toBe(1);

    const plasticSrc = pbrPlastic({ color: "#336699", resolution: 64 });
    const paperSrc = pbrPaper({ color: "#d4ceb8", resolution: 64 });
    const ceramicShared = pbrCeramic({ color: "#e8e4dc", shared: true, resolution: 64 });
    const nonFallbackTrackers = [
      trackDispose(plasticSrc.map!),
      trackDispose(plasticSrc.roughnessMap!),
      trackDispose(plasticSrc.bumpMap!),
      trackDispose(paperSrc.bumpMap!),
      trackDispose(ceramicShared.map!),
    ];
    const plasticClone = cloneBorrowedMaterial(plasticSrc);
    const ceramicClone = cloneBorrowedMaterial(ceramicShared);
    const paperTarget = new THREE.MeshStandardMaterial();
    borrowPbrDetailMaps(paperTarget, paperSrc);
    plasticClone.dispose();
    ceramicClone.dispose();
    paperTarget.dispose();
    for (const tr of nonFallbackTrackers) expect(tr.count).toBe(0);
    plasticSrc.dispose();
    paperSrc.dispose();
  });

  test("2a: cloneBorrowedModel and swamp/mangrove sites own cloned skeletons and spare source skeletons", async () => {
    const directSrc = makeSkinnedTemplate("DirectSrc");
    const cloned = cloneBorrowedModel(directSrc.root);
    const directTrackers = collectClonedSkeletonTrackers(cloned, directSrc.skeleton);
    expect(directTrackers).toHaveLength(1);
    disposeObject3D(cloned);
    expect(directTrackers[0]!.count).toBe(1);
    expect(directSrc.boneTexDisposed.count).toBe(0);
    directSrc.cleanup();

    const swampSrc = makeSkinnedTemplate("SwampLogSrc");
    const swampProp = createSwampDriftLogProp({ model: swampSrc.root, showWaterBase: false });
    const swampTrackers = collectClonedSkeletonTrackers(swampProp.group, swampSrc.skeleton);
    expect(swampTrackers).toHaveLength(1);
    swampProp.dispose();
    expect(swampTrackers[0]!.count).toBe(1);
    expect(swampSrc.boneTexDisposed.count).toBe(0);
    swampSrc.cleanup();

    const trunkSrc = makeSkinnedTemplate("MangroveTrunkSrc");
    const mangrove = await createMangroveRiverSet({
      deadTrunk: true,
      models: { deadTrunk: trunkSrc.root },
      egrets: false,
      birdFlock: false,
      mudLitter: false,
      driftingLeaves: false,
    });
    const mangroveTrackers = collectClonedSkeletonTrackers(mangrove.group, trunkSrc.skeleton);
    expect(mangroveTrackers).toHaveLength(1);
    mangrove.dispose();
    expect(mangroveTrackers[0]!.count).toBe(1);
    expect(trunkSrc.boneTexDisposed.count).toBe(0);
    trunkSrc.cleanup();
  });

  test("2b: savanna-enclosure, forest-clearing, and living-room-home cloneBorrowedModel sites dispose cloned skeletons", async () => {
    const savBoulder = makeSkinnedTemplate("SavBoulder");
    const savSlab = makeSkinnedTemplate("SavSlab");
    const savanna = await createSavannaEnclosureSet({
      models: { boulder: savBoulder.root, slab: savSlab.root },
      hose: false,
      waterJet: false,
      steak: false,
    });
    const savTrackers = collectClonedSkeletonTrackers(savanna.parts.boulders, savBoulder.skeleton);
    expect(savTrackers.length).toBeGreaterThanOrEqual(2);
    savanna.dispose();
    for (const tr of savTrackers) expect(tr.count).toBe(1);
    expect(savBoulder.boneTexDisposed.count).toBe(0);
    expect(savSlab.boneTexDisposed.count).toBe(0);
    savBoulder.cleanup();
    savSlab.cleanup();

    const clrBoulder = makeSkinnedTemplate("ClrBoulder");
    const clrSlab = makeSkinnedTemplate("ClrSlab");
    const clearing = await createForestClearingSet({
      models: { boulder: clrBoulder.root, slab: clrSlab.root },
      camp: false,
      ufo: false,
      fallenLog: false,
    });
    const clrTrackers = collectClonedSkeletonTrackers(clearing.parts.boulders, clrBoulder.skeleton);
    expect(clrTrackers.length).toBeGreaterThanOrEqual(6);
    clearing.dispose();
    for (const tr of clrTrackers) expect(tr.count).toBe(1);
    expect(clrBoulder.boneTexDisposed.count).toBe(0);
    expect(clrSlab.boneTexDisposed.count).toBe(0);
    clrBoulder.cleanup();
    clrSlab.cleanup();

    const booksSrc = makeSkinnedTemplate("BooksSrc");
    const loungeSrc = makeSkinnedTemplate("LoungeSrc");
    const living = await createLivingRoomHomeSet({
      models: { books: booksSrc.root, loungeChair: loungeSrc.root },
      exterior: false,
      hearts: false,
    });
    const livingTrackers = collectClonedSkeletonTrackers(living.parts.furniture, booksSrc.skeleton);
    expect(livingTrackers).toHaveLength(4);
    living.dispose();
    for (const tr of livingTrackers) expect(tr.count).toBe(1);
    expect(booksSrc.boneTexDisposed.count).toBe(0);
    expect(loungeSrc.boneTexDisposed.count).toBe(0);
    booksSrc.cleanup();
    loungeSrc.cleanup();
  }, 20000);

  test("3: createPoliceStationSet skips graniteMat when exterior is false and disposes cleanly for both paths", () => {
    const isGraniteMat = (m: THREE.Material): boolean =>
      m instanceof THREE.MeshStandardMaterial && m.map instanceof THREE.Texture && m.map.repeat.x === 4 && m.map.repeat.y === 4;
    const undisposedPbr = (alloc: Set<THREE.Material>, disp: Set<THREE.Material>): THREE.Material[] =>
      undisposed(alloc, disp).filter((m) => m instanceof THREE.MeshStandardMaterial);

    withThreeSpies(({ allocatedMats, disposedMats }) => {
      const station = createPoliceStationSet({ exterior: false, storeys: 1 });
      expect(station.parts.exterior.children).toHaveLength(0);
      expect([...allocatedMats].filter(isGraniteMat)).toHaveLength(0);
      station.dispose();
      expect(undisposedPbr(allocatedMats, disposedMats)).toHaveLength(0);
    });

    withThreeSpies(({ allocatedMats, disposedMats }) => {
      const station = createPoliceStationSet({ exterior: true, storeys: 2 });
      expect(station.parts.exterior.children.length).toBeGreaterThan(0);
      const graniteMats = [...allocatedMats].filter(isGraniteMat);
      expect(graniteMats).toHaveLength(1);
      station.dispose();
      expect(disposedMats.has(graniteMats[0]!)).toBe(true);
      expect(undisposedPbr(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });

  test("4: createKamidana skips sakakiMat and leafGeo when sakaki is false and disposes cleanly for both paths", () => {
    const bareGeoCount = withThreeSpies(({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
      const bare = createKamidana({ sakaki: false });
      expect([...allocatedMats].filter((m) => m.name === "SakakiLeaf")).toHaveLength(0);
      const count = allocatedGeos.size;
      bare.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);
      return count;
    });

    withThreeSpies(({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
      const full = createKamidana();
      const sakaki = [...allocatedMats].filter((m) => m.name === "SakakiLeaf");
      expect(sakaki).toHaveLength(1);
      let leafCount = 0;
      full.group.traverse((o) => {
        if (o instanceof THREE.Mesh && o.material === sakaki[0]) leafCount += 1;
      });
      expect(leafCount).toBe(28);
      expect(allocatedGeos.size).toBe(bareGeoCount + 1);
      full.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });

  test("5: createTableSign skips AcrylicStand when style is tent and disposes cleanly for both tent and stand", () => {
    for (const [opts, expectedAcrylic] of [[{ style: "tent", title: "RESERVED" }, 0], [{ title: "RECEPTION" }, 1]] as const) {
      withThreeSpies(({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
        const sign = createTableSign(opts);
        expect([...allocatedMats].filter((m) => m.name === "AcrylicStand")).toHaveLength(expectedAcrylic);
        disposeObject3D(sign);
        expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
        expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);
      });
    }
  });
});
