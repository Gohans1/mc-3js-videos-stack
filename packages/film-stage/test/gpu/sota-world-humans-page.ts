import * as THREE from "three";
// @ts-expect-error: three-vdb-loader/exporter ships ESM without TypeScript declarations
import { VDBExporter } from "three-vdb-loader/exporter";

import {
  applyCameraSubPixelOffset,
  cinemaApertureSamples,
  clearCameraSubPixelOffset,
  subPixelJitter,
} from "../../../live-studio/src/shutter";
import { applyFabricWeave, applyWetSkinAndRain, createColdBreath } from "../../../real-actor/src/actor-fx";
import { applyRealisticEyes } from "../../../real-actor/src/eyes";
import { applyRealisticHair } from "../../../real-actor/src/hair";
import { applyRealisticSkin } from "../../../real-actor/src/skin";
import { setupIndoorGI, setupLookdev } from "../../../../templates/real-film/src/lookdev";
import { createDecalGeometry, createDecalPool, shatterMesh } from "../../src/decals";
import { createForest, createGrassField } from "../../src/grass";
import { bakeBoxProbe, createEnvironment } from "../../src/lights";
import { hasMaterialHook, listMaterialHookIds } from "../../src/material-hooks";
import { createCurlNoiseTexture3D, createRainSheet } from "../../src/particles";
import { createCalibratedMaterial, createCarPaintMaterial, createMacroMaterial } from "../../src/pbr-presets";
import { createFilmRenderer } from "../../src/post";
import {
  applyBoxProjectedIBL,
  applyFoliageWind,
  applyHeightFog,
  applyParallaxOcclusion,
  applyStochasticTiling,
  applySurfaceWeathering,
  applyTriplanarSplat,
  createShaderMaterial,
  EXTENDED_GLSL_CHUNK_IDS,
  patchIridescence,
  updateSurfaceWeatheringTime,
} from "../../src/shaders";
import {
  createAnalyticWater,
  createInteriorWindowMaterial,
  createRainGlassMaterial,
  createWetGround,
} from "../../src/surfaces";
import { createVdbVolume } from "../../src/vdb";
import {
  createElectricalArc,
  createProceduralVfxTextures,
  createUnderwaterGodRays,
  createVolumetricExplosion,
  createVolumetricFire,
} from "../../src/volumetric-fx";
import { createFftOcean } from "../../src/water-fft";

const W = 192;
const H = 128;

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
sharedRenderer.shadowMap.enabled = true;
sharedRenderer.shadowMap.type = THREE.PCFShadowMap;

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

function countNonFinite(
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
  renderer.setRenderTarget(prev);
  rt.dispose();
  return bad;
}

function addLights(scene: THREE.Scene, withShadows = false) {
  const key = new THREE.DirectionalLight(0xfff4e0, 2.8);
  key.position.set(3, 5, 4);
  if (withShadows) {
    key.castShadow = true;
    key.shadow.mapSize.set(256, 256);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 20;
    key.shadow.camera.left = -4;
    key.shadow.camera.right = 4;
    key.shadow.camera.top = 4;
    key.shadow.camera.bottom = -4;
  }
  scene.add(key);
  scene.add(new THREE.HemisphereLight(0xaaccff, 0x332b24, 0.9));
  return key;
}

function makePatternMaps(repeat = 4) {
  const size = 64;
  const col = new Uint8Array(size * size * 4);
  const norm = new Uint8Array(size * size * 4);
  const height = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const u = x / size;
      const v = y / size;
      const brick = x < 4 || y < 4 || (y > 30 && y < 34);
      col[i] = brick ? 70 : Math.round(140 + 70 * Math.sin(u * Math.PI * 2));
      col[i + 1] = brick ? 66 : Math.round(105 + 45 * v);
      col[i + 2] = brick ? 62 : Math.round(80 + 40 * Math.cos(v * Math.PI * 2));
      col[i + 3] = 255;
      const h = brick ? 30 : Math.round(180 + 60 * Math.sin(u * Math.PI * 4) * Math.sin(v * Math.PI * 4));
      height[i] = h;
      height[i + 1] = h;
      height[i + 2] = h;
      height[i + 3] = 255;
      norm[i] = Math.round((0.5 + 0.3 * Math.cos(u * Math.PI * 4)) * 255);
      norm[i + 1] = Math.round((0.5 + 0.3 * Math.sin(v * Math.PI * 4)) * 255);
      norm[i + 2] = 235;
      norm[i + 3] = 255;
    }
  }
  const mk = (data: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat, repeat);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  };
  const map = mk(col, true);
  const normalMap = mk(norm, false);
  const heightMap = mk(height, false);
  return {
    map,
    normalMap,
    heightMap,
    dispose() {
      map.dispose();
      normalMap.dispose();
      heightMap.dispose();
    },
  };
}

function makeArrayTextures() {
  const size = 16;
  const layers = 4;
  const albedo = new Uint8Array(size * size * layers * 4);
  const normal = new Uint8Array(size * size * layers * 4);
  const rough = new Uint8Array(size * size * layers * 4);
  const colors = [
    [190, 80, 60],
    [70, 175, 95],
    [80, 110, 210],
    [210, 195, 90],
  ] as const;
  for (let l = 0; l < layers; l++) {
    const [cr, cg, cb] = colors[l]!;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = ((l * size + y) * size + x) * 4;
        const checker = ((x >> 2) + (y >> 2)) & 1;
        albedo[idx] = Math.min(255, cr + checker * 25);
        albedo[idx + 1] = Math.min(255, cg + checker * 20);
        albedo[idx + 2] = Math.min(255, cb + checker * 20);
        albedo[idx + 3] = Math.round((0.3 + 0.5 * ((x + y) / (size * 2))) * 255);
        normal[idx] = 128 + (checker ? 24 : -24);
        normal[idx + 1] = 128 + (checker ? -18 : 18);
        normal[idx + 2] = 242;
        normal[idx + 3] = 255;
        const rv = Math.round((0.25 + l * 0.18) * 255);
        rough[idx] = rv;
        rough[idx + 1] = rv;
        rough[idx + 2] = rv;
        rough[idx + 3] = 255;
      }
    }
  }
  const mk = (data: Uint8Array, srgb: boolean) => {
    const tex = new THREE.DataArrayTexture(data, size, size, layers);
    tex.format = THREE.RGBAFormat;
    tex.type = THREE.UnsignedByteType;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  };
  const albedoArray = mk(albedo, true);
  const normalArray = mk(normal, false);
  const roughnessArray = mk(rough, false);
  return {
    albedoArray,
    normalArray,
    roughnessArray,
    dispose() {
      albedoArray.dispose();
      normalArray.dispose();
      roughnessArray.dispose();
    },
  };
}

function renderOne(scene: THREE.Scene, cam: THREE.Camera): string {
  sharedRenderer.setSize(W, H, false);
  sharedRenderer.setRenderTarget(null);
  sharedRenderer.clear();
  sharedRenderer.render(scene, cam);
  return readRgb(sharedRenderer, W, H);
}

