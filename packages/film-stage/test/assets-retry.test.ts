import { describe, expect, spyOn, test } from "bun:test";

import * as THREE from "three";

import { loadModel, loadSky, loadSurface } from "../src/assets";

const TRIANGLE = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
const MINIMAL_GLTF = {
  asset: { version: "2.0" },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ name: "PropMesh", mesh: 0 }],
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

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

const MINIMAL_HDR = Buffer.concat([
  Buffer.from("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 2\n", "ascii"),
  Buffer.from([128, 128, 128, 128, 128, 128, 128, 128]),
]);

async function withProgressEvent<T>(run: () => Promise<T>): Promise<T> {
  const had = "ProgressEvent" in globalThis;
  if (!had) Reflect.set(globalThis, "ProgressEvent", class extends Event {});
  try {
    return await run();
  } finally {
    if (!had) Reflect.deleteProperty(globalThis, "ProgressEvent");
  }
}

async function withImageDocument<T>(run: () => Promise<T>): Promise<T> {
  const had = "document" in globalThis;
  const prev = Reflect.get(globalThis, "document");
  Reflect.set(globalThis, "document", {
    createElementNS() {
      const el = new EventTarget() as EventTarget & {
        src: string;
        complete: boolean;
        naturalWidth: number;
        naturalHeight: number;
      };
      el.complete = false;
      el.naturalWidth = 1;
      el.naturalHeight = 1;
      Object.defineProperty(el, "src", {
        set(url: string) {
          fetch(url)
            .then((res) => {
              el.complete = true;
              el.dispatchEvent(new Event(res.ok ? "load" : "error"));
            })
            .catch(() => el.dispatchEvent(new Event("error")));
        },
      });
      return el;
    },
  });
  try {
    return await run();
  } finally {
    if (had) Reflect.set(globalThis, "document", prev);
    else Reflect.deleteProperty(globalThis, "document");
  }
}

describe("loadModel transient retry and cache eviction", () => {
  test("retries transient HTTP 503 and succeeds on the third attempt", async () => {
    let hits = 0;
    const server = Bun.serve({
      port: 0,
      fetch() {
        hits++;
        if (hits < 3) return new Response("busy", { status: 503 });
        return Response.json(MINIMAL_GLTF);
      },
    });
    try {
      const model = await withProgressEvent(() => loadModel(`${server.url}retry-503.gltf`));
      expect(hits).toBe(3);
      expect(model.getObjectByName("PropMesh")).toBeInstanceOf(THREE.Mesh);
    } finally {
      server.stop(true);
    }
  });

  test("retries transient TypeError Failed to fetch from local server", async () => {
    let calls = 0;
    const server = Bun.serve({
      port: 0,
      fetch: () => Response.json(MINIMAL_GLTF),
    });
    const targetUrl = `${server.url}retry-net.gltf`;
    const origFetch = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const reqUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (reqUrl === targetUrl) {
        calls++;
        if (calls === 1) return Promise.reject(new TypeError("Failed to fetch"));
      }
      return origFetch(input, init);
    }) as typeof fetch;
    try {
      const model = await withProgressEvent(() => loadModel(targetUrl));
      expect(calls).toBe(2);
      expect(model.getObjectByName("PropMesh")).toBeInstanceOf(THREE.Mesh);
    } finally {
      globalThis.fetch = origFetch;
      server.stop(true);
    }
  });

  test("fails immediately without retry on HTTP 404 and on corrupt glTF parse errors", async () => {
    let hits404 = 0;
    let hitsBad = 0;
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/missing.gltf") {
          hits404++;
          return new Response("not found", { status: 404 });
        }
        hitsBad++;
        return new Response("{not-json", { headers: { "content-type": "application/json" } });
      },
    });
    try {
      await expect(
        withProgressEvent(() => loadModel(`${server.url}missing.gltf`)),
      ).rejects.toThrow();
      expect(hits404).toBe(1);

      await expect(
        withProgressEvent(() => loadModel(`${server.url}corrupt.gltf`)),
      ).rejects.toThrow();
      expect(hitsBad).toBe(1);
    } finally {
      server.stop(true);
    }
  });

  test("evicts rejected Promise from models cache so a later call retries and succeeds", async () => {
    let fail = true;
    let hits = 0;
    const server = Bun.serve({
      port: 0,
      fetch() {
        hits++;
        if (fail) return new Response("down", { status: 503 });
        return Response.json(MINIMAL_GLTF);
      },
    });
    try {
      const url = `${server.url}evict.gltf`;
      await expect(withProgressEvent(() => loadModel(url))).rejects.toThrow();
      expect(hits).toBe(3);

      fail = false;
      const model = await withProgressEvent(() => loadModel(url));
      expect(hits).toBe(4);
      expect(model.getObjectByName("PropMesh")).toBeInstanceOf(THREE.Mesh);
    } finally {
      server.stop(true);
    }
  });
});

