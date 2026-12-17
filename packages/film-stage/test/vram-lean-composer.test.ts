import { describe, expect, test } from "bun:test";
import { EffectPass, Pass, RenderPass, SMAAEffect } from "postprocessing";
import * as THREE from "three";

import { getModelTextureLoader, setModelTextureLoader } from "../src/assets";
import { bindCheckModelKtx2Loader } from "../src/check-page";
import { makeAdjustments } from "../src/grade";
import { createPostPipeline, LeanEffectComposer } from "../src/post";
import { DEFAULT_NAN_SCRUB_MAX_RADIANCE } from "../src/post-meta";
import {
  ContactShadowEffect,
  NanScrubEffect,
  SkinSSSPass,
  VolumetricFogPass,
} from "../src/post-optics";

function makeStubRenderer(w = 1280, h = 720) {
  let currentTarget: THREE.WebGLRenderTarget | null = null;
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
    extensions: {
      has: () => false,
    },
    shadowMap: { enabled: true, autoUpdate: true },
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
    },
    clear() {},
    getClearColor: (out: THREE.Color) => out.set(0x000000),
    getClearAlpha: () => 1,
    setClearColor() {},
    setClearAlpha() {},
    copyFramebufferToTexture() {},
    render() {},
    dispose() {},
  } as unknown as THREE.WebGLRenderer;
  return renderer;
}

class RecordingPass extends Pass {
  readonly calls: { read: THREE.WebGLRenderTarget; write: THREE.WebGLRenderTarget; screen: boolean }[] = [];
  private depthTex: THREE.Texture | null = null;

  constructor(name: string, opts: { needsSwap?: boolean; needsDepth?: boolean } = {}) {
    super(name);
    this.needsSwap = opts.needsSwap ?? true;
    this.needsDepthTexture = opts.needsDepth ?? false;
  }

  override getDepthTexture(): THREE.Texture | null {
    return this.depthTex;
  }

  override setDepthTexture(depthTexture: THREE.Texture): void {
    this.depthTex = depthTexture;
  }

  override render(
    _renderer: THREE.WebGLRenderer,
    inputBuffer: THREE.WebGLRenderTarget,
    outputBuffer: THREE.WebGLRenderTarget,
  ): void {
    this.calls.push({ read: inputBuffer, write: outputBuffer, screen: this.renderToScreen });
  }
}

