import * as THREE from "three";

import { applyHexTiling } from "../../src/assets";
import { createLookdevBalls, createPhysicalSkyEnvironment } from "../../src/lights";
import {
  createFilmRenderer,
  createPostPipeline,
  type LookdevDebugMode,
  OpticalFinishEffect,
} from "../../src/post";
import {
  applyFoliageWind,
  applyHeightFog,
  applyProceduralRelief,
  applyStochasticTiling,
  applySubsurfaceTranslucency,
  applySurfaceWeathering,
  applyWaterCaustics,
  createShaderMaterial,
  GLSL_CHUNK_IDS,
  type ProceduralReliefMode,
} from "../../src/shaders";
import {
  createCelestialDisc,
  createPhysicalSkyDome,
  createVolumetricCloudDome,
} from "../../src/sky";
import {
  createAnalyticWater,
  createCausticsPlane,
  createFlame,
  createWetGround,
} from "../../src/surfaces";

const W = 256;
const H = 160;

const capturedErrors: string[] = [];
const capturedWarns: string[] = [];
const origConsoleError = console.error.bind(console);
const origConsoleWarn = console.warn.bind(console);

console.error = (...args: unknown[]) => {
  capturedErrors.push(args.map((a) => String(a)).join(" "));
  origConsoleError(...args);
};

