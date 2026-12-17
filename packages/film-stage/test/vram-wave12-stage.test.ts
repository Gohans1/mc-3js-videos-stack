import { describe, expect, test } from "bun:test";
import { EffectComposer, EffectPass, type LookupTexture, Pass, RenderPass } from "postprocessing";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { loadModel } from "../src/assets";
import { makeAdjustments, makeLayerAdjustments } from "../src/grade";
import { createForest } from "../src/grass";
import { setupLookdev } from "../src/lookdev";
import { createPostPipeline } from "../src/post";
import {
  acquireProceduralNoiseField,
  createProceduralCloth,
  createProceduralPaper,
  disposeProceduralNoiseField,
  disposeProceduralPbrCaches,
} from "../src/procedural-pbr";
import {
  registerTransitionExtension,
  unregisterTransitionExtension,
} from "../src/transition-extension";
import { makeTransitions } from "../src/transitions";

const VALID_CUBE_LUT = "LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n";

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeMockRenderer(opts?: {
  throwOnRender?: boolean;
  failOnBufferNumber?: number;
  contextLost?: boolean;
}) {
  let w = 320;
  let h = 180;
  let currentTarget: THREE.WebGLRenderTarget | null = null;
  let nextBufId = 1;
  let contextLost = opts?.contextLost ?? false;
  const createdBuffers: { id: number }[] = [];
  const deletedBuffers: { id: number }[] = [];
  const boundTargets: (THREE.WebGLRenderTarget | null)[] = [];
  const noop = () => {};
  const gl = {
    UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892, DYNAMIC_DRAW: 0x88e8, MAX_SAMPLES: 0x8d57,
    RENDERBUFFER: 0x8d41, RENDERBUFFER_BINDING: 0x8ca7, RGBA8: 0x8058,
    getContextAttributes: () => ({ alpha: true }), getExtension: () => null,
    getParameter: (p: number) => (p === 0x8d57 ? 4 : null), isContextLost: () => contextLost,
    createBuffer: () => {
      const id = nextBufId++;
      if (opts?.failOnBufferNumber && id === opts.failOnBufferNumber) {
        throw new Error(`simulated createBuffer failure #${id}`);
      }
      const buf = { id };
      createdBuffers.push(buf);
      return buf;
    },
    bindBuffer: noop, bufferData: noop, bufferSubData: noop,
    deleteBuffer: (buf: { id: number }) => void deletedBuffers.push(buf),
    createRenderbuffer: () => ({}), bindRenderbuffer: noop,
    renderbufferStorageMultisample: noop, deleteRenderbuffer: noop,
  };
  const renderer = {
    domElement: { width: w, height: h, style: {} },
    capabilities: {
      isWebGL2: true,
      maxSamples: 4,
      maxTextureSize: 4096,
      logarithmicDepthBuffer: false,
      reversedDepthBuffer: false,
      getMaxAnisotropy: () => 8,
    },
    extensions: { has: () => false },
    info: { render: { frame: 1 } },
    shadowMap: { enabled: true, autoUpdate: true, needsUpdate: false },
    xr: { enabled: false },
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
    outputColorSpace: THREE.SRGBColorSpace,
    autoClear: true,
    autoClearDepth: true,
    getContext: () => gl,
    getSize: (out: THREE.Vector2) => out.set(w, h),
    getDrawingBufferSize: (out: THREE.Vector2) => out.set(w, h),
    setSize(nw: number, nh: number) {
      w = nw;
      h = nh;
      renderer.domElement.width = nw;
      renderer.domElement.height = nh;
    },
    getPixelRatio: () => 1,
    setPixelRatio: noop,
    getRenderTarget: () => currentTarget,
    setRenderTarget(t: THREE.WebGLRenderTarget | null) {
      currentTarget = t;
      boundTargets.push(t);
    },
    getViewport: (out: THREE.Vector4) => out.set(0, 0, w, h),
    setViewport: noop,
    getScissor: (out: THREE.Vector4) => out.set(0, 0, w, h),
    setScissor: noop,
    getScissorTest: () => false,
    setScissorTest: noop,
    getClearColor: (out: THREE.Color) => out.set(0x000000),
    getClearAlpha: () => 1,
    setClearColor: noop,
    setClearAlpha: noop,
    clear: noop,
    copyFramebufferToTexture: noop,
    render() {
      if (opts?.throwOnRender) throw new Error("simulated render failure");
    },
    dispose: noop,
  } as unknown as THREE.WebGLRenderer;
  return {
    renderer,
    createdBuffers,
    deletedBuffers,
    boundTargets,
    setContextLost: (v: boolean) => {
      contextLost = v;
    },
  };
}

