import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { loadModel } from "../src/assets";

describe("loadModel picks the level of detail", () => {
  const triangle = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
  const node = (name: string, lod?: number) => ({
    name,
    mesh: 0,
    ...(lod ? { extras: { lod: { index: lod, mesh: name.replace(/_LOD\d$/, "") } } } : {}),
  });
  const megascan = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0, 1, 2, 3] }],
    nodes: [node("SM_VarA"), node("SM_VarA_LOD1", 1), node("SM_VarB"), node("SM_VarB_LOD1", 1)],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteLength: triangle.length }],
    buffers: [{ byteLength: triangle.length, uri: `data:application/octet-stream;base64,${triangle.toString("base64")}` }],
  };
  const names = (model: THREE.Object3D) => model.children.map((c) => c.name);

  async function withGltfServer(doc: Record<string, unknown>, file: string, run: (url: string) => Promise<void>) {
    const server = Bun.serve({ port: 0, fetch: () => Response.json(doc) });
    const hasProgressEvent = "ProgressEvent" in globalThis;
    if (!hasProgressEvent) Reflect.set(globalThis, "ProgressEvent", class extends Event {});
    try {
      await run(`${server.url}${file}`);
    } finally {
      if (!hasProgressEvent) Reflect.deleteProperty(globalThis, "ProgressEvent");
      server.stop(true);
    }
  }

  test("a Megascans glTF keeps each variant's full-detail mesh and drops its lower LODs", async () => {
    await withGltfServer(megascan, "fern.gltf", async (url) => {
      expect(names(await loadModel(url))).toEqual(["SM_VarA", "SM_VarB"]);
    });
  });

  test("lod picks another level or all of them, each cached apart from the full-detail load", async () => {
    await withGltfServer(megascan, "fern-lod.gltf", async (url) => {
      expect(names(await loadModel(url))).toEqual(["SM_VarA", "SM_VarB"]);
      expect(names(await loadModel(url, { lod: 1 }))).toEqual(["SM_VarA_LOD1", "SM_VarB_LOD1"]);
      expect(names(await loadModel(url, { lod: "all" }))).toEqual(["SM_VarA", "SM_VarA_LOD1", "SM_VarB", "SM_VarB_LOD1"]);
      expect(names(await loadModel(url, { sanitize: true }))).toEqual(["SM_VarA", "SM_VarB"]);
      expect(names(await loadModel(url, { sanitize: true, lod: 1 }))).toEqual(["SM_VarA_LOD1", "SM_VarB_LOD1"]);
      await expect(loadModel(url, { lod: 3 })).rejects.toThrow(/no LOD3/);
    });
  });

  test("keeps lower-LOD meshes when a glTF has no primary mesh at all", async () => {
    const lowerOnly = {
      ...megascan,
      scenes: [{ nodes: [0, 1] }],
      nodes: [node("SM_VarA_LOD1", 1), node("SM_VarB_LOD2", 2)],
    };
    await withGltfServer(lowerOnly, "lower-only.gltf", async (url) => {
      expect(names(await loadModel(url))).toEqual(["SM_VarA_LOD1", "SM_VarB_LOD2"]);
    });
  });
});
