import { afterEach, describe, expect, test } from "bun:test";
import { clearAssetCaches } from "film-stage/assets";
import * as THREE from "three";

import {
  clearMaterialCache,
  setBundledTextureLoaderForTest,
  whenBundledTextureReady,
} from "../src/materials";
import { createAcousticCeiling, createBinderRow } from "../src/office";
import { createScienceLabSet } from "../src/sets/science-lab";
import { createTenementCorridorSet } from "../src/sets/tenement-corridor";
import { clearSharedPropCache, disposeObject3D, isMarkedShared } from "../src/shared";
import { createUrbanRoad, createUtilityPole } from "../src/street";

interface Spies {
  allocatedGeos: Set<THREE.BufferGeometry>;
  disposedGeos: Set<THREE.BufferGeometry>;
  allocatedMats: Set<THREE.Material>;
  disposedMats: Set<THREE.Material>;
  allocatedTexs: Set<THREE.Texture>;
  disposedTexs: Set<THREE.Texture>;
}

async function withThreeSpies<T>(fn: (s: Spies) => Promise<T> | T): Promise<T> {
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
  const allocatedTexs = new Set<THREE.Texture>();
  const disposedTexs = new Set<THREE.Texture>();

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
  THREE.Texture.prototype.clone = function () {
    const out = prevTexClone.call(this);
    allocatedTexs.add(out);
    return out;
  };
  THREE.Texture.prototype.dispose = function () {
    disposedTexs.add(this);
    return prevTexDispose.call(this);
  };

  try {
    return await fn({
      allocatedGeos,
      disposedGeos,
      allocatedMats,
      disposedMats,
      allocatedTexs,
      disposedTexs,
    });
  } finally {
    THREE.BufferGeometry.prototype.dispose = prevGeoDispose;
    THREE.BufferGeometry.prototype.setAttribute = prevGeoSetAttr;
    THREE.BufferGeometry.prototype.clone = prevGeoClone;
    THREE.Material.prototype.dispose = prevMatDispose;
    THREE.Material.prototype.setValues = prevMatSetValues;
    THREE.Texture.prototype.dispose = prevTexDispose;
    THREE.Texture.prototype.clone = prevTexClone;
  }
}

function undisposed<T extends { userData?: Record<string, unknown> }>(
  allocated: Set<T>,
  disposed: Set<T>,
): T[] {
  return [...allocated].filter((item) => !isMarkedShared(item) && !disposed.has(item));
}

async function withProgressEvent<T>(fn: () => Promise<T>): Promise<T> {
  const had = "ProgressEvent" in globalThis;
  if (!had) {
    Reflect.set(
      globalThis,
      "ProgressEvent",
      class ProgressEvent extends Event {
        constructor(type: string) {
          super(type);
        }
      },
    );
  }
  try {
    return await fn();
  } finally {
    if (!had) Reflect.deleteProperty(globalThis, "ProgressEvent");
  }
}

function makeNonIndexedNoNormalLabGltf(): string {
  const pos = new Float32Array([
    0, 0, 0,
    0.02 / 18, 0, 0,
    0, 0.5 / 18, 0,
  ]);
  const uv = new Float32Array([0, 0, 1, 0, 0, 1]);
  const combined = new Float32Array(pos.length + uv.length);
  combined.set(pos, 0);
  combined.set(uv, pos.length);
  const bytes = new Uint8Array(combined.buffer);
  const b64 = Buffer.from(bytes).toString("base64");
  return JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: "pCube_steel_rod", mesh: 0 },
      { name: "pCube_glass", mesh: 1 },
    ],
    meshes: [
      { primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] },
      { primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 1 }] },
    ],
    materials: [
      { name: "lambert1", pbrMetallicRoughness: { baseColorFactor: [0.6, 0.6, 0.6, 1] } },
      { name: "blinn1", pbrMetallicRoughness: { baseColorFactor: [0.8, 0.9, 1.0, 0.3] } },
    ],
    buffers: [{ uri: `data:application/octet-stream;base64,${b64}`, byteLength: bytes.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength, target: 34962 },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: uv.byteLength, target: 34962 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [0.002, 0.03, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: "VEC2" },
    ],
  });
}

