import { describe, expect, test } from "bun:test";
import { EffectPass } from "postprocessing";
import * as THREE from "three";

import { DEFAULT_LIGHTS } from "../src/lights-meta";
import { createPostPipeline, LeanEffectComposer } from "../src/post";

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
    extensions: { has: () => false },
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
    getClearColor: (out: THREE.Color) => out.set(0x000000),
    getClearAlpha: () => 1,
    setClearColor() {},
    setClearAlpha() {},
    clear() {},
    copyFramebufferToTexture() {},
    render() {},
    dispose() {},
  } as unknown as THREE.WebGLRenderer;
  return renderer;
}

type GodraysDepthInternals = {
  depthTexture?: THREE.Texture | null;
  illumPass?: {
    material?: { uniforms?: { sceneDepth?: { value: THREE.Texture | null } } };
  };
  compositorPass?: {
    fullscreenMaterial?: { uniforms?: { sceneDepth?: { value: THREE.Texture | null } } };
  };
};

describe("Wave-9 post.ts lazy depth texture for disabled godrays", () => {
  test("keeps stableDepthTexture and inputBuffer.depthTexture null when godrays is disabled and no other depth pass is active", () => {
    const renderer = makeStubRenderer(1920, 1080);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const key = new THREE.DirectionalLight(0xffffff, 2);
    key.castShadow = true;
    scene.add(key);

    const pipe = createPostPipeline(renderer, scene, cam, {
      profile: "cinematic",
      ao: false,
      dof: false,
      contactShadow: false,
      skinSSS: false,
      volumetricFog: false,
      smaa: false,
      godraysLight: key,
    });

    const composer = pipe.composer as LeanEffectComposer;
    expect(composer).toBeInstanceOf(LeanEffectComposer);
    expect(pipe.godrays?.supported).toBe(true);
    expect(pipe.godrays?.pass).toBeNull();
    expect(composer.stableDepthTexture).toBeNull();
    expect(composer.inputBuffer.depthTexture).toBeNull();

    pipe.godrays!.update({ ...DEFAULT_LIGHTS.godrays, enabled: false });
    pipe.render(cam);

    expect(pipe.godrays?.pass).toBeNull();
    expect(composer.stableDepthTexture).toBeNull();
    expect(composer.inputBuffer.depthTexture).toBeNull();

    pipe.dispose();
  });

  test("lazily creates stableDepthTexture and wires it to GodraysPass and existing passes on first enabled frame", () => {
    const renderer = makeStubRenderer(1280, 720);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const key = new THREE.DirectionalLight(0xffffff, 2);
    key.castShadow = true;
    scene.add(key);

    const pipe = createPostPipeline(renderer, scene, cam, {
      profile: "cinematic",
      ao: false,
      dof: false,
      contactShadow: false,
      skinSSS: false,
      volumetricFog: false,
      smaa: false,
      godraysLight: key,
      godraysOptions: { enabled: false, resolutionScale: 0.5 },
    });

    const composer = pipe.composer as LeanEffectComposer;
    const existingEffectPass = composer.passes.find((p): p is EffectPass => p instanceof EffectPass)!;
    expect(existingEffectPass).toBeDefined();
    expect(composer.stableDepthTexture).toBeNull();
    expect(composer.inputBuffer.depthTexture).toBeNull();

    pipe.godrays!.update({
      ...DEFAULT_LIGHTS.godrays,
      enabled: true,
      weight: 0.6,
      density: 0.02,
      raymarchSteps: 16,
    });

    const depthTex = composer.stableDepthTexture;
    expect(depthTex).toBeInstanceOf(THREE.DepthTexture);
    expect(depthTex?.type).toBe(THREE.FloatType);
    expect(composer.inputBuffer.depthTexture).toBe(depthTex);

    const godraysPass = pipe.godrays!.pass;
    expect(godraysPass).not.toBeNull();
    expect(godraysPass!.enabled).toBe(true);

    const internals = godraysPass as unknown as GodraysDepthInternals;
    expect(internals.depthTexture).toBe(depthTex);
    expect(internals.illumPass?.material?.uniforms?.sceneDepth?.value).toBe(depthTex);
    expect(internals.compositorPass?.fullscreenMaterial?.uniforms?.sceneDepth?.value).toBe(depthTex);

    const effectMat = (
      existingEffectPass as unknown as { fullscreenMaterial: { depthBuffer: THREE.Texture | null } }
    ).fullscreenMaterial;
    expect(effectMat.depthBuffer).toBe(depthTex);

    expect(() => pipe.render(cam)).not.toThrow();
    expect(composer.stableDepthTexture).toBe(depthTex);

    pipe.dispose();
  });

  test("creates and binds stableDepthTexture immediately when godraysOptions.enabled is true at construction", () => {
    const renderer = makeStubRenderer(1280, 720);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const key = new THREE.DirectionalLight(0xffffff, 2);
    key.castShadow = true;
    scene.add(key);

    const pipe = createPostPipeline(renderer, scene, cam, {
      profile: "cinematic",
      ao: false,
      dof: false,
      contactShadow: false,
      skinSSS: false,
      volumetricFog: false,
      smaa: false,
      godraysLight: key,
      godraysOptions: { enabled: true },
    });

    const composer = pipe.composer as LeanEffectComposer;
    const depthTex = composer.stableDepthTexture;
    expect(depthTex).toBeInstanceOf(THREE.DepthTexture);
    expect(composer.inputBuffer.depthTexture).toBe(depthTex);

    const internals = pipe.godrays!.pass as unknown as GodraysDepthInternals;
    expect(internals.depthTexture).toBe(depthTex);
    expect(internals.illumPass?.material?.uniforms?.sceneDepth?.value).toBe(depthTex);
    expect(internals.compositorPass?.fullscreenMaterial?.uniforms?.sceneDepth?.value).toBe(depthTex);

    expect(() => pipe.render(cam)).not.toThrow();
    pipe.dispose();
  });

  test("defers depth texture across ortho camera until first perspective sync with enabled godrays", () => {
    const renderer = makeStubRenderer(1280, 720);
    const scene = new THREE.Scene();
    const ortho = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
    const persp = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const key = new THREE.DirectionalLight(0xffffff, 2);
    key.castShadow = true;
    scene.add(key);

    const pipe = createPostPipeline(renderer, scene, ortho, {
      profile: "cinematic",
      ao: false,
      dof: false,
      contactShadow: false,
      skinSSS: false,
      volumetricFog: false,
      smaa: false,
      godraysLight: key,
    });

    const composer = pipe.composer as LeanEffectComposer;
    expect(composer.stableDepthTexture).toBeNull();

    pipe.godrays!.update({
      ...DEFAULT_LIGHTS.godrays,
      enabled: true,
      weight: 0.7,
      density: 0.02,
      raymarchSteps: 16,
    });
    pipe.render(ortho);

    expect(pipe.godrays!.pass).toBeNull();
    expect(composer.stableDepthTexture).toBeNull();

    expect(() => pipe.render(persp)).not.toThrow();

    const depthTex = composer.stableDepthTexture;
    expect(depthTex).toBeInstanceOf(THREE.DepthTexture);
    expect(composer.inputBuffer.depthTexture).toBe(depthTex);
    expect(pipe.godrays!.pass?.enabled).toBe(true);
    const internals = pipe.godrays!.pass as unknown as GodraysDepthInternals;
    expect(internals.illumPass?.material?.uniforms?.sceneDepth?.value).toBe(depthTex);
    expect(internals.compositorPass?.fullscreenMaterial?.uniforms?.sceneDepth?.value).toBe(depthTex);

    pipe.dispose();
  });
});