function verifyStackedMaterialsAndHooks() {
  resetDiag(sharedRenderer);
  let nonFinite = 0;
  const cam = new THREE.PerspectiveCamera(45, W / H, 0.1, 60);
  cam.position.set(0, 1.3, 3.2);
  cam.lookAt(0, 0.4, 0);

  const probeScene = new THREE.Scene();
  const roomGeo = new THREE.BoxGeometry(6, 4, 6);
  const roomMat = new THREE.MeshStandardMaterial({ color: 0x99aabb, side: THREE.BackSide });
  probeScene.add(new THREE.Mesh(roomGeo, roomMat));
  addLights(probeScene);
  const boxProbe = bakeBoxProbe(sharedRenderer, probeScene, {
    center: [0, 1, 0],
    size: [6, 4, 6],
    resolution: 64,
  });

  const maps = makePatternMaps(4);
  const geo = new THREE.BoxGeometry(1.5, 1.5, 1.5, 8, 8, 8);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x18202a);
  scene.environment = boxProbe.texture;
  addLights(scene);

  const baseMat = new THREE.MeshStandardMaterial({
    map: maps.map,
    normalMap: maps.normalMap,
    roughness: 0.45,
    metalness: 0.25,
  });
  const mesh = new THREE.Mesh(geo, baseMat);
  mesh.position.set(0, 0.4, 0);
  mesh.rotation.set(0.55, 0.55, 0);
  scene.add(mesh);
  const baseRgb = renderOne(scene, cam);

  const stackedMat = baseMat.clone();
  applyStochasticTiling(stackedMat, { scale: 1.5 });
  applySurfaceWeathering(stackedMat, {
    porosity: 0.7,
    wetBand: { height: 0.15, fadeHeight: 0.5, darken: 0.5, porosity: 0.7 },
    rainRipples: { strength: 0.9, scale: 3.0, speed: 2.0, wetness: 0.85 },
    snow: { strength: 0.8, slopeMin: 0.45, glintStrength: 0.6 },
    edgeWear: { strength: 0.7, metalness: 0.85, roughness: 0.2 },
  });
  applyBoxProjectedIBL(stackedMat, {
    boxMin: boxProbe.boxMin,
    boxMax: boxProbe.boxMax,
    probePos: boxProbe.probePos,
  });
  applyHeightFog(stackedMat, {
    color: 0x88aacc,
    density: 0.12,
    heightFalloff: 0.35,
    baseY: -0.5,
  });
  const hookIds = listMaterialHookIds(stackedMat);
  mesh.material = stackedMat;
  updateSurfaceWeatheringTime(stackedMat, 0);
  const stackedT0A = renderOne(scene, cam);
  updateSurfaceWeatheringTime(stackedMat, 1.8);
  const stackedT18 = renderOne(scene, cam);
  nonFinite += countNonFinite(sharedRenderer, scene, cam);
  updateSurfaceWeatheringTime(stackedMat, 0);
  const stackedT0B = renderOne(scene, cam);

  const pomBaseMat = new THREE.MeshStandardMaterial({
    map: maps.map,
    normalMap: maps.normalMap,
    roughness: 0.55,
  });
  const pomMat = pomBaseMat.clone();
  applyParallaxOcclusion(pomMat, maps.heightMap, {
    scale: 0.08,
    minSteps: 8,
    maxSteps: 24,
    selfShadow: true,
    shadowStrength: 0.75,
  });
  const planeGeo = new THREE.PlaneGeometry(2.6, 2.0);
  const pomScene = new THREE.Scene();
  pomScene.background = new THREE.Color(0x101418);
  addLights(pomScene);
  const pomMesh = new THREE.Mesh(planeGeo, pomBaseMat);
  pomMesh.rotation.set(-0.55, 0.35, 0);
  pomScene.add(pomMesh);
  const pomFlatRgb = renderOne(pomScene, cam);
  pomMesh.material = pomMat;
  const pomRgb = renderOne(pomScene, cam);
  nonFinite += countNonFinite(sharedRenderer, pomScene, cam);

  const arrTex = makeArrayTextures();
  const triScene = new THREE.Scene();
  triScene.background = new THREE.Color(0x101418);
  addLights(triScene);
  const triGeo = new THREE.SphereGeometry(1.1, 24, 16);
  const triPlainMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
  const triMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
  applyTriplanarSplat(triMat, {
    albedoArray: arrTex.albedoArray,
    normalArray: arrTex.normalArray,
    roughnessArray: arrTex.roughnessArray,
    splatWeights: [0.45, 0.3, 0.15, 0.1],
    worldScale: 1.5,
    slopeBlend: 0.6,
  });
  const triMesh = new THREE.Mesh(triGeo, triPlainMat);
  triMesh.position.set(0, 0.4, 0);
  triScene.add(triMesh);
  const triPlainRgb = renderOne(triScene, cam);
  triMesh.material = triMat;
  const triRgb = renderOne(triScene, cam);
  nonFinite += countNonFinite(sharedRenderer, triScene, cam);

  const slopeN = 8;
  const slopeAlbedo = new Uint8Array(slopeN * slopeN * 4);
  const slopeNormal = new Uint8Array(slopeN * slopeN * 4);
  for (let i = 0; i < slopeN * slopeN; i++) {
    const o = i * 4;
    slopeAlbedo[o] = 220;
    slopeAlbedo[o + 1] = 220;
    slopeAlbedo[o + 2] = 220;
    slopeAlbedo[o + 3] = 255;
    slopeNormal[o] = Math.round((-0.7071 * 0.5 + 0.5) * 255);
    slopeNormal[o + 1] = 128;
    slopeNormal[o + 2] = Math.round((0.7071 * 0.5 + 0.5) * 255);
    slopeNormal[o + 3] = 255;
  }
  const slopeAlbedoArr = new THREE.DataArrayTexture(slopeAlbedo, slopeN, slopeN, 1);
  slopeAlbedoArr.colorSpace = THREE.SRGBColorSpace;
  slopeAlbedoArr.wrapS = slopeAlbedoArr.wrapT = THREE.RepeatWrapping;
  slopeAlbedoArr.needsUpdate = true;
  const slopeNormalArr = new THREE.DataArrayTexture(slopeNormal, slopeN, slopeN, 1);
  slopeNormalArr.colorSpace = THREE.NoColorSpace;
  slopeNormalArr.wrapS = slopeNormalArr.wrapT = THREE.RepeatWrapping;
  slopeNormalArr.needsUpdate = true;
  const negXScene = new THREE.Scene();
  negXScene.background = new THREE.Color(0x000000);
  const negXDir = new THREE.DirectionalLight(0xffffff, 2.5);
  negXScene.add(negXDir);
  const negXMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
  applyTriplanarSplat(negXMat, {
    albedoArray: slopeAlbedoArr,
    normalArray: slopeNormalArr,
    splatWeights: [1, 0, 0, 0],
    worldScale: 1,
    normalStrength: 1,
  });
  const negXPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4), negXMat);
  negXPlane.rotation.y = -Math.PI / 2;
  negXScene.add(negXPlane);
  const negXCam = new THREE.PerspectiveCamera(45, W / H, 0.1, 30);
  negXCam.position.set(-3.2, 0, 0);
  negXCam.lookAt(0, 0, 0);
  negXDir.position.set(-1, 0, 1);
  const triNegXBrightRgb = renderOne(negXScene, negXCam);
  negXDir.position.set(-1, 0, -1);
  const triNegXDimRgb = renderOne(negXScene, negXCam);
  negXPlane.geometry.dispose();
  negXMat.dispose();
  slopeAlbedoArr.dispose();
  slopeNormalArr.dispose();

  const iridScene = new THREE.Scene();
  iridScene.background = new THREE.Color(0x101418);
  iridScene.environment = boxProbe.texture;
  addLights(iridScene);
  const iridPlain = new THREE.MeshPhysicalMaterial({
    color: 0x222630,
    roughness: 0.18,
    metalness: 0.3,
  });
  const iridMat = new THREE.MeshPhysicalMaterial({
    color: 0x222630,
    roughness: 0.18,
    metalness: 0.3,
    iridescence: 1.0,
    iridescenceIOR: 1.38,
    iridescenceThicknessMinimum: 180,
    iridescenceThicknessMaximum: 560,
  });
  patchIridescence(iridMat, { outsideIOR: 1.0, spectralOrders: 2, intensityBoost: 1.25 });
  const iridMesh = new THREE.Mesh(triGeo, iridPlain);
  iridMesh.position.set(0, 0.4, 0);
  iridScene.add(iridMesh);
  const iridPlainRgb = renderOne(iridScene, cam);
  iridMesh.material = iridMat;
  const iridRgb = renderOne(iridScene, cam);
  nonFinite += countNonFinite(sharedRenderer, iridScene, cam);

  const windScene = new THREE.Scene();
  windScene.background = new THREE.Color(0x1c2630);
  addLights(windScene, true);
  const floorGeo = new THREE.PlaneGeometry(8, 8);
  const floorMat = new THREE.MeshStandardMaterial({ color: 0xb8b2a6, roughness: 0.85 });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  windScene.add(floor);
  const leafGeo = new THREE.BoxGeometry(0.85, 2.0, 0.85, 2, 10, 2);
  leafGeo.translate(0, 1.0, 0);
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x3b8f42, roughness: 0.65 });
  const leafMesh = new THREE.Mesh(leafGeo, leafMat);
  leafMesh.castShadow = true;
  leafMesh.receiveShadow = true;
  windScene.add(leafMesh);
  const windHandle = applyFoliageWind(leafMat, {
    strength: 0.75,
    speed: 2.2,
    heightScale: 2.0,
    anchorY: 0,
    syncShadows: leafMesh,
  });
  const windCam = new THREE.PerspectiveCamera(45, W / H, 0.1, 40);
  windCam.position.set(1.5, 2.2, 3.8);
  windCam.lookAt(0, 0.6, 0);
  windHandle.update(0);
  const windT0A = renderOne(windScene, windCam);
  windHandle.update(1.2);
  const windT12 = renderOne(windScene, windCam);
  nonFinite += countNonFinite(sharedRenderer, windScene, windCam);
  windHandle.update(0);
  const windT0B = renderOne(windScene, windCam);

  const hasShadowSync = Boolean(windHandle.shadows && leafMesh.customDepthMaterial);
  windHandle.dispose();
  leafGeo.dispose();
  leafMat.dispose();
  floorGeo.dispose();
  floorMat.dispose();
  iridPlain.dispose();
  iridMat.dispose();
  triPlainMat.dispose();
  triMat.dispose();
  triGeo.dispose();
  arrTex.dispose();
  pomBaseMat.dispose();
  pomMat.dispose();
  planeGeo.dispose();
  baseMat.dispose();
  stackedMat.dispose();
  geo.dispose();
  maps.dispose();
  boxProbe.dispose();
  roomGeo.dispose();
  roomMat.dispose();

  return {
    w: W,
    h: H,
    nonFinite,
    checkShaderErrors: sharedRenderer.debug.checkShaderErrors,
    hookIds,
    hasShadowSync,
    baseRgb,
    stackedT0A,
    stackedT18,
    stackedT0B,
    pomFlatRgb,
    pomRgb,
    triPlainRgb,
    triRgb,
    triNegXBrightRgb,
    triNegXDimRgb,
    iridPlainRgb,
    iridRgb,
    windT0A,
    windT12,
    windT0B,
    ...drainDiag(sharedRenderer),
  };
}

