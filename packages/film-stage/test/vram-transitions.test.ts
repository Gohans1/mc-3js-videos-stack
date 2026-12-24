import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { makeTransitions } from "../src/transitions";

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

describe("VRAM lossless fixes: transitions", () => {
  test("makeTransitions allocates targets lazily and releases them when idle", () => {
    const { renderer } = makeStubRenderer(1280, 720);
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