describe("LeanEffectComposer buffer invariants, depth ownership, and ping-pong isolation", () => {
  test("eliminates depthRenderTarget, disables MSAA depth store, keeps outputBuffer non-MSAA, and shares inputBuffer.depthTexture idempotently", () => {
    const renderer = makeStubRenderer(1440, 2560);
    const composer = new LeanEffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: 4,
    });

    const internal = composer as unknown as {
      depthRenderTarget: THREE.WebGLRenderTarget | null;
      postScratchBuffer: THREE.WebGLRenderTarget | null;
    };

    expect(composer.inputBuffer.samples).toBe(4);
    expect(composer.inputBuffer.depthBuffer).toBe(true);
    expect(composer.inputBuffer.resolveDepthBuffer).toBe(true);
    expect(composer.inputBuffer.storeMultisampledDepthBuffer).toBe(false);
    expect(composer.outputBuffer.samples).toBe(0);
    expect(composer.outputBuffer.depthBuffer).toBe(false);
    expect(composer.outputBuffer.stencilBuffer).toBe(false);
    expect(composer.outputBuffer.depthTexture).toBeNull();
    expect(internal.depthRenderTarget).toBeNull();
    expect(internal.postScratchBuffer).toBeNull();

    composer.multisampling = 2;
    expect(composer.inputBuffer.samples).toBe(2);
    expect(composer.outputBuffer.samples).toBe(0);

    const depthPassA = new RecordingPass("depthA", { needsDepth: true });
    const depthPassB = new RecordingPass("depthB", { needsDepth: true });
    composer.addPass(depthPassA);
    const depthTex = composer.stableDepthTexture;
    expect(depthTex).toBeInstanceOf(THREE.DepthTexture);
    expect(depthTex?.type).toBe(THREE.FloatType);
    expect(depthTex).toBe(composer.inputBuffer.depthTexture);
    expect(composer.outputBuffer.depthTexture).toBeNull();
    expect(internal.depthRenderTarget).toBeNull();
    expect(depthPassA.getDepthTexture()).toBe(depthTex);

    composer.createDepthTexture();
    composer.addPass(depthPassB);
    expect(composer.stableDepthTexture).toBe(depthTex);
    expect(depthPassB.getDepthTexture()).toBe(depthTex);
    expect(internal.depthRenderTarget).toBeNull();

    composer.removePass(depthPassA);
    expect(composer.stableDepthTexture).toBe(depthTex);
    composer.removePass(depthPassB);
    expect(composer.stableDepthTexture).toBeNull();
    expect(composer.inputBuffer.depthTexture).toBeNull();

    composer.dispose();
  });

  test("never writes fullscreen swapping passes back into MSAA inputBuffer and allocates postScratchBuffer lazily only for >=2 non-screen swaps", () => {
    const renderer = makeStubRenderer(1280, 720);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const composer = new LeanEffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: 4,
    });
    const internal = composer as unknown as {
      postScratchBuffer: THREE.WebGLRenderTarget | null;
    };

    const scenePass = new RenderPass(scene, cam);
    const pass1 = new RecordingPass("p1", { needsSwap: true, needsDepth: true });
    const pass2 = new RecordingPass("p2", { needsSwap: true });
    composer.addPass(scenePass);
    composer.addPass(pass1);
    composer.addPass(pass2);

    composer.render(0);
    expect(internal.postScratchBuffer).toBeNull();
    expect(pass1.calls.at(-1)?.read).toBe(composer.inputBuffer);
    expect(pass1.calls.at(-1)?.write).toBe(composer.outputBuffer);
    expect(pass2.calls.at(-1)?.read).toBe(composer.outputBuffer);
    expect(pass2.calls.at(-1)?.screen).toBe(true);

    const pass3 = new RecordingPass("p3", { needsSwap: true });
    const pass4 = new RecordingPass("p4", { needsSwap: true });
    composer.addPass(pass3);
    composer.addPass(pass4);
    pass1.calls.length = 0;
    pass2.calls.length = 0;

    composer.render(0);
    const scratch = internal.postScratchBuffer!;
    expect(scratch).toBeInstanceOf(THREE.WebGLRenderTarget);
    expect(scratch.samples).toBe(0);
    expect(scratch.depthBuffer).toBe(false);
    expect(scratch.stencilBuffer).toBe(false);
    expect(scratch.texture.type).toBe(THREE.HalfFloatType);
    expect(scratch.width).toBe(1280);
    expect(scratch.height).toBe(720);

    expect(pass1.calls[0]).toEqual({
      read: composer.inputBuffer,
      write: composer.outputBuffer,
      screen: false,
    });
    expect(pass2.calls[0]).toEqual({
      read: composer.outputBuffer,
      write: scratch,
      screen: false,
    });
    expect(pass3.calls[0]).toEqual({
      read: scratch,
      write: composer.outputBuffer,
      screen: false,
    });
    expect(pass4.calls[0]?.read).toBe(composer.outputBuffer);
    expect(pass4.calls[0]?.screen).toBe(true);
    for (const p of [pass1, pass2, pass3, pass4]) {
      for (const c of p.calls) expect(c.write).not.toBe(composer.inputBuffer);
    }

    composer.setSize(1920, 1080, false);
    expect(scratch.width).toBe(1920);
    expect(scratch.height).toBe(1080);

    let scratchDisposed = false;
    scratch.addEventListener("dispose", () => {
      scratchDisposed = true;
    });
    composer.dispose();
    expect(scratchDisposed).toBe(true);
    expect(internal.postScratchBuffer).toBeNull();
  });

  test("inactive SkinSSSPass and VolumetricFogPass do not trigger postScratchBuffer allocation until activated", () => {
    const renderer = makeStubRenderer(640, 360);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const composer = new LeanEffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: 4,
    });
    const internal = composer as unknown as {
      postScratchBuffer: THREE.WebGLRenderTarget | null;
    };

    const sss = new SkinSSSPass(cam, { strength: 0 });
    const fog = new VolumetricFogPass(cam, { intensity: 0, density: 0.05 });
    const p1 = new RecordingPass("p1", { needsSwap: true });
    const tail = new RecordingPass("tail", { needsSwap: true });
    composer.addPass(new RenderPass(scene, cam));
    composer.addPass(p1);
    composer.addPass(sss);
    composer.addPass(fog);
    composer.addPass(tail);

    composer.render(0);
    expect(internal.postScratchBuffer).toBeNull();

    sss.strength = 0.5;
    composer.render(0);
    expect(internal.postScratchBuffer).toBeInstanceOf(THREE.WebGLRenderTarget);
    expect(tail.calls.at(-1)?.read).toBe(internal.postScratchBuffer);
    composer.dispose();
  });
});