function verifyCalibratedPbrAndExtendedChunks() {
  resetDiag(sharedRenderer);
  let nonFinite = 0;
  const env = createEnvironment(sharedRenderer, { preset: "studio" });
  const cam = new THREE.PerspectiveCamera(42, W / H, 0.1, 40);
  cam.position.set(0, 0.5, 3.0);
  cam.lookAt(0, 0, 0);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x16191f);
  scene.environment = env.texture;
  addLights(scene);

  const sphereGeo = new THREE.SphereGeometry(0.95, 32, 24);
  const mesh = new THREE.Mesh(sphereGeo, new THREE.MeshStandardMaterial());
  scene.add(mesh);

  const calibratedRgbs: Record<string, string> = {};
  for (const name of ["Gold", "Diamond", "Brick"] as const) {
    const m = createCalibratedMaterial(name);
    mesh.material = m;
    calibratedRgbs[name] = renderOne(scene, cam);
    nonFinite += countNonFinite(sharedRenderer, scene, cam);
    m.dispose();
  }

  const carPaint = createCarPaintMaterial({ color: "#b81d24", flakeTextureSize: 64 });
  mesh.material = carPaint;
  const carPaintRgb = renderOne(scene, cam);
  nonFinite += countNonFinite(sharedRenderer, scene, cam);
  carPaint.normalMap?.dispose();
  carPaint.dispose();

  const macroRgbs: Record<string, string> = {};
  for (const kind of ["cloth", "wood", "metal", "paper"] as const) {
    const m = createMacroMaterial(kind, { textureSize: 64 });
    mesh.material = m;
    macroRgbs[kind] = renderOne(scene, cam);
    nonFinite += countNonFinite(sharedRenderer, scene, cam);
    m.map?.dispose();
    m.normalMap?.dispose();
    m.roughnessMap?.dispose();
    m.dispose();
  }

  const chunkScene = new THREE.Scene();
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  ortho.position.z = 1;
  const chunkMat = createShaderMaterial({
    chunks: [...EXTENDED_GLSL_CHUNK_IDS],
    fragmentShader: `
      in vec2 vUv;
      out vec4 fragColor;
      void main() {
        vec2 g2;
        vec3 g3;
        float p2 = psrdnoise(vUv * 4.0 + vec2(uTime * 0.25, 0.0), vec2(4.0), uTime * 0.4, g2);
        float p3 = psrdnoise(vec3(vUv * 3.0, uTime * 0.2), vec3(3.0), 0.3, g3);
        float per = fsPeriodicFbm(vec3(vUv * 4.0, uTime * 0.5), 4, 3);
        vec3 wind = fsWangWindTurbulence(vec3(vUv * 4.0, 0.5), uTime, vec2(1.0, 0.3), 0.8);
        vec3 nBump = fsMikkelsenPerturbNormal(vec3(vUv, p2 * 0.2), vec3(0.0, 0.0, 1.0), p2 + per, 0.5, 1.0);
        vec3 nTrans = fsAstraTransformNormal(mat3(1.2, 0.1, 0.0, 0.0, 0.9, 0.1, 0.0, 0.0, 1.1), nBump);
        vec3 col = clamp(vec3(0.5 + 0.3 * p2 + 0.2 * p3, 0.5 + 0.35 * per + 0.15 * wind.x, 0.5 + 0.3 * nTrans.z + 0.2 * length(g2 + g3.xy)), 0.05, 0.98);
        fragColor = vec4(col, 1.0);
      }
    `,
  });
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  chunkScene.add(new THREE.Mesh(quadGeo, chunkMat.material));
  chunkMat.update(0);
  const chunksT0A = renderOne(chunkScene, ortho);
  chunkMat.update(1.5);
  const chunksT15 = renderOne(chunkScene, ortho);
  nonFinite += countNonFinite(sharedRenderer, chunkScene, ortho);
  chunkMat.update(0);
  const chunksT0B = renderOne(chunkScene, ortho);

  chunkMat.dispose();
  quadGeo.dispose();
  sphereGeo.dispose();
  env.dispose();

  return {
    w: W,
    h: H,
    nonFinite,
    extendedChunkCount: EXTENDED_GLSL_CHUNK_IDS.length,
    calibratedRgbs,
    carPaintRgb,
    macroRgbs,
    chunksT0A,
    chunksT15,
    chunksT0B,
    ...drainDiag(sharedRenderer),
  };
}

function verifyFftOcean() {
  resetDiag(sharedRenderer);
  let nonFinite = 0;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x88b4dc);
  const cam = new THREE.PerspectiveCamera(50, W / H, 0.2, 300);
  cam.position.set(0, 5.5, 16);
  cam.lookAt(0, 0, -10);

  const ocean = createFftOcean(sharedRenderer, {
    quality: "photoreal",
    size: 120,
    windSpeed: 11,
    choppiness: 1.45,
    sunDir: [0.45, 0.38, -0.8],
  });
  scene.add(ocean.mesh);

  ocean.update(0);
  const rgbT0A = renderOne(scene, cam);
  ocean.update(2.5);
  const rgbT25 = renderOne(scene, cam);
  nonFinite += countNonFinite(sharedRenderer, scene, cam);

  const probeN = 64;
  const probeRT = new THREE.WebGLRenderTarget(probeN, probeN, {
    format: THREE.RGBAFormat,
    type: THREE.FloatType,
    depthBuffer: false,
  });
  const probeScene = new THREE.Scene();
  const probeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const probeGeo = new THREE.PlaneGeometry(2, 2);
  const probeMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uTex: { value: ocean.material.uniforms.uDisp0.value } },
    vertexShader: "out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader:
      "precision highp float; uniform sampler2D uTex; in vec2 vUv; out vec4 fragColor; void main(){ fragColor = texture(uTex, vUv); }",
  });
  probeScene.add(new THREE.Mesh(probeGeo, probeMat));
  sharedRenderer.setRenderTarget(probeRT);
  sharedRenderer.render(probeScene, probeCam);
  const dispBuf = new Float32Array(probeN * probeN * 4);
  sharedRenderer.readRenderTargetPixels(probeRT, 0, 0, probeN, probeN, dispBuf);
  sharedRenderer.setRenderTarget(null);
  probeRT.dispose();
  probeGeo.dispose();
  probeMat.dispose();
  const pairs: { dy: number; foam: number }[] = [];
  for (let i = 0; i < dispBuf.length; i += 4) {
    pairs.push({ dy: dispBuf[i + 1]!, foam: dispBuf[i + 3]! });
  }
  pairs.sort((a, b) => a.dy - b.dy);
  const band = Math.max(1, Math.floor(pairs.length * 0.15));
  let troughFoamSum = 0;
  let crestFoamSum = 0;
  for (let i = 0; i < band; i++) {
    troughFoamSum += pairs[i]!.foam;
    crestFoamSum += pairs[pairs.length - 1 - i]!.foam;
  }
  const troughFoamMean = troughFoamSum / band;
  const crestFoamMean = crestFoamSum / band;

  ocean.update(5.0);
  const rgbT50 = renderOne(scene, cam);
  ocean.update(0);
  const rgbT0B = renderOne(scene, cam);

  const hSample = ocean.sampleHeight(2.5, -4.0, 2.5);
  const cascadeCount = ocean.cascadeCount;
  const fftSize = ocean.fftSize;
  ocean.dispose();
  ocean.update(1.0);

  return {
    w: W,
    h: H,
    nonFinite,
    cascadeCount,
    fftSize,
    hSampleFinite: Number.isFinite(hSample),
    crestFoamMean,
    troughFoamMean,
    rgbT0A,
    rgbT25,
    rgbT50,
    rgbT0B,
    ...drainDiag(sharedRenderer),
  };
}

