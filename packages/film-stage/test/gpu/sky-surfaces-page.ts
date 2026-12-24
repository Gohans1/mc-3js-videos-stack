import * as THREE from "three";

import { applyHexTiling } from "../../src/assets";
import { createPhysicalSkyEnvironment } from "../../src/lights";
import {
  createFilmRenderer,
  createPostPipeline,
  type LookdevDebugMode,
  OpticalFinishEffect,
} from "../../src/post";
import {
  applyWaterCaustics,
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

    const renderMode = (mode: "raw" | "hex") => {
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
    const diag = drainDiagnostics(renderer);
    geo.dispose();
    tex.dispose();

    return {
      w: W,
      h: H,
      checkShaderErrors: renderer.debug.checkShaderErrors,
      rawRgb: raw.rgb,
      hexRgb: hex.rgb,
      nonFinite: raw.nonFinite + hex.nonFinite,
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
});
