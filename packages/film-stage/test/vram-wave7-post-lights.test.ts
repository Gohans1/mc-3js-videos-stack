import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { type GLTF, GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import { clearModelTextureLoader, loadModel } from "../src/assets";
import { renderCheckViews } from "../src/check-page";
import { createBedTexture, createRiverWater } from "../src/nature";
import { createFftOcean } from "../src/water-fft";

function makeFftMockRenderer() {
  let currentTarget: THREE.WebGLRenderTarget | null = null;
  let renderCalls = 0;
  let throwOnCall = -1;
  const renderer = {
    autoClear: true,
    getRenderTarget: () => currentTarget,
    setRenderTarget(target: THREE.WebGLRenderTarget | null) {
      currentTarget = target;
    },
    render() {
      renderCalls++;
      if (throwOnCall > 0 && renderCalls === throwOnCall) {
        throwOnCall = -1;
        throw new Error("simulated fft pass failure");
      }
    },
  } as unknown as THREE.WebGLRenderer;
  return {
    renderer,
    getRenderCalls: () => renderCalls,
    reset() {
      renderCalls = 0;
    },
    failOnCall(n: number) {
      throwOnCall = n;
    },
  };
}

function makeRiverMockRenderer() {
  let currentTarget: THREE.WebGLRenderTarget | null = null;
  const renderedTargets: (THREE.WebGLRenderTarget | null)[] = [];
  let throwOnWaveCall = -1;
  let waveCallCount = 0;
  const renderer = {
    autoClear: true,
    shadowMap: { enabled: false, autoUpdate: true },
    getDrawingBufferSize(out: THREE.Vector2) {
      return out.set(320, 180);
    },
    getRenderTarget: () => currentTarget,
    setRenderTarget(target: THREE.WebGLRenderTarget | null) {
      currentTarget = target;
    },
    render() {
      renderedTargets.push(currentTarget);
      if (currentTarget && currentTarget.width === 512 && currentTarget.height === 512) {
        waveCallCount++;
        if (throwOnWaveCall > 0 && waveCallCount === throwOnWaveCall) {
          throwOnWaveCall = -1;
          throw new Error("simulated wave pass failure");
        }
      }
    },
  } as unknown as THREE.WebGLRenderer;
  return {
    renderer,
    renderedTargets,
    reset() {
      renderedTargets.length = 0;
      waveCallCount = 0;
    },
    failOnWaveCall(n: number) {
      throwOnWaveCall = n;
    },
  };
}

describe("Wave-7 Issue 1: createFftOcean GPU FFT timestamp cache", () => {
  test("skips redundant GPU FFT passes at identical t, invalidates on setWind, and recovers from throw", () => {
    const mock = makeFftMockRenderer();
    const ocean = createFftOcean(mock.renderer, {
      quality: "draft",
      fftSize: 64,
      cascades: 2,
    });
    const stages = Math.round(Math.log2(64));
    const expectedPasses = 2 * (2 * (1 + 2 * stages) + 2);

    try {
      ocean.update(1.5);
      expect(mock.getRenderCalls()).toBe(expectedPasses);
      expect(ocean.material.uniforms.uTime.value).toBe(1.5);
      expect(mock.renderer.autoClear).toBe(true);
      expect(mock.renderer.getRenderTarget()).toBeNull();

      mock.reset();
      ocean.update(1.5);
      expect(mock.getRenderCalls()).toBe(0);
      expect(ocean.material.uniforms.uTime.value).toBe(1.5);

      ocean.update(2.25);
      expect(mock.getRenderCalls()).toBe(expectedPasses);
      expect(ocean.material.uniforms.uTime.value).toBe(2.25);

      mock.reset();
      ocean.setWind(18, 1.2);
      ocean.update(2.25);
      expect(mock.getRenderCalls()).toBe(expectedPasses);

      mock.reset();
      mock.failOnCall(5);
      expect(() => ocean.update(3.0)).toThrow("simulated fft pass failure");
      expect(mock.renderer.autoClear).toBe(true);
      expect(mock.renderer.getRenderTarget()).toBeNull();

      mock.reset();
      ocean.update(3.0);
      expect(mock.getRenderCalls()).toBe(expectedPasses);

      mock.reset();
      ocean.update(3.0);
      expect(mock.getRenderCalls()).toBe(0);
    } finally {
      ocean.dispose();
    }
  });
});

describe("Wave-7 Issue 2: createRiverWater wave cascade timestamp cache", () => {
  test("skips redundant 512^2 wave cascades when uTime is unchanged while still rendering reflection and refraction", () => {
    const mock = makeRiverMockRenderer();
    const bed = createBedTexture({ x: [-5, 5], z: [-5, 5] }, [4, 4], () => ({
      bed: -1,
      flowX: 0.4,
      flowZ: 0,
      river: 1,
    }));
    const geometry = new THREE.PlaneGeometry(10, 10, 2, 2);
    const water = createRiverWater({ geometry, bed });
    const scene = new THREE.Scene();
    scene.add(water.mesh);
    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    camera.position.set(0, 3, 6);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);

    const waveTextures = new Set([
      water.uniforms.tWave0!.value,
      water.uniforms.tWave1!.value,
      water.uniforms.tWave2!.value,
    ]);
    const countWavePasses = () =>
      mock.renderedTargets.filter((rt) => rt !== null && waveTextures.has(rt.texture)).length;

    try {
      water.update(1.0);
      water.prepare(mock.renderer, scene, camera);
      expect(countWavePasses()).toBe(3);
      expect(mock.renderedTargets.length).toBe(5);

      mock.reset();
      water.prepare(mock.renderer, scene, camera);
      expect(countWavePasses()).toBe(0);
      expect(mock.renderedTargets.length).toBe(2);

      mock.reset();
      water.update(1.25);
      water.prepare(mock.renderer, scene, camera);
      expect(countWavePasses()).toBe(3);
      expect(mock.renderedTargets.length).toBe(5);

      mock.reset();
      water.update(2.0);
      mock.failOnWaveCall(2);
      expect(() => water.prepare(mock.renderer, scene, camera)).toThrow(
        "simulated wave pass failure",
      );

      mock.reset();
      water.prepare(mock.renderer, scene, camera);
      expect(countWavePasses()).toBe(3);
      expect(mock.renderedTargets.length).toBe(5);
    } finally {
      water.dispose();
      geometry.dispose();
      bed.texture.dispose();
    }
  });
});

