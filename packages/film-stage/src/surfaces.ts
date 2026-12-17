import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";
import {
  type EmissiveVariation,
  InteriorMappingMaterial,
  type InteriorMappingMaterialParameters,
} from "three-fenestra";

import { createCanvasTexture } from "./canvas";
import { addMaterialHook } from "./material-hooks";
import { mulberry32 } from "./random";

export type WaterPresetName =
  "ocean" | "lake" | "pool" | "dark-sea" | "tropical" | "river" | "lava" | "toxic";

export interface WaterPreset {
  readonly color: string;
  readonly roughness: number;
  readonly metalness: number;
  readonly clearcoat: number;
  readonly clearcoatRoughness: number;
  readonly envMapIntensity: number;
  readonly normalStrength: number;
  readonly waveScale: number;
  readonly flowSpeed: readonly [number, number];
  readonly emissive?: string;
  readonly emissiveIntensity?: number;
  readonly opacity?: number;
  readonly doubleSide?: boolean;
}

export const WATER_PRESETS: Readonly<Record<WaterPresetName, WaterPreset>> = {
  ocean: {
    color: "#1f4f66",
    roughness: 0.2,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.16,
    envMapIntensity: 1.2,
    normalStrength: 0.7,
    waveScale: 0.24,
    flowSpeed: [0.012, 0.03],
  },
  lake: {
    color: "#27585e",
    roughness: 0.14,
    metalness: 0,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
    envMapIntensity: 1.1,
    normalStrength: 0.35,
    waveScale: 0.18,
    flowSpeed: [0.005, 0.011],
  },
  pool: {
    color: "#2ea8b8",
    roughness: 0.08,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.0,
    normalStrength: 0.28,
    waveScale: 0.45,
    flowSpeed: [0.008, 0.016],
  },
  "dark-sea": {
    color: "#0b1d2a",
    roughness: 0.24,
    metalness: 0.05,
    clearcoat: 1,
    clearcoatRoughness: 0.18,
    envMapIntensity: 1.35,
    normalStrength: 0.9,
    waveScale: 0.28,
    flowSpeed: [0.018, 0.042],
  },
  tropical: {
    color: "#1cb6c6",
    roughness: 0.1,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.15,
    normalStrength: 0.38,
    waveScale: 0.32,
    flowSpeed: [0.01, 0.022],
    opacity: 0.88,
    doubleSide: true,
  },
  river: {
    color: "#255754",
    roughness: 0.18,
    metalness: 0,
    clearcoat: 0.9,
    clearcoatRoughness: 0.14,
    envMapIntensity: 1.1,
    normalStrength: 0.55,
    waveScale: 0.36,
    flowSpeed: [0.008, 0.085],
  },
  lava: {
    color: "#260b05",
    roughness: 0.65,
    metalness: 0.05,
    clearcoat: 0.15,
    clearcoatRoughness: 0.45,
    envMapIntensity: 0.4,
    normalStrength: 0.8,
    waveScale: 0.16,
    flowSpeed: [0.003, 0.007],
    emissive: "#ff4d0a",
    emissiveIntensity: 3.2,
  },
  toxic: {
    color: "#1b3d12",
    roughness: 0.3,
    metalness: 0.02,
    clearcoat: 0.65,
    clearcoatRoughness: 0.22,
    envMapIntensity: 0.9,
    normalStrength: 0.45,
    waveScale: 0.3,
    flowSpeed: [0.006, 0.012],
    emissive: "#6cff1a",
    emissiveIntensity: 1.4,
  },
};

export interface WaterSurfaceOptions {
  preset?: WaterPresetName;
  size?: number | readonly [number, number];
  color?: THREE.ColorRepresentation;
  roughness?: number;
  metalness?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  envMapIntensity?: number;
  normalStrength?: number;
  waveScale?: number;
  flowSpeed?: number | readonly [number, number];
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  opacity?: number;
  depthWrite?: boolean;
  doubleSide?: boolean;
  textureSize?: number;
  y?: number;
  receiveShadow?: boolean;
}

export interface WaterSurfaceHandle {
  mesh: THREE.Mesh;
  material: THREE.MeshPhysicalMaterial;
  update: (t: number) => void;
  dispose: () => void;
}

const RIPPLE_WAVES: readonly (readonly [number, number, number, number])[] = [
  [3, 1, 1.0, 0.3],
  [1, 4, 0.7, 1.7],
  [5, -2, 0.45, 2.9],
  [-4, 5, 0.35, 0.8],
  [7, 3, 0.25, 4.1],
  [-2, 9, 0.18, 5.3],
];

const TAU = Math.PI * 2;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

const finiteOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;

const positiveOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;

const normalizeZero = (v: number): number => (v === 0 ? 0 : v);

function buildRippleNormalData(size: number): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let dx = 0;
      let dy = 0;
      for (let w = 0; w < RIPPLE_WAVES.length; w++) {
        const [kx, ky, amp, phase] = RIPPLE_WAVES[w];
        const s = Math.cos(((kx * x + ky * y) / size) * TAU + phase) * amp;
        dx += s * kx;
        dy += s * ky;
      }
      const nx = -dx * 0.09;
      const ny = -dy * 0.09;
      const invLen = 1 / Math.hypot(nx, ny, 1);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  return data;
}

function createRippleNormalTexture(data: Uint8Array, size: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function createWaterSurface(opts: WaterSurfaceOptions = {}): WaterSurfaceHandle {
  const presetName = opts.preset ?? "ocean";
  if (!Object.hasOwn(WATER_PRESETS, presetName)) {
    throw new Error(
      `Unknown water preset ${JSON.stringify(presetName)}; expected ${Object.keys(WATER_PRESETS).join(" | ")}`,
    );
  }
  const preset = WATER_PRESETS[presetName];

  const [width, depth] = Array.isArray(opts.size)
    ? [positiveOr(opts.size[0], 600), positiveOr(opts.size[1], 600)]
    : [
        positiveOr(opts.size as number | undefined, 600),
        positiveOr(opts.size as number | undefined, 600),
      ];

  const texSize = Math.max(16, Math.round(positiveOr(opts.textureSize, 256)));
  const waveScale = positiveOr(opts.waveScale, preset.waveScale);
  const normalStrength = Math.max(0, finiteOr(opts.normalStrength, preset.normalStrength));
  const opacity = clamp(finiteOr(opts.opacity, preset.opacity ?? 1), 0, 1);
  const doubleSide = opts.doubleSide ?? preset.doubleSide ?? false;
  const emissive = opts.emissive ?? preset.emissive;
  const emissiveIntensity = Math.max(
    0,
    finiteOr(opts.emissiveIntensity, preset.emissiveIntensity ?? (emissive !== undefined ? 1 : 0)),
  );

  const [vx, vy] =
    typeof opts.flowSpeed === "number"
      ? [
          finiteOr(opts.flowSpeed, preset.flowSpeed[0]),
          finiteOr(opts.flowSpeed, preset.flowSpeed[1]),
        ]
      : opts.flowSpeed
        ? [
            finiteOr(opts.flowSpeed[0], preset.flowSpeed[0]),
            finiteOr(opts.flowSpeed[1], preset.flowSpeed[1]),
          ]
        : preset.flowSpeed;

  const normalData = buildRippleNormalData(texSize);
  const normalMap = createRippleNormalTexture(normalData, texSize);
  const clearcoatNormalMap = createRippleNormalTexture(normalData, texSize);

  normalMap.repeat.set(Math.max(1e-3, width * waveScale), Math.max(1e-3, depth * waveScale));
  clearcoatNormalMap.repeat.set(
    Math.max(1e-3, width * waveScale * 0.73),
    Math.max(1e-3, depth * waveScale * 0.73),
  );

  const material = new THREE.MeshPhysicalMaterial({
    color: opts.color ?? preset.color,
    roughness: clamp(finiteOr(opts.roughness, preset.roughness), 0, 1),
    metalness: clamp(finiteOr(opts.metalness, preset.metalness), 0, 1),
    clearcoat: clamp(finiteOr(opts.clearcoat, preset.clearcoat), 0, 1),
    clearcoatRoughness: clamp(finiteOr(opts.clearcoatRoughness, preset.clearcoatRoughness), 0, 1),
    envMapIntensity: Math.max(0, finiteOr(opts.envMapIntensity, preset.envMapIntensity)),
    normalMap,
    normalScale: new THREE.Vector2(normalStrength, normalStrength),
    clearcoatNormalMap,
    clearcoatNormalScale: new THREE.Vector2(normalStrength * 0.6, normalStrength * 0.6),
    transparent: opacity < 1,
    opacity,
    depthWrite: opts.depthWrite ?? opacity >= 1,
    side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    ...(emissive !== undefined ? { emissive, emissiveIntensity } : {}),
  });

  const geometry = new THREE.PlaneGeometry(width, depth);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "water-surface";
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = finiteOr(opts.y, 0);
  mesh.receiveShadow = opts.receiveShadow ?? true;

  const update = (t: number): void => {
    const time = Number.isFinite(t) ? t : 0;
    normalMap.offset.set(normalizeZero(time * vx), normalizeZero(time * vy));
    clearcoatNormalMap.offset.set(
      normalizeZero(-time * vx * 0.65 + 0.37),
      normalizeZero(time * vy * 0.8 + 0.19),
    );
  };
  update(0);

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
    normalMap.dispose();
    clearcoatNormalMap.dispose();
  };

  return { mesh, material, update, dispose };
}

export interface WetGroundOptions {
  width?: number;
  depth?: number;
  strength?: number;
  smear?: number;
  anisotropy?: number;
  rippleStrength?: number;
  rippleSpeed?: number;
  tint?: THREE.ColorRepresentation;
  res?: number;
  puddleScale?: number;
  puddleThreshold?: number;
  roughness?: number;
  multisample?: number;
  clipBias?: number;
  y?: number;
}

export interface WetGroundHandle {
  mesh: Reflector;
  setStrength: (v: number) => void;
  setSmear: (v: number) => void;
  setRippleStrength: (v: number) => void;
  update: (t: number) => void;
  dispose: () => void;
}

const WET_GROUND_SHADER = {
  name: "WetGround",
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    strength: { value: 0.5 },
    smear: { value: 0.035 },
    anisotropy: { value: 0.55 },
    rippleStrength: { value: 0.0 },
    rippleSpeed: { value: 1.6 },
    uTime: { value: 0.0 },
    puddleScale: { value: 0.9 },
    puddleThreshold: { value: 0.35 },
    uMaxMipLod: { value: 0.0 },
    uRoughness: { value: 0.22 },
  },
  vertexShader: `
    uniform mat4 textureMatrix;
    out vec4 vUv;
    out vec3 vWorld;
    #include <common>
    #include <logdepthbuf_pars_vertex>
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      #include <logdepthbuf_vertex>
    }
  `,
  fragmentShader: `
    uniform vec3 color;
    uniform sampler2D tDiffuse;
    uniform float strength;
    uniform float smear;
    uniform float anisotropy;
    uniform float rippleStrength;
    uniform float rippleSpeed;
    uniform float uTime;
    uniform float puddleScale;
    uniform float puddleThreshold;
    uniform float uMaxMipLod;
    uniform float uRoughness;
    in vec4 vUv;
    in vec3 vWorld;
    out vec4 fragColor;
    #include <logdepthbuf_pars_fragment>
    float hash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }
    vec2 hash2(vec2 p) {
      return vec2(hash(p), hash(p + vec2(37.1, 17.7)));
    }
    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
      return mix(
        mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
        f.y
      );
    }
    vec2 puddleRippleGrad(vec2 p, float t) {
      vec2 grad = vec2(0.0);
      vec2 cell = floor(p);
      vec2 local = fract(p);
      for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
          vec2 nCell = cell + vec2(float(x), float(y));
          vec2 h = hash2(nCell);
          float cycle = fract(t * 0.55 + h.x);
          vec2 center = vec2(float(x), float(y)) + 0.18 + 0.64 * h;
          vec2 d = local - center;
          float dist = length(d);
          float radius = cycle * 0.85;
          float band = exp(-pow(max(abs(dist - radius) * 14.0, 0.0), 2.0));
          float ring = sin((dist - radius) * 34.0) * band * (1.0 - cycle);
          grad += (dist > 1e-4 ? d / dist : vec2(0.0)) * ring;
        }
      }
      return grad;
    }
    float fresnelDielectric(float cosIncident, float etaIncident, float etaTransmitted) {
      float ci = clamp(abs(cosIncident), 0.0, 1.0);
      float ei = max(etaIncident, 1e-6);
      float et = max(etaTransmitted, 1e-6);
      float sinT2 = (ei * ei) / (et * et) * max(0.0, 1.0 - ci * ci);
      if (sinT2 >= 1.0) return 1.0;
      float ct = sqrt(max(0.0, 1.0 - sinT2));
      float rs = (ei * ci - et * ct) / max(ei * ci + et * ct, 1e-6);
      float rp = (et * ci - ei * ct) / max(et * ci + ei * ct, 1e-6);
      return clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
    }
    void main() {
      #include <logdepthbuf_fragment>
      vec2 uv = vUv.xy / max(vUv.w, 1e-5);
      float pNoise = noise(vWorld.xz * puddleScale) * 0.7 + noise(vWorld.xz * (puddleScale * 3.44)) * 0.3;
      float puddles = smoothstep(puddleThreshold, min(1.0, puddleThreshold + 0.4), pNoise);
      vec3 rawV = isOrthographic
        ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])
        : (cameraPosition - vWorld);
      vec3 view = length(rawV) > 1e-5 ? normalize(rawV) : vec3(0.0, 1.0, 0.0);
      vec2 rippleOff = vec2(0.0);
      if (rippleStrength > 1e-4) {
        vec2 rg = puddleRippleGrad(vWorld.xz * 2.2, uTime * rippleSpeed);
        rippleOff = rg * rippleStrength * 0.022 * mix(0.25, 1.0, puddles);
      }
      float grazing = clamp(1.0 / max(abs(view.y), 0.2), 1.0, 3.8);
      float stretchY = smear * mix(1.0, grazing, clamp(anisotropy, 0.0, 1.0));
      float stretchX = smear * mix(0.35, 0.08, clamp(anisotropy, 0.0, 1.0)) * (1.0 - 0.6 * puddles);
      float localRough = clamp(uRoughness * (1.0 - 0.78 * puddles) * clamp(smear / 0.035, 0.25, 2.5), 0.02, 1.0);
      float mipLod = clamp(localRough * localRough * uMaxMipLod, 0.0, uMaxMipLod);
      vec3 sum = vec3(0.0);
      float wsum = 0.0;
      for (int i = -4; i <= 4; i++) {
        float fi = float(i);
        float w = 1.0 - abs(fi) / 5.0;
        vec2 tapUv = clamp(uv + rippleOff + vec2(fi * stretchX * 0.25, fi * stretchY * 0.25), vec2(0.001), vec2(0.999));
        sum += textureLod(tDiffuse, tapUv, mipLod).rgb * w;
        wsum += w;
      }
      vec3 refl = (sum / wsum) * color;
      float fresnel = fresnelDielectric(view.y, 1.0, 1.333);
      float a = clamp(strength * mix(0.45, 1.0, puddles) * clamp(fresnel * 3.0, 0.0, 1.0), 0.0, 1.0);
      fragColor = vec4(refl, a);
    }
  `,
};

export function createWetGround(opts: WetGroundOptions = {}): WetGroundHandle {
  const width = positiveOr(opts.width, 40);
  const depth = positiveOr(opts.depth, 40);
  const res = Math.max(16, Math.round(positiveOr(opts.res, 1024)));
  const multisample = Math.max(0, Math.round(finiteOr(opts.multisample, 0)));
  const clipBias = Math.max(0, finiteOr(opts.clipBias, 0.003));

  const geometry = new THREE.PlaneGeometry(width, depth);
  const mesh = new Reflector(geometry, {
    shader: WET_GROUND_SHADER,
    color: new THREE.Color(opts.tint ?? "#ffffff"),
    textureWidth: res,
    textureHeight: res,
    clipBias,
    multisample,
  });

  const material = mesh.material as THREE.ShaderMaterial;
  material.glslVersion = THREE.GLSL3;
  material.transparent = true;
  material.depthWrite = false;
  material.polygonOffset = true;
  material.polygonOffsetFactor = -1;
  material.polygonOffsetUnits = -1;

  const rt = mesh.getRenderTarget();
  const maxMipLod = multisample === 0 ? Math.min(5, Math.max(0, Math.log2(res) - 1)) : 0;
  if (multisample === 0) {
    rt.texture.generateMipmaps = true;
    rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
  } else {
    rt.texture.generateMipmaps = false;
    rt.texture.minFilter = THREE.LinearFilter;
  }

  material.uniforms.strength.value = Math.max(0, finiteOr(opts.strength, 0.5));
  material.uniforms.smear.value = Math.max(0, finiteOr(opts.smear, 0.035));
  material.uniforms.anisotropy.value = clamp(finiteOr(opts.anisotropy, 0.55), 0, 1);
  material.uniforms.rippleStrength.value = Math.max(0, finiteOr(opts.rippleStrength, 0));
  material.uniforms.rippleSpeed.value = positiveOr(opts.rippleSpeed, 1.6);
  material.uniforms.uTime.value = 0;
  material.uniforms.puddleScale.value = positiveOr(opts.puddleScale, 0.9);
  material.uniforms.puddleThreshold.value = clamp(finiteOr(opts.puddleThreshold, 0.35), 0, 0.99);
  material.uniforms.uMaxMipLod.value = maxMipLod;
  material.uniforms.uRoughness.value = clamp(finiteOr(opts.roughness, 0.22), 0.02, 1.0);

  mesh.name = "wet-ground";
  mesh.userData.treatAsOpaque = true;
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = finiteOr(opts.y, 0.002);
  mesh.receiveShadow = false;

  const origOnBeforeRender = mesh.onBeforeRender;
  mesh.onBeforeRender = function (renderer, scene, camera, geo, mat, group) {
    if (scene.overrideMaterial !== null || material.uniforms.strength.value <= 0) return;
    origOnBeforeRender.call(this, renderer, scene, camera, geo, mat, group);
  };

  const setStrength = (v: number): void => {
    if (!Number.isFinite(v)) return;
    material.uniforms.strength.value = Math.max(0, v);
  };

  const setSmear = (v: number): void => {
    if (!Number.isFinite(v)) return;
    material.uniforms.smear.value = Math.max(0, v);
  };

  const setRippleStrength = (v: number): void => {
    if (!Number.isFinite(v)) return;
    material.uniforms.rippleStrength.value = Math.max(0, v);
  };

  const update = (t: number): void => {
    material.uniforms.uTime.value = Number.isFinite(t) ? t : 0;
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    mesh.dispose();
    geometry.dispose();
  };

  return { mesh, setStrength, setSmear, setRippleStrength, update, dispose };
}

export type HazeOrigin = readonly [number, number] | readonly [number, number, number];

export interface HazeLayerOptions {
  span?: number;
  count?: number;
  layers?: number;
  layerSpacing?: number;
  seed?: number;
  color?: THREE.ColorRepresentation;
  opacity?: number;
  sizeRange?: readonly [number, number];
  textureSize?: number;
  variants?: number;
  y?: number;
}

export interface HazeLayerHandle {
  group: THREE.Group;
  follow: (camera: THREE.Camera, origin?: HazeOrigin) => void;
  setOpacity: (v: number) => void;
  dispose: () => void;
}

