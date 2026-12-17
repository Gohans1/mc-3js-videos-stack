import { EffectComposer, EffectPass, RenderPass } from "postprocessing";
import * as THREE from "three";

import { applyFabricWeave } from "../../../real-actor/src/actor-fx";
import { applyRealisticEyes } from "../../../real-actor/src/eyes";
import { applyRealisticHair } from "../../../real-actor/src/hair";
import { applyRealisticSkin } from "../../../real-actor/src/skin";
import { createDayNightCycle, createStormLightning } from "../../src/day-night";
import { CinemaBokehEffect } from "../../src/dof";
import { createAnimatedGobo, iesToSpotMap } from "../../src/gobo";
import { LensEffect } from "../../src/grade";
import { createGrassField } from "../../src/grass";
import { bakeBoxProbe, createPhysicalSkyEnvironment } from "../../src/lights";
import { readLUT, ShaperLutEffect } from "../../src/lut";
import { createCalibratedMaterial } from "../../src/pbr-presets";
import {
  AgxCdlToneMappingEffect,
  type AgxLook,
  createFilmRenderer,
  createPostPipeline,
  createScreenEffect,
  LeanEffectComposer,
  type PostPipeline,
} from "../../src/post";
import {
  applyBoxProjectedIBL,
  applyParallaxOcclusion,
  applySurfaceWeathering,
} from "../../src/shaders";
import {
  createCascadedSun,
  enablePCSS,
  installStablePCF,
  validatePCSSRenderer,
} from "../../src/shadows";
import { createPhysicalSkyDome } from "../../src/sky";
import { CINEMA_TRANSITION_IDS } from "../../src/transition-extension";
import { makeTransitions } from "../../src/transitions";
import {
  createUnderwaterGodRays,
  createVolumetricExplosion,
  createVolumetricFire,
} from "../../src/volumetric-fx";
import { createFftOcean } from "../../src/water-fft";

const W = 256;
const H = 160;

const capturedErrors: string[] = [];
const capturedWarns: string[] = [];
const origErr = console.error.bind(console);
const origWarn = console.warn.bind(console);

console.error = (...args: unknown[]) => {
  capturedErrors.push(args.map((a) => String(a)).join(" "));
  origErr(...args);
};

console.warn = (...args: unknown[]) => {
  capturedWarns.push(args.map((a) => String(a)).join(" "));
  origWarn(...args);
};

function makeCanvas(w = W, h = H): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

const sharedRenderer = createFilmRenderer(makeCanvas(), W, H, {
  pixelRatio: 1,
  checkShaderErrors: true,
});
sharedRenderer.debug.checkShaderErrors = true;

function resetDiag(renderer: THREE.WebGLRenderer): void {
  capturedErrors.length = 0;
  capturedWarns.length = 0;
  const gl = renderer.getContext();
  let guard = 0;
  while (gl.getError() !== gl.NO_ERROR && guard < 32) guard++;
}

function drainDiag(renderer: THREE.WebGLRenderer) {
  const gl = renderer.getContext();
  const glErrors: number[] = [];
  let e = gl.getError();
  while (e !== gl.NO_ERROR && glErrors.length < 32) {
    glErrors.push(e);
    e = gl.getError();
  }
  return {
    glErrors,
    consoleErrors: capturedErrors.splice(0, capturedErrors.length),
    consoleWarns: capturedWarns.splice(0, capturedWarns.length),
  };
}