function verifyVolumetricVfx() {
  resetDiag(sharedRenderer);
  let nonFinite = 0;
  const cam = new THREE.PerspectiveCamera(45, W / H, 0.1, 50);
  cam.position.set(0, 0.8, 3.6);
  cam.lookAt(0, 0.5, 0);

  const fireScene = new THREE.Scene();
  fireScene.background = new THREE.Color(0x06080c);
  const fire = createVolumetricFire({ width: 1.4, height: 2.0, depth: 1.4, intensity: 1.6, steps: 20 });
  fire.mesh.position.set(0, 0.6, 0);
  fireScene.add(fire.mesh);
  fire.update(0.3);
  const fireA = renderOne(fireScene, cam);
  fire.update(1.7);
  const fireMid = renderOne(fireScene, cam);
  nonFinite += countNonFinite(sharedRenderer, fireScene, cam);
  fire.update(0.3);
  const fireB = renderOne(fireScene, cam);
  fire.dispose();

  const expScene = new THREE.Scene();
  expScene.background = new THREE.Color(0x080a0f);
  const exp = createVolumetricExplosion({
    origin: [0, 0.5, 0],
    triggerAt: 0,
    duration: 2.5,
    radius: 1.6,
    steps: 20,
    emberCount: 40,
  });
  expScene.add(exp.group);
  exp.at(0.4);
  const expA = renderOne(expScene, cam);
  exp.at(1.4);
  const expMid = renderOne(expScene, cam);
  nonFinite += countNonFinite(sharedRenderer, expScene, cam);
  exp.at(0.4);
  const expB = renderOne(expScene, cam);
  exp.dispose();

  const arcScene = new THREE.Scene();
  arcScene.background = new THREE.Color(0x05070c);
  const arc = createElectricalArc({
    start: [-1.4, 0.5, 0],
    end: [1.4, 0.5, 0],
    width: 0.08,
    branches: 3,
    intensity: 2.2,
  });
  arcScene.add(arc.mesh);
  arc.update(0.1);
  const arcA = renderOne(arcScene, cam);
  arc.update(0.65);
  const arcMid = renderOne(arcScene, cam);
  nonFinite += countNonFinite(sharedRenderer, arcScene, cam);
  arc.update(0.1);
  const arcB = renderOne(arcScene, cam);
  arc.dispose();

  const raysScene = new THREE.Scene();
  raysScene.background = new THREE.Color(0x020b14);
  const rays = createUnderwaterGodRays({
    width: 14,
    height: 10,
    depth: 14,
    waterSurfaceY: 4.5,
    sunDir: [0.15, 0.72, 0.68],
    causticScale: 0.48,
    intensity: 5.5,
  });
  rays.mesh.position.set(0, -0.5, -2.0);
  raysScene.add(rays.mesh);
  const raysCam = new THREE.PerspectiveCamera(50, W / H, 0.1, 60);
  raysCam.position.set(0, -1.5, 4.0);
  raysCam.lookAt(0, 1.5, -4.0);
  rays.update(0.2);
  const raysA = renderOne(raysScene, raysCam);
  rays.update(1.9);
  const raysMid = renderOne(raysScene, raysCam);
  nonFinite += countNonFinite(sharedRenderer, raysScene, raysCam);
  rays.update(0.2);
  const raysB = renderOne(raysScene, raysCam);
  rays.dispose();

  const texPack = createProceduralVfxTextures({ size: 64 });
  const texScene = new THREE.Scene();
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  ortho.position.z = 1;
  const texMat = new THREE.MeshBasicMaterial({ map: texPack.noiseTexture });
  const quadGeo = new THREE.PlaneGeometry(1, 2);
  const leftQuad = new THREE.Mesh(quadGeo, texMat);
  leftQuad.position.x = -0.5;
  const flowMat = new THREE.MeshBasicMaterial({ map: texPack.flowmapTexture });
  const rightQuad = new THREE.Mesh(quadGeo, flowMat);
  rightQuad.position.x = 0.5;
  texScene.add(leftQuad, rightQuad);
  const vfxTexRgb = renderOne(texScene, ortho);
  nonFinite += countNonFinite(sharedRenderer, texScene, ortho);
  texMat.dispose();
  flowMat.dispose();
  quadGeo.dispose();
  texPack.dispose();

  return {
    w: W,
    h: H,
    nonFinite,
    fireA,
    fireMid,
    fireB,
    expA,
    expMid,
    expB,
    arcA,
    arcMid,
    arcB,
    raysA,
    raysMid,
    raysB,
    vfxTexRgb,
    ...drainDiag(sharedRenderer),
  };
}