function buildWispTexture(seed: number, size: number): THREE.DataTexture {
  const rand = mulberry32(seed);
  const octaves: { n: number; v: Float32Array }[] = [];
  for (let o = 0; o < 4; o++) {
    const n = 4 << o;
    const v = new Float32Array((n + 1) * (n + 1));
    for (let i = 0; i < v.length; i++) v[i] = rand();
    octaves.push({ n, v });
  }

  const smoothLerp = (a: number, b: number, t: number): number =>
    a + (b - a) * (t * t * (3 - 2 * t));

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let f = 0;
      let amp = 0.5;
      for (let o = 0; o < octaves.length; o++) {
        const { n, v } = octaves[o];
        const fx = (x / size) * n;
        const fy = (y / size) * n;
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        const row0 = iy * (n + 1);
        const row1 = (iy + 1) * (n + 1);
        const top = smoothLerp(v[row0 + ix], v[row0 + ix + 1], fx - ix);
        const bot = smoothLerp(v[row1 + ix], v[row1 + ix + 1], fx - ix);
        f += amp * smoothLerp(top, bot, fy - iy);
        amp *= 0.5;
      }
      const r = Math.hypot(x / size - 0.5, y / size - 0.5) * 2;
      const alpha = clamp((f - 0.42) * 2.6, 0, 1) * Math.max(0, 1 - r * r);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function createHazeLayer(opts: HazeLayerOptions = {}): HazeLayerHandle {
  const span = positiveOr(opts.span, 2400);
  const count = Math.max(1, Math.round(positiveOr(opts.count, 90)));
  const layers = Math.max(1, Math.round(positiveOr(opts.layers, 2)));
  const layerSpacing = positiveOr(opts.layerSpacing, 7);
  const seed = Math.round(finiteOr(opts.seed, 5));
  const opacity = clamp(finiteOr(opts.opacity, 0.55), 0, 1);
  const textureSize = Math.max(16, Math.round(positiveOr(opts.textureSize, 128)));
  const variants = Math.max(1, Math.round(positiveOr(opts.variants, 4)));
  const minSize = positiveOr(opts.sizeRange?.[0], 60);
  const maxSize = Math.max(minSize, positiveOr(opts.sizeRange?.[1], 280));

  const group = new THREE.Group();
  group.name = "haze-layer";
  group.position.y = finiteOr(opts.y, 0);

  const textures: THREE.DataTexture[] = [];
  const materials: THREE.MeshBasicMaterial[] = [];
  for (let i = 0; i < variants; i++) {
    const tex = buildWispTexture(seed * 10 + i, textureSize);
    textures.push(tex);
    materials.push(
      new THREE.MeshBasicMaterial({
        map: tex,
        color: opts.color ?? "#f3efe6",
        transparent: true,
        opacity,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
  }

  const quad = new THREE.PlaneGeometry(1, 1);
  quad.rotateX(-Math.PI / 2);

  const rand = mulberry32(seed);
  for (let i = 0; i < count; i++) {
    const size = minSize + rand() * (maxSize - minSize);
    const x = (rand() - 0.5) * span;
    const z = (rand() - 0.5) * span;
    const yaw = rand() * TAU;
    for (let layer = 0; layer < layers; layer++) {
      const dy = layer === 0 ? 0 : layer * layerSpacing + rand() * 6;
      const mat = materials[Math.floor(rand() * materials.length)];
      const mesh = new THREE.Mesh(quad, mat);
      mesh.scale.set(size * (0.8 + rand() * 0.6), 1, size);
      mesh.position.set(x, dy, z);
      mesh.rotation.y = yaw;
      group.add(mesh);
    }
  }

  const snap = (v: number): number => normalizeZero(Math.round(v / span) * span);
  const camPos = new THREE.Vector3();

  const follow = (camera: THREE.Camera, origin?: HazeOrigin): void => {
    camera.updateWorldMatrix(true, false);
    camera.getWorldPosition(camPos);
    const ox = origin ? finiteOr(origin[0], 0) : 0;
    const hasY = origin !== undefined && origin.length === 3;
    const oz = origin ? finiteOr(hasY ? origin[2] : origin[1], 0) : 0;
    group.position.x = normalizeZero(snap(camPos.x - ox) + ox);
    group.position.z = normalizeZero(snap(camPos.z - oz) + oz);
    if (hasY) {
      group.position.y = normalizeZero(finiteOr(origin[1], group.position.y));
    }
  };

  const setOpacity = (v: number): void => {
    if (!Number.isFinite(v)) return;
    const next = clamp(v, 0, 1);
    for (let i = 0; i < materials.length; i++) {
      materials[i].opacity = next;
    }
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    group.clear();
    quad.dispose();
    for (let i = 0; i < materials.length; i++) materials[i].dispose();
    for (let i = 0; i < textures.length; i++) textures[i].dispose();
  };

  return { group, follow, setOpacity, dispose };
}

export type MaterialPresetName =
  | "matte-plaster"
  | "polished-steel"
  | "brushed-metal"
  | "clear-glass"
  | "frosted-glass"
  | "car-paint"
  | "fabric"
  | "wet-surface"
  | "concrete"
  | "asphalt"
  | "raw-wood"
  | "polished-wood"
  | "ceramic"
  | "matte-plastic"
  | "glossy-plastic"
  | "rubber"
  | "leather"
  | "chrome"
  | "gold"
  | "brass"
  | "rusted-metal"
  | "skin-organic"
  | "wet-organic"
  | "ice"
  | "snow"
  | "foliage"
  | "tinted-glass"
  | "emissive-neon"
  | "emissive-screen";

export const MATERIAL_PRESETS: Readonly<
  Record<MaterialPresetName, Readonly<THREE.MeshPhysicalMaterialParameters>>
> = {
  "matte-plaster": {
    roughness: 0.92,
    diffuseRoughness: 0.85,
    metalness: 0,
  },
  "polished-steel": {
    metalness: 0.96,
    roughness: 0.14,
    clearcoat: 0.2,
  },
  "brushed-metal": {
    metalness: 0.9,
    roughness: 0.34,
    anisotropy: 0.5,
  },
  "clear-glass": {
    transparent: true,
    opacity: 0.32,
    roughness: 0.04,
    metalness: 0,
    ior: 1.5,
    clearcoat: 1,
    depthWrite: false,
  },
  "frosted-glass": {
    transparent: true,
    opacity: 0.55,
    roughness: 0.32,
    ior: 1.5,
    clearcoat: 0.4,
    depthWrite: false,
  },
  "car-paint": {
    metalness: 0.35,
    roughness: 0.28,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
  },
  fabric: {
    roughness: 0.92,
    metalness: 0,
    sheen: 0.75,
    sheenColor: "#ffffff",
    sheenRoughness: 0.7,
    diffuseRoughness: 0.5,
  },
  "wet-surface": {
    roughness: 0.25,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
  },
  concrete: {
    color: "#8e908f",
    roughness: 0.94,
    diffuseRoughness: 0.9,
    metalness: 0,
  },
  asphalt: {
    color: "#2b2d30",
    roughness: 0.9,
    diffuseRoughness: 0.85,
    metalness: 0,
  },
  "raw-wood": {
    color: "#8c6543",
    roughness: 0.84,
    diffuseRoughness: 0.65,
    metalness: 0,
  },
  "polished-wood": {
    color: "#6e4729",
    roughness: 0.35,
    metalness: 0,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14,
  },
  ceramic: {
    color: "#eceae4",
    roughness: 0.16,
    metalness: 0,
    clearcoat: 0.9,
    clearcoatRoughness: 0.08,
    ior: 1.54,
  },
  "matte-plastic": {
    roughness: 0.58,
    diffuseRoughness: 0.3,
    metalness: 0,
    ior: 1.46,
  },
  "glossy-plastic": {
    roughness: 0.15,
    metalness: 0,
    clearcoat: 0.8,
    clearcoatRoughness: 0.1,
    ior: 1.49,
  },
  rubber: {
    color: "#222326",
    roughness: 0.86,
    diffuseRoughness: 0.55,
    metalness: 0,
    ior: 1.52,
  },
  leather: {
    color: "#4a2e1f",
    roughness: 0.55,
    metalness: 0,
    sheen: 0.3,
    sheenColor: "#8a6852",
    sheenRoughness: 0.65,
    clearcoat: 0.18,
    clearcoatRoughness: 0.4,
  },
  chrome: {
    color: "#e6eaef",
    metalness: 1.0,
    roughness: 0.05,
    clearcoat: 0.15,
  },
  gold: {
    color: "#f5c542",
    metalness: 1.0,
    roughness: 0.16,
  },
  brass: {
    color: "#c9a24b",
    metalness: 0.95,
    roughness: 0.24,
    anisotropy: 0.25,
  },
  "rusted-metal": {
    color: "#7a3b1e",
    metalness: 0.25,
    roughness: 0.88,
    diffuseRoughness: 0.75,
  },
  "skin-organic": {
    color: "#d6a488",
    roughness: 0.54,
    diffuseRoughness: 0.45,
    metalness: 0,
    sheen: 0.25,
    sheenColor: "#f2d2be",
    sheenRoughness: 0.65,
    ior: 1.4,
  },
  "wet-organic": {
    color: "#9c2d2d",
    roughness: 0.32,
    metalness: 0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.1,
    ior: 1.38,
  },
  ice: {
    color: "#c9ecff",
    transparent: true,
    opacity: 0.68,
    roughness: 0.12,
    metalness: 0,
    ior: 1.31,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    depthWrite: false,
  },
  snow: {
    color: "#f2f6fa",
    roughness: 0.88,
    diffuseRoughness: 0.8,
    metalness: 0,
    sheen: 0.4,
    sheenColor: "#ffffff",
    sheenRoughness: 0.6,
  },
  foliage: {
    color: "#3d6e35",
    roughness: 0.68,
    diffuseRoughness: 0.55,
    metalness: 0,
    sheen: 0.2,
    sheenColor: "#88b86a",
    sheenRoughness: 0.7,
  },
  "tinted-glass": {
    color: "#263845",
    transparent: true,
    opacity: 0.48,
    roughness: 0.06,
    metalness: 0,
    ior: 1.52,
    clearcoat: 1.0,
    depthWrite: false,
  },
  "emissive-neon": {
    color: "#141418",
    emissive: "#00f0ff",
    emissiveIntensity: 3.5,
    roughness: 0.25,
    metalness: 0,
  },
  "emissive-screen": {
    color: "#0b0e14",
    emissive: "#c8e6ff",
    emissiveIntensity: 1.8,
    roughness: 0.14,
    metalness: 0,
    clearcoat: 0.9,
    clearcoatRoughness: 0.06,
  },
};

export const MATERIAL_PRESET_IDS: readonly MaterialPresetName[] = Object.keys(
  MATERIAL_PRESETS,
) as MaterialPresetName[];

export function createPhysicalMaterial(
  preset: MaterialPresetName,
  overrides: THREE.MeshPhysicalMaterialParameters = {},
): THREE.MeshPhysicalMaterial {
  if (!Object.hasOwn(MATERIAL_PRESETS, preset)) {
    throw new Error(
      `Unknown material preset ${JSON.stringify(preset)}; expected ${MATERIAL_PRESET_IDS.join(" | ")}`,
    );
  }
  const base = MATERIAL_PRESETS[preset];
  return new THREE.MeshPhysicalMaterial({ ...base, ...overrides });
}

export type XRayPresetName =
  "xray-cyan" | "xray-amber" | "xray-red" | "hologram-green" | "ghost-shell";

export interface XRayPreset {
  readonly rimColor: string;
  readonly coreColor: string;
  readonly fresnelPower: number;
  readonly intensity: number;
  readonly coreOpacity: number;
  readonly rimOpacity: number;
  readonly pulse: number;
  readonly pulseSpeed: number;
  readonly additive: boolean;
}

export const XRAY_PRESETS: Readonly<Record<XRayPresetName, XRayPreset>> = {
  "xray-cyan": {
    rimColor: "#38e8ff",
    coreColor: "#072840",
    fresnelPower: 2.2,
    intensity: 1.6,
    coreOpacity: 0.1,
    rimOpacity: 0.9,
    pulse: 0.25,
    pulseSpeed: 3.2,
    additive: true,
  },
  "xray-amber": {
    rimColor: "#ffb338",
    coreColor: "#331804",
    fresnelPower: 2.2,
    intensity: 1.6,
    coreOpacity: 0.1,
    rimOpacity: 0.9,
    pulse: 0.25,
    pulseSpeed: 3.0,
    additive: true,
  },
  "xray-red": {
    rimColor: "#ff384c",
    coreColor: "#33050a",
    fresnelPower: 2.0,
    intensity: 1.8,
    coreOpacity: 0.12,
    rimOpacity: 0.95,
    pulse: 0.4,
    pulseSpeed: 4.5,
    additive: true,
  },
  "hologram-green": {
    rimColor: "#38ff9c",
    coreColor: "#052e1a",
    fresnelPower: 1.8,
    intensity: 1.5,
    coreOpacity: 0.12,
    rimOpacity: 0.88,
    pulse: 0.5,
    pulseSpeed: 3.8,
    additive: true,
  },
  "ghost-shell": {
    rimColor: "#d8e8ff",
    coreColor: "#6d88a8",
    fresnelPower: 2.4,
    intensity: 1.0,
    coreOpacity: 0.08,
    rimOpacity: 0.72,
    pulse: 0,
    pulseSpeed: 2.0,
    additive: false,
  },
};

export interface XRayMaterialOptions {
  preset?: XRayPresetName;
  rimColor?: THREE.ColorRepresentation;
  coreColor?: THREE.ColorRepresentation;
  fresnelPower?: number;
  intensity?: number;
  opacity?: number;
  coreOpacity?: number;
  rimOpacity?: number;
  pulse?: number;
  pulseSpeed?: number;
  additive?: boolean;
  doubleSide?: boolean;
  clippingPlanes?: THREE.Plane[];
}

export interface XRayMaterial extends THREE.ShaderMaterial {
  update: (t: number) => void;
  setPulse: (v: number) => void;
}

const XRAY_VERTEX_SHADER = `
  #include <common>
  #include <skinning_pars_vertex>
  #include <clipping_planes_pars_vertex>
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying float vWorldY;
  void main() {
    #include <beginnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    vec4 worldPos = modelMatrix * vec4(transformed, 1.0);
    vec4 mvPosition = viewMatrix * worldPos;
    vec3 nv = normalMatrix * objectNormal;
    vNormalView = length(nv) > 0.0001 ? normalize(nv) : vec3(0.0, 0.0, 1.0);
    vViewPos = -mvPosition.xyz;
    vWorldY = worldPos.y;
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

const XRAY_FRAGMENT_SHADER = `
  uniform vec3 uRimColor;
  uniform vec3 uCoreColor;
  uniform float uFresnelPower;
  uniform float uIntensity;
  uniform float uOpacity;
  uniform float uCoreOpacity;
  uniform float uRimOpacity;
  uniform float uPulse;
  uniform float uPulseSpeed;
  uniform float uTime;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying float vWorldY;
  #include <clipping_planes_pars_fragment>
  void main() {
    #include <clipping_planes_fragment>
    vec3 viewDir = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPos);
    float ndotv = clamp(abs(dot(normalize(vNormalView), viewDir)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndotv, uFresnelPower);
    float wave = 1.0 + uPulse * 0.35 * sin(uTime * uPulseSpeed + vWorldY * 3.0);
    vec3 col = mix(uCoreColor, uRimColor, fresnel) * uIntensity * wave;
    float alpha = clamp(mix(uCoreOpacity, uRimOpacity, fresnel) * uOpacity, 0.0, 1.0);
    if (alpha < 0.001) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

export function createXRayMaterial(opts: XRayMaterialOptions = {}): XRayMaterial {
  const presetName = opts.preset ?? "xray-cyan";
  if (!Object.hasOwn(XRAY_PRESETS, presetName)) {
    throw new Error(
      `Unknown xray preset ${JSON.stringify(presetName)}; expected ${Object.keys(XRAY_PRESETS).join(" | ")}`,
    );
  }
  const preset = XRAY_PRESETS[presetName];

  const additive = opts.additive ?? preset.additive;
  const material = new THREE.ShaderMaterial({
    name: `xray-${presetName}`,
    uniforms: {
      uRimColor: { value: new THREE.Color(opts.rimColor ?? preset.rimColor) },
      uCoreColor: { value: new THREE.Color(opts.coreColor ?? preset.coreColor) },
      uFresnelPower: { value: positiveOr(opts.fresnelPower, preset.fresnelPower) },
      uIntensity: { value: Math.max(0, finiteOr(opts.intensity, preset.intensity)) },
      uOpacity: { value: clamp(finiteOr(opts.opacity, 1), 0, 1) },
      uCoreOpacity: { value: clamp(finiteOr(opts.coreOpacity, preset.coreOpacity), 0, 1) },
      uRimOpacity: { value: clamp(finiteOr(opts.rimOpacity, preset.rimOpacity), 0, 1) },
      uPulse: { value: clamp(finiteOr(opts.pulse, preset.pulse), 0, 1) },
      uPulseSpeed: { value: Math.max(0, finiteOr(opts.pulseSpeed, preset.pulseSpeed)) },
      uTime: { value: 0 },
    },
    vertexShader: XRAY_VERTEX_SHADER,
    fragmentShader: XRAY_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: opts.doubleSide === false ? THREE.FrontSide : THREE.DoubleSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    clipping: true,
    clippingPlanes: opts.clippingPlanes ?? [],
  }) as XRayMaterial;

  material.update = (t: number): void => {
    material.uniforms.uTime.value = Number.isFinite(t) ? t : 0;
  };

  material.setPulse = (v: number): void => {
    if (!Number.isFinite(v)) return;
    material.uniforms.uPulse.value = clamp(v, 0, 1);
  };

  return material;
}

export interface VolumetricBeamOptions {
  length?: number;
  topRadius?: number;
  bottomRadius?: number;
  radius?: number;
  color?: THREE.ColorRepresentation;
  intensity?: number;
  opacity?: number;
  attenuation?: number;
  edgePower?: number;
  radialSegments?: number;
  depthTexture?: THREE.DepthTexture | null;
  depthSoftness?: number;
  cameraNear?: number;
  cameraFar?: number;
}

export interface VolumetricBeamHandle {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  setIntensity: (v: number) => void;
  setDepthTexture: (tex: THREE.DepthTexture | null, near?: number, far?: number) => void;
  dispose: () => void;
}

const VOLUMETRIC_BEAM_VERTEX = `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying vec4 vClipPos;
  varying float vLinearDepth;
  void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewPos = -mvPosition.xyz;
    vLinearDepth = -mvPosition.z;
    vClipPos = projectionMatrix * mvPosition;
    gl_Position = vClipPos;
  }
`;

const VOLUMETRIC_BEAM_FRAGMENT = `
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uOpacity;
  uniform float uAttenuation;
  uniform float uEdgePower;
  uniform sampler2D uDepthTex;
  uniform float uHasDepth;
  uniform float uDepthSoftness;
  uniform float uCamNear;
  uniform float uCamFar;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying vec4 vClipPos;
  varying float vLinearDepth;
  float linearizeBeamDepth(float d, float n, float f) {
    float z = d * 2.0 - 1.0;
    return (2.0 * n * f) / max(f + n - z * (f - n), 1e-5);
  }
  void main() {
    vec3 viewDir = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPos);
    float ndotv = clamp(abs(dot(normalize(vNormalView), viewDir)), 0.0, 1.0);
    float edge = pow(max(ndotv, 0.0), uEdgePower);
    float tipFade = 1.0 - smoothstep(0.92, 1.0, vUv.y);
    float axial = pow(clamp(vUv.y, 0.0, 1.0), uAttenuation) * tipFade;
    float soft = 1.0;
    if (uHasDepth > 0.5) {
      vec2 suv = clamp((vClipPos.xy / max(vClipPos.w, 1e-5)) * 0.5 + 0.5, vec2(0.001), vec2(0.999));
      float sceneD = linearizeBeamDepth(texture2D(uDepthTex, suv).r, uCamNear, uCamFar);
      soft = clamp(smoothstep(0.0, max(uDepthSoftness, 1e-4), sceneD - vLinearDepth), 0.0, 1.0);
    }
    float mask = edge * axial * soft;
    float a = clamp(mask * uOpacity, 0.0, 1.0);
    if (a < 0.001) discard;
    gl_FragColor = vec4(uColor * uIntensity, a);
  }
`;

export function createVolumetricBeam(opts: VolumetricBeamOptions = {}): VolumetricBeamHandle {
  const length = positiveOr(opts.length, 10);
  const topRadius = Math.max(0.01, finiteOr(opts.topRadius, 0.15));
  const bottomRadius = positiveOr(opts.bottomRadius ?? opts.radius, 2.5);
  const radialSegments = Math.max(12, Math.round(positiveOr(opts.radialSegments, 32)));
  const fallbackDepth = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  fallbackDepth.needsUpdate = true;

  const geometry = new THREE.CylinderGeometry(
    topRadius,
    bottomRadius,
    length,
    radialSegments,
    1,
    true,
  );
  geometry.translate(0, -length * 0.5, 0);

  const material = new THREE.ShaderMaterial({
    name: "volumetric-beam",
    uniforms: {
      uColor: { value: new THREE.Color(opts.color ?? "#fff4dc") },
      uIntensity: { value: Math.max(0, finiteOr(opts.intensity, 1.0)) },
      uOpacity: { value: clamp(finiteOr(opts.opacity, 0.35), 0, 1) },
      uAttenuation: { value: positiveOr(opts.attenuation, 1.8) },
      uEdgePower: { value: positiveOr(opts.edgePower, 2.2) },
      uDepthTex: { value: opts.depthTexture ?? fallbackDepth },
      uHasDepth: { value: opts.depthTexture ? 1 : 0 },
      uDepthSoftness: { value: positiveOr(opts.depthSoftness, 0.6) },
      uCamNear: { value: positiveOr(opts.cameraNear, 0.1) },
      uCamFar: { value: positiveOr(opts.cameraFar, 500) },
    },
    vertexShader: VOLUMETRIC_BEAM_VERTEX,
    fragmentShader: VOLUMETRIC_BEAM_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "volumetric-beam";

  const setIntensity = (v: number): void => {
    if (!Number.isFinite(v)) return;
    material.uniforms.uIntensity.value = Math.max(0, v);
  };

  const setDepthTexture = (tex: THREE.DepthTexture | null, near?: number, far?: number): void => {
    material.uniforms.uDepthTex.value = tex ?? fallbackDepth;
    material.uniforms.uHasDepth.value = tex ? 1 : 0;
    if (near !== undefined && Number.isFinite(near) && near > 0) {
      material.uniforms.uCamNear.value = near;
    }
    if (far !== undefined && Number.isFinite(far) && far > 0) {
      material.uniforms.uCamFar.value = far;
    }
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
    fallbackDepth.dispose();
  };

  return { mesh, material, setIntensity, setDepthTexture, dispose };
}

export interface BeamletCausticMapOptions {
  size?: 256 | 512;
  seed?: number;
  waveCount?: number;
  refractionReach?: number;
}

export function bakeBeamletCausticMap(opts: BeamletCausticMapOptions = {}): THREE.DataTexture {
  const n = opts.size === 256 ? 256 : 512;
  const N = n * n;
  const mask = n - 1;
  const waveCount = Math.max(1, Math.round(finiteOr(opts.waveCount, 72)));
  const reach = positiveOr(opts.refractionReach, 7.6) * (n / 512);
  let seed = Math.floor(finiteOr(opts.seed, 7350119)) >>> 0;
  const rand = (): number => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const clampByte = (v: number): number => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

  const a = new Float32Array(N);
  const b = new Float32Array(N);
  const trig = new Float32Array(n);
  for (let i = 0; i < n; i++) trig[i] = Math.cos((2 * Math.PI * i) / n);

  for (let k = 0; k < waveCount; k++) {
    const theta = rand() * Math.PI * 2;
    const rad = 4 + Math.pow(rand(), 1.3) * 11;
    const fx = Math.round(rad * Math.cos(theta));
    const fy = Math.round(rad * Math.sin(theta));
    const phase = (rand() * n) | 0;
    const amp = (0.24 + 0.76 * rand()) / (1 + rad * 0.069);
    const dx = (amp * fx) / rad;
    const dy = (amp * fy) / rad;
    for (let y = 0; y < n; y++) {
      const s = y * fy + phase;
      const off = y * n;
      for (let x = 0; x < n; x++) {
        const val = trig[(s + x * fx) & mask]!;
        a[off + x]! += val * dx;
        b[off + x]! += val * dy;
      }
    }
  }

  let power = 0;
  for (let i = 0; i < N; i++) {
    power += a[i]! * a[i]! + b[i]! * b[i]!;
  }
  const gain = power > 1e-12 ? 1 / Math.sqrt(power / (2 * N)) : 1;
  const at = (x: number, y: number): number => (x & mask) + (y & mask) * n;

  const water = new Uint8Array(4 * N);
  const density = new Float32Array(N);

  for (let y = 0, i = 0; y < n; y++) {
    for (let x = 0; x < n; x++, i++) {
      const sx = a[i]! * gain;
      const sy = b[i]! * gain;
      water[4 * i] = clampByte(127.5 + 39 * sx);
      water[4 * i + 1] = clampByte(127.5 + 39 * sy);
      const i10 = at(x + 1, y);
      const i01 = at(x, y + 1);
      const i11 = at(x + 1, y + 1);
      for (let v = 0; v <= 0.5; v += 0.5) {
        for (let u = 0; u <= 0.5; u += 0.5) {
          const f00 = (1 - u) * (1 - v);
          const f10 = u * (1 - v);
          const f01 = (1 - u) * v;
          const f11 = u * v;
          const xx = x + u + reach * gain * (f00 * a[i]! + f10 * a[i10]! + f01 * a[i01]! + f11 * a[i11]!);
          const yy = y + v + reach * gain * (f00 * b[i]! + f10 * b[i10]! + f01 * b[i01]! + f11 * b[i11]!);
          const j = Math.floor(xx);
          const l = Math.floor(yy);
          const fx = xx - j;
          const fy = yy - l;
          density[at(j, l)]! += 0.25 * (1 - fx) * (1 - fy);
          density[at(j + 1, l)]! += 0.25 * fx * (1 - fy);
          density[at(j, l + 1)]! += 0.25 * (1 - fx) * fy;
          density[at(j + 1, l + 1)]! += 0.25 * fx * fy;
        }
      }
    }
  }

  for (let i = 0; i < N; i++) {
    const v = density[i]!;
    water[4 * i + 2] = clampByte(v * 31.875);
    water[4 * i + 3] = clampByte(84 * Math.max(v - 1.75, 0));
  }

  const tex = new THREE.DataTexture(water, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export interface CausticsPlaneOptions {
  size?: number | readonly [number, number];
  color?: THREE.ColorRepresentation;
  intensity?: number;
  scale?: number;
  speed?: number;
  sharpness?: number;
  y?: number;
  doubleSide?: boolean;
  beamletMap?: THREE.Texture;
}

export interface CausticsPlaneHandle {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  update: (t: number) => void;
  setIntensity: (v: number) => void;
  dispose: () => void;
}

const CAUSTICS_VERTEX = `
  out vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CAUSTICS_FRAGMENT = `
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uScale;
  uniform float uSpeed;
  uniform float uSharpness;
  uniform float uTime;
  in vec2 vUv;
  out vec4 fragColor;
  float causticLace(vec2 p, float time, float footprint) {
    vec2 q = p + 0.22 * vec2(sin(1.7 * p.y + time), cos(1.3 * p.x - 0.7 * time));
    float f = sin(2.9 * q.x + q.y) + 0.80 * sin(2.6 * q.y - 1.2 * q.x);
    float width = clamp(2.0 * footprint, 0.015, 0.30);
    float line = 1.0 - smoothstep(0.055, 0.055 + width, abs(f));
    return mix(line, 0.085, smoothstep(0.08, 0.32, footprint));
  }
  void main() {
    float fp = max(length(fwidth(vUv * uScale)), 1e-4);
    float t = uTime * uSpeed;
    vec2 p1 = vUv * uScale + vec2(t * 0.14, t * 0.11);
    vec2 p2 = vUv * (uScale * 1.37) + vec2(-t * 0.12, t * 0.16);
    float l1 = causticLace(p1, t * 1.1, fp);
    float l2 = causticLace(p2, -t * 0.85, fp * 1.37);
    float combined = clamp(0.55 * l1 + 0.45 * l2 + 0.35 * l1 * l2, 0.0, 1.0);
    float caustic = pow(combined, max(uSharpness * 0.25, 0.5));
    float r = length(vUv - 0.5) * 2.0;
    float edgeFade = 1.0 - smoothstep(0.7, 1.0, r);
    float a = clamp(caustic * edgeFade, 0.0, 1.0);
    if (a < 0.001) discard;
    fragColor = vec4(uColor * uIntensity, a);
  }
`;

const CAUSTICS_BEAMLET_FRAGMENT = `
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uScale;
  uniform float uSpeed;
  uniform float uSharpness;
  uniform float uTime;
  uniform sampler2D uBeamletMap;
  in vec2 vUv;
  out vec4 fragColor;
  void main() {
    float t = uTime * uSpeed;
    vec2 base = vUv * (uScale * 0.16);
    vec2 uvA = base + vec2(t * 0.031, t * 0.023);
    vec2 uvB = base * 1.27 + vec2(-t * 0.027, t * 0.034) + vec2(0.37, 0.61);
    vec4 sA = texture(uBeamletMap, uvA);
    vec4 sB = texture(uBeamletMap, uvB);
    vec2 warp = (sA.rg + sB.rg - 1.0) * 0.018;
    vec4 wA = texture(uBeamletMap, uvA + warp);
    vec4 wB = texture(uBeamletMap, uvB - warp);
    float density = max(wA.b * wB.b * 2.2, 0.52 * (wA.b + wB.b));
    float focalCusp = 0.85 * (wA.a + wB.a);
    float combined = clamp(density + focalCusp, 0.0, 1.0);
    float caustic = pow(max(combined, 1e-5), max(uSharpness * 0.2, 0.45));
    float r = length(vUv - 0.5) * 2.0;
    float edgeFade = 1.0 - smoothstep(0.7, 1.0, r);
    float a = clamp(caustic * edgeFade, 0.0, 1.0);
    if (a < 0.001) discard;
    fragColor = vec4(uColor * uIntensity * (0.75 + 0.85 * focalCusp), a);
  }
`;

export function createCausticsPlane(opts: CausticsPlaneOptions = {}): CausticsPlaneHandle {
  const [width, depth] = Array.isArray(opts.size)
    ? [positiveOr(opts.size[0], 40), positiveOr(opts.size[1], 40)]
    : [
        positiveOr(opts.size as number | undefined, 40),
        positiveOr(opts.size as number | undefined, 40),
      ];
  const hasBeamlet = opts.beamletMap != null;
  const uniforms: Record<string, THREE.IUniform> = {
    uColor: { value: new THREE.Color(opts.color ?? "#7be8ff") },
    uIntensity: { value: Math.max(0, finiteOr(opts.intensity, 0.8)) },
    uScale: { value: positiveOr(opts.scale, 10) },
    uSpeed: { value: Math.max(0, finiteOr(opts.speed, 1.0)) },
    uSharpness: { value: positiveOr(opts.sharpness, 6.0) },
    uTime: { value: 0 },
  };
  if (hasBeamlet) {
    uniforms.uBeamletMap = { value: opts.beamletMap };
  }

  const geometry = new THREE.PlaneGeometry(width, depth);
  const material = new THREE.ShaderMaterial({
    name: hasBeamlet ? "caustics-plane-beamlet" : "caustics-plane",
    glslVersion: THREE.GLSL3,
    uniforms,
    vertexShader: CAUSTICS_VERTEX,
    fragmentShader: hasBeamlet ? CAUSTICS_BEAMLET_FRAGMENT : CAUSTICS_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "caustics-plane";
  mesh.userData.treatAsOpaque = true;
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = finiteOr(opts.y, 0.02);

  const update = (t: number): void => {
    material.uniforms.uTime.value = Number.isFinite(t) ? t : 0;
  };

  const setIntensity = (v: number): void => {
    if (!Number.isFinite(v)) return;
    material.uniforms.uIntensity.value = Math.max(0, v);
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
  };

  return { mesh, material, update, setIntensity, dispose };
}

export type FlamePresetName = "torch" | "campfire" | "candle" | "burner" | "thruster" | "wildfire";

export interface FlamePreset {
  readonly coreColor: string;
  readonly midColor: string;
  readonly tipColor: string;
  readonly width: number;
  readonly height: number;
  readonly intensity: number;
  readonly speed: number;
  readonly turbulence: number;
}

export const FLAME_PRESETS: Readonly<Record<FlamePresetName, FlamePreset>> = {
  torch: {
    coreColor: "#fff4c8",
    midColor: "#ff8c1a",
    tipColor: "#d9260a",
    width: 0.42,
    height: 0.95,
    intensity: 2.2,
    speed: 3.4,
    turbulence: 0.45,
  },
  campfire: {
    coreColor: "#fff0b8",
    midColor: "#ff7b14",
    tipColor: "#cc1f08",
    width: 1.25,
    height: 1.65,
    intensity: 2.4,
    speed: 2.6,
    turbulence: 0.55,
  },
  candle: {
    coreColor: "#fff8dc",
    midColor: "#ffb038",
    tipColor: "#e65210",
    width: 0.08,
    height: 0.22,
    intensity: 1.8,
    speed: 2.0,
    turbulence: 0.16,
  },
  burner: {
    coreColor: "#eef9ff",
    midColor: "#30a8ff",
    tipColor: "#1448ff",
    width: 0.18,
    height: 0.45,
    intensity: 2.6,
    speed: 5.5,
    turbulence: 0.18,
  },
  thruster: {
    coreColor: "#ffffff",
    midColor: "#52c4ff",
    tipColor: "#ff6e24",
    width: 0.55,
    height: 2.4,
    intensity: 3.8,
    speed: 9.0,
    turbulence: 0.22,
  },
  wildfire: {
    coreColor: "#ffe8a0",
    midColor: "#ff660d",
    tipColor: "#b81406",
    width: 3.2,
    height: 3.8,
    intensity: 2.8,
    speed: 3.0,
    turbulence: 0.72,
  },
};

export interface FlameOptions {
  preset?: FlamePresetName;
  width?: number;
  height?: number;
  coreColor?: THREE.ColorRepresentation;
  midColor?: THREE.ColorRepresentation;
  tipColor?: THREE.ColorRepresentation;
  intensity?: number;
  speed?: number;
  turbulence?: number;
  seed?: number;
  blackbody?: boolean;
}

export interface FlameHandle {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  update: (t: number) => void;
  setIntensity: (v: number) => void;
  dispose: () => void;
}

const FLAME_VERTEX = `
  out vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FLAME_FRAGMENT = `
  uniform vec3 uCoreColor;
  uniform vec3 uMidColor;
  uniform vec3 uTipColor;
  uniform float uIntensity;
  uniform float uSpeed;
  uniform float uTurbulence;
  uniform float uSeed;
  uniform float uTime;
  uniform float uBlackbody;
  in vec2 vUv;
  out vec4 fragColor;
  uint pcgHash(uint v) {
    uint state = v * 747796405u + 2891336453u;
    uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
    return (word >> 22u) ^ word;
  }
  float hash12(vec2 p) {
    uvec2 q = uvec2(ivec2(floor(p)));
    return float(pcgHash(q.x + pcgHash(q.y)) >> 8u) * (1.0 / 16777216.0);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(
      mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float fbm(vec2 p) {
    const mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    float sum = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      sum += amp * noise(p);
      p = 2.03 * (rot * p) + vec2(17.1, 31.7);
      amp *= 0.5;
    }
    return sum;
  }
  vec3 blackbody(float kelvin) {
    float T = clamp(kelvin, 1000.0, 15000.0);
    float u = (0.860117757 + 1.54118254e-4 * T + 1.28641212e-7 * T * T)
            / (1.0 + 8.42420235e-4 * T + 7.08145163e-7 * T * T);
    float v = (0.317398726 + 4.22806245e-5 * T + 4.20481691e-8 * T * T)
            / (1.0 - 2.89741816e-5 * T + 1.61456053e-7 * T * T);
    float x = 3.0 * u / (2.0 * u - 8.0 * v + 4.0);
    float y = 2.0 * v / (2.0 * u - 8.0 * v + 4.0);
    vec3 xyz = vec3(x / y, 1.0, (1.0 - x - y) / y);
    vec3 rgb = xyz * mat3(
      3.2406, -1.5372, -0.4986,
      -0.9689, 1.8758, 0.0415,
      0.0557, -0.2040, 1.0570
    );
    rgb = max(rgb, 0.0);
    return rgb / max(max(rgb.r, rgb.g), max(rgb.b, 1e-6));
  }
  void main() {
    float t = uTime * uSpeed;
    float y = clamp(vUv.y, 0.0, 1.0);
    float sway = (fbm(vec2(y * 2.8 + uSeed, t * 0.65)) - 0.5) * uTurbulence * y;
    float x = (vUv.x - 0.5) * 2.0 + sway;
    float n = fbm(vec2(vUv.x * 3.6 + uSeed, y * 4.2 - t));
    float taper = mix(1.0, 0.12, pow(y, 1.15));
    float dist = abs(x) / max(taper, 0.05);
    float baseMask = smoothstep(0.0, 0.14, y) * (1.0 - smoothstep(0.25, 1.0, y));
    float tongues = smoothstep(0.22, 0.85, (1.0 - dist) + (n - 0.45) * (0.65 + uTurbulence));
    float shape = clamp(tongues * baseMask, 0.0, 1.0);
    float core = clamp(smoothstep(0.45, 0.92, shape * (1.15 - y * 0.7)), 0.0, 1.0);
    vec3 col = mix(uTipColor, uMidColor, smoothstep(0.08, 0.55, shape));
    col = mix(col, uCoreColor, core);
    if (uBlackbody > 0.5) {
      float kelvin = mix(1400.0, 5200.0, clamp(shape * 0.65 + core * 0.45, 0.0, 1.0));
      col = blackbody(kelvin);
    }
    float flicker = 0.9 + 0.1 * sin(t * 2.3 + uSeed * 6.2831);
    float a = clamp(shape, 0.0, 1.0);
    if (a < 0.001) discard;
    fragColor = vec4(col * uIntensity * flicker, a);
  }
`;

function buildCrossedFlameGeometry(width: number, height: number): THREE.BufferGeometry {
  const planes = 3;
  const positions = new Float32Array(planes * 4 * 3);
  const uvs = new Float32Array(planes * 4 * 2);
  const indices: number[] = [];
  const halfW = width * 0.5;

  for (let p = 0; p < planes; p++) {
    const angle = (p * Math.PI) / planes;
    const cx = Math.cos(angle) * halfW;
    const cz = Math.sin(angle) * halfW;
    const vBase = p * 4;
    const pOff = vBase * 3;
    const uOff = vBase * 2;

    positions[pOff] = -cx;
    positions[pOff + 1] = 0;
    positions[pOff + 2] = -cz;
    positions[pOff + 3] = cx;
    positions[pOff + 4] = 0;
    positions[pOff + 5] = cz;
    positions[pOff + 6] = cx;
    positions[pOff + 7] = height;
    positions[pOff + 8] = cz;
    positions[pOff + 9] = -cx;
    positions[pOff + 10] = height;
    positions[pOff + 11] = -cz;

    uvs[uOff] = 0;
    uvs[uOff + 1] = 0;
    uvs[uOff + 2] = 1;
    uvs[uOff + 3] = 0;
    uvs[uOff + 4] = 1;
    uvs[uOff + 5] = 1;
    uvs[uOff + 6] = 0;
    uvs[uOff + 7] = 1;

    indices.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

export function createFlame(opts: FlameOptions = {}): FlameHandle {
  const presetName = opts.preset ?? "torch";
  if (!Object.hasOwn(FLAME_PRESETS, presetName)) {
    throw new Error(
      `Unknown flame preset ${JSON.stringify(presetName)}; expected ${Object.keys(FLAME_PRESETS).join(" | ")}`,
    );
  }
  const preset = FLAME_PRESETS[presetName];

  const width = positiveOr(opts.width, preset.width);
  const height = positiveOr(opts.height, preset.height);
  const geometry = buildCrossedFlameGeometry(width, height);

  const material = new THREE.ShaderMaterial({
    name: `flame-${presetName}`,
    glslVersion: THREE.GLSL3,
    uniforms: {
      uCoreColor: { value: new THREE.Color(opts.coreColor ?? preset.coreColor) },
      uMidColor: { value: new THREE.Color(opts.midColor ?? preset.midColor) },
      uTipColor: { value: new THREE.Color(opts.tipColor ?? preset.tipColor) },
      uIntensity: { value: Math.max(0, finiteOr(opts.intensity, preset.intensity)) },
      uSpeed: { value: Math.max(0, finiteOr(opts.speed, preset.speed)) },
      uTurbulence: { value: Math.max(0, finiteOr(opts.turbulence, preset.turbulence)) },
      uSeed: { value: finiteOr(opts.seed, 1.37) },
      uTime: { value: 0 },
      uBlackbody: { value: opts.blackbody ? 1 : 0 },
    },
    vertexShader: FLAME_VERTEX,
    fragmentShader: FLAME_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `flame-${presetName}`;

  const update = (t: number): void => {
    material.uniforms.uTime.value = Number.isFinite(t) ? t : 0;
  };

  const setIntensity = (v: number): void => {
    if (!Number.isFinite(v)) return;
    material.uniforms.uIntensity.value = Math.max(0, v);
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
  };

  return { mesh, material, update, setIntensity, dispose };
}

export type AnalyticWaterPresetName =
  | "ocean"
  | "coastal"
  | "lake"
  | "river"
  | "pool"
  | "dark-sea"
  | "tropical";

export interface AnalyticWaterPreset {
  readonly depth: number;
  readonly swellLength: number;
  readonly swellHeight: number;
  readonly chop: number;
  readonly windAngle: number;
  readonly windSpread: number;
  readonly waveCount: number;
  readonly speed: number;
  readonly roughness: number;
  readonly extinction: readonly [number, number, number];
  readonly scatterColor: string;
  readonly seabedColor: string;
  readonly crestColor: string;
  readonly foamAmount: number;
  readonly foamColor: string;
  readonly shoreDepth: number;
  readonly sunDir: readonly [number, number, number];
  readonly sunColor: string;
  readonly sunIntensity: number;
  readonly skyZenith: string;
  readonly skyHorizon: string;
  readonly opacity: number;
}

export const ANALYTIC_WATER_PRESETS: Readonly<
  Record<AnalyticWaterPresetName, AnalyticWaterPreset>
> = {
  ocean: {
    depth: 32,
    swellLength: 26,
    swellHeight: 0.42,
    chop: 0.68,
    windAngle: 1.75,
    windSpread: 1.15,
    waveCount: 12,
    speed: 1.0,
    roughness: 0.045,
    extinction: [0.45, 0.14, 0.09],
    scatterColor: "#062130",
    seabedColor: "#04111a",
    crestColor: "#146b68",
    foamAmount: 0.85,
    foamColor: "#eef4f8",
    shoreDepth: 0.55,
    sunDir: [-0.45, 0.65, -0.61],
    sunColor: "#fff2d6",
    sunIntensity: 3.4,
    skyZenith: "#1a4685",
    skyHorizon: "#9ab8d4",
    opacity: 1,
  },
  coastal: {
    depth: 3.0,
    swellLength: 6.5,
    swellHeight: 0.11,
    chop: 0.6,
    windAngle: 0.85,
    windSpread: 0.95,
    waveCount: 10,
    speed: 1.0,
    roughness: 0.05,
    extinction: [0.42, 0.095, 0.055],
    scatterColor: "#0c5663",
    seabedColor: "#8f7a56",
    crestColor: "#188882",
    foamAmount: 0.75,
    foamColor: "#f2f6f4",
    shoreDepth: 0.5,
    sunDir: [-0.35, 0.62, -0.55],
    sunColor: "#fff3dc",
    sunIntensity: 3.2,
    skyZenith: "#205498",
    skyHorizon: "#a8c8df",
    opacity: 1,
  },
  lake: {
    depth: 8.5,
    swellLength: 4.0,
    swellHeight: 0.042,
    chop: 0.56,
    windAngle: 1.2,
    windSpread: 1.25,
    waveCount: 8,
    speed: 0.8,
    roughness: 0.038,
    extinction: [0.55, 0.22, 0.18],
    scatterColor: "#0d3336",
    seabedColor: "#262820",
    crestColor: "#16524e",
    foamAmount: 0.12,
    foamColor: "#e6eeec",
    shoreDepth: 0.35,
    sunDir: [-0.42, 0.68, -0.6],
    sunColor: "#fff5e0",
    sunIntensity: 2.9,
    skyZenith: "#245494",
    skyHorizon: "#b6cee0",
    opacity: 1,
  },
  river: {
    depth: 1.8,
    swellLength: 2.8,
    swellHeight: 0.055,
    chop: 0.62,
    windAngle: 1.57,
    windSpread: 0.45,
    waveCount: 9,
    speed: 1.45,
    roughness: 0.055,
    extinction: [0.65, 0.3, 0.22],
    scatterColor: "#123834",
    seabedColor: "#483f30",
    crestColor: "#20665a",
    foamAmount: 0.55,
    foamColor: "#edf2ef",
    shoreDepth: 0.4,
    sunDir: [-0.38, 0.72, -0.58],
    sunColor: "#fff4de",
    sunIntensity: 3.0,
    skyZenith: "#265896",
    skyHorizon: "#b8cde0",
    opacity: 1,
  },
  pool: {
    depth: 2.0,
    swellLength: 1.4,
    swellHeight: 0.015,
    chop: 0.55,
    windAngle: 0.6,
    windSpread: 1.35,
    waveCount: 8,
    speed: 0.9,
    roughness: 0.03,
    extinction: [0.22, 0.04, 0.025],
    scatterColor: "#128ca6",
    seabedColor: "#6dbbd0",
    crestColor: "#38b8cc",
    foamAmount: 0.04,
    foamColor: "#f5fbff",
    shoreDepth: 0.25,
    sunDir: [-0.3, 0.82, -0.48],
    sunColor: "#fff8eb",
    sunIntensity: 3.2,
    skyZenith: "#2c6ec2",
    skyHorizon: "#cde2f2",
    opacity: 1,
  },
  "dark-sea": {
    depth: 42,
    swellLength: 32,
    swellHeight: 0.65,
    chop: 0.72,
    windAngle: 2.05,
    windSpread: 1.05,
    waveCount: 12,
    speed: 1.15,
    roughness: 0.06,
    extinction: [0.65, 0.26, 0.16],
    scatterColor: "#030e17",
    seabedColor: "#02060b",
    crestColor: "#0b3d42",
    foamAmount: 1.0,
    foamColor: "#dce6ee",
    shoreDepth: 0.6,
    sunDir: [-0.55, 0.32, -0.77],
    sunColor: "#cfdcf0",
    sunIntensity: 2.4,
    skyZenith: "#0c1828",
    skyHorizon: "#3c4c5e",
    opacity: 1,
  },
  tropical: {
    depth: 2.6,
    swellLength: 5.5,
    swellHeight: 0.085,
    chop: 0.58,
    windAngle: 0.95,
    windSpread: 1.0,
    waveCount: 10,
    speed: 0.95,
    roughness: 0.04,
    extinction: [0.35, 0.065, 0.035],
    scatterColor: "#0b889c",
    seabedColor: "#c2ae82",
    crestColor: "#22b2b0",
    foamAmount: 0.48,
    foamColor: "#f4faf8",
    shoreDepth: 0.45,
    sunDir: [-0.28, 0.82, -0.5],
    sunColor: "#fff6e3",
    sunIntensity: 3.6,
    skyZenith: "#1c62bd",
    skyHorizon: "#b5dcf0",
    opacity: 1,
  },
};

export const ANALYTIC_WATER_PRESET_IDS: readonly AnalyticWaterPresetName[] = Object.keys(
  ANALYTIC_WATER_PRESETS,
) as AnalyticWaterPresetName[];

export type AnalyticWaterFlowMode = "ocean" | "river" | "waterfall";

export type AnalyticWaterCausticsMode = "lace" | "analytic";

export interface AnalyticWaterOptions {
  preset?: AnalyticWaterPresetName;
  flowMode?: AnalyticWaterFlowMode;
  causticsMode?: AnalyticWaterCausticsMode;
  meniscusMargin?: number;
  size?: number | readonly [number, number];
  y?: number;
  segments?: number;
  displace?: boolean;
  depth?: number;
  shoreY?: number;
  shoreDepth?: number;
  swellLength?: number;
  swellHeight?: number;
  chop?: number;
  windAngle?: number;
  windSpread?: number;
  waveCount?: number;
  speed?: number;
  roughness?: number;
  extinction?: readonly [number, number, number] | THREE.Vector3;
  scatterColor?: THREE.ColorRepresentation;
  seabedColor?: THREE.ColorRepresentation;
  crestColor?: THREE.ColorRepresentation;
  foamAmount?: number;
  foamColor?: THREE.ColorRepresentation;
  sunDir?: readonly [number, number, number] | THREE.Vector3;
  sunColor?: THREE.ColorRepresentation;
  sunIntensity?: number;
  skyZenith?: THREE.ColorRepresentation;
  skyHorizon?: THREE.ColorRepresentation;
  opacity?: number;
  depthWrite?: boolean;
  doubleSide?: boolean;
  receiveShadow?: boolean;
}

const MAX_WATER_IMPACT_RINGS = 8;

export interface AnalyticWaterUniforms {
  uTime: { value: number };
  uDepth: { value: number };
  uShoreY: { value: number };
  uHasShore: { value: number };
  uShoreDepth: { value: number };
  uSwellLength: { value: number };
  uSwellHeight: { value: number };
  uChop: { value: number };
  uWindAngle: { value: number };
  uWindSpread: { value: number };
  uWaveCount: { value: number };
  uSpeed: { value: number };
  uFlowMode: { value: number };
  uCausticsMode: { value: number };
  uBasinHalfSize: { value: THREE.Vector2 };
  uMeniscusMargin: { value: number };
  uImpactRings: { value: THREE.Vector4[] };
  uImpactRingCount: { value: number };
  uRoughness: { value: number };
  uExtinction: { value: THREE.Vector3 };
  uScatterColor: { value: THREE.Color };
  uSeabedColor: { value: THREE.Color };
  uCrestColor: { value: THREE.Color };
  uFoamAmount: { value: number };
  uFoamColor: { value: THREE.Color };
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uSunIntensity: { value: number };
  uSkyZenith: { value: THREE.Color };
  uSkyHorizon: { value: THREE.Color };
  uOpacity: { value: number };
  uDisplace: { value: number };
}

export interface AnalyticWaterHandle {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  material: THREE.ShaderMaterial;
  uniforms: AnalyticWaterUniforms;
  setSun: (
    dir: readonly [number, number, number] | THREE.Vector3,
    color?: THREE.ColorRepresentation,
    intensity?: number,
  ) => void;
  setSky: (zenith: THREE.ColorRepresentation, horizon: THREE.ColorRepresentation) => void;
  addImpactRing: (x: number, z: number, triggerTime: number, amplitude?: number) => void;
  clearImpactRings: () => void;
  update: (t: number) => void;
  dispose: () => void;
}

const ANALYTIC_WATER_GLSL_COMMON = `
const float PI = 3.14159265359;
const float TAU = 6.28318530718;
const int MAX_WATER_WAVES = 12;

uint pcgHash(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return v;
}

float uintToUnit(uint h) { return float(h >> 8u) * (1.0 / 16777216.0); }
vec3 uintToUnit(uvec3 h) { return vec3(h >> 8u) * (1.0 / 16777216.0); }

float hash12(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)));
  return uintToUnit(pcgHash(q.x + pcgHash(q.y)));
}

vec3 hash32(vec2 p) {
  ivec2 q = ivec2(floor(p));
  return uintToUnit(pcg3d(uvec3(uint(q.x), uint(q.y), 0x9E37u)));
}

float waterDispersion(float k, float depth, float gravity) {
  k = max(k, 0.0);
  float e = exp(-2.0 * k * max(depth, 0.0));
  return sqrt(max(gravity, 0.0) * k * (1.0 - e) / (1.0 + e));
}

void waterOctaveParams(int i, float windAngle, float windSpread, float swellLength, float swellHeight, float chop, out vec2 dir, out float wavelength, out float amp, out vec2 shift) {
  float fi = float(i);
  vec3 h = hash32(vec2(fi, 17.0));
  float spread = mix(0.28, 1.0, min(fi / 8.0, 1.0)) * windSpread;
  float angle = windAngle + spread * (2.0 * h.x - 1.0);
  dir = vec2(cos(angle), sin(angle));
  wavelength = max(swellLength * pow(0.74, fi) * mix(0.86, 1.14, h.y), 0.08);
  amp = swellHeight * pow(chop, fi);
  shift = vec2(h.z * 23.17, h.x * 19.73);
}

vec4 waterWaveD(vec2 xz, float time, vec2 direction, float wavelength, float amplitude, float depth, float footprint, out float keepOut) {
  float dl = length(direction);
  vec2 dir = dl > 1e-6 ? direction / dl : vec2(1.0, 0.0);
  float lengthM = max(wavelength, 1e-4);
  float k = TAU / lengthM;
  float keep = smoothstep(2.0, 6.0, lengthM / max(footprint, 1e-6));
  keepOut = keep;
  float phase = k * dot(dir, xz) - waterDispersion(k, depth, 9.81) * time;
  float h = amplitude * keep * sin(phase);
  return vec4(h, amplitude * keep * k * cos(phase) * dir, -k * k * h);
}
`;

const ANALYTIC_WATER_VERTEX = `
${ANALYTIC_WATER_GLSL_COMMON}
uniform float uTime;
uniform float uDepth;
uniform float uSwellLength;
uniform float uSwellHeight;
uniform float uChop;
uniform float uWindAngle;
uniform float uWindSpread;
uniform int uWaveCount;
uniform float uSpeed;
uniform float uDisplace;
uniform int uFlowMode;

out vec3 vWorldPos;
out float vBaseY;
out vec2 vLocalXZ;

void main() {
  vLocalXZ = vec2(position.x, -position.y);
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vBaseY = worldPos.y;
  if (uDisplace > 0.5) {
    float t = uTime * uSpeed;
    vec2 flowDir = vec2(cos(uWindAngle), sin(uWindAngle));
    vec2 evalXZ = worldPos.xz;
    if (uFlowMode == 1) {
      evalXZ -= flowDir * (t * 1.85);
    } else if (uFlowMode == 2) {
      evalXZ -= flowDir * (t * 4.8);
    }
    float h = 0.0;
    int count = min(uWaveCount, 8);
    for (int i = 0; i < 8; i++) {
      if (i >= count) break;
      vec2 dir, shift;
      float wl, amp, keep;
      waterOctaveParams(i, uWindAngle, uWindSpread, uSwellLength, uSwellHeight, uChop, dir, wl, amp, shift);
      h += waterWaveD(evalXZ + shift, t, dir, wl, amp, uDepth, 0.01, keep).x;
    }
    worldPos.y += h;
  }
  vWorldPos = worldPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const ANALYTIC_WATER_FRAGMENT = `
${ANALYTIC_WATER_GLSL_COMMON}
uniform float uTime;
uniform float uDepth;
uniform float uShoreY;
uniform float uHasShore;
uniform float uShoreDepth;
uniform float uSwellLength;
uniform float uSwellHeight;
uniform float uChop;
uniform float uWindAngle;
uniform float uWindSpread;
uniform int uWaveCount;
uniform float uSpeed;
uniform int uFlowMode;
uniform int uCausticsMode;
uniform vec2 uBasinHalfSize;
uniform float uMeniscusMargin;
uniform vec4 uImpactRings[${MAX_WATER_IMPACT_RINGS}];
uniform int uImpactRingCount;
uniform float uRoughness;
uniform vec3 uExtinction;
uniform vec3 uScatterColor;
uniform vec3 uSeabedColor;
uniform vec3 uCrestColor;
uniform float uFoamAmount;
uniform vec3 uFoamColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform float uOpacity;

in vec3 vWorldPos;
in float vBaseY;
in vec2 vLocalXZ;
out vec4 fragColor;

vec2 quinticFade(vec2 f) { return f * f * f * (f * (f * 6.0 - 15.0) + 10.0); }

vec2 latticeGradient(vec2 cell) {
  float a = TAU * hash12(cell);
  return vec2(cos(a), sin(a));
}

float gradientNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = quinticFade(f);
  float va = dot(latticeGradient(i), f);
  float vb = dot(latticeGradient(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
  float vc = dot(latticeGradient(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
  float vd = dot(latticeGradient(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
  return mix(mix(va, vb, u.x), mix(vc, vd, u.x), u.y);
}

float fbmLod(vec2 p, int octaves, float footprint) {
  const mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  float width = max(footprint, 0.0);
  float sum = 0.0;
  float amp = 1.0;
  for (int i = 0; i < 6; i++) {
    if (i >= octaves || width >= 0.5) break;
    float keep = 1.0 - smoothstep(0.25, 0.5, width);
    sum += amp * keep * gradientNoise(p);
    p = 2.01 * (rot * p) + vec2(17.13, -3.71);
    amp *= 0.5;
    width *= 2.01;
  }
  return 1.4 * sum / (2.0 * (1.0 - exp2(-float(octaves))));
}

float fresnelDielectric(float cosIncident, float etaIncident, float etaTransmitted) {
  float ci = clamp(abs(cosIncident), 0.0, 1.0);
  float ei = max(etaIncident, 1e-6);
  float et = max(etaTransmitted, 1e-6);
  if (abs(ei - et) < 1e-7) return 0.0;
  float sinT2 = (ei * ei) / (et * et) * max(0.0, 1.0 - ci * ci);
  if (sinT2 >= 1.0) return 1.0;
  float ct = sqrt(max(0.0, 1.0 - sinT2));
  float rs = (ei * ci - et * ct) / max(ei * ci + et * ct, 1e-6);
  float rp = (et * ci - ei * ct) / max(et * ci + ei * ct, 1e-6);
  return clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
}

vec3 beerTransmittance(vec3 extinction, float pathLength) {
  return exp(-max(extinction, vec3(0.0)) * max(pathLength, 0.0));
}

float causticLace(vec2 p, float time, float footprint) {
  vec2 q = p + 0.22 * vec2(sin(1.7 * p.y + time), cos(1.3 * p.x - 0.7 * time));
  float f = sin(2.9 * q.x + q.y) + 0.80 * sin(2.6 * q.y - 1.2 * q.x);
  float width = clamp(2.0 * footprint, 0.015, 0.30);
  float line = 1.0 - smoothstep(0.055, 0.055 + width, abs(f));
  return mix(line, 0.085, smoothstep(0.08, 0.32, footprint));
}

struct WaterLensDeriv { vec2 slope; vec3 bend; };

WaterLensDeriv fsWaterLensAt(vec2 p, float time, float depth, float footprint, float rippleStrength) {
  vec2 q = p + 0.35 * sin(p.yx * vec2(0.9, 1.1) + 1.3 * sin(p * 0.5));
  vec2 slope = vec2(0.0);
  vec3 bend = vec3(0.0);
  float pxPerM = 1.0 / max(footprint, 1e-4);
  float slopeAmp = rippleStrength * sqrt(2.0 / 8.0) * smoothstep(0.0, 0.25, depth);
  for (int i = 0; i < 8; i++) {
    float wl = 0.14 * pow(18.0, (float(i) + 0.5) / 8.0);
    float k = TAU / wl;
    float turn = (fract(float(i) * 0.6180339887) - 0.5) * 2.8;
    vec2 d = vec2(cos(turn) * 0.8 - sin(turn) * 0.6, sin(turn) * 0.8 + cos(turn) * 0.6);
    float phase = k * dot(d, q) - sqrt(9.81 * k + 7.3e-5 * k * k * k) * time + float(i) * 2.4;
    float seen = smoothstep(3.0, 9.0, wl * pxPerM);
    slope += d * (slopeAmp * cos(phase) * seen);
    bend -= vec3(d * d, d.x * d.y) * (slopeAmp * k * sin(phase) * seen);
  }
  return WaterLensDeriv(slope, bend);
}

float fsAnalyticCaustic(vec2 bedXZ, float depth, vec3 sunDir, float time, float footprint, float rippleStrength) {
  vec2 across = sunDir.xz / 1.333;
  vec2 above = bedXZ + across * inversesqrt(max(1.0 - dot(across, across), 0.05)) * depth;
  float reach = min(depth, 1.5) * 0.25;
  WaterLensDeriv w0 = fsWaterLensAt(above, time, depth, footprint, rippleStrength);
  WaterLensDeriv w1 = fsWaterLensAt(above - w0.slope * reach, time, depth, footprint, rippleStrength);
  vec2 squeeze = vec2(1.0) + w1.bend.xy * reach;
  float crossT = w1.bend.z * reach;
  return min(1.0 / max(abs(squeeze.x * squeeze.y - crossT * crossT), 0.1), 6.0);
}

float waterSolarGlint(vec3 n, vec3 v, vec3 l, float variation, float source) {
  vec3 hv = v + l;
  float hl = length(hv);
  if (hl <= 1e-5) return 0.0;
  vec3 h = hv / hl;
  float nl = max(0.0, dot(n, l));
  float nv = max(0.025, dot(n, v));
  float nh = max(0.0, dot(n, h));
  float a2 = source + min(0.006, 1.31 * max(variation, 0.0));
  float d = 1.0 - nh * nh * (1.0 - a2);
  float density = a2 / max(1e-9, d * d);
  float distribution = nl * density * 0.5 / max(1e-4, nl * sqrt(nv * nv + a2) + nv * sqrt(nl * nl + a2));
  float fres = fresnelDielectric(clamp(dot(h, v), 0.0, 1.0), 1.0, 1.333);
  return min(26.0, fres * distribution);
}

vec3 sampleSky(vec3 dir, vec3 sunDir, float roughness) {
  float y = max(dir.y, 1e-5);
  vec3 sky = mix(uSkyHorizon, uSkyZenith, pow(y, 0.55));
  float mu = max(dot(dir, sunDir), 1e-5);
  float aureole = (0.14 * pow(mu, 6.0) + 0.35 * pow(mu, 48.0)) * (1.0 - 0.65 * roughness);
  vec3 avgSky = mix(uSkyHorizon, uSkyZenith, 0.38);
  return mix(sky, avgSky, clamp(roughness * 0.85, 0.0, 0.85)) + uSunColor * uSunIntensity * 0.12 * aureole;
}

void main() {
  vec2 fw = fwidth(vWorldPos.xz);
  float footprint = max(length(fw), 1e-4);
  float t = uTime * uSpeed;
  vec2 flowDir = vec2(cos(uWindAngle), sin(uWindAngle));
  vec2 evalXZ = vWorldPos.xz;
  if (uFlowMode == 1) {
    evalXZ -= flowDir * (t * 1.85);
  } else if (uFlowMode == 2) {
    evalXZ -= flowDir * (t * 4.8);
  }

  vec4 waveSum = vec4(0.0);
  float lostSlope2 = 0.0;
  float crestCurvature = 0.0;
  float crestNorm = 0.0;
  float heightSpan = 0.0;
  int count = clamp(uWaveCount, 1, MAX_WATER_WAVES);

  for (int i = 0; i < MAX_WATER_WAVES; i++) {
    if (i >= count) break;
    vec2 dir, shift;
    float wl, amp, keep;
    waterOctaveParams(i, uWindAngle, uWindSpread, uSwellLength, uSwellHeight, uChop, dir, wl, amp, shift);
    vec4 w = waterWaveD(evalXZ + shift, t, dir, wl, amp, uDepth, footprint, keep);
    waveSum += w;
    float k = TAU / wl;
    float slopeRms = amp * k * 0.70710678;
    lostSlope2 += (1.0 - keep) * slopeRms * slopeRms;
    heightSpan += amp;
    if (i < 6) {
      crestCurvature += max(-w.w, 0.0);
      crestNorm += amp * k * k;
    }
  }

  float impactFoam = 0.0;
  for (int ri = 0; ri < ${MAX_WATER_IMPACT_RINGS}; ri++) {
    if (ri >= uImpactRingCount) break;
    vec4 ring = uImpactRings[ri];
    float age = uTime - ring.z;
    if (age <= 0.0 || age > 5.0 || ring.w <= 0.0) continue;
    vec2 dVec = vWorldPos.xz - ring.xy;
    float dist = length(dVec);
    float front = 2.2 * age;
    float dRing = (dist - front) / max(0.45 + age * 0.4, 0.2);
    float env = exp(-(dRing * dRing)) * exp(-age * 0.75);
    float kr = TAU / max(0.55 + age * 0.22, 0.25);
    float om = sqrt(9.81 * kr);
    float ph = kr * dist - om * age;
    float rAmp = ring.w * 0.08 * env;
    waveSum.x += rAmp * sin(ph);
    vec2 rDir = dist > 1e-4 ? dVec / dist : vec2(1.0, 0.0);
    waveSum.yz += rAmp * kr * cos(ph) * rDir;
    impactFoam += env * clamp(ring.w * 0.45, 0.0, 0.85) * (0.5 + 0.5 * cos(ph));
  }

  if (uMeniscusMargin > 0.0) {
    vec2 toLow = vLocalXZ + uBasinHalfSize;
    vec2 toHigh = uBasinHalfSize - vLocalXZ;
    float wallMargin = min(min(toLow.x, toHigh.x), min(toLow.y, toHigh.y));
    if (wallMargin <= uMeniscusMargin) {
      vec2 bend = (exp(-max(toHigh, vec2(0.0)) * 136.0) - exp(-max(toLow, vec2(0.0)) * 136.0)) * 0.28;
      waveSum.yz += bend;
    }
  }

  vec3 n = normalize(vec3(-waveSum.y, 1.0, -waveSum.z));
  if (!gl_FrontFacing) n = -n;

  vec3 rawV = isOrthographic
    ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])
    : (cameraPosition - vWorldPos);
  vec3 v = length(rawV) > 1e-5 ? normalize(rawV) : vec3(0.0, 1.0, 0.0);
  vec3 sunDir = normalize(uSunDir);

  float baseAlpha = uRoughness * uRoughness;
  float effAlpha = sqrt(baseAlpha * baseAlpha + 2.0 * lostSlope2);
  float effRoughness = clamp(sqrt(effAlpha), 0.035, 0.92);

  float NoV = max(dot(n, v), 1e-4);
  float F = gl_FrontFacing
    ? fresnelDielectric(NoV, 1.0, 1.333)
    : fresnelDielectric(NoV, 1.333, 1.0);

  vec3 reflDir = reflect(-v, n);
  reflDir.y = abs(reflDir.y);
  vec3 skyRefl = sampleSky(reflDir, sunDir, effRoughness);
  vec3 skyAmb = mix(uSkyHorizon, uSkyZenith, 0.45);
  vec3 sunLight = uSunColor * uSunIntensity;
  vec3 glint = sunLight * waterSolarGlint(n, v, sunDir, lostSlope2 + baseAlpha * baseAlpha, 0.000084);

  vec3 refracted = refract(-v, n, gl_FrontFacing ? (1.0 / 1.333) : 1.333);
  float refrCos = max(abs(refracted.y), 0.18);
  float localDepth = uHasShore > 0.5
    ? max(vBaseY + waveSum.x - uShoreY, 0.02)
    : max(uDepth, 0.05);
  float refractedPath = localDepth / refrCos;
  vec3 T = beerTransmittance(uExtinction, refractedPath);

  float sunCos = max(sunDir.y, 0.14);
  vec3 sunDownT = beerTransmittance(uExtinction, localDepth / sunCos);
  float caustics = uCausticsMode == 1
    ? clamp((fsAnalyticCaustic(vWorldPos.xz, localDepth, sunDir, t * 1.2, footprint, max(0.025, uChop * 0.05)) - 1.0) / 3.0, 0.0, 1.5)
    : causticLace(vWorldPos.xz * 1.15, t * 1.2, footprint * 1.15);
  float causticFade = exp(-localDepth * 0.35);
  vec3 seabedLit = uSeabedColor * (sunLight * sunDownT * (0.65 + 0.85 * caustics * causticFade) + skyAmb * 0.45);

  float backlit = pow(max(clamp(dot(-v, sunDir), 0.0, 1.0), 1e-5), 4.0);
  float crestMask = smoothstep(0.15, 0.85, waveSum.x / max(heightSpan * 0.65, 0.02));
  vec3 bodyScatter = uScatterColor * (skyAmb * 0.85 + sunLight * max(dot(n, sunDir), 0.0) * 0.4)
                   + uCrestColor * sunLight * backlit * crestMask * 0.65;
  vec3 transmitted = seabedLit * T + bodyScatter * (1.0 - T);

  float crestRatio = crestCurvature / max(crestNorm, 1e-4);
  float foamNoise = 0.5 + 0.5 * fbmLod(vWorldPos.xz * 0.9 + vec2(0.0, t * 0.35), 4, footprint * 0.9);
  float crestFoam = smoothstep(0.18, 0.52, crestRatio) * smoothstep(0.32, 0.72, foamNoise);

  float shoreFoam = 0.0;
  if (uHasShore > 0.5) {
    float shallow = 1.0 - smoothstep(0.03, max(uShoreDepth, 0.05), localDepth);
    float shoreBreakup = 0.5 + 0.5 * fbmLod(vWorldPos.xz * 1.8 - vec2(t * 0.25, t * 0.4), 4, footprint * 1.8);
    float shoreBand = 0.5 + 0.5 * sin(localDepth * 14.0 - t * 2.2 + shoreBreakup * 3.5);
    shoreFoam = shallow * smoothstep(0.2, 0.78, shoreBand * 0.65 + shoreBreakup * 0.55);
  }

  float flowFoam = 0.0;
  if (uFlowMode == 1) {
    vec2 rUv = vec2(dot(evalXZ, flowDir) * 0.35, dot(evalXZ, vec2(-flowDir.y, flowDir.x)) * 2.1);
    float streak = 0.5 + 0.5 * fbmLod(rUv, 4, footprint * 0.9);
    flowFoam = smoothstep(0.62, 0.92, streak) * 0.45;
  } else if (uFlowMode == 2) {
    vec2 wUv = vec2(dot(evalXZ, flowDir) * 0.25, dot(evalXZ, vec2(-flowDir.y, flowDir.x)) * 3.4);
    float cascade = 0.5 + 0.5 * fbmLod(wUv, 4, footprint * 1.1);
    flowFoam = smoothstep(0.24, 0.75, cascade) * 0.85;
  }

  float foam = clamp((crestFoam + shoreFoam + flowFoam + impactFoam) * uFoamAmount, 0.0, 1.0);
  vec3 foamLit = uFoamColor * (sunLight * (max(dot(n, sunDir), 0.0) * 0.45 + 0.22 * backlit) + skyAmb * 0.75);

  vec3 waterCol = skyRefl * F + transmitted * (1.0 - F) + glint;
  vec3 finalCol = mix(waterCol, foamLit, foam);
  fragColor = vec4(max(finalCol, vec3(0.0)), uOpacity);
}
`;

function setNormalizedVec3(
  target: THREE.Vector3,
  input: readonly [number, number, number] | THREE.Vector3,
  fallback: readonly [number, number, number],
): void {
  const x = input instanceof THREE.Vector3 ? input.x : input[0];
  const y = input instanceof THREE.Vector3 ? input.y : input[1];
  const z = input instanceof THREE.Vector3 ? input.z : input[2];
  if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
    target.set(x, y, z);
    if (target.lengthSq() > 1e-12) {
      target.normalize();
      return;
    }
  }
  target.set(fallback[0], fallback[1], fallback[2]).normalize();
}

export function createAnalyticWater(opts: AnalyticWaterOptions = {}): AnalyticWaterHandle {
  const presetName = opts.preset ?? "ocean";
  if (!Object.hasOwn(ANALYTIC_WATER_PRESETS, presetName)) {
    throw new Error(
      `Unknown analytic water preset ${JSON.stringify(presetName)}; expected ${ANALYTIC_WATER_PRESET_IDS.join(" | ")}`,
    );
  }
  const preset = ANALYTIC_WATER_PRESETS[presetName];

  const [width, depthSize] = Array.isArray(opts.size)
    ? [positiveOr(opts.size[0], 600), positiveOr(opts.size[1], 600)]
    : [
        positiveOr(opts.size as number | undefined, 600),
        positiveOr(opts.size as number | undefined, 600),
      ];

  const displace = opts.displace ?? false;
  const segments = Math.max(
    1,
    Math.min(512, Math.round(positiveOr(opts.segments, displace ? 128 : 1))),
  );
  const opacity = clamp(finiteOr(opts.opacity, preset.opacity), 0, 1);
  const hasShore = typeof opts.shoreY === "number" && Number.isFinite(opts.shoreY);

  const ext =
    opts.extinction instanceof THREE.Vector3
      ? new THREE.Vector3(
          Math.max(0, finiteOr(opts.extinction.x, preset.extinction[0])),
          Math.max(0, finiteOr(opts.extinction.y, preset.extinction[1])),
          Math.max(0, finiteOr(opts.extinction.z, preset.extinction[2])),
        )
      : new THREE.Vector3(
          Math.max(0, finiteOr(opts.extinction?.[0], preset.extinction[0])),
          Math.max(0, finiteOr(opts.extinction?.[1], preset.extinction[1])),
          Math.max(0, finiteOr(opts.extinction?.[2], preset.extinction[2])),
        );

  const sunDir = new THREE.Vector3();
  setNormalizedVec3(sunDir, opts.sunDir ?? preset.sunDir, preset.sunDir);
  const flowMode = opts.flowMode ?? (presetName === "river" ? "river" : "ocean");
  const flowModeId = flowMode === "waterfall" ? 2 : flowMode === "river" ? 1 : 0;
  const impactRings = Array.from(
    { length: MAX_WATER_IMPACT_RINGS },
    () => new THREE.Vector4(0, 0, -100, 0),
  );
  let impactCursor = 0;

  const uniforms: AnalyticWaterUniforms = {
    uTime: { value: 0 },
    uDepth: { value: positiveOr(opts.depth, preset.depth) },
    uShoreY: { value: hasShore ? opts.shoreY! : 0 },
    uHasShore: { value: hasShore ? 1 : 0 },
    uShoreDepth: { value: positiveOr(opts.shoreDepth, preset.shoreDepth) },
    uSwellLength: { value: positiveOr(opts.swellLength, preset.swellLength) },
    uSwellHeight: { value: Math.max(0, finiteOr(opts.swellHeight, preset.swellHeight)) },
    uChop: { value: clamp(finiteOr(opts.chop, preset.chop), 0.1, 0.95) },
    uWindAngle: { value: finiteOr(opts.windAngle, preset.windAngle) },
    uWindSpread: { value: clamp(finiteOr(opts.windSpread, preset.windSpread), 0, Math.PI) },
    uWaveCount: { value: clamp(Math.round(finiteOr(opts.waveCount, preset.waveCount)), 1, 12) },
    uSpeed: { value: Math.max(0, finiteOr(opts.speed, preset.speed)) },
    uFlowMode: { value: flowModeId },
    uCausticsMode: { value: opts.causticsMode === "analytic" ? 1 : 0 },
    uBasinHalfSize: { value: new THREE.Vector2(width * 0.5, depthSize * 0.5) },
    uMeniscusMargin: { value: Math.max(0, finiteOr(opts.meniscusMargin, 0)) },
    uImpactRings: { value: impactRings },
    uImpactRingCount: { value: 0 },
    uRoughness: { value: clamp(finiteOr(opts.roughness, preset.roughness), 0.01, 0.9) },
    uExtinction: { value: ext },
    uScatterColor: { value: new THREE.Color(opts.scatterColor ?? preset.scatterColor) },
    uSeabedColor: { value: new THREE.Color(opts.seabedColor ?? preset.seabedColor) },
    uCrestColor: { value: new THREE.Color(opts.crestColor ?? preset.crestColor) },
    uFoamAmount: { value: Math.max(0, finiteOr(opts.foamAmount, preset.foamAmount)) },
    uFoamColor: { value: new THREE.Color(opts.foamColor ?? preset.foamColor) },
    uSunDir: { value: sunDir },
    uSunColor: { value: new THREE.Color(opts.sunColor ?? preset.sunColor) },
    uSunIntensity: { value: Math.max(0, finiteOr(opts.sunIntensity, preset.sunIntensity)) },
    uSkyZenith: { value: new THREE.Color(opts.skyZenith ?? preset.skyZenith) },
    uSkyHorizon: { value: new THREE.Color(opts.skyHorizon ?? preset.skyHorizon) },
    uOpacity: { value: opacity },
    uDisplace: { value: displace ? 1 : 0 },
  };

  const material = new THREE.ShaderMaterial({
    name: `analytic-water-${presetName}`,
    glslVersion: THREE.GLSL3,
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: ANALYTIC_WATER_VERTEX,
    fragmentShader: ANALYTIC_WATER_FRAGMENT,
    transparent: opacity < 1,
    depthWrite: opts.depthWrite ?? opacity >= 1,
    side: opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    fog: false,
  });

  const geometry = new THREE.PlaneGeometry(width, depthSize, segments, segments);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "analytic-water";
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = finiteOr(opts.y, 0);
  mesh.receiveShadow = opts.receiveShadow ?? false;

  const setSun = (
    dir: readonly [number, number, number] | THREE.Vector3,
    color?: THREE.ColorRepresentation,
    intensity?: number,
  ): void => {
    setNormalizedVec3(uniforms.uSunDir.value, dir, preset.sunDir);
    if (color !== undefined) uniforms.uSunColor.value.set(color);
    if (intensity !== undefined && Number.isFinite(intensity)) {
      uniforms.uSunIntensity.value = Math.max(0, intensity);
    }
  };

  const setSky = (
    zenith: THREE.ColorRepresentation,
    horizon: THREE.ColorRepresentation,
  ): void => {
    uniforms.uSkyZenith.value.set(zenith);
    uniforms.uSkyHorizon.value.set(horizon);
  };

  const addImpactRing = (x: number, z: number, triggerTime: number, amplitude = 1): void => {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(triggerTime)) return;
    const idx = impactCursor % MAX_WATER_IMPACT_RINGS;
    impactRings[idx].set(x, z, triggerTime, Math.max(0, finiteOr(amplitude, 1)));
    impactCursor++;
    uniforms.uImpactRingCount.value = Math.min(impactCursor, MAX_WATER_IMPACT_RINGS);
  };

  const clearImpactRings = (): void => {
    for (let i = 0; i < MAX_WATER_IMPACT_RINGS; i++) {
      impactRings[i].set(0, 0, -100, 0);
    }
    impactCursor = 0;
    uniforms.uImpactRingCount.value = 0;
  };

  const update = (t: number): void => {
    uniforms.uTime.value = Number.isFinite(t) ? normalizeZero(t) : 0;
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
  };

  return {
    mesh,
    material,
    uniforms,
    setSun,
    setSky,
    addImpactRing,
    clearImpactRings,
    update,
    dispose,
  };
}

export interface RainGlassMaterialOptions {
  tint?: THREE.ColorRepresentation;
  reflectionColor?: THREE.ColorRepresentation;
  backgroundTexture?: THREE.Texture | null;
  dropDensity?: number;
  streakDensity?: number;
  speed?: number;
  refraction?: number;
  fresnelStrength?: number;
  opacity?: number;
  intensity?: number;
  seed?: number;
}

export interface RainGlassMaterialHandle {
  material: THREE.ShaderMaterial;
  update: (t: number) => void;
  setIntensity: (v: number) => void;
  dispose: () => void;
}

const RAIN_GLASS_VERTEX = `
out vec2 vUv;
out vec3 vNormalWorld;
out vec3 vWorldPos;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormalWorld = normalize(transpose(inverse(mat3(modelMatrix))) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const RAIN_GLASS_FRAGMENT = `
precision highp float;
uniform vec3 uTint;
uniform vec3 uReflectionColor;
uniform sampler2D uBgTex;
uniform float uHasBg;
uniform float uDropDensity;
uniform float uStreakDensity;
uniform float uSpeed;
uniform float uRefraction;
uniform float uFresnelStrength;
uniform float uOpacity;
uniform float uIntensity;
uniform float uTime;
uniform float uSeed;

in vec2 vUv;
in vec3 vNormalWorld;
in vec3 vWorldPos;
out vec4 fragColor;

uint pcgRain(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

vec2 hash22Rain(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)));
  uint h1 = pcgRain(q.x + pcgRain(q.y + uint(int(floor(uSeed * 97.0)))));
  uint h2 = pcgRain(h1 ^ 0x9e3779b9u);
  return vec2(float(h1 >> 8u), float(h2 >> 8u)) * (1.0 / 16777216.0);
}

vec3 rainStreakLayer(vec2 uv, float scale, float t) {
  vec2 aspect = vec2(2.0, 1.0);
  vec2 st = uv * scale * aspect;
  st.y += t * 0.28;
  vec2 id = floor(st);
  vec2 gv = fract(st) - 0.5;
  vec2 h = hash22Rain(id);
  float phase = t * (0.65 + 0.65 * h.x) + h.y * 6.28318;
  float wiggle = sin(st.y * 6.28 + h.y * 12.0) * 0.12;
  float dropY = -sin(phase + sin(phase + sin(phase) * 0.45)) * 0.42;
  vec2 dropPos = vec2((h.x - 0.5) * 0.58 + wiggle, dropY);
  vec2 d = (gv - dropPos) * aspect;
  float dropDist = length(d);
  float mainDrop = 1.0 - smoothstep(0.04, 0.24, dropDist);
  vec2 trailPos = vec2((gv.x - dropPos.x) * aspect.x, (fract(gv.y * 8.0) - 0.5) * 0.18);
  float trailMask = smoothstep(-0.02, 0.04, gv.y - dropPos.y) * (1.0 - smoothstep(dropPos.y, max(dropPos.y + 1e-4, 0.5), gv.y));
  float trailDrop = (1.0 - smoothstep(0.02, 0.11, length(trailPos))) * trailMask * 0.65;
  vec2 normalOff = d * mainDrop * 3.8 + trailPos * trailDrop * 2.2;
  return vec3(normalOff, clamp(mainDrop + trailDrop, 0.0, 1.0));
}

vec3 staticDropLayer(vec2 uv, float scale, float t) {
  vec2 st = uv * scale;
  vec2 id = floor(st);
  vec2 gv = fract(st) - 0.5;
  vec2 h = hash22Rain(id + vec2(43.0, 19.0));
  vec2 off = (h - 0.5) * 0.6;
  vec2 d = gv - off;
  float life = fract(t * 0.18 + h.x);
  float fade = smoothstep(0.0, 0.15, life) * (1.0 - smoothstep(0.75, 1.0, life));
  float mask = (1.0 - smoothstep(0.03, 0.18, length(d))) * fade;
  return vec3(d * mask * 3.2, mask);
}

void main() {
  float t = uTime * uSpeed;
  vec3 l1 = rainStreakLayer(vUv, uStreakDensity, t);
  vec3 l2 = rainStreakLayer(vUv + vec2(0.37, 0.19), uStreakDensity * 1.45, t * 1.25);
  vec3 st = staticDropLayer(vUv, uDropDensity, t);

  vec2 refractOff = (l1.xy + l2.xy * 0.75 + st.xy * 0.55) * uRefraction * uIntensity;
  float wetness = clamp((l1.z + l2.z * 0.7 + st.z * 0.5) * uIntensity, 0.0, 1.0);

  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  vec3 nW = normalize(vNormalWorld);
  vec3 upRef = abs(nW.y) > 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec3 tW = normalize(cross(upRef, nW));
  vec3 bW = cross(nW, tW);
  vec3 n = normalize(nW + (tW * refractOff.x + bW * refractOff.y) * 2.5);
  float ndotv = clamp(abs(dot(n, viewDir)), 0.0, 1.0);
  float fresnel = 0.04 + 0.96 * pow(max(1.0 - ndotv, 0.0), 5.0);

  vec3 refractedCol = uTint;
  if (uHasBg > 0.5) {
    refractedCol *= texture(uBgTex, clamp(vUv + refractOff, vec2(0.002), vec2(0.998))).rgb;
  } else {
    float grad = clamp(vUv.y + refractOff.y * 2.0, 0.0, 1.0);
    refractedCol *= mix(vec3(0.18, 0.24, 0.34), vec3(0.62, 0.74, 0.88), grad);
  }

  float glint = pow(max(dot(reflect(-viewDir, n), normalize(vec3(0.35, 0.82, 0.45))), 0.0), 42.0) * wetness;
  vec3 col = mix(refractedCol, uReflectionColor, clamp(fresnel * uFresnelStrength, 0.0, 0.95))
    + uReflectionColor * glint * 1.6;
  float alpha = clamp(uOpacity + wetness * 0.32 + fresnel * 0.25, 0.0, 1.0);
  fragColor = vec4(max(col, vec3(0.0)), alpha);
}
`;

export function createRainGlassMaterial(opts: RainGlassMaterialOptions = {}): RainGlassMaterialHandle {
  const fallbackBg = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  fallbackBg.needsUpdate = true;

  const material = new THREE.ShaderMaterial({
    name: "rain-glass",
    glslVersion: THREE.GLSL3,
    uniforms: {
      uTint: { value: new THREE.Color(opts.tint ?? "#d8e8f2") },
      uReflectionColor: { value: new THREE.Color(opts.reflectionColor ?? "#c8def0") },
      uBgTex: { value: opts.backgroundTexture ?? fallbackBg },
      uHasBg: { value: opts.backgroundTexture ? 1 : 0 },
      uDropDensity: { value: positiveOr(opts.dropDensity, 18) },
      uStreakDensity: { value: positiveOr(opts.streakDensity, 6.5) },
      uSpeed: { value: Math.max(0, finiteOr(opts.speed, 1.0)) },
      uRefraction: { value: clamp(finiteOr(opts.refraction, 0.045), 0, 0.25) },
      uFresnelStrength: { value: clamp(finiteOr(opts.fresnelStrength, 0.85), 0, 2) },
      uOpacity: { value: clamp(finiteOr(opts.opacity, 0.38), 0, 1) },
      uIntensity: { value: Math.max(0, finiteOr(opts.intensity, 1.0)) },
      uTime: { value: 0 },
      uSeed: { value: finiteOr(opts.seed, 11.7) },
    },
    vertexShader: RAIN_GLASS_VERTEX,
    fragmentShader: RAIN_GLASS_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const update = (t: number): void => {
    material.uniforms.uTime.value = Number.isFinite(t) ? t : 0;
  };

  const setIntensity = (v: number): void => {
    if (!Number.isFinite(v)) return;
    material.uniforms.uIntensity.value = Math.max(0, v);
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    material.dispose();
    fallbackBg.dispose();
  };

  return { material, update, setIntensity, dispose };
}

export interface InteriorWindowMaterialOptions {
  backAtlas?: THREE.Texture;
  backAtlasCols?: number;
  backAtlasRows?: number;
  planeSize?: readonly [number, number] | THREE.Vector2;
  depth?: number;
  backScale?: number;
  windowId?: readonly [number, number, number] | THREE.Vector3;
  interiorEmissive?: THREE.ColorRepresentation;
  litRatio?: number;
  coolChance?: number;
  glassFresnelStrength?: number;
  glassThickness?: number;
  lod?: number;
  instanced?: boolean;
  emissiveVariation?: EmissiveVariation;
  seed?: number;
}

export interface InteriorWindowMaterialHandle {
  material: InteriorMappingMaterial;
  setLitRatio: (v: number) => void;
  setLod: (v: number) => void;
  dispose: () => void;
}

function buildProceduralRoomAtlas(
  cols: number,
  rows: number,
  cellSize: number,
  seed: number,
): THREE.DataTexture {
  const width = cols * cellSize;
  const height = rows * cellSize;
  const data = new Uint8Array(width * height * 4);
  const rand = mulberry32(seed);

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const warm = rand() > 0.25;
      const wallR = warm ? 150 + rand() * 55 : 115 + rand() * 45;
      const wallG = warm ? 132 + rand() * 45 : 130 + rand() * 50;
      const wallB = warm ? 105 + rand() * 40 : 155 + rand() * 55;
      const floorScale = 0.42 + rand() * 0.2;
      const ceilScale = 1.15;
      const hasLamp = rand() > 0.35;
      const hasShelf = rand() > 0.4;

      for (let py = 0; py < cellSize; py++) {
        const v = (py + 0.5) / cellSize;
        for (let px = 0; px < cellSize; px++) {
          const u = (px + 0.5) / cellSize;
          let r = wallR;
          let g = wallG;
          let b = wallB;

          const dx = Math.abs(u - 0.5);
          const dy = Math.abs(v - 0.5);
          if (v < 0.22 && dy > dx) {
            r *= floorScale;
            g *= floorScale;
            b *= floorScale;
          } else if (v > 0.8 && dy > dx) {
            r *= ceilScale;
            g *= ceilScale;
            b *= ceilScale;
            if (hasLamp && Math.hypot(u - 0.5, v - 0.89) < 0.08) {
              r = 255;
              g = 242;
              b = 215;
            }
          } else if (dx > 0.32 && dx > dy) {
            r *= 0.78;
            g *= 0.78;
            b *= 0.8;
          } else if (hasShelf && Math.abs(u - 0.5) < 0.22 && v > 0.26 && v < 0.68) {
            const stripe = ((Math.floor(v * 20) + Math.floor(u * 16)) & 1) === 0 ? 0.55 : 0.72;
            r *= stripe;
            g *= stripe * 0.95;
            b *= stripe * 0.9;
          }

          const gx = col * cellSize + px;
          const gy = row * cellSize + py;
          const idx = (gy * width + gx) * 4;
          data[idx] = clamp(Math.round(r), 0, 255);
          data[idx + 1] = clamp(Math.round(g), 0, 255);
          data[idx + 2] = clamp(Math.round(b), 0, 255);
          data[idx + 3] = 255;
        }
      }
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function createInteriorWindowMaterial(
  opts: InteriorWindowMaterialOptions = {},
): InteriorWindowMaterialHandle {
  const cols = clamp(Math.round(positiveOr(opts.backAtlasCols, 4)), 1, 8);
  const rows = clamp(Math.round(positiveOr(opts.backAtlasRows, 4)), 1, 8);
  const ownedAtlas = opts.backAtlas
    ? null
    : buildProceduralRoomAtlas(cols, rows, 64, Math.round(finiteOr(opts.seed, 29)));

  const planeSize =
    opts.planeSize instanceof THREE.Vector2
      ? opts.planeSize.clone()
      : new THREE.Vector2(
          positiveOr(opts.planeSize?.[0], 2.4),
          positiveOr(opts.planeSize?.[1], 3.2),
        );
  const windowId =
    opts.windowId instanceof THREE.Vector3
      ? opts.windowId.clone()
      : new THREE.Vector3(
          finiteOr(opts.windowId?.[0], 0),
          finiteOr(opts.windowId?.[1], 0),
          finiteOr(opts.windowId?.[2], 0),
        );

  const emissiveVariation: EmissiveVariation | undefined =
    opts.emissiveVariation ??
    (opts.litRatio !== undefined || opts.coolChance !== undefined
      ? {
          litRatio: clamp(finiteOr(opts.litRatio, 0.55), 0, 1),
          coolChance: clamp(finiteOr(opts.coolChance, 0.24), 0, 1),
        }
      : undefined);

  const params: InteriorMappingMaterialParameters = {
    backAtlas: opts.backAtlas ?? ownedAtlas!,
    backAtlasCols: cols,
    backAtlasRows: rows,
    planeSize,
    depth: positiveOr(opts.depth, 1.2),
    backScale: clamp(finiteOr(opts.backScale, 0.66), 0.05, 0.999),
    windowId,
    interiorEmissive: new THREE.Color(opts.interiorEmissive ?? "#ffe8c2"),
    glassFresnelStrength: clamp(finiteOr(opts.glassFresnelStrength, 0.5), 0, 2),
    glassThickness: Math.max(0, finiteOr(opts.glassThickness, 0.04)),
    lod: clamp(finiteOr(opts.lod, 1), 0, 1),
    instanced: opts.instanced ?? false,
    roughness: 0.08,
    metalness: 0.05,
    ...(emissiveVariation ? { emissiveVariation } : {}),
  };

  const material = new InteriorMappingMaterial(params);
  material.name = "interior-window";

  const setLitRatio = (v: number): void => {
    if (!Number.isFinite(v)) return;
    material.setEmissiveVariation({
      ...emissiveVariation,
      litRatio: clamp(v, 0, 1),
    });
  };

  const setLod = (v: number): void => {
    if (!Number.isFinite(v)) return;
    material.lod = clamp(v, 0, 1);
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    material.dispose();
    ownedAtlas?.dispose();
  };

  return { material, setLitRatio, setLod, dispose };
}

export interface ClearGlassOptions {
  name?: string;
  color?: THREE.ColorRepresentation;
  faceOpacity?: number;
  edgeOpacity?: number;
  fresnelPower?: number;
  roughness?: number;
  envMapIntensity?: number;
  side?: THREE.Side;
  reflectionOnly?: boolean;
  lamps?: boolean;
}

export function clearGlass(opts: ClearGlassOptions = {}): THREE.MeshPhysicalMaterial {
  const reflectionOnly = opts.reflectionOnly ?? false;
  const faceOpacity = clamp(finiteOr(opts.faceOpacity, reflectionOnly ? 0.06 : 0.03), 0, 1);
  const edgeOpacity = clamp(finiteOr(opts.edgeOpacity, 0.55), 0, 1);
  const fresnelPower = Math.max(0.5, finiteOr(opts.fresnelPower, 3));
  const roughness = clamp(finiteOr(opts.roughness, reflectionOnly ? 0.04 : 0.03), 0, 1);
  const envMapIntensity = Math.max(0, finiteOr(opts.envMapIntensity, reflectionOnly ? 1.0 : 1.3));
  const side = opts.side ?? THREE.DoubleSide;

  const glass = new THREE.MeshPhysicalMaterial({
    name: opts.name ?? "clear-glass",
    color: opts.color ?? (reflectionOnly ? "#000000" : "#6f8a88"),
    transparent: true,
    opacity: reflectionOnly ? faceOpacity : 1,
    roughness,
    metalness: 0,
    envMapIntensity,
    side,
    depthWrite: false,
    ...(reflectionOnly
      ? {
          blending: THREE.CustomBlending,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.OneMinusSrcAlphaFactor,
        }
      : {}),
  });

  if (reflectionOnly) {
    addMaterialHook(glass, {
      id: "clear-glass-reflection",
      key: "film-stage-clear-glass-reflection",
      onBeforeCompile(shader) {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <lights_fragment_end>",
          "#include <lights_fragment_end>\nreflectedLight.directDiffuse = reflectedLight.indirectDiffuse = reflectedLight.directSpecular = vec3(0.0);",
        );
      },
    });
    return glass;
  }

  const mirrored = opts.lamps === false ? "reflectedLight.indirectSpecular" : "totalSpecular";
  const uGlassFace = { value: faceOpacity };
  const uGlassEdge = { value: edgeOpacity };
  const uGlassPower = { value: fresnelPower };
  addMaterialHook(glass, {
    id: "clear-glass-fresnel",
    key: `film-stage-clear-glass-fresnel-${mirrored}`,
    uniforms: { uGlassFace, uGlassEdge, uGlassPower },
    onBeforeCompile(shader) {
      shader.fragmentShader = `uniform float uGlassFace;\nuniform float uGlassEdge;\nuniform float uGlassPower;\n${shader.fragmentShader}`.replace(
        "#include <opaque_fragment>",
        `float facing = clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
        float body = mix(uGlassFace, uGlassEdge, pow(max(1.0 - facing, 0.0), uGlassPower));
        float seen = clamp(body + dot(${mirrored}, vec3(0.3, 0.59, 0.11)), 0.001, 1.0);
        outgoingLight = (totalDiffuse * body + ${mirrored}) / seen;
        diffuseColor.a = seen;
        #include <opaque_fragment>`,
      );
    },
  });
  return glass;
}

const SURFACES_PCG_NOISE = `uint surfPcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
float surfHash(vec2 p) {
  ivec2 q = ivec2(floor(p));
  uint h = surfPcg(uint(q.x) + surfPcg(uint(q.y) + 1013904223u));
  return float(h >> 8u) * (1.0 / 16777216.0);
}
float surfValue(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(surfHash(i), surfHash(i + vec2(1.0, 0.0)), f.x),
    mix(surfHash(i + vec2(0.0, 1.0)), surfHash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float surfFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * surfValue(p);
    p = mat2(1.6, -1.2, 1.2, 1.6) * p + 7.7;
    a *= 0.5;
  }
  return s;
}`;

function swapSurfaceChunk(source: string, from: string, to: string): string {
  if (!source.includes(from)) {
    throw new Error(`surfaces shader missing chunk "${from}"`);
  }
  return source.replace(from, to);
}

function surfacesPcgBlock(fragmentShader: string): string {
  return fragmentShader.includes("uint surfPcg(") ? "" : `${SURFACES_PCG_NOISE}\n`;
}

function attachSurfaceWorld(shader: THREE.WebGLProgramParametersWithUniforms): void {
  if (!shader.vertexShader.includes("varying vec3 vSurfWorld;")) {
    shader.vertexShader = swapSurfaceChunk(
      swapSurfaceChunk(
        shader.vertexShader,
        "#include <common>",
        "#include <common>\nvarying vec3 vSurfWorld;\nvarying vec3 vSurfWorldN;",
      ),
      "#include <begin_vertex>",
      "#include <begin_vertex>\nvSurfWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvSurfWorldN = normalize(mat3(modelMatrix) * objectNormal);",
    );
  }
  if (!shader.fragmentShader.includes("varying vec3 vSurfWorld;")) {
    shader.fragmentShader = swapSurfaceChunk(
      shader.fragmentShader,
      "#include <common>",
      `#include <common>\nvarying vec3 vSurfWorld;\nvarying vec3 vSurfWorldN;\n${surfacesPcgBlock(shader.fragmentShader)}`,
    );
  }
}

export interface LiquidMeniscusOptions {
  radius?: number;
  bottomY?: number;
  topY?: number;
  meniscusRise?: number;
  color?: THREE.ColorRepresentation;
  surfaceColor?: THREE.ColorRepresentation;
  faceOpacity?: number;
  edgeOpacity?: number;
  segments?: number;
  lamps?: boolean;
  name?: string;
}

export interface LiquidMeniscusHandle {
  group: THREE.Group;
  bodyMesh: THREE.Mesh;
  capMesh: THREE.Mesh;
  dispose: () => void;
}

export function createLiquidMeniscus(
  opts: LiquidMeniscusOptions = {},
): LiquidMeniscusHandle {
  const radius = Math.max(0.002, finiteOr(opts.radius, 0.033));
  const bottomY = finiteOr(opts.bottomY, 0.01);
  const topY = Math.max(bottomY + 0.002, finiteOr(opts.topY, 0.085));
  const rise = Math.max(0.0002, finiteOr(opts.meniscusRise, 0.0006));
  const segments = Math.max(12, Math.round(finiteOr(opts.segments, 48)));

  const bodyGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0, bottomY),
      new THREE.Vector2(radius, bottomY),
      new THREE.Vector2(radius, topY),
    ],
    segments,
  );
  const bodyMat = clearGlass({
    name: `${opts.name ?? "liquid"}-body`,
    color: opts.color ?? "#8fb0b4",
    faceOpacity: opts.faceOpacity ?? 0.06,
    edgeOpacity: opts.edgeOpacity ?? 0.4,
    lamps: opts.lamps,
  });
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.castShadow = false;

  const capGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0, topY - rise),
      new THREE.Vector2(radius * 0.72, topY - rise * 0.65),
      new THREE.Vector2(radius, topY),
    ],
    segments,
  );
  const capMat = clearGlass({
    name: `${opts.name ?? "liquid"}-surface`,
    color: opts.surfaceColor ?? "#b9ced0",
    faceOpacity: Math.min(1, (opts.faceOpacity ?? 0.06) + 0.1),
    edgeOpacity: Math.min(1, (opts.edgeOpacity ?? 0.4) + 0.1),
    lamps: opts.lamps,
  });
  const capMesh = new THREE.Mesh(capGeo, capMat);
  capMesh.castShadow = false;

  const group = new THREE.Group();
  group.name = opts.name ?? "LiquidMeniscus";
  group.add(bodyMesh, capMesh);
  let disposed = false;

  return {
    group,
    bodyMesh,
    capMesh,
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      bodyGeo.dispose();
      bodyMat.dispose();
      capGeo.dispose();
      capMat.dispose();
    },
  };
}

export interface GlassEdgeOptions {
  profile: readonly (readonly [number, number])[];
  segments?: number;
  name?: string;
  color?: THREE.ColorRepresentation;
  faceOpacity?: number;
  edgeOpacity?: number;
  fresnelPower?: number;
  lamps?: boolean;
}

export interface GlassEdgeHandle {
  mesh: THREE.Mesh;
  material: THREE.MeshPhysicalMaterial;
  dispose: () => void;
}

export function createGlassEdge(opts: GlassEdgeOptions): GlassEdgeHandle {
  const segments = Math.max(8, Math.round(finiteOr(opts.segments, 56)));
  const points = opts.profile.map(([x, y]) => new THREE.Vector2(x, y));
  const geometry = new THREE.LatheGeometry(points, segments);
  const material = clearGlass({
    name: opts.name ?? "glass-edge",
    color: opts.color ?? "#6f8a88",
    faceOpacity: opts.faceOpacity ?? 0.03,
    edgeOpacity: opts.edgeOpacity ?? 0.55,
    fresnelPower: opts.fresnelPower ?? 3,
    lamps: opts.lamps,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = opts.name ?? "GlassEdge";
  mesh.castShadow = false;
  let disposed = false;

  return {
    mesh,
    material,
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}

export interface SafetyDotsOptions {
  width?: number;
  pitch?: number;
  color?: THREE.ColorRepresentation;
  opacity?: number;
  name?: string;
}

export interface SafetyDotsHandle {
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  dispose: () => void;
}

export function createSafetyDots(opts: SafetyDotsOptions = {}): SafetyDotsHandle {
  const pitch = Math.max(0.008, finiteOr(opts.pitch, 0.026));
  const width = Math.max(pitch, finiteOr(opts.width, 1.2));
  const map = createCanvasTexture(
    pitch,
    pitch * 2,
    (c, w, h) => {
      c.clearRect(0, 0, w, h);
      c.fillStyle = "#ffffff";
      c.beginPath();
      for (const y of [0, h * 0.5]) {
        c.moveTo(w * 0.71, y + w * 0.5);
        c.arc(w * 0.5, y + w * 0.5, w * 0.21, 0, Math.PI * 2);
      }
      c.fill();
    },
    { pxPerM: 3200 },
  );
  map.wrapS = THREE.RepeatWrapping;
  const material = new THREE.MeshStandardMaterial({
    name: opts.name ?? "Frosted safety dots",
    color: opts.color ?? "#e4eaec",
    map,
    transparent: true,
    opacity: clamp(finiteOr(opts.opacity, 0.42), 0, 1),
    roughness: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const count = Math.max(1, Math.floor(width / pitch));
  const geometry = new THREE.PlaneGeometry(count * pitch, pitch * 2);
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * count);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = opts.name ?? "SafetyDots";
  mesh.renderOrder = 3;
  let disposed = false;

  return {
    mesh,
    material,
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
      map.dispose();
    },
  };
}

export interface RoomGlassOptions {
  name?: string;
  color?: THREE.ColorRepresentation;
  roughness?: number;
  envMapIntensity?: number;
  roomDepth?: number;
  emissiveGain?: number;
}

export class RoomPaneBatch {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uv: number[] = [];
  private readonly room: number[] = [];

  add(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    seed: number,
    ry = 0,
    curtains = 1,
  ): void {
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
      [1, 1],
      [0, 1],
    ] as const) {
      const lx = (u - 0.5) * w;
      this.pos.push(x + lx * c, y + (v - 0.5) * h, z - lx * s);
      this.nor.push(s, 0, c);
      this.uv.push(u, v);
      this.room.push(w, h, seed, curtains);
    }
  }

  absorb(other: RoomPaneBatch, x: number, y: number, z: number, ry: number): void {
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    for (let i = 0; i < other.pos.length; i += 3) {
      const px = other.pos[i]!;
      const py = other.pos[i + 1]!;
      const pz = other.pos[i + 2]!;
      const nx = other.nor[i]!;
      const ny = other.nor[i + 1]!;
      const nz = other.nor[i + 2]!;
      this.pos.push(x + px * c + pz * s, y + py, z - px * s + pz * c);
      this.nor.push(nx * c + nz * s, ny, nz * c - nx * s);
    }
    for (const v of other.uv) this.uv.push(v);
    for (const v of other.room) this.room.push(v);
  }

  mesh(material: THREE.Material, name = "RoomPanes"): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("aRoom", new THREE.Float32BufferAttribute(this.room, 4));
    const m = new THREE.Mesh(g, material);
    m.name = name;
    m.receiveShadow = true;
    return m;
  }
}

export function createRoomGlass(opts: RoomGlassOptions = {}): THREE.MeshStandardMaterial {
  const depth = Math.max(0.5, finiteOr(opts.roomDepth, 3.2));
  const emissiveGain = Math.max(0, finiteOr(opts.emissiveGain, 0.62));
  const material = new THREE.MeshStandardMaterial({
    name: opts.name ?? "room-glass",
    color: opts.color ?? "#0d0f10",
    roughness: clamp(finiteOr(opts.roughness, 0.07), 0.02, 1),
    metalness: 0,
    envMapIntensity: Math.max(0, finiteOr(opts.envMapIntensity, 1.5)),
  });

  addMaterialHook(material, {
    id: "rayboxed-room-glass",
    key: "film-stage-room-glass",
    uniforms: {
      uRoomDepth: { value: depth },
      uRoomEmissiveGain: { value: emissiveGain },
    },
    onBeforeCompile(shader) {
      shader.vertexShader = swapSurfaceChunk(
        swapSurfaceChunk(
          shader.vertexShader,
          "#include <common>",
          "#include <common>\nattribute vec4 aRoom;\nvarying vec4 vRoom;\nvarying vec2 vPane;\nvarying vec3 vRayIn;",
        ),
        "#include <project_vertex>",
        `#include <project_vertex>
vRoom = aRoom;
vPane = uv;
{
  vec3 wn = normalize(mat3(modelMatrix) * objectNormal);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), wn) + vec3(1e-5, 0.0, 0.0));
  vec3 d = (modelMatrix * vec4(transformed, 1.0)).xyz - cameraPosition;
  vRayIn = vec3(dot(d, right), d.y, -dot(d, wn));
}`,
      );
      shader.fragmentShader = swapSurfaceChunk(
        shader.fragmentShader,
        "#include <common>",
        `#include <common>
uniform float uRoomDepth;
uniform float uRoomEmissiveGain;
varying vec4 vRoom;
varying vec2 vPane;
varying vec3 vRayIn;
${surfacesPcgBlock(shader.fragmentShader)}
vec3 roomBoxColor(vec2 uv, vec3 ray, float w, float h, float seed) {
  float depth = uRoomDepth;
  vec3 p = vec3((uv.x - 0.5) * w, (uv.y - 0.5) * h, 0.0);
  vec3 d = normalize(ray);
  d.x = abs(d.x) < 1e-5 ? 1e-5 : d.x;
  d.y = abs(d.y) < 1e-5 ? 1e-5 : d.y;
  d.z = abs(d.z) < 1e-5 ? 1e-5 : d.z;
  vec3 lo = vec3(-w * 0.5 - 0.7, -h * 0.5 - 0.9, 0.0);
  vec3 hi = vec3(w * 0.5 + 0.7, h * 0.5 + 0.45, depth);
  vec3 t = max((lo - p) / d, (hi - p) / d);
  float k = min(t.x, min(t.y, t.z));
  vec3 q = p + d * k;
  float s1 = surfHash(vec2(seed, 1.7));
  float s2 = surfHash(vec2(seed, 5.1));
  float s3 = surfHash(vec2(seed, 9.3));
  vec3 paint = mix(vec3(0.34, 0.36, 0.31), mix(vec3(0.42, 0.36, 0.28), vec3(0.28, 0.36, 0.38), s2), s1);
  vec3 c = paint;
  if (k == t.y) c = d.y > 0.0 ? vec3(0.45, 0.44, 0.42) : vec3(0.16, 0.12, 0.09);
  else if (k == t.x) c *= 0.8;
  else {
    float picture = step(abs(q.x - (s3 - 0.5)), 0.28) * step(abs(q.y - 0.35), 0.2);
    c = mix(c, vec3(0.3 + s1 * 0.4, 0.18, 0.12), picture);
    float shelf = step(q.y, -0.1 + 0.8 * s2) * step(abs(q.x + 0.5 - s3), 0.55);
    c = mix(c, vec3(0.15, 0.10, 0.07) * (0.7 + 0.6 * step(0.5, fract(q.y * 3.0))), shelf * 0.9);
  }
  if (k == t.x || k == t.z) c = mix(c * vec3(0.62, 0.75, 0.66), c, smoothstep(-0.35, -0.33, q.y));
  float fall = exp(-q.z * 0.85);
  c *= 0.10 + 0.62 * fall;
  c *= smoothstep(0.0, 0.5, min(min(q.x - lo.x, hi.x - q.x), min(q.y - lo.y, hi.y - q.y))) * 0.5 + 0.5;
  float lamp = step(0.86, surfHash(vec2(seed, 13.0)));
  c += lamp * paint * vec3(1.0, 0.72, 0.4) * 0.5;
  return c;
}`,
      );
      shader.fragmentShader = swapSurfaceChunk(
        shader.fragmentShader,
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
{
  float seed = vRoom.z;
  vec3 room = roomBoxColor(vPane, vRayIn, vRoom.x, vRoom.y, seed);
  float kind = surfHash(vec2(seed, 21.0));
  float wave = 0.5 + 0.5 * sin(vPane.x * vRoom.x * 46.0 + 3.0 * sin(vPane.y * 2.0 + seed));
  float open = 0.12 + 0.75 * surfHash(vec2(seed, 23.0));
  float side = abs(vPane.x - 0.5) * 2.0;
  float cover = kind < 0.46 ? smoothstep(open, open + 0.02, side) : kind < 0.60 ? step(0.5 + 0.45 * surfHash(vec2(seed, 27.0)), vPane.y) : kind < 0.68 ? 1.0 : 0.0;
  vec3 dye = vec3(0.60, 0.57, 0.50);
  float pick = surfHash(vec2(seed, 31.0));
  if (pick < 0.22) dye = vec3(0.45, 0.50, 0.38);
  else if (pick < 0.40) dye = vec3(0.52, 0.30, 0.26);
  else if (pick < 0.58) dye = vec3(0.32, 0.42, 0.52);
  else if (pick < 0.7) dye = vec3(0.58, 0.46, 0.28);
  float flower = step(0.78, surfValue(vPane * vRoom.xy * 14.0 + seed)) * step(pick, 0.5);
  dye = mix(dye, dye * vec3(1.25, 0.8, 0.7), flower);
  room = mix(room, dye * (0.16 + 0.26 * wave), cover * vRoom.w);
  totalEmissiveRadiance += room * uRoomEmissiveGain;
  float smear = surfFbm(vPane * vec2(5.0, 3.0) + seed);
  diffuseColor.rgb += vec3(0.05, 0.047, 0.04) * smear;
  roughnessFactor = 0.05 + 0.10 * smear;
  vec3 wob = vec3(surfFbm(vPane * 2.6 + seed * 3.0) - 0.47, surfFbm(vPane * 2.6 + seed * 7.0) - 0.47, 0.0);
  normal = normalize(normal + wob * 0.05 + vec3(surfHash(vec2(seed, 3.0)) - 0.5, surfHash(vec2(seed, 4.0)) - 0.5, 0.0) * 0.03);
}`,
      );
    },
  });
  return material;
}

export interface WeatherStreaksOptions {
  groundY?: number;
  floorHeight?: number;
  floors?: number;
  seed?: number;
  streakStrength?: number;
  sootStrength?: number;
  clone?: boolean;
  sillAnchors?: readonly (readonly [number, number, number, number])[];
  pipeAnchors?: readonly (readonly [number, number, number])[];
  waterlineY?: number;
  waterlineBand?: number;
}

const MAX_WEATHER_ANCHORS = 8;

function packAnchorVec4List(
  anchors: readonly (readonly number[])[] | undefined,
  defaultW: number,
): { vectors: THREE.Vector4[]; count: number } {
  const count = Math.min(MAX_WEATHER_ANCHORS, anchors?.length ?? 0);
  const vectors: THREE.Vector4[] = [];
  for (let i = 0; i < MAX_WEATHER_ANCHORS; i++) {
    const a = i < count ? anchors![i] : undefined;
    vectors.push(
      a
        ? new THREE.Vector4(
            finiteOr(a[0], 0),
            finiteOr(a[1], 0),
            finiteOr(a[2], 0),
            a.length > 3 ? positiveOr(a[3], defaultW) : defaultW,
          )
        : new THREE.Vector4(0, 0, 0, defaultW),
    );
  }
  return { vectors, count };
}

export function applyWeatherStreaks<T extends THREE.MeshStandardMaterial>(
  surface: T,
  opts: WeatherStreaksOptions = {},
): T {
  const mat = (opts.clone ? surface.clone() : surface) as T;
  const groundY = finiteOr(opts.groundY, 0);
  const floorHeight = Math.max(0.5, finiteOr(opts.floorHeight, 3.2));
  const floors = Math.max(1, Math.round(finiteOr(opts.floors, 4)));
  const topY = groundY + floorHeight * (floors - 1);
  const seed = finiteOr(opts.seed, 1) * 3.17;
  const streakStrength = clamp(finiteOr(opts.streakStrength, 0.62), 0, 1);
  const sootStrength = clamp(finiteOr(opts.sootStrength, 1), 0, 1);
  const sills = packAnchorVec4List(opts.sillAnchors, 1.2);
  const pipes = packAnchorVec4List(opts.pipeAnchors, 1.0);
  const hasWaterline = typeof opts.waterlineY === "number" && Number.isFinite(opts.waterlineY);
  const waterlineY = hasWaterline ? opts.waterlineY! : 0;
  const waterlineBand = positiveOr(opts.waterlineBand, 0.18);

  const uniforms = {
    uWeatherGround: { value: groundY },
    uWeatherFloor: { value: floorHeight },
    uWeatherTop: { value: topY },
    uWeatherSeed: { value: seed },
    uWeatherStreak: { value: streakStrength },
    uWeatherSoot: { value: sootStrength },
    uWeatherSills: { value: sills.vectors },
    uWeatherSillCount: { value: sills.count },
    uWeatherPipes: { value: pipes.vectors },
    uWeatherPipeCount: { value: pipes.count },
    uWeatherWaterline: { value: new THREE.Vector3(waterlineY, waterlineBand, hasWaterline ? 1 : 0) },
  };

  addMaterialHook(mat, {
    id: "weather-streaks",
    key: "film-stage-weather-streaks",
    uniforms,
    onBeforeCompile(shader) {
      attachSurfaceWorld(shader);
      shader.fragmentShader = swapSurfaceChunk(
        shader.fragmentShader,
        "#include <clipping_planes_pars_fragment>",
        `#include <clipping_planes_pars_fragment>
uniform float uWeatherGround, uWeatherFloor, uWeatherTop, uWeatherSeed, uWeatherStreak, uWeatherSoot;
uniform vec4 uWeatherSills[${MAX_WEATHER_ANCHORS}];
uniform float uWeatherSillCount;
uniform vec4 uWeatherPipes[${MAX_WEATHER_ANCHORS}];
uniform float uWeatherPipeCount;
uniform vec3 uWeatherWaterline;`,
      );
      shader.fragmentShader = swapSurfaceChunk(
        shader.fragmentShader,
        "#include <color_fragment>",
        `#include <color_fragment>
{
  vec3 wn = normalize(vSurfWorldN + vec3(1e-6));
  float along = (abs(wn.x) > 0.6 ? vSurfWorld.z : vSurfWorld.x) + uWeatherSeed * 7.0;
  float up = vSurfWorld.y;
  float upright = 1.0 - smoothstep(0.3, 0.7, abs(wn.y));
  vec2 q = vec2(along, mix(vSurfWorld.z, up, upright));
  float cloud = surfFbm(q * 0.28);
  float fine = surfFbm(q * 2.4);
  float under = 1.0 - fract((up - uWeatherGround) / uWeatherFloor);
  float streak = surfFbm(vec2(along * 3.6, up * 0.22)) * 0.6 + surfFbm(vec2(along * 13.0, up * 0.5)) * 0.4;
  float run = smoothstep(0.46, 0.74, streak) * (0.35 + 0.65 * exp(-under * 2.2)) * upright;
  float crown = exp(-max(uWeatherTop - up, 0.0) * 0.55) * smoothstep(0.38, 0.6, surfFbm(vec2(along * 2.1, up * 0.3 + 5.0))) * upright;
  float foot = exp(-max(up - 0.2, 0.0) * 1.1) * uWeatherSoot;
  diffuseColor.rgb *= 0.80 + 0.42 * cloud;
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.50, 0.47, 0.43), clamp(run * uWeatherStreak + crown * 0.55, 0.0, 0.85));
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.46, 0.42, 0.37), foot * (0.35 + 0.65 * fine));
  float bleach = smoothstep(0.6, 0.78, surfFbm(q * 0.55 + 30.0)) * upright;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.16 + 0.018, bleach * 0.7);
  for (int i = 0; i < ${MAX_WEATHER_ANCHORS}; i++) {
    if (float(i) >= uWeatherSillCount) break;
    vec4 sill = uWeatherSills[i];
    float drop = sill.y - up;
    if (drop >= 0.0 && drop < 4.5) {
      vec2 dXZ = vSurfWorld.xz - sill.xz;
      vec2 hN = normalize(vec2(wn.x, wn.z) + vec2(1e-5, 0.0));
      vec2 hT = vec2(-hN.y, hN.x);
      float alongSill = abs(dot(dXZ, hT));
      float depthOff = abs(dot(dXZ, hN));
      float halfW = max(sill.w * 0.5, 0.05);
      float spanMask = (1.0 - smoothstep(halfW * 0.78, halfW * 1.05, alongSill))
        * (1.0 - smoothstep(0.15, 0.65, depthOff));
      float sillNoise = surfFbm(vec2(along * 4.8 + float(i) * 3.1, up * 0.35)) * 0.65
        + surfFbm(vec2(along * 14.0, up * 0.75)) * 0.35;
      float edgeBias = 0.45 + 0.55 * smoothstep(halfW * 0.45, halfW * 0.95, alongSill);
      float sillMask = spanMask * edgeBias * upright * smoothstep(0.0, 0.03, drop)
        * exp(-drop * 0.72) * smoothstep(0.32, 0.72, sillNoise);
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.42, 0.39, 0.35), clamp(sillMask * uWeatherStreak * 1.25, 0.0, 0.88));
    }
  }
  for (int i = 0; i < ${MAX_WEATHER_ANCHORS}; i++) {
    if (float(i) >= uWeatherPipeCount) break;
    vec4 pipe = uWeatherPipes[i];
    float drop = pipe.y - up;
    if (drop >= 0.0 && drop < 3.0) {
      float hDist = length(vSurfWorld.xz - pipe.xz);
      float coneR = 0.08 + 0.06 * clamp(drop, 0.0, 1.5);
      float pMask = (1.0 - smoothstep(coneR * 0.35, coneR, hDist))
        * upright * smoothstep(0.0, 0.02, drop) * exp(-drop * 1.15);
      float rustNoise = surfFbm(vec2(along * 6.5 + float(i) * 5.7, up * 0.9));
      float rust = clamp(pMask * (0.45 + 0.75 * rustNoise), 0.0, 0.92);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.55, 0.24, 0.09) + vec3(0.09, 0.025, 0.005), rust);
    }
  }
  if (uWeatherWaterline.z > 0.5) {
    float band = max(uWeatherWaterline.y, 0.02);
    float wobble = (surfFbm(vec2(along * 2.2, vSurfWorld.z * 2.2)) - 0.5) * band * 0.35;
    float relY = (up + wobble) - uWeatherWaterline.x;
    float relBand = relY / (band * 0.38);
    float tideLine = exp(-(relBand * relBand));
    float efflor = tideLine * smoothstep(0.25, 0.75, surfFbm(vec2(along * 7.5, up * 5.0)));
    float subTide = 1.0 - smoothstep(-band * 0.2, band * 0.15, relY);
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.58, 0.60, 0.54), subTide * 0.65);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.18 + vec3(0.11, 0.106, 0.098), clamp(efflor * 0.75, 0.0, 0.85));
  }
}`,
      );
    },
  });
  return mat;
}

export type JointedGroutProjection = "xz" | "uv" | "triplanar";

export interface JointedGroutOptions {
  slabSize?: number;
  stripWidth?: number;
  origin?: readonly [number, number];
  groutColor?: THREE.ColorRepresentation;
  projection?: JointedGroutProjection;
  recessNormal?: number;
  jointAO?: number;
  tileRoughnessJitter?: number;
  groutRoughness?: number;
  tileTintJitter?: number;
  chipRate?: number;
  chipTilt?: number;
}

export function applyJointedGrout<T extends THREE.Material>(
  material: T,
  opts: JointedGroutOptions = {},
): T {
  const slabSize = Math.max(0.05, finiteOr(opts.slabSize, 1.2));
  const stripWidth = Math.max(0.0005, finiteOr(opts.stripWidth, 0.0022));
  const origin: readonly [number, number] = [
    finiteOr(opts.origin?.[0], 0),
    finiteOr(opts.origin?.[1], 0),
  ];
  const color = new THREE.Color(opts.groutColor ?? "#59431f");
  const projId = opts.projection === "uv" ? 1 : opts.projection === "triplanar" ? 2 : 0;
  const recessNormal = Math.max(0, finiteOr(opts.recessNormal, 0));
  const jointAO = clamp(finiteOr(opts.jointAO, 0), 0, 1);
  const tileRoughnessJitter = Math.max(0, finiteOr(opts.tileRoughnessJitter, 0));
  const groutRoughness =
    typeof opts.groutRoughness === "number" && Number.isFinite(opts.groutRoughness)
      ? clamp(opts.groutRoughness, 0.02, 1)
      : -1;
  const tileTintJitter = Math.max(0, finiteOr(opts.tileTintJitter, 0));
  const chipRate = clamp(finiteOr(opts.chipRate, 0), 0, 1);
  const chipTilt = Math.max(0, finiteOr(opts.chipTilt, chipRate > 0 ? 0.28 : 0));

  addMaterialHook(material, {
    id: "jointed-grout",
    key: "film-stage-jointed-grout",
    uniforms: {
      uGroutOrigin: { value: new THREE.Vector2(origin[0], origin[1]) },
      uGroutSlabSize: { value: slabSize },
      uGroutStrip: { value: stripWidth / slabSize },
      uGroutColor: { value: color.clone() },
      uGroutProj: { value: projId },
      uGroutRecessNormal: { value: recessNormal },
      uGroutJointAO: { value: jointAO },
      uGroutRoughJitter: { value: tileRoughnessJitter },
      uGroutRoughness: { value: groutRoughness },
      uGroutTintJitter: { value: tileTintJitter },
      uGroutChipRate: { value: chipRate },
      uGroutChipTilt: { value: chipTilt },
    },
    onBeforeCompile(shader) {
      const hasGuardedNormal = shader.vertexShader.includes(
        "#if defined ( USE_ENVMAP ) || defined ( USE_SKINNING )",
      );
      const hasBeginNormal = shader.vertexShader.includes("#include <beginnormal_vertex>");
      const groutNormalExpr = hasGuardedNormal
        ? `#if defined( USE_ENVMAP ) || defined( USE_SKINNING )
  vec3 groutN = mat3(modelMatrix) * objectNormal;
#else
  vec3 groutN = mat3(modelMatrix) * normal;
#endif`
        : hasBeginNormal
          ? "vec3 groutN = mat3(modelMatrix) * objectNormal;"
          : "vec3 groutN = mat3(modelMatrix) * normal;";
      shader.vertexShader = swapSurfaceChunk(
        swapSurfaceChunk(
          shader.vertexShader,
          "#include <common>",
          `#include <common>
uniform vec2 uGroutOrigin;
uniform float uGroutSlabSize;
varying vec2 vSlab;
varying vec2 vGroutUv;
varying vec3 vGroutWorld;
varying vec3 vGroutWorldN;`,
        ),
        "#include <project_vertex>",
        `#include <project_vertex>
{
  vec4 groutWp = modelMatrix * vec4(transformed, 1.0);
  vGroutWorld = groutWp.xyz;
  ${groutNormalExpr}
  vGroutWorldN = length(groutN) > 1e-6 ? normalize(groutN) : vec3(0.0, 1.0, 0.0);
  vSlab = (groutWp.xz - uGroutOrigin) / uGroutSlabSize;
  vGroutUv = (uv - uGroutOrigin) / uGroutSlabSize;
}`,
      );
      let frag = swapSurfaceChunk(
        swapSurfaceChunk(
          shader.fragmentShader,
          "#include <common>",
          `#include <common>
uniform float uGroutStrip;
uniform vec3 uGroutColor;
uniform float uGroutProj;
uniform float uGroutRecessNormal;
uniform float uGroutJointAO;
uniform float uGroutRoughJitter;
uniform float uGroutRoughness;
uniform float uGroutTintJitter;
uniform float uGroutChipRate;
uniform float uGroutChipTilt;
uniform float uGroutSlabSize;
uniform vec2 uGroutOrigin;
varying vec2 vSlab;
varying vec2 vGroutUv;
varying vec3 vGroutWorld;
varying vec3 vGroutWorldN;
${surfacesPcgBlock(shader.fragmentShader)}
float gGroutLine = 0.0;
float gGroutChipMask = 0.0;
vec2 gGroutTileId = vec2(0.0);
vec2 gGroutAway = vec2(0.5);
vec2 gGroutCellLocal = vec2(0.0);
vec3 gGroutAxisU = vec3(1.0, 0.0, 0.0);
vec3 gGroutAxisV = vec3(0.0, 0.0, 1.0);
vec2 gGroutChipDir = vec2(0.0);`,
        ),
        "#include <map_fragment>",
        `#include <map_fragment>
{
  vec2 coordXZ = vSlab;
  vec2 coordUV = vGroutUv;
  vec2 coordZY = (vGroutWorld.zy - uGroutOrigin) / uGroutSlabSize;
  vec2 coordXY = (vGroutWorld.xy - uGroutOrigin) / uGroutSlabSize;
  vec2 fwXZ = max(fwidth(coordXZ), vec2(1e-5));
  vec2 fwUV = max(fwidth(coordUV), vec2(1e-5));
  vec2 fwZY = max(fwidth(coordZY), vec2(1e-5));
  vec2 fwXY = max(fwidth(coordXY), vec2(1e-5));
  vec3 dpDx = dFdx(vGroutWorld);
  vec3 dpDy = dFdy(vGroutWorld);
  vec2 duvDx = dFdx(coordUV);
  vec2 duvDy = dFdy(coordUV);
  vec2 slab = coordXZ;
  vec2 pixel = fwXZ;
  if (uGroutProj > 0.5 && uGroutProj < 1.5) {
    slab = coordUV;
    pixel = fwUV;
    float uvDet = duvDx.x * duvDy.y - duvDx.y * duvDy.x;
    if (abs(uvDet) > 1e-10) {
      vec3 uDir = (dpDx * duvDy.y - dpDy * duvDx.y) / uvDet;
      vec3 vDir = (-dpDx * duvDy.x + dpDy * duvDx.x) / uvDet;
      gGroutAxisU = length(uDir) > 1e-6 ? normalize(uDir) : vec3(1.0, 0.0, 0.0);
      gGroutAxisV = length(vDir) > 1e-6 ? normalize(vDir) : vec3(0.0, 0.0, 1.0);
    }
  } else if (uGroutProj >= 1.5) {
    vec3 an = abs(length(vGroutWorldN) > 1e-6 ? normalize(vGroutWorldN) : vec3(0.0, 1.0, 0.0));
    if (an.y >= an.x && an.y >= an.z) {
      slab = coordXZ;
      pixel = fwXZ;
      gGroutAxisU = vec3(1.0, 0.0, 0.0);
      gGroutAxisV = vec3(0.0, 0.0, 1.0);
    } else if (an.x >= an.z) {
      slab = coordZY;
      pixel = fwZY;
      gGroutAxisU = vec3(0.0, 0.0, 1.0);
      gGroutAxisV = vec3(0.0, 1.0, 0.0);
    } else {
      slab = coordXY;
      pixel = fwXY;
      gGroutAxisU = vec3(1.0, 0.0, 0.0);
      gGroutAxisV = vec3(0.0, 1.0, 0.0);
    }
  }
  float strip = uGroutStrip;
  vec2 drawn = clamp(vec2(strip), pixel * 0.5, vec2(0.5));
  vec2 cellLocal = fract(slab - 0.5) - 0.5;
  vec2 away = abs(cellLocal);
  vec2 line = (1.0 - smoothstep(drawn - pixel * 0.75, drawn + pixel * 0.75, away)) * clamp(strip / drawn, 0.0, 1.0);
  float groutMask = max(line.x, line.y);
  gGroutLine = groutMask;
  gGroutTileId = floor(slab);
  gGroutAway = away;
  gGroutCellLocal = cellLocal;
  if (uGroutTintJitter > 0.0) {
    float tHash = surfHash(gGroutTileId + vec2(3.7, 11.3));
    diffuseColor.rgb *= 1.0 + (tHash - 0.5) * 2.0 * uGroutTintJitter * (1.0 - groutMask);
  }
  if (uGroutChipRate > 0.0) {
    vec2 tileUv = fract(slab);
    vec2 cornerKey = gGroutTileId * 2.0 + step(vec2(0.5), tileUv);
    float cRand = surfHash(cornerKey + vec2(41.9, 19.3));
    float cEnabled = step(1.0 - uGroutChipRate, cRand);
    float cornerRadius = length(max(vec2(0.0), away - vec2(strip)));
    float chipExtent = 0.035 + 0.045 * surfHash(cornerKey + vec2(7.1, 29.7));
    float chipShape = (1.0 - smoothstep(chipExtent * 0.55, chipExtent, cornerRadius)) * cEnabled * (1.0 - groutMask);
    gGroutChipMask = chipShape;
    gGroutChipDir = normalize(cellLocal + vec2(1e-5));
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.22, 0.94, 0.78) + vec3(0.04, 0.028, 0.018), chipShape * 0.65);
  }
  if (uGroutJointAO > 0.0) {
    float minEdge = min(away.x, away.y);
    float aoBand = 1.0 - smoothstep(strip, strip + 0.045, minEdge);
    diffuseColor.rgb *= 1.0 - uGroutJointAO * max(groutMask, aoBand * 0.65) * 0.55;
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, uGroutColor, groutMask);
}`,
      );
      if (frag.includes("#include <roughnessmap_fragment>")) {
        frag = swapSurfaceChunk(
          frag,
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
{
  if (uGroutRoughJitter > 0.0) {
    float rHash = surfHash(gGroutTileId + vec2(17.1, 5.9));
    roughnessFactor = clamp(roughnessFactor + (rHash - 0.5) * 2.0 * uGroutRoughJitter * (1.0 - gGroutLine), 0.02, 1.0);
  }
  if (gGroutChipMask > 0.001) {
    roughnessFactor = mix(roughnessFactor, max(roughnessFactor, 0.76), gGroutChipMask);
  }
  if (uGroutRoughness >= 0.0) {
    roughnessFactor = mix(roughnessFactor, uGroutRoughness, gGroutLine);
  }
}`,
        );
      }
      if (frag.includes("#include <normal_fragment_maps>")) {
        frag = swapSurfaceChunk(
          frag,
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
{
  vec3 worldTilt = vec3(0.0);
  if (uGroutRecessNormal > 0.0) {
    vec2 edgeD = gGroutAway;
    vec2 bevelWeight = (1.0 - smoothstep(vec2(uGroutStrip), vec2(uGroutStrip + 0.035), edgeD)) * (1.0 - gGroutLine);
    vec2 bevel2D = sign(gGroutCellLocal) * bevelWeight * uGroutRecessNormal;
    worldTilt += gGroutAxisU * bevel2D.x + gGroutAxisV * bevel2D.y;
  }
  if (uGroutChipTilt > 0.0 && gGroutChipMask > 0.001) {
    worldTilt += (gGroutAxisU * gGroutChipDir.x + gGroutAxisV * gGroutChipDir.y) * (gGroutChipMask * uGroutChipTilt);
  }
  if (dot(worldTilt, worldTilt) > 1e-8) {
    normal = normalize(normal - (viewMatrix * vec4(worldTilt, 0.0)).xyz);
  }
}`,
        );
      }
      shader.fragmentShader = frag;
    },
  });
  return material;
}

export interface StoneSlabOptions {
  x?: number;
  y?: number;
  z?: number;
  width: number;
  depth: number;
  seed?: number;
  parent?: THREE.Object3D;
}

export function createStoneSlab(
  material: THREE.Material,
  opts: StoneSlabOptions,
): THREE.Mesh {
  const w = Math.max(0.05, opts.width);
  const d = Math.max(0.05, opts.depth);
  const g = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI * 0.5).translate(w * 0.5, 0, d * 0.5);
  const roll = mulberry32(opts.seed ?? 400);
  const du = roll() * 7;
  const dv = roll() * 7;
  const turn = (Math.floor(roll() * 4) * Math.PI) * 0.5;
  const cosT = Math.cos(turn);
  const sinT = Math.sin(turn);
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let k = 0; k < uv.count; k++) {
    const px = p.getX(k);
    const pz = p.getZ(k);
    uv.setXY(k, px * cosT - pz * sinT + du, px * sinT + pz * cosT + dv);
  }
  const m = new THREE.Mesh(g, material);
  m.name = "StoneSlab";
  m.position.set(opts.x ?? 0, opts.y ?? 0, opts.z ?? 0);
  m.castShadow = false;
  m.receiveShadow = true;
  opts.parent?.add(m);
  return m;
}

