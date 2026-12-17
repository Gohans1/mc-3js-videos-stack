import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

import { bakeTwoBounceRoomEnv } from "../src/bounce";
import { bakeBoxProbe, bakeSceneProbe, createGodraysPass } from "../src/lights";
import { createBedTexture, createRiverWater } from "../src/nature";
import { createPostPipeline, withSharedShadows } from "../src/post";
import { AnamorphicStreakEffect, LensFlareEffect, PhysicalHalationEffect } from "../src/post-optics";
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

  test("PhysicalHalationEffect, LensFlareEffect, and AnamorphicStreakEffect release idle RTs while keeping materials compiled and reallocate on re-enable", () => {
    const { renderer } = makeShadowTrackingRenderer(1280, 720);
    const inputRt = new THREE.WebGLRenderTarget(1280, 720, { type: THREE.HalfFloatType });

    const hal = new PhysicalHalationEffect({ intensity: 0.4 });
    hal.setSize(1280, 720);
    hal.update(renderer, inputRt);
    const halInt = hal as unknown as {
      extractMaterial: THREE.ShaderMaterial | null;
      tightBlurMat: THREE.Material | null;
      extractTarget: THREE.WebGLRenderTarget | null;
      tightScratch: THREE.WebGLRenderTarget | null;
      wideScratch: THREE.WebGLRenderTarget | null;
      wideTarget: THREE.WebGLRenderTarget | null;
    };
    const halMat = halInt.extractMaterial!;
    const halBlur = halInt.tightBlurMat!;
    let halDisposes = 0;
    for (const rt of [halInt.extractTarget!, halInt.tightScratch!, halInt.wideScratch!, halInt.wideTarget!]) {
      rt.addEventListener("dispose", () => halDisposes++);
    }
    hal.intensity = 0;
    expect(halDisposes).toBe(4);
    expect([halInt.extractTarget, halInt.tightScratch, halInt.wideScratch, halInt.wideTarget]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    hal.setSize(1920, 1080);
    expect(halInt.extractTarget).toBeNull();
    hal.intensity = 0.35;
    hal.update(renderer, inputRt);
    expect(halInt.extractMaterial).toBe(halMat);
    expect(halInt.tightBlurMat).toBe(halBlur);
    expect([halInt.extractTarget!.width, halInt.extractTarget!.height]).toEqual([960, 540]);
    expect([halInt.wideTarget!.width, halInt.wideTarget!.height]).toEqual([480, 270]);
    hal.dispose();

    const flare = new LensFlareEffect({ intensity: 0.4 });
    flare.setSize(1280, 720);
    flare.update(renderer, inputRt);
    const flareInt = flare as unknown as {
      extractMaterial: THREE.ShaderMaterial | null;
      extractTarget: THREE.WebGLRenderTarget | null;
      blurTarget: THREE.WebGLRenderTarget | null;
    };
    const flareMat = flareInt.extractMaterial!;
    let flareDisposes = 0;
    flareInt.extractTarget!.addEventListener("dispose", () => flareDisposes++);
    flareInt.blurTarget!.addEventListener("dispose", () => flareDisposes++);
    flare.intensity = 0;
    expect(flareDisposes).toBe(2);
    expect([flareInt.extractTarget, flareInt.blurTarget]).toEqual([null, null]);
    flare.setSize(1920, 1080);
    expect(flareInt.extractTarget).toBeNull();
    flare.intensity = 0.3;
    flare.update(renderer, inputRt);
    expect(flareInt.extractMaterial).toBe(flareMat);
    expect([flareInt.extractTarget!.width, flareInt.extractTarget!.height]).toEqual([480, 270]);
    flare.dispose();

    const streak = new AnamorphicStreakEffect({ intensity: 0.5 });
    streak.setSize(1280, 720);
    streak.update(renderer, inputRt);
    const streakInt = streak as unknown as {
      extractMat: THREE.ShaderMaterial | null;
      rtA: THREE.WebGLRenderTarget | null;
      rtB: THREE.WebGLRenderTarget | null;
    };
    const streakMat = streakInt.extractMat!;
    let streakDisposes = 0;
    streakInt.rtA!.addEventListener("dispose", () => streakDisposes++);
    streakInt.rtB!.addEventListener("dispose", () => streakDisposes++);
    streak.intensity = 0;
    expect(streakDisposes).toBe(2);
    expect([streakInt.rtA, streakInt.rtB]).toEqual([null, null]);
    streak.setSize(1920, 1080);
    expect(streakInt.rtA).toBeNull();
    streak.intensity = 0.45;
    streak.update(renderer, inputRt);
    expect(streakInt.extractMat).toBe(streakMat);
    expect([streakInt.rtA!.width, streakInt.rtA!.height]).toEqual([480, 540]);
    streak.dispose();

    inputRt.dispose();
  });

  test("createGodraysPass releases godrays/blur/depth RTs while disabled and restores cleanly across resize -> re-enable", () => {
    const { renderer } = makeShadowTrackingRenderer(1280, 720);
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const key = new THREE.DirectionalLight(0xffffff, 2);
    key.castShadow = true;

    const handle = createGodraysPass(key, cam, { enabled: false, resolutionScale: 0.5 });
    const pass = handle.pass!;
    const internal = pass as unknown as {
      godraysRenderTarget: THREE.WebGLRenderTarget;
      blurRenderTarget: THREE.WebGLRenderTarget | null;
      compositorPass: {
        fullscreenMaterial: {
          uniforms: { resolution: { value: THREE.Vector2 }; godraysResolution: { value: THREE.Vector2 } };
        };
      };
    };

    pass.setSize(1280, 720);
    expect([internal.godraysRenderTarget.width, internal.godraysRenderTarget.height]).toEqual([1, 1]);

    const activeState = {
      enabled: true,
      density: 0.02,
      maxDensity: 0.5,
      weight: 0.6,
      edgeStrength: 2,
      edgeRadius: 1.2,
      raymarchSteps: 32,
      blur: true,
      color: "#fff0d0",
    };
    handle.update(activeState);
    expect([internal.godraysRenderTarget.width, internal.godraysRenderTarget.height]).toEqual([640, 360]);

    const inRt = new THREE.WebGLRenderTarget(1280, 720);
    const outRt = new THREE.WebGLRenderTarget(1280, 720);
    pass.render(renderer, inRt, outRt);
    expect([internal.blurRenderTarget!.width, internal.blurRenderTarget!.height, internal.blurRenderTarget!.depthBuffer]).toEqual([
      640,
      360,
      false,
    ]);

    let disposes = 0;
    internal.blurRenderTarget!.addEventListener("dispose", () => disposes++);
    internal.godraysRenderTarget.addEventListener("dispose", () => disposes++);

    handle.update({ ...activeState, enabled: false });
    expect(disposes).toBe(2);
    expect(internal.blurRenderTarget).toBeNull();
    expect([internal.godraysRenderTarget.width, internal.godraysRenderTarget.height]).toEqual([1, 1]);

    pass.setSize(1920, 1080);
    expect([internal.godraysRenderTarget.width, internal.godraysRenderTarget.height]).toEqual([1, 1]);

    handle.update(activeState);
    expect([internal.godraysRenderTarget.width, internal.godraysRenderTarget.height]).toEqual([960, 540]);
    expect(internal.compositorPass.fullscreenMaterial.uniforms.resolution.value.toArray()).toEqual([1920, 1080]);
    expect(internal.compositorPass.fullscreenMaterial.uniforms.godraysResolution.value.toArray()).toEqual([960, 540]);

    pass.render(renderer, inRt, outRt);
    expect([internal.blurRenderTarget!.width, internal.blurRenderTarget!.height, internal.blurRenderTarget!.depthBuffer]).toEqual([
      960,
      540,
      false,
    ]);

    inRt.dispose();
    outRt.dispose();
    handle.dispose();
  });

  test("LeanN8AOPostPass strips unused depthBuffer/stencilBuffer from depthDownsampleTarget in halfRes mode", () => {
    const { renderer } = makeShadowTrackingRenderer(1280, 720);
    const pipe = createPostPipeline(renderer, new THREE.Scene(), new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100), {
      draft: true,
      ao: true,
      dof: false,
      smaa: false,
    });
    const ao = pipe.ao!;
    expect([ao.configuration.halfRes, ao.depthDownsampleTarget!.depthBuffer, ao.depthDownsampleTarget!.stencilBuffer]).toEqual([
      true,
      false,
      false,
    ]);

    ao.configuration.halfRes = false;
    expect(ao.depthDownsampleTarget).toBeNull();
    ao.configuration.halfRes = true;
    expect([ao.depthDownsampleTarget!.depthBuffer, ao.depthDownsampleTarget!.stencilBuffer]).toEqual([false, false]);
    pipe.dispose();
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
