import { afterEach, describe, expect, test } from "bun:test";
import { clearAssetCaches } from "film-stage/assets";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { createDiamondRug } from "../src/home";
import { clearMaterialCache } from "../src/materials";
import { createRawSteak } from "../src/outdoor-kit";
import { createLivingRoomHomeSet } from "../src/sets";

function trackDispose(res: THREE.EventDispatcher<{ dispose: unknown }>): { count: number } {
  const rec = { count: 0 };
  res.addEventListener("dispose", () => {
    rec.count += 1;
  });
  return rec;
}

function withPrototypeDisposeSpies<T>(
  run: (ctx: {
    disposedGeos: Set<THREE.BufferGeometry>;
    disposedMats: Set<THREE.Material>;
    disposedTexs: Set<THREE.Texture>;
  }) => Promise<T> | T,
): Promise<T> {
  const prevGeo = THREE.BufferGeometry.prototype.dispose;
  const prevMat = THREE.Material.prototype.dispose;
  const prevTex = THREE.Texture.prototype.dispose;
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  const disposedTexs = new Set<THREE.Texture>();

  THREE.BufferGeometry.prototype.dispose = function () {
    disposedGeos.add(this);
    return prevGeo.call(this);
  };
  THREE.Material.prototype.dispose = function () {
    disposedMats.add(this);
    return prevMat.call(this);
  };
  THREE.Texture.prototype.dispose = function () {
    disposedTexs.add(this);
    return prevTex.call(this);
  };

  return Promise.resolve(run({ disposedGeos, disposedMats, disposedTexs })).finally(() => {
    THREE.BufferGeometry.prototype.dispose = prevGeo;
    THREE.Material.prototype.dispose = prevMat;
    THREE.Texture.prototype.dispose = prevTex;
  });
}