export interface RoadPaintOptions {
  laneWidth?: number;
  laneCount?: number;
  roadHalfWidth?: number;
  stopX?: number;
  zebraRange?: readonly [number, number];
  macroTexture?: THREE.Texture | null;
  wornTexture?: THREE.Texture | null;
}

export function applyRoadPaint<T extends THREE.MeshStandardMaterial>(
  material: T,
  opts: RoadPaintOptions = {},
): T {
  const laneWidth = Math.max(1.5, finiteOr(opts.laneWidth, 3.2));
  const laneCount = Math.max(1, Math.round(finiteOr(opts.laneCount, 4)));
  const edgeOffset = Math.max(2, finiteOr(opts.roadHalfWidth, 12.75));
  const stopX = finiteOr(opts.stopX, -27);
  const zebraMin = opts.zebraRange?.[0] ?? -31.6;
  const zebraMax = opts.zebraRange?.[1] ?? -28.4;

  addMaterialHook(material, {
    id: "road-paint-wear",
    key: "film-stage-road-paint",
    uniforms: {
      tRoadMacro: { value: opts.macroTexture ?? null },
      tRoadOther: { value: opts.wornTexture ?? null },
      uHasRoadMacro: { value: opts.macroTexture ? 1 : 0 },
      uHasRoadOther: { value: opts.wornTexture ? 1 : 0 },
      uStopX: { value: stopX },
      uZebraRange: { value: new THREE.Vector2(zebraMin, zebraMax) },
      uRoadLaneWidth: { value: laneWidth },
      uRoadLaneCount: { value: laneCount },
      uRoadEdgeOffset: { value: edgeOffset },
    },
    onBeforeCompile(shader) {
      attachSurfaceWorld(shader);
      shader.fragmentShader = swapSurfaceChunk(
        shader.fragmentShader,
        "#include <clipping_planes_pars_fragment>",
        `#include <clipping_planes_pars_fragment>
uniform sampler2D tRoadMacro;
uniform sampler2D tRoadOther;
uniform float uHasRoadMacro;
uniform float uHasRoadOther;
uniform float uStopX;
uniform vec2 uZebraRange;
uniform float uRoadLaneWidth;
uniform float uRoadLaneCount;
uniform float uRoadEdgeOffset;
float roadSdLine(float v, float at, float w) {
  float aa = max(fwidth(v), 0.004);
  return 1.0 - smoothstep(w - aa, w + aa, abs(v - at));
}
float roadCrackField(vec2 p, float scale, float width) {
  p = p * scale + 0.5 * vec2(surfFbm(p * scale * 2.4), surfFbm(p * scale * 2.4 + 9.0)) + 0.16 * scale * vec2(surfFbm(p * 4.0), surfFbm(p * 4.0 + 5.0));
  vec2 c = floor(p);
  float d1 = 9.0, d2 = 9.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 o = vec2(float(i), float(j));
      vec2 h = vec2(surfHash(c + o), surfHash(c + o + 17.3));
      float d = length(o + h - fract(p));
      if (d < d1) { d2 = d1; d1 = d; }
      else if (d < d2) d2 = d;
    }
  }
  float e = (d2 - d1) / scale;
  float aa = fwidth(e) + 0.001;
  return 1.0 - smoothstep(width, width + aa + 0.006, e);
}
vec4 gRoadPaint;
float gRoadTar;
float gRoadDust;`,
      );
      shader.fragmentShader = swapSurfaceChunk(
        shader.fragmentShader,
        "#include <map_fragment>",
        `#include <map_fragment>
{
  vec2 p = vSurfWorld.xz;
  float n1 = surfFbm(p * 0.35), n2 = surfFbm(p * 2.3 + 31.0), n3 = surfFbm(p * 9.0);
  if (uHasRoadMacro > 0.5) {
    vec3 macro = texture2D(tRoadMacro, p / 30.0).rgb;
    diffuseColor.rgb *= mix(1.0, dot(macro, vec3(0.333)) / 0.19, 0.55);
  }
  if (uHasRoadOther > 0.5) {
    vec3 other = vec3(dot(texture2D(tRoadOther, p / 2.0).rgb, vec3(0.333)) / 0.16 * 0.2) * vec3(1.02, 1.0, 0.96);
    diffuseColor.rgb = mix(diffuseColor.rgb, other, smoothstep(0.44, 0.58, surfFbm(p * 0.13 + 4.0)) * 0.6);
  }
  diffuseColor.rgb *= 0.86 + 0.34 * n1;
  float lane = abs(fract(abs(p.y) / uRoadLaneWidth) - 0.5) * uRoadLaneWidth;
  float wheel = exp(-pow((lane - 0.78) / 0.30, 2.0));
  float oil = exp(-pow(lane / 0.22, 2.0)) * smoothstep(0.42, 0.75, surfFbm(vec2(p.x * 0.12, p.y * 0.5)));
  diffuseColor.rgb *= 1.0 + 0.13 * wheel - 0.24 * oil;
  vec2 cell = vec2(floor(p.x / 9.0), floor((p.y + 40.0) / 3.4));
  float h = surfHash(cell + 3.0);
  vec2 q = vec2(fract(p.x / 9.0) * 9.0, fract((p.y + 40.0) / 3.4) * 3.4);
  vec2 size = vec2(1.2 + 3.2 * surfHash(cell + 5.0), 0.9 + 1.3 * surfHash(cell + 8.0));
  vec2 off = vec2(0.6 + 3.0 * surfHash(cell + 11.0), 0.4 + 0.5 * surfHash(cell + 13.0));
  vec2 e = min(q - off, off + size - q) + 0.03 * (n3 - 0.5);
  float inside = smoothstep(0.0, 0.02, min(e.x, e.y)) * step(h, 0.13);
  float rim = inside * (1.0 - smoothstep(0.03, 0.07, min(e.x, e.y)));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.66, 0.66, 0.69), inside);
  float cracks = roadCrackField(p, 0.16, 0.012) * smoothstep(0.36, 0.5, n1) + roadCrackField(p + 40.0, 0.75, 0.005) * smoothstep(0.54, 0.64, surfFbm(p * 0.21 + 70.0));
  float seam = roadSdLine(mod(p.x + 0.25 * surfFbm(vec2(p.y * 0.4, floor(p.x / 14.0))), 14.0), 7.0, 0.012) * smoothstep(0.3, 0.5, surfFbm(vec2(p.x * 0.07, p.y * 0.3)));
  gRoadTar = clamp(max(max(cracks, seam), rim), 0.0, 1.0);
  diffuseColor.rgb *= 1.0 - 0.5 * gRoadTar;
  vec3 white = vec3(0.74, 0.73, 0.70);
  vec3 yellow = vec3(0.70, 0.44, 0.07);
  float keep = smoothstep(0.30, 0.46, 0.62 * n2 + 0.45 * n3) * (1.0 - 0.45 * wheel);
  float y = abs(p.y);
  float dy = roadSdLine(y, 0.17, 0.075);
  float dash = 0.0;
  float along = mod(p.x, 6.0);
  float on = smoothstep(0.0, 0.03, along) * (1.0 - smoothstep(2.0, 2.03, along));
  for (int i = 1; i < 32; i++) {
    if (float(i) >= uRoadLaneCount) break;
    dash = max(dash, roadSdLine(y, uRoadLaneWidth * float(i), 0.075) * on);
  }
  float edge = roadSdLine(y, uRoadEdgeOffset, 0.08);
  float stop = roadSdLine(p.x, uStopX, 0.2) * step(y, uRoadEdgeOffset) * step(0.35, y);
  float zebra = step(uZebraRange.x, p.x) * step(p.x, uZebraRange.y) * step(0.5, fract(p.y / 1.1)) * step(y, uRoadEdgeOffset);
  float w = max(max(dash, edge), max(stop, zebra * 0.9));
  gRoadPaint = vec4(mix(white, yellow, step(w, dy)), clamp(max(w, dy), 0.0, 1.0) * (0.16 + 0.8 * keep) * (1.0 - 0.8 * gRoadTar) * (1.0 - 0.75 * inside));
  diffuseColor.rgb = mix(diffuseColor.rgb, gRoadPaint.rgb * (0.8 + 0.3 * n3), gRoadPaint.a);
  float gutter = smoothstep(uRoadEdgeOffset - 1.15, uRoadEdgeOffset + 0.45, y);
  gRoadDust = clamp(gutter * (0.35 + 0.6 * n2) + 0.30 * smoothstep(0.5, 0.75, n1) * n2, 0.0, 1.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.205, 0.175, 0.138), gRoadDust * 0.6);
}`,
      );
      shader.fragmentShader = swapSurfaceChunk(
        shader.fragmentShader,
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor - 0.10 * gRoadTar + 0.10 * gRoadDust - 0.06 * gRoadPaint.a, 0.45, 1.0);`,
      );
    },
  });
  return material;
}

export interface SeaTimberHandle<T extends THREE.MeshStandardMaterial = THREE.MeshStandardMaterial> {
  material: T;
  glow: { value: number };
  dent: { value: THREE.Vector4 };
  setDent: (x: number, z: number, radius: number, strength: number) => void;
  setGlow: (glow: number) => void;
}

export interface SeaTimberOptions {
  key?: string;
  deckY?: number;
  tideRange?: readonly [number, number];
}

export function applySeaTimber<T extends THREE.MeshStandardMaterial>(
  material: T,
  opts: SeaTimberOptions = {},
): SeaTimberHandle<T> {
  const glow = { value: 0 };
  const dent = { value: new THREE.Vector4(0, 0, 0.0046, 0) };
  const deckY = finiteOr(opts.deckY, 0.9);
  const tideLo = opts.tideRange?.[0] ?? 0.18;
  const tideHi = opts.tideRange?.[1] ?? 0.5;
  material.vertexColors = true;

  addMaterialHook(material, {
    id: "sea-timber",
    key: `film-stage-sea-timber-${opts.key ?? "default"}`,
    uniforms: {
      uTimberGlow: glow,
      uTimberDent: dent,
      uTimberDeckY: { value: deckY },
      uTimberTide: { value: new THREE.Vector3(tideLo, tideHi, tideLo + 0.08) },
    },
    onBeforeCompile(shader) {
      shader.vertexShader = swapSurfaceChunk(
        swapSurfaceChunk(
          shader.vertexShader,
          "#include <common>",
          "#include <common>\nvarying vec3 vAtTimber;",
        ),
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvAtTimber = (modelMatrix * vec4(transformed, 1.0)).xyz;",
      );
      let f = swapSurfaceChunk(
        shader.fragmentShader,
        "#include <common>",
        `#include <common>
varying vec3 vAtTimber;
uniform float uTimberGlow;
uniform vec4 uTimberDent;
uniform float uTimberDeckY;
uniform vec3 uTimberTide;
${surfacesPcgBlock(shader.fragmentShader)}
float gTimberTide;
float gTimberNamed;
float gTimberClose;
float timberFibre(vec3 p) {
  return surfFbm(vec2(p.x * 620.0, p.z * 16.0)) * 0.65 + surfFbm(vec2(p.x * 1900.0 + 4.0, p.z * 44.0)) * 0.35;
}`,
      );
      f = swapSurfaceChunk(
        f,
        "#include <color_fragment>",
        `#include <color_fragment>
{
  float ragged = surfFbm(vec2(vAtTimber.x * 3.0 + vAtTimber.z * 2.0, vAtTimber.y * 1.5)) - 0.5;
  gTimberTide = 1.0 - smoothstep(uTimberTide.x, uTimberTide.y, vAtTimber.y + ragged * 0.35);
  float algae = 1.0 - smoothstep(0.0, uTimberTide.z, vAtTimber.y + ragged * 0.3);
  diffuseColor.rgb *= mix(1.0, 0.4, gTimberTide);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.055, 0.075, 0.03) * (0.5 + surfFbm(vAtTimber.xy * 22.0 + vAtTimber.z * 13.0)), algae * 0.75);
  diffuseColor.rgb *= 0.86 + 0.3 * surfFbm(vAtTimber.xz * 1.3 + vAtTimber.y);
  gTimberNamed = uTimberGlow * smoothstep(0.0, 0.12, vAtTimber.y) * (1.0 - smoothstep(0.93, 0.97, vAtTimber.y));
  gTimberClose = 1.0 - smoothstep(0.35, 1.5, length(vViewPosition));
  float pit = mix(9.0, length(vAtTimber.xz - uTimberDent.xy) / max(uTimberDent.z, 1e-5), uTimberDent.w * step(uTimberDeckY, vAtTimber.y));
  diffuseColor.rgb *= mix(1.0, 0.5 + 1.05 * timberFibre(vAtTimber), gTimberClose * 0.8 * smoothstep(0.7, 1.3, pit));
  float grain = 1.0 - abs(2.0 * surfFbm(vec2(vAtTimber.x * 420.0 + 2.0 * surfValue(vAtTimber.xz * 30.0), vAtTimber.z * 5.0)) - 1.0);
  diffuseColor.rgb *= 1.0 - 0.4 * gTimberClose * smoothstep(0.82, 0.99, grain);
  diffuseColor.rgb *= 1.0 - (0.5 * (1.0 - smoothstep(0.6, 1.04, pit)) + 0.2 * exp(-pow((pit - 1.0) * 5.0, 2.0)));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.4, 0.07) * (0.3 + 0.85 * dot(diffuseColor.rgb, vec3(0.333))), gTimberNamed * 0.85);
}`,
      );
      f = swapSurfaceChunk(
        f,
        "#include <roughnessmap_fragment>",
        "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.28, gTimberTide * 0.8);",
      );
      f = swapSurfaceChunk(
        f,
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
#ifndef FLAT_SHADED
totalEmissiveRadiance += gTimberNamed * vec3(1.0, 0.32, 0.03) * (0.2 + 1.5 * pow(max(0.0, 1.0 - abs(dot(normalize(vViewPosition), normalize(vNormal)))), 2.5)) * (0.35 + 2.0 * dot(diffuseColor.rgb, vec3(0.333)));
#else
totalEmissiveRadiance += gTimberNamed * vec3(1.0, 0.32, 0.03) * (0.2 + 1.5 * pow(max(0.0, 1.0 - abs(dot(normalize(vViewPosition), normal))), 2.5)) * (0.35 + 2.0 * dot(diffuseColor.rgb, vec3(0.333)));
#endif`,
      );
      f = swapSurfaceChunk(
        f,
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
{
  float e = 0.00035;
  float h0 = timberFibre(vAtTimber);
  vec3 lean = vec3(timberFibre(vAtTimber + vec3(e, 0.0, 0.0)) - h0, 0.0, (timberFibre(vAtTimber + vec3(0.0, 0.0, e * 6.0)) - h0) * 0.3) * 0.55 * gTimberClose;
  vec2 off = vAtTimber.xz - uTimberDent.xy;
  float d = length(off) / max(uTimberDent.z, 1e-5);
  float slope = uTimberDent.w * step(uTimberDeckY, vAtTimber.y) * (0.95 * d * (1.0 - smoothstep(0.75, 1.08, d)) - 0.32 * smoothstep(0.92, 1.12, d) * (1.0 - smoothstep(1.12, 1.6, d)));
  lean.xz += normalize(off + 1e-6) * slope;
  normal = normalize(normal - (viewMatrix * vec4(lean, 0.0)).xyz);
}`,
      );
      shader.fragmentShader = f;
    },
  });

  return {
    material,
    glow,
    dent,
    setDent(x, z, radius, strength) {
      dent.value.set(x, z, Math.max(1e-4, radius), clamp(strength, 0, 1));
    },
    setGlow(v) {
      glow.value = clamp(finiteOr(v, 0), 0, 2);
    },
  };
}

export interface GrazingSilhouetteFadeOptions {
  low?: number;
  high?: number;
}

export function applyGrazingSilhouetteFade<T extends THREE.Material>(
  material: T,
  opts: GrazingSilhouetteFadeOptions = {},
): T {
  const low = clamp(finiteOr(opts.low, 0.06), 0, 0.99);
  const high = clamp(finiteOr(opts.high, 0.36), low + 1e-3, 1);
  material.transparent = true;

  addMaterialHook(material, {
    id: "grazing-silhouette-fade",
    key: "film-stage-grazing-fade",
    uniforms: {
      uGrazingFade: { value: new THREE.Vector2(low, high) },
    },
    onBeforeCompile(shader) {
      shader.fragmentShader = swapSurfaceChunk(
        shader.fragmentShader,
        "#include <common>",
        "#include <common>\nuniform vec2 uGrazingFade;",
      );
      shader.fragmentShader = swapSurfaceChunk(
        shader.fragmentShader,
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
diffuseColor.a *= smoothstep(uGrazingFade.x, uGrazingFade.y, abs(dot(normal, normalize(vViewPosition))));`,
      );
    },
  });
  return material;
}