async function verifyNatureDecalsVdb() {
  resetDiag(sharedRenderer);
  let nonFinite = 0;

  const grassScene = new THREE.Scene();
  grassScene.background = new THREE.Color(0x557799);
  addLights(grassScene, true);
  const gFloorGeo = new THREE.PlaneGeometry(10, 10);
  const gFloorMat = new THREE.MeshStandardMaterial({ color: 0x3b3328, roughness: 0.9 });
  const gFloor = new THREE.Mesh(gFloorGeo, gFloorMat);
  gFloor.rotation.x = -Math.PI / 2;
  gFloor.receiveShadow = true;
  grassScene.add(gFloor);
  const grass = createGrassField({
    nearCount: 500,
    farCount: 300,
    nearRadius: 2.5,
    farRadius: 5.5,
    bladeHeight: 0.55,
    bladeWidth: 0.06,
    windStrength: 0.55,
    castShadow: true,
    receiveShadow: true,
  });
  grassScene.add(grass.group);
  const grassCam = new THREE.PerspectiveCamera(48, W / H, 0.1, 50);
  grassCam.position.set(0, 1.35, 3.0);
  grassCam.lookAt(0, 0.2, 0);
  grass.update(0);
  const grassT0A = renderOne(grassScene, grassCam);
  grass.update(1.4);
  const grassT14 = renderOne(grassScene, grassCam);
  grass.setTramplers([{ position: [0, 0, 0.5], radius: 1.4 }]);
  grass.update(0);
  const grassTrampled = renderOne(grassScene, grassCam);
  nonFinite += countNonFinite(sharedRenderer, grassScene, grassCam);
  grass.setTramplers([]);
  grass.update(0);
  const grassT0B = renderOne(grassScene, grassCam);
  grass.dispose();
  gFloorGeo.dispose();
  gFloorMat.dispose();

  const forestScene = new THREE.Scene();
  forestScene.background = new THREE.Color(0x6b93b8);
  addLights(forestScene);
  sharedRenderer.setSize(W, H, false);
  const vpBeforeForest = new THREE.Vector4();
  sharedRenderer.getViewport(vpBeforeForest);
  const forest = createForest({
    renderer: sharedRenderer,
    preset: "Oak Medium",
    count: 6,
    radius: 14,
    innerClearRadius: 2,
    impostorDistance: 12,
    impostorGridSize: 4,
    impostorAtlasSize: 256,
    seed: 7,
  });
  await forest.ready();
  const vpAfterForest = new THREE.Vector4();
  sharedRenderer.getViewport(vpAfterForest);
  const forestPreservedViewport =
    vpAfterForest.equals(vpBeforeForest) && !sharedRenderer.getScissorTest();
  forestScene.add(forest.group);
  const fNearCam = new THREE.PerspectiveCamera(50, W / H, 0.2, 200);
  fNearCam.position.set(0, 5, 16);
  fNearCam.lookAt(0, 3, 0);
  forest.update(0.5);
  const forestNearRgb = renderOne(forestScene, fNearCam);
  const fFarCam = new THREE.PerspectiveCamera(50, W / H, 0.2, 200);
  fFarCam.position.set(0, 12, 42);
  fFarCam.lookAt(0, 3, 0);
  const forestFarRgb = renderOne(forestScene, fFarCam);
  const prevBg = forestScene.background;
  forestScene.background = new THREE.Color(0x000000);
  forest.branches.visible = false;
  const forestImpostorRgb = renderOne(forestScene, fFarCam);
  forest.branches.visible = true;
  forestScene.background = prevBg;
  nonFinite += countNonFinite(sharedRenderer, forestScene, fNearCam);
  nonFinite += countNonFinite(sharedRenderer, forestScene, fFarCam);
  const forestCount = forest.instanceCount;
  forest.dispose();

  const decalScene = new THREE.Scene();
  decalScene.background = new THREE.Color(0x181c22);
  addLights(decalScene);
  const boxGeo = new THREE.BoxGeometry(2.0, 2.0, 2.0, 4, 4, 4);
  const boxMat = new THREE.MeshStandardMaterial({ color: 0xc8c4bc, roughness: 0.75 });
  const targetBox = new THREE.Mesh(boxGeo, boxMat);
  decalScene.add(targetBox);
  const dCam = new THREE.PerspectiveCamera(45, W / H, 0.1, 30);
  dCam.position.set(0, 0.2, 3.6);
  dCam.lookAt(0, 0, 0);
  const decalBareRgb = renderOne(decalScene, dCam);
  const pool = createDecalPool({ maxDecals: 8, textureSize: 64 });
  decalScene.add(pool.group);
  pool.stamp(targetBox, [0, 0.2, 1.0], [0, 0, 1], [1.1, 1.1, 0.6], { kind: "scorch", opacity: 0.95 });
  const standaloneGeo = createDecalGeometry(targetBox, [0.4, -0.3, 1.0], [0, 0, 1], [0.7, 0.7, 0.5]);
  const standaloneMat = new THREE.MeshBasicMaterial({ color: 0xaa2222, polygonOffset: true, polygonOffsetFactor: -4 });
  const standaloneMesh = new THREE.Mesh(standaloneGeo, standaloneMat);
  decalScene.add(standaloneMesh);
  const decalStampedRgb = renderOne(decalScene, dCam);
  const decalVerts = standaloneGeo.getAttribute("position").count;
  nonFinite += countNonFinite(sharedRenderer, decalScene, dCam);
  pool.dispose();
  standaloneGeo.dispose();
  standaloneMat.dispose();
  boxGeo.dispose();
  boxMat.dispose();

  const shatterScene = new THREE.Scene();
  shatterScene.background = new THREE.Color(0x161a20);
  addLights(shatterScene);
  const paneGeo = new THREE.BoxGeometry(2.0, 2.0, 0.12);
  const paneMat = new THREE.MeshStandardMaterial({ color: 0x7ec0e8, roughness: 0.25, metalness: 0.1 });
  const pane = new THREE.Mesh(paneGeo, paneMat);
  const shattered = shatterMesh(pane, {
    impactPoint: [0, 0, 0],
    impactNormal: [0, 0, 1],
    impulse: 4.5,
    triggerAt: 0,
    seed: 13,
  });
  shatterScene.add(shattered.group);
  shattered.at(0);
  const shatterT0A = renderOne(shatterScene, dCam);
  shattered.at(0.35);
  const shatterT35 = renderOne(shatterScene, dCam);
  nonFinite += countNonFinite(sharedRenderer, shatterScene, dCam);
  shattered.at(0);
  const shatterT0B = renderOne(shatterScene, dCam);
  const shardCount = shattered.shards.length;
  shattered.dispose();
  paneGeo.dispose();
  paneMat.dispose();

  const dim = 16;
  const voxels = new Float32Array(dim * dim * dim);
  for (let z = 0; z < dim; z++) {
    for (let y = 0; y < dim; y++) {
      for (let x = 0; x < dim; x++) {
        const dx = (x / (dim - 1)) * 2 - 1;
        const dy = (y / (dim - 1)) * 2 - 1;
        const dz = (z / (dim - 1)) * 2 - 1;
        const r = Math.hypot(dx, dy, dz);
        voxels[(z * dim + y) * dim + x] = r < 0.78 ? Math.max(0, 1 - r / 0.78) : 0;
      }
    }
  }
  const srcTex = new THREE.Data3DTexture(voxels, dim, dim, dim);
  srcTex.format = THREE.RedFormat;
  srcTex.type = THREE.FloatType;
  srcTex.needsUpdate = true;
  const exporter = new VDBExporter();
  const vdbBuf: ArrayBuffer = exporter.parse({ name: "density", texture: srcTex });
  srcTex.dispose();

  const vdbScene = new THREE.Scene();
  vdbScene.background = new THREE.Color(0x04060a);
  const vdb = createVdbVolume(vdbBuf, {
    densityScale: 6.0,
    extinction: 1.6,
    scatteringAlbedo: 0xf4eee6,
    sunColor: 0xffeacc,
    sunIntensity: 6.0,
    ambientColor: 0x88aacc,
    steps: 24,
    lightSteps: 6,
    scale: 2.2,
    drift: [0.25, 0.1, 0],
  });
  await vdb.ready();
  vdb.mesh.position.set(0, 0, 0);
  vdb.mesh.scale.set(2.2, 2.2, 2.2);
  vdbScene.add(vdb.mesh);
  const vdbCam = new THREE.PerspectiveCamera(45, W / H, 0.1, 40);
  vdbCam.position.set(0, 0.3, 3.6);
  vdbCam.lookAt(0, 0, 0);
  vdb.at(0);
  const vdbT0A = renderOne(vdbScene, vdbCam);
  vdb.at(1.2);
  const vdbT12 = renderOne(vdbScene, vdbCam);
  nonFinite += countNonFinite(sharedRenderer, vdbScene, vdbCam);
  vdb.at(0);
  const vdbT0B = renderOne(vdbScene, vdbCam);
  const vdbGridCount = vdb.grids.length;
  vdb.dispose();
  vdb.at(0.5);

  const emisTex = new THREE.Data3DTexture(voxels, dim, dim, dim);
  emisTex.format = THREE.RedFormat;
  emisTex.type = THREE.FloatType;
  emisTex.needsUpdate = true;
  const emisVdbBuf: ArrayBuffer = exporter.parse({ name: "temperature", texture: emisTex });
  emisTex.dispose();
  const emisVdb = createVdbVolume(emisVdbBuf, {
    emissionScale: 3.5,
    blackbody: true,
    steps: 24,
    lightSteps: 4,
    scale: 2.2,
  });
  await emisVdb.ready();
  emisVdb.mesh.position.set(0, 0, 0);
  emisVdb.mesh.scale.set(2.2, 2.2, 2.2);
  vdbScene.add(emisVdb.mesh);
  emisVdb.at(0);
  const vdbEmisOnlyRgb = renderOne(vdbScene, vdbCam);
  const vdbEmisOnlyState = {
    hasDensity: emisVdb.material.uniforms.uHasDensity.value as number,
    hasEmission: emisVdb.material.uniforms.uHasEmission.value as number,
    premultipliedAlpha: emisVdb.material.premultipliedAlpha,
  };
  emisVdb.dispose();

  const makeVdbFrameUrl = (cx: number, gain: number): string => {
    const fVox = new Float32Array(dim * dim * dim);
    for (let z = 0; z < dim; z++) {
      for (let y = 0; y < dim; y++) {
        for (let x = 0; x < dim; x++) {
          const dx = (x / (dim - 1)) * 2 - 1 - cx;
          const dy = (y / (dim - 1)) * 2 - 1;
          const dz = (z / (dim - 1)) * 2 - 1;
          const r = Math.hypot(dx, dy, dz);
          fVox[(z * dim + y) * dim + x] = r < 0.55 ? Math.max(0, 1 - r / 0.55) * gain : 0;
        }
      }
    }
    const t3 = new THREE.Data3DTexture(fVox, dim, dim, dim);
    t3.format = THREE.RedFormat;
    t3.type = THREE.FloatType;
    t3.needsUpdate = true;
    const buf: ArrayBuffer = exporter.parse({ name: "density", texture: t3 });
    t3.dispose();
    return URL.createObjectURL(new Blob([buf], { type: "application/octet-stream" }));
  };
  const seqUrls = [makeVdbFrameUrl(-0.35, 0.7), makeVdbFrameUrl(0.0, 0.9), makeVdbFrameUrl(0.35, 1.0)];
  let vdbSeqT0A = "";
  let vdbSeqT2 = "";
  let vdbSeqT0B = "";
  let vdbSeqLowT2 = "";
  let vdbSeqLowT0 = "";
  try {
    const manifest = { fps: 10, frames: seqUrls };
    const seqPre = createVdbVolume(manifest, {
      fps: 10,
      workerLimit: 0,
      densityScale: 7.0,
      extinction: 1.6,
      scatteringAlbedo: 0xf4eee6,
      sunColor: 0xffeacc,
      sunIntensity: 6.0,
      ambientColor: 0x88aacc,
      steps: 20,
      lightSteps: 4,
      scale: 2.2,
    });
    await seqPre.ready();
    seqPre.mesh.position.set(0, 0, 0);
    seqPre.mesh.scale.set(2.2, 2.2, 2.2);
    vdbScene.add(seqPre.mesh);
    seqPre.at(0);
    vdbSeqT0A = renderOne(vdbScene, vdbCam);
    seqPre.at(0.2);
    vdbSeqT2 = renderOne(vdbScene, vdbCam);
    seqPre.at(0);
    vdbSeqT0B = renderOne(vdbScene, vdbCam);
    seqPre.dispose();

    const seqLow = createVdbVolume(manifest, {
      fps: 10,
      workerLimit: 0,
      preloadAll: false,
      cacheSize: 1,
      densityScale: 7.0,
      extinction: 1.6,
      scatteringAlbedo: 0xf4eee6,
      sunColor: 0xffeacc,
      sunIntensity: 6.0,
      ambientColor: 0x88aacc,
      steps: 20,
      lightSteps: 4,
      scale: 2.2,
    });
    await seqLow.ready();
    seqLow.mesh.position.set(0, 0, 0);
    seqLow.mesh.scale.set(2.2, 2.2, 2.2);
    vdbScene.add(seqLow.mesh);
    await seqLow.seekAsync(0.2);
    vdbSeqLowT2 = renderOne(vdbScene, vdbCam);
    await seqLow.seekAsync(0);
    vdbSeqLowT0 = renderOne(vdbScene, vdbCam);
    seqLow.dispose();
  } finally {
    for (const u of seqUrls) URL.revokeObjectURL(u);
  }

  return {
    w: W,
    h: H,
    nonFinite,
    grassT0A,
    grassT14,
    grassTrampled,
    grassT0B,
    forestCount,
    forestPreservedViewport,
    forestNearRgb,
    forestFarRgb,
    forestImpostorRgb,
    decalVerts,
    decalBareRgb,
    decalStampedRgb,
    shardCount,
    shatterT0A,
    shatterT35,
    shatterT0B,
    vdbGridCount,
    vdbT0A,
    vdbT12,
    vdbT0B,
    vdbEmisOnlyRgb,
    vdbEmisOnlyState,
    vdbSeqT0A,
    vdbSeqT2,
    vdbSeqT0B,
    vdbSeqLowT2,
    vdbSeqLowT0,
    ...drainDiag(sharedRenderer),
  };
}

