import { describe, expect, test } from "bun:test";
import { N8AOPostPass } from "n8ao";
import * as THREE from "three";
import { EffectComposer, EffectPass } from "postprocessing";

import { makeDof } from "../src/dof";
import { makeAdjustments, makeLayerAdjustments } from "../src/grade";
import { createGodraysPass } from "../src/lights";
import { createPostPipeline } from "../src/post";
import {
  LensFlareEffect,
  PhysicalHalationEffect,
  SkinSSSPass,
  VolumetricFogPass,
} from "../src/post-optics";
import { makeTransitions } from "../src/transitions";
import { makeVelocity } from "../src/velocity";

function makeStubRenderer(w = 1280, h = 720) {
  let currentTarget: THREE.WebGLRenderTarget | null = null;
  let renderCalls = 0;
  const boundTargets: (THREE.WebGLRenderTarget | null)[] = [];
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
      boundTargets.push(t);
    },
    clear() {},
    copyFramebufferToTexture() {},
    render() {
      renderCalls++;
    },
    dispose() {},
  } as unknown as THREE.WebGLRenderer;
  return {
    renderer,
    boundTargets,
    getRenderCalls: () => renderCalls,
    resetRenderCalls: () => {
      renderCalls = 0;
    },
  };
}

describe("VRAM lossless fixes: Post-processing, RenderTargets & Optics", () => {
  test("EffectComposer.outputBuffer strips MSAA and depth initially and after dynamic depth passes", () => {
    const { renderer } = makeStubRenderer(1440, 2560);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(50, 9 / 16, 0.1, 100);
    const key = new THREE.DirectionalLight(0xffffff, 2);
    key.castShadow = true;

    const pipe = createPostPipeline(renderer, scene, cam, {
      width: 1440,
      height: 2560,
      multisampling: 4,
      ao: true,
      dof: true,
      godraysLight: key,
    });

    expect(pipe.composer.inputBuffer.samples).toBe(4);
    expect(pipe.composer.outputBuffer.samples).toBe(0);
    expect(pipe.composer.outputBuffer.depthBuffer).toBe(false);
    expect(pipe.composer.outputBuffer.depthTexture).toBeNull();

    pipe.godrays!.update({
      enabled: true,
      density: 0.02,
      weight: 0.5,
      decay: 0.95,
      exposure: 0.5,
      samples: 40,
      color: "#fff0d0",
    });
    expect(pipe.composer.outputBuffer.samples).toBe(0);
    expect(pipe.composer.outputBuffer.depthBuffer).toBe(false);
    expect(pipe.composer.outputBuffer.depthTexture).toBeNull();

    pipe.dispose();
  });

  test("N8AOPostPass reuses a single instance across persp/ortho and skips accumulation + outputTargetInternal copies", () => {
    const { renderer, boundTargets } = makeStubRenderer(1280, 720);
    const scene = new THREE.Scene();
    const persp = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const ortho = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);

    const pipe = createPostPipeline(renderer, scene, persp, {
      width: 1280,
      height: 720,
      ao: true,
      dof: false,
      smaa: false,
    });

    const firstAo = pipe.ao!;
    expect(firstAo).not.toBeNull();
    pipe.setSize(1440, 2560);

    const internals = firstAo as unknown as {
      outputTargetInternal: THREE.WebGLRenderTarget;
      accumulationRenderTarget: THREE.WebGLRenderTarget;
      effectCompositerQuad: { material: THREE.ShaderMaterial };
    };
    expect(internals.outputTargetInternal.width).toBe(1);
    expect(internals.outputTargetInternal.height).toBe(1);
    expect(internals.accumulationRenderTarget.width).toBe(1);
    expect(internals.accumulationRenderTarget.height).toBe(1);

    pipe.syncCamera(ortho, { aoEnabled: true });
    expect(pipe.ao).toBe(firstAo);
    expect(pipe.composer.passes.filter((p) => p instanceof N8AOPostPass)).toHaveLength(1);
    expect(internals.effectCompositerQuad.material.fragmentShader).toContain("#define ORTHO");

    pipe.syncCamera(persp, { aoEnabled: true });
    expect(pipe.ao).toBe(firstAo);
    expect(internals.effectCompositerQuad.material.fragmentShader).not.toContain("#define ORTHO");

    const inputRt = new THREE.WebGLRenderTarget(1280, 720);
    const outputRt = new THREE.WebGLRenderTarget(1280, 720);
    boundTargets.length = 0;
    firstAo.render(renderer, inputRt, outputRt);
    expect(boundTargets).not.toContain(internals.outputTargetInternal);
    expect(boundTargets).not.toContain(internals.accumulationRenderTarget);
    expect(boundTargets.at(-1)).toBe(outputRt);
    expect(internals.effectCompositerQuad.material.depthTest).toBe(false);
    expect(internals.effectCompositerQuad.material.depthWrite).toBe(false);

    inputRt.dispose();
    outputRt.dispose();
    pipe.dispose();
  });

  test("makeDof keeps RTs at 1x1 when inactive, allocates on fstop > 0, and disposes back to 1x1 when fstop returns to 0", () => {
    const { renderer } = makeStubRenderer(1440, 2560);
    const cam = new THREE.PerspectiveCamera(50, 9 / 16, 0.1, 100);
    const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
    composer.setSize(1440, 2560, false);

    const dof = makeDof(composer, cam, { draft: false });
    const eff = dof.effect as unknown as {
      renderTargetFar: THREE.WebGLRenderTarget;
      renderTargetMasked: THREE.WebGLRenderTarget;
    };
    expect(eff.renderTargetFar.width).toBe(1);
    expect(eff.renderTargetMasked.width).toBe(1);

    composer.setSize(1440, 2560, false);
    expect(eff.renderTargetFar.width).toBe(1);

    expect(dof.update({ fstop: 2.0, focusDistance: 3, mm: 50, widthPx: 1440 })).toBe(true);
    expect(eff.renderTargetFar.width).toBe(1440);
    expect(eff.renderTargetFar.height).toBe(2560);

    let disposedCount = 0;
    eff.renderTargetFar.addEventListener("dispose", () => disposedCount++);
    expect(dof.update({ fstop: 0, focusDistance: 3, mm: 50, widthPx: 1440 })).toBe(false);
    expect(disposedCount).toBeGreaterThanOrEqual(1);
    expect(eff.renderTargetFar.width).toBe(1);
    expect(eff.renderTargetMasked.width).toBe(1);

    dof.dispose();
    composer.dispose();
  });

  test("GodraysPass is lazy-created on enable, strips depthBuffer on half-res RTs, and frees depthCopyTarget on disable", () => {
    const { renderer } = makeStubRenderer(1280, 720);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const key = new THREE.DirectionalLight(0xffffff, 2);
    key.castShadow = true;

    const pipe = createPostPipeline(renderer, scene, cam, {
      ao: false,
      dof: false,
      smaa: false,
      godraysLight: key,
    });

    expect(pipe.godrays!.supported).toBe(true);
    expect(pipe.godrays!.pass).toBeNull();

    pipe.godrays!.update({
      enabled: false,
      density: 0.02,
      weight: 0.5,
      decay: 0.95,
      exposure: 0.5,
      samples: 40,
      color: "#ffffff",
    });
    expect(pipe.godrays!.pass).toBeNull();

    pipe.godrays!.update({
      enabled: true,
      density: 0.02,
      weight: 0.5,
      decay: 0.95,
      exposure: 0.5,
      samples: 40,
      color: "#ffffff",
    });
    expect(pipe.godrays!.pass).not.toBeNull();
    const passInternal = pipe.godrays!.pass as unknown as {
      godraysRenderTarget: THREE.WebGLRenderTarget;
      illumPass: {
        depthCopyTarget: THREE.WebGLRenderTarget | null;
        shadowMapSet: boolean;
      };
    };
    expect(passInternal.godraysRenderTarget.depthBuffer).toBe(false);

    const fakeDepthCopy = new THREE.WebGLRenderTarget(1024, 1024);
    let depthCopyDisposed = false;
    fakeDepthCopy.addEventListener("dispose", () => {
      depthCopyDisposed = true;
    });
    passInternal.illumPass.depthCopyTarget = fakeDepthCopy;
    passInternal.illumPass.shadowMapSet = true;

    pipe.godrays!.update({
      enabled: false,
      density: 0.02,
      weight: 0.5,
      decay: 0.95,
      exposure: 0.5,
      samples: 40,
      color: "#ffffff",
    });
    expect(depthCopyDisposed).toBe(true);
    expect(passInternal.illumPass.depthCopyTarget).toBeNull();
    expect(passInternal.illumPass.shadowMapSet).toBe(false);

    pipe.dispose();

    const direct = createGodraysPass(key, cam, { enabled: false });
    const directRt = (direct.pass as unknown as { godraysRenderTarget: THREE.WebGLRenderTarget })
      .godraysRenderTarget;
    expect(directRt.depthBuffer).toBe(false);
    direct.dispose();
  });

  test("DetailEffect sizes broad target at 0.5x and post.layerAdjust avoids 2nd composer on prepare & plain layers", async () => {
    const { renderer } = makeStubRenderer(1440, 2560);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(50, 9 / 16, 0.1, 100);

    const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
    composer.setSize(1440, 2560, false);
    composer.addPass(new EffectPass(cam));
    const adjust = makeAdjustments(composer, cam);
    adjust(0, { basic: { clarity: 30 } }, 0, false);
    const detailPass = composer.passes.find(
      (p) => p instanceof EffectPass && p.effects.some((e) => e.name === "ShotDetail"),
    ) as EffectPass;
    const detailEff = detailPass.effects[0] as unknown as {
      update: (r: THREE.WebGLRenderer, input: THREE.WebGLRenderTarget) => void;
      targets: [THREE.WebGLRenderTarget | null, THREE.WebGLRenderTarget | null];
    };
    const fakeInput = new THREE.WebGLRenderTarget(1440, 2560);
    detailEff.update(renderer, fakeInput);
    expect(detailEff.targets[1]!.width).toBe(720);
    expect(detailEff.targets[1]!.height).toBe(1280);
    fakeInput.dispose();
    adjust.dispose();
    composer.dispose();

    let copyCalls = 0;
    const stubR = makeStubRenderer(1440, 2560).renderer;
    let drawBufReads = 0;
    const origGetDb = stubR.getDrawingBufferSize.bind(stubR);
    stubR.getDrawingBufferSize = (out: THREE.Vector2) => {
      drawBufReads++;
      return origGetDb(out);
    };
    stubR.copyFramebufferToTexture = () => {
      copyCalls++;
    };

    const pipe = createPostPipeline(stubR, scene, cam, {
      ao: false,
      dof: false,
      smaa: false,
    });
    const readsAfterInit = drawBufReads;
    await pipe.layerAdjust.prepare([{ basic: { contrast: 12 } }]);
    expect(drawBufReads).toBe(readsAfterInit);

    const layers = [{ grade: { basic: { contrast: 12 } } }];
    pipe.adjust(0, undefined, 0, false, layers);
    pipe.layerAdjust(layers, 0, false);
    expect(copyCalls).toBe(0);

    const standAlone = makeLayerAdjustments(stubR);
    standAlone([{ grade: { basic: { contrast: 12 } } }], 0, false);
    expect(copyCalls).toBe(1);
    standAlone.release();
    standAlone([], 0, false);
    standAlone.dispose();

    pipe.dispose();
  });

  test("SkinSSSPass & VolumetricFogPass lazy-allocate and short-circuit when disabled; Halation & LensFlare avoid copy-target bloat", () => {
    const { renderer, getRenderCalls, resetRenderCalls } = makeStubRenderer(1280, 720);
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const inputRt = new THREE.WebGLRenderTarget(1280, 720);
    const outputRt = new THREE.WebGLRenderTarget(1280, 720);

    const sss = new SkinSSSPass(cam, { strength: 0 });
    sss.setSize(1280, 720);
    expect((sss as unknown as { tempTarget: THREE.WebGLRenderTarget | null }).tempTarget).toBeNull();
    resetRenderCalls();
    sss.render(renderer, inputRt, outputRt);
    expect(getRenderCalls()).toBe(0);
    expect(sss.needsSwap).toBe(false);

    sss.strength = 0.5;
    sss.render(renderer, inputRt, outputRt);
    expect(getRenderCalls()).toBe(2);
    expect(sss.needsSwap).toBe(true);
    expect(
      (sss as unknown as { tempTarget: THREE.WebGLRenderTarget | null }).tempTarget?.width,
    ).toBe(1280);
    sss.strength = 0;
    expect((sss as unknown as { tempTarget: THREE.WebGLRenderTarget | null }).tempTarget).toBeNull();
    sss.dispose();

    const fog = new VolumetricFogPass(cam, { intensity: 0, density: 0.05 });
    fog.setSize(1280, 720);
    expect((fog as unknown as { fogTarget: THREE.WebGLRenderTarget | null }).fogTarget).toBeNull();
    resetRenderCalls();
    fog.render(renderer, inputRt, outputRt);
    expect(getRenderCalls()).toBe(0);
    expect(fog.needsSwap).toBe(false);

    fog.intensity = 0.6;
    fog.render(renderer, inputRt, outputRt);
    expect(getRenderCalls()).toBe(2);
    expect(fog.needsSwap).toBe(true);
    expect(
      (fog as unknown as { fogTarget: THREE.WebGLRenderTarget | null }).fogTarget?.width,
    ).toBe(640);
    fog.intensity = 0;
    expect((fog as unknown as { fogTarget: THREE.WebGLRenderTarget | null }).fogTarget).toBeNull();
    fog.dispose();

    const hal = new PhysicalHalationEffect({ intensity: 0.3 });
    hal.setSize(1280, 720);
    hal.update(renderer, inputRt);
    const halTargets = Object.values(hal as unknown as Record<string, unknown>).filter(
      (v) => v instanceof THREE.WebGLRenderTarget,
    );
    expect(halTargets.length).toBeLessThanOrEqual(4);
    expect((hal as unknown as { tightBlur?: unknown }).tightBlur).toBeUndefined();
    hal.dispose();

    const flare = new LensFlareEffect({ intensity: 0.3 });
    flare.setSize(1280, 720);
    flare.update(renderer, inputRt);
    const flareTargets = Object.values(flare as unknown as Record<string, unknown>).filter(
      (v) => v instanceof THREE.WebGLRenderTarget,
    );
    expect(flareTargets.length).toBeLessThanOrEqual(2);
    expect((flare as unknown as { blurPass?: unknown }).blurPass).toBeUndefined();
    flare.dispose();

    inputRt.dispose();
    outputRt.dispose();
  });

  test("makeVelocity & makeTransitions allocate targets lazily and release them when idle", () => {
    const { renderer } = makeStubRenderer(1280, 720);
    const vel = makeVelocity(renderer);
    vel(null, null);
    vel({ effect: "blurShake", amount: 0.6, phase: 0.2, beatIndex: 0 }, null);
    expect(typeof vel.release).toBe("function");
    vel.release();
    vel.disposeVelocity();

    const shots = [
      { t: 0, name: "a" },
      { t: 2, name: "b", transition: { fx: "fade", duration: 0.5 } },
    ];
    let frames = 0;
    const tr = makeTransitions(
      renderer,
      () => {
        frames++;
      },
      () => shots,
      () => 4,
      { on: false },
    );
    tr(0.5);
    expect(frames).toBe(1);
    tr(2.0);
    expect(typeof tr.release).toBe("function");
    tr.release();
    tr(3.5);
    tr.disposeTransitions();
  });
});
