import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { CameraLabEngine } from "./CameraLabEngine";
import { PostFxPipeline } from "./postfx";

function makeStubRenderer() {
  const boundTargets: (THREE.WebGLRenderTarget | null)[] = [];
  const renderer = {
    capabilities: { isWebGL2: true },
    extensions: { has: () => true },
    setRenderTarget(rt: THREE.WebGLRenderTarget | null) {
      boundTargets.push(rt);
    },
    setScissorTest() {},
    setViewport() {},
    setScissor() {},
    clearDepth() {},
    render() {},
  } as unknown as THREE.WebGLRenderer;
  return { renderer, boundTargets };
}

describe("Wave-7 Issue 3: PostFxPipeline releaseTargets & CameraLabEngine domain switch", () => {
  test("releaseTargets disposes sceneRT, depthTexture, halfRT_A, halfRT_B and re-allocates cleanly on next camera render", () => {
    const pipeline = new PostFxPipeline(false);
    const { renderer, boundTargets } = makeStubRenderer();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(22, 16 / 9, 0.1, 120);

    try {
      pipeline.renderViewport(renderer, scene, camera, 0, 0, 1280, 720, 2.5, 1.4, 0, 0, 0, 1);
      const firstRts = Array.from(
        new Set(boundTargets.filter((rt): rt is THREE.WebGLRenderTarget => rt !== null)),
      );
      expect(firstRts.length).toBe(3);

      const sceneRt = firstRts.find((rt) => rt.depthTexture !== null);
      expect(sceneRt).toBeDefined();
      const depthTex = sceneRt!.depthTexture!;

      let rtDisposals = 0;
      let depthDisposals = 0;
      for (const rt of firstRts) {
        rt.addEventListener("dispose", () => rtDisposals++);
      }
      depthTex.addEventListener("dispose", () => depthDisposals++);

      pipeline.releaseTargets();
      expect(rtDisposals).toBe(3);
      expect(depthDisposals).toBe(1);

      pipeline.releaseTargets();
      expect(rtDisposals).toBe(3);
      expect(depthDisposals).toBe(1);

      boundTargets.length = 0;
      pipeline.renderViewport(renderer, scene, camera, 0, 0, 1280, 720, 2.5, 1.4, 0, 0, 0, 1);
      const secondRts = Array.from(
        new Set(boundTargets.filter((rt): rt is THREE.WebGLRenderTarget => rt !== null)),
      );
      expect(secondRts.length).toBe(3);
      for (const rt of secondRts) {
        expect(firstRts.includes(rt)).toBe(false);
      }
    } finally {
      pipeline.dispose();
    }
  });

  test("CameraLabEngine.activateDomain releases PostFxPipeline RTs when switching to dances or assets and keeps them in camera", async () => {
    const pipeline = new PostFxPipeline(false);
    const { renderer, boundTargets } = makeStubRenderer();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(22, 16 / 9, 0.1, 120);

    const activateDomain = (
      CameraLabEngine.prototype as unknown as {
        activateDomain: (this: Record<string, unknown>, domain: "camera" | "dances" | "assets") => Promise<void>;
      }
    ).activateDomain;

    const makeMockEngine = () => ({
      domainLoadSeq: 0,
      disposed: false,
      state: {
        domain: "camera",
        theme: "dark",
        danceAngle: "front",
        danceId: "idle",
        assetAngle: "front",
        assetCutaway: true,
        assetId: "studio",
        danceLoading: false,
        assetLoading: false,
        playing: false,
      },
      layoutDirty: false,
      shadowDirty: false,
      mountedDomain: "camera",
      directorDragging: true,
      directorPointerId: 1,
      dancesController: { unmount() {} },
      assetsController: { unmount() {} },
      lightingRig: { setTheme() {}, applyLightingOverride() {}, applyCurrentSky() {} },
      soundstage: { setStudioFloorVisible() {}, setCameraPropsVisible() {} },
      director: { group: { visible: true } },
      postfx: pipeline,
      updateLayout() {},
      markDirty() {},
      emitState() {},
      emitFrame() {},
      isHidden: () => true,
      scheduleTick() {},
      createDomainContext: () => ({}),
      ensureDancesController: async () => ({
        mount() {},
        setTheme() {},
        setAngle() {},
        loadDance: async () => {},
        getDanceId: () => "idle",
      }),
      ensureAssetsController: async () => ({
        mount() {},
        setTheme() {},
        setAngle() {},
        setCutaway() {},
        loadAsset: async () => {},
        getTelemetry: () => ({ assetId: "studio" }),
      }),
    });

    try {
      const engine = makeMockEngine();

      pipeline.renderViewport(renderer, scene, camera, 0, 0, 1280, 720, 2.5, 1.4, 0, 0, 0, 1);
      const cameraRts = Array.from(
        new Set(boundTargets.filter((rt): rt is THREE.WebGLRenderTarget => rt !== null)),
      );
      let disposedOnCamera = 0;
      for (const rt of cameraRts) rt.addEventListener("dispose", () => disposedOnCamera++);

      await activateDomain.call(engine, "camera");
      expect(disposedOnCamera).toBe(0);

      await activateDomain.call(engine, "dances");
      expect(disposedOnCamera).toBe(3);

      boundTargets.length = 0;
      await activateDomain.call(engine, "camera");
      pipeline.renderViewport(renderer, scene, camera, 0, 0, 1280, 720, 2.5, 1.4, 0, 0, 0, 1);
      const reloadedRts = Array.from(
        new Set(boundTargets.filter((rt): rt is THREE.WebGLRenderTarget => rt !== null)),
      );
      expect(reloadedRts.length).toBe(3);
      let disposedOnAssets = 0;
      for (const rt of reloadedRts) rt.addEventListener("dispose", () => disposedOnAssets++);

      await activateDomain.call(engine, "assets");
      expect(disposedOnAssets).toBe(3);
    } finally {
      pipeline.dispose();
    }
  });

  test("PostFxPipeline enables sky tone-mapping uniform when skyDomeActive is true across DoF and whip-pan passes", () => {
    const pipeline = new PostFxPipeline(false);
    const { renderer } = makeStubRenderer();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(22, 16 / 9, 0.1, 120);
    const internals = pipeline as unknown as {
      compositeMat: THREE.ShaderMaterial;
      whipMat: THREE.ShaderMaterial;
    };

    try {
      expect(internals.compositeMat.fragmentShader).toContain("uSkyDomeActive > 0.5 || rawDepth < 0.99999");
      expect(internals.whipMat.fragmentShader).toContain("uSkyDomeActive > 0.5 || rawDepth < 0.99999");

      pipeline.renderViewport(renderer, scene, camera, 0, 0, 1280, 720, 2.5, 1.4, 0, 0, 0, 1, true);
      expect(internals.compositeMat.uniforms.uSkyDomeActive.value).toBe(1);

      pipeline.renderViewport(renderer, scene, camera, 0, 0, 1280, 720, 2.5, 1.4, 0, 0, 0, 1, false);
      expect(internals.compositeMat.uniforms.uSkyDomeActive.value).toBe(0);

      pipeline.renderViewport(renderer, scene, camera, 0, 0, 1280, 720, 3.6, 16, 0.4, 0, 0, 1, true);
      expect(internals.whipMat.uniforms.uSkyDomeActive.value).toBe(1);

      pipeline.renderViewport(renderer, scene, camera, 0, 0, 1280, 720, 3.6, 16, 0.4, 0, 0, 1, false);
      expect(internals.whipMat.uniforms.uSkyDomeActive.value).toBe(0);
    } finally {
      pipeline.dispose();
    }
  });
});
