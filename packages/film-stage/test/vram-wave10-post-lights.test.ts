import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { LightProbeGridWebGL } from "three/addons/lighting/LightProbeGridWebGL.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

import { loadSky } from "../src/assets";
import { bakeBounceLight } from "../src/bounce";
import { bakeContactShade } from "../src/contact";
import { createFlipbook } from "../src/flipbook";
import { createGodraysPass } from "../src/lights";
import { createBedTexture, createRiverWater } from "../src/nature";
import { createPostPipeline } from "../src/post";

function makeStubRenderer(initialW = 640, initialH = 360, trackedScene?: THREE.Scene) {
  let w = initialW;
  let h = initialH;
  let currentTarget: THREE.WebGLRenderTarget | null = null;
  let shadowPasses = 0;
  let renderFrame = 1;
  const shadowMap = { enabled: true, autoUpdate: true, needsUpdate: false };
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
    info: {
      render: {
        get frame() {
          return renderFrame;
        },
      },
    },
    shadowMap,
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
      renderer.domElement.width = nw;
      renderer.domElement.height = nh;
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
    render(scene: THREE.Object3D) {
      if (shadowMap.enabled && (shadowMap.autoUpdate || shadowMap.needsUpdate)) {
        if (trackedScene ? scene === trackedScene : scene instanceof THREE.Scene) {
          shadowPasses++;
          shadowMap.needsUpdate = false;
        }
      }
    },
    dispose() {},
  } as unknown as THREE.WebGLRenderer;

  return {
    renderer,
    shadowMap,
    getShadowPasses: () => shadowPasses,
    resetShadowPasses: () => {
      shadowPasses = 0;
      renderFrame++;
    },
    resize: (nw: number, nh: number) => {
      w = nw;
      h = nh;
      renderer.domElement.width = nw;
      renderer.domElement.height = nh;
    },
  };
}

function makeHdrTexture(w = 64, h = 32): THREE.DataTexture {
  const data = new Float32Array(w * h * 4).fill(0.5);
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
  tex.image = { width: w, height: h, data };
  return tex;
}

function countDispose(obj: { dispose: () => void }): () => number {
  let count = 0;
  const orig = obj.dispose.bind(obj);
  obj.dispose = () => {
    count++;
    orig();
  };
  return () => count;
}

