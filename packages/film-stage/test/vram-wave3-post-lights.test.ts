import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

import { bakeTwoBounceRoomEnv } from "../src/bounce";
import { bakeBoxProbe, bakeSceneProbe } from "../src/lights";
import { createBedTexture, createRiverWater } from "../src/nature";
import { createPostPipeline, withSharedShadows } from "../src/post";
import { createDualHdriSky } from "../src/sky";

function makeShadowTrackingRenderer(w = 1280, h = 720) {
  let currentTarget: THREE.WebGLRenderTarget | null = null;
  let shadowPasses = 0;
  const boundTargets: (THREE.WebGLRenderTarget | null)[] = [];
  const shadowMap = { enabled: true, autoUpdate: true, needsUpdate: false };
  const info = { render: { frame: 0 } };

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
    shadowMap,
    info,
    xr: { enabled: false },
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
    outputColorSpace: THREE.SRGBColorSpace,
    autoClear: true,
    autoClearDepth: true,
    getContext: () => ({
      MAX_SAMPLES: 0x8d57,
      RENDERBUFFER: 0x8d41,
      RENDERBUFFER_BINDING: 0x8ca7,
      RGBA8: 0x8058,
      getContextAttributes: () => ({ alpha: true }),
      getExtension: () => null,
      getParameter: (p: number) => (p === 0x8d57 ? 4 : null),
      createRenderbuffer: () => ({}),
      bindRenderbuffer: () => {},
      renderbufferStorageMultisample: () => {},
      deleteRenderbuffer: () => {},
    }),
    getSize: (out: THREE.Vector2) => out.set(w, h),
    getDrawingBufferSize: (out: THREE.Vector2) => out.set(w, h),
    setSize(nw: number, nh: number) {
      w = nw;
      h = nh;
    },
    getPixelRatio: () => 1,
    setPixelRatio() {},
    getRenderTarget: () => currentTarget,
    setRenderTarget(t: THREE.WebGLRenderTarget | null) {
      currentTarget = t;
      boundTargets.push(t);
    },
    getClearColor: (out: THREE.Color) => out.set(0x000000),
    getClearAlpha: () => 1,
    setClearColor() {},
    setClearAlpha() {},
    clear() {},
    copyFramebufferToTexture() {},
    render(scene: THREE.Object3D) {
      info.render.frame++;
      let hasShadowLight = false;
      scene?.traverse?.((obj) => {
        if ((obj as THREE.Light).isLight && obj.castShadow) hasShadowLight = true;
      });
      if (shadowMap.enabled && hasShadowLight && (shadowMap.autoUpdate || shadowMap.needsUpdate)) {
        shadowPasses++;
        shadowMap.needsUpdate = false;
      }
    },
    dispose() {},
  } as unknown as THREE.WebGLRenderer;

  return {
    renderer,
    shadowMap,
    boundTargets,
    getShadowPasses: () => shadowPasses,
    resetShadowPasses: () => {
      shadowPasses = 0;
    },
  };
}