function makeHeadlessWebGL2Canvas(): HTMLCanvasElement {
  const params: Record<number, unknown> = {
    0x1f02: "WebGL 2.0", 0x8b8c: "WebGL GLSL ES 3.00", 0x0d33: 4096, 0x851c: 4096,
    0x8d57: 4, 0x0ba2: new Int32Array([0, 0, 320, 180]), 0x0c10: new Int32Array([0, 0, 320, 180]),
  };
  const base: Record<string, unknown> = {
    VERSION: 0x1f02, SHADING_LANGUAGE_VERSION: 0x8b8c, MAX_TEXTURE_SIZE: 0x0d33,
    MAX_CUBE_MAP_TEXTURE_SIZE: 0x851c, MAX_SAMPLES: 0x8d57, VIEWPORT: 0x0ba2,
    SCISSOR_BOX: 0x0c10, FRAMEBUFFER_COMPLETE: 0x8cd5,
    getContextAttributes: () => ({ alpha: false, antialias: false, depth: true, stencil: false }),
    getExtension: () => null,
    getParameter: (p: number) => (p in params ? params[p] : 16),
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    getShaderParameter: () => true, getProgramParameter: () => true,
    getShaderInfoLog: () => "", getProgramInfoLog: () => "",
    getActiveUniform: () => ({ name: "u", size: 1, type: 0x1406 }),
    getActiveAttrib: () => ({ name: "a", size: 1, type: 0x1406 }),
    getUniformLocation: () => ({}), getAttribLocation: () => 0,
    checkFramebufferStatus: () => 0x8cd5, isContextLost: () => false,
  };
  const gl = new Proxy(base, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop.startsWith("create")) return () => ({});
      return prop === prop.toUpperCase() ? 1 : () => {};
    },
  });
  return {
    width: 320, height: 180, style: {},
    addEventListener() {}, removeEventListener() {}, getContext: () => gl,
  } as unknown as HTMLCanvasElement;
}

function captureHookUniforms(
  material: THREE.Material,
  renderer: THREE.WebGLRenderer,
): Record<string, THREE.IUniform> {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader:
      "#include <common>\n#include <begin_vertex>\n#include <uv_pars_vertex>\n#include <uv_vertex>",
    fragmentShader:
      "#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <lights_fragment_end>",
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, renderer);
  return shader.uniforms;
}

function makeCustomTree(): THREE.Group {
  const group = new THREE.Group();
  const branches = new THREE.Mesh(
    new THREE.BoxGeometry(0.4, 2, 0.4),
    new THREE.MeshStandardMaterial({ color: 0x553322 }),
  );
  branches.name = "branches";
  const leaves = new THREE.Mesh(
    new THREE.SphereGeometry(1, 6, 4),
    new THREE.MeshStandardMaterial({ color: 0x226622 }),
  );
  leaves.name = "leaves";
  group.add(branches, leaves);
  return group;
}

