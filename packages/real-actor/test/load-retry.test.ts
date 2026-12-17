import { describe, expect, spyOn, test } from "bun:test";

import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";

import { castPerson, motionLibrary } from "../src/perform";
import { loadMotions, loadPerson } from "../src/person";

const TRIANGLE = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
const PERSON_GLTF = {
  asset: { version: "2.0" },
  scene: 0,
  scenes: [{ nodes: [0, 1] }],
  nodes: [
    { name: "mixamorigHips" },
    { name: "Body", mesh: 0 },
  ],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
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
  bufferViews: [{ buffer: 0, byteLength: TRIANGLE.length }],
  buffers: [
    {
      byteLength: TRIANGLE.length,
      uri: `data:application/octet-stream;base64,${TRIANGLE.toString("base64")}`,
    },
  ],
};

async function withProgressEvent<T>(run: () => Promise<T>): Promise<T> {
  const had = "ProgressEvent" in globalThis;
  if (!had) Reflect.set(globalThis, "ProgressEvent", class extends Event {});
  try {
    return await run();
  } finally {
    if (!had) Reflect.deleteProperty(globalThis, "ProgressEvent");
  }
}

describe("loadPerson and castPerson transient retry and cache eviction", () => {
  test("loadPerson retries transient 503 and succeeds, but fails immediately on 404 and parse errors", async () => {
    let flakyHits = 0;
    let missingHits = 0;
    let corruptHits = 0;
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/missing.glb") {
          missingHits++;
          return new Response("not found", { status: 404 });
        }
        if (path === "/corrupt.glb") {
          corruptHits++;
          return new Response("not-a-gltf", { headers: { "content-type": "application/json" } });
        }
        flakyHits++;
        if (flakyHits === 1) return new Response("busy", { status: 503 });
        return Response.json(PERSON_GLTF);
      },
    });
    try {
      const person = await withProgressEvent(() => loadPerson(`${server.url}flaky.glb`));
      expect(flakyHits).toBe(2);
      expect(person.name).toBe("flaky");

      await expect(
        withProgressEvent(() => loadPerson(`${server.url}missing.glb`)),
      ).rejects.toThrow();
      expect(missingHits).toBe(1);

      await expect(
        withProgressEvent(() => loadPerson(`${server.url}corrupt.glb`)),
      ).rejects.toThrow();
      expect(corruptHits).toBe(1);
    } finally {
      server.stop(true);
    }
  });

  test("castPerson evicts a rejected Promise so a subsequent call retries and succeeds", async () => {
    let fail = true;
    let hits = 0;
    const server = Bun.serve({
      port: 0,
      fetch() {
        hits++;
        if (fail) return new Response("down", { status: 503 });
        return Response.json(PERSON_GLTF);
      },
    });
    try {
      const url = `${server.url}cast-evict.glb`;
      await expect(withProgressEvent(() => castPerson(url))).rejects.toThrow();
      expect(hits).toBe(3);

      fail = false;
      const actor = await withProgressEvent(() => castPerson(url));
      expect(hits).toBe(4);
      expect(actor.getObjectByName("mixamorigHips")).toBeInstanceOf(THREE.Object3D);
    } finally {
      server.stop(true);
    }
  });
});

describe("loadMotions and motionLibrary transient retry and cache eviction", () => {
  test("loadMotions retries transient TypeError Failed to fetch on FBX and fails immediately on 404 without ProgressEvent", async () => {
    const fbxGroup = new THREE.Group();
    const hips = new THREE.Bone();
    hips.name = "mixamorigHips";
    fbxGroup.add(hips);
    fbxGroup.animations = [new THREE.AnimationClip("Walk", 1, [])];

    let fbxAttempts = 0;
    const origFetch = globalThis.fetch;
    const parseSpy = spyOn(FBXLoader.prototype, "parse").mockImplementation(() => fbxGroup);
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      fbxAttempts++;
      if (url.endsWith("missing.fbx")) {
        return new Response("not found", { status: 404 });
      }
      if (fbxAttempts < 3) throw new TypeError("Failed to fetch");
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    }) as typeof fetch;
    try {
      const lib = await loadMotions("http://localhost/walk.fbx");
      expect(fbxAttempts).toBe(3);
      expect(lib.rig).toBe("mixamo");
      expect(lib.clips.map((c) => c.name)).toEqual(["Walk"]);

      fbxAttempts = 0;
      await expect(loadMotions("http://localhost/missing.fbx")).rejects.toThrow(/404/);
      expect(fbxAttempts).toBe(1);
    } finally {
      globalThis.fetch = origFetch;
      parseSpy.mockRestore();
    }
  });

  test("motionLibrary evicts a rejected Promise so a subsequent call retries and succeeds", async () => {
    let fail = true;
    let hits = 0;
    const server = Bun.serve({
      port: 0,
      fetch() {
        hits++;
        if (fail) return new Response("down", { status: 503 });
        return Response.json(PERSON_GLTF);
      },
    });
    try {
      const url = `${server.url}motions-evict.glb`;
      await expect(withProgressEvent(() => motionLibrary(url))).rejects.toThrow();
      expect(hits).toBe(3);

      fail = false;
      const lib = await withProgressEvent(() => motionLibrary(url));
      expect(hits).toBe(4);
      expect(lib.rig).toBe("mixamo");
    } finally {
      server.stop(true);
    }
  });
});