function readRgb(renderer: THREE.WebGLRenderer, w = W, h = H): string {
  const gl = renderer.getContext();
  const rgba = new Uint8Array(w * h * 4);
  const rgb = new Uint8Array(w * h * 3);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const from = ((h - 1 - y) * w + x) * 4;
      rgb.set(rgba.subarray(from, from + 3), (y * w + x) * 3);
    }
  }
  let s = "";
  for (let i = 0; i < rgb.length; i += 0x8000) {
    s += String.fromCharCode(...rgb.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function countNonFiniteScene(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  cam: THREE.Camera,
  w = 64,
  h = 40,
): number {
  const gl = renderer.getContext();
  const hasFloat = Boolean(gl.getExtension("EXT_color_buffer_float"));
  const rt = new THREE.WebGLRenderTarget(w, h, {
    type: hasFloat ? THREE.FloatType : THREE.HalfFloatType,
    format: THREE.RGBAFormat,
  });
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  renderer.clear();
  renderer.render(scene, cam);
  let bad = 0;
  if (hasFloat) {
    const buf = new Float32Array(w * h * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
    for (let i = 0; i < buf.length; i++) if (!Number.isFinite(buf[i]!)) bad++;
  } else {
    const buf = new Uint16Array(w * h * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
    for (let i = 0; i < buf.length; i++) {
      if (!Number.isFinite(THREE.DataUtils.fromHalfFloat(buf[i]!))) bad++;
    }
  }
  renderer.setRenderTarget(prev);
  rt.dispose();
  return bad;
}

function countNonFiniteRenderTarget(
  renderer: THREE.WebGLRenderer,
  rt: THREE.WebGLRenderTarget,
): number {
  if (rt.samples > 0) return 0;
  const w = rt.width;
  const h = rt.height;
  const isFloat = rt.texture.type === THREE.FloatType;
  const isHalf = rt.texture.type === THREE.HalfFloatType;
  if (!isFloat && !isHalf) return 0;
  let bad = 0;
  if (isFloat) {
    const buf = new Float32Array(w * h * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
    for (let i = 0; i < buf.length; i++) if (!Number.isFinite(buf[i]!)) bad++;
  } else {
    const gl = renderer.getContext();
    const hasFloat = Boolean(gl.getExtension("EXT_color_buffer_float"));
    if (hasFloat) {
      const buf = new Float32Array(w * h * 4);
      const prev = renderer.getRenderTarget();
      const tmp = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.FloatType,
        format: THREE.RGBAFormat,
      });
      const copyMat = new THREE.MeshBasicMaterial({ map: rt.texture, toneMapped: false });
      const copyScene = new THREE.Scene();
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), copyMat);
      copyScene.add(quad);
      const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      renderer.setRenderTarget(tmp);
      renderer.render(copyScene, ortho);
      renderer.readRenderTargetPixels(tmp, 0, 0, w, h, buf);
      renderer.setRenderTarget(prev);
      quad.geometry.dispose();
      copyMat.dispose();
      tmp.dispose();
      for (let i = 0; i < buf.length; i++) if (!Number.isFinite(buf[i]!)) bad++;
    } else {
      const buf = new Uint16Array(w * h * 4);
      renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
      for (let i = 0; i < buf.length; i++) {
        if (!Number.isFinite(THREE.DataUtils.fromHalfFloat(buf[i]!))) bad++;
      }
    }
  }
  return bad;
}

function countNonFinitePipeline(renderer: THREE.WebGLRenderer, pipe: PostPipeline): number {
  const passes = pipe.composer.passes;
  const lastScreen = passes.findLast((p) => p.enabled && p.renderToScreen);
  if (!lastScreen) return 0;
  lastScreen.renderToScreen = false;
  pipe.render(undefined, { clear: true });
  const target =
    pipe.composer instanceof LeanEffectComposer
      ? pipe.composer.lastOutputBuffer
      : pipe.composer.inputBuffer;
  const bad = countNonFiniteRenderTarget(renderer, target);
  lastScreen.renderToScreen = true;
  return bad;
}

function makeCheckerTexture(size = 128, cells = 8, c0 = [235, 225, 210], c1 = [32, 38, 48]) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const odd = (Math.floor((x / size) * cells) + Math.floor((y / size) * cells)) % 2 === 1;
      const c = odd ? c1 : c0;
      const i = (y * size + x) * 4;
      data[i] = c[0]!;
      data[i + 1] = c[1]!;
      data[i + 2] = c[2]!;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function makeHeightBrickTexture(size = 128) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.floor(v * 6);
    const rv = (v * 6) % 1;
    for (let x = 0; x < size; x++) {
      const u = (x / size + (row % 2) * 0.25) % 1;
      const ru = (u * 3) % 1;
      const mortar = rv < 0.14 || ru < 0.08;
      const h = mortar ? 30 : 210 + Math.round(Math.sin(u * 31 + v * 19) * 20);
      const i = (y * size + x) * 4;
      data[i] = h;
      data[i + 1] = h;
      data[i + 2] = h;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function makeBrickColorTexture(size = 128) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.floor(v * 6);
    const rv = (v * 6) % 1;
    for (let x = 0; x < size; x++) {
      const u = (x / size + (row % 2) * 0.25) % 1;
      const ru = (u * 3) % 1;
      const mortar = rv < 0.14 || ru < 0.08;
      const tone = 0.85 + 0.15 * Math.sin(row * 7.3 + Math.floor(u * 3) * 11.1);
      const i = (y * size + x) * 4;
      data[i] = mortar ? 145 : Math.round(215 * tone);
      data[i + 1] = mortar ? 138 : Math.round(122 * tone);
      data[i + 2] = mortar ? 128 : Math.round(92 * tone);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function makeIrisTexture(size = 128) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const dy = ((y + 0.5) / size - 0.5) * 2;
    for (let x = 0; x < size; x++) {
      const dx = ((x + 0.5) / size - 0.5) * 2;
      const r = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      let cr = 236;
      let cg = 230;
      let cb = 222;
      if (r < 0.15) {
        cr = 12;
        cg = 10;
        cb = 12;
      } else if (r < 0.36) {
        const fiber = 0.78 + 0.22 * Math.sin(ang * 26 + r * 18);
        cr = Math.round(42 * fiber);
        cg = Math.round(118 * fiber);
        cb = Math.round(145 * fiber);
      } else if (r < 0.4) {
        cr = 32;
        cg = 52;
        cb = 68;
      }
      const i = (y * size + x) * 4;
      data[i] = cr;
      data[i + 1] = cg;
      data[i + 2] = cb;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildWarmCubeLut(size = 9): string {
  const lines = [`TITLE "WarmCinema"`, `LUT_3D_SIZE ${size}`];
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const rn = r / (size - 1);
        const gn = g / (size - 1);
        const bn = b / (size - 1);
        const ro = Math.min(1, rn * 1.18 + 0.04);
        const go = Math.min(1, gn * 0.94 + 0.01);
        const bo = Math.max(0, bn * 0.68);
        lines.push(`${ro.toFixed(6)} ${go.toFixed(6)} ${bo.toFixed(6)}`);
      }
    }
  }
  return lines.join("\n");
}

function makeStandardScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1f2834);
  const cam = new THREE.PerspectiveCamera(45, W / H, 0.1, 80);
  cam.position.set(0, 1.5, 4.6);
  cam.lookAt(0, 0.85, 0);
  cam.updateMatrixWorld();

  const sun = new THREE.DirectionalLight(0xfff1dc, 2.8);
  sun.position.set(4.5, 5.5, 3.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(512, 512);
  const hemi = new THREE.HemisphereLight(0xb8d4f5, 0x3b2f26, 0.85);
  scene.add(sun, hemi);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(16, 16),
    new THREE.MeshStandardMaterial({ color: 0xb6b2aa, roughness: 0.78 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const box = new THREE.Mesh(
    new THREE.BoxGeometry(1.1, 1.1, 1.1),
    new THREE.MeshStandardMaterial({ color: 0xd45b3a, roughness: 0.45 }),
  );
  box.position.set(-1.05, 0.55, 0);
  box.rotation.y = 0.4;
  box.castShadow = true;
  box.receiveShadow = true;
  scene.add(box);

  const sphere = new THREE.Mesh(
    new THREE.SphereGeometry(0.62, 28, 20),
    new THREE.MeshStandardMaterial({ color: 0x3d8fd6, roughness: 0.25, metalness: 0.35 }),
  );
  sphere.position.set(0.95, 0.65, 0.2);
  sphere.castShadow = true;
  sphere.receiveShadow = true;
  scene.add(sphere);

  const dispose = () => {
    floor.geometry.dispose();
    floor.material.dispose();
    box.geometry.dispose();
    box.material.dispose();
    sphere.geometry.dispose();
    sphere.material.dispose();
    sun.dispose();
    hemi.dispose();
  };
  return { scene, cam, sun, floor, box, sphere, dispose };
}

Object.assign(window, {
  verifyNanScrubAndBloom() {
    const renderer = sharedRenderer;
    renderer.setSize(W, H, false);
    resetDiag(renderer);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x283546);
    const cam = new THREE.PerspectiveCamera(45, W / H, 0.1, 40);
    cam.position.set(0, 0, 5);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();

    const sun = new THREE.DirectionalLight(0xffffff, 2.5);
    sun.position.set(2, 4, 4);
    scene.add(sun, new THREE.AmbientLight(0x8899aa, 1.2));

    const litPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(6.5, 4.2),
      new THREE.MeshStandardMaterial({ color: 0x9aa4b0, roughness: 0.65 }),
    );
    litPlane.position.set(0, 0, -1);
    scene.add(litPlane);

    const nanMat = new THREE.ShaderMaterial({
      uniforms: { uZero: { value: 0.0 } },
      vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        uniform float uZero;
        void main() {
          float nanV = uZero / uZero;
          float posInf = 1.0 / uZero;
          float negInf = -1.0 / uZero;
          gl_FragColor = vec4(nanV, posInf, negInf, 1.0);
        }
      `,
      toneMapped: false,
    });
    const nanQuad = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), nanMat);
    nanQuad.position.set(-1.1, 0, 0.2);
    scene.add(nanQuad);

    const hdrMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.65, 0.65, 0.65),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xffaa44,
        emissiveIntensity: 8.0,
      }),
    );
    hdrMesh.position.set(1.2, 0, 0.2);
    scene.add(hdrMesh);

    const rawNonFinite = countNonFiniteScene(renderer, scene, cam, 64, 40);

    const pipe = createPostPipeline(renderer, scene, cam, {
      profile: "photoreal",
      nanScrub: 65504,
      bloom: {
        intensity: 0.75,
        luminanceThreshold: 1.0,
        luminanceSmoothing: 0.2,
        mipmapBlur: true,
      },
      ao: false,
      smaa: false,
      dof: false,
      multisampling: 0,
      physicalHalation: false,
      contactShadow: false,
      opticalFinish: false,
      casSharpen: false,
    });

    const postNonFinite = countNonFinitePipeline(renderer, pipe);
    pipe.render(cam, { clear: true });
    const rgb = readRgb(renderer, W, H);
    const diag = drainDiag(renderer);

    pipe.dispose();
    litPlane.geometry.dispose();
    litPlane.material.dispose();
    nanQuad.geometry.dispose();
    nanMat.dispose();
    hdrMesh.geometry.dispose();
    hdrMesh.material.dispose();
    sun.dispose();

    return {
      w: W,
      h: H,
      checkShaderErrors: renderer.debug.checkShaderErrors,
      rawNonFinite,
      postNonFinite,
      nonFinite: postNonFinite,
      rgb,
      ...diag,
    };
  },

  verifyAgxLooks() {
    const renderer = sharedRenderer;
    renderer.setSize(W, H, false);
    resetDiag(renderer);

    const base = makeStandardScene();
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xffc857,
      roughness: 0.22,
      metalness: 0.75,
    });
    const torus = new THREE.Mesh(new THREE.TorusKnotGeometry(0.38, 0.13, 48, 12), goldMat);
    torus.position.set(0, 1.35, -0.35);
    base.scene.add(torus);

    const looks: Record<string, string> = {};
    let nonFinite = 0;
    for (const look of ["base", "punchy", "golden", "needle"] as const satisfies readonly AgxLook[]) {
      const pipe = createPostPipeline(renderer, base.scene, base.cam, {
        profile: "photoreal",
        toneMapping: "agx",
        agxLook: look,
        ao: false,
        smaa: false,
        dof: false,
        multisampling: 0,
        bloom: false,
        physicalHalation: false,
        contactShadow: false,
        opticalFinish: false,
        casSharpen: false,
        dither: 0,
      });
      nonFinite += countNonFinitePipeline(renderer, pipe);
      pipe.render(base.cam, { clear: true });
      looks[look] = readRgb(renderer, W, H);
      pipe.dispose();
    }

    const diag = drainDiag(renderer);
    torus.geometry.dispose();
    goldMat.dispose();
    base.dispose();

    return { w: W, h: H, nonFinite, looks, ...diag };
  },

  verifyCinemaOpticsEffects() {
    const renderer = sharedRenderer;
    renderer.setSize(W, H, false);
    resetDiag(renderer);

    let nonFinite = 0;
    const baseOpts = {
      profile: "cinematic" as const,
      ao: false as const,
      smaa: false,
      dof: false,
      multisampling: 0,
      bloom: false as const,
      physicalHalation: false as const,
      contactShadow: false as const,
      lensFlare: false as const,
      anamorphicStreak: false as const,
      casSharpen: false as const,
      heatHaze: false as const,
      rainGlass: false as const,
      skinSSS: false as const,
      volumetricFog: false as const,
      opticalFinish: false as const,
      dither: 0,
    };

    const runPair = (
      scene: THREE.Scene,
      cam: THREE.Camera,
      onPatch: Record<string, unknown>,
      configure?: (p: PostPipeline) => void,
      times?: readonly [number, number],
    ) => {
      const pOff = createPostPipeline(renderer, scene, cam, baseOpts);
      pOff.render(cam, { clear: true, time: times?.[0] ?? 0 });
      const offRgb = readRgb(renderer, W, H);
      pOff.dispose();

      const pOn = createPostPipeline(renderer, scene, cam, { ...baseOpts, ...onPatch });
      configure?.(pOn);
      nonFinite += countNonFinitePipeline(renderer, pOn);
      pOn.render(cam, { clear: true, time: times?.[0] ?? 0 });
      const onRgb = readRgb(renderer, W, H);
      let midRgb: string | undefined;
      let backRgb: string | undefined;
      if (times) {
        pOn.render(cam, { clear: true, time: times[1] });
        midRgb = readRgb(renderer, W, H);
        pOn.render(cam, { clear: true, time: times[0] });
        backRgb = readRgb(renderer, W, H);
      }
      pOn.dispose();
      return { offRgb, onRgb, midRgb, backRgb };
    };

    const emitterScene = new THREE.Scene();
    emitterScene.background = new THREE.Color(0x090c12);
    const eCam = new THREE.PerspectiveCamera(45, W / H, 0.1, 40);
    eCam.position.set(0, 0, 5);
    eCam.lookAt(0, 0, 0);
    eCam.updateMatrixWorld();
    const bulbGeo = new THREE.SphereGeometry(0.45, 24, 16);
    const bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(12, 11, 10) });
    const bulb = new THREE.Mesh(bulbGeo, bulbMat);
    bulb.position.set(-0.95, 0.35, 0);
    emitterScene.add(bulb);

    const halation = runPair(emitterScene, eCam, {
      physicalHalation: { intensity: 1.4, threshold: 1.2, smoothing: 0.2, tint: [1.0, 0.2, 0.04], spread: 1.2 },
    });
    const lensFlare = runPair(emitterScene, eCam, {
      lensFlare: { intensity: 1.2, threshold: 1.2, ghostCount: 5, haloRadius: 0.4, starburstIntensity: 0.6 },
    });
    const anamorphicStreak = runPair(emitterScene, eCam, {
      anamorphicStreak: { intensity: 1.4, threshold: 1.2, smoothing: 0.2, stretch: 1.5, tint: [0.35, 0.65, 1.0] },
    });

    bulbGeo.dispose();
    bulbMat.dispose();

    const csScene = new THREE.Scene();
    csScene.background = new THREE.Color(0x222c38);
    const csCam = new THREE.PerspectiveCamera(42, W / H, 0.1, 30);
    csCam.position.set(0, 1.6, 3.2);
    csCam.lookAt(0, 0.15, 0);
    csCam.updateMatrixWorld();
    const csSun = new THREE.DirectionalLight(0xfff5e6, 2.8);
    csSun.position.set(5, 1.6, 1.2);
    csScene.add(csSun, new THREE.AmbientLight(0xdce6f4, 0.8));
    const csFloorGeo = new THREE.PlaneGeometry(12, 12);
    const csFloorMat = new THREE.MeshStandardMaterial({ color: 0xd8d6d0, roughness: 0.8 });
    const csFloor = new THREE.Mesh(csFloorGeo, csFloorMat);
    csFloor.rotation.x = -Math.PI / 2;
    csScene.add(csFloor);
    const csCubeGeo = new THREE.BoxGeometry(0.55, 0.55, 0.55);
    const csCubeMat = new THREE.MeshStandardMaterial({ color: 0xb0583c, roughness: 0.6 });
    const csCube = new THREE.Mesh(csCubeGeo, csCubeMat);
    csCube.position.set(0, 0.275, 0);
    csScene.add(csCube);

    const contactShadow = runPair(
      csScene,
      csCam,
      { contactShadow: { intensity: 0.9, maxDistance: 1.4, thickness: 0.25, steps: 14, bias: 0.004, edgeFade: 0.05 } },
      (p) => p.setContactShadowSun(csSun),
      [0, 1.25],
    );
    csFloorGeo.dispose();
    csFloorMat.dispose();
    csCubeGeo.dispose();
    csCubeMat.dispose();
    csSun.dispose();

    const checkerTex = makeCheckerTexture(128, 12);
    const patScene = new THREE.Scene();
    const patCam = new THREE.PerspectiveCamera(45, W / H, 0.1, 20);
    patCam.position.set(0, 0, 3.2);
    patCam.lookAt(0, 0, 0);
    patCam.updateMatrixWorld();
    const patGeo = new THREE.PlaneGeometry(5.5, 3.6);
    const patMat = new THREE.MeshBasicMaterial({ map: checkerTex });
    const patMesh = new THREE.Mesh(patGeo, patMat);
    patScene.add(patMesh);

    const sharpen = runPair(patScene, patCam, { casSharpen: { sharpness: 0.95 } });
    const heatHaze = runPair(
      patScene,
      patCam,
      { heatHaze: { intensity: 0.035, frequency: 12, speed: 2.2, plumeMask: 0 } },
      (p) => p.heatHaze?.setShockwave(0.28, 0.04, [0.5, 0.5]),
      [0, 2.5],
    );
    const rainGlass = runPair(
      patScene,
      patCam,
      { rainGlass: { intensity: 0.9, scale: 6, speed: 0.8, blur: 0.5, refraction: 0.04 } },
      undefined,
      [0, 2.5],
    );
    patGeo.dispose();
    patMat.dispose();
    checkerTex.dispose();

    const skinScene = new THREE.Scene();
    skinScene.background = new THREE.Color(0x161a22);
    const skinCam = new THREE.PerspectiveCamera(38, W / H, 0.1, 20);
    skinCam.position.set(0, 0, 2.7);
    skinCam.lookAt(0, 0, 0);
    skinCam.updateMatrixWorld();
    const skinLight = new THREE.DirectionalLight(0xfff0dc, 3.6);
    skinLight.position.set(3.2, 0.8, 0.7);
    skinScene.add(skinLight, new THREE.AmbientLight(0x281e1a, 0.25));
    const skinGeo = new THREE.SphereGeometry(0.78, 36, 24);
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xe29a78, roughness: 0.55 });
    const skinBall = new THREE.Mesh(skinGeo, skinMat);
    skinScene.add(skinBall);

    const skinSSS = runPair(skinScene, skinCam, {
      skinSSS: { strength: 0.95, width: 0.055, depthFalloff: 0.35, fovDeg: 38 },
    });
    skinGeo.dispose();
    skinMat.dispose();
    skinLight.dispose();

    const fogScene = new THREE.Scene();
    fogScene.background = new THREE.Color(0x121822);
    const fogCam = new THREE.PerspectiveCamera(48, W / H, 0.2, 100);
    fogCam.position.set(0, 1.8, 4);
    fogCam.lookAt(0, 1.2, -16);
    fogCam.updateMatrixWorld();
    const fogSun = new THREE.DirectionalLight(0xffdfb0, 2.2);
    fogSun.position.set(8, 10, -25);
    fogScene.add(fogSun, new THREE.AmbientLight(0x3a4860, 0.7));
    const pillarGeo = new THREE.BoxGeometry(1.4, 5, 1.4);
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x35404d, roughness: 0.8 });
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(pillarGeo, pillarMat);
      m.position.set((i % 2 === 0 ? -2.2 : 2.2), 2.5, -5 - i * 4.5);
      fogScene.add(m);
    }

    const volumetricFog = runPair(
      fogScene,
      fogCam,
      {
        volumetricFog: {
          intensity: 1.2,
          density: 0.075,
          heightFalloff: 0.12,
          baseHeight: 0,
          anisotropy: 0.7,
          steps: 18,
          maxDistance: 50,
          noiseStrength: 0.55,
          noiseScale: 0.18,
          fogColor: [0.68, 0.78, 0.92],
          sunColor: [1.0, 0.88, 0.65],
        },
      },
      (p) => p.setContactShadowSun(fogSun),
      [0, 18.0],
    );
    pillarGeo.dispose();
    pillarMat.dispose();
    fogSun.dispose();

    const diag = drainDiag(renderer);
    return {
      w: W,
      h: H,
      nonFinite,
      halation,
      contactShadow,
      lensFlare,
      anamorphicStreak,
      sharpen,
      heatHaze,
      rainGlass,
      skinSSS,
      volumetricFog,
      ...diag,
    };
  },

  verifyFinishLensBokehLutScreen() {
    const renderer = sharedRenderer;
    renderer.setSize(W, H, false);
    resetDiag(renderer);
    let nonFinite = 0;

    const checkerTex = makeCheckerTexture(128, 10, [230, 170, 90], [38, 72, 128]);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x202a38);
    const cam = new THREE.PerspectiveCamera(45, W / H, 0.1, 40);
    cam.position.set(0, 0, 3.6);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    const planeGeo = new THREE.PlaneGeometry(5.2, 3.3);
    const planeMat = new THREE.MeshBasicMaterial({ map: checkerTex });
    scene.add(new THREE.Mesh(planeGeo, planeMat));

    const plainOpts = {
      profile: "cinematic" as const,
      ao: false as const,
      smaa: false,
      dof: false,
      multisampling: 0,
      bloom: false as const,
      opticalFinish: false as const,
      dither: 0,
    };

    const pBase = createPostPipeline(renderer, scene, cam, plainOpts);
    pBase.render(cam, { clear: true, time: 0 });
    const baseRgb = readRgb(renderer, W, H);
    pBase.dispose();

    const pOpt = createPostPipeline(renderer, scene, cam, {
      ...plainOpts,
      opticalFinish: {
        vignette: 0.3,
        grain: 0.08,
        grainFps: 24,
        rgbGrain: true,
        grainScaleRgb: [1.1, 0.85, 1.35],
        gateWeave: 0.75,
        gateWeaveFps: 24,
      },
    });
    nonFinite += countNonFinitePipeline(renderer, pOpt);
    pOpt.render(cam, { clear: true, time: 0 });
    const optT0A = readRgb(renderer, W, H);
    pOpt.render(cam, { clear: true, time: 0.01 });
    const optSameFrame = readRgb(renderer, W, H);
    pOpt.render(cam, { clear: true, time: 1.2 });
    const optT12 = readRgb(renderer, W, H);
    pOpt.render(cam, { clear: true, time: 0 });
    const optT0B = readRgb(renderer, W, H);
    pOpt.dispose();

    const lens = new LensEffect({
      k1: 0.28,
      k2: 0.14,
      p1: 0.04,
      p2: -0.03,
      spectralCa: 0.022,
      longitudinalCa: 0.5,
    });
    const pLens = createPostPipeline(renderer, scene, cam, {
      ...plainOpts,
      afterToneMap: [lens],
    });
    nonFinite += countNonFinitePipeline(renderer, pLens);
    pLens.render(cam, { clear: true });
    const lensRgb = readRgb(renderer, W, H);
    pLens.dispose();

    const badJpeg = createScreenEffect("badJpeg");
    const pJpeg = createPostPipeline(renderer, scene, cam, {
      ...plainOpts,
      afterToneMap: [badJpeg.effect],
    });
    badJpeg.update(1.5);
    nonFinite += countNonFinitePipeline(renderer, pJpeg);
    pJpeg.render(cam, { clear: true });
    const jpegA = readRgb(renderer, W, H);
    badJpeg.update(1.5);
    pJpeg.render(cam, { clear: true });
    const jpegB = readRgb(renderer, W, H);
    pJpeg.dispose();
    badJpeg.dispose();

    const halftone = createScreenEffect("halftoneCmyk");
    const pHalf = createPostPipeline(renderer, scene, cam, {
      ...plainOpts,
      afterToneMap: [halftone.effect],
    });
    halftone.update(1.5);
    nonFinite += countNonFinitePipeline(renderer, pHalf);
    pHalf.render(cam, { clear: true });
    const halfA = readRgb(renderer, W, H);
    halftone.update(1.5);
    pHalf.render(cam, { clear: true });
    const halfB = readRgb(renderer, W, H);
    pHalf.dispose();
    halftone.dispose();

    planeGeo.dispose();
    planeMat.dispose();
    checkerTex.dispose();

    const bokehScene = new THREE.Scene();
    bokehScene.background = new THREE.Color(0x0c1018);
    const bCam = new THREE.PerspectiveCamera(42, W / H, 0.2, 60);
    bCam.position.set(0, 0.4, 3.2);
    bCam.lookAt(0, 0.2, -4);
    bCam.updateMatrixWorld();
    const nearGeo = new THREE.BoxGeometry(0.55, 0.55, 0.55);
    const nearMat = new THREE.MeshBasicMaterial({ color: 0x4ca6e8 });
    const nearBox = new THREE.Mesh(nearGeo, nearMat);
    nearBox.position.set(-0.7, 0.1, 1.0);
    bokehScene.add(nearBox);
    const farGeo = new THREE.SphereGeometry(0.28, 16, 12);
    const farMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3.5, 1.4) });
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(farGeo, farMat);
      m.position.set(-1.6 + i * 1.1, 0.3 + (i % 2) * 0.6, -10);
      bokehScene.add(m);
    }

    const bokeh = new CinemaBokehEffect({
      focusDistance: 2.2,
      focalLength: 85,
      fStop: 1.4,
      blades: 7,
      anamorphicRatio: 1.5,
      catsEye: 0.45,
      maxBlur: 0.04,
      bokehGain: 2.2,
      highlightThreshold: 1.0,
      sampleRings: 3,
    });
    const bComp = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
    bComp.setSize(W, H, false);
    bComp.addPass(new RenderPass(bokehScene, bCam));
    bComp.addPass(new EffectPass(bCam, bokeh));
    bComp.addPass(new EffectPass(bCam, new AgxCdlToneMappingEffect({ look: "base" })));
    bokeh.fStop = 0;
    bComp.render(0);
    const bokehOffRgb = readRgb(renderer, W, H);
    bokeh.fStop = 1.4;
    bComp.render(0);
    const bokehOnRgb = readRgb(renderer, W, H);
    bComp.dispose();
    nearGeo.dispose();
    nearMat.dispose();
    farGeo.dispose();
    farMat.dispose();

    const lutTex = readLUT(buildWarmCubeLut(9), "cube", { shaper: "log2", minEv: -8, maxEv: 4 });
    const shaperLut = new ShaperLutEffect(lutTex, {
      shaper: "log2",
      minEv: -8,
      maxEv: 4,
      intensity: 1,
    });
    const lutBase = makeStandardScene();
    const lComp = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
    lComp.setSize(W, H, false);
    lComp.addPass(new RenderPass(lutBase.scene, lutBase.cam));
    lComp.addPass(new EffectPass(lutBase.cam, shaperLut, new AgxCdlToneMappingEffect({ look: "base" })));
    shaperLut.intensity = 0;
    lComp.render(0);
    const lutOffRgb = readRgb(renderer, W, H);
    shaperLut.intensity = 1;
    lComp.render(0);
    const lutOnRgb = readRgb(renderer, W, H);
    lComp.dispose();
    lutTex.dispose();
    lutBase.dispose();

    const diag = drainDiag(renderer);
    return {
      w: W,
      h: H,
      nonFinite,
      baseRgb,
      optT0A,
      optSameFrame,
      optT12,
      optT0B,
      lensRgb,
      jpegA,
      jpegB,
      halfA,
      halfB,
      bokehOffRgb,
      bokehOnRgb,
      lutOffRgb,
      lutOnRgb,
      ...diag,
    };
  },

  verifyCinemaTransitions() {
    const renderer = sharedRenderer;
    const tw = 160;
    const th = 90;
    renderer.setSize(tw, th, false);
    resetDiag(renderer);

    const sA = new THREE.Scene();
    sA.background = new THREE.Color(0xd83428);
    const sB = new THREE.Scene();
    sB.background = new THREE.Color(0x2456d8);
    const tCam = new THREE.PerspectiveCamera(45, tw / th, 0.1, 20);
    tCam.position.set(0, 0, 4);
    const qGeo = new THREE.PlaneGeometry(1.4, 1.4);
    const mA = new THREE.MeshBasicMaterial({ color: 0xffe066 });
    const mB = new THREE.MeshBasicMaterial({ color: 0x66f0ff });
    sA.add(new THREE.Mesh(qGeo, mA));
    sB.add(new THREE.Mesh(qGeo, mB));

    let fx: string = CINEMA_TRANSITION_IDS[0];
    const draw = makeTransitions(
      renderer,
      (_t, shot = 1) => {
        renderer.setRenderTarget(null);
        renderer.render(shot === 0 ? sA : sB, tCam);
      },
      () => [{ t: 0 }, { t: 1, transition: { fx, len: 0.6, ease: "linear" } }],
      () => 2,
      { on: false },
    );

    const measure = () => {
      const gl = renderer.getContext();
      const px = new Uint8Array(tw * th * 4);
      gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let sr = 0;
      let sg = 0;
      let sb = 0;
      const n = tw * th;
      for (let i = 0; i < px.length; i += 4) {
        sr += px[i]!;
        sg += px[i + 1]!;
        sb += px[i + 2]!;
      }
      const broken = Boolean(
        renderer.info.programs?.some((p) => p.diagnostics && !p.diagnostics.runnable),
      );
      let cR = 0;
      let cB = 0;
      let cN = 0;
      for (let py = 0; py < 8; py++) {
        for (let px0 = 0; px0 < 8; px0++) {
          const idx = (py * tw + px0) * 4;
          cR += px[idx]!;
          cB += px[idx + 2]!;
          cN++;
        }
      }
      return {
        compiled: !broken,
        r: sr / n,
        g: sg / n,
        b: sb / n,
        luma: (0.2126 * sr + 0.7152 * sg + 0.0722 * sb) / n,
        cornerR: cR / cN,
        cornerB: cB / cN,
      };
    };

    const results: Record<
      string,
      {
        compiled: boolean;
        early: { r: number; g: number; b: number; luma: number; cornerR: number; cornerB: number };
        mid: { r: number; g: number; b: number; luma: number; cornerR: number; cornerB: number };
        late: { r: number; g: number; b: number; luma: number; cornerR: number; cornerB: number };
      }
    > = {};

    for (const id of CINEMA_TRANSITION_IDS) {
      fx = id;
      draw(0.82);
      const early = measure();
      draw(1.0);
      const mid = measure();
      draw(1.18);
      const late = measure();
      results[id] = {
        compiled: early.compiled && mid.compiled && late.compiled,
        early,
        mid,
        late,
      };
    }

    const diag = drainDiag(renderer);
    draw.disposeTransitions();
    qGeo.dispose();
    mA.dispose();
    mB.dispose();
    renderer.setSize(W, H, false);

    return {
      w: tw,
      h: th,
      nonFinite: 0,
      ids: [...CINEMA_TRANSITION_IDS],
      results,
      ...diag,
    };
  },

  verifyLightingShadowsAtmosphere() {
    const renderer = sharedRenderer;
    renderer.setSize(W, H, false);
    resetDiag(renderer);
    let nonFinite = 0;

    const csmScene = new THREE.Scene();
    csmScene.background = new THREE.Color(0x283648);
    const csmCam = new THREE.PerspectiveCamera(48, W / H, 0.2, 120);
    csmCam.position.set(0, 4.5, 9);
    csmCam.lookAt(0, 0, -4);
    csmCam.updateMatrixWorld();
    const csmFloorGeo = new THREE.PlaneGeometry(40, 40);
    const csmFloorMat = new THREE.MeshStandardMaterial({ color: 0xd0cec6, roughness: 0.85 });
    const csmFloor = new THREE.Mesh(csmFloorGeo, csmFloorMat);
    csmFloor.rotation.x = -Math.PI / 2;
    csmFloor.receiveShadow = true;
    const csmBoxGeo = new THREE.BoxGeometry(2.2, 3.0, 2.2);
    const csmBoxMat = new THREE.MeshStandardMaterial({ color: 0x8e5c42, roughness: 0.7 });
    const nearBox = new THREE.Mesh(csmBoxGeo, csmBoxMat);
    nearBox.position.set(-1.5, 1.5, 2.5);
    nearBox.castShadow = true;
    nearBox.receiveShadow = true;
    const farBox = new THREE.Mesh(csmBoxGeo, csmBoxMat);
    farBox.position.set(2.2, 1.5, -8.5);
    farBox.castShadow = true;
    farBox.receiveShadow = true;
    csmScene.add(csmFloor, nearBox, farBox, new THREE.AmbientLight(0x405060, 0.35));

    const csm = createCascadedSun(csmScene, csmCam, {
      cascades: 2,
      maxFar: 60,
      shadowMapSize: 512,
      sunDir: [0.6, 0.75, 0.4],
      intensity: 3.0,
    });
    const patchedCount = csm.setupScene(csmScene);
    csm.update();
    nonFinite += countNonFiniteScene(renderer, csmScene, csmCam);
    renderer.render(csmScene, csmCam);
    const csmShadowOnRgb = readRgb(renderer, W, H);
    nearBox.castShadow = false;
    farBox.castShadow = false;
    renderer.render(csmScene, csmCam);
    const csmShadowOffRgb = readRgb(renderer, W, H);
    csm.dispose();
    csmFloorGeo.dispose();
    csmFloorMat.dispose();
    csmBoxGeo.dispose();
    csmBoxMat.dispose();

    const makeShadowStage = () => {
      const s = new THREE.Scene();
      s.background = new THREE.Color(0x202630);
      const c = new THREE.PerspectiveCamera(42, W / H, 0.2, 40);
      c.position.set(0, 3.2, 5.8);
      c.lookAt(0, 0.4, 0);
      c.updateMatrixWorld();
      const l = new THREE.DirectionalLight(0xfff4e2, 3.0);
      l.position.set(4, 5, 2.5);
      l.castShadow = true;
      l.shadow.mapSize.set(512, 512);
      l.shadow.bias = -0.0004;
      l.shadow.normalBias = 0.02;
      l.shadow.radius = 2.5;
      s.add(l, new THREE.AmbientLight(0x48586a, 0.35));
      const fGeo = new THREE.PlaneGeometry(14, 14);
      const fMat = new THREE.MeshStandardMaterial({ color: 0xd8d6d0, roughness: 0.85 });
      const f = new THREE.Mesh(fGeo, fMat);
      f.rotation.x = -Math.PI / 2;
      f.receiveShadow = true;
      const bGeo = new THREE.BoxGeometry(1.3, 2.0, 1.3);
      const bMat = new THREE.MeshStandardMaterial({ color: 0xc26c48, roughness: 0.65 });
      const b = new THREE.Mesh(bGeo, bMat);
      b.position.set(0.4, 1.0, 0.2);
      b.castShadow = true;
      b.receiveShadow = true;
      s.add(f, b);
      return {
        s,
        c,
        l,
        b,
        dispose: () => {
          fGeo.dispose();
          fMat.dispose();
          bGeo.dispose();
          bMat.dispose();
          l.dispose();
        },
      };
    };

    const pcfHandle = installStablePCF({ samples: 12, radiusScale: 1.1 });
    renderer.shadowMap.type = THREE.PCFShadowMap;
    const pcfStage = makeShadowStage();
    nonFinite += countNonFiniteScene(renderer, pcfStage.s, pcfStage.c);
    renderer.render(pcfStage.s, pcfStage.c);
    const pcfOnRgb = readRgb(renderer, W, H);
    pcfStage.b.castShadow = false;
    renderer.render(pcfStage.s, pcfStage.c);
    const pcfOffRgb = readRgb(renderer, W, H);
    pcfStage.dispose();
    pcfHandle.uninstall();

    const pcssHandle = enablePCSS({
      renderer,
      lightSize: 0.03,
      blockerSamples: 12,
      pcfSamples: 16,
    });
    const pcssValidation = validatePCSSRenderer(renderer);
    const pcssIsBasic = renderer.shadowMap.type === THREE.BasicShadowMap;
    const pcssStage = makeShadowStage();
    nonFinite += countNonFiniteScene(renderer, pcssStage.s, pcssStage.c);
    renderer.render(pcssStage.s, pcssStage.c);
    const pcssOnRgb = readRgb(renderer, W, H);
    pcssStage.b.castShadow = false;
    renderer.render(pcssStage.s, pcssStage.c);
    const pcssOffRgb = readRgb(renderer, W, H);
    pcssStage.dispose();
    pcssHandle.disable();
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const iesData = new Float32Array(180 * 360 * 4);
    for (let th = 0; th < 360; th++) {
      const lobe = 0.55 + 0.45 * Math.cos((th * Math.PI * 6) / 180);
      for (let ph = 0; ph < 180; ph++) {
        const beam = Math.max(0, Math.cos((ph * Math.PI) / 180)) ** 2 * lobe;
        const idx = (th * 180 + ph) * 4;
        iesData[idx] = beam;
        iesData[idx + 1] = beam;
        iesData[idx + 2] = beam;
        iesData[idx + 3] = 1;
      }
    }
    const rawIes = new THREE.DataTexture(iesData, 180, 360, THREE.RGBAFormat, THREE.FloatType);
    const iesSpotTex = iesToSpotMap(rawIes, { size: 128, coneAngleRad: Math.PI / 3 });
    const gobo = createAnimatedGobo("causticsPool", { size: 128, speed: 1.5 });

    const spotScene = new THREE.Scene();
    spotScene.background = new THREE.Color(0x06080c);
    const spotCam = new THREE.PerspectiveCamera(45, W / H, 0.1, 30);
    spotCam.position.set(0, 0, 4.2);
    spotCam.lookAt(0, 0, 0);
    spotCam.updateMatrixWorld();
    const wallGeo = new THREE.PlaneGeometry(7, 5);
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xe6e4de, roughness: 0.75 });
    spotScene.add(new THREE.Mesh(wallGeo, wallMat));
    const spot = new THREE.SpotLight(0xfff6e5, 42, 20, Math.PI / 3.2, 0.15, 1.2);
    spot.position.set(0, 0.2, 3.8);
    spot.target.position.set(0, 0, 0);
    spotScene.add(spot, spot.target);

    renderer.render(spotScene, spotCam);
    const spotRawRgb = readRgb(renderer, W, H);
    spot.map = iesSpotTex;
    nonFinite += countNonFiniteScene(renderer, spotScene, spotCam);
    renderer.render(spotScene, spotCam);
    const spotIesRgb = readRgb(renderer, W, H);

    spot.map = gobo.texture;
    gobo.update(0);
    renderer.render(spotScene, spotCam);
    const goboT0A = readRgb(renderer, W, H);
    gobo.update(1.8);
    renderer.render(spotScene, spotCam);
    const goboT18 = readRgb(renderer, W, H);
    gobo.update(0);
    renderer.render(spotScene, spotCam);
    const goboT0B = readRgb(renderer, W, H);

    wallGeo.dispose();
    wallMat.dispose();
    spot.dispose();
    iesSpotTex.dispose();
    rawIes.dispose();
    gobo.dispose();

    const roomScene = new THREE.Scene();
    const roomCam = new THREE.PerspectiveCamera(48, W / H, 0.1, 40);
    roomCam.position.set(0, 1.35, 2.3);
    roomCam.lookAt(0, 0.1, -1.6);
    roomCam.updateMatrixWorld();
    const roomGeos: THREE.BufferGeometry[] = [];
    const roomMats: THREE.Material[] = [];
    const addWall = (
      pos: [number, number, number],
      rot: [number, number, number],
      color: number,
    ) => {
      const g = new THREE.PlaneGeometry(6, 4);
      const m = new THREE.MeshBasicMaterial({ color });
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(...pos);
      mesh.rotation.set(...rot);
      roomScene.add(mesh);
      roomGeos.push(g);
      roomMats.push(m);
    };
    addWall([-3, 2, 0], [0, Math.PI / 2, 0], 0xe83224);
    addWall([3, 2, 0], [0, -Math.PI / 2, 0], 0x2468f0);
    addWall([0, 2, -3], [0, 0, 0], 0x26c46a);
    addWall([0, 4, 0], [Math.PI / 2, 0, 0], 0xffe488);

    const shinyFloorGeo = new THREE.PlaneGeometry(6, 6);
    const shinyRawMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.98,
      roughness: 0.04,
    });
    const shinyFloor = new THREE.Mesh(shinyFloorGeo, shinyRawMat);
    shinyFloor.rotation.x = -Math.PI / 2;
    roomScene.add(shinyFloor);

    const probe = bakeBoxProbe(renderer, roomScene, {
      boxMin: [-3, 0, -3],
      boxMax: [3, 4, 3],
      probePos: [0, 2.0, 0],
      resolution: 128,
      hide: [shinyFloor],
    });
    roomScene.environment = probe.texture;
    renderer.render(roomScene, roomCam);
    const iblRawRgb = readRgb(renderer, W, H);

    const shinyBoxMat = shinyRawMat.clone();
    applyBoxProjectedIBL(shinyBoxMat, probe);
    shinyFloor.material = shinyBoxMat;
    nonFinite += countNonFiniteScene(renderer, roomScene, roomCam);
    renderer.render(roomScene, roomCam);
    const iblBoxRgb = readRgb(renderer, W, H);

    probe.dispose();
    shinyFloorGeo.dispose();
    shinyRawMat.dispose();
    shinyBoxMat.dispose();
    for (const g of roomGeos) g.dispose();
    for (const m of roomMats) m.dispose();

    const cycle = createDayNightCycle({ latitudeDeg: 38, dayOfYear: 172, moonPhaseOffset: 0.5 });
    const sNoon = cycle.at(12);
    const sGolden = cycle.at(19.0);
    const sNight = cycle.at(0.5);

    const dnScene = new THREE.Scene();
    const dnCam = new THREE.PerspectiveCamera(48, W / H, 0.1, 100);
    dnCam.position.set(0, 1.4, 4.5);
    dnCam.lookAt(0, 0.8, 0);
    dnCam.updateMatrixWorld();
    const dnLight = new THREE.DirectionalLight(0xffffff, 2);
    const dnHemi = new THREE.HemisphereLight(0x88aadd, 0x333333, 0.7);
    const dnSphereGeo = new THREE.SphereGeometry(0.85, 28, 20);
    const dnSphereMat = new THREE.MeshStandardMaterial({ color: 0xdad8d2, roughness: 0.65 });
    dnScene.add(dnLight, dnHemi, new THREE.Mesh(dnSphereGeo, dnSphereMat));

    const renderSample = (sample: ReturnType<typeof cycle.at>) => {
      dnScene.background = sample.skyHorizonColor.clone();
      dnLight.position.copy(sample.dominantDir).multiplyScalar(15);
      dnLight.color.copy(sample.dominantColor);
      dnLight.intensity = sample.dominantIntensity;
      dnHemi.color.copy(sample.skyZenithColor);
      dnHemi.groundColor.copy(sample.groundBounceColor);
      renderer.render(dnScene, dnCam);
      return readRgb(renderer, W, H);
    };
    const dnNoonRgb = renderSample(sNoon);
    const dnGoldenRgb = renderSample(sGolden);
    const dnNightRgb = renderSample(sNight);
    dnSphereGeo.dispose();
    dnSphereMat.dispose();
    dnLight.dispose();
    dnHemi.dispose();

    const stormScene = new THREE.Scene();
    stormScene.background = new THREE.Color(0x060910);
    const stormCam = new THREE.PerspectiveCamera(50, W / H, 0.2, 120);
    stormCam.position.set(0, 6, 18);
    stormCam.lookAt(0, 7, 0);
    stormCam.updateMatrixWorld();
    const stormGroundGeo = new THREE.PlaneGeometry(40, 40);
    const stormGroundMat = new THREE.MeshStandardMaterial({ color: 0x3a424e, roughness: 0.8 });
    const stormGround = new THREE.Mesh(stormGroundGeo, stormGroundMat);
    stormGround.rotation.x = -Math.PI / 2;
    stormScene.add(stormGround);

    const storm = createStormLightning(stormScene, {
      seed: 42,
      avgInterval: 2.0,
      strikeChance: 1.0,
      center: [0, 0, 0],
      radius: 3.5,
      cloudHeight: 16,
      groundY: 0,
      trunkWidth: 0.45,
      haloScale: 4.5,
    });
    const isMaxEquation =
      (storm.coreMesh.material as THREE.MeshBasicMaterial).blendEquation === THREE.MaxEquation &&
      (storm.haloMesh.material as THREE.MeshBasicMaterial).blendEquation === THREE.MaxEquation;

    const upcoming = storm.strikesInRange(0, 10);
    const first = upcoming[0]!;
    const tStrike = first.startTime + first.duration * 0.12;
    const tOff = Math.max(0, first.startTime - 0.15);
    const tOther = (upcoming[1]?.startTime ?? first.startTime + 2.5) + 0.05;

    storm.at(tOff);
    renderer.render(stormScene, stormCam);
    const stormOffRgb = readRgb(renderer, W, H);

    const frameA = storm.at(tStrike);
    nonFinite += countNonFiniteScene(renderer, stormScene, stormCam);
    renderer.render(stormScene, stormCam);
    const stormStrikeA = readRgb(renderer, W, H);

    storm.at(tOther);
    renderer.render(stormScene, stormCam);

    const frameB = storm.at(tStrike);
    renderer.render(stormScene, stormCam);
    const stormStrikeB = readRgb(renderer, W, H);

    storm.dispose();
    stormGroundGeo.dispose();
    stormGroundMat.dispose();

    const diag = drainDiag(renderer);
    return {
      w: W,
      h: H,
      nonFinite,
      patchedCount,
      csmCascades: csm.cascades,
      csmShadowOnRgb,
      csmShadowOffRgb,
      pcfOnRgb,
      pcfOffRgb,
      pcssValid: pcssValidation.valid,
      pcssIsBasic,
      pcssOnRgb,
      pcssOffRgb,
      spotRawRgb,
      spotIesRgb,
      goboT0A,
      goboT18,
      goboT0B,
      iblRawRgb,
      iblBoxRgb,
      dnPhases: [sNoon.phase, sGolden.phase, sNight.phase],
      dnNoonRgb,
      dnGoldenRgb,
      dnNightRgb,
      isMaxEquation,
      stormActiveA: frameA.active,
      stormActiveB: frameB.active,
      stormFlashA: frameA.flashIntensity,
      stormFlashB: frameB.flashIntensity,
      stormOffRgb,
      stormStrikeA,
      stormStrikeB,
      ...diag,
    };
  },

  renderSotaShowcase() {
    const pw = 480;
    const ph = 480;
    const hdr = 44;
    const rw = pw;
    const rh = ph - hdr;
    const outCanvas = document.createElement("canvas");
    outCanvas.width = pw * 3;
    outCanvas.height = ph * 2;
    const ctx = outCanvas.getContext("2d")!;
    ctx.fillStyle = "#0b0e14";
    ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);

    const glCanvas = makeCanvas(rw, rh);
    const renderer = createFilmRenderer(glCanvas, rw, rh, {
      pixelRatio: 1,
      checkShaderErrors: true,
    });
    renderer.debug.checkShaderErrors = true;
    resetDiag(renderer);

    const panelLumas: number[] = [];
    const drawPanel = (col: number, row: number, title: string, subtitle: string) => {
      const ox = col * pw;
      const oy = row * ph;
      ctx.drawImage(glCanvas, ox, oy + hdr, rw, rh);
      ctx.fillStyle = "#0d1119";
      ctx.fillRect(ox, oy, pw, hdr);
      ctx.strokeStyle = "rgba(255,255,255,0.16)";
      ctx.lineWidth = 2;
      ctx.strokeRect(ox + 1, oy + 1, pw - 2, ph - 2);
      ctx.fillStyle = "#f2f6fb";
      ctx.font = "bold 14px system-ui, sans-serif";
      ctx.fillText(title, ox + 12, oy + 19);
      ctx.fillStyle = "#94acc4";
      ctx.font = "11px system-ui, sans-serif";
      ctx.fillText(subtitle, ox + 12, oy + 35);

      const gl = renderer.getContext();
      const px = new Uint8Array(rw * rh * 4);
      gl.readPixels(0, 0, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) {
        sum += 0.2126 * px[i]! + 0.7152 * px[i + 1]! + 0.0722 * px[i + 2]!;
      }
      panelLumas.push(sum / (rw * rh));
    };

    {
      const scene = new THREE.Scene();
      const cam = new THREE.PerspectiveCamera(44, rw / rh, 0.1, 80);
      cam.position.set(0.2, 1.5, 5.2);
      cam.lookAt(0, 0.85, 0);
      cam.updateMatrixWorld();

      const sky = createPhysicalSkyDome({ preset: "golden-hour" });
      const env = createPhysicalSkyEnvironment(renderer, { preset: "golden-hour", size: 128 });
      scene.add(sky.mesh);
      scene.environment = env.texture;

      const sun = new THREE.DirectionalLight(0xffcf94, 3.2);
      sun.position.set(6, 2.2, -3);
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      scene.add(sun, new THREE.HemisphereLight(0x88a4c8, 0x3b2c20, 0.75));

      const flrGeo = new THREE.PlaneGeometry(24, 24);
      const flrMat = new THREE.MeshStandardMaterial({ color: 0x484d56, roughness: 0.32, metalness: 0.25 });
      const flr = new THREE.Mesh(flrGeo, flrMat);
      flr.rotation.x = -Math.PI / 2;
      flr.receiveShadow = true;
      scene.add(flr);

      const archGeo = new THREE.BoxGeometry(1.1, 1.8, 0.9);
      const archMat = new THREE.MeshStandardMaterial({ color: 0x4c5868, roughness: 0.55 });
      const archL = new THREE.Mesh(archGeo, archMat);
      archL.position.set(-1.35, 0.9, -0.4);
      archL.castShadow = true;
      archL.receiveShadow = true;
      const archR = new THREE.Mesh(archGeo, archMat);
      archR.position.set(1.25, 0.9, -0.6);
      archR.castShadow = true;
      archR.receiveShadow = true;
      scene.add(archL, archR);

      const lampGeo = new THREE.SphereGeometry(0.32, 24, 16);
      const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(12, 8.5, 4.2) });
      const lamp = new THREE.Mesh(lampGeo, lampMat);
      lamp.position.set(-0.35, 1.65, -0.8);
      scene.add(lamp);

      const pipe = createPostPipeline(renderer, scene, cam, {
        profile: "photoreal",
        agxLook: "needle",
        draft: true,
        multisampling: 0,
        physicalHalation: { intensity: 0.75, threshold: 1.8 },
        contactShadow: { intensity: 0.65, maxDistance: 1.1 },
        lensFlare: { intensity: 0.45, threshold: 2.0 },
        anamorphicStreak: { intensity: 0.55, threshold: 2.0 },
      });
      pipe.setContactShadowSun(sun);
      pipe.render(cam, { time: 1.2 });
      drawPanel(0, 0, "1. Cinema Optics Pipeline", "AgX Needle + PhysicalHalation + ContactShadow + LensFlare + Streak");
      pipe.dispose();
      sky.dispose();
      env.dispose();
      flrGeo.dispose();
      flrMat.dispose();
      archGeo.dispose();
      archMat.dispose();
      lampGeo.dispose();
      lampMat.dispose();
      sun.dispose();
    }

    {
      const scene = new THREE.Scene();
      const cam = new THREE.PerspectiveCamera(48, rw / rh, 0.1, 200);
      cam.position.set(0, 3.4, 11);
      cam.lookAt(0, 0.8, -14);
      cam.updateMatrixWorld();

      const sky = createPhysicalSkyDome({ preset: "daylight" });
      scene.add(sky.mesh);

      const ocean = createFftOcean(renderer, {
        quality: "draft",
        size: 90,
        segments: 96,
        windSpeed: 10.5,
        choppiness: 1.3,
        jerlovType: "II",
        sunDir: [-0.4, 0.55, -0.72],
        sunIntensity: 3.4,
      });
      ocean.update(2.4);
      scene.add(ocean.mesh);

      const rays = createUnderwaterGodRays({
        width: 14,
        height: 6,
        depth: 10,
        waterSurfaceY: 1.4,
        sunDir: [-0.35, 0.8, -0.45],
        color: 0x5be3f5,
        intensity: 1.15,
      });
      rays.mesh.position.set(0, 1.4, -4.5);
      rays.update(2.4);
      scene.add(rays.mesh);

      const pipe = createPostPipeline(renderer, scene, cam, {
        profile: "photoreal",
        draft: true,
        ao: false,
        multisampling: 0,
      });
      pipe.render(cam, { time: 2.4 });
      drawPanel(1, 0, "2. FFT Ocean + Underwater Rays + Sky", "WebGL2 GPU IFFT Ocean (Jerlov II) + GodRays + PhysicalSkyDome");
      pipe.dispose();
      ocean.dispose();
      rays.dispose();
      sky.dispose();
    }

    {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x090d16);
      const cam = new THREE.PerspectiveCamera(46, rw / rh, 0.1, 120);
      cam.position.set(0, 3.6, 13.5);
      cam.lookAt(0, 3.2, 0);
      cam.updateMatrixWorld();

      const groundGeo = new THREE.PlaneGeometry(40, 40);
      const groundMat = new THREE.MeshStandardMaterial({ color: 0x252c36, roughness: 0.7 });
      const ground = new THREE.Mesh(groundGeo, groundMat);
      ground.rotation.x = -Math.PI / 2;
      scene.add(ground, new THREE.AmbientLight(0x283448, 0.55));

      const fire = createVolumetricFire({ width: 2.8, height: 4.8, depth: 2.8, intensity: 2.6, steps: 24 });
      fire.mesh.position.set(-2.6, 2.4, 0.5);
      fire.update(1.7);
      scene.add(fire.mesh);

      const explosion = createVolumetricExplosion({
        origin: [2.2, 2.5, -0.8],
        triggerAt: 0,
        duration: 2.2,
        radius: 3.1,
        intensity: 3.0,
        emberCount: 90,
        steps: 22,
      });
      explosion.at(0.45);
      scene.add(explosion.group);

      const storm = createStormLightning(scene, {
        seed: 77,
        avgInterval: 2.0,
        strikeChance: 1.0,
        center: [-0.4, 0, -6],
        radius: 1.8,
        cloudHeight: 15,
        trunkWidth: 0.14,
        haloScale: 2.8,
      });
      const hit = storm.strikesInRange(0, 6)[0]!;
      storm.at(hit.startTime + hit.duration * 0.1);

      const pipe = createPostPipeline(renderer, scene, cam, {
        profile: "photoreal",
        draft: true,
        ao: false,
        multisampling: 0,
        bloom: { intensity: 0.55, luminanceThreshold: 1.1, luminanceSmoothing: 0.25, mipmapBlur: true },
        physicalHalation: { intensity: 0.4, threshold: 1.4 },
      });
      pipe.render(cam, { time: 1.7 });
      drawPanel(2, 0, "3. Volumetric Fire + Explosion + Storm", "Blackbody Fire + Explosion Plume + MaxEquation StormLightning");
      pipe.dispose();
      fire.dispose();
      explosion.dispose();
      storm.dispose();
      groundGeo.dispose();
      groundMat.dispose();
    }

    {
      const scene = new THREE.Scene();
      const cam = new THREE.PerspectiveCamera(42, rw / rh, 0.1, 40);
      cam.position.set(0, 1.55, 4.4);
      cam.lookAt(0, 0.85, 0);
      cam.updateMatrixWorld();

      const roomGeos: THREE.BufferGeometry[] = [];
      const roomMats: THREE.Material[] = [];
      const putWall = (p: [number, number, number], r: [number, number, number], c: number) => {
        const g = new THREE.PlaneGeometry(8, 5);
        const m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 });
        const mesh = new THREE.Mesh(g, m);
        mesh.position.set(...p);
        mesh.rotation.set(...r);
        scene.add(mesh);
        roomGeos.push(g);
        roomMats.push(m);
      };
      putWall([-4, 2.5, 0], [0, Math.PI / 2, 0], 0xb8523e);
      putWall([4, 2.5, 0], [0, -Math.PI / 2, 0], 0x3a6fb8);
      putWall([0, 2.5, -3.5], [0, 0, 0], 0x3b414c);

      const key = new THREE.DirectionalLight(0xfff4e0, 2.8);
      key.position.set(3, 5, 4);
      scene.add(key, new THREE.HemisphereLight(0xd4e2f5, 0x3b3228, 0.9));

      const heightTex = makeHeightBrickTexture(128);
      const brickColorTex = makeBrickColorTexture(128);
      const pedGeo = new THREE.BoxGeometry(3.8, 0.55, 2.2);
      const pedMat = createCalibratedMaterial("Brick", { map: brickColorTex, roughness: 0.85 });
      applyParallaxOcclusion(pedMat, heightTex, { scale: 0.055, selfShadow: true });
      applySurfaceWeathering(pedMat, {
        wetBand: { height: 0.28, fadeHeight: 0.45, darken: 0.55, porosity: 0.75 },
        snow: { strength: 0.25, slopeMin: 0.65 },
      });
      const ped = new THREE.Mesh(pedGeo, pedMat);
      ped.position.set(0, 0.275, 0);
      scene.add(ped);

      const flrGeo = new THREE.PlaneGeometry(10, 10);
      const flrMat = new THREE.MeshStandardMaterial({ color: 0xd0d4dc, metalness: 0.85, roughness: 0.08 });
      const flr = new THREE.Mesh(flrGeo, flrMat);
      flr.rotation.x = -Math.PI / 2;
      scene.add(flr);

      const sphGeo = new THREE.SphereGeometry(0.46, 32, 24);
      const mBrass = createCalibratedMaterial("Brass", { roughness: 0.18 });
      const mAlu = createCalibratedMaterial("Aluminum (Anodized Blue)", { roughness: 0.22 });
      const mAmber = createCalibratedMaterial("Amber", { roughness: 0.12 });
      const s1 = new THREE.Mesh(sphGeo, mBrass);
      s1.position.set(-1.15, 1.01, 0.1);
      const s2 = new THREE.Mesh(sphGeo, mAlu);
      s2.position.set(0, 1.01, 0.1);
      const s3 = new THREE.Mesh(sphGeo, mAmber);
      s3.position.set(1.15, 1.01, 0.1);
      scene.add(s1, s2, s3);

      const probe = bakeBoxProbe(renderer, scene, {
        boxMin: [-4, 0, -3.5],
        boxMax: [4, 5, 4.5],
        probePos: [0, 1.8, 0],
        resolution: 128,
        hide: [flr, s1, s2, s3],
      });
      scene.environment = probe.texture;
      applyBoxProjectedIBL(flrMat, probe);
      applyBoxProjectedIBL(mBrass, probe);

      const pipe = createPostPipeline(renderer, scene, cam, {
        profile: "photoreal",
        draft: true,
        multisampling: 0,
      });
      pipe.render(cam, { time: 0.5 });
      drawPanel(0, 1, "4. Calibrated PBR + BoxIBL + POM", "Physically-Based Brass/Alu/Amber + Parallax Brick + Weathering");
      pipe.dispose();
      probe.dispose();
      heightTex.dispose();
      brickColorTex.dispose();
      pedGeo.dispose();
      pedMat.dispose();
      flrGeo.dispose();
      flrMat.dispose();
      sphGeo.dispose();
      mBrass.dispose();
      mAlu.dispose();
      mAmber.dispose();
      key.dispose();
      for (const g of roomGeos) g.dispose();
      for (const m of roomMats) m.dispose();
    }

    {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x161b24);
      const cam = new THREE.PerspectiveCamera(36, rw / rh, 0.1, 30);
      cam.position.set(0, 0.2, 3.1);
      cam.lookAt(0, 0.1, 0);
      cam.updateMatrixWorld();

      const env = createPhysicalSkyEnvironment(renderer, { preset: "golden-hour", size: 128 });
      scene.environment = env.texture;
      const key = new THREE.DirectionalLight(0xffe9d2, 2.8);
      key.position.set(2.4, 2.2, 2.6);
      const rim = new THREE.DirectionalLight(0x8bc2ff, 2.2);
      rim.position.set(-2.0, 1.6, -2.5);
      scene.add(key, rim, new THREE.HemisphereLight(0x9ab4d4, 0x3b2a22, 0.7));

      const headGeo = new THREE.SphereGeometry(0.62, 40, 28);
      const headMat = new THREE.MeshPhysicalMaterial({ color: 0xe4a585, roughness: 0.48 });
      const head = new THREE.Mesh(headGeo, headMat);
      head.position.set(0, 0.32, 0);
      const skinH = applyRealisticSkin(headMat);
      scene.add(head);

      const irisTex = makeIrisTexture(128);
      const eyeGeo = new THREE.SphereGeometry(0.135, 24, 18);
      const eyeMat = new THREE.MeshStandardMaterial({ map: irisTex, roughness: 0.08 });
      const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
      eyeL.position.set(-0.22, 0.36, 0.54);
      eyeL.rotation.y = -Math.PI / 2;
      const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
      eyeR.position.set(0.22, 0.36, 0.54);
      eyeR.rotation.y = -Math.PI / 2;
      const eyeH = applyRealisticEyes(eyeMat, { irisRadius: 0.22 });
      eyeH.setPupilDilation(0.42);
      scene.add(eyeL, eyeR);

      const hairGeo = new THREE.SphereGeometry(0.66, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.42);
      const hairMat = new THREE.MeshStandardMaterial({ color: 0x3c2518, roughness: 0.42, side: THREE.DoubleSide });
      const hair = new THREE.Mesh(hairGeo, hairMat);
      hair.position.set(0, 0.36, -0.02);
      hair.rotation.x = -0.22;
      const hairH = applyRealisticHair(hairMat, { backlitStrength: 0.65, primarySpecular: 0.35 });
      scene.add(hair);

      const torsoGeo = new THREE.CylinderGeometry(0.56, 0.72, 0.95, 32);
      const torsoMat = new THREE.MeshPhysicalMaterial({ color: 0x2f4b6e, roughness: 0.78 });
      const torso = new THREE.Mesh(torsoGeo, torsoMat);
      torso.position.set(0, -0.62, -0.02);
      const fabH = applyFabricWeave(torsoMat, { kind: "twill", repeat: 24, normalScale: 0.65, sheen: 0.55 });
      scene.add(torso);

      const pipe = createPostPipeline(renderer, scene, cam, {
        profile: "photoreal",
        draft: true,
        multisampling: 0,
        skinSSS: { strength: 0.65, width: 0.024, depthFalloff: 0.16, fovDeg: 36 },
      });
      pipe.render(cam, { time: 0.5 });
      drawPanel(1, 1, "5. Digital Human Shaders + Fabric", "Penner Skin + IOR 1.376 Eyes + Marschner Hair + Twill Weave + SSS");
      pipe.dispose();
      skinH.dispose();
      eyeH.dispose();
      hairH.dispose();
      fabH.dispose();
      env.dispose();
      irisTex.dispose();
      headGeo.dispose();
      headMat.dispose();
      eyeGeo.dispose();
      eyeMat.dispose();
      hairGeo.dispose();
      hairMat.dispose();
      torsoGeo.dispose();
      torsoMat.dispose();
      key.dispose();
      rim.dispose();
    }

    {
      const scene = new THREE.Scene();
      const cam = new THREE.PerspectiveCamera(48, rw / rh, 0.1, 120);
      cam.position.set(0, 1.35, 5.2);
      cam.lookAt(0, 0.55, -5);
      cam.updateMatrixWorld();

      const dn = createDayNightCycle({ latitudeDeg: 40, dayOfYear: 180 }).at(18.8);
      const sky = createPhysicalSkyDome({
        preset: "golden-hour",
        sunDir: [dn.sunDir.x, Math.max(0.08, dn.sunDir.y), -Math.abs(dn.sunDir.z) - 0.3],
      });
      scene.add(sky.mesh);

      const sun = new THREE.DirectionalLight(dn.sunColor, Math.max(2.2, dn.sunIntensity));
      sun.position.set(6, 3.2, -10);
      scene.add(sun, new THREE.HemisphereLight(dn.skyZenithColor, dn.groundBounceColor, 0.9));

      const gndGeo = new THREE.PlaneGeometry(40, 40);
      const gndMat = new THREE.MeshStandardMaterial({ color: 0x2c3c22, roughness: 0.9 });
      const gnd = new THREE.Mesh(gndGeo, gndMat);
      gnd.rotation.x = -Math.PI / 2;
      scene.add(gnd);

      const grass = createGrassField({
        nearCount: 2400,
        farCount: 1600,
        nearRadius: 6,
        farRadius: 14,
        bladeHeight: 0.65,
        windStrength: 0.45,
        sunDir: sun.position.clone().normalize(),
        sunColor: dn.sunColor,
      });
      grass.setTramplers([{ position: [0, 0, 1.4], radius: 0.9 }]);
      grass.update(1.8);
      scene.add(grass.group);

      const pipe = createPostPipeline(renderer, scene, cam, {
        profile: "photoreal",
        draft: true,
        ao: false,
        multisampling: 0,
        rainGlass: { intensity: 0.72, scale: 6, speed: 0.5, blur: 0.25, refraction: 0.025 },
        volumetricFog: {
          intensity: 0.55,
          density: 0.032,
          heightFalloff: 0.2,
          fogColor: [dn.fogColor.r, dn.fogColor.g, dn.fogColor.b],
          sunColor: [1.0, 0.82, 0.58],
        },
      });
      pipe.setContactShadowSun(sun);
      pipe.render(cam, { time: 1.8 });
      drawPanel(2, 1, "6. GrassField + RainGlass + DayNight", "Instanced Wind Grass + Golden-Hour Ephemeris + RainGlass + VolFog");
      pipe.dispose();
      grass.dispose();
      sky.dispose();
      gndGeo.dispose();
      gndMat.dispose();
      sun.dispose();
    }

    const diag = drainDiag(renderer);
    renderer.dispose();
    return {
      pngDataUrl: outCanvas.toDataURL("image/png"),
      width: outCanvas.width,
      height: outCanvas.height,
      panelLumas,
      ...diag,
    };
  },
});
