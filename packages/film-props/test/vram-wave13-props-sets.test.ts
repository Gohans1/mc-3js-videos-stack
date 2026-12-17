import { afterEach, describe, expect, test } from "bun:test";
import { clearAssetCaches } from "film-stage/assets";
import * as THREE from "three";

import { createVoyageSetpieces } from "../src/coastal-kit";
import { clearMaterialCache, setBundledTextureLoaderForTest } from "../src/materials";
import { createForestClearingSet } from "../src/sets/forest-clearing";
import { createMangroveRiverSet } from "../src/sets/mangrove-river";
import { createScienceLabSet } from "../src/sets/science-lab";
import { createTropicalBeachSet } from "../src/sets/tropical-beach";
import { clearSharedPropCache, isMarkedShared } from "../src/shared";

interface DisposeSpies {
  disposedGeos: Set<THREE.BufferGeometry>;
  disposedMats: Set<THREE.Material>;
  disposedTexs: Set<THREE.Texture>;
}

async function withThreeDisposeSpies<T>(fn: (spies: DisposeSpies) => Promise<T> | T): Promise<T> {
  const prevGeoDispose = THREE.BufferGeometry.prototype.dispose;
  const prevMatDispose = THREE.Material.prototype.dispose;
  const prevTexDispose = THREE.Texture.prototype.dispose;

  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  const disposedTexs = new Set<THREE.Texture>();

  THREE.BufferGeometry.prototype.dispose = function () {
    disposedGeos.add(this);
    return prevGeoDispose.call(this);
  };
  THREE.Material.prototype.dispose = function () {
    disposedMats.add(this);
    return prevMatDispose.call(this);
  };
  THREE.Texture.prototype.dispose = function () {
    disposedTexs.add(this);
    return prevTexDispose.call(this);
  };

  try {
    return await fn({ disposedGeos, disposedMats, disposedTexs });
  } finally {
    THREE.BufferGeometry.prototype.dispose = prevGeoDispose;
    THREE.Material.prototype.dispose = prevMatDispose;
    THREE.Texture.prototype.dispose = prevTexDispose;
  }
}