console.warn = (...args: unknown[]) => {
  capturedWarns.push(args.map((a) => String(a)).join(" "));
  origConsoleWarn(...args);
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

function resetDiagnostics(renderer: THREE.WebGLRenderer): void {
  capturedErrors.length = 0;
  capturedWarns.length = 0;
  const gl = renderer.getContext();
  let guard = 0;
  while (gl.getError() !== gl.NO_ERROR && guard < 32) guard++;
}

function drainDiagnostics(renderer: THREE.WebGLRenderer) {
  const gl = renderer.getContext();
  const glErrors: number[] = [];
  let e = gl.getError();
  while (e !== gl.NO_ERROR && glErrors.length < 32) {
    glErrors.push(e);
    e = gl.getError();
  }
  const consoleErrors = capturedErrors.splice(0, capturedErrors.length);
  const consoleWarns = capturedWarns.splice(0, capturedWarns.length);
  return { glErrors, consoleErrors, consoleWarns };
}

function readRgb(renderer: THREE.WebGLRenderer, w: number, h: number): string {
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
  const prevTarget = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  renderer.clear();
  renderer.render(scene, cam);
  let bad = 0;
  if (hasFloat) {
    const buf = new Float32Array(w * h * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
    for (let i = 0; i < buf.length; i++) {
      if (!Number.isFinite(buf[i]!)) bad++;
    }
  } else {
    const buf = new Uint16Array(w * h * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
    for (let i = 0; i < buf.length; i++) {
      if (!Number.isFinite(THREE.DataUtils.fromHalfFloat(buf[i]!))) bad++;
    }
  }
  renderer.setRenderTarget(prevTarget);
  rt.dispose();
  return bad;
}

function countNonFiniteBuffer(
  renderer: THREE.WebGLRenderer,
  rt: THREE.WebGLRenderTarget,
): number {
  if (rt.samples > 0) return 0;
  const w = rt.width;
  const h = rt.height;
  const isHalf = rt.texture.type === THREE.HalfFloatType;
  const isFloat = rt.texture.type === THREE.FloatType;
  if (!isHalf && !isFloat) return 0;
  let bad = 0;
  if (isFloat) {
    const buf = new Float32Array(w * h * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
    for (let i = 0; i < buf.length; i++) {
      if (!Number.isFinite(buf[i]!)) bad++;
    }
  } else {
    const buf = new Uint16Array(w * h * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
    for (let i = 0; i < buf.length; i++) {
      if (!Number.isFinite(THREE.DataUtils.fromHalfFloat(buf[i]!))) bad++;
    }
  }
  return bad;
}

function buildPatternTextures(repeat = 6): {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  dispose: () => void;
} {
  const size = 64;
  const colorData = new Uint8Array(size * size * 4);
  const normalData = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const u = x / size;
      const v = y / size;
      const mortar = x < 3 || y < 3 || (y > 30 && y < 34) || (y >= 34 && Math.abs(x - 32) < 2);
      const stripe = Math.sin(u * Math.PI * 2) * 0.5 + 0.5;
      const blotch = ((x - 42) ** 2 + (y - 18) ** 2) < 64 ? 1 : 0;
      const r = mortar ? 62 : Math.min(255, Math.round(145 + stripe * 70 + blotch * 35));
      const g = mortar ? 58 : Math.min(255, Math.round(92 + v * 50 - blotch * 30));
      const b = mortar ? 52 : Math.min(255, Math.round(64 + (1 - stripe) * 45));
      colorData[idx] = r;
      colorData[idx + 1] = g;
      colorData[idx + 2] = b;
      colorData[idx + 3] = 255;

      const nx = Math.cos(u * Math.PI * 4) * (mortar ? 0.55 : 0.28);
      const ny = Math.sin(v * Math.PI * 4) * (mortar ? 0.55 : 0.28);
      const nz = Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny));
      normalData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[idx + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(colorData, size, size, THREE.RGBAFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeat, repeat);
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;

  const normalMap = new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat);
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(repeat, repeat);
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.needsUpdate = true;

  return {
    map,
    normalMap,
    dispose() {
      map.dispose();
      normalMap.dispose();
    },
  };
}

function buildRoughnessTexture(): THREE.DataTexture {
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const g = Math.round((0.15 + 0.75 * (x / size)) * 255);
      data[idx] = g;
      data[idx + 1] = g;
      data[idx + 2] = g;
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeBasicLights(scene: THREE.Scene) {
  const key = new THREE.DirectionalLight(0xfff4e0, 2.5);
  key.position.set(4, 6, 5);
  const hemi = new THREE.HemisphereLight(0xc8dcf5, 0x3b332b, 0.7);
  scene.add(key, hemi);
  return { key, hemi };
}

Object.assign(window, {
  verifyTiling() {
    const renderer = sharedRenderer;
    renderer.setSize(W, H, false);
    resetDiagnostics(renderer);

    const tex = buildPatternTextures(6);
    const geo = new THREE.PlaneGeometry(8, 8);
    const cam = new THREE.PerspectiveCamera(45, W / H, 0.1, 40);
    cam.position.set(0, 4.2, 5.4);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();

    const renderMode = (mode: "raw" | "hex" | "stochastic") => {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x161a20);
      makeBasicLights(scene);
      const mat = new THREE.MeshStandardMaterial({
        map: tex.map,
        normalMap: tex.normalMap,
        roughness: 0.65,
        metalness: 0.05,
      });
      if (mode === "hex") applyHexTiling(mat);
      if (mode === "stochastic") applyStochasticTiling(mat, { scale: 1.4, rotationStrength: 1.0 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      scene.add(mesh);
      renderer.render(scene, cam);
      const rgb = readRgb(renderer, W, H);
      const nonFinite = countNonFiniteScene(renderer, scene, cam);
      mat.dispose();
      scene.clear();
      return { rgb, nonFinite };
    };

    const raw = renderMode("raw");
    const hex = renderMode("hex");
    const stochastic = renderMode("stochastic");
    const diag = drainDiagnostics(renderer);
    geo.dispose();
    tex.dispose();

    return {
      w: W,
      h: H,
      checkShaderErrors: renderer.debug.checkShaderErrors,
      rawRgb: raw.rgb,
      hexRgb: hex.rgb,
      stochRgb: stochastic.rgb,
      nonFinite: raw.nonFinite + hex.nonFinite + stochastic.nonFinite,
      ...diag,
    };
  },

  verifyWeatheringAndRelief() {
    const renderer = sharedRenderer;
    renderer.setSize(W, H, false);
    resetDiagnostics(renderer);

    const cam = new THREE.PerspectiveCamera(42, W / H, 0.1, 40);
    cam.position.set(0, 3.1, 3.8);
    cam.lookAt(0, 0.95, 0);
    cam.updateMatrixWorld();

    const boxGeo = new THREE.BoxGeometry(2.2, 2.0, 1.4);
    const renderBox = (weathered: boolean) => {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x101318);
      const key = new THREE.DirectionalLight(0xffffff, 2.4);
      key.position.set(2.5, 6.0, 4.0);
      const hemi = new THREE.HemisphereLight(0xd8e4f0, 0x403830, 0.9);
      scene.add(key, hemi);
      const mat = new THREE.MeshStandardMaterial({
        color: 0xc8c0b4,
        roughness: 0.72,
        metalness: 0.02,
      });
      if (weathered) {
        applySurfaceWeathering(mat, {
          topCoat: {
            color: "#3aa632",
            strength: 0.95,
            slopeMin: 0.5,
            slopeMax: 0.85,
            scale: 1.6,
            roughness: 0.9,
          },
          wetBand: {
            height: 0.85,
            fadeHeight: 0.2,
            darken: 0.68,
            roughness: 0.12,
            noiseHeight: 0.04,
            scale: 1.8,
          },
          grime: { strength: 0.22, scale: 1.2, color: "#2b241d", roughnessSpread: 0.12 },
        });
      }
      const mesh = new THREE.Mesh(boxGeo, mat);
      mesh.position.set(0, 1.0, 0);
      scene.add(mesh);
      renderer.render(scene, cam);
      const rgb = readRgb(renderer, W, H);
      const nonFinite = countNonFiniteScene(renderer, scene, cam);
      mat.dispose();
      scene.clear();
      return { rgb, nonFinite };
    };

    const baseBox = renderBox(false);
    const weatheredBox = renderBox(true);

    const sphereGeo = new THREE.SphereGeometry(1.05, 32, 24);
    const reliefCam = new THREE.PerspectiveCamera(40, W / H, 0.1, 30);
    reliefCam.position.set(0, 0.2, 3.1);
    reliefCam.lookAt(0, 0, 0);
    reliefCam.updateMatrixWorld();

    const renderRelief = (mode: ProceduralReliefMode | "flat") => {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0c0e12);
      const key = new THREE.DirectionalLight(0xfff4e4, 2.8);
      key.position.set(4.5, 1.8, 1.6);
      const hemi = new THREE.HemisphereLight(0x9ab0cc, 0x26221e, 0.35);
      scene.add(key, hemi);
      const mat = new THREE.MeshStandardMaterial({
        color: 0xc4beb4,
        roughness: 0.45,
        metalness: 0.1,
      });
      if (mode !== "flat") {
        applyProceduralRelief(mat, {
          mode,
          scale: mode === "cracks" ? 4.0 : 12.0,
          strength: 0.45,
          roughnessJitter: 0.14,
        });
      }
      scene.add(new THREE.Mesh(sphereGeo, mat));
      renderer.render(scene, reliefCam);
      const rgb = readRgb(renderer, W, H);
      const nonFinite = countNonFiniteScene(renderer, scene, reliefCam);
      mat.dispose();
      scene.clear();
      return { rgb, nonFinite };
    };

    const flatRelief = renderRelief("flat");
    const modes: ProceduralReliefMode[] = ["grain", "plaster", "brushed", "stone", "cracks"];
    const reliefRgbs: Record<string, string> = {};
    let nonFinite = baseBox.nonFinite + weatheredBox.nonFinite + flatRelief.nonFinite;
    for (const m of modes) {
      const res = renderRelief(m);
      reliefRgbs[m] = res.rgb;
      nonFinite += res.nonFinite;
    }

    const diag = drainDiagnostics(renderer);
    boxGeo.dispose();
    sphereGeo.dispose();

    return {
      w: W,
      h: H,
      baseBoxRgb: baseBox.rgb,
      weatheredBoxRgb: weatheredBox.rgb,
      flatReliefRgb: flatRelief.rgb,
      reliefRgbs,
      nonFinite,
      ...diag,
    };
  },

  verifyHeightFog() {
    const renderer = sharedRenderer;
    renderer.setSize(W, H, false);
    resetDiagnostics(renderer);

    const cam = new THREE.PerspectiveCamera(45, W / H, 0.1, 80);
    cam.position.set(0, 4.2, 4);
    cam.lookAt(0, 3.8, -18);
    cam.updateMatrixWorld();

    const geo = new THREE.BoxGeometry(5, 5, 1);
    const renderFog = (withFog: boolean) => {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0a0d12);
      makeBasicLights(scene);
      const makeMat = () => {
        const mat = new THREE.MeshStandardMaterial({ color: 0x26282e, roughness: 0.8 });
        if (withFog) {
          applyHeightFog(mat, {
            baseY: 0,
            density: 0.2,
            heightFalloff: 0.55,
            color: "#b8d6f5",
            maxOpacity: 0.95,
            sunDir: [0.75, 0.35, 0.55],
            sunColor: "#ffe2b0",
            sunScatter: 0.35,
          });
        }
        return mat;
      };
      const lowMat = makeMat();
      const lowMesh = new THREE.Mesh(geo, lowMat);
      lowMesh.position.set(-3.2, 0.4, -18);
      const highMat = makeMat();
      const highMesh = new THREE.Mesh(geo, highMat);
      highMesh.position.set(3.2, 7.6, -18);
      scene.add(lowMesh, highMesh);
      renderer.render(scene, cam);
      const rgb = readRgb(renderer, W, H);
      const nonFinite = countNonFiniteScene(renderer, scene, cam);
      lowMat.dispose();
      highMat.dispose();
      scene.clear();
      return { rgb, nonFinite };
    };

    const base = renderFog(false);
    const fogged = renderFog(true);

    const sunScene = new THREE.Scene();
    sunScene.background = new THREE.Color(0x0a0d12);
    makeBasicLights(sunScene);
    const sunMat = new THREE.MeshStandardMaterial({ color: 0x26282e, roughness: 0.8 });
    applyHeightFog(sunMat, {
      baseY: 0,
      density: 0.2,
      heightFalloff: 0.55,
      color: "#b8d6f5",
      maxOpacity: 0.95,
      sunDir: [0, 0.05, -1],
      sunColor: "#ffe2b0",
      sunScatter: 0.45,
      anisotropy: 0.92,
    });
    const sunMesh = new THREE.Mesh(geo, sunMat);
    sunMesh.position.set(0, 1.2, -18);
    sunScene.add(sunMesh);
    renderer.render(sunScene, cam);
    const sunFacingRgb = readRgb(renderer, W, H);
    const sunNonFinite = countNonFiniteScene(renderer, sunScene, cam);
    sunMat.dispose();
    sunScene.clear();

    const diag = drainDiagnostics(renderer);
    geo.dispose();

    return {
      w: W,
      h: H,
      baseRgb: base.rgb,
      foggedRgb: fogged.rgb,
      sunFacingRgb,
      nonFinite: base.nonFinite + fogged.nonFinite + sunNonFinite,
      ...diag,
    };
  },

  verifySss() {
    const renderer = sharedRenderer;
    renderer.setSize(W, H, false);
    resetDiagnostics(renderer);

    const cam = new THREE.PerspectiveCamera(40, W / H, 0.1, 30);
    cam.position.set(0, 1.0, 3.2);
    cam.lookAt(0, 1.0, 0);
    cam.updateMatrixWorld();

    const geo = new THREE.PlaneGeometry(1.8, 1.8);
    const renderSss = (preset: "none" | "foliage" | "skin") => {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x05070a);
      const backSun = new THREE.DirectionalLight(0xfff4df, 4.2);
      backSun.position.set(0, 1.0, -5);
      const hemi = new THREE.HemisphereLight(0x182028, 0x0c0c10, 0.15);
      scene.add(backSun, hemi);
      const mat = new THREE.MeshStandardMaterial({
        color: preset === "skin" ? 0xd4a48a : 0x5c9638,
        roughness: 0.65,
        metalness: 0,
      });
      if (preset !== "none") {
        applySubsurfaceTranslucency(mat, { preset });
      }
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, 1.0, 0);
      scene.add(mesh);
      renderer.render(scene, cam);
      const rgb = readRgb(renderer, W, H);
      const nonFinite = countNonFiniteScene(renderer, scene, cam);
      mat.dispose();
      scene.clear();
      return { rgb, nonFinite };
    };

    const none = renderSss("none");
    const foliage = renderSss("foliage");
    const skin = renderSss("skin");

    const renderPracticalSss = (withSss: boolean) => {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x05070a);
      const pt = new THREE.PointLight(0xffdca8, 22, 12, 1.5);
      pt.position.set(-0.5, 1.0, -2.2);
      const spot = new THREE.SpotLight(0xffe6ba, 26, 14, Math.PI / 4, 0.5, 1.5);
      spot.position.set(0.6, 1.2, -2.6);
      spot.target.position.set(0, 1.0, 0);
      scene.add(pt, spot, spot.target);
      const mat = new THREE.MeshStandardMaterial({
        color: 0x4c8830,
        roughness: 0.65,
        metalness: 0,
      });
      if (withSss) applySubsurfaceTranslucency(mat, { preset: "foliage" });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, 1.0, 0);
      scene.add(mesh);
      renderer.render(scene, cam);
      const rgb = readRgb(renderer, W, H);
      const nonFinite = countNonFiniteScene(renderer, scene, cam);
      mat.dispose();
      scene.clear();
      return { rgb, nonFinite };
    };

    const practicalBase = renderPracticalSss(false);
    const practicalSss = renderPracticalSss(true);
    const diag = drainDiagnostics(renderer);
    geo.dispose();

    return {
      w: W,
      h: H,
      noneRgb: none.rgb,
      foliageRgb: foliage.rgb,
      skinRgb: skin.rgb,
      practicalBaseRgb: practicalBase.rgb,
      practicalSssRgb: practicalSss.rgb,
      nonFinite:
        none.nonFinite +
        foliage.nonFinite +
        skin.nonFinite +
        practicalBase.nonFinite +
        practicalSss.nonFinite,
      ...diag,
    };
  },

  verifyFoliageWind() {
    const renderer = sharedRenderer;
    renderer.setSize(W, H, false);
    resetDiagnostics(renderer);

    const cam = new THREE.PerspectiveCamera(45, W / H, 0.1, 30);
    cam.position.set(0, 1.3, 4.6);
    cam.lookAt(0, 1.1, 0);
    cam.updateMatrixWorld();

    const geo = new THREE.BoxGeometry(0.22, 2.0, 0.08, 1, 12, 1);
    geo.translate(0, 1.0, 0);

    const runMode = (mode: "wind" | "underwater") => {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0b1016);
      makeBasicLights(scene);
      const mat = new THREE.MeshStandardMaterial({
        color: mode === "wind" ? 0x4ca644 : 0x2a8e7c,
        roughness: 0.6,
      });
      const handle = applyFoliageWind(mat, {
        mode,
        strength: 0.72,
        speed: 1.4,
        heightScale: 1.9,
        anchorY: 0,
        windDir: [1, 0.2],
        gustiness: 0.9,
        period: 4.0,
      });
      const inst = new THREE.InstancedMesh(geo, mat, 6);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < 6; i++) {
        dummy.position.set((i - 2.5) * 0.55, 0, (i % 2 === 0 ? -0.3 : 0.3));
        dummy.rotation.y = i * 0.35;
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      scene.add(inst);

      handle.update(0);
      renderer.render(scene, cam);
      const rgbT0A = readRgb(renderer, W, H);

      handle.update(1.2);
      renderer.render(scene, cam);
      const rgbT12 = readRgb(renderer, W, H);

      handle.update(1.5);
      renderer.render(scene, cam);
      const rgbT15A = readRgb(renderer, W, H);

      handle.update(9.0);
      renderer.render(scene, cam);
      const rgbT90 = readRgb(renderer, W, H);

      handle.update(1.5);
      renderer.render(scene, cam);
      const rgbT15B = readRgb(renderer, W, H);

      handle.update(0);
      renderer.render(scene, cam);
      const rgbT0B = readRgb(renderer, W, H);

      const nonFinite = countNonFiniteScene(renderer, scene, cam);
      mat.dispose();
      scene.clear();
      return { rgbT0A, rgbT12, rgbT15A, rgbT90, rgbT15B, rgbT0B, nonFinite };
    };

    const wind = runMode("wind");
    const underwater = runMode("underwater");
    const diag = drainDiagnostics(renderer);
    geo.dispose();

    return {
      w: W,
      h: H,
      wind,
      underwater,
      nonFinite: wind.nonFinite + underwater.nonFinite,
      ...diag,
    };
  },

  verifyCausticsFlameWetGround() {
    const renderer = sharedRenderer;
    renderer.setSize(W, H, false);
    resetDiagnostics(renderer);

    const cam = new THREE.PerspectiveCamera(45, W / H, 0.1, 40);
    cam.position.set(0, 3.0, 5.2);
    cam.lookAt(0, -0.5, 0);
    cam.updateMatrixWorld();

    const floorGeo = new THREE.PlaneGeometry(8, 8);
    const caustMat = new THREE.MeshStandardMaterial({ color: 0x263844, roughness: 0.75 });
    const caustHandle = applyWaterCaustics(caustMat, {
      surfaceY: 0.0,
      maxDepth: 6.0,
      scale: 1.8,
      speed: 1.5,
      intensity: 1.6,
    });
    const caustScene = new THREE.Scene();
    caustScene.background = new THREE.Color(0x061018);
    makeBasicLights(caustScene);
    const floorMesh = new THREE.Mesh(floorGeo, caustMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -1.1;
    caustScene.add(floorMesh);

    const caustPlane = createCausticsPlane({ size: 6, y: -1.05, intensity: 1.1, scale: 6 });
    caustScene.add(caustPlane.mesh);

    caustHandle.update(1.5);
    caustPlane.update(1.5);
    renderer.render(caustScene, cam);
    const caustA = readRgb(renderer, W, H);

    caustHandle.update(9.0);
    caustPlane.update(9.0);
    renderer.render(caustScene, cam);
    const caustMid = readRgb(renderer, W, H);

    caustHandle.update(1.5);
    caustPlane.update(1.5);
    renderer.render(caustScene, cam);
    const caustB = readRgb(renderer, W, H);
    let nonFinite = countNonFiniteScene(renderer, caustScene, cam);

    caustPlane.dispose();
    floorGeo.dispose();
    caustMat.dispose();
    caustScene.clear();

    const flameScene = new THREE.Scene();
    flameScene.background = new THREE.Color(0x040406);
    const flameCam = new THREE.PerspectiveCamera(45, W / H, 0.1, 30);
    flameCam.position.set(0, 1.0, 3.6);
    flameCam.lookAt(0, 0.9, 0);
    flameCam.updateMatrixWorld();
    const flame = createFlame({ preset: "campfire", width: 1.4, height: 2.0, blackbody: true });
    flameScene.add(flame.mesh);

    flame.update(1.5);
    renderer.render(flameScene, flameCam);
    const flameA = readRgb(renderer, W, H);
    flame.update(9.0);
    renderer.render(flameScene, flameCam);
    const flameMid = readRgb(renderer, W, H);
    flame.update(1.5);
    renderer.render(flameScene, flameCam);
    const flameB = readRgb(renderer, W, H);
    nonFinite += countNonFiniteScene(renderer, flameScene, flameCam);
    flame.dispose();
    flameScene.clear();

    const wetScene = new THREE.Scene();
    wetScene.background = new THREE.Color(0x182638);
    const wetCam = new THREE.PerspectiveCamera(45, W / H, 0.1, 40);
    wetCam.position.set(0, 1.1, 5.4);
    wetCam.lookAt(0, 0.3, 0);
    wetCam.updateMatrixWorld();
    const beaconGeo = new THREE.BoxGeometry(2.0, 1.8, 1.0);
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0xffd07a });
    const beacon = new THREE.Mesh(beaconGeo, beaconMat);
    beacon.position.set(0, 1.3, -1.6);
    wetScene.add(beacon);
    const wet = createWetGround({
      width: 10,
      depth: 10,
      res: 128,
      multisample: 0,
      strength: 0.9,
      puddleThreshold: 0.15,
      y: 0,
    });
    wetScene.add(wet.mesh);
    renderer.render(wetScene, wetCam);
    const wetRgb = readRgb(renderer, W, H);
    nonFinite += countNonFiniteScene(renderer, wetScene, wetCam);
    wet.dispose();
    beaconGeo.dispose();
    beaconMat.dispose();
    wetScene.clear();

    const diag = drainDiagnostics(renderer);
    return {
      w: W,
      h: H,
      caustA,
      caustMid,
      caustB,
      flameA,
      flameMid,
      flameB,
      wetRgb,
      nonFinite,
      ...diag,
    };
  },

  verifyAnalyticWater() {
    const renderer = sharedRenderer;
    renderer.setSize(W, H, false);
    resetDiagnostics(renderer);

    const runPreset = (preset: "ocean" | "coastal") => {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x88b4dc);

      const camGrazing = new THREE.PerspectiveCamera(48, W / H, 0.1, 300);
      camGrazing.position.set(0, 3.2, 16);
      camGrazing.lookAt(0, 0.2, -14);
      camGrazing.updateMatrixWorld();

      const camNadir = new THREE.PerspectiveCamera(48, W / H, 0.1, 300);
      camNadir.position.set(0, 14, 0.01);
      camNadir.lookAt(0, 0, 0);
      camNadir.updateMatrixWorld();

      const water = createAnalyticWater({
        preset,
        size: 200,
        y: 0,
        displace: preset === "ocean",
        segments: preset === "ocean" ? 64 : 1,
        shoreY: preset === "coastal" ? -1.4 : undefined,
      });
      scene.add(water.mesh);

      const pipeline = createPostPipeline(renderer, scene, camGrazing, {
        profile: "photoreal",
        draft: true,
        multisampling: 0,
        ao: false,
      });

      water.update(1.5);
      pipeline.render(camGrazing, { time: 1.5 });
      const rgbA = readRgb(renderer, W, H);
      let nonFinite = countNonFiniteBuffer(renderer, pipeline.composer.inputBuffer);

      water.update(9.0);
      pipeline.render(camGrazing, { time: 9.0 });
      const rgbMid = readRgb(renderer, W, H);

      water.update(1.5);
      pipeline.render(camGrazing, { time: 1.5 });
      const rgbB = readRgb(renderer, W, H);

      water.update(1.5);
      pipeline.render(camNadir, { time: 1.5 });
      const rgbNadir = readRgb(renderer, W, H);
      nonFinite += countNonFiniteScene(renderer, scene, camGrazing);

      pipeline.dispose();
      water.dispose();
      scene.clear();
      return { rgbA, rgbMid, rgbB, rgbNadir, nonFinite };
    };

    const ocean = runPreset("ocean");
    const coastal = runPreset("coastal");
    const diag = drainDiagnostics(renderer);

    return {
      w: W,
      h: H,
      ocean,
      coastal,
      nonFinite: ocean.nonFinite + coastal.nonFinite,
      ...diag,
    };
  },

  verifySkyCloudsAndIbl() {
    const renderer = sharedRenderer;
    renderer.setSize(W, H, false);
    resetDiagnostics(renderer);

    const cam = new THREE.PerspectiveCamera(58, W / H, 0.1, 600);
    cam.position.set(0, 2, 0);
    cam.lookAt(-0.45, 2.32, -0.61);
    cam.updateMatrixWorld();

    const skyScene = new THREE.Scene();
    const sky = createPhysicalSkyDome({ preset: "daylight", radius: 420 });
    sky.follow(cam);
    skyScene.add(sky.mesh);

    const moon = createCelestialDisc({
      kind: "moon",
      dir: [-0.2, 0.32, -0.92],
      distance: 320,
      size: 46,
      phaseDir: [1, 0.2, 0.3],
    });
    moon.follow(cam);
    skyScene.add(moon.mesh);

    renderer.render(skyScene, cam);
    const skyOnlyRgb = readRgb(renderer, W, H);
    let nonFinite = countNonFiniteScene(renderer, skyScene, cam);

    const clouds = createVolumetricCloudDome({
      preset: "cumulus",
      radius: 400,
      quality: 1,
      coverage: 0.68,
    });
    clouds.syncWithSun(sky.uniforms.uSunDir.value);
    clouds.follow(cam);
    skyScene.add(clouds.mesh);

    clouds.update(1.5);
    renderer.render(skyScene, cam);
    const cloudsA = readRgb(renderer, W, H);

    clouds.update(9.0);
    renderer.render(skyScene, cam);
    const cloudsMid = readRgb(renderer, W, H);

    clouds.update(1.5);
    renderer.render(skyScene, cam);
    const cloudsB = readRgb(renderer, W, H);
    nonFinite += countNonFiniteScene(renderer, skyScene, cam);

    clouds.dispose();
    moon.dispose();
    sky.dispose();
    skyScene.clear();

    const iblScene = new THREE.Scene();
    iblScene.background = new THREE.Color(0x000000);
    const iblCam = new THREE.PerspectiveCamera(42, W / H, 0.1, 30);
    iblCam.position.set(0, 0, 3.2);
    iblCam.lookAt(0, 0, 0);
    iblCam.updateMatrixWorld();

    const sphereGeo = new THREE.SphereGeometry(1.05, 28, 20);
    const sphereMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 1.0,
      roughness: 0.08,
    });
    iblScene.add(new THREE.Mesh(sphereGeo, sphereMat));

    renderer.render(iblScene, iblCam);
    const iblOffRgb = readRgb(renderer, W, H);

    const physEnv = createPhysicalSkyEnvironment(
      renderer,
      { preset: "golden-hour", size: 128 },
      { preset: "golden-cumulus", quality: 1, time: 1.5 },
    );
    iblScene.environment = physEnv.texture;
    renderer.render(iblScene, iblCam);
    const iblOnRgb = readRgb(renderer, W, H);
    nonFinite += countNonFiniteScene(renderer, iblScene, iblCam);

    const dawnEnv = createPhysicalSkyEnvironment(renderer, { preset: "dawn", size: 128 });
    iblScene.environment = dawnEnv.texture;
    renderer.render(iblScene, iblCam);
    const dawnIblRgb = readRgb(renderer, W, H);
    nonFinite += countNonFiniteScene(renderer, iblScene, iblCam);

    iblScene.environment = null;
    dawnEnv.dispose();
    physEnv.dispose();
    sphereGeo.dispose();
    sphereMat.dispose();
    iblScene.clear();

    const diag = drainDiagnostics(renderer);
    return {
      w: W,
      h: H,
      skyOnlyRgb,
      cloudsA,
      cloudsMid,
      cloudsB,
      iblOffRgb,
      iblOnRgb,
      dawnIblRgb,
      nonFinite,
      ...diag,
    };
  },

  verifyOpticalFinishAndDebugModes() {
    const renderer = sharedRenderer;
    renderer.setSize(W, H, false);
    resetDiagnostics(renderer);

    const flatScene = new THREE.Scene();
    flatScene.background = new THREE.Color(0x9a9a9a);
    const flatCam = new THREE.PerspectiveCamera(80, W / H, 0.1, 30);
    flatCam.position.set(0, 0, 4);
    flatCam.updateMatrixWorld();

    const vigPipe = createPostPipeline(renderer, flatScene, flatCam, {
      profile: "photoreal",
      draft: true,
      multisampling: 0,
      ao: false,
      bloom: false,
      opticalFinish: { vignette: 0.92, grain: 0, fovDeg: 80 },
    });
    const isOpticalInstance = vigPipe.opticalFinish instanceof OpticalFinishEffect;
    vigPipe.render(flatCam, { time: 1.5 });
    const vigOnRgb = readRgb(renderer, W, H);
    let nonFinite = countNonFiniteBuffer(renderer, vigPipe.composer.inputBuffer);

    vigPipe.opticalFinish!.vignette = 0;
    vigPipe.render(flatCam, { time: 1.5 });
    const vigOffRgb = readRgb(renderer, W, H);

    vigPipe.opticalFinish!.grain = 0.08;
    vigPipe.render(flatCam, { time: 1.5 });
    const grainA = readRgb(renderer, W, H);
    vigPipe.render(flatCam, { time: 9.0 });
    const grainMid = readRgb(renderer, W, H);
    vigPipe.render(flatCam, { time: 1.5 });
    const grainB = readRgb(renderer, W, H);

    vigPipe.dispose();
    flatScene.clear();

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x283444);
    makeBasicLights(scene);
    const cam = new THREE.PerspectiveCamera(45, W / H, 0.1, 40);
    cam.position.set(0, 1.5, 4.4);
    cam.lookAt(0, 0.9, 0);
    cam.updateMatrixWorld();

    const roughTex = buildRoughnessTexture();
    const boxGeo = new THREE.BoxGeometry(1.1, 1.1, 1.1);
    const boxMat = new THREE.MeshStandardMaterial({
      color: 0xd94b38,
      roughness: 0.85,
      roughnessMap: roughTex,
      metalness: 0.05,
    });
    const box = new THREE.Mesh(boxGeo, boxMat);
    box.position.set(-0.95, 0.85, 0);
    box.rotation.y = 0.55;

    const sphGeo = new THREE.SphereGeometry(0.65, 24, 18);
    const sphMat = new THREE.MeshStandardMaterial({
      color: 0x3b9ae0,
      roughness: 0.18,
      metalness: 0.35,
    });
    const sph = new THREE.Mesh(sphGeo, sphMat);
    sph.position.set(0.95, 0.9, 0);

    const shadowGeo = new THREE.PlaneGeometry(8, 8);
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.55 });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.25;
    scene.add(box, sph, shadowPlane);

    const pipe = createPostPipeline(renderer, scene, cam, {
      profile: "photoreal",
      draft: true,
      multisampling: 0,
    });

    const refPipe = createPostPipeline(renderer, scene, cam, {
      profile: "photoreal",
      draft: true,
      multisampling: 0,
      ao: false,
      bloom: false,
      opticalFinish: false,
    });

    const modes: LookdevDebugMode[] = [
      "off",
      "normals",
      "albedo",
      "roughness",
      "clay",
      "false-color",
    ];
    const modeRgbs: Record<string, string> = {};
    const aoEnabledByMode: Record<string, boolean> = {};
    const shadowVisibleByMode: Record<string, boolean> = {};
    for (const m of modes) {
      pipe.setDebugMode(m);
      pipe.render(cam, { time: 1.5 });
      modeRgbs[m] = readRgb(renderer, W, H);
      aoEnabledByMode[m] = Boolean(pipe.ao?.enabled);
      shadowVisibleByMode[m] = shadowPlane.visible;
      nonFinite += countNonFiniteBuffer(renderer, pipe.composer.inputBuffer);
    }
    pipe.setDebugMode("off");
    pipe.render(cam, { time: 1.5 });
    const restoredOffRgb = readRgb(renderer, W, H);
    const restoredShadowVisible = shadowPlane.visible;
    const restoredAoEnabled = Boolean(pipe.ao?.enabled);

    const refRawRgbs: Record<string, string> = {};
    for (const m of ["normals", "albedo", "roughness"] as const) {
      refPipe.setDebugMode(m);
      refPipe.render(cam, { time: 1.5 });
      refRawRgbs[m] = readRgb(renderer, W, H);
    }
    refPipe.setDebugMode("off");

    refPipe.dispose();
    pipe.dispose();
    shadowGeo.dispose();
    shadowMat.dispose();
    boxGeo.dispose();
    boxMat.dispose();
    sphGeo.dispose();
    sphMat.dispose();
    roughTex.dispose();
    scene.clear();

    const diag = drainDiagnostics(renderer);
    return {
      w: W,
      h: H,
      isOpticalInstance,
      vigOnRgb,
      vigOffRgb,
      grainA,
      grainMid,
      grainB,
      modeRgbs,
      refRawRgbs,
      aoEnabledByMode,
      shadowVisibleByMode,
      restoredOffRgb,
      restoredShadowVisible,
      restoredAoEnabled,
      nonFinite,
      ...diag,
    };
  },

  verifyAllGlslChunks() {
    const renderer = sharedRenderer;
    renderer.setSize(W, H, false);
    resetDiagnostics(renderer);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    cam.position.set(0, 0, 2);
    cam.updateMatrixWorld();

    const stageMat = createShaderMaterial({
      name: "all-10-chunks-verifier",
      chunks: GLSL_CHUNK_IDS,
      fragmentShader: `
in vec2 vUv;
in vec3 vWorldPos;
in vec3 vWorldNormal;
out vec4 fragColor;

void main() {
  vec2 p = fsRot2(0.15) * (vUv * 4.0 + vec2(uTime * 0.25, 0.0));
  float cVal = fsSaturate(fsRemap(fsCubicPulse(0.5, 0.4, vUv.x), 0.0, 1.0, 0.2, 0.9))
    + 0.1 * fsGain(fsLinearstep(0.1, 0.9, vUv.y), 2.0)
    + 0.1 * fsParabola(vUv.x, 1.5)
    + 0.05 * fsExpImpulse(vUv.y + 0.1, 3.0);
  float hVal = fsHash12(p * 3.0) + fsHash22(p).x + fsHash33(vec3(p, uTime)).y;
  vec2 q, r;
  float nVal = 0.5 + 0.25 * fsValueNoise(p) + 0.15 * fsGradientNoise(p * 1.7)
    + 0.15 * fsFbm(p, 3) + 0.1 * fsFbmLod(p, 3, max(length(fwidth(p)), 1e-4))
    + 0.1 * fsRidgedFbm(p, 2) + 0.1 * fsWarpedFbm(p * 0.5, 0.4, 2, q, r)
    + 0.05 * fsVoronoiBorder(p, 0.8).x + 0.05 * length(fsCurlNoise(p));
  vec4 wWave = fsWaterWaveD(p, uTime, vec2(1.0, 0.4), 2.4, 0.18, 6.0, 0.02);
  float wFres = fsFresnelDielectric(0.65, 1.0, 1.333);
  vec3 wBeer = fsBeerTransmittance(vec3(0.4, 0.15, 0.08), 1.5);
  float wCaust = fsCausticLace(p, uTime, 0.03) + 0.05 * fsCurrentBend(vUv.y, 0.3, uTime);
  float sdfVal = fsSmin(
    fsSdBox(vec3(vUv - 0.5, 0.0), vec3(0.25)),
    fsSmax(fsSdRoundBox(vec3(vUv - 0.45, 0.0), vec3(0.2), 0.04), fsSdCapsule(vec3(vUv, 0.0), vec3(0.2, 0.2, 0.0), vec3(0.8, 0.8, 0.0), 0.08), 0.05),
    0.08
  );
  float atmo = fsDualLobePhase(0.5, 0.7, -0.2, 0.65) + fsBeerPowder(0.8)
    + fsHeightFogOpticalDepth(vec3(0.0, 2.0, 5.0), normalize(vec3(0.0, -0.2, -1.0)), 12.0, 0.0, 0.05, 0.2);
  vec3 colA = fsMixOklab(fsBlackbody(3200.0), fsOklchToLinearSrgb(vec3(0.7, 0.12, 2.1)), vUv.x);
  colA = fsSaturation(colA, 1.1);
  vec3 nrm = normalize(vec3(wWave.yz, 1.0));
  vec3 viewD = vec3(0.0, 0.0, 1.0);
  vec3 lightD = normalize(vec3(0.4, 0.6, 0.7));
  vec3 shd = fsFresnelSchlick(dot(nrm, viewD), vec3(0.04))
    + fsLeafBeerTransmittance(vec3(0.6, 0.9, 0.3), vec3(0.8, 0.3, 1.2), 0.3)
      * (fsWrapDiffuse(nrm, lightD, 0.4) + fsTranslucency(nrm, viewD, -lightD, 0.3, 2.0, 0.2))
    + vec3(fsRimLight(nrm, viewD, 2.0));
  vec2 fw = max(fwidth(p), vec2(1e-4));
  float pat = 0.25 * fsFilteredChecker(p, fw) + 0.25 * fsFilteredGrid(p, fw, 6.0)
    + 0.25 * fsFilteredStripes(p.x, fw.x) + 0.25 * fsFacadeWindowMask(p, vec2(0.5), fw)
    + 0.1 * fsFillAA(sdfVal) + 0.1 * fsStrokeAA(sdfVal, 0.02, 0.01);
  vec3 dbg = 0.3 * fsDebugNormal(nrm) + 0.3 * fsDebugIdColor(floor(p.x)) + 0.4 * fsDebugHeat(clamp(pat, 0.0, 1.0));
  vec3 finalCol = clamp(colA * (0.35 + 0.2 * nVal + 0.15 * wCaust + 0.05 * cVal + 0.01 * hVal) * wBeer + shd * 0.25 + dbg * (0.25 + 0.05 * wFres + 0.02 * atmo), 0.0, 4.0);
  fragColor = vec4(finalCol, 1.0);
}
`,
    });

    const geo = new THREE.PlaneGeometry(2, 2);
    const mesh = new THREE.Mesh(geo, stageMat.material);
    scene.add(mesh);

    stageMat.update(1.5);
    renderer.render(scene, cam);
    const rgbA = readRgb(renderer, W, H);

    stageMat.update(9.0);
    renderer.render(scene, cam);
    const rgbMid = readRgb(renderer, W, H);

    stageMat.update(1.5);
    renderer.render(scene, cam);
    const rgbB = readRgb(renderer, W, H);
    const nonFinite = countNonFiniteScene(renderer, scene, cam);

    stageMat.dispose();
    geo.dispose();
    scene.clear();

    const diag = drainDiagnostics(renderer);
    return {
      w: W,
      h: H,
      chunkCount: GLSL_CHUNK_IDS.length,
      rgbA,
      rgbMid,
      rgbB,
      nonFinite,
      ...diag,
    };
  },

  renderShaderShowcase(): { pngDataUrl: string; glErrors: number[]; consoleErrors: string[] } {
    const pw = 400;
    const ph = 400;
    const outCanvas = document.createElement("canvas");
    outCanvas.width = pw * 3;
    outCanvas.height = ph * 2;
    const ctx = outCanvas.getContext("2d")!;
    ctx.fillStyle = "#0b0e14";
    ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);

    const glCanvas = makeCanvas(pw, ph);
    const renderer = createFilmRenderer(glCanvas, pw, ph, {
      pixelRatio: 1,
      checkShaderErrors: true,
    });
    renderer.debug.checkShaderErrors = true;
    resetDiagnostics(renderer);

    const drawPanel = (col: number, row: number, title: string, subtitle: string) => {
      const ox = col * pw;
      const oy = row * ph;
      ctx.drawImage(glCanvas, ox, oy, pw, ph);
      ctx.fillStyle = "rgba(8, 11, 17, 0.78)";
      ctx.fillRect(ox, oy, pw, 40);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = 2;
      ctx.strokeRect(ox + 1, oy + 1, pw - 2, ph - 2);
      ctx.fillStyle = "#f4f7fb";
      ctx.font = "bold 14px system-ui, sans-serif";
      ctx.fillText(title, ox + 12, oy + 18);
      ctx.fillStyle = "#9fb3c8";
      ctx.font = "11px system-ui, sans-serif";
      ctx.fillText(subtitle, ox + 12, oy + 33);
    };

    {
      const scene = new THREE.Scene();
      const cam = new THREE.PerspectiveCamera(48, 1, 0.1, 600);
      cam.position.set(0, 3.8, 14);
      cam.lookAt(-3.5, 2.2, -30);
      cam.updateMatrixWorld();

      const sky = createPhysicalSkyDome({ preset: "golden-hour", radius: 480 });
      sky.follow(cam);
      scene.add(sky.mesh);

      const clouds = createVolumetricCloudDome({
        preset: "golden-cumulus",
        radius: 460,
        quality: 2,
        coverage: 0.56,
      });
      clouds.syncWithSun(sky.uniforms.uSunDir.value, "#ffb068");
      clouds.follow(cam);
      clouds.update(2.4);
      scene.add(clouds.mesh);

      const water = createAnalyticWater({
        preset: "ocean",
        size: 260,
        y: 0,
        displace: true,
        segments: 96,
      });
      water.setSun(sky.uniforms.uSunDir.value, "#ffd39b", 3.6);
      water.setSky("#3b5c92", "#e8b482");
      water.update(2.4);
      scene.add(water.mesh);

      const pipe = createPostPipeline(renderer, scene, cam, {
        profile: "photoreal",
        draft: true,
        multisampling: 0,
        ao: false,
      });
      pipe.render(cam, { time: 2.4 });
      drawPanel(0, 0, "1. Physical Sky + Clouds + Analytic Water", "Golden-hour atmosphere, volumetric cumulus, ocean Gerstner waves");
      pipe.dispose();
      water.dispose();
      clouds.dispose();
      sky.dispose();
    }

    {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x161c24);
      const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 40);
      cam.position.set(0, 2.35, 5.2);
      cam.lookAt(0, 0.95, 0);
      cam.updateMatrixWorld();

      const env = createPhysicalSkyEnvironment(renderer, { preset: "daylight", size: 128 });
      scene.environment = env.texture;
      const key = new THREE.DirectionalLight(0xfff1d8, 2.8);
      key.position.set(5, 6, 4);
      const hemi = new THREE.HemisphereLight(0xb8d0ec, 0x3b3328, 0.55);
      scene.add(key, hemi);

      const groundGeo = new THREE.PlaneGeometry(14, 14);
      const groundMat = new THREE.MeshStandardMaterial({ color: 0x4b4d4f, roughness: 0.85 });
      applyProceduralRelief(groundMat, { mode: "stone", scale: 5.5, strength: 0.25 });
      const ground = new THREE.Mesh(groundGeo, groundMat);
      ground.rotation.x = -Math.PI / 2;
      scene.add(ground);

      const blockGeo = new THREE.BoxGeometry(1.5, 1.8, 1.3);
      const blockMat = new THREE.MeshStandardMaterial({ color: 0xb9b1a2, roughness: 0.72 });
      applySurfaceWeathering(blockMat, {
        topCoat: { color: "#4e7c34", strength: 0.88, slopeMin: 0.5, slopeMax: 0.88, scale: 2.0 },
        wetBand: { height: 0.65, fadeHeight: 0.25, darken: 0.58, roughness: 0.12, scale: 2.2 },
        grime: { strength: 0.3, scale: 1.4, color: "#2b231b" },
      });
      applyProceduralRelief(blockMat, { mode: "plaster", scale: 10, strength: 0.22 });
      const block = new THREE.Mesh(blockGeo, blockMat);
      block.position.set(-1.1, 0.9, 0);
      block.rotation.y = 0.35;
      scene.add(block);

      const sphGeo = new THREE.SphereGeometry(0.68, 36, 24);
      const sphMat = new THREE.MeshStandardMaterial({ color: 0xc2b8a8, roughness: 0.52, metalness: 0.08 });
      applyProceduralRelief(sphMat, { mode: "cracks", scale: 3.4, strength: 0.42, roughnessJitter: 0.12 });
      const sph = new THREE.Mesh(sphGeo, sphMat);
      sph.position.set(1.05, 0.72, 0.2);
      scene.add(sph);

      const cylGeo = new THREE.CylinderGeometry(0.45, 0.45, 1.35, 32);
      const cylMat = new THREE.MeshStandardMaterial({ color: 0x9aa4b0, roughness: 0.34, metalness: 0.85 });
      applyProceduralRelief(cylMat, { mode: "brushed", scale: 14, strength: 0.28 });
      const cyl = new THREE.Mesh(cylGeo, cylMat);
      cyl.position.set(1.15, 1.65, -0.6);
      scene.add(cyl);

      const pipe = createPostPipeline(renderer, scene, cam, {
        profile: "photoreal",
        draft: true,
        multisampling: 0,
      });
      pipe.render(cam, { time: 1.0 });
      drawPanel(1, 0, "2. Weathering + Procedural Relief", "Moss topCoat, wetBand, grime + plaster / cracks / brushed / stone");
      pipe.dispose();
      env.dispose();
      groundGeo.dispose();
      groundMat.dispose();
      blockGeo.dispose();
      blockMat.dispose();
      sphGeo.dispose();
      sphMat.dispose();
      cylGeo.dispose();
      cylMat.dispose();
    }

    {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0c1b26);
      const cam = new THREE.PerspectiveCamera(44, 1, 0.1, 40);
      cam.position.set(0, 1.9, 4.6);
      cam.lookAt(0, 0.65, 0);
      cam.updateMatrixWorld();

      const backSun = new THREE.DirectionalLight(0xfff0cc, 4.5);
      backSun.position.set(-1.5, 2.2, -5.0);
      const hemi = new THREE.HemisphereLight(0x628ea8, 0x16242c, 0.55);
      scene.add(backSun, hemi);

      const bedGeo = new THREE.PlaneGeometry(10, 10);
      const bedMat = new THREE.MeshStandardMaterial({ color: 0x1f3a46, roughness: 0.78 });
      const caustHook = applyWaterCaustics(bedMat, {
        surfaceY: 0.35,
        maxDepth: 5.0,
        scale: 2.2,
        intensity: 1.45,
      });
      caustHook.update(1.8);
      const bed = new THREE.Mesh(bedGeo, bedMat);
      bed.rotation.x = -Math.PI / 2;
      bed.position.y = -0.35;
      scene.add(bed);

      const caustPlane = createCausticsPlane({ size: 8, y: -0.32, intensity: 0.75, scale: 6 });
      caustPlane.update(1.8);
      scene.add(caustPlane.mesh);

      const bladeGeo = new THREE.BoxGeometry(0.28, 1.85, 0.04, 1, 10, 1);
      bladeGeo.translate(0, 0.925, 0);
      const leafMat = new THREE.MeshStandardMaterial({
        color: 0x3b7a2c,
        roughness: 0.58,
        metalness: 0,
      });
      applySubsurfaceTranslucency(leafMat, { preset: "foliage", strength: 1.15 });
      const wind = applyFoliageWind(leafMat, {
        mode: "wind",
        strength: 0.55,
        heightScale: 1.8,
        windDir: [1, 0.25],
      });
      wind.update(1.8);
      const inst = new THREE.InstancedMesh(bladeGeo, leafMat, 14);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        const rad = 0.35 + (i % 3) * 0.48;
        dummy.position.set(Math.cos(a) * rad - 0.65, -0.35, Math.sin(a) * rad * 0.7);
        dummy.rotation.y = a * 0.7;
        dummy.scale.set(1, 0.75 + (i % 4) * 0.16, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      scene.add(inst);

      const flame = createFlame({ preset: "campfire", width: 0.95, height: 1.55, blackbody: true });
      flame.mesh.position.set(1.25, -0.3, 0.4);
      flame.update(1.8);
      scene.add(flame.mesh);

      const pipe = createPostPipeline(renderer, scene, cam, {
        profile: "photoreal",
        draft: true,
        multisampling: 0,
      });
      pipe.render(cam, { time: 1.8 });
      drawPanel(2, 0, "3. Backlit Foliage SSS + Wind + Caustics", "Subsurface foliage translucency, gust wind, water caustics, blackbody flame");
      pipe.dispose();
      flame.dispose();
      caustPlane.dispose();
      bedGeo.dispose();
      bedMat.dispose();
      bladeGeo.dispose();
      leafMat.dispose();
    }

    {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x161a20);
      const cam = new THREE.PerspectiveCamera(42, 1, 0.1, 40);
      cam.position.set(0, 4.4, 5.2);
      cam.lookAt(0, 0, 0);
      cam.updateMatrixWorld();

      makeBasicLights(scene);
      const tex = buildPatternTextures(8);
      const halfGeo = new THREE.PlaneGeometry(4.4, 8.6);

      const rawMat = new THREE.MeshStandardMaterial({
        map: tex.map,
        normalMap: tex.normalMap,
        roughness: 0.65,
      });
      const rawMesh = new THREE.Mesh(halfGeo, rawMat);
      rawMesh.rotation.x = -Math.PI / 2;
      rawMesh.position.x = -2.24;
      scene.add(rawMesh);

      const stochMat = new THREE.MeshStandardMaterial({
        map: tex.map,
        normalMap: tex.normalMap,
        roughness: 0.65,
      });
      applyStochasticTiling(stochMat, { scale: 1.4, rotationStrength: 1.0, contrast: 2.2 });
      const stochMesh = new THREE.Mesh(halfGeo, stochMat);
      stochMesh.rotation.x = -Math.PI / 2;
      stochMesh.position.x = 2.24;
      scene.add(stochMesh);

      const pipe = createPostPipeline(renderer, scene, cam, {
        profile: "photoreal",
        draft: true,
        multisampling: 0,
        ao: false,
      });
      pipe.render(cam, { time: 1.0 });
      drawPanel(0, 1, "4. Raw Tiling vs Stochastic Tiling", "Left: raw repeated UV grid | Right: applyStochasticTiling (rotated map + normal)");
      ctx.strokeStyle = "#f4f7fb";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pw * 0.5, ph + 40);
      ctx.lineTo(pw * 0.5, ph * 2);
      ctx.stroke();

      pipe.dispose();
      halfGeo.dispose();
      rawMat.dispose();
      stochMat.dispose();
      tex.dispose();
    }

    {
      const scene = new THREE.Scene();
      const cam = new THREE.PerspectiveCamera(44, 1, 0.1, 600);
      cam.position.set(0, 1.5, 4.6);
      cam.lookAt(0, 1.25, -8);
      cam.updateMatrixWorld();

      const sky = createPhysicalSkyDome({ preset: "dawn", radius: 480 });
      sky.follow(cam);
      scene.add(sky.mesh);

      const moon = createCelestialDisc({
        kind: "moon",
        dir: [0.18, 0.2, -0.94],
        distance: 380,
        size: 38,
        phaseDir: [1, 0.2, -0.7],
      });
      moon.follow(cam);
      scene.add(moon.mesh);

      const env = createPhysicalSkyEnvironment(renderer, { preset: "dawn", size: 128 });
      scene.environment = env.texture;
      const key = new THREE.DirectionalLight(0xffd7b5, 2.2);
      key.position.set(8, 3.5, -10);
      scene.add(key);

      const fogOpts = {
        baseY: 0,
        density: 0.085,
        heightFalloff: 0.3,
        color: "#c6d6e8",
        sunDir: [0.5, 0.12, -0.85] as const,
        sunColor: "#ffd4a0",
        sunScatter: 0.45,
      };
      const groundGeo = new THREE.PlaneGeometry(80, 80);
      const groundMat = new THREE.MeshStandardMaterial({ color: 0x3b4248, roughness: 0.85 });
      applyHeightFog(groundMat, fogOpts);
      const ground = new THREE.Mesh(groundGeo, groundMat);
      ground.rotation.x = -Math.PI / 2;
      scene.add(ground);

      const pillarGeo = new THREE.BoxGeometry(0.9, 4.2, 0.9);
      const pillarMat = new THREE.MeshStandardMaterial({ color: 0x2c3440, roughness: 0.78 });
      applyHeightFog(pillarMat, fogOpts);
      for (let i = 0; i < 6; i++) {
        const p = new THREE.Mesh(pillarGeo, pillarMat);
        p.position.set((i % 2 === 0 ? -1 : 1) * (2.6 + i * 0.7), 2.1, -4 - i * 4.2);
        scene.add(p);
      }

      const balls = createLookdevBalls({ radius: 0.56, at: [0, 0.95, 1.2], spacing: 1.5 });
      scene.add(balls.group);

      const pipe = createPostPipeline(renderer, scene, cam, {
        profile: "photoreal",
        draft: true,
        multisampling: 0,
      });
      pipe.render(cam, { time: 1.5 });
      drawPanel(1, 1, "5. Height Fog + Sky PMREM IBL Balls", "Dawn physical sky, crescent moon, valley height fog, grey & chrome IBL spheres");
      pipe.dispose();
      balls.dispose();
      env.dispose();
      moon.dispose();
      sky.dispose();
      groundGeo.dispose();
      groundMat.dispose();
      pillarGeo.dispose();
      pillarMat.dispose();
    }

    {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x222a36);
      const cam = new THREE.PerspectiveCamera(42, 1, 0.1, 40);
      cam.position.set(0, 1.55, 4.2);
      cam.lookAt(0, 0.75, 0);
      cam.updateMatrixWorld();

      const env = createPhysicalSkyEnvironment(renderer, { preset: "daylight", size: 128 });
      scene.environment = env.texture;
      makeBasicLights(scene);

      const roughTex = buildRoughnessTexture();
      const flrGeo = new THREE.PlaneGeometry(10, 10);
      const flrMat = new THREE.MeshStandardMaterial({ color: 0x5c626a, roughness: 0.8 });
      const flr = new THREE.Mesh(flrGeo, flrMat);
      flr.rotation.x = -Math.PI / 2;
      scene.add(flr);

      const boxGeo = new THREE.BoxGeometry(1.05, 1.05, 1.05);
      const boxMat = new THREE.MeshStandardMaterial({
        color: 0xd95638,
        roughness: 0.9,
        roughnessMap: roughTex,
      });
      const box = new THREE.Mesh(boxGeo, boxMat);
      box.position.set(-0.85, 0.55, 0);
      box.rotation.y = 0.5;
      scene.add(box);

      const sphGeo = new THREE.SphereGeometry(0.62, 28, 20);
      const sphMat = new THREE.MeshStandardMaterial({
        color: 0x4ca8e8,
        roughness: 0.15,
        metalness: 0.8,
      });
      const sph = new THREE.Mesh(sphGeo, sphMat);
      sph.position.set(0.85, 0.65, 0.1);
      scene.add(sph);

      const subW = pw / 2;
      const subH = (ph - 40) / 2;
      renderer.setSize(subW, subH, false);
      cam.aspect = subW / subH;
      cam.updateProjectionMatrix();

      const pipe = createPostPipeline(renderer, scene, cam, {
        profile: "photoreal",
        draft: true,
        multisampling: 0,
        ao: false,
      });
      const quads: Array<{ mode: LookdevDebugMode; label: string; dx: number; dy: number }> = [
        { mode: "normals", label: "NORMALS", dx: 0, dy: 40 },
        { mode: "roughness", label: "ROUGHNESS", dx: subW, dy: 40 },
        { mode: "clay", label: "CLAY", dx: 0, dy: 40 + subH },
        { mode: "off", label: "FINAL", dx: subW, dy: 40 + subH },
      ];
      const ox = pw * 2;
      const oy = ph;
      for (const q of quads) {
        pipe.setDebugMode(q.mode);
        pipe.render(cam, { time: 1.5 });
        ctx.drawImage(glCanvas, ox + q.dx, oy + q.dy, subW, subH);
        ctx.fillStyle = "rgba(8, 11, 17, 0.72)";
        ctx.fillRect(ox + q.dx + 6, oy + q.dy + 6, 82, 18);
        ctx.fillStyle = "#eef4fa";
        ctx.font = "bold 10px system-ui, sans-serif";
        ctx.fillText(q.label, ox + q.dx + 12, oy + q.dy + 19);
      }
      ctx.fillStyle = "rgba(8, 11, 17, 0.9)";
      ctx.fillRect(ox, oy, pw, 40);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = 2;
      ctx.strokeRect(ox + 1, oy + 1, pw - 2, ph - 2);
      ctx.fillStyle = "#f4f7fb";
      ctx.font = "bold 14px system-ui, sans-serif";
      ctx.fillText("6. Lookdev Debug Modes", ox + 12, oy + 18);
      ctx.fillStyle = "#9fb3c8";
      ctx.font = "11px system-ui, sans-serif";
      ctx.fillText("post.setDebugMode: normals / roughness / clay / final photoreal", ox + 12, oy + 33);

      pipe.dispose();
      env.dispose();
      flrGeo.dispose();
      flrMat.dispose();
      boxGeo.dispose();
      boxMat.dispose();
      sphGeo.dispose();
      sphMat.dispose();
      roughTex.dispose();
    }

    const diag = drainDiagnostics(renderer);
    renderer.dispose();
    return {
      pngDataUrl: outCanvas.toDataURL("image/png"),
      glErrors: diag.glErrors,
      consoleErrors: diag.consoleErrors,
    };
  },
});
