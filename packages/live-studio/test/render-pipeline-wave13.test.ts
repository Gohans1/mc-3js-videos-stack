import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { join } from "node:path";

import * as THREE from "three";

import { releaseSceneDraw } from "../app/picture/release-scene";
import { createSwiftShaderWebView } from "./helpers/webview.mjs";

function makeMinimalValidTriangleGltf(): string {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const bytes = new Uint8Array(positions.buffer);
  const b64 = Buffer.from(bytes).toString("base64");
  return JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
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

async function openWave13BrowserPage() {
  const entry = join(import.meta.dir, "gpu/wave13-browser.tsx");
  const built = await Bun.build({
    entrypoints: [entry],
    target: "browser",
  });
  if (!built.success) throw new AggregateError(built.logs, `could not bundle ${entry}`);
  const files = new Map(built.outputs.map((o) => [o.path.replace(/^\.\//, "/"), o]));
  const entryJs = built.outputs.find((o) => o.kind === "entry-point")!.path.replace(/^\.\//, "/");
  const validGltf = makeMinimalValidTriangleGltf();
  const emptyGltf = JSON.stringify({ asset: { version: "2.0" }, scenes: [{}], scene: 0 });

  const server = Bun.serve({
    port: 0,
    fetch: (req) => {
      const path = new URL(req.url).pathname;
      if (path === "/models/invalid.glb") {
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          headers: { "content-type": "model/gltf-binary" },
        });
      }
      if (path === "/models/empty.gltf") {
        return new Response(emptyGltf, {
          headers: { "content-type": "model/gltf+json" },
        });
      }
      if (path === "/models/valid.gltf") {
        return new Response(validGltf, {
          headers: { "content-type": "model/gltf+json" },
        });
      }
      const file = files.get(path);
      if (file) return new Response(file);
      return new Response(`<!doctype html><script type="module" src="${entryJs}"></script>`, {
        headers: { "content-type": "text/html" },
      });
    },
  });

  const view = await createSwiftShaderWebView({ webgl: true });
  try {
    await view.navigate(server.url.href);
  } catch (err) {
    view.close();
    server.stop(true);
    throw err;
  }
  return {
    run: <T,>(expr: string) => view.evaluate(expr) as Promise<T>,
    close: () => {
      view.close();
      server.stop(true);
    },
  };
}

describe("Wave-13 releaseSceneDraw resource disposal", () => {
  test("disposes InstancedMesh, deduplicated SkinnedMesh skeletons, shadow mapPass, and ShaderMaterial uniform textures while sparing protected textures", () => {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    const disposedTexs = new Set<THREE.Texture>();

    const origGeoDispose = THREE.BufferGeometry.prototype.dispose;
    const origMatDispose = THREE.Material.prototype.dispose;
    const origTexDispose = THREE.Texture.prototype.dispose;

    const geoSpy = spyOn(THREE.BufferGeometry.prototype, "dispose").mockImplementation(
      function (this: THREE.BufferGeometry) {
        disposedGeos.add(this);
        return origGeoDispose.call(this);
      },
    );
    const matSpy = spyOn(THREE.Material.prototype, "dispose").mockImplementation(
      function (this: THREE.Material) {
        disposedMats.add(this);
        return origMatDispose.call(this);
      },
    );
    const texSpy = spyOn(THREE.Texture.prototype, "dispose").mockImplementation(
      function (this: THREE.Texture) {
        disposedTexs.add(this);
        return origTexDispose.call(this);
      },
    );

    try {
      const scene = new THREE.Scene();

      const instGeo = new THREE.BoxGeometry(1, 1, 1);
      const instMat = new THREE.MeshStandardMaterial();
      const instMesh = new THREE.InstancedMesh(instGeo, instMat, 3);
      let instDisposeCalls = 0;
      const origInstDispose = instMesh.dispose.bind(instMesh);
      instMesh.dispose = () => {
        instDisposeCalls += 1;
        origInstDispose();
      };
      scene.add(instMesh);

      const boneA = new THREE.Bone();
      const sharedSkeleton = new THREE.Skeleton([boneA]);
      let sharedSkeletonDisposes = 0;
      const origSharedSkelDispose = sharedSkeleton.dispose.bind(sharedSkeleton);
      sharedSkeleton.dispose = () => {
        sharedSkeletonDisposes += 1;
        origSharedSkelDispose();
      };

      const skinGeoA = new THREE.BoxGeometry(1, 1, 1);
      const skinGeoB = new THREE.BoxGeometry(1, 1, 1);
      const skinMat = new THREE.MeshStandardMaterial();
      const skinnedA = new THREE.SkinnedMesh(skinGeoA, skinMat);
      const skinnedB = new THREE.SkinnedMesh(skinGeoB, skinMat);
      skinnedA.bind(sharedSkeleton);
      skinnedB.bind(sharedSkeleton);
      scene.add(skinnedA, skinnedB);

      const boneB = new THREE.Bone();
      const uniqueSkeleton = new THREE.Skeleton([boneB]);
      let uniqueSkeletonDisposes = 0;
      const origUniqueSkelDispose = uniqueSkeleton.dispose.bind(uniqueSkeleton);
      uniqueSkeleton.dispose = () => {
        uniqueSkeletonDisposes += 1;
        origUniqueSkelDispose();
      };
      const skinGeoC = new THREE.BoxGeometry(1, 1, 1);
      const skinnedC = new THREE.SkinnedMesh(skinGeoC, skinMat);
      skinnedC.bind(uniqueSkeleton);
      scene.add(skinnedC);

      const light = new THREE.DirectionalLight();
      const shadowMapDepth = new THREE.DepthTexture(32, 32);
      const shadowMap = new THREE.WebGLRenderTarget(32, 32, { depthTexture: shadowMapDepth });
      const shadowMapPassDepth = new THREE.DepthTexture(32, 32);
      const shadowMapPass = new THREE.WebGLRenderTarget(32, 32, {
        depthTexture: shadowMapPassDepth,
      });
      let mapDisposes = 0;
      let mapPassDisposes = 0;
      const origMapDispose = shadowMap.dispose.bind(shadowMap);
      shadowMap.dispose = () => {
        mapDisposes += 1;
        origMapDispose();
      };
      const origMapPassDispose = shadowMapPass.dispose.bind(shadowMapPass);
      shadowMapPass.dispose = () => {
        mapPassDisposes += 1;
        origMapPassDispose();
      };
      light.shadow.map = shadowMap;
      light.shadow.mapPass = shadowMapPass;
      scene.add(light);

      const uniformSingleTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      const uniformArrTex0 = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      const uniformArrTex1 = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      const sharedTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      sharedTex.userData.shared = true;
      const cachedTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      cachedTex.userData.cached = true;
      const persistentTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      persistentTex.userData.isPersistent = true;
      const rt = new THREE.WebGLRenderTarget(4, 4);
      const rtTex = rt.texture;

      const shaderMat = new THREE.ShaderMaterial({
        uniforms: {
          uSingle: { value: uniformSingleTex },
          uList: { value: [uniformArrTex0, null, uniformArrTex1] },
          uShared: { value: sharedTex },
          uCached: { value: cachedTex },
          uPersistent: { value: persistentTex },
          uRt: { value: rtTex },
          uScalar: { value: 42 },
        },
      });
      const shaderGeo = new THREE.PlaneGeometry(1, 1);
      scene.add(new THREE.Mesh(shaderGeo, shaderMat));

      let forceLossCalls = 0;
      const fakeDraw = Object.assign(() => {}, {
        tools: {
          scene,
          renderer: {
            renderLists: { dispose: () => {} },
            dispose: () => {},
            forceContextLoss: () => {
              forceLossCalls += 1;
            },
          },
        },
      });

      releaseSceneDraw(
        fakeDraw as unknown as Parameters<typeof releaseSceneDraw>[0],
        undefined,
        { loseContext: "never" },
      );

      expect(forceLossCalls).toBe(0);
      expect(instDisposeCalls).toBe(1);
      expect(sharedSkeletonDisposes).toBe(1);
      expect(uniqueSkeletonDisposes).toBe(1);
      expect(mapDisposes).toBe(1);
      expect(mapPassDisposes).toBe(1);
      expect(disposedTexs.has(shadowMapDepth)).toBe(true);
      expect(disposedTexs.has(shadowMapPassDepth)).toBe(true);
      expect(disposedGeos.has(instGeo)).toBe(true);
      expect(disposedGeos.has(skinGeoA)).toBe(true);
      expect(disposedGeos.has(skinGeoB)).toBe(true);
      expect(disposedGeos.has(skinGeoC)).toBe(true);
      expect(disposedGeos.has(shaderGeo)).toBe(true);
      expect(disposedMats.has(instMat)).toBe(true);
      expect(disposedMats.has(skinMat)).toBe(true);
      expect(disposedMats.has(shaderMat)).toBe(true);
      expect(disposedTexs.has(uniformSingleTex)).toBe(true);
      expect(disposedTexs.has(uniformArrTex0)).toBe(true);
      expect(disposedTexs.has(uniformArrTex1)).toBe(true);
      expect(disposedTexs.has(sharedTex)).toBe(false);
      expect(disposedTexs.has(cachedTex)).toBe(false);
      expect(disposedTexs.has(persistentTex)).toBe(false);
      expect(disposedTexs.has(rtTex)).toBe(false);
      rt.dispose();
    } finally {
      geoSpy.mockRestore();
      matSpy.mockRestore();
      texSpy.mockRestore();
    }
  });
});

describe("Wave-13 PropModelPreview error-path and webglcontextlost cleanup", () => {
  let page: Awaited<ReturnType<typeof openWave13BrowserPage>> | null = null;

  beforeAll(async () => {
    page = await openWave13BrowserPage();
  }, 45_000);

  afterAll(() => {
    page?.close();
    page = null;
  });

  test("releases WebGLRenderer and KTX2Loader immediately on parse and empty-model errors without double-disposing on unmount", async () => {
    const result = await page!.run<{
      invalidBeforeUnmount: {
        statusText: string;
        ktx2Disposes: number;
        loseContextCalls: number;
        activeContextLostListeners: number;
        contextLost: boolean;
      };
      invalidAfterUnmount: {
        ktx2Disposes: number;
        loseContextCalls: number;
        activeContextLostListeners: number;
      };
      emptyBeforeUnmount: {
        statusText: string;
        ktx2Disposes: number;
        loseContextCalls: number;
        activeContextLostListeners: number;
        contextLost: boolean;
      };
      emptyAfterUnmount: {
        ktx2Disposes: number;
        loseContextCalls: number;
        activeContextLostListeners: number;
      };
    }>("testPropModelPreviewErrorPathsReleaseGlImmediately()");

    expect(result.invalidBeforeUnmount.statusText).toBe("Could not open this 3D preview.");
    expect(result.invalidBeforeUnmount.ktx2Disposes).toBe(1);
    expect(result.invalidBeforeUnmount.loseContextCalls).toBe(1);
    expect(result.invalidBeforeUnmount.activeContextLostListeners).toBe(1);
    expect(result.invalidBeforeUnmount.contextLost).toBe(true);
    expect(result.invalidAfterUnmount).toEqual({
      ktx2Disposes: 1,
      loseContextCalls: 1,
      activeContextLostListeners: 0,
    });

    expect(result.emptyBeforeUnmount.statusText).toBe("Could not open this 3D preview.");
    expect(result.emptyBeforeUnmount.ktx2Disposes).toBe(1);
    expect(result.emptyBeforeUnmount.loseContextCalls).toBe(1);
    expect(result.emptyBeforeUnmount.activeContextLostListeners).toBe(1);
    expect(result.emptyBeforeUnmount.contextLost).toBe(true);
    expect(result.emptyAfterUnmount).toEqual({
      ktx2Disposes: 1,
      loseContextCalls: 1,
      activeContextLostListeners: 0,
    });
  }, 45_000);

  test("handles webglcontextlost with preventDefault, resource disposal, error status, and listener cleanup on unmount", async () => {
    const result = await page!.run<{
      readyContextAlive: boolean;
      listenersWhileReady: number;
      afterLost: {
        defaultPrevented: boolean;
        statusText: string;
        ktx2Disposes: number;
        loseContextCalls: number;
        geoDisposes: number;
        matDisposes: number;
        activeContextLostListeners: number;
      };
      afterUnmount: {
        ktx2Disposes: number;
        loseContextCalls: number;
        geoDisposes: number;
        matDisposes: number;
        activeContextLostListeners: number;
      };
      staleDefaultPrevented: boolean;
    }>("testPropModelPreviewWebglContextLostCleanup()");

    expect(result.readyContextAlive).toBe(true);
    expect(result.listenersWhileReady).toBe(2);
    expect(result.afterLost.defaultPrevented).toBe(true);
    expect(result.afterLost.statusText).toContain("graphics context");
    expect(result.afterLost.ktx2Disposes).toBe(1);
    expect(result.afterLost.loseContextCalls).toBe(0);
    expect(result.afterLost.activeContextLostListeners).toBe(1);
    expect(result.afterLost.geoDisposes).toBeGreaterThanOrEqual(1);
    expect(result.afterLost.matDisposes).toBeGreaterThanOrEqual(1);
    expect(result.afterUnmount).toEqual({
      ktx2Disposes: 1,
      loseContextCalls: 0,
      geoDisposes: result.afterLost.geoDisposes,
      matDisposes: result.afterLost.matDisposes,
      activeContextLostListeners: 0,
    });
    expect(result.staleDefaultPrevented).toBe(false);
  }, 45_000);
});