async function withMockedOptionalGlbModels(
  run: (ctx: {
    templateGeos: THREE.BufferGeometry[];
    templateMats: THREE.Material[];
    templateTexs: THREE.Texture[];
    templateSkeletons: THREE.Skeleton[];
  }) => Promise<void>,
): Promise<void> {
  clearAssetCaches();
  const prevGltfLoad = GLTFLoader.prototype.loadAsync;
  const templateGeos: THREE.BufferGeometry[] = [];
  const templateMats: THREE.Material[] = [];
  const templateTexs: THREE.Texture[] = [];
  const templateSkeletons: THREE.Skeleton[] = [];

  GLTFLoader.prototype.loadAsync = async (url: string) => {
    const tex = new THREE.DataTexture(new Uint8Array([170, 150, 130, 255]), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    const mat = new THREE.MeshStandardMaterial({ name: `GlbMat_${url}`, map: tex, roughness: 0.6 });
    const geo = new THREE.BoxGeometry(1.0, 0.8, 0.8);
    const root = new THREE.Group();
    if (url.includes("throw_pillows_01")) {
      const pillow = new THREE.Mesh(geo, mat);
      pillow.name = "throw_pillows_01_pillow02";
      root.add(pillow);
    } else if (url.includes("book_encyclopedia_set_01")) {
      const book = new THREE.Mesh(geo, mat);
      book.name = "book1";
      root.add(book);
    } else if (url.includes("modern-gray-sofa")) {
      const skinnedGeo = new THREE.BoxGeometry(1.0, 0.8, 0.8);
      const vCount = skinnedGeo.getAttribute("position").count;
      const skinIdx = new Uint16Array(vCount * 4);
      const skinWt = new Float32Array(vCount * 4);
      for (let i = 0; i < vCount; i++) skinWt[i * 4] = 1;
      skinnedGeo.setAttribute("skinIndex", new THREE.BufferAttribute(skinIdx, 4));
      skinnedGeo.setAttribute("skinWeight", new THREE.BufferAttribute(skinWt, 4));
      const bone = new THREE.Bone();
      const mesh = new THREE.SkinnedMesh(skinnedGeo, mat);
      mesh.add(bone);
      const skeleton = new THREE.Skeleton([bone]);
      mesh.bind(skeleton);
      root.add(mesh);
      templateGeos.push(skinnedGeo);
      templateMats.push(mat);
      templateTexs.push(tex);
      templateSkeletons.push(skeleton);
      return { scene: root, animations: [] } as never;
    } else {
      root.add(new THREE.Mesh(geo, mat));
    }
    templateGeos.push(geo);
    templateMats.push(mat);
    templateTexs.push(tex);
    return { scene: root, animations: [] } as never;
  };

  try {
    await run({ templateGeos, templateMats, templateTexs, templateSkeletons });
  } finally {
    GLTFLoader.prototype.loadAsync = prevGltfLoad;
    clearAssetCaches();
  }
}

describe("Wave-11 film-props VRAM & partial-failure fixes", () => {
  afterEach(() => {
    clearMaterialCache();
    clearAssetCaches();
  });

  test("Bug 1: createLivingRoomHomeSet disposes all 12 loaded GLB models and skeletons while sparing shared template geos/textures", async () => {
    await withMockedOptionalGlbModels(async ({ templateGeos, templateMats, templateTexs, templateSkeletons }) => {
      const geoTracked = templateGeos.map(trackDispose);
      const matTracked = templateMats.map(trackDispose);
      const texTracked = templateTexs.map(trackDispose);

      const prevMatDispose = THREE.Material.prototype.dispose;
      const prevSkeletonDispose = THREE.Skeleton.prototype.dispose;
      const disposedGlbMatNames = new Set<string>();
      const disposedSkeletons = new Set<THREE.Skeleton>();
      THREE.Material.prototype.dispose = function () {
        if (this.name.startsWith("GlbMat_")) {
          disposedGlbMatNames.add(this.name);
        }
        return prevMatDispose.call(this);
      };
      THREE.Skeleton.prototype.dispose = function () {
        disposedSkeletons.add(this);
        return prevSkeletonDispose.call(this);
      };

      let set!: Awaited<ReturnType<typeof createLivingRoomHomeSet>>;
      try {
        set = await createLivingRoomHomeSet({
          assetsBase: "https://example.invalid/assets",
          exterior: false,
          hearts: false,
        });

        expect(templateGeos).toHaveLength(12);
        expect(disposedGlbMatNames.size).toBe(0);
        expect(disposedSkeletons.size).toBe(0);

        set.dispose();
        set.dispose();

        expect(disposedGlbMatNames.size).toBe(12);
        expect(disposedSkeletons.size).toBeGreaterThanOrEqual(2);
        for (const skel of templateSkeletons) expect(disposedSkeletons.has(skel)).toBe(false);
        for (const rec of geoTracked) expect(rec.count).toBe(0);
        for (const rec of matTracked) expect(rec.count).toBe(0);
        for (const rec of texTracked) expect(rec.count).toBe(0);
      } finally {
        THREE.Material.prototype.dispose = prevMatDispose;
        THREE.Skeleton.prototype.dispose = prevSkeletonDispose;
      }
    });
  }, 20000);

  test("Bug 1: createLivingRoomHomeSet rolls back all 12 loaded GLBs and early resources on post-load failure", async () => {
    await withMockedOptionalGlbModels(async ({ templateGeos, templateTexs }) => {
      const prevMatDispose = THREE.Material.prototype.dispose;
      const prevGeoDispose = THREE.BufferGeometry.prototype.dispose;
      const disposedGlbMatNames = new Set<string>();
      let totalGeosDisposed = 0;

      THREE.Material.prototype.dispose = function () {
        if (this.name.startsWith("GlbMat_")) {
          disposedGlbMatNames.add(this.name);
        }
        return prevMatDispose.call(this);
      };
      THREE.BufferGeometry.prototype.dispose = function () {
        totalGeosDisposed += 1;
        return prevGeoDispose.call(this);
      };

      const failingPlaster = new THREE.MeshStandardMaterial({ color: "#d3c7b8" });
      failingPlaster.clone = () => {
        throw new Error("Simulated post-load failure");
      };
      const plasterTracked = trackDispose(failingPlaster);

      try {
        await expect(
          createLivingRoomHomeSet({
            assetsBase: "https://example.invalid/assets",
            exterior: false,
            hearts: false,
            surfaces: { plaster: failingPlaster },
          }),
        ).rejects.toThrow("Simulated post-load failure");

        expect(templateGeos).toHaveLength(12);
        expect(disposedGlbMatNames.size).toBe(12);
        expect(totalGeosDisposed).toBeGreaterThan(0);
        expect(plasterTracked.count).toBe(0);
        for (const geo of templateGeos) expect(geo.userData.shared).toBe(true);
        for (const tex of templateTexs) expect(tex.userData.shared).toBe(true);
      } finally {
        THREE.Material.prototype.dispose = prevMatDispose;
        THREE.BufferGeometry.prototype.dispose = prevGeoDispose;
        failingPlaster.dispose();
      }
    });
  }, 20000);

  test("Bug 2: createRawSteak({ model }) detaches userData and disposes cloned geometry without mutating shared template", async () => {
    await withPrototypeDisposeSpies(({ disposedGeos, disposedMats }) => {
      const templateGeo = new THREE.BoxGeometry(0.4, 0.05, 0.25);
      templateGeo.userData = { shared: true, cached: true, tag: "steak" };
      const templateMat = new THREE.MeshStandardMaterial({ color: "#aa4444" });
      templateMat.userData = { shared: true };
      const model = new THREE.Group().add(new THREE.Mesh(templateGeo, templateMat));

      const handle = createRawSteak({ model, count: 2 });
      const placedMesh = handle.each[0]!.children[0] as THREE.Mesh;
      const clonedGeo = placedMesh.geometry;
      const clonedMat = placedMesh.material as THREE.Material;

      expect(clonedGeo).not.toBe(templateGeo);
      expect(clonedGeo.morphAttributes.position).toHaveLength(1);
      expect(clonedGeo.userData.shared).toBeUndefined();
      expect(clonedGeo.userData.cached).toBeUndefined();
      expect(clonedGeo.userData.tag).toBe("steak");
      expect(templateGeo.userData.shared).toBe(true);
      expect(templateGeo.userData.cached).toBe(true);

      handle.dispose();

      expect(disposedGeos.has(clonedGeo)).toBe(true);
      expect(disposedMats.has(clonedMat)).toBe(true);
      expect(disposedGeos.has(templateGeo)).toBe(false);
      expect(disposedMats.has(templateMat)).toBe(false);

      templateGeo.dispose();
      templateMat.dispose();
    });
  });

  test("Bug 4: createDiamondRug detaches weaveNormalMap clone userData and disposes clone without mutating caller texture", async () => {
    await withPrototypeDisposeSpies(({ disposedTexs }) => {
      const callerNormal = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
      callerNormal.userData = { shared: true, cached: true, sourceTag: "weave" };
      callerNormal.needsUpdate = true;

      const rug = createDiamondRug({ width: 2, depth: 1.5, weaveNormalMap: callerNormal });
      const rugMesh = rug.group.children[0] as THREE.Mesh;
      const rugMat = rugMesh.material as THREE.MeshStandardMaterial;
      const clonedNormal = rugMat.normalMap!;

      expect(clonedNormal).not.toBe(callerNormal);
      expect(clonedNormal.userData.shared).toBeUndefined();
      expect(clonedNormal.userData.cached).toBeUndefined();
      expect(clonedNormal.userData.owned).toBe(true);
      expect(clonedNormal.userData.sourceTag).toBe("weave");
      expect(callerNormal.userData.shared).toBe(true);
      expect(callerNormal.userData.cached).toBe(true);

      rug.dispose();

      expect(disposedTexs.has(clonedNormal)).toBe(true);
      expect(disposedTexs.has(callerNormal)).toBe(false);

      callerNormal.dispose();
    });
  });
});
