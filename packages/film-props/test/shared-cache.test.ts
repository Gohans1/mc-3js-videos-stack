import { afterEach, describe, expect, test } from "bun:test";
import * as THREE from "three";
import { createCanvasTexture } from "film-stage/canvas";
import {
  disposeLight as subpathDisposeLight,
  disposeObject3D as subpathDisposeObject3D,
} from "film-props/shared";

import { createWarningSign } from "../src/documents";
import { clearMaterialCache, setBundledTextureLoaderForTest } from "../src/materials";
import {
  cachedCanvasTexture,
  clearSharedPropCache,
  cloneBorrowedMaterial,
  disposeObject3D,
  markShared,
  plainMaterial,
  sharedBoxGeometry,
} from "../src/shared";
import { createScaffoldingBay, createUrbanRoad } from "../src/street";
import { createGarbagePoint } from "../src/urban";

function firstMeshMap(root: THREE.Object3D, meshName?: string): THREE.Texture | null {
  let found: THREE.Texture | null = null;
  root.traverse((obj) => {
    if (found || !(obj instanceof THREE.Mesh)) return;
    if (meshName && obj.name !== meshName) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (mat instanceof THREE.MeshStandardMaterial && mat.map) {
        found = mat.map;
        return;
      }
    }
  });
  return found;
}