describe("Wave-12 film-stage VRAM fixes", () => {
  test("procedural-pbr marks all cached textures shared, disposes RT on render error, and setupLookdev.dispose cleans up noise fields", () => {
    disposeProceduralPbrCaches();
    const probeStub = makeMockRenderer();
    expect(acquireProceduralNoiseField(undefined, 64).userData.shared).toBe(true);

    const cloth = createProceduralCloth({ textureSize: 64 });
    expect(cloth.normalMap?.userData.shared).toBe(true);
    expect(
      (captureHookUniforms(cloth, probeStub.renderer).uWeaveInfo?.value as THREE.Texture | undefined)
        ?.userData.shared,
    ).toBe(true);
    cloth.dispose();

    const paper = createProceduralPaper({ textureSize: 64 });
    expect(
      (captureHookUniforms(paper, probeStub.renderer).uPaperField?.value as THREE.Texture | undefined)
        ?.userData.shared,
    ).toBe(true);
    paper.dispose();

    const throwing = makeMockRenderer({ throwOnRender: true });
    let failedRt: THREE.WebGLRenderTarget | null = null;
    let failedRtDisposed = 0;
    const origSetRT = throwing.renderer.setRenderTarget.bind(throwing.renderer);
    throwing.renderer.setRenderTarget = (t: THREE.WebGLRenderTarget | null) => {
      if (t && !failedRt) {
        failedRt = t;
        t.addEventListener("dispose", () => failedRtDisposed++);
      }
      origSetRT(t);
    };
    expect(() => acquireProceduralNoiseField(throwing.renderer, 64)).toThrow(
      "simulated render failure",
    );
    expect(failedRtDisposed).toBe(1);

    const g = globalThis as { cancelAnimationFrame?: unknown; requestAnimationFrame?: unknown };
    const prevCaf = g.cancelAnimationFrame;
    const prevRaf = g.requestAnimationFrame;
    g.cancelAnimationFrame = () => {};
    g.requestAnimationFrame = () => 0;
    try {
      const lookdev = setupLookdev({
        canvas: makeHeadlessWebGL2Canvas(),
        width: 320,
        height: 180,
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100),
        draft: true,
        godrays: false,
        ktx2TranscoderPath: false,
      });
      let lookdevRt: THREE.WebGLRenderTarget | null = null;
      let lookdevRtDisposed = 0;
      const origLookdevSetRT = lookdev.renderer.setRenderTarget.bind(lookdev.renderer);
      lookdev.renderer.setRenderTarget = (t: THREE.WebGLRenderTarget | null) => {
        if (t && !lookdevRt) {
          lookdevRt = t;
          t.addEventListener("dispose", () => lookdevRtDisposed++);
        }
        origLookdevSetRT(t);
      };
      lookdev.renderer.render = () => {};
      const gpuTex = acquireProceduralNoiseField(lookdev.renderer, 64);
      expect(gpuTex.userData.shared).toBe(true);
      expect(lookdevRt).not.toBeNull();
      lookdev.dispose();
      expect(lookdevRtDisposed).toBe(1);
    } finally {
      g.cancelAnimationFrame = prevCaf;
      g.requestAnimationFrame = prevRaf;
    }

    const standalone = makeMockRenderer();
    const standaloneTex = acquireProceduralNoiseField(standalone.renderer, 64);
    const standaloneRt = standalone.boundTargets.find((t) => t?.texture === standaloneTex) ?? null;
    let standaloneDisposed = 0;
    standaloneRt?.addEventListener("dispose", () => standaloneDisposed++);
    disposeProceduralPbrCaches();
    expect(standaloneDisposed).toBe(1);
    expect(acquireProceduralNoiseField(standalone.renderer, 64)).not.toBe(standaloneTex);
    disposeProceduralNoiseField(standalone.renderer);
    disposeProceduralPbrCaches();
  });

  test("createForest deletes raw WebGLBuffers for root and LOD children on dispose and rolls back partial buildLayer failures", () => {
    const stub = makeMockRenderer();
    const tree = makeCustomTree();
    const forest = createForest({
      renderer: stub.renderer,
      tree,
      count: 6,
      impostorGridSize: 2,
      impostorAtlasSize: 32,
    });
    expect(stub.createdBuffers.length).toBe(4);
    const geos = [
      forest.branches.geometry,
      forest.leaves.geometry,
      forest.branches.LODinfo?.objects?.[1]?.geometry,
      forest.leaves.LODinfo?.objects?.[1]?.geometry,
    ];
    forest.dispose();
    expect(stub.deletedBuffers.length).toBe(4);
    expect(new Set(stub.deletedBuffers)).toEqual(new Set(stub.createdBuffers));
    for (const g of geos) expect(g?.getAttribute("instanceIndex")).toBeUndefined();
    forest.dispose();
    expect(stub.deletedBuffers.length).toBe(4);

    const lostStub = makeMockRenderer();
    const lostForest = createForest({
      renderer: lostStub.renderer,
      tree,
      count: 4,
      impostorGridSize: 2,
      impostorAtlasSize: 32,
    });
    lostStub.setContextLost(true);
    lostForest.dispose();
    expect(lostStub.deletedBuffers.length).toBe(0);

    const partialStub = makeMockRenderer({ failOnBufferNumber: 3 });
    expect(() =>
      createForest({
        renderer: partialStub.renderer,
        tree,
        count: 4,
        impostorGridSize: 2,
        impostorAtlasSize: 32,
      }),
    ).toThrow("simulated createBuffer failure #3");
    expect(partialStub.createdBuffers.length).toBe(2);
    expect(new Set(partialStub.deletedBuffers)).toEqual(new Set(partialStub.createdBuffers));

    tree.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        (obj.material as THREE.Material).dispose();
      }
    });
  });

  test("makeAdjustments and makeLayerAdjustments guard in-flight LUT fetches and release preserves Pass.fullscreenGeometry", async () => {
    const prevFetch = globalThis.fetch;
    const stub = makeMockRenderer();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    let fullscreenGeoDisposes = 0;
    const onFullscreenDispose = () => fullscreenGeoDisposes++;
    Pass.fullscreenGeometry.addEventListener("dispose", onFullscreenDispose);

    try {
      const d1 = makeDeferred<Response>();
      globalThis.fetch = (() => d1.promise) as unknown as typeof fetch;
      const sharedCache = new Map<string, LookupTexture>();
      const composer = new EffectComposer(stub.renderer);
      composer.addPass(new RenderPass(scene, camera));
      composer.addPass(new EffectPass(camera));
      const adjust = makeAdjustments(composer, camera, { sharedImported: sharedCache });
      const pending = adjust.prepare([{ lut: { url: "https://wave12.test/a.cube" } }]);
      adjust.dispose();
      adjust.dispose();
      d1.resolve(new Response(VALID_CUBE_LUT, { status: 200 }));
      await pending;
      expect(sharedCache.size).toBe(0);

      const d2 = makeDeferred<Response>();
      globalThis.fetch = (() => d2.promise) as unknown as typeof fetch;
      const layerAdjust = makeLayerAdjustments(stub.renderer, { sharedImported: sharedCache });
      const layerPending = layerAdjust.prepare([{ lut: { url: "https://wave12.test/b.cube" } }]);
      layerAdjust.release();
      d2.resolve(new Response(VALID_CUBE_LUT, { status: 200 }));
      await layerPending;
      expect(sharedCache.size).toBe(0);
      layerAdjust([{ grade: { basic: { exposure: 10 } } }], 0);
      layerAdjust.release();
      layerAdjust.dispose();
      expect(fullscreenGeoDisposes).toBe(0);

      const d3 = makeDeferred<Response>();
      globalThis.fetch = (() => d3.promise) as unknown as typeof fetch;
      const post = createPostPipeline(stub.renderer, scene, camera, { width: 320, height: 180, draft: true });
      const postPending = post.layerAdjust.prepare([{ lut: { url: "https://wave12.test/c.cube" } }]);
      post.layerAdjust([{ grade: { basic: { exposure: 12 } } }], 0);
      post.layerAdjust([], 0);
      expect(fullscreenGeoDisposes).toBe(0);
      post.dispose();
      d3.resolve(new Response(VALID_CUBE_LUT, { status: 200 }));
      await postPending;
      post.layerAdjust([{ grade: { basic: { exposure: 12 } } }], 0);
      composer.dispose();
    } finally {
      Pass.fullscreenGeometry.removeEventListener("dispose", onFullscreenDispose);
      globalThis.fetch = prevFetch;
    }
  });

  test("makeTransitions clears external/prepared maps on disposeTransitions and bails cleanly mid-prepareFrame", async () => {
    const fxId = "wave12-ext-transition";
    const prepDeferred = makeDeferred<void>();
    let disposeCount = 0;
    let drawCount = 0;
    registerTransitionExtension({
      definition: { id: fxId, name: "Wave12 Ext", glsl: "" },
      create: () => ({
        prepare: () => prepDeferred.promise,
        draw: () => void drawCount++,
        dispose: () => void disposeCount++,
      }),
    });
    try {
      const stub = makeMockRenderer();
      const shots = [{ t: 0 }, { t: 2, transition: { fx: fxId, len: 1 } }];
      const tr = makeTransitions(stub.renderer, () => {}, () => shots, () => 4, {
        on: false,
        previewEffects: false,
      });
      const inFlight = tr.prepareFrame(2);
      tr.disposeTransitions();
      tr.disposeTransitions();
      expect(disposeCount).toBe(1);
      prepDeferred.resolve();
      await inFlight;
      expect(disposeCount).toBe(1);
      tr(2);
      expect(drawCount).toBe(0);
    } finally {
      unregisterTransitionExtension(fxId);
    }
  });

  test("loadModel with cache: false and maxTextureSize disposes replaced unshared textures and closes unused ImageBitmaps", async () => {
    const origLoadAsync = GLTFLoader.prototype.loadAsync;
    const origOffscreen = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
    let unsharedDisposed = 0;
    let unsharedClosed = 0;
    let sharedDisposed = 0;
    let sharedClosed = 0;
    let smallDisposed = 0;
    let smallClosed = 0;
    (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = class {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return { imageSmoothingQuality: "high", drawImage() {} };
      }
    };
    GLTFLoader.prototype.loadAsync = (async () => {
      const makeTex = (size: number, onDispose: () => void, onClose: () => void, shared = false) => {
        const tex = new THREE.Texture({ width: size, height: size, close: onClose } as unknown as TexImageSource);
        if (shared) tex.userData = { shared: true };
        tex.addEventListener("dispose", onDispose);
        return tex;
      };
      const mat = new THREE.MeshStandardMaterial({
        map: makeTex(512, () => unsharedDisposed++, () => unsharedClosed++),
        normalMap: makeTex(512, () => sharedDisposed++, () => sharedClosed++, true),
        roughnessMap: makeTex(64, () => smallDisposed++, () => smallClosed++),
      });
      const scene = new THREE.Group();
      scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat));
      return { scene, animations: [] };
    }) as unknown as typeof GLTFLoader.prototype.loadAsync;

    try {
      const root = await loadModel("mock://wave12-uncached.glb", { cache: false, maxTextureSize: 128 });
      const mesh = root.children[0] as THREE.Mesh;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      expect([unsharedDisposed, unsharedClosed]).toEqual([1, 1]);
      expect([sharedDisposed, sharedClosed]).toEqual([0, 0]);
      expect([smallDisposed, smallClosed]).toEqual([0, 0]);
      const img = mat.map?.source.data as { width?: number; height?: number };
      expect([img.width, img.height]).toEqual([128, 128]);
      mesh.geometry.dispose();
      mat.map?.dispose();
      mat.normalMap?.dispose();
      mat.roughnessMap?.dispose();
      mat.dispose();
    } finally {
      GLTFLoader.prototype.loadAsync = origLoadAsync;
      (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = origOffscreen;
    }
  });
});