describe("Wave-16 VRAM & lifecycle regression fixes", () => {
  afterEach(() => {
    setBundledTextureLoaderForTest(null);
    clearSharedPropCache();
    clearMaterialCache();
    clearAssetCaches();
  });

  test("1: restyleLabModel strips shared markers from cloned non-indexed geometries so dispose() frees them", async () => {
    const gltf = makeNonIndexedNoNormalLabGltf();
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        if (new URL(req.url).pathname === "/models/chem-lab.glb") {
          return new Response(gltf, { headers: { "Content-Type": "model/gltf+json" } });
        }
        return new Response("Not found", { status: 404 });
      },
    });

    try {
      await withThreeSpies(async ({ disposedGeos }) => {
        const lab = await withProgressEvent(() =>
          createScienceLabSet({
            bays: 1,
            exterior: false,
            assetsBase: `http://127.0.0.1:${server.port}`,
          }),
        );

        const casework = lab.group.getObjectByName("Lab casework");
        expect(casework).toBeDefined();
        const clonedGeos: THREE.BufferGeometry[] = [];
        casework!.traverse((obj) => {
          if (obj instanceof THREE.Mesh && (obj.name === "pCube_steel_rod" || obj.name === "pCube_glass")) {
            expect(isMarkedShared(obj.geometry)).toBe(false);
            expect(obj.geometry.getAttribute("normal")).toBeDefined();
            clonedGeos.push(obj.geometry);
          }
        });
        expect(clonedGeos.length).toBe(2);

        lab.dispose();
        for (const g of clonedGeos) {
          expect(disposedGeos.has(g)).toBe(true);
        }

        clearAssetCaches();
      });
    } finally {
      server.stop(true);
    }
  });

  test("2: whenBundledTextureReady skips stale callbacks if clearMaterialCache() runs before delivery", async () => {
    clearMaterialCache();
    await withThreeSpies(async ({ disposedTexs }) => {
      let releaseLoad!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseLoad = resolve;
      });
      const loadedTexs: THREE.DataTexture[] = [];
      setBundledTextureLoaderForTest(async () => {
        await gate;
        const tex = new THREE.DataTexture(new Uint8Array([120, 120, 120, 255]), 1, 1, THREE.RGBAFormat);
        tex.needsUpdate = true;
        loadedTexs.push(tex);
        return tex;
      });

      const deliveredAfterInFlightClear: THREE.Texture[] = [];
      whenBundledTextureReady("sidewalk_pavers", (tex) => {
        deliveredAfterInFlightClear.push(tex);
      });

      clearMaterialCache();
      releaseLoad();
      for (let i = 0; i < 6; i++) await Promise.resolve();

      expect(deliveredAfterInFlightClear).toHaveLength(0);
      expect(loadedTexs).toHaveLength(1);
      expect(disposedTexs.has(loadedTexs[0]!)).toBe(true);

      let releaseShared!: () => void;
      const sharedGate = new Promise<void>((resolve) => {
        releaseShared = resolve;
      });
      setBundledTextureLoaderForTest(async () => {
        await sharedGate;
        const tex = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1, THREE.RGBAFormat);
        tex.needsUpdate = true;
        loadedTexs.push(tex);
        return tex;
      });

      let clearedInContinuation = false;
      const staleDelivered: THREE.Texture[] = [];
      whenBundledTextureReady("sidewalk_pavers", () => {
        clearedInContinuation = true;
        clearMaterialCache();
      });
      whenBundledTextureReady("sidewalk_pavers", (tex) => {
        staleDelivered.push(tex);
      });

      releaseShared();
      for (let i = 0; i < 6; i++) await Promise.resolve();

      expect(clearedInContinuation).toBe(true);
      expect(staleDelivered).toHaveLength(0);
      expect(loadedTexs).toHaveLength(2);
      expect(disposedTexs.has(loadedTexs[1]!)).toBe(true);
    });
  });

  test("3a: tenement-corridor lazily allocates conditional materials and preserves enabled daylight behavior", async () => {
    await withThreeSpies(({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
      const offSet = createTenementCorridorSet({
        roomsPerSide: 1,
        endWindowFrosted: true,
        tvRooms: [],
        toggles: { ceilingLights: false, curtains: false, shoes: false, extinguisher: false },
      });

      let clearGlassCount = 0;
      let lampMatCount = 0;
      for (const m of allocatedMats) {
        if (m.name === "ClearCorridorEndGlass") clearGlassCount += 1;
        if (m.name === "CorridorCeilingTube") lampMatCount += 1;
      }
      expect(clearGlassCount).toBe(0);
      expect(lampMatCount).toBe(0);

      offSet.setDaylight(0);
      offSet.setDaylight(1);
      offSet.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const onSet = createTenementCorridorSet({
        roomsPerSide: 1,
        endWindowFrosted: false,
        tvRooms: [0],
        toggles: { ceilingLights: true },
      });
      let clearMat: THREE.MeshPhysicalMaterial | undefined;
      let lampMat: THREE.MeshStandardMaterial | undefined;
      let lowTableCount = 0;
      onSet.group.traverse((obj) => {
        if (obj.name === "LowTable") lowTableCount += 1;
        if (obj instanceof THREE.Mesh && obj.material instanceof THREE.Material) {
          if (obj.material.name === "ClearCorridorEndGlass") {
            clearMat = obj.material as THREE.MeshPhysicalMaterial;
          }
          if (obj.material.name === "CorridorCeilingTube") {
            lampMat = obj.material as THREE.MeshStandardMaterial;
          }
        }
      });
      expect(lowTableCount).toBe(1);
      expect(clearMat).toBeDefined();
      expect(lampMat).toBeDefined();

      onSet.setDaylight(0);
      expect(lampMat!.emissiveIntensity).toBeCloseTo(1.3, 5);
      expect(clearMat!.emissiveIntensity).toBeCloseTo(0.05, 5);
      onSet.setDaylight(1);
      expect(lampMat!.emissiveIntensity).toBeCloseTo(0.1, 5);
      expect(clearMat!.emissiveIntensity).toBeCloseTo(0.45, 5);

      onSet.dispose();
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });

  test("3b: street createUrbanRoad and createUtilityPole leak 0 materials when toggles are disabled", async () => {
    await withThreeSpies(({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
      const roadOff = createUrbanRoad({ crosswalk: false, curbs: false, tactileStrip: false });
      roadOff.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const roadOn = createUrbanRoad({ crosswalk: true, curbs: true, tactileStrip: true });
      expect(roadOn.group.getObjectByName("RoadCrosswalkBar")).toBeDefined();
      roadOn.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const polePlain = createUtilityPole({ crossarms: 0, transformer: false, hazardSleeve: false });
      disposeObject3D(polePlain);
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const poleShort = createUtilityPole({ height: 1.5, crossarms: 2, transformer: true, hazardSleeve: true });
      disposeObject3D(poleShort);
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const poleFull = createUtilityPole({ crossarms: 2, transformer: true, hazardSleeve: true });
      let hasInsulator = false;
      let hasSteel = false;
      poleFull.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const m = obj.material;
        if (m instanceof THREE.MeshPhysicalMaterial && m.clearcoat === 0.9) hasInsulator = true;
        if (m instanceof THREE.MeshStandardMaterial && m.metalness === 0.84) hasSteel = true;
      });
      expect(hasInsulator).toBe(true);
      expect(hasSteel).toBe(true);
      disposeObject3D(poleFull);
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });

  test("3c: office createBinderRow and createAcousticCeiling leak 0 materials when disabled", async () => {
    await withThreeSpies(({ allocatedGeos, disposedGeos, allocatedMats, disposedMats }) => {
      const rowNoBookends = createBinderRow({ count: 4, bookends: false });
      const meshCountOff = rowNoBookends.children.length;
      disposeObject3D(rowNoBookends);
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const rowWithBookends = createBinderRow({ count: 4, bookends: true });
      expect(rowWithBookends.children.length).toBe(meshCountOff + 4);
      disposeObject3D(rowWithBookends);
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const ceilEmpty = createAcousticCeiling({ troffers: [] });
      ceilEmpty.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const ceilOob = createAcousticCeiling({ width: 2.4, depth: 2.4, troffers: [[99, 99], [-99, -99]] });
      ceilOob.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);

      const ceilDefault = createAcousticCeiling();
      let lensMat: THREE.MeshStandardMaterial | undefined;
      ceilDefault.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial && obj.material.name === "TrofferLens") {
          lensMat = obj.material;
        }
      });
      expect(lensMat).toBeDefined();
      expect(lensMat!.emissiveIntensity).toBeCloseTo(1.4, 5);
      ceilDefault.dispose();
      expect(undisposed(allocatedGeos, disposedGeos)).toHaveLength(0);
      expect(undisposed(allocatedMats, disposedMats)).toHaveLength(0);
    });
  });
});