async function withProgressEvent<T>(fn: () => Promise<T>): Promise<T> {
  const had = "ProgressEvent" in globalThis;
  if (!had) {
    Reflect.set(
      globalThis,
      "ProgressEvent",
      class ProgressEvent extends Event {
        readonly lengthComputable: boolean;
        readonly loaded: number;
        readonly total: number;
        constructor(
          type: string,
          init?: { lengthComputable?: boolean; loaded?: number; total?: number },
        ) {
          super(type);
          this.lengthComputable = init?.lengthComputable ?? false;
          this.loaded = init?.loaded ?? 0;
          this.total = init?.total ?? 0;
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

function makeGltfJson(
  meshes: ReadonlyArray<{
    nodeName: string;
    matName: string;
    includeNormals?: boolean;
    positions?: readonly number[];
  }>,
): string {
  const bufferViews: Array<Record<string, unknown>> = [];
  const accessors: Array<Record<string, unknown>> = [];
  const gltfMeshes: Array<Record<string, unknown>> = [];
  const materials: Array<Record<string, unknown>> = [];
  const nodes: Array<Record<string, unknown>> = [];
  let byteOffset = 0;

  meshes.forEach((entry, idx) => {
    const pos = entry.positions ?? [0, 0, 0, 0.05, 0, 0, 0, 0.05, 0];
    const vertCount = pos.length / 3;
    const posOffset = byteOffset;
    byteOffset += pos.length * 4;
    const posViewIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: posOffset, byteLength: pos.length * 4, target: 34962 });
    const posAccIdx = accessors.length;
    accessors.push({
      bufferView: posViewIdx,
      componentType: 5126,
      count: vertCount,
      type: "VEC3",
      min: [-1, -1, -1],
      max: [1, 1, 1],
    });

    const attrs: Record<string, number> = { POSITION: posAccIdx };
    if (entry.includeNormals !== false) {
      const normOffset = byteOffset;
      byteOffset += vertCount * 3 * 4;
      const normViewIdx = bufferViews.length;
      bufferViews.push({ buffer: 0, byteOffset: normOffset, byteLength: vertCount * 3 * 4, target: 34962 });
      const normAccIdx = accessors.length;
      accessors.push({
        bufferView: normViewIdx,
        componentType: 5126,
        count: vertCount,
        type: "VEC3",
      });
      attrs.NORMAL = normAccIdx;
    }

    const uvOffset = byteOffset;
    byteOffset += vertCount * 2 * 4;
    const uvViewIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: uvOffset, byteLength: vertCount * 2 * 4, target: 34962 });
    const uvAccIdx = accessors.length;
    accessors.push({
      bufferView: uvViewIdx,
      componentType: 5126,
      count: vertCount,
      type: "VEC2",
    });
    attrs.TEXCOORD_0 = uvAccIdx;

    materials.push({
      name: entry.matName,
      pbrMetallicRoughness: { baseColorFactor: [0.6, 0.55, 0.5, 1], roughnessFactor: 0.7 },
    });
    gltfMeshes.push({ primitives: [{ attributes: attrs, material: idx }] });
    nodes.push({ name: entry.nodeName, mesh: idx });
  });

  const combined = new Float32Array(byteOffset / 4);
  let cursor = 0;
  for (let i = 0; i < meshes.length; i++) {
    const entry = meshes[i]!;
    const pos = entry.positions ?? [0, 0, 0, 0.05, 0, 0, 0, 0.05, 0];
    const vertCount = pos.length / 3;
    combined.set(pos, cursor);
    cursor += pos.length;
    if (entry.includeNormals !== false) {
      for (let v = 0; v < vertCount; v++) {
        combined.set([0, 0, 1], cursor);
        cursor += 3;
      }
    }
    for (let v = 0; v < vertCount; v++) {
      combined.set([0, 0], cursor);
      cursor += 2;
    }
  }

  const bytes = new Uint8Array(combined.buffer);
  const b64 = Buffer.from(bytes).toString("base64");
  return JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes: gltfMeshes,
    materials,
    buffers: [{ uri: `data:application/octet-stream;base64,${b64}`, byteLength: bytes.byteLength }],
    bufferViews,
    accessors,
  });
}

function collectNonSharedGeometries(root: THREE.Object3D): Set<THREE.BufferGeometry> {
  const geos = new Set<THREE.BufferGeometry>();
  root.traverse((obj) => {
    const withGeo = obj as THREE.Object3D & { geometry?: THREE.BufferGeometry };
    if (withGeo.geometry && obj.userData?.borrowedGeometry !== true && !isMarkedShared(withGeo.geometry)) {
      geos.add(withGeo.geometry);
    }
  });
  return geos;
}