describe("Wave-3 film-stage VRAM & redundant-pass fixes", () => {
  test("bakeSceneProbe, bakeBoxProbe, and bakeTwoBounceRoomEnv render shadow maps once instead of 6x/12x and respect caller autoUpdate=false", () => {
    const { renderer, shadowMap, getShadowPasses, resetShadowPasses } = makeShadowTrackingRenderer();
    const scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.castShadow = true;
    scene.add(sun);

    const origFromScene = THREE.PMREMGenerator.prototype.fromScene;
    const origDispose = THREE.PMREMGenerator.prototype.dispose;
    THREE.PMREMGenerator.prototype.fromScene = function mockFromScene(
      this: THREE.PMREMGenerator,
      sc: THREE.Scene,
    ) {
      const cam = new THREE.PerspectiveCamera(90, 1, 0.1, 50);
      for (let face = 0; face < 6; face++) {
        (this as unknown as { _renderer: THREE.WebGLRenderer })._renderer.render(sc, cam);
      }
      return new THREE.WebGLRenderTarget(16, 16);
    };
    THREE.PMREMGenerator.prototype.dispose = () => {};

    try {
      const p1 = bakeSceneProbe(renderer, scene, { position: [0, 1.5, 0], size: 64 });
      expect([getShadowPasses(), shadowMap.autoUpdate]).toEqual([1, true]);
      p1.dispose();

      resetShadowPasses();
      const p2 = bakeBoxProbe(renderer, scene, { center: [0, 1.5, 0], size: [6, 3, 6], resolution: 64 });
      expect([getShadowPasses(), shadowMap.autoUpdate]).toEqual([1, true]);
      p2.dispose();

      resetShadowPasses();
      const env = bakeTwoBounceRoomEnv(renderer, scene, { bounces: 2, size: 64 });
      expect([getShadowPasses(), shadowMap.autoUpdate]).toEqual([1, true]);
      env.dispose();

      resetShadowPasses();
      shadowMap.autoUpdate = false;
      shadowMap.needsUpdate = false;
      const p3 = bakeSceneProbe(renderer, scene, { size: 64 });
      const p4 = bakeBoxProbe(renderer, scene, { size: [4, 3, 4], resolution: 64 });
      const env2 = bakeTwoBounceRoomEnv(renderer, scene, { bounces: 2, size: 64 });
      expect([getShadowPasses(), shadowMap.autoUpdate, shadowMap.needsUpdate]).toEqual([0, false, false]);
      p3.dispose();
      p4.dispose();
      env2.dispose();
    } finally {
      THREE.PMREMGenerator.prototype.fromScene = origFromScene;
      THREE.PMREMGenerator.prototype.dispose = origDispose;
    }
  });

        test("createRiverWater.prepare shares a single shadow pass with post.render directly, via preRender hooks, and never strands autoUpdate=false", async () => {
    const { renderer, shadowMap, getShadowPasses, resetShadowPasses } = makeShadowTrackingRenderer(640, 360);
    const scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.castShadow = true;
    scene.add(sun);
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    cam.position.set(0, 3, 6);
    cam.lookAt(0, 0, 0);

    const bed = createBedTexture({ x: [-5, 5], z: [-5, 5] }, [4, 4], () => ({
      bed: -1,
      flowX: 0,
      flowZ: 1,
      river: 1,
    }));
    const geo = new THREE.PlaneGeometry(10, 10);
    geo.rotateX(-Math.PI / 2);
    const waterA = createRiverWater({ geometry: geo, bed });
    const waterB = createRiverWater({ geometry: geo, bed });
    scene.add(waterA.mesh, waterB.mesh);
    const post = createPostPipeline(renderer, scene, cam, { ao: false, dof: false, smaa: false });

    resetShadowPasses();
    waterA.prepare(renderer, scene, cam);
    expect(shadowMap.autoUpdate).toBe(true);
    post.render(cam);
    expect([getShadowPasses(), shadowMap.autoUpdate]).toEqual([1, true]);

    resetShadowPasses();
    waterA.prepare(renderer, scene, cam);
    waterB.prepare(renderer, scene, cam);
    post.render(cam);
    expect(getShadowPasses()).toBe(1);

    resetShadowPasses();
    waterA.prepare(renderer, scene, cam);
    await Promise.resolve();
    post.render(cam);
    expect(getShadowPasses()).toBe(2);

    resetShadowPasses();
    waterA.prepare(renderer, scene, cam);
    shadowMap.needsUpdate = true;
    post.render(cam);
    expect(getShadowPasses()).toBe(2);

    resetShadowPasses();
    const removeHook = post.addPreRender((r, sc, c) => waterA.prepare(r, sc, c as THREE.PerspectiveCamera));
    post.render(cam);
    expect([getShadowPasses(), shadowMap.autoUpdate]).toEqual([1, true]);

    resetShadowPasses();
    waterA.mesh.visible = false;
    post.render(cam);
    expect(getShadowPasses()).toBe(1);
    waterA.mesh.visible = true;
    removeHook();

    resetShadowPasses();
    post.render(cam, { beforeRender: (r, sc, c) => waterA.prepare(r, sc, c as THREE.PerspectiveCamera) });
    expect(getShadowPasses()).toBe(1);

    resetShadowPasses();
    withSharedShadows(renderer, () => {
      waterA.prepare(renderer, scene, cam);
      renderer.render(scene, cam);
    });
    expect([getShadowPasses(), shadowMap.autoUpdate]).toEqual([1, true]);

    post.dispose();
    waterA.dispose();
    waterB.dispose();
    geo.dispose();
    bed.texture.dispose();
  });

  test("createDualHdriSky disposes scratch tintedEquirectTarget immediately in finally and skips identity quantized tints", async () => {
    const w = 1024;
    const h = 512;
    const makeHdr = () => {
      const data = new Float32Array(w * h * 4);
      data.fill(0.4);
      const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
      tex.image = { width: w, height: h, data };
      return tex;
    };

    const origHdr = HDRLoader.prototype.loadAsync;
    const origPmrem = THREE.PMREMGenerator.prototype.fromEquirectangular;
    const origPmremDispose = THREE.PMREMGenerator.prototype.dispose;
    let pmremCalls = 0;
    let pmremDisposes = 0;
    HDRLoader.prototype.loadAsync = async () => makeHdr();
    THREE.PMREMGenerator.prototype.fromEquirectangular = () => {
      pmremCalls++;
      return new THREE.WebGLRenderTarget(16, 16);
    };
    THREE.PMREMGenerator.prototype.dispose = () => {
      pmremDisposes++;
    };

    const { renderer, boundTargets } = makeShadowTrackingRenderer(640, 360);
    const disposedRts = new Set<THREE.WebGLRenderTarget>();
    const origSetRt = renderer.setRenderTarget.bind(renderer);
    renderer.setRenderTarget = ((t: THREE.WebGLRenderTarget | null) => {
      if (t && !disposedRts.has(t)) t.addEventListener("dispose", () => disposedRts.add(t));
      origSetRt(t);
    }) as typeof renderer.setRenderTarget;

    try {
      const dual = await createDualHdriSky(renderer, {
        skies: {
          day: { url: "day.hdr", tint: "#ffffff" },
          night: { url: "night.hdr", tint: "#3060ff" },
        },
        groundBounce: false,
      });

      const pmremAfterLoad = pmremCalls;
      const disposeAfterLoad = pmremDisposes;
      boundTargets.length = 0;
      const scene = new THREE.Scene();
      const mixBlue = {
        from: "day",
        to: "night",
        mix: 1,
        turnFrom: 0,
        turnTo: 0,
        gainFrom: 1,
        gainTo: 1,
        tintTo: "#3060ff",
        haze: "#101820",
        hazeAmount: 0,
      };
      dual.set(scene, mixBlue, 1);
      const scratchRt = boundTargets.find((t) => t !== null && t.width === 1024 && t.height === 512);
      expect(scratchRt).toBeDefined();
      expect(disposedRts.has(scratchRt!)).toBe(true);
      expect([pmremCalls, pmremDisposes]).toEqual([pmremAfterLoad + 1, disposeAfterLoad]);

      const callsAfterFirst = pmremCalls;
      boundTargets.length = 0;
      dual.set(scene, mixBlue, 1);
      expect(pmremCalls).toBe(callsAfterFirst);
      expect(boundTargets.filter(Boolean)).toHaveLength(0);

      dual.set(scene, { ...mixBlue, from: "day", to: "day", mix: 0, tintFrom: "#fffefd" }, 1);
      expect(pmremCalls).toBe(callsAfterFirst);
      expect(scene.environment).toBe(dual.skies.day!.env);

      dual.dispose();
      expect(pmremDisposes).toBe(disposeAfterLoad + 1);
    } finally {
      HDRLoader.prototype.loadAsync = origHdr;
      THREE.PMREMGenerator.prototype.fromEquirectangular = origPmrem;
      THREE.PMREMGenerator.prototype.dispose = origPmremDispose;
    }
  });
});