describe("Wave-7 Issue 4: renderCheckViews complete GPU & scene resource disposal", () => {
  function installCheckPageHarness(onLoadFbx: () => Promise<THREE.Group>) {
    const g = globalThis as { window?: unknown; fetch: typeof fetch };
    const origWindow = g.window;
    const origFetch = g.fetch;
    const origDetect = KTX2Loader.prototype.detectSupport;
    const origKtx2Dispose = KTX2Loader.prototype.dispose;
    const origFbxParse = FBXLoader.prototype.parse;
    const origRoomDispose = RoomEnvironment.prototype.dispose;
    let stashedFbx: THREE.Group | null = null;

    const events = {
      addedListeners: 0,
      removedListeners: 0,
      ktx2Disposed: 0,
      roomDisposed: 0,
      pmremDisposed: 0,
      envTargetDisposed: 0,
      shadowMapDisposed: 0,
      rendererDisposed: 0,
      contextLossForced: 0,
    };

    const sceneObjects = new Set<THREE.Object3D>();
    const shadowMaps: THREE.WebGLRenderTarget[] = [];

    g.window = {
      addEventListener() {
        events.addedListeners++;
      },
      removeEventListener() {
        events.removedListeners++;
      },
    };

    KTX2Loader.prototype.detectSupport = function () {
      return this;
    };
    KTX2Loader.prototype.dispose = function () {
      events.ktx2Disposed++;
      return this;
    };
    RoomEnvironment.prototype.dispose = function () {
      events.roomDisposed++;
      return origRoomDispose.call(this);
    };
    g.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (/\.fbx(?:$|\?)/i.test(url)) {
        stashedFbx = await onLoadFbx();
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => new ArrayBuffer(0),
        } as unknown as Response;
      }
      return origFetch(input, init);
    }) as typeof fetch;
    FBXLoader.prototype.parse = () => stashedFbx ?? new THREE.Group();

    const createRenderer = () =>
      ({
        domElement: { toDataURL: () => "data:image/jpeg;base64,QUFB" },
        outputColorSpace: THREE.SRGBColorSpace,
        toneMapping: THREE.NoToneMapping,
        toneMappingExposure: 1,
        shadowMap: { enabled: false, type: THREE.PCFShadowMap },
        setPixelRatio() {},
        setSize() {},
        render(scene: THREE.Scene) {
          scene.traverse((obj) => {
            sceneObjects.add(obj);
            if (obj instanceof THREE.DirectionalLight && obj.castShadow && !obj.shadow.map) {
              const rt = new THREE.WebGLRenderTarget(1024, 1024);
              rt.addEventListener("dispose", () => {
                events.shadowMapDisposed++;
              });
              obj.shadow.map = rt;
              shadowMaps.push(rt);
            }
          });
        },
        dispose() {
          events.rendererDisposed++;
        },
        forceContextLoss() {
          events.contextLossForced++;
        },
      }) as unknown as THREE.WebGLRenderer;

    const createPmrem = () =>
      ({
        fromScene() {
          const rt = new THREE.WebGLRenderTarget(16, 16);
          rt.addEventListener("dispose", () => {
            events.envTargetDisposed++;
          });
          return rt;
        },
        dispose() {
          events.pmremDisposed++;
        },
      }) as unknown as THREE.PMREMGenerator;

    return {
      events,
      sceneObjects,
      options: { createRenderer, createPmrem },
      restore() {
        KTX2Loader.prototype.detectSupport = origDetect;
        KTX2Loader.prototype.dispose = origKtx2Dispose;
        FBXLoader.prototype.parse = origFbxParse;
        RoomEnvironment.prototype.dispose = origRoomDispose;
        g.fetch = origFetch;
        clearModelTextureLoader(null as unknown as KTX2Loader);
        if (origWindow === undefined) delete g.window;
        else g.window = origWindow;
      },
    };
  }

  test("disposes RoomEnvironment, PMREM RT, shadow map, helpers (including replaced grid and bigGrid), FBX assets, and forces context loss", async () => {
    const modelGeo = new THREE.BoxGeometry(5, 5, 5);
    const vCount = modelGeo.attributes.position!.count;
    const skinIndices = new Uint16Array(vCount * 4);
    const skinWeights = new Float32Array(vCount * 4);
    for (let i = 0; i < vCount; i++) skinWeights[i * 4] = 1;
    modelGeo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndices, 4));
    modelGeo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeights, 4));
    const modelTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const modelMat = new THREE.MeshStandardMaterial({ map: modelTex });
    const bone = new THREE.Bone();
    const skeleton = new THREE.Skeleton([bone]);
    const boneTex = new THREE.DataTexture(new Float32Array(16), 4, 1, THREE.RGBAFormat, THREE.FloatType);
    skeleton.boneTexture = boneTex;

    const disposedCounts = {
      modelGeo: 0,
      modelMat: 0,
      modelTex: 0,
      boneTex: 0,
    };
    modelGeo.addEventListener("dispose", () => disposedCounts.modelGeo++);
    modelMat.addEventListener("dispose", () => disposedCounts.modelMat++);
    modelTex.addEventListener("dispose", () => disposedCounts.modelTex++);
    boneTex.addEventListener("dispose", () => disposedCounts.boneTex++);

    const harness = installCheckPageHarness(async () => {
      const group = new THREE.Group();
      const mesh = new THREE.SkinnedMesh(modelGeo, modelMat);
      mesh.add(bone);
      mesh.bind(skeleton);
      group.add(mesh);
      return group;
    });

    const helperGeos = new Set<THREE.BufferGeometry>();
    const helperMats = new Set<THREE.Material>();
    const disposedHelpers = new Set<object>();
    const origGeoDispose = THREE.BufferGeometry.prototype.dispose;
    const origMatDispose = THREE.Material.prototype.dispose;
    THREE.BufferGeometry.prototype.dispose = function () {
      disposedHelpers.add(this);
      return origGeoDispose.call(this);
    };
    THREE.Material.prototype.dispose = function () {
      disposedHelpers.add(this);
      return origMatDispose.call(this);
    };

    try {
      const result = await renderCheckViews("/models/large-prop.fbx", harness.options);
      expect(result.views.length).toBe(6);
      expect(result.runtimeErrors).toEqual([]);

      let gridHelpersSeen = 0;
      for (const obj of harness.sceneObjects) {
        if (obj instanceof THREE.GridHelper) gridHelpersSeen++;
        const withGeo = obj as THREE.Object3D & { geometry?: THREE.BufferGeometry };
        if (withGeo.geometry) helperGeos.add(withGeo.geometry);
        const withMat = obj as THREE.Object3D & { material?: THREE.Material | THREE.Material[] };
        if (withMat.material) {
          for (const mat of [withMat.material].flat()) helperMats.add(mat);
        }
      }
      expect(gridHelpersSeen).toBe(2);
      for (const geo of helperGeos) expect(disposedHelpers.has(geo)).toBe(true);
      for (const mat of helperMats) expect(disposedHelpers.has(mat)).toBe(true);

      expect(disposedCounts).toEqual({ modelGeo: 1, modelMat: 1, modelTex: 1, boneTex: 1 });
      expect(harness.events).toEqual({
        addedListeners: 1,
        removedListeners: 1,
        ktx2Disposed: 1,
        roomDisposed: 1,
        pmremDisposed: 1,
        envTargetDisposed: 1,
        shadowMapDisposed: 1,
        rendererDisposed: 1,
        contextLossForced: 1,
      });
    } finally {
      THREE.BufferGeometry.prototype.dispose = origGeoDispose;
      THREE.Material.prototype.dispose = origMatDispose;
      harness.restore();
    }
  });

  test("disposes environment, PMREM, lights, KTX2, and WebGL context cleanly when model load fails early", async () => {
    const harness = installCheckPageHarness(async () => {
      throw new Error("fbx 404");
    });
    try {
      const result = await renderCheckViews("/models/missing.fbx", harness.options);
      expect(result.views).toEqual([]);
      expect(result.runtimeErrors).toContain("fbx 404");
      expect(harness.events).toEqual({
        addedListeners: 1,
        removedListeners: 1,
        ktx2Disposed: 1,
        roomDisposed: 1,
        pmremDisposed: 1,
        envTargetDisposed: 1,
        shadowMapDisposed: 0,
        rendererDisposed: 1,
        contextLossForced: 1,
      });
    } finally {
      harness.restore();
    }
  });

  test("disposes uncached GLB model resources in renderCheckViews without touching live loadModel cache", async () => {
    const origGltfLoad = GLTFLoader.prototype.loadAsync;
    const created: { geo: THREE.BufferGeometry; mat: THREE.Material; tex: THREE.Texture; counts: number[] }[] = [];
    GLTFLoader.prototype.loadAsync = (async () => {
      const geo = new THREE.BoxGeometry(1, 1, 1);
      const tex = new THREE.DataTexture(new Uint8Array([200, 180, 160, 255]), 1, 1);
      const mat = new THREE.MeshStandardMaterial({ map: tex });
      const counts = [0, 0, 0];
      geo.addEventListener("dispose", () => counts[0]!++);
      mat.addEventListener("dispose", () => counts[1]!++);
      tex.addEventListener("dispose", () => counts[2]!++);
      created.push({ geo, mat, tex, counts });
      const scene = new THREE.Group();
      scene.add(new THREE.Mesh(geo, mat));
      return { scene, animations: [] } as unknown as GLTF;
    }) as typeof GLTFLoader.prototype.loadAsync;

    const harness = installCheckPageHarness(async () => new THREE.Group());
    const url = "/models/wave7-shared-cache-test.glb";
    try {
      const cached = await loadModel(url);
      expect(created.length).toBe(1);

      const result = await renderCheckViews(url, harness.options);
      expect(result.views.length).toBe(6);
      expect(result.runtimeErrors).toEqual([]);
      expect(created.length).toBe(2);
      expect(created[0]!.counts).toEqual([0, 0, 0]);
      expect(created[1]!.counts).toEqual([1, 1, 1]);
      expect(harness.events.envTargetDisposed).toBe(1);
      expect(harness.events.rendererDisposed).toBe(1);
      expect(harness.events.contextLossForced).toBe(1);

      const cachedAgain = await loadModel(url);
      expect(created.length).toBe(2);
      expect((cachedAgain.children[0] as THREE.Mesh).geometry).toBe(
        (cached.children[0] as THREE.Mesh).geometry,
      );
      expect(created[0]!.counts).toEqual([0, 0, 0]);
    } finally {
      GLTFLoader.prototype.loadAsync = origGltfLoad;
      harness.restore();
    }
  });
});