describe("DetailEffect idle RT release and reallocation", () => {
  test("releases idle slots on partial/full disable, ignores resize while released, and reallocates cleanly on re-enable", () => {
    const renderer = makeStubRenderer(1440, 2560);
    const cam = new THREE.PerspectiveCamera(50, 9 / 16, 0.1, 100);
    const composer = new LeanEffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
    composer.setSize(1440, 2560, false);
    composer.addPass(new EffectPass(cam));

    const adjust = makeAdjustments(composer, cam);
    adjust(0, { basic: { sharpen: 40, clarity: 35 } }, 0, false);

    const detailPass = composer.passes.find(
      (p) => p instanceof EffectPass && p.effects.some((e) => e.name === "ShotDetail"),
    ) as EffectPass;
    const detail = detailPass.effects[0] as unknown as {
      update: (r: THREE.WebGLRenderer, input: THREE.WebGLRenderTarget) => void;
      targets: [THREE.WebGLRenderTarget | null, THREE.WebGLRenderTarget | null];
      scratch: [THREE.WebGLRenderTarget | null, THREE.WebGLRenderTarget | null];
      blur: [THREE.Material | null, THREE.Material | null];
      uniforms: Map<string, THREE.Uniform>;
    };

    const fakeInput = new THREE.WebGLRenderTarget(1440, 2560, { type: THREE.HalfFloatType });
    detail.update(renderer, fakeInput);

    const fineTarget0 = detail.targets[0]!;
    const fineScratch0 = detail.scratch[0]!;
    const broadTarget1 = detail.targets[1]!;
    const blurMat0 = detail.blur[0]!;
    expect([fineTarget0.width, fineTarget0.height, fineTarget0.texture.type]).toEqual([
      1440,
      2560,
      THREE.HalfFloatType,
    ]);
    expect([broadTarget1.width, broadTarget1.height, broadTarget1.texture.type]).toEqual([
      720,
      1280,
      THREE.HalfFloatType,
    ]);

    let disposed0 = 0;
    fineTarget0.addEventListener("dispose", () => disposed0++);
    fineScratch0.addEventListener("dispose", () => disposed0++);

    adjust(0, { basic: { clarity: 35 } }, 0, false);
    expect(disposed0).toBe(2);
    expect(detail.targets[0]).toBeNull();
    expect(detail.scratch[0]).toBeNull();
    expect(detail.uniforms.get("fine")?.value).toBeNull();
    expect(detail.targets[1]).toBe(broadTarget1);

    let disposed1 = 0;
    broadTarget1.addEventListener("dispose", () => disposed1++);
    adjust(0, { basic: { contrast: 15 } }, 0, false);
    expect(detailPass.enabled).toBe(false);
    expect(disposed1).toBe(1);
    expect(detail.targets).toEqual([null, null]);
    expect(detail.scratch).toEqual([null, null]);
    expect(detail.uniforms.get("broad")?.value).toBeNull();

    composer.setSize(1920, 1080, false);
    expect(detail.targets).toEqual([null, null]);

    adjust(0, { basic: { sharpen: 30, halation: 25 } }, 0, false);
    expect(detailPass.enabled).toBe(true);
    detail.update(renderer, fakeInput);
    expect(detail.blur[0]).toBe(blurMat0);
    expect([detail.targets[0]!.width, detail.targets[0]!.height, detail.targets[0]!.texture.type]).toEqual([
      1920,
      1080,
      THREE.HalfFloatType,
    ]);
    expect([detail.targets[1]!.width, detail.targets[1]!.height, detail.targets[1]!.texture.type]).toEqual([
      960,
      540,
      THREE.HalfFloatType,
    ]);
    expect(detail.uniforms.get("fine")?.value).toBe(detail.targets[0]!.texture);
    expect(detail.uniforms.get("broad")?.value).toBe(detail.targets[1]!.texture);

    adjust(0, { basic: { sharpen: 30, halation: 25 } }, 0, true);
    expect(detail.targets).toEqual([null, null]);
    expect(detail.scratch).toEqual([null, null]);

    fakeInput.dispose();
    adjust.dispose();
    composer.dispose();
  });
});

