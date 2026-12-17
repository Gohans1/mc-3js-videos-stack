import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  createFlotsamPatch,
  createShoreFinds,
  createVoyageIslet,
  createVoyageSetpieces,
  createWrackLine,
  VOYAGE_LANE,
  voyageAlongAt,
  voyageLaneAt,
} from "../src/coastal-kit";
import {
  createTropicalBeachSet,
  TROPICAL_BEACH_ASSETS,
  tropicalBeachHeight,
  tropicalBeachInland,
  tropicalBeachShoreZ,
} from "../src/sets/tropical-beach";
import type { Species } from "film-stage/nature";

function trackDispose(res: THREE.EventDispatcher<{ dispose: unknown }>): { count: number } {
  const rec = { count: 0 };
  res.addEventListener("dispose", () => {
    rec.count += 1;
  });
  return rec;
}

function makeMinimalGltfJson(colorHex: readonly [number, number, number]): string {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const bytes = new Uint8Array(positions.buffer);
  const b64 = Buffer.from(bytes).toString("base64");
  return JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [
      {
        primitives: [{ attributes: { POSITION: 0 }, material: 0 }],
      },
    ],
    materials: [
      {
        name: "TestMat",
        pbrMetallicRoughness: {
          baseColorFactor: [colorHex[0], colorHex[1], colorHex[2], 1],
          roughnessFactor: 0.6,
        },
      },
    ],
    buffers: [{ uri: `data:application/octet-stream;base64,${b64}`, byteLength: bytes.byteLength }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bytes.byteLength, target: 34962 }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: "VEC3",
        min: [0, 0, 0],
        max: [1, 1, 0],
      },
    ],
  });
}

function makeMockSpecies(): {
  species: Species;
  geoTracker: { count: number };
  matTracker: { count: number };
  depthTracker: { count: number };
  dispose: () => void;
} {
  const geo = new THREE.BoxGeometry(0.4, 2, 0.4);
  const mat = new THREE.MeshStandardMaterial({ color: "#4d7830" });
  const depth = new THREE.MeshDepthMaterial();
  const geoTracker = trackDispose(geo);
  const matTracker = trackDispose(mat);
  const depthTracker = trackDispose(depth);
  return {
    species: [[{ geometry: geo, material: mat, depth }]],
    geoTracker,
    matTracker,
    depthTracker,
    dispose: () => {
      geo.dispose();
      mat.dispose();
      depth.dispose();
    },
  };
}