describe("Wave-13 sets VRAM, rollback & geometry disposal fixes", () => {
  afterEach(() => {
    setBundledTextureLoaderForTest(null);
    clearSharedPropCache();
    clearMaterialCache();
    clearAssetCaches();
  });

  test("createScienceLabSet disposes displaced GLTF materials/geometries and spares caller-owned chemLab model", async () => {
    const chemLabGltf = makeGltfJson([
      { nodeName: "pCube_glass", matName: "blinn1" },
      { nodeName: "pCube_rod", matName: "lambert1", positions: [0, 0, 0, 0.001, 0, 0, 0, 0.001, 0] },
      {
        nodeName: "pCube_cabinet",
        matName: "lambert3",
        includeNormals: false,
        positions: [0, 0, 0, 0.1, 0, 0, 0, 0.1, 0.1],
      },
    ]);

    const server = Bun.serve({
      port: 0,
      fetch(req) {
        if (new URL(req.url).pathname === "/models/chem-lab.glb") {
          return new Response(chemLabGltf, { headers: { "Content-Type": "model/gltf+json" } });
        }
        return new Response("Not found", { status: 404 });
      },
    });

    try {
      await withThreeDisposeSpies(async ({ disposedGeos, disposedMats }) => {
        const createdMats: THREE.Material[] = [];
        const origClone = THREE.Material.prototype.clone;
        THREE.Material.prototype.clone = function () {
          const out = origClone.call(this);
          createdMats.push(out);
          return out;
        };

        let lab;
        try {
          lab = await withProgressEvent(() =>
            createScienceLabSet({
              assetsBase: `http://127.0.0.1:${server.port}`,
              bays: 1,
              areaLights: false,
              exterior: false,
              pottedPlants: false,
            }),
          );
        } finally {
          THREE.Material.prototype.clone = origClone;
        }

        const displacedByName = createdMats.filter((m) =>
          ["blinn1", "lambert1", "lambert3"].includes(m.name),
        );
        expect(displacedByName.filter((m) => disposedMats.has(m)).length).toBeGreaterThanOrEqual(3);

        const caseworkGeos = collectNonSharedGeometries(lab.parts.casework);
        expect(caseworkGeos.size).toBeGreaterThan(0);

        lab.dispose();
        for (const geo of caseworkGeos) {
          expect(disposedGeos.has(geo)).toBe(true);
        }
      });

      await withThreeDisposeSpies(async ({ disposedGeos, disposedMats }) => {
        const callerRoot = new THREE.Group();
        const geoGlass = new THREE.BoxGeometry(0.02, 0.02, 0.02);
        const geoCab = new THREE.BoxGeometry(0.06, 0.06, 0.25);
        geoCab.deleteAttribute("normal");
        const matGlass = new THREE.MeshStandardMaterial({ name: "blinn1" });
        const matCab = new THREE.MeshStandardMaterial({ name: "lambert3" });
        const m1 = new THREE.Mesh(geoGlass, matGlass);
        m1.name = "pCube_glass";
        const m2 = new THREE.Mesh(geoCab, matCab);
        m2.name = "pCube_cabinet";
        callerRoot.add(m1, m2);

        const lab = await createScienceLabSet({
          bays: 1,
          areaLights: false,
          exterior: false,
          pottedPlants: false,
          models: { chemLab: callerRoot },
        });
        lab.dispose();

        expect(disposedGeos.has(geoGlass)).toBe(false);
        expect(disposedGeos.has(geoCab)).toBe(false);
        expect(disposedMats.has(matGlass)).toBe(false);
        expect(disposedMats.has(matCab)).toBe(false);

        geoGlass.dispose();
        geoCab.dispose();
        matGlass.dispose();
        matCab.dispose();
      });
    } finally {
      server.stop(true);
    }
  }, 30000);

  test("createMangroveRiverSet rolls back fulfilled siblings/mangroves on progressive abort & failure and disposes MangroveRiverWater", async () => {
    const mangroveGltf = makeGltfJson([
      { nodeName: "red_L0_bark", matName: "red_bark" },
      { nodeName: "tall_L0_bark", matName: "tall_bark" },
    ]);

    const server = Bun.serve({
      port: 0,
      fetch(req) {
        if (new URL(req.url).pathname === "/models/mangrove-lods.glb") {
          return new Response(mangroveGltf, { headers: { "Content-Type": "model/gltf+json" } });
        }
        return new Response("Simulated failure", { status: 500 });
      },
    });

    try {
      const base = `http://127.0.0.1:${server.port}`;

      await withThreeDisposeSpies(async ({ disposedGeos, disposedMats }) => {
        const ac = new AbortController();
        let caught: unknown;
        try {
          await withProgressEvent(() =>
            createMangroveRiverSet({
              models: { mangroveLodsUrl: `${base}/models/mangrove-lods.glb` },
              progressive: {
                signal: ac.signal,
                onStageReady: (_root, stage) => {
                  if (stage === "ground") ac.abort();
                },
              },
            }),
          );
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(Error);
        expect((caught as Error).name).toBe("AbortError");
        expect(disposedGeos.size).toBeGreaterThanOrEqual(1);
        expect(disposedMats.size).toBeGreaterThanOrEqual(5);
      });

      await withThreeDisposeSpies(async ({ disposedMats }) => {
        let caught: unknown;
        try {
          await withProgressEvent(() =>
            createMangroveRiverSet({
              models: { mangroveLodsUrl: `${base}/models/mangrove-lods.glb` },
              ground: {
                texturePrefix: `${base}/bad-textures`,
                layers: [
                  { folder: "missing_a", tile: 1 },
                  { folder: "missing_b", tile: 1 },
                  { folder: "missing_c", tile: 1 },
                ],
              },
            }),
          );
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeDefined();
        expect(disposedMats.size).toBeGreaterThanOrEqual(4);
      });

      await withThreeDisposeSpies(async ({ disposedGeos, disposedMats }) => {
        let caught: unknown;
        try {
          await withProgressEvent(() =>
            createMangroveRiverSet({
              models: { mangroveLodsUrl: `${base}/models/missing-mangroves.glb` },
            }),
          );
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeDefined();
        expect(disposedGeos.size).toBeGreaterThanOrEqual(1);
        expect(disposedMats.size).toBeGreaterThanOrEqual(1);
      });

      await withThreeDisposeSpies(async ({ disposedGeos }) => {
        const set = await createMangroveRiverSet({
          egrets: false,
          birdFlock: false,
          mudLitter: false,
          driftingLeaves: false,
        });
        const waterMesh = set.parts.water as THREE.Mesh;
        expect(waterMesh.name).toBe("MangroveRiverWater");
        expect(waterMesh.geometry.getAttribute("position").count).toBe(79380);
        const allGeos = collectNonSharedGeometries(set.group);
        expect(allGeos.has(waterMesh.geometry)).toBe(true);

        set.dispose();
        for (const geo of allGeos) {
          expect(disposedGeos.has(geo)).toBe(true);
        }
      });
    } finally {
      server.stop(true);
    }
  }, 45000);

  test("createVoyageSetpieces rolls back fulfilled islet/flotsam/models on partial failure", async () => {
    const propGltf = makeGltfJson([{ nodeName: "Hull", matName: "HullMat" }]);
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/models/rusty-trawler.glb" || path === "/models/drift-raft.glb") {
          return new Response(propGltf, { headers: { "Content-Type": "model/gltf+json" } });
        }
        return new Response("Simulated failure", { status: 500 });
      },
    });

    try {
      await withThreeDisposeSpies(async ({ disposedGeos, disposedMats }) => {
        let caught: unknown;
        try {
          await withProgressEvent(() =>
            createVoyageSetpieces({
              assetsBase: `http://127.0.0.1:${server.port}`,
              texturePrefix: `http://127.0.0.1:${server.port}/textures`,
            }),
          );
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeDefined();
        expect(disposedGeos.size).toBeGreaterThanOrEqual(7);
        expect(disposedMats.size).toBeGreaterThanOrEqual(7);
      });
    } finally {
      server.stop(true);
    }
  }, 30000);

  test("set-tropical-beach (Beach water) and set-forest-clearing dispose all non-shared geometries on handle.dispose()", async () => {
    await withThreeDisposeSpies(async ({ disposedGeos }) => {
      const beach = await createTropicalBeachSet({ voyage: false });
      const beachWater = beach.parts.water as THREE.Mesh;
      expect(beachWater.name).toBe("Beach water");
      expect(beachWater.geometry.getAttribute("position").count).toBe(73408);
      const beachGeos = collectNonSharedGeometries(beach.group);
      expect(beachGeos.has(beachWater.geometry)).toBe(true);

      beach.dispose();
      for (const geo of beachGeos) {
        expect(disposedGeos.has(geo)).toBe(true);
      }
    });

    await withThreeDisposeSpies(async ({ disposedGeos }) => {
      const clearing = await createForestClearingSet({ camp: true });
      const clearingGeos = collectNonSharedGeometries(clearing.group);
      expect(clearingGeos.size).toBeGreaterThan(0);

      const boulders = clearing.parts.boulders;
      const pebbleClones: THREE.Mesh[] = [];
      boulders.traverse((o) => {
        if (o instanceof THREE.Mesh && o.parent?.name === "ClearingPebbleTemplate") {
          pebbleClones.push(o);
        }
      });
      expect(pebbleClones.length).toBe(46);
      const pebbleGeo = pebbleClones[0]!.geometry;
      expect(pebbleGeo.getAttribute("position").count).toBe(540);
      for (const clone of pebbleClones) clone.removeFromParent();

      clearing.dispose();
      for (const geo of clearingGeos) {
        expect(disposedGeos.has(geo)).toBe(true);
      }
      expect(disposedGeos.has(pebbleGeo)).toBe(true);
    });
  }, 45000);
});
