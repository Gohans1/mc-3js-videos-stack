import { afterEach, describe, expect, test } from "bun:test";
import * as THREE from "three";

import { createFlagCloth, createVerticalBanner } from "../src/cloth";
import { createWarningSign } from "../src/documents";
import { createDeskPhone, createKeyboardMouse, createMonitor } from "../src/electronics";
import { createBraidedCord } from "../src/hardware";
import { createDiamondRug, createLampShade } from "../src/home";
import {
  borrowPbrDetailMaps,
  clearMaterialCache,
  getMaterialCacheStats,
  pbrFabric,
  pbrLeather,
  setBundledTextureLoaderForTest,
} from "../src/materials";
import { createBookcase } from "../src/office";
import {
  clearSharedPropCache,
  disposeObject3D,
  mountOrFallback,
} from "../src/shared";
import { createBarricade, createSpeedHump } from "../src/street";
import { createInsectSwarm } from "../src/swarm";

function trackDispose(res: THREE.EventDispatcher<{ dispose: unknown }>): { count: number } {
  const rec = { count: 0 };
  res.addEventListener("dispose", () => {
    rec.count += 1;
  });
  return rec;
}

describe("Wave-8 film-props VRAM & UAF fixes", () => {
  afterEach(() => {
    setBundledTextureLoaderForTest(null);
    clearMaterialCache();
  });

  test("Issue 1: all 10 prop call sites retain copied procedural fallback maps when bundled textures finish loading", async () => {
    let releaseLoad!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });
    setBundledTextureLoaderForTest(async () => {
      await gate;
      const tex = new THREE.DataTexture(new Uint8Array([140, 140, 140, 255]), 1, 1);
      tex.needsUpdate = true;
      return tex;
    });

    const flag = createFlagCloth(0.9, 0.6);
    const banner = createVerticalBanner({ width: 0.5, height: 1.2 });
    const sign = createWarningSign({ title: "CAUTION" });
    const cord = createBraidedCord([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.4, 0, 0)]);
    const rug = createDiamondRug({ width: 1.4, depth: 0.9 });
    const shade = createLampShade();
    const bookcase = createBookcase({ shelves: 2 });
    const barricade = createBarricade();
    const hump = createSpeedHump({ width: 1.2, length: 0.5 });
    const swarm = createInsectSwarm({ count: 4 });

    const signFace = sign.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.geometry instanceof THREE.PlaneGeometry,
    )!;
    const rugMesh = rug.group.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && (c.material as THREE.Material).name === "WoolRug",
    )!;
    const shadeMesh = shade.group.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && (c.material as THREE.Material).name === "LampShade",
    )!;
    const booksMesh = bookcase.children.find(
      (c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh,
    )!;
    const barricadeBoard = barricade.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && Array.isArray(c.material),
    )!;
    const humpMesh = hump.group.getObjectByName("SpeedHump") as THREE.Mesh;
    const swarmBodies = swarm.group.getObjectByName("InsectBodies") as THREE.InstancedMesh;
    const bannerCloth = banner.group.children.find(
      (c): c is THREE.Mesh =>
        c instanceof THREE.Mesh && c.material instanceof THREE.MeshPhysicalMaterial,
    )!;

    const liveMaterials: THREE.MeshStandardMaterial[] = [
      flag.mesh.material as THREE.MeshPhysicalMaterial,
      bannerCloth.material as THREE.MeshPhysicalMaterial,
      signFace.material as THREE.MeshStandardMaterial,
      cord.material as THREE.MeshPhysicalMaterial,
      rugMesh.material as THREE.MeshStandardMaterial,
      shadeMesh.material as THREE.MeshStandardMaterial,
      booksMesh.material as THREE.MeshStandardMaterial,
      (barricadeBoard.material as THREE.Material[])[4] as THREE.MeshStandardMaterial,
      humpMesh.material as THREE.MeshStandardMaterial,
      swarmBodies.material as THREE.MeshPhysicalMaterial,
    ];

    const trackers = liveMaterials.flatMap((mat) => {
      expect(mat.bumpMap).toBeInstanceOf(THREE.CanvasTexture);
      const list = [{ mat, slot: "bumpMap" as const, count: trackDispose(mat.bumpMap!) }];
      if (mat.roughnessMap) {
        list.push({ mat, slot: "roughnessMap" as const, count: trackDispose(mat.roughnessMap) });
      }
      return list;
    });

    releaseLoad();
    for (let i = 0; i < 10; i++) await Promise.resolve();

    for (const entry of trackers) {
      expect(entry.count.count).toBe(0);
    }

    flag.dispose();
    banner.dispose();
    disposeObject3D(sign);
    cord.geometry.dispose();
    (cord.material as THREE.Material).dispose();
    rug.dispose();
    shade.dispose();
    disposeObject3D(bookcase);
    disposeObject3D(barricade);
    disposeObject3D(hump.group);
    swarm.dispose();
  });

  test("Issue 1: borrowPbrDetailMaps forwards normalMap and roughness when bundled textures are already loaded", async () => {
    setBundledTextureLoaderForTest(async () => {
      const tex = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
      tex.needsUpdate = true;
      return tex;
    });

    const warmup = pbrFabric({ resolution: 64 });
    for (let i = 0; i < 8; i++) await Promise.resolve();
    warmup.dispose();

    const bundledFabric = pbrFabric({ repeat: [3, 2], roughness: 0.85, resolution: 64 });
    expect(bundledFabric.normalMap).not.toBeNull();
    expect(bundledFabric.bumpMap).toBeNull();

    const target = new THREE.MeshPhysicalMaterial({ roughness: 1.0 });
    borrowPbrDetailMaps(target, bundledFabric, { roughnessMap: true });

    expect(target.normalMap).toBe(bundledFabric.normalMap);
    expect(target.normalScale.x).toBeCloseTo(bundledFabric.normalScale.x, 5);
    expect(target.bumpMap).toBeNull();
    expect(target.roughnessMap).toBeNull();
    expect(target.roughness).toBeCloseTo(0.85, 5);

    bundledFabric.dispose();
    target.dispose();
  });

  test("Issue 2: clearMaterialCache during in-flight loadBundledTexture disposes stale texture and does not repopulate cache", async () => {
    let releaseLoad!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });
    const created: Array<{ tex: THREE.Texture; disposed: { count: number } }> = [];
    setBundledTextureLoaderForTest(async () => {
      await gate;
      const tex = new THREE.DataTexture(new Uint8Array([90, 100, 110, 255]), 1, 1);
      tex.needsUpdate = true;
      created.push({ tex, disposed: trackDispose(tex) });
      return tex;
    });

    const mat = pbrLeather({ resolution: 64 });
    await Promise.resolve();
    clearMaterialCache();

    releaseLoad();
    for (let i = 0; i < 8; i++) await Promise.resolve();

    expect(created.length).toBeGreaterThan(0);
    for (const entry of created) {
      expect(entry.disposed.count).toBe(1);
    }
    expect(getMaterialCacheStats().bundledLoaded).toBe(0);
    mat.dispose();
  });

  test("Issue 3: mountOrFallback marks cloned SkinnedMesh skeletons owned and disposeObject3D disposes them without harming source template", () => {
    const template = new THREE.Group();
    const bone = new THREE.Bone();
    const geo = new THREE.BoxGeometry(0.2, 0.4, 0.2);
    const pos = geo.attributes.position!;
    const skinIndex = new Uint16Array(pos.count * 4);
    const skinWeight = new Float32Array(pos.count * 4);
    for (let i = 0; i < pos.count; i++) skinWeight[i * 4] = 1;
    geo.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
    geo.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));
    const mat = new THREE.MeshStandardMaterial({ color: "#778899" });
    const skinned = new THREE.SkinnedMesh(geo, mat);
    skinned.add(bone);
    skinned.bind(new THREE.Skeleton([bone]));
    template.add(skinned);

    skinned.skeleton.computeBoneTexture();
    const sourceSkeletonDisposed = trackDispose(skinned.skeleton.boneTexture!);

    const mounted = mountOrFallback(template, 1.0, () => new THREE.Group());
    const clonedSkinned = mounted.getObjectByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh;
    expect(clonedSkinned).toBeDefined();
    expect(clonedSkinned.userData?.ownedSkeleton).toBe(true);
    expect(clonedSkinned.skeleton).not.toBe(skinned.skeleton);

    clonedSkinned.skeleton.computeBoneTexture();
    const clonedSkeletonDisposed = trackDispose(clonedSkinned.skeleton.boneTexture!);

    disposeObject3D(mounted);
    expect(clonedSkeletonDisposed.count).toBe(1);
    expect(sourceSkeletonDisposed.count).toBe(0);

    const ownedRoot = new THREE.Group();
    const ownedBone = new THREE.Bone();
    const ownedSkinned = new THREE.SkinnedMesh(
      new THREE.BoxGeometry(0.1, 0.1, 0.1),
      new THREE.MeshStandardMaterial(),
    );
    ownedSkinned.add(ownedBone);
    ownedSkinned.bind(new THREE.Skeleton([ownedBone]));
    ownedRoot.add(ownedSkinned);
    ownedSkinned.skeleton.computeBoneTexture();
    const ownedSkeletonDisposed = trackDispose(ownedSkinned.skeleton.boneTexture!);

    disposeObject3D(ownedRoot);
    expect(ownedSkeletonDisposed.count).toBe(1);

    skinned.skeleton.dispose();
    geo.dispose();
    mat.dispose();
  });

  test("Issue 4: electronics shared canvas textures use shared cache, key monitors by aspect, and dispose on clearSharedPropCache", () => {
    const phone = createDeskPhone();
    const monWide = createMonitor({ width: 0.64, height: 0.36 });
    const monTall = createMonitor({ width: 0.4, height: 0.4 });
    const kbAnsi = createKeyboardMouse({ layout: "ansi" });

    let phoneTex!: THREE.Texture;
    phone.group.traverse((c) => {
      if (c instanceof THREE.Mesh && c.geometry instanceof THREE.PlaneGeometry) {
        phoneTex = (c.material as THREE.MeshPhysicalMaterial).emissiveMap!;
      }
    });
    expect(phoneTex).toBeInstanceOf(THREE.CanvasTexture);
    const wideTex = (monWide.screen.material as THREE.MeshPhysicalMaterial).emissiveMap!;
    const tallTex = (monTall.screen.material as THREE.MeshPhysicalMaterial).emissiveMap!;
    const kbMesh = kbAnsi.group.getObjectByName("Keyboard")!.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.geometry instanceof THREE.PlaneGeometry,
    )!;
    const kbTex = (kbMesh.material as THREE.MeshStandardMaterial).map!;

    expect(wideTex).not.toBe(tallTex);
    const phoneDisposed = trackDispose(phoneTex);
    const wideDisposed = trackDispose(wideTex);
    const tallDisposed = trackDispose(tallTex);
    const kbDisposed = trackDispose(kbTex);

    phone.dispose();
    monWide.dispose();
    monTall.dispose();
    kbAnsi.dispose();

    expect(phoneDisposed.count).toBe(0);
    expect(wideDisposed.count).toBe(0);
    expect(tallDisposed.count).toBe(0);
    expect(kbDisposed.count).toBe(0);

    clearSharedPropCache();

    expect(phoneDisposed.count).toBe(1);
    expect(wideDisposed.count).toBe(1);
    expect(tallDisposed.count).toBe(1);
    expect(kbDisposed.count).toBe(1);
  });
});