describe("Coastal Kit & Tropical Beach Set", () => {
  test("coastal-kit standalone props build, place, and dispose idempotently", async () => {
    const sfStandalone = createShoreFinds();
    expect(sfStandalone.bounds.isEmpty()).toBe(false);
    expect(sfStandalone.meshes.length).toBe(4);
    const parent = new THREE.Group();
    parent.add(sfStandalone.group);
    sfStandalone.dispose();
    sfStandalone.dispose();
    expect(sfStandalone.group.parent).toBeNull();

    const sfPlaced = createShoreFinds({
      standalone: false,
      heightAt: tropicalBeachHeight,
      shoreZAt: tropicalBeachShoreZ,
    });
    expect(sfPlaced.meshes.length).toBe(4);
    sfPlaced.dispose();

    const wrackStandalone = createWrackLine();
    expect(wrackStandalone.mesh.count).toBe(260);
    parent.add(wrackStandalone.group);
    wrackStandalone.dispose();
    wrackStandalone.dispose();
    expect(wrackStandalone.group.parent).toBeNull();

    const flotsam = await createFlotsamPatch();
    expect(flotsam.bounds.isEmpty()).toBe(false);
    expect(flotsam.group.children.length).toBe(22);
    parent.add(flotsam.group);
    flotsam.dispose();
    flotsam.dispose();
    expect(flotsam.group.parent).toBeNull();
  });

  test("createVoyageIslet & createVoyageSetpieces preserve caller species, propagate bounds, and support stage/time controls", async () => {
    const palmMock = makeMockSpecies();
    const mangroveMock = makeMockSpecies();

    const islet = await createVoyageIslet({
      palmSpecies: palmMock.species,
      mangroveSpecies: mangroveMock.species,
      shadowCenter: [-50, 0, 30],
      shadowReach: 18,
      waterLevel: 0.4,
      shadedFog: 0.35,
    });
    expect(islet.bounds.isEmpty()).toBe(false);
    expect(islet.ground.uniforms.uShadedFog?.value).toBe(0.35);
    expect((islet.ground.uniforms.uShadowCentre!.value as THREE.Vector3).toArray()).toEqual([
      -50, 0, 30,
    ]);
    expect(islet.ground.uniforms.uShadowReach?.value).toBe(18);
    expect(islet.ground.uniforms.uWaterLevel?.value).toBe(0.4);

    const holder = new THREE.Group();
    holder.add(islet.group);
    islet.dispose();
    islet.dispose();
    expect(islet.group.parent).toBeNull();
    expect(palmMock.geoTracker.count).toBe(0);
    expect(palmMock.matTracker.count).toBe(0);
    expect(palmMock.depthTracker.count).toBe(0);
    expect(mangroveMock.geoTracker.count).toBe(0);
    expect(mangroveMock.matTracker.count).toBe(0);

    const voyage = await createVoyageSetpieces({
      palmSpecies: palmMock.species,
      mangroveSpecies: mangroveMock.species,
      initialStage: "none",
    });
    expect(voyage.parts.islet.visible).toBe(false);
    expect(voyage.parts.wreck.visible).toBe(false);
    expect(voyage.parts.raft.visible).toBe(false);

    voyage.showVoyageStage("wreck");
    expect(voyage.parts.islet.visible).toBe(false);
    expect(voyage.parts.wreck.visible).toBe(true);
    expect(voyage.parts.flotsam.visible).toBe(true);
    expect(voyage.parts.raft.visible).toBe(false);

    voyage.setVoyageTime(2.3);
    expect(voyage.parts.islet.visible).toBe(true);
    expect(voyage.parts.wreck.visible).toBe(false);

    voyage.setVoyageTime(3.5);
    expect(voyage.parts.wreck.visible).toBe(true);
    expect(voyage.parts.flotsam.visible).toBe(true);

    voyage.setVoyageTime(4.65);
    expect(voyage.parts.raft.visible).toBe(true);

    voyage.setShadowBounds([12, 0, -8], 24);
    voyage.setWaterLevel(0.25);
    expect((voyage.islet.ground.uniforms.uShadowCentre!.value as THREE.Vector3).toArray()).toEqual([
      12, 0, -8,
    ]);
    expect(voyage.islet.ground.uniforms.uShadowReach?.value).toBe(24);
    expect(voyage.islet.ground.uniforms.uWaterLevel?.value).toBe(0.25);

    holder.add(voyage.group);
    voyage.dispose();
    voyage.dispose();
    expect(voyage.group.parent).toBeNull();
    expect(palmMock.geoTracker.count).toBe(0);
    expect(mangroveMock.matTracker.count).toBe(0);

    palmMock.dispose();
    mangroveMock.dispose();
  });

  test("createTropicalBeachSet builds offline with exact parity math, controls, crow spot stability, and clean disposal", async () => {
    expect(TROPICAL_BEACH_ASSETS.length).toBe(12);
    expect(VOYAGE_LANE.from.toArray()).toEqual([-16, 11.6]);
    expect(voyageAlongAt(2.3)).toBeGreaterThan(40);
    expect(voyageLaneAt(0).toArray()).toEqual([-16, 11.6]);
    expect(tropicalBeachShoreZ(0)).toBeCloseTo(-0.32675, 4);
    expect(tropicalBeachInland(0, -5)).toBeCloseTo(4.66687, 4);
    expect(tropicalBeachHeight(0, -5)).toBeCloseTo(0.46371, 4);

    const palmMock = makeMockSpecies();
    const mangroveMock = makeMockSpecies();
    const set = await createTropicalBeachSet({
      palms: palmMock.species,
      mangroves: { red: mangroveMock.species, tall: mangroveMock.species },
      voyage: true,
      daylight: 0.5,
      dent: { cell: 0.5, side: 3, x: -4, z: -10, depth: [0, 0, 0, 0, -0.3, 0, 0, 0, 0] },
    });

    expect(set.counts).toEqual({ red: 4817, tall: 3243, palms: 55, bushes: 544 });
    expect(set.lightingPresetIds).toEqual(["tropicalBeach"]);
    expect(set.anchors.dropSpot.pos.x).toBe(-3.5);
    expect(set.anchors.baskShore.pos.z).toBe(-2.0);
    expect(set.anchors.surfEntry.pos.z).toBe(2.7);
    expect(set.ground.uniforms.uShadedFog?.value).toBe(0.35);
    expect(set.voyage?.islet.ground.uniforms.uShadedFog?.value).toBe(0.35);

    set.setShadowBounds([-70, 0, 45], 26);
    set.setWaterLevel(0.5);
    expect((set.ground.uniforms.uShadowCentre!.value as THREE.Vector3).toArray()).toEqual([
      -70, 0, 45,
    ]);
    expect(set.ground.uniforms.uShadowReach?.value).toBe(26);
    expect(set.ground.uniforms.uWaterLevel?.value).toBe(0.5);
    expect((set.voyage!.islet.ground.uniforms.uShadowCentre!.value as THREE.Vector3).toArray()).toEqual([
      -70, 0, 45,
    ]);
    expect(set.voyage!.islet.ground.uniforms.uShadowReach?.value).toBe(26);
    expect(set.voyage!.islet.ground.uniforms.uWaterLevel?.value).toBe(0.5);

    set.setWind(0.6);
    set.setDaylight(0.1);
    set.setSkyLight("#88aaff");
    set.setVoyageTime(3.5);
    expect(set.voyage!.parts.wreck.visible).toBe(true);
    set.showVoyageStage("raft");
    expect(set.voyage!.parts.raft.visible).toBe(true);
    expect(set.voyage!.parts.wreck.visible).toBe(false);
    set.pressDent(1);
    set.update(1.2);

    const parent = new THREE.Group();
    parent.add(set.group);
    set.dispose();
    set.dispose();
    expect(set.group.parent).toBeNull();
    set.update(2.0);
    set.setWind(0.2);
    set.setDaylight(0.8);
    set.setWaterLevel(0);
    set.setShadowBounds([0, 0, 0], 10);
    set.setVoyageTime(2.3);
    set.showVoyageStage("all");
    set.pressDent(0);

    expect(palmMock.geoTracker.count).toBe(0);
    expect(palmMock.matTracker.count).toBe(0);
    expect(mangroveMock.geoTracker.count).toBe(0);
    expect(mangroveMock.matTracker.count).toBe(0);
    palmMock.dispose();
    mangroveMock.dispose();
  }, 15000);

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

  test("disposes fader-displaced GLTF materials and keeps crow #3 on its own spot across update(t)", async () => {
    const trawlerGltf = makeMinimalGltfJson([0.8, 0.2, 0.2]);
    const raftGltf = makeMinimalGltfJson([0.5, 0.35, 0.2]);
    const crowGltf = makeMinimalGltfJson([0.05, 0.05, 0.08]);

    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/models/rusty-trawler.glb") {
          return new Response(trawlerGltf, { headers: { "Content-Type": "model/gltf+json" } });
        }
        if (path === "/models/drift-raft.glb") {
          return new Response(raftGltf, { headers: { "Content-Type": "model/gltf+json" } });
        }
        if (path === "/models/crow.glb") {
          return new Response(crowGltf, { headers: { "Content-Type": "model/gltf+json" } });
        }
        return new Response("Not found", { status: 404 });
      },
    });

    const origClone = THREE.Material.prototype.clone;
    const origDispose = THREE.Material.prototype.dispose;
    try {
      const base = `http://127.0.0.1:${server.port}`;
      const palmMock = makeMockSpecies();
      const mangroveMock = makeMockSpecies();

      const warmup = await withProgressEvent(() =>
        createVoyageSetpieces({
          assetsBase: base,
          texturePrefix: "",
          palmSpecies: palmMock.species,
          mangroveSpecies: mangroveMock.species,
          initialStage: "all",
        }),
      );
      warmup.dispose();

      const voyageTestMats = new Set<THREE.Material>();
      const disposedTestMats = new Set<THREE.Material>();
      THREE.Material.prototype.clone = function (this: THREE.Material) {
        const copy = origClone.call(this);
        if (copy.name === "TestMat") voyageTestMats.add(copy);
        return copy;
      };
      THREE.Material.prototype.dispose = function (this: THREE.Material) {
        if (voyageTestMats.has(this)) disposedTestMats.add(this);
        return origDispose.call(this);
      };

      let voyage: Awaited<ReturnType<typeof createVoyageSetpieces>>;
      try {
        voyage = await withProgressEvent(() =>
          createVoyageSetpieces({
            assetsBase: base,
            texturePrefix: "",
            palmSpecies: palmMock.species,
            mangroveSpecies: mangroveMock.species,
            initialStage: "all",
          }),
        );
      } finally {
        THREE.Material.prototype.clone = origClone;
      }

      expect(voyageTestMats.size).toBeGreaterThanOrEqual(4);

      const beach = await withProgressEvent(() =>
        createTropicalBeachSet({
          assetsBase: base,
          texturePrefix: "",
          palms: palmMock.species,
          mangroves: { red: mangroveMock.species, tall: mangroveMock.species },
          voyage: false,
          crows: 3,
        }),
      );

      expect(beach.crows.length).toBe(3);
      const initPos0 = beach.crows[0]!.group.position.clone();
      const initPos2 = beach.crows[2]!.group.position.clone();
      expect(initPos2.distanceTo(initPos0)).toBeGreaterThan(0.5);

      beach.update(0.5);
      const afterPos0 = beach.crows[0]!.group.position;
      const afterPos2 = beach.crows[2]!.group.position;
      expect(afterPos2.distanceTo(afterPos0)).toBeGreaterThan(0.5);
      expect(Math.hypot(afterPos2.x - 0.55, afterPos2.z - -1.2)).toBeLessThan(0.01);

      voyage.dispose();
      beach.dispose();
      expect(disposedTestMats.size).toBe(voyageTestMats.size);
      for (const m of voyageTestMats) {
        expect(disposedTestMats.has(m)).toBe(true);
      }
      palmMock.dispose();
      mangroveMock.dispose();
    } finally {
      THREE.Material.prototype.clone = origClone;
      THREE.Material.prototype.dispose = origDispose;
      server.stop(true);
    }
  }, 15000);
});