describe("SMAA + preSurfaceEffects pass merge and check-page KTX2 wiring", () => {
  test("merges SMAAEffect with NanScrubEffect and default ContactShadowEffect into one EffectPass, splitting only on custom nanScrub cap", () => {
    const renderer = makeStubRenderer(1280, 720);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);

    const cinematic = createPostPipeline(renderer, scene, cam, {
      profile: "cinematic",
      ao: false,
      dof: false,
      smaa: true,
    });
    const cinPrePasses = cinematic.composer.passes.filter(
      (p): p is EffectPass =>
        p instanceof EffectPass &&
        p.effects.some((e) => e instanceof SMAAEffect || e instanceof NanScrubEffect),
    );
    expect(cinPrePasses).toHaveLength(1);
    expect(cinPrePasses[0]!.effects.some((e) => e instanceof SMAAEffect)).toBe(true);
    expect(cinPrePasses[0]!.effects.some((e) => e instanceof NanScrubEffect)).toBe(true);
    cinematic.dispose();

    const photoreal = createPostPipeline(renderer, scene, cam, {
      profile: "photoreal",
      ao: false,
      dof: false,
      smaa: true,
      nanScrub: DEFAULT_NAN_SCRUB_MAX_RADIANCE,
    });
    const prPrePasses = photoreal.composer.passes.filter(
      (p): p is EffectPass =>
        p instanceof EffectPass &&
        p.effects.some(
          (e) =>
            e instanceof SMAAEffect ||
            e instanceof NanScrubEffect ||
            e instanceof ContactShadowEffect,
        ),
    );
    expect(prPrePasses).toHaveLength(1);
    expect(prPrePasses[0]!.effects.some((e) => e instanceof SMAAEffect)).toBe(true);
    expect(prPrePasses[0]!.effects.some((e) => e instanceof ContactShadowEffect)).toBe(true);
    expect(prPrePasses[0]!.effects.some((e) => e instanceof NanScrubEffect)).toBe(true);
    photoreal.dispose();

    const customCap = createPostPipeline(renderer, scene, cam, {
      profile: "photoreal",
      ao: false,
      dof: false,
      smaa: true,
      nanScrub: 50,
    });
    const capPrePasses = customCap.composer.passes.filter(
      (p): p is EffectPass =>
        p instanceof EffectPass &&
        p.effects.some(
          (e) =>
            e instanceof SMAAEffect ||
            e instanceof NanScrubEffect ||
            e instanceof ContactShadowEffect,
        ),
    );
    expect(capPrePasses).toHaveLength(2);
    expect(capPrePasses[0]!.effects.some((e) => e instanceof SMAAEffect)).toBe(true);
    expect(capPrePasses[0]!.effects.some((e) => e instanceof NanScrubEffect)).toBe(true);
    expect(capPrePasses[0]!.effects.some((e) => e instanceof ContactShadowEffect)).toBe(false);
    expect(capPrePasses[1]!.effects.some((e) => e instanceof ContactShadowEffect)).toBe(true);
    customCap.dispose();
  });

  test("bindCheckModelKtx2Loader configures /__basis/ transcoder, registers on assets loader, and cleans up idempotently", () => {
    const renderer = makeStubRenderer(512, 512);
    const prev = getModelTextureLoader();
    setModelTextureLoader(null);

    try {
      const release = bindCheckModelKtx2Loader(renderer);
      const active = getModelTextureLoader();
      expect(active).not.toBeNull();
      expect((active as unknown as { transcoderPath: string }).transcoderPath).toBe("/__basis/");

      let disposeCalls = 0;
      const origDispose = active!.dispose.bind(active);
      active!.dispose = () => {
        disposeCalls++;
        origDispose();
      };

      release();
      expect(getModelTextureLoader()).toBeNull();
      expect(disposeCalls).toBe(1);

      release();
      expect(disposeCalls).toBe(1);
    } finally {
      setModelTextureLoader(prev);
    }
  });
});