describe("Wave-10 post, lights, sky, and water resize fixes", () => {
  test("createRiverWater disposes and recreates refraction DepthTexture on resize", () => {
    const scene = new THREE.Scene();
    const { renderer, resize } = makeStubRenderer(640, 360, scene);
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const bed = createBedTexture({ x: [-5, 5], z: [-5, 5] }, [4, 4], () => ({
      bed: -1,
      flowX: 0,
      flowZ: 1,
      river: 1,
    }));
    const geo = new THREE.PlaneGeometry(10, 10).rotateX(-Math.PI / 2);
    const water = createRiverWater({ geometry: geo, bed });
    scene.add(water.mesh);

    water.prepare(renderer, scene, cam);
    const firstDepth = water.uniforms.tRefractDepth!.value as THREE.DepthTexture;
    expect(firstDepth).toBeInstanceOf(THREE.DepthTexture);
    const firstDisposed = countDispose(firstDepth);

    resize(1280, 720);
    water.prepare(renderer, scene, cam);
    const secondDepth = water.uniforms.tRefractDepth!.value as THREE.DepthTexture;

    expect(firstDisposed()).toBe(1);
    expect(secondDepth).toBeInstanceOf(THREE.DepthTexture);
    expect(secondDepth).not.toBe(firstDepth);
    expect([secondDepth.image.width, secondDepth.image.height, secondDepth.type]).toEqual([
      1280,
      720,
      THREE.FloatType,
    ]);

    water.dispose();
    geo.dispose();
    bed.texture.dispose();
  });

  test("loadSky cleans up PMREM and textures on error and converts equirect to HalfFloat", async () => {
    const { renderer } = makeStubRenderer();
    const origHdr = HDRLoader.prototype.loadAsync;
    const origFromEq = THREE.PMREMGenerator.prototype.fromEquirectangular;
    const origPmremDispose = THREE.PMREMGenerator.prototype.dispose;
    let pmremDisposes = 0;

    THREE.PMREMGenerator.prototype.dispose = () => {
      pmremDisposes++;
    };

    const failHdr = makeHdrTexture(32, 16);
    const failEqDisposed = countDispose(failHdr);
    HDRLoader.prototype.loadAsync = async () => failHdr;
    THREE.PMREMGenerator.prototype.fromEquirectangular = () => {
      throw new Error("pmrem-boom");
    };

    try {
      await expect(loadSky(renderer, "test://fail.hdr", { backdrop: "none" })).rejects.toThrow(
        "pmrem-boom",
      );
      expect([pmremDisposes, failEqDisposed()]).toEqual([1, 1]);

      const okHdr = makeHdrTexture(32, 16);
      HDRLoader.prototype.loadAsync = async () => okHdr;
      THREE.PMREMGenerator.prototype.fromEquirectangular = () => new THREE.WebGLRenderTarget(16, 16);
      const sky = await loadSky(renderer, "test://ok.hdr", { backdrop: "sphere" });
      expect(pmremDisposes).toBe(2);
      expect((sky.equirect.source.data as { data: unknown }).data).toBeInstanceOf(Uint16Array);
      const scene = new THREE.Scene();
      sky.apply(scene);
      expect([scene.environment, scene.background]).toEqual([sky.env, sky.equirect]);
      sky.dispose();
    } finally {
      HDRLoader.prototype.loadAsync = origHdr;
      THREE.PMREMGenerator.prototype.fromEquirectangular = origFromEq;
      THREE.PMREMGenerator.prototype.dispose = origPmremDispose;
    }
  });

  test("createPostPipeline.render hasPreRender path respects consumeFreshShadowPass without visual regression", () => {
    const scene = new THREE.Scene();
    const { renderer, shadowMap, getShadowPasses, resetShadowPasses } = makeStubRenderer(
      640,
      360,
      scene,
    );
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const bed = createBedTexture({ x: [-5, 5], z: [-5, 5] }, [4, 4], () => ({
      bed: -1,
      flowX: 0,
      flowZ: 1,
      river: 1,
    }));
    const geo = new THREE.PlaneGeometry(10, 10).rotateX(-Math.PI / 2);
    const waterA = createRiverWater({ geometry: geo, bed });
    const waterB = createRiverWater({ geometry: geo, bed });
    scene.add(waterA.mesh, waterB.mesh);
    const post = createPostPipeline(renderer, scene, cam, { ao: false, dof: false, smaa: false });

    const removeHook = post.addPreRender((r, sc, c) =>
      waterB.prepare(r, sc, c as THREE.PerspectiveCamera),
    );
    resetShadowPasses();
    waterA.prepare(renderer, scene, cam);
    post.render(cam);
    expect([getShadowPasses(), shadowMap.autoUpdate]).toEqual([1, true]);
    removeHook();

    resetShadowPasses();
    waterA.prepare(renderer, scene, cam);
    post.render(cam, { beforeRender: () => {} });
    expect([getShadowPasses(), shadowMap.autoUpdate]).toEqual([1, true]);

    resetShadowPasses();
    post.render(cam, { beforeRender: () => {} });
    expect([getShadowPasses(), shadowMap.autoUpdate]).toEqual([1, true]);

    cam.layers.enable(2);
    resetShadowPasses();
    waterA.prepare(renderer, scene, cam);
    post.render(cam, { beforeRender: () => {} });
    expect(getShadowPasses()).toBe(2);

    post.dispose();
    waterA.dispose();
    waterB.dispose();
    geo.dispose();
    bed.texture.dispose();
  });

  test("AO keeps off a flipbook without being asked, and costs nothing more without one", () => {
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const masks = (withFlipbook: boolean, ao: true | { transparencyAware: false } = true) => {
      const scene = new THREE.Scene();
      if (withFlipbook) {
        const texture = new THREE.DataTexture(new Uint8Array(16), 2, 2);
        scene.add(createFlipbook({ texture, cols: 1, rows: 1 }).sprite);
      }
      const { renderer } = makeStubRenderer(640, 360, scene);
      const pipe = createPostPipeline(renderer, scene, cam, { ao, dof: false, smaa: false });
      pipe.syncCamera(cam);
      const { configuration } = pipe.ao as unknown as {
        configuration: { transparencyAware: boolean };
      };
      const masking = configuration.transparencyAware;
      pipe.dispose();
      return masking;
    };

    expect([masks(false), masks(true), masks(true, { transparencyAware: false })]).toEqual([
      false,
      true,
      false,
    ]);
  });

  test("N8AO transparencyRenderTargetDWTrue and Godrays compositor depthCopyTarget dispose DepthTexture on resize and teardown", () => {
    const scene = new THREE.Scene();
    const { renderer } = makeStubRenderer(640, 360, scene);
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const pipe = createPostPipeline(renderer, scene, cam, { ao: true, dof: false, smaa: false });
    const aoPass = pipe.ao as unknown as {
      transparencyRenderTargetDWTrue: THREE.WebGLRenderTarget | null;
      configuration: { transparencyAware: boolean };
    };
    aoPass.configuration.transparencyAware = true;
    const initialDepth = aoPass.transparencyRenderTargetDWTrue!.depthTexture!;
    expect(initialDepth).toBeInstanceOf(THREE.DepthTexture);
    const initialDisposed = countDispose(initialDepth);

    pipe.setSize(1280, 720);
    expect(initialDisposed()).toBe(1);
    const resizedDepth = aoPass.transparencyRenderTargetDWTrue!.depthTexture!;
    expect(resizedDepth).not.toBe(initialDepth);
    expect([resizedDepth.image.width, resizedDepth.image.height]).toEqual([1280, 720]);
    const resizedDisposed = countDispose(resizedDepth);

    pipe.dispose();
    expect(resizedDisposed()).toBe(1);

    const key = new THREE.DirectionalLight(0xffffff, 2);
    key.castShadow = true;
    const godrays = createGodraysPass(key, cam, { enabled: true });
    const pass = godrays.pass!;
    const internal = pass as unknown as {
      compositorPass: {
        depthCopyTarget: THREE.WebGLRenderTarget | null;
        maybeInitDepthCopyTarget: (w: number, h: number) => void;
      };
    };
    const rt = new THREE.WebGLRenderTarget(640, 360);
    rt.depthTexture = new THREE.DepthTexture(640, 360, THREE.UnsignedIntType);
    const rtDisposed = countDispose(rt);
    const depthDisposed = countDispose(rt.depthTexture);
    internal.compositorPass.depthCopyTarget = rt;

    pass.setSize(1280, 720);
    expect([depthDisposed(), rtDisposed(), internal.compositorPass.depthCopyTarget]).toEqual([
      1,
      1,
      null,
    ]);

    internal.compositorPass.maybeInitDepthCopyTarget(1280, 720);
    const createdDisposed = countDispose(internal.compositorPass.depthCopyTarget!.depthTexture!);
    internal.compositorPass.maybeInitDepthCopyTarget(1920, 1080);
    expect(createdDisposed()).toBe(1);
    godrays.dispose();
  });

  test("bakeContactShade and bakeBounceLight clean up GPU resources and restore state on throw", () => {
    const scene = new THREE.Scene();
    const { renderer } = makeStubRenderer(128, 128, scene);
    let renderCalls = 0;
    renderer.render = () => {
      renderCalls++;
      if (renderCalls === 2) throw new Error("contact-render-fail");
    };
    const prevOverride = new THREE.MeshBasicMaterial();
    scene.overrideMaterial = prevOverride;
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ name: "glass_pane" }),
    );
    scene.add(glass);

    const origRtDispose = THREE.WebGLRenderTarget.prototype.dispose;
    let rtDisposes = 0;
    THREE.WebGLRenderTarget.prototype.dispose = function () {
      rtDisposes++;
      origRtDispose.call(this);
    };
    try {
      expect(() =>
        bakeContactShade(renderer, scene, [
          { name: "floor", parent: scene, at: [0, 0, 0], w: 2, d: 2, reach: 0.5, px: 32 },
        ]),
      ).toThrow("contact-render-fail");
      expect([scene.overrideMaterial, glass.visible, rtDisposes]).toEqual([prevOverride, true, 2]);
    } finally {
      THREE.WebGLRenderTarget.prototype.dispose = origRtDispose;
      scene.overrideMaterial = null;
      prevOverride.dispose();
      glass.geometry.dispose();
      (glass.material as THREE.Material).dispose();
    }

    const envTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    scene.environment = envTex;
    const prop = new THREE.Group();
    scene.add(prop);
    const origBake = LightProbeGridWebGL.prototype.bake;
    const origGridDispose = LightProbeGridWebGL.prototype.dispose;
    let gridDisposed = 0;
    LightProbeGridWebGL.prototype.bake = () => {
      throw new Error("bounce-bake-fail");
    };
    LightProbeGridWebGL.prototype.dispose = function () {
      gridDisposed++;
      origGridDispose.call(this);
    };
    try {
      expect(() =>
        bakeBounceLight(renderer, scene, {
          center: [0, 1, 0],
          size: [2, 2, 2],
          spacing: 1,
          hide: [prop],
        }),
      ).toThrow("bounce-bake-fail");
      expect([
        gridDisposed,
        scene.children.some((c) => c.name === "Bounce light"),
        scene.environment,
        prop.visible,
      ]).toEqual([1, false, envTex, true]);
    } finally {
      LightProbeGridWebGL.prototype.bake = origBake;
      LightProbeGridWebGL.prototype.dispose = origGridDispose;
      envTex.dispose();
    }
  });
});