function verifySurfacesAndParticles() {
  resetDiag(sharedRenderer);
  let nonFinite = 0;

  const wetScene = new THREE.Scene();
  wetScene.background = new THREE.Color(0x162230);
  addLights(wetScene);
  const wetMaps = makePatternMaps(6);
  const beaconGeo = new THREE.PlaneGeometry(8, 5);
  const beaconMat = new THREE.MeshBasicMaterial({ map: wetMaps.map });
  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(0, 2.4, -2.2);
  wetScene.add(beacon);
  const wet = createWetGround({
    width: 10,
    depth: 10,
    strength: 0.95,
    smear: 0.015,
    rippleStrength: 0.95,
    rippleSpeed: 2.2,
    res: 128,
    puddleThreshold: 0.05,
  });
  wetScene.add(wet.mesh);
  const wetCam = new THREE.PerspectiveCamera(48, W / H, 0.1, 50);
  wetCam.position.set(0, 1.0, 3.2);
  wetCam.lookAt(0, -0.2, -1.0);
  wet.update(0);
  const wetT0A = renderOne(wetScene, wetCam);
  wet.update(1.5);
  const wetT15 = renderOne(wetScene, wetCam);
  nonFinite += countNonFinite(sharedRenderer, wetScene, wetCam);
  wet.update(0);
  const wetT0B = renderOne(wetScene, wetCam);
  wet.dispose();
  beaconGeo.dispose();
  beaconMat.dispose();
  wetMaps.dispose();

  const riverScene = new THREE.Scene();
  riverScene.background = new THREE.Color(0x7ca2c8);
  const river = createAnalyticWater({ flowMode: "river", size: 24, segments: 64, foamAmount: 0.5 });
  riverScene.add(river.mesh);
  const wCam = new THREE.PerspectiveCamera(50, W / H, 0.1, 100);
  wCam.position.set(0, 3.2, 7.5);
  wCam.lookAt(0, 0, 0);
  river.update(0.6);
  const riverClean = renderOne(riverScene, wCam);
  river.addImpactRing(0, 0.8, 0.1, 1.8);
  river.update(0.6);
  const riverRingA = renderOne(riverScene, wCam);
  river.update(1.6);
  const riverRingMid = renderOne(riverScene, wCam);
  nonFinite += countNonFinite(sharedRenderer, riverScene, wCam);
  river.update(0.6);
  const riverRingB = renderOne(riverScene, wCam);
  river.dispose();

  const fallScene = new THREE.Scene();
  fallScene.background = new THREE.Color(0x557799);
  const waterfall = createAnalyticWater({ flowMode: "waterfall", size: 12, segments: 48, foamAmount: 0.8 });
  waterfall.mesh.rotation.x = 0;
  fallScene.add(waterfall.mesh);
  const fCam = new THREE.PerspectiveCamera(48, W / H, 0.1, 60);
  fCam.position.set(0, 0, 9);
  fCam.lookAt(0, 0, 0);
  waterfall.update(0.2);
  const fallA = renderOne(fallScene, fCam);
  waterfall.update(1.4);
  const fallMid = renderOne(fallScene, fCam);
  nonFinite += countNonFinite(sharedRenderer, fallScene, fCam);
  waterfall.update(0.2);
  const fallB = renderOne(fallScene, fCam);
  waterfall.dispose();

  const rgScene = new THREE.Scene();
  rgScene.background = new THREE.Color(0x121b26);
  const rgHandle = createRainGlassMaterial({ dropDensity: 16, streakDensity: 7, intensity: 1.2 });
  const rgGeo = new THREE.PlaneGeometry(3.2, 2.2);
  rgScene.add(new THREE.Mesh(rgGeo, rgHandle.material));
  const rgCam = new THREE.PerspectiveCamera(45, W / H, 0.1, 20);
  rgCam.position.set(0, 0, 2.6);
  rgHandle.update(0.3);
  const rgA = renderOne(rgScene, rgCam);
  rgHandle.update(1.8);
  const rgMid = renderOne(rgScene, rgCam);
  nonFinite += countNonFinite(sharedRenderer, rgScene, rgCam);
  rgHandle.update(0.3);
  const rgB = renderOne(rgScene, rgCam);
  rgHandle.dispose();
  rgGeo.dispose();

  const winScene = new THREE.Scene();
  winScene.background = new THREE.Color(0x0b1018);
  addLights(winScene);
  const win = createInteriorWindowMaterial({ litRatio: 1.0, planeSize: [2.4, 1.8], depth: 1.5 });
  const winGeo = new THREE.PlaneGeometry(2.4, 1.8);
  winScene.add(new THREE.Mesh(winGeo, win.material));
  const winLitRgb = renderOne(winScene, rgCam);
  nonFinite += countNonFinite(sharedRenderer, winScene, rgCam);
  win.setLitRatio(0.0);
  const winDarkRgb = renderOne(winScene, rgCam);
  win.dispose();
  winGeo.dispose();

  const curlTex = createCurlNoiseTexture3D(16, { seed: 7 });
  const curlScene = new THREE.Scene();
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  ortho.position.z = 1;
  const curlMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uCurl: { value: curlTex } },
    vertexShader: `out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `precision highp float; precision highp sampler3D; uniform sampler3D uCurl; in vec2 vUv; out vec4 fragColor; void main() { vec3 c = texture(uCurl, vec3(vUv, 0.5)).rgb; fragColor = vec4(clamp(c * 0.25 + 0.5, 0.0, 1.0), 1.0); }`,
  });
  const qGeo = new THREE.PlaneGeometry(2, 2);
  curlScene.add(new THREE.Mesh(qGeo, curlMat));
  const curlRgb = renderOne(curlScene, ortho);
  nonFinite += countNonFinite(sharedRenderer, curlScene, ortho);
  curlMat.dispose();
  qGeo.dispose();
  curlTex.dispose();

  const rainScene = new THREE.Scene();
  rainScene.background = new THREE.Color(0x080c14);
  const rain = createRainSheet({
    count: 600,
    bounds: [8, 6, 8],
    streakWidth: 0.025,
    streakLength: 0.55,
    opacity: 0.85,
    ambientIntensity: 0.9,
    roofBoxes: [{ min: [-1, 1.5, -1], max: [1, 2.2, 1] }],
    headlights: [{ position: [0, 0.5, 4], direction: [0, -0.1, -1], intensity: 3.0, range: 12 }],
  });
  rainScene.add(rain.mesh);
  const rainCam = new THREE.PerspectiveCamera(50, W / H, 0.1, 40);
  rainCam.position.set(0, 0.8, 4.5);
  rainCam.lookAt(0, 0.5, 0);
  rain.update(0.1, rainCam);
  const rainA = renderOne(rainScene, rainCam);
  rain.update(0.9, rainCam);
  const rainMid = renderOne(rainScene, rainCam);
  nonFinite += countNonFinite(sharedRenderer, rainScene, rainCam);
  rain.update(0.1, rainCam);
  const rainB = renderOne(rainScene, rainCam);
  rain.dispose();

  return {
    w: W,
    h: H,
    nonFinite,
    wetT0A,
    wetT15,
    wetT0B,
    riverClean,
    riverRingA,
    riverRingMid,
    riverRingB,
    fallA,
    fallMid,
    fallB,
    rgA,
    rgMid,
    rgB,
    winLitRgb,
    winDarkRgb,
    curlRgb,
    rainA,
    rainMid,
    rainB,
    ...drainDiag(sharedRenderer),
  };
}

function makeIrisTexture(): THREE.DataTexture {
  const s = 64;
  const data = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const dx = x / s - 0.5;
      const dy = y / s - 0.5;
      const r = Math.hypot(dx, dy);
      const i = (y * s + x) * 4;
      if (r < 0.08) {
        data[i] = 14;
        data[i + 1] = 14;
        data[i + 2] = 16;
      } else if (r < 0.24) {
        data[i] = 72;
        data[i + 1] = 138;
        data[i + 2] = 185;
      } else {
        data[i] = 236;
        data[i + 1] = 232;
        data[i + 2] = 228;
      }
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, s, s, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

function makeHairAlphaTexture(): THREE.DataTexture {
  const s = 64;
  const data = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const i = (y * s + x) * 4;
      const strand = Math.sin((x / s) * Math.PI * 16) * 0.5 + 0.5;
      const tipFade = Math.min(1, (y / s) * 2.2);
      const a = Math.round(Math.min(1, (0.35 + 0.65 * strand) * tipFade) * 255);
      data[i] = 120;
      data[i + 1] = 84;
      data[i + 2] = 56;
      data[i + 3] = a;
    }
  }
  const t = new THREE.DataTexture(data, s, s, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

function verifyDigitalHumans() {
  resetDiag(sharedRenderer);
  let nonFinite = 0;
  const env = createEnvironment(sharedRenderer, { preset: "studio" });
  const cam = new THREE.PerspectiveCamera(40, W / H, 0.1, 30);
  cam.position.set(0, 0, 2.8);
  cam.lookAt(0, 0, 0);

  const skinScene = new THREE.Scene();
  skinScene.background = new THREE.Color(0x161820);
  skinScene.environment = env.texture;
  addLights(skinScene);
  const headGeo = new THREE.SphereGeometry(0.85, 32, 24);
  const skinBaseMat = new THREE.MeshStandardMaterial({ color: 0xd8a384, roughness: 0.52 });
  const headMesh = new THREE.Mesh(headGeo, skinBaseMat);
  skinScene.add(headMesh);
  const skinPlainRgb = renderOne(skinScene, cam);

  const skinMat = skinBaseMat.clone();
  const skinHandle = applyRealisticSkin(skinMat, {
    sssStrength: 0.9,
    poreStrength: 0.85,
    sebumStrength: 0.65,
    flush: 0.35,
  });
  headMesh.material = skinMat;
  const skinRgb = renderOne(skinScene, cam);
  nonFinite += countNonFinite(sharedRenderer, skinScene, cam);

  const wetRain = applyWetSkinAndRain(skinMat, { wetness: 0.85, dripStrength: 0.8, dripSpeed: 1.5 });
  wetRain.update(0.2);
  const wetSkinA = renderOne(skinScene, cam);
  wetRain.update(1.4);
  const wetSkinMid = renderOne(skinScene, cam);
  nonFinite += countNonFinite(sharedRenderer, skinScene, cam);
  wetRain.update(0.2);
  const wetSkinB = renderOne(skinScene, cam);
  wetRain.dispose();
  skinHandle.dispose();
  skinMat.dispose();
  skinBaseMat.dispose();

  const eyeScene = new THREE.Scene();
  eyeScene.background = new THREE.Color(0x14161c);
  eyeScene.environment = env.texture;
  addLights(eyeScene);
  const irisTex = makeIrisTexture();
  const eyeMat = new THREE.MeshStandardMaterial({ map: irisTex, roughness: 0.08 });
  const eyeGeo = new THREE.PlaneGeometry(1.7, 1.7);
  const eyeMesh = new THREE.Mesh(eyeGeo, eyeMat);
  eyeScene.add(eyeMesh);
  const eyes = applyRealisticEyes(eyeMesh, {
    irisCenter: [0.5, 0.5],
    irisRadius: 0.24,
    corneaIor: 1.376,
    blinkAoStrength: 0.95,
  });
  eyes.setPupilDilation(0.2);
  eyes.setBlinkOcclusion(0, 0);
  eyes.setSaccade(0.2);
  const eyeOpenRgb = renderOne(eyeScene, cam);
  eyes.setPupilDilation(0.85);
  const eyeDilatedRgb = renderOne(eyeScene, cam);
  eyes.setPupilDilation(0.2);
  eyes.setBlinkOcclusion(1.0, 1.0);
  const eyeBlinkRgb = renderOne(eyeScene, cam);
  eyes.setBlinkOcclusion(0, 0);
  eyes.setSaccade(2.4);
  renderOne(eyeScene, cam);
  eyes.setSaccade(0.2);
  const eyeSeekBackRgb = renderOne(eyeScene, cam);
  nonFinite += countNonFinite(sharedRenderer, eyeScene, cam);
  eyes.dispose();
  eyeMat.dispose();
  eyeGeo.dispose();
  irisTex.dispose();

  const hairScene = new THREE.Scene();
  hairScene.background = new THREE.Color(0x14161c);
  hairScene.environment = env.texture;
  const backLight = new THREE.DirectionalLight(0xfff0d4, 3.8);
  backLight.position.set(0.2, 0.5, -3.5);
  const frontFill = new THREE.DirectionalLight(0xdce8ff, 1.2);
  frontFill.position.set(1.5, 2.0, 3.0);
  hairScene.add(backLight, frontFill);
  const hairTex = makeHairAlphaTexture();
  const hairMat = new THREE.MeshStandardMaterial({
    map: hairTex,
    roughness: 0.45,
    side: THREE.DoubleSide,
  });
  const hairGeo = new THREE.SphereGeometry(0.85, 28, 20);
  const hairMesh = new THREE.Mesh(hairGeo, hairMat);
  hairScene.add(hairMesh);
  const hair = applyRealisticHair(hairMesh, {
    backlitStrength: 0.05,
    configureTransparency: true,
    transparencyMode: "alphaToCoverage",
  });
  const hairAlphaToCoverage = hairMat.alphaToCoverage;
  const hairLowBacklit = renderOne(hairScene, cam);
  hair.setBacklitStrength(1.8);
  const hairHighBacklit = renderOne(hairScene, cam);
  nonFinite += countNonFinite(sharedRenderer, hairScene, cam);
  hair.dispose();
  hairMat.dispose();
  hairGeo.dispose();
  hairTex.dispose();

  const fabricScene = new THREE.Scene();
  fabricScene.background = new THREE.Color(0x14161c);
  fabricScene.environment = env.texture;
  addLights(fabricScene);
  const fabMesh = new THREE.Mesh(headGeo, new THREE.MeshStandardMaterial());
  fabricScene.add(fabMesh);
  const fabricRgbs: Record<string, string> = {};
  for (const kind of ["twill", "plain", "knit", "denim"] as const) {
    const fm = new THREE.MeshPhysicalMaterial({ color: 0x5c6f82, roughness: 0.82 });
    const fh = applyFabricWeave(fm, { kind, repeat: 12, normalScale: 1.2 });
    fabMesh.material = fm;
    fabricRgbs[kind] = renderOne(fabricScene, cam);
    nonFinite += countNonFinite(sharedRenderer, fabricScene, cam);
    fh.dispose();
    fm.dispose();
  }

  const breathScene = new THREE.Scene();
  breathScene.background = new THREE.Color(0x0b1018);
  const actorRoot = new THREE.Group();
  const headBone = new THREE.Object3D();
  headBone.name = "Head";
  actorRoot.add(headBone);
  breathScene.add(actorRoot);
  const breath = createColdBreath(actorRoot, {
    localOffset: [0, 0, 0],
    wind: [0.25, 0.12, 0.05],
    intensity: 1.2,
    breathRate: 0.5,
  });
  const breathCam = new THREE.PerspectiveCamera(45, W / H, 0.1, 20);
  breathCam.position.set(0.25, 0.1, 1.6);
  breathCam.lookAt(0.25, 0.1, 0);
  breath.update(0.6);
  const breathA = renderOne(breathScene, breathCam);
  breath.update(1.3);
  const breathMid = renderOne(breathScene, breathCam);
  nonFinite += countNonFinite(sharedRenderer, breathScene, breathCam);
  breath.update(0.6);
  const breathB = renderOne(breathScene, breathCam);
  breath.dispose();

  headGeo.dispose();
  env.dispose();

  return {
    w: W,
    h: H,
    nonFinite,
    skinPlainRgb,
    skinRgb,
    wetSkinA,
    wetSkinMid,
    wetSkinB,
    eyeOpenRgb,
    eyeDilatedRgb,
    eyeBlinkRgb,
    eyeSeekBackRgb,
    hairAlphaToCoverage,
    hairLowBacklit,
    hairHighBacklit,
    fabricRgbs,
    breathA,
    breathMid,
    breathB,
    ...drainDiag(sharedRenderer),
  };
}

function verifyShutterAndFrame1Lookdev() {
  resetDiag(sharedRenderer);
  let nonFinite = 0;

  const jitters = [0, 1, 2, 3].map((i) => subPixelJitter(i, 4));
  const aperture = cinemaApertureSamples(8, {
    time: 1.25,
    blades: 7,
    anamorphicRatio: 1.8,
    catsEye: 0.35,
  });

  const edgeScene = new THREE.Scene();
  edgeScene.background = new THREE.Color(0x000000);
  const edgeGeo = new THREE.PlaneGeometry(1.8, 1.8);
  const edgeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const edgeMesh = new THREE.Mesh(edgeGeo, edgeMat);
  edgeMesh.rotation.z = 0.42;
  edgeScene.add(edgeMesh);
  const edgeCam = new THREE.PerspectiveCamera(45, W / H, 0.1, 20);
  edgeCam.position.set(0, 0, 3.2);
  const unjittered = renderOne(edgeScene, edgeCam);
  applyCameraSubPixelOffset(edgeCam, W, H, 0, 8);
  const jitter0 = renderOne(edgeScene, edgeCam);
  applyCameraSubPixelOffset(edgeCam, W, H, 3, 8);
  const jitter3 = renderOne(edgeScene, edgeCam);
  clearCameraSubPixelOffset(edgeCam);
  const restored = renderOne(edgeScene, edgeCam);
  edgeGeo.dispose();
  edgeMat.dispose();

  const lookCanvas = makeCanvas(W, H);
  const lookScene = new THREE.Scene();
  lookScene.background = new THREE.Color(0x1c2838);
  const lookCam = new THREE.PerspectiveCamera(45, W / H, 0.1, 60);
  lookCam.position.set(0, 1.4, 3.8);
  lookCam.lookAt(0, 0.6, 0);

  const lookdev = setupLookdev({
    canvas: lookCanvas,
    width: W,
    height: H,
    scene: lookScene,
    camera: lookCam,
    profile: "photoreal",
    renderer: { pixelRatio: 1, checkShaderErrors: true },
  });
  lookdev.renderer.debug.checkShaderErrors = true;
  const lookEnv = createEnvironment(lookdev.renderer, { preset: "studio" });
  lookScene.environment = lookEnv.texture;

  const sGeo = new THREE.SphereGeometry(0.75, 32, 24);
  const sMat = new THREE.MeshPhysicalMaterial({ color: 0xd99b66, roughness: 0.32, metalness: 0.2 });
  const sMesh = new THREE.Mesh(sGeo, sMat);
  sMesh.position.set(0, 0.75, 0);
  sMesh.castShadow = true;
  const fGeo = new THREE.PlaneGeometry(10, 10);
  const fMat = new THREE.MeshStandardMaterial({ color: 0x707882, roughness: 0.75 });
  const fMesh = new THREE.Mesh(fGeo, fMat);
  fMesh.rotation.x = -Math.PI / 2;
  fMesh.receiveShadow = true;
  lookScene.add(sMesh, fMesh);

  let indoorMatDisposed = 0;
  fMat.addEventListener("dispose", () => {
    indoorMatDisposed++;
  });
  const indoorGi = setupIndoorGI(lookdev.renderer, lookScene, {
    center: [0, 2, 0],
    size: [10, 6, 10],
    probeSize: 32,
    skipBounce: true,
    boxProjected: true,
  });
  indoorGi.activate(lookScene);
  const indoorHookActive = hasMaterialHook(fMat, "box-projected-ibl");
  indoorGi.deactivate(lookScene);
  const indoorHookAfterDeactivate = hasMaterialHook(fMat, "box-projected-ibl");
  indoorGi.activate(lookScene);
  const indoorHookReActive = hasMaterialHook(fMat, "box-projected-ibl");
  indoorGi.dispose();
  const indoorHookAfterDispose = hasMaterialHook(fMat, "box-projected-ibl");
  const indoorMatDisposedDuringGi = indoorMatDisposed;

  lookdev.updateLighting(
    [
      {
        t: 0,
        key: { enabled: true, intensity: 3.0, color: "#fff3e0", azimuth: 40, elevation: 42 },
        world: { environmentIntensity: 0.8 },
      },
    ],
    0,
  );
  lookdev.syncLook();
  lookdev.post.render();
  const lookdevRgb = readRgb(lookdev.renderer, W, H);
  nonFinite += countNonFinite(lookdev.renderer, lookScene, lookCam);
  const lookDiag = drainDiag(lookdev.renderer);

  sGeo.dispose();
  sMat.dispose();
  fGeo.dispose();
  fMat.dispose();
  lookEnv.dispose();
  lookdev.dispose();

  const sharedDiag = drainDiag(sharedRenderer);
  return {
    w: W,
    h: H,
    nonFinite,
    jitters,
    aperture,
    unjittered,
    jitter0,
    jitter3,
    restored,
    lookdevRgb,
    indoorHookActive,
    indoorHookAfterDeactivate,
    indoorHookReActive,
    indoorHookAfterDispose,
    indoorMatDisposedDuringGi,
    glErrors: [...sharedDiag.glErrors, ...lookDiag.glErrors],
    consoleErrors: [...sharedDiag.consoleErrors, ...lookDiag.consoleErrors],
    consoleWarns: [...sharedDiag.consoleWarns, ...lookDiag.consoleWarns],
  };
}

Object.assign(globalThis, {
  verifyStackedMaterialsAndHooks,
  verifyCalibratedPbrAndExtendedChunks,
  verifyFftOcean,
  verifyVolumetricVfx,
  verifyNatureDecalsVdb,
  verifySurfacesAndParticles,
  verifyDigitalHumans,
  verifyShutterAndFrame1Lookdev,
});
