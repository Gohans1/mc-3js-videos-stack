import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { LightProbeGridWebGL } from "three/addons/lighting/LightProbeGridWebGL.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

import { loadSky } from "../src/assets";
import { bakeBounceLight } from "../src/bounce";
import { createBedTexture, createRiverWater } from "../src/nature";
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

  test("bakeBounceLight cleans up GPU resources and restores state on throw", () => {
    const scene = new THREE.Scene();
    const { renderer } = makeStubRenderer(128, 128, scene);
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