describe("film-props/shared caching & disposal", () => {
  afterEach(() => {
    setBundledTextureLoaderForTest(null);
    clearSharedPropCache();
    clearMaterialCache();
  });

  test("cachedCanvasTexture memoizes by key, marks shared, and spares disposal via disposeObject3D", () => {
    let builds = 0;
    const texA = cachedCanvasTexture("test-badge:v1", () => {
      builds++;
      return createCanvasTexture(0.2, 0.2, (ctx, w, h) => {
        ctx.fillStyle = "#446688";
        ctx.fillRect(0, 0, w, h);
      }, { pxPerM: 320, maxPx: 128 });
    });
    const texB = cachedCanvasTexture("test-badge:v1", () => {
      builds++;
      return createCanvasTexture(0.2, 0.2, () => {}, { pxPerM: 320, maxPx: 128 });
    });

    expect(builds).toBe(1);
    expect(texA).toBe(texB);
    expect(texA.userData?.shared).toBe(true);

    let disposed = false;
    texA.addEventListener("dispose", () => {
      disposed = true;
    });
    const geo = sharedBoxGeometry(1, 1, 1);
    let geoDisposed = false;
    geo.addEventListener("dispose", () => {
      geoDisposed = true;
    });
    const mat = plainMaterial("#446688", 0.5, 0.1, { shared: true });
    let matDisposed = false;
    mat.addEventListener("dispose", () => {
      matDisposed = true;
    });

    const ownedSet = new Set<THREE.Texture>([texA]);
    const group = new THREE.Group().add(new THREE.Mesh(geo, mat));
    disposeObject3D(group, ownedSet);

    expect(disposed).toBe(false);
    expect(geoDisposed).toBe(false);
    expect(matDisposed).toBe(false);
  });

  test("plainMaterial defaults to unique instance and reuses flyweight with shared option", () => {
    const u1 = plainMaterial("#4d555e", 0.4, 0);
    const u2 = plainMaterial("#4d555e", 0.4, 0);
    expect(u1).not.toBe(u2);
    expect(u1.userData?.shared).toBeUndefined();

    const m1 = plainMaterial("#4d555e", 0.4, 0, { shared: true });
    const m2 = plainMaterial(0x4d555e, 0.4, 0, { shared: true });
    const m3 = plainMaterial("#4d555e", 0.4, 0, { shared: true, unique: true });

    expect(m1).toBe(m2);
    expect(m3).not.toBe(m1);
    expect(m1.userData?.shared).toBe(true);
    expect(m3.userData?.shared).toBeUndefined();
  });

  test("repeated props reuse cached CanvasTextures without breaking dispose()", () => {
    const s1 = createWarningSign({ title: "CAUTION", symbol: "hazard" });
    const s2 = createWarningSign({ title: "CAUTION", symbol: "hazard" });
    const s1Map = firstMeshMap(s1);
    const s2Map = firstMeshMap(s2);
    expect(s1Map).not.toBeNull();
    expect(s1Map).toBe(s2Map);

    const g1 = createGarbagePoint({ seed: 1 });
    const g2 = createGarbagePoint({ seed: 1 });
    const g1Map = firstMeshMap(g1.group);
    const g2Map = firstMeshMap(g2.group);
    expect(g1Map).not.toBeNull();
    expect(g1Map).toBe(g2Map);
    g1.dispose();
    g2.dispose();

    const sc1 = createScaffoldingBay({ safetyNet: true, pleatedSheet: false });
    const sc2 = createScaffoldingBay({ safetyNet: true, pleatedSheet: false });
    const sc1Map = firstMeshMap(sc1);
    const sc2Map = firstMeshMap(sc2);
    expect(sc1Map).not.toBeNull();
    expect(sc1Map).toBe(sc2Map);
  });

  test("disposeObject3D disposes Light shadow.map, depthTexture, and light while skipping shared/borrowed lights", () => {
    const makeTrackedRig = () => {
      const root = new THREE.Group();
      const point = new THREE.PointLight("#ffffff", 5);
      point.shadow.map = new THREE.WebGLCubeRenderTarget(16);
      point.shadow.map.depthTexture = new THREE.CubeTexture();

      const dir = new THREE.DirectionalLight("#ffffff", 2);
      dir.shadow.map = new THREE.WebGLRenderTarget(16, 16);
      dir.shadow.map.depthTexture = new THREE.DepthTexture(16, 16);

      const shared = markShared(new THREE.PointLight("#ffffff", 1));
      shared.shadow.map = new THREE.WebGLCubeRenderTarget(8);
      shared.shadow.map.depthTexture = new THREE.CubeTexture();

      root.add(point, dir, shared);

      const counts = { point: 0, pointMap: 0, pointDepth: 0, dir: 0, dirMap: 0, dirDepth: 0, shared: 0 };
      point.addEventListener("dispose", () => { counts.point++; });
      point.shadow.map.addEventListener("dispose", () => { counts.pointMap++; });
      point.shadow.map.depthTexture.addEventListener("dispose", () => { counts.pointDepth++; });
      dir.addEventListener("dispose", () => { counts.dir++; });
      dir.shadow.map.addEventListener("dispose", () => { counts.dirMap++; });
      dir.shadow.map.depthTexture.addEventListener("dispose", () => { counts.dirDepth++; });
      shared.addEventListener("dispose", () => { counts.shared++; });
      shared.shadow.map.addEventListener("dispose", () => { counts.shared++; });
      shared.shadow.map.depthTexture.addEventListener("dispose", () => { counts.shared++; });

      return { root, shared, counts };
    };

    const rig = makeTrackedRig();
    const borrowed = new THREE.Group();
    borrowed.userData.borrowedResources = true;
    const borrowedLight = new THREE.PointLight("#ffffff", 1);
    borrowedLight.shadow.map = new THREE.WebGLCubeRenderTarget(8);
    borrowedLight.shadow.map.depthTexture = new THREE.CubeTexture();
    let borrowedDisposed = 0;
    borrowedLight.addEventListener("dispose", () => { borrowedDisposed++; });
    borrowedLight.shadow.map.addEventListener("dispose", () => { borrowedDisposed++; });
    borrowedLight.shadow.map.depthTexture.addEventListener("dispose", () => { borrowedDisposed++; });
    borrowed.add(borrowedLight);
    rig.root.add(borrowed);

    disposeObject3D(rig.root);
    expect(rig.counts.point).toBe(1);
    expect(rig.counts.pointMap).toBeGreaterThanOrEqual(1);
    expect(rig.counts.pointDepth).toBe(1);
    expect(rig.counts.dir).toBe(1);
    expect(rig.counts.dirMap).toBeGreaterThanOrEqual(1);
    expect(rig.counts.dirDepth).toBe(1);
    expect(rig.counts.shared).toBe(0);
    expect(borrowedDisposed).toBe(0);

    rig.shared.shadow.map?.depthTexture?.dispose();
    rig.shared.dispose();
    borrowedLight.shadow.map.depthTexture.dispose();
    borrowedLight.dispose();
  });

  test("film-props/shared subpath resolves and disposeObject3D disposes owned textures, userData.ownedTextures, Line, and Points while sparing shared/borrowed textures", () => {
    expect(subpathDisposeObject3D).toBe(disposeObject3D);
    expect(typeof subpathDisposeLight).toBe("function");

    const root = new THREE.Group();
    const attachedOwnedTex = createCanvasTexture(0.1, 0.1, () => {}, { maxPx: 16 });
    const sharedAttachedTex = cachedCanvasTexture("shared-attached:v1", () =>
      createCanvasTexture(0.1, 0.1, () => {}, { maxPx: 16 }),
    );
    root.userData.ownedTextures = new Set([attachedOwnedTex, sharedAttachedTex]);

    const slotOwnedMap = createCanvasTexture(0.1, 0.1, () => {}, { maxPx: 16 });
    slotOwnedMap.userData.owned = true;
    const slotOwnedEmissive = createCanvasTexture(0.1, 0.1, () => {}, { maxPx: 16 });
    slotOwnedEmissive.userData.owned = true;
    const slotBorrowedTex = createCanvasTexture(0.1, 0.1, () => {}, { maxPx: 16 });
    const slotSharedTex = cachedCanvasTexture("shared-slot:v1", () =>
      createCanvasTexture(0.1, 0.1, () => {}, { maxPx: 16 }),
    );
    const rt = new THREE.WebGLRenderTarget(8, 8);
    rt.texture.userData.owned = true;

    const meshGeo = new THREE.BoxGeometry(1, 1, 1);
    const meshMat = new THREE.MeshStandardMaterial({
      map: slotOwnedMap,
      emissiveMap: slotOwnedEmissive,
      roughnessMap: slotBorrowedTex,
      bumpMap: slotSharedTex,
      envMap: rt.texture,
    });
    const mesh = new THREE.Mesh(meshGeo, meshMat);

    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(1, 0, 0),
    ]);
    const lineMat = new THREE.LineBasicMaterial({ color: "#ffffff" });
    const line = new THREE.Line(lineGeo, lineMat);

    const pointsGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 1, 0)]);
    const pointsTex = createCanvasTexture(0.1, 0.1, () => {}, { maxPx: 16 });
    pointsTex.userData.owned = true;
    const pointsMat = new THREE.PointsMaterial({ map: pointsTex });
    const points = new THREE.Points(pointsGeo, pointsMat);

    const sharedLineGeo = sharedBoxGeometry(1, 1, 1);
    const sharedLine = new THREE.Line(sharedLineGeo, new THREE.LineBasicMaterial());

    root.add(mesh, line, points, sharedLine);

    const disposed = {
      attachedOwned: 0,
      sharedAttached: 0,
      slotOwnedMap: 0,
      slotOwnedEmissive: 0,
      slotBorrowed: 0,
      slotShared: 0,
      rtTex: 0,
      meshGeo: 0,
      meshMat: 0,
      lineGeo: 0,
      lineMat: 0,
      pointsGeo: 0,
      pointsMat: 0,
      pointsTex: 0,
      sharedLineGeo: 0,
    };
    attachedOwnedTex.addEventListener("dispose", () => { disposed.attachedOwned++; });
    sharedAttachedTex.addEventListener("dispose", () => { disposed.sharedAttached++; });
    slotOwnedMap.addEventListener("dispose", () => { disposed.slotOwnedMap++; });
    slotOwnedEmissive.addEventListener("dispose", () => { disposed.slotOwnedEmissive++; });
    slotBorrowedTex.addEventListener("dispose", () => { disposed.slotBorrowed++; });
    slotSharedTex.addEventListener("dispose", () => { disposed.slotShared++; });
    rt.texture.addEventListener("dispose", () => { disposed.rtTex++; });
    meshGeo.addEventListener("dispose", () => { disposed.meshGeo++; });
    meshMat.addEventListener("dispose", () => { disposed.meshMat++; });
    lineGeo.addEventListener("dispose", () => { disposed.lineGeo++; });
    lineMat.addEventListener("dispose", () => { disposed.lineMat++; });
    pointsGeo.addEventListener("dispose", () => { disposed.pointsGeo++; });
    pointsMat.addEventListener("dispose", () => { disposed.pointsMat++; });
    pointsTex.addEventListener("dispose", () => { disposed.pointsTex++; });
    sharedLineGeo.addEventListener("dispose", () => { disposed.sharedLineGeo++; });

    subpathDisposeObject3D(root);

    expect(disposed.attachedOwned).toBe(1);
    expect(disposed.sharedAttached).toBe(0);
    expect(disposed.slotOwnedMap).toBe(1);
    expect(disposed.slotOwnedEmissive).toBe(1);
    expect(disposed.slotBorrowed).toBe(0);
    expect(disposed.slotShared).toBe(0);
    expect(disposed.rtTex).toBe(0);
    expect(disposed.meshGeo).toBe(1);
    expect(disposed.meshMat).toBe(1);
    expect(disposed.lineGeo).toBe(1);
    expect(disposed.lineMat).toBe(1);
    expect(disposed.pointsGeo).toBe(1);
    expect(disposed.pointsMat).toBe(1);
    expect(disposed.pointsTex).toBe(1);
    expect(disposed.sharedLineGeo).toBe(0);

    slotBorrowedTex.dispose();
    rt.dispose();
  });

  test("createScaffoldingBay pleatedSheet clones strip shared/cached and dispose via disposeObject3D", () => {
    const collectPleatedMaps = (root: THREE.Object3D): THREE.Texture[] => {
      const maps: THREE.Texture[] = [];
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.name === "ScaffoldingPleatedSheet") {
          const mat = obj.material as THREE.MeshStandardMaterial;
          if (mat.map) maps.push(mat.map);
        }
      });
      return maps;
    };

    const sc1 = createScaffoldingBay({ width: 5.4, lifts: 3, pleatedSheet: true });
    const sc2 = createScaffoldingBay({ width: 5.4, lifts: 3, pleatedSheet: true });
    const maps1 = collectPleatedMaps(sc1);
    const maps2 = collectPleatedMaps(sc2);
    expect(maps1.length).toBeGreaterThan(0);
    expect(maps1.length).toBe(maps2.length);
    expect(maps1[0]).not.toBe(maps2[0]);
    expect(maps1[0]!.source).toBe(maps2[0]!.source);

    let disposed1 = 0;
    let disposed2 = 0;
    for (const tex of maps1) {
      expect(tex.userData?.owned).toBe(true);
      expect(tex.userData?.shared).toBeUndefined();
      expect(tex.userData?.cached).toBeUndefined();
      tex.addEventListener("dispose", () => { disposed1++; });
    }
    for (const tex of maps2) {
      tex.addEventListener("dispose", () => { disposed2++; });
    }

    disposeObject3D(sc1);
    expect(disposed1).toBe(maps1.length);
    expect(disposed2).toBe(0);

    disposeObject3D(sc2);
    expect(disposed2).toBe(maps2.length);
  });

  test("createUrbanRoad disposes fallback paver clones, replaces them on bundled upgrade, and ignores post-dispose upgrades", async () => {
    const findPaverMaterial = (root: THREE.Object3D): THREE.MeshStandardMaterial => {
      let found: THREE.MeshStandardMaterial | null = null;
      root.traverse((obj) => {
        if (found || !(obj instanceof THREE.Mesh)) return;
        const mat = obj.material;
        if (mat instanceof THREE.MeshStandardMaterial && mat.name === "SidewalkPavers") {
          found = mat;
        }
      });
      if (!found) throw new Error("Missing SidewalkPavers material");
      return found;
    };

    const road1 = createUrbanRoad({ lanes: 2, length: 20 });
    const road2 = createUrbanRoad({ lanes: 2, length: 20 });
    const tex1 = findPaverMaterial(road1.group).map!;
    const tex2 = findPaverMaterial(road2.group).map!;
    expect(tex1).not.toBe(tex2);
    expect(tex1.source).toBe(tex2.source);
    expect(tex1.userData?.owned).toBe(true);
    expect(tex1.userData?.shared).toBeUndefined();
    expect(tex1.userData?.cached).toBeUndefined();

    let tex1Disposed = 0;
    let tex2Disposed = 0;
    tex1.addEventListener("dispose", () => { tex1Disposed++; });
    tex2.addEventListener("dispose", () => { tex2Disposed++; });

    road1.dispose();
    expect(tex1Disposed).toBe(1);
    expect(tex2Disposed).toBe(0);
    road2.dispose();
    expect(tex2Disposed).toBe(1);

    let releaseLoad!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });
    setBundledTextureLoaderForTest(async () => {
      await gate;
      const tex = new THREE.DataTexture(new Uint8Array([140, 140, 136, 255]), 1, 1);
      tex.needsUpdate = true;
      return tex;
    });

    const roadUpgraded = createUrbanRoad({ lanes: 2, length: 20 });
    const roadPreDisposed = createUrbanRoad({ lanes: 2, length: 20 });
    const upgradedMat = findPaverMaterial(roadUpgraded.group);
    const preDisposedMat = findPaverMaterial(roadPreDisposed.group);
    const fallbackUpgraded = upgradedMat.map!;
    const fallbackPreDisposed = preDisposedMat.map!;

    let fallbackUpgradedDisposed = 0;
    let fallbackPreDisposedCount = 0;
    fallbackUpgraded.addEventListener("dispose", () => { fallbackUpgradedDisposed++; });
    fallbackPreDisposed.addEventListener("dispose", () => { fallbackPreDisposedCount++; });

    roadPreDisposed.dispose();
    expect(fallbackPreDisposedCount).toBe(1);

    releaseLoad();
    for (let i = 0; i < 8; i++) await Promise.resolve();

    expect(fallbackUpgradedDisposed).toBe(1);
    expect(upgradedMat.map).not.toBe(fallbackUpgraded);
    expect(preDisposedMat.map).toBe(fallbackPreDisposed);

    const swappedTex = upgradedMat.map!;
    expect(swappedTex.userData?.owned).toBe(true);
    expect(swappedTex.userData?.shared).toBeUndefined();
    expect(swappedTex.userData?.cached).toBeUndefined();

    let swappedDisposed = 0;
    swappedTex.addEventListener("dispose", () => { swappedDisposed++; });
    roadUpgraded.dispose();
    expect(swappedDisposed).toBe(1);
  });

  test("cloneBorrowedMaterial strips both shared and cached so disposeObject3D frees the clone without disposing the source", () => {
    const sharedPlain = plainMaterial("#667788", 0.5, 0.1, { shared: true });
    expect(sharedPlain.userData?.shared).toBe(true);
    expect(sharedPlain.userData?.cached).toBe(true);

    const cloned = cloneBorrowedMaterial(sharedPlain);
    expect(cloned.userData?.clonedFromBorrowed).toBe(true);
    expect(cloned.userData?.shared).toBeUndefined();
    expect(cloned.userData?.cached).toBeUndefined();

    let sharedDisposed = 0;
    let clonedDisposed = 0;
    sharedPlain.addEventListener("dispose", () => { sharedDisposed++; });
    cloned.addEventListener("dispose", () => { clonedDisposed++; });

    const borrowedGroup = new THREE.Group();
    borrowedGroup.userData.borrowedResources = true;
    borrowedGroup.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), cloned));

    disposeObject3D(borrowedGroup);
    expect(clonedDisposed).toBe(1);
    expect(sharedDisposed).toBe(0);
  });
});