describe("loadSurface and loadSky transient retry and cache eviction", () => {
  test("loadSurface retries transient 503 on surface.json and texture, and fails immediately on 404", async () => {
    let jsonHits = 0;
    let imgHits = 0;
    let missingHits = 0;
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/missing/surface.json") {
          missingHits++;
          return new Response("nope", { status: 404 });
        }
        if (path === "/flaky/surface.json") {
          jsonHits++;
          if (jsonHits === 1) return new Response("busy", { status: 503 });
          return Response.json({ map: "color.png" });
        }
        imgHits++;
        if (imgHits === 1) return new Response("busy", { status: 503 });
        return new Response(PNG_1X1, { headers: { "content-type": "image/png" } });
      },
    });
    try {
      await withImageDocument(async () => {
        const mat = await loadSurface(`${server.url}flaky/`);
        expect(jsonHits).toBe(2);
        expect(imgHits).toBe(2);
        expect(mat.map).toBeInstanceOf(THREE.Texture);

        await expect(loadSurface(`${server.url}missing/`)).rejects.toThrow(/surface\.json/);
        expect(missingHits).toBe(1);
      });
    } finally {
      server.stop(true);
    }
  });

  test("loadSurface evicts rejected image Promise so a later load retries and succeeds", async () => {
    let failImg = true;
    let imgHits = 0;
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        if (path.endsWith("/surface.json")) return Response.json({ map: "evict.png" });
        imgHits++;
        if (failImg) return new Response("down", { status: 503 });
        return new Response(PNG_1X1, { headers: { "content-type": "image/png" } });
      },
    });
    try {
      await withImageDocument(async () => {
        await expect(loadSurface(`${server.url}evict-tex/`)).rejects.toBeInstanceOf(Event);
        expect(imgHits).toBe(3);

        failImg = false;
        const mat = await loadSurface(`${server.url}evict-tex/`);
        expect(imgHits).toBe(4);
        expect(mat.map).toBeInstanceOf(THREE.Texture);
      });
    } finally {
      server.stop(true);
    }
  });

  test("loadSky retries transient 503 and fails immediately on 404", async () => {
    let hdrHits = 0;
    let missingHits = 0;
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/missing.hdr") {
          missingHits++;
          return new Response("not found", { status: 404 });
        }
        hdrHits++;
        if (hdrHits === 1) return new Response("busy", { status: 503 });
        return new Response(MINIMAL_HDR, { headers: { "content-type": "application/octet-stream" } });
      },
    });
    const fakeEnv = new THREE.Texture();
    const pmremFromEq = spyOn(THREE.PMREMGenerator.prototype, "fromEquirectangular").mockReturnValue(
      { texture: fakeEnv, dispose() {} } as unknown as THREE.WebGLRenderTarget,
    );
    const pmremDispose = spyOn(THREE.PMREMGenerator.prototype, "dispose").mockImplementation(
      () => {},
    );
    try {
      const sky = await withProgressEvent(() =>
        loadSky({} as THREE.WebGLRenderer, `${server.url}flaky.hdr`, { backdrop: "none" }),
      );
      expect(hdrHits).toBe(2);
      expect(sky.env).toBe(fakeEnv);
      sky.dispose();

      await expect(
        withProgressEvent(() =>
          loadSky({} as THREE.WebGLRenderer, `${server.url}missing.hdr`, { backdrop: "none" }),
        ),
      ).rejects.toThrow();
      expect(missingHits).toBe(1);
    } finally {
      pmremFromEq.mockRestore();
      pmremDispose.mockRestore();
      server.stop(true);
    }
  });
});
