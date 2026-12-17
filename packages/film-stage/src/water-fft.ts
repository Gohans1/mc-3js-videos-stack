import * as THREE from "three";

import { mulberry32 } from "./random";

export type JerlovWaterType =
  | "I"
  | "IA"
  | "IB"
  | "II"
  | "III"
  | "1C"
  | "3C"
  | "5C"
  | "7C"
  | "9C";

export interface JerlovWaterProfile {
  readonly type: JerlovWaterType;
  readonly category: "oceanic" | "coastal";
  readonly kdRgb: readonly [number, number, number];
  readonly sigmaA: readonly [number, number, number];
  readonly sigmaS: readonly [number, number, number];
  readonly henyeyGreensteinG: number;
  readonly scatterColor: string;
  readonly crestColor: string;
}

export const JERLOV_WATER_PROFILES: Readonly<Record<JerlovWaterType, JerlovWaterProfile>> = {
  I: {
    type: "I",
    category: "oceanic",
    kdRgb: [0.36, 0.063, 0.019],
    sigmaA: [0.34786, 0.055475, 0.011419],
    sigmaS: [0.000305, 0.001735, 0.003986],
    henyeyGreensteinG: 0.8224,
    scatterColor: "#04223b",
    crestColor: "#0d7488",
  },
  IA: {
    type: "IA",
    category: "oceanic",
    kdRgb: [0.37, 0.067, 0.026],
    sigmaA: [0.346839, 0.055912, 0.015692],
    sigmaS: [0.001473, 0.003601, 0.006527],
    henyeyGreensteinG: 0.8224,
    scatterColor: "#052640",
    crestColor: "#0f7c8c",
  },
  IB: {
    type: "IB",
    category: "oceanic",
    kdRgb: [0.375, 0.072, 0.036],
    sigmaA: [0.347157, 0.055954, 0.01722],
    sigmaS: [0.039535, 0.054168, 0.068924],
    henyeyGreensteinG: 0.8433,
    scatterColor: "#062b42",
    crestColor: "#148894",
  },
  II: {
    type: "II",
    category: "oceanic",
    kdRgb: [0.4, 0.089, 0.068],
    sigmaA: [0.347406, 0.05586, 0.017921],
    sigmaS: [0.231904, 0.365321, 0.514875],
    henyeyGreensteinG: 0.9366,
    scatterColor: "#093748",
    crestColor: "#1a9391",
  },
  III: {
    type: "III",
    category: "oceanic",
    kdRgb: [0.445, 0.12, 0.135],
    sigmaA: [0.345703, 0.058506, 0.033325],
    sigmaS: [0.694329, 1.002564, 1.45233],
    henyeyGreensteinG: 0.9198,
    scatterColor: "#0d4248",
    crestColor: "#20998a",
  },
  "1C": {
    type: "1C",
    category: "coastal",
    kdRgb: [0.45, 0.12, 0.25],
    sigmaA: [0.344859, 0.070094, 0.10534],
    sigmaS: [0.238176, 0.374189, 0.527191],
    henyeyGreensteinG: 0.9366,
    scatterColor: "#0e4d4f",
    crestColor: "#249c88",
  },
  "3C": {
    type: "3C",
    category: "coastal",
    kdRgb: [0.46, 0.19, 0.39],
    sigmaA: [0.335111, 0.124148, 0.199858],
    sigmaS: [0.605251, 0.646868, 0.690242],
    henyeyGreensteinG: 0.9198,
    scatterColor: "#145349",
    crestColor: "#2c9979",
  },
  "5C": {
    type: "5C",
    category: "coastal",
    kdRgb: [0.54, 0.3, 0.56],
    sigmaA: [0.339422, 0.155921, 0.321328],
    sigmaS: [1.127999, 1.198912, 1.280683],
    henyeyGreensteinG: 0.9157,
    scatterColor: "#1c5642",
    crestColor: "#389166",
  },
  "7C": {
    type: "7C",
    category: "coastal",
    kdRgb: [0.63, 0.46, 0.89],
    sigmaA: [0.272174, 0.214496, 0.460844],
    sigmaS: [2.026991, 2.282197, 2.555302],
    henyeyGreensteinG: 0.9116,
    scatterColor: "#265439",
    crestColor: "#4b8a58",
  },
  "9C": {
    type: "9C",
    category: "coastal",
    kdRgb: [0.76, 0.63, 1.6],
    sigmaA: [0.372794, 0.36991, 0.757338],
    sigmaS: [2.623574, 2.96821, 3.000582],
    henyeyGreensteinG: 0.9116,
    scatterColor: "#335232",
    crestColor: "#5e824c",
  },
};

export type FftOceanQuality = "draft" | "studio:lite" | "photoreal" | "cinema";

export interface FftOceanOptions {
  quality?: FftOceanQuality;
  cascades?: number;
  fftSize?: 64 | 128 | 256;
  lengthScales?: readonly number[];
  size?: number | readonly [number, number];
  segments?: number;
  y?: number;
  windSpeed?: number;
  windDirection?: number;
  fetch?: number;
  choppiness?: number;
  swell?: number;
  depth?: number;
  jerlovType?: JerlovWaterType;
  shoreY?: number;
  shoreDepth?: number;
  foamThreshold?: number;
  foamIntensity?: number;
  foamColor?: THREE.ColorRepresentation;
  seabedColor?: THREE.ColorRepresentation;
  scatterColor?: THREE.ColorRepresentation;
  crestColor?: THREE.ColorRepresentation;
  roughness?: number;
  sunDir?: readonly [number, number, number] | THREE.Vector3;
  sunColor?: THREE.ColorRepresentation;
  sunIntensity?: number;
  skyZenith?: THREE.ColorRepresentation;
  skyHorizon?: THREE.ColorRepresentation;
  snellsWindow?: boolean;
  seed?: number;
  opacity?: number;
}

export interface FftOceanHandle {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  material: THREE.ShaderMaterial;
  cascadeCount: number;
  fftSize: number;
  update: (t: number) => void;
  sampleHeight: (x: number, z: number, t: number) => number;
  setWind: (speed: number, dirRad: number) => void;
  setSun: (
    dir: readonly [number, number, number] | THREE.Vector3,
    color?: THREE.ColorRepresentation,
    intensity?: number,
  ) => void;
  setSky: (zenith: THREE.ColorRepresentation, horizon: THREE.ColorRepresentation) => void;
  dispose: () => void;
}

interface CpuWaveMode {
  kx: number;
  kz: number;
  omega: number;
  h0Re: number;
  h0Im: number;
  h0NegRe: number;
  h0NegIm: number;
}

interface CascadeGpu {
  lengthScale: number;
  kMin: number;
  kMax: number;
  h0Texture: THREE.DataTexture;
  dispFoamRT: THREE.WebGLRenderTarget;
  slopeVarRT: THREE.WebGLRenderTarget;
  cpuModes: CpuWaveMode[];
}

const GRAVITY = 9.81;
const TAU = Math.PI * 2;
const DEFAULT_LENGTH_SCALES: readonly number[] = [250, 47, 11, 3.1];

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const positiveOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;

function resolveQualityDefaults(quality: FftOceanQuality): {
  cascades: number;
  fftSize: 64 | 128 | 256;
  segments: number;
} {
  if (quality === "cinema") return { cascades: 4, fftSize: 256, segments: 256 };
  if (quality === "photoreal") return { cascades: 3, fftSize: 256, segments: 192 };
  return { cascades: 2, fftSize: 128, segments: 128 };
}

function dispersionOmega(kMag: number, depth: number): number {
  const k = Math.max(kMag, 1e-6);
  return Math.sqrt(GRAVITY * k * Math.tanh(Math.min(k * Math.max(depth, 0.25), 50)));
}

function dispersionDerivative(kMag: number, depth: number): number {
  const k = Math.max(kMag, 1e-6);
  const d = Math.max(depth, 0.25);
  const kd = Math.min(k * d, 50);
  const th = Math.tanh(kd);
  const ch = Math.cosh(kd);
  const omega = Math.sqrt(GRAVITY * k * th);
  return (GRAVITY * (th + kd / (ch * ch))) / Math.max(2 * omega, 1e-6);
}

function jonswapSpectrum(
  omega: number,
  windSpeed: number,
  fetch: number,
  depth: number,
  swell: number,
): number {
  const u = Math.max(windSpeed, 0.5);
  const f = Math.max(fetch, 500);
  const alpha = 0.076 * Math.pow((u * u) / (f * GRAVITY), 0.22);
  const omegaP = 22 * Math.pow((GRAVITY * GRAVITY) / (u * f), 1 / 3);
  const sigma = omega <= omegaP ? 0.07 : 0.09;
  const r = Math.exp(-Math.pow(omega - omegaP, 2) / (2 * sigma * sigma * omegaP * omegaP));
  const gamma = 3.3 + swell * 1.4;
  const pm =
    (alpha * GRAVITY * GRAVITY) /
    Math.max(Math.pow(omega, 5), 1e-9) *
    Math.exp(-1.25 * Math.pow(omegaP / Math.max(omega, 1e-5), 4));
  const jonswap = pm * Math.pow(gamma, r);
  const wh = omega * Math.sqrt(Math.max(depth, 0.25) / GRAVITY);
  const tma = wh <= 1 ? 0.5 * wh * wh : wh < 2 ? 1 - 0.5 * (2 - wh) * (2 - wh) : 1;
  return jonswap * tma;
}

function directionalSpread(theta: number, omega: number, omegaP: number, swell: number): number {
  const ratio = omega / Math.max(omegaP, 1e-4);
  const s = (ratio <= 1 ? 6.97 * Math.pow(ratio, 4.06) : 9.77 * Math.pow(ratio, -2.33)) + 16 * swell;
  const halfCos = Math.cos(theta * 0.5);
  const spread = Math.pow(Math.max(Math.abs(halfCos), 1e-5), Math.min(2 * s, 40));
  const norm = Math.sqrt(Math.min(s, 20) / Math.PI);
  return spread * norm;
}

function packHalfFloatRgba(src: Float32Array): Uint16Array {
  const dst = new Uint16Array(src.length);
  for (let i = 0; i < src.length; i++) {
    dst[i] = THREE.DataUtils.toHalfFloat(clamp(src[i], -65504, 65504));
  }
  return dst;
}

function buildCascadeH0(
  fftSize: number,
  lengthScale: number,
  kMin: number,
  kMax: number,
  windSpeed: number,
  windDirection: number,
  fetch: number,
  depth: number,
  swell: number,
  seed: number,
): { h0Float: Float32Array; cpuModes: CpuWaveMode[] } {
  const half = fftSize / 2;
  const dk = TAU / lengthScale;
  const rand = mulberry32(seed);
  const u = Math.max(windSpeed, 0.5);
  const f = Math.max(fetch, 500);
  const omegaP = 22 * Math.pow((GRAVITY * GRAVITY) / (u * f), 1 / 3);
  const rawRe = new Float32Array(fftSize * fftSize);
  const rawIm = new Float32Array(fftSize * fftSize);

  const gauss = (): [number, number] => {
    const u1 = Math.max(rand(), 1e-7);
    const u2 = rand();
    const r = Math.sqrt(-2 * Math.log(u1));
    return [r * Math.cos(TAU * u2), r * Math.sin(TAU * u2)];
  };

  const candidates: { energy: number; idx: number; kx: number; kz: number; omega: number }[] = [];

  for (let iy = 0; iy < fftSize; iy++) {
    const mz = iy < half ? iy : iy - fftSize;
    const kz = mz * dk;
    for (let ix = 0; ix < fftSize; ix++) {
      const mx = ix < half ? ix : ix - fftSize;
      const kx = mx * dk;
      const kMag = Math.hypot(kx, kz);
      const idx = iy * fftSize + ix;
      if (kMag < Math.max(kMin, 1e-5) || kMag > kMax) {
        continue;
      }
      const omega = dispersionOmega(kMag, depth);
      const dOmegaDk = dispersionDerivative(kMag, depth);
      const sOmega = jonswapSpectrum(omega, windSpeed, fetch, depth, swell);
      const angle = Math.atan2(kz, kx) - windDirection;
      const dTheta = directionalSpread(angle, omega, omegaP, swell);
      const shortWaveDamp = Math.exp(-kMag * kMag * 0.00012);
      const spectrum2D = Math.max(0, (sOmega * dTheta * dOmegaDk) / Math.max(kMag, 1e-5)) * shortWaveDamp;
      const amp = Math.sqrt(2 * spectrum2D * dk * dk) * 0.70710678;
      const [gRe, gIm] = gauss();
      rawRe[idx] = gRe * amp;
      rawIm[idx] = gIm * amp;
      const energy = rawRe[idx] * rawRe[idx] + rawIm[idx] * rawIm[idx];
      if (energy > 1e-7) {
        candidates.push({ energy, idx, kx, kz, omega });
      }
    }
  }

  const h0Float = new Float32Array(fftSize * fftSize * 4);
  for (let iy = 0; iy < fftSize; iy++) {
    const negY = (fftSize - iy) % fftSize;
    for (let ix = 0; ix < fftSize; ix++) {
      const negX = (fftSize - ix) % fftSize;
      const idx = iy * fftSize + ix;
      const negIdx = negY * fftSize + negX;
      const off = idx * 4;
      h0Float[off] = rawRe[idx];
      h0Float[off + 1] = rawIm[idx];
      h0Float[off + 2] = rawRe[negIdx];
      h0Float[off + 3] = -rawIm[negIdx];
    }
  }

  candidates.sort((a, b) => b.energy - a.energy);
  const top = candidates.slice(0, 24);
  const cpuModes: CpuWaveMode[] = top.map((c) => {
    const off = c.idx * 4;
    return {
      kx: c.kx,
      kz: c.kz,
      omega: c.omega,
      h0Re: h0Float[off],
      h0Im: h0Float[off + 1],
      h0NegRe: h0Float[off + 2],
      h0NegIm: h0Float[off + 3],
    };
  });

  return { h0Float, cpuModes };
}

const FULLSCREEN_VERTEX = `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const SPECTRUM_TIME_FRAGMENT = `
precision highp float;
uniform sampler2D uH0;
uniform float uTime;
uniform float uLengthScale;
uniform float uDepth;
uniform int uN;
uniform int uBatch;
in vec2 vUv;
out vec4 fragColor;

const float TAU = 6.28318530718;
const float G = 9.81;

vec2 cmul(vec2 a, vec2 b) {
  return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  int halfN = uN / 2;
  float mx = float(coord.x < halfN ? coord.x : coord.x - uN);
  float mz = float(coord.y < halfN ? coord.y : coord.y - uN);
  vec2 k = vec2(mx, mz) * (TAU / max(uLengthScale, 1e-4));
  float kMag = length(k);
  if (kMag < 1e-5) {
    fragColor = vec4(0.0);
    return;
  }
  float kd = min(kMag * max(uDepth, 0.25), 50.0);
  float e = exp(-2.0 * kd);
  float th = (1.0 - e) / (1.0 + e);
  float omega = sqrt(G * kMag * th);
  float phase = omega * uTime;
  vec2 expPos = vec2(cos(phase), -sin(phase));
  vec2 expNeg = vec2(expPos.x, -expPos.y);

  vec4 h0 = texelFetch(uH0, coord, 0);
  vec2 hkt = cmul(h0.xy, expPos) + cmul(h0.zw, expNeg);

  vec2 invK = k / kMag;
  if (uBatch == 0) {
    vec2 dx = vec2(hkt.y * invK.x, -hkt.x * invK.x);
    vec2 dz = vec2(hkt.y * invK.y, -hkt.x * invK.y);
    vec2 dDxDz = (k.x * k.y / kMag) * hkt;
    vec2 ch0 = hkt + vec2(-dx.y, dx.x);
    vec2 ch1 = dz + vec2(-dDxDz.y, dDxDz.x);
    fragColor = vec4(ch0, ch1);
  } else {
    vec2 dDyDx = vec2(-hkt.y * k.x, hkt.x * k.x);
    vec2 dDyDz = vec2(-hkt.y * k.y, hkt.x * k.y);
    vec2 dDxDx = (k.x * k.x / kMag) * hkt;
    vec2 dDzDz = (k.y * k.y / kMag) * hkt;
    vec2 ch0 = dDyDx + vec2(-dDyDz.y, dDyDz.x);
    vec2 ch1 = dDxDx + vec2(-dDzDz.y, dDzDz.x);
    fragColor = vec4(ch0, ch1);
  }
}
`;

const STOCKHAM_IFFT_FRAGMENT = `
precision highp float;
uniform sampler2D uSource;
uniform int uN;
uniform int uSubSize;
uniform int uHorizontal;
in vec2 vUv;
out vec4 fragColor;

const float TAU = 6.28318530718;

vec2 cmul(vec2 a, vec2 b) {
  return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  int idx = uHorizontal > 0 ? coord.x : coord.y;
  int halfSub = uSubSize / 2;
  int k = idx % halfSub;
  int block = idx / uSubSize;
  int inBlock = idx % uSubSize;
  int halfN = uN / 2;
  int srcAIdx = block * halfSub + k;
  int srcBIdx = srcAIdx + halfN;

  ivec2 pA = uHorizontal > 0 ? ivec2(srcAIdx, coord.y) : ivec2(coord.x, srcAIdx);
  ivec2 pB = uHorizontal > 0 ? ivec2(srcBIdx, coord.y) : ivec2(coord.x, srcBIdx);
  vec4 a = texelFetch(uSource, pA, 0);
  vec4 b = texelFetch(uSource, pB, 0);

  float angle = TAU * float(inBlock) / float(uSubSize);
  vec2 twiddle = vec2(cos(angle), sin(angle));
  vec2 out0 = a.xy + cmul(twiddle, b.xy);
  vec2 out1 = a.zw + cmul(twiddle, b.zw);
  fragColor = vec4(out0, out1);
}
`;

const COMBINE_DISP_FOAM_FRAGMENT = `
precision highp float;
uniform sampler2D uBatch0;
uniform sampler2D uBatch1;
uniform float uChoppiness;
uniform float uFoamThreshold;
in vec2 vUv;
out vec4 fragColor;

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  vec4 b0 = texelFetch(uBatch0, coord, 0);
  vec4 b1 = texelFetch(uBatch1, coord, 0);
  float dy = b0.x;
  float dx = -b0.y * uChoppiness;
  float dz = -b0.z * uChoppiness;
  float dDxDz = -b0.w * uChoppiness;
  float dDxDx = -b1.z * uChoppiness;
  float dDzDz = -b1.w * uChoppiness;
  float jacobian = (1.0 + dDxDx) * (1.0 + dDzDz) - dDxDz * dDxDz;
  float foam = clamp(1.0 - smoothstep(uFoamThreshold - 0.55, uFoamThreshold, jacobian), 0.0, 1.0);
  fragColor = vec4(dx, dy, dz, foam);
}
`;

const COMBINE_SLOPE_VAR_FRAGMENT = `
precision highp float;
uniform sampler2D uBatch1;
in vec2 vUv;
out vec4 fragColor;

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  vec4 b1 = texelFetch(uBatch1, coord, 0);
  float sx = clamp(b1.x, -4.0, 4.0);
  float sz = clamp(b1.y, -4.0, 4.0);
  fragColor = vec4(sx, sz, sx * sx, sz * sz);
}
`;

const FFT_OCEAN_VERTEX = `
precision highp float;
uniform sampler2D uDisp0;
uniform sampler2D uDisp1;
uniform sampler2D uDisp2;
uniform sampler2D uDisp3;
uniform vec4 uLengthScales;
uniform int uCascadeCount;

out vec3 vWorldPos;
out vec2 vBaseWorldXZ;
out float vBaseY;
out float vWaveY;

vec3 sampleDisp(vec2 xz) {
  vec3 d = texture(uDisp0, xz / uLengthScales.x).xyz;
  if (uCascadeCount > 1) d += texture(uDisp1, xz / uLengthScales.y).xyz;
  if (uCascadeCount > 2) d += texture(uDisp2, xz / uLengthScales.z).xyz;
  if (uCascadeCount > 3) d += texture(uDisp3, xz / uLengthScales.w).xyz;
  return d;
}

void main() {
  vec4 baseWorld = modelMatrix * vec4(position, 1.0);
  vBaseWorldXZ = baseWorld.xz;
  vBaseY = baseWorld.y;
  vec3 disp = sampleDisp(baseWorld.xz);
  vec4 displaced = baseWorld + vec4(disp, 0.0);
  vWorldPos = displaced.xyz;
  vWaveY = disp.y;
  gl_Position = projectionMatrix * viewMatrix * displaced;
}
`;

const FFT_OCEAN_FRAGMENT = `
precision highp float;
uniform sampler2D uDisp0;
uniform sampler2D uDisp1;
uniform sampler2D uDisp2;
uniform sampler2D uDisp3;
uniform sampler2D uSlope0;
uniform sampler2D uSlope1;
uniform sampler2D uSlope2;
uniform sampler2D uSlope3;
uniform vec4 uLengthScales;
uniform int uCascadeCount;
uniform float uTime;
uniform float uDepth;
uniform float uShoreY;
uniform float uHasShore;
uniform float uShoreDepth;
uniform float uRoughness;
uniform vec3 uExtinction;
uniform vec3 uScatterColor;
uniform vec3 uSeabedColor;
uniform vec3 uCrestColor;
uniform float uHenyeyG;
uniform float uFoamIntensity;
uniform vec3 uFoamColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform float uSnellsWindow;
uniform float uOpacity;

in vec3 vWorldPos;
in vec2 vBaseWorldXZ;
in float vBaseY;
in float vWaveY;
out vec4 fragColor;

const float PI = 3.14159265359;

uint pcgHash(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

float hash12(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)));
  return float(pcgHash(q.x + pcgHash(q.y)) >> 8u) * (1.0 / 16777216.0);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(
    mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm2(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  const mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    sum += amp * valueNoise(p);
    p = 2.02 * (rot * p) + vec2(13.7, 29.3);
    amp *= 0.5;
  }
  return sum;
}

float fresnelDielectric(float cosIncident, float etaI, float etaT) {
  float ci = clamp(abs(cosIncident), 0.0, 1.0);
  float sinT2 = (etaI * etaI) / (etaT * etaT) * max(0.0, 1.0 - ci * ci);
  if (sinT2 >= 1.0) return 1.0;
  float ct = sqrt(max(0.0, 1.0 - sinT2));
  float rs = (etaI * ci - etaT * ct) / max(etaI * ci + etaT * ct, 1e-6);
  float rp = (etaT * ci - etaI * ct) / max(etaT * ci + etaI * ct, 1e-6);
  return clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
}

float henyeyGreenstein(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
  return (1.0 - g2) / (4.0 * PI * pow(denom, 1.5));
}

float specularGGX(vec3 n, vec3 v, vec3 l, float roughness) {
  vec3 hv = v + l;
  float hl = length(hv);
  if (hl <= 1e-5) return 0.0;
  vec3 h = hv / hl;
  float NoL = clamp(dot(n, l), 0.0, 1.0);
  float NoV = max(dot(n, v), 1e-4);
  float NoH = clamp(dot(n, h), 0.0, 1.0);
  float VoH = clamp(dot(v, h), 0.0, 1.0);
  float alpha = max(roughness, 0.03);
  float a2 = alpha * alpha;
  float d = NoH * NoH * (a2 - 1.0) + 1.0;
  float D = a2 / (PI * d * d);
  float gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  float gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  float V = 0.5 / max(gv + gl, 1e-6);
  float F = fresnelDielectric(VoH, 1.0, 1.333);
  return PI * D * V * F * NoL;
}

vec3 sampleSky(vec3 dir, vec3 sunDir, float roughness) {
  float y = max(dir.y, 1e-5);
  vec3 sky = mix(uSkyHorizon, uSkyZenith, pow(y, 0.55));
  float mu = max(dot(dir, sunDir), 0.0);
  float aureole = (0.14 * pow(max(mu, 1e-5), 6.0) + 0.35 * pow(max(mu, 1e-5), 48.0)) * (1.0 - 0.65 * roughness);
  vec3 avgSky = mix(uSkyHorizon, uSkyZenith, 0.38);
  return mix(sky, avgSky, clamp(roughness * 0.85, 0.0, 0.85)) + uSunColor * uSunIntensity * 0.12 * aureole;
}

void main() {
  vec2 xz = vBaseWorldXZ;
  vec4 d0 = texture(uDisp0, xz / uLengthScales.x);
  vec4 s0 = texture(uSlope0, xz / uLengthScales.x);
  vec2 slope = s0.xy;
  vec2 slopeVar = max(s0.zw - s0.xy * s0.xy, vec2(0.0));
  float foam = d0.w;

  if (uCascadeCount > 1) {
    vec4 d1 = texture(uDisp1, xz / uLengthScales.y);
    vec4 s1 = texture(uSlope1, xz / uLengthScales.y);
    slope += s1.xy;
    slopeVar += max(s1.zw - s1.xy * s1.xy, vec2(0.0));
    foam = max(foam, d1.w * 0.9);
  }
  if (uCascadeCount > 2) {
    vec4 d2 = texture(uDisp2, xz / uLengthScales.z);
    vec4 s2 = texture(uSlope2, xz / uLengthScales.z);
    slope += s2.xy;
    slopeVar += max(s2.zw - s2.xy * s2.xy, vec2(0.0));
    foam = max(foam, d2.w * 0.75);
  }
  if (uCascadeCount > 3) {
    vec4 d3 = texture(uDisp3, xz / uLengthScales.w);
    vec4 s3 = texture(uSlope3, xz / uLengthScales.w);
    slope += s3.xy;
    slopeVar += max(s3.zw - s3.xy * s3.xy, vec2(0.0));
    foam = max(foam, d3.w * 0.55);
  }

  float leanVar = clamp(slopeVar.x + slopeVar.y, 0.0, 1.5);
  float baseAlpha = uRoughness * uRoughness;
  float effAlpha = sqrt(baseAlpha * baseAlpha + 2.0 * leanVar);
  float effRoughness = clamp(sqrt(effAlpha), 0.03, 0.92);

  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
  if (!gl_FrontFacing) n = -n;

  vec3 rawV = isOrthographic
    ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])
    : (cameraPosition - vWorldPos);
  vec3 v = length(rawV) > 1e-5 ? normalize(rawV) : vec3(0.0, 1.0, 0.0);
  vec3 sunDir = normalize(uSunDir);
  vec3 sunLight = uSunColor * uSunIntensity;
  vec3 skyAmb = mix(uSkyHorizon, uSkyZenith, 0.45);

  if (!gl_FrontFacing && uSnellsWindow > 0.5) {
    float NoVUnder = max(dot(n, v), 1e-4);
    float Funder = fresnelDielectric(NoVUnder, 1.333, 1.0);
    vec3 refrSkyDir = refract(-v, n, 1.333);
    vec3 snellSky = length(refrSkyDir) > 1e-4
      ? sampleSky(vec3(refrSkyDir.x, max(refrSkyDir.y, 0.02), refrSkyDir.z), sunDir, effRoughness)
      : vec3(0.0);
    vec3 totalInternal = uScatterColor * (skyAmb * 0.65 + sunLight * 0.25);
    vec3 underCol = mix(snellSky, totalInternal, Funder);
    fragColor = vec4(max(underCol, vec3(0.0)), uOpacity);
    return;
  }

  float NoV = max(dot(n, v), 1e-4);
  float F = fresnelDielectric(NoV, 1.0, 1.333);

  vec3 reflDir = reflect(-v, n);
  reflDir.y = max(reflDir.y, 0.002);
  vec3 skyRefl = sampleSky(reflDir, sunDir, effRoughness);
  vec3 glint = sunLight * specularGGX(n, v, sunDir, effRoughness);

  vec3 refrDir = refract(-v, n, 1.0 / 1.333);
  float refrCos = max(abs(refrDir.y), 0.18);
  float localDepth = uHasShore > 0.5
    ? max(vBaseY + vWaveY - uShoreY, 0.02)
    : max(uDepth, 0.05);
  vec3 transmittance = exp(-max(uExtinction, vec3(0.0)) * (localDepth / refrCos));

  float areaRatio = 1.0 / max(1.0 + 0.45 * (slope.x * slope.x + slope.y * slope.y) - 0.6 * foam, 0.22);
  vec3 sunDownT = exp(-max(uExtinction, vec3(0.0)) * (localDepth / max(sunDir.y, 0.14)));
  float causticFade = exp(-localDepth * 0.32);
  vec3 seabedLit = uSeabedColor * (sunLight * sunDownT * (0.6 + 0.55 * areaRatio * causticFade) + skyAmb * 0.4);

  float hgPhase = henyeyGreenstein(dot(-v, sunDir), clamp(uHenyeyG, -0.85, 0.96));
  float crestMask = smoothstep(0.08, 0.95, vWaveY * 0.9 + 0.35);
  vec3 bodyScatter = uScatterColor * (skyAmb * 0.9 + sunLight * max(dot(n, sunDir), 0.0) * 0.38)
    + uCrestColor * sunLight * min(hgPhase, 1.8) * crestMask * 0.42;
  vec3 transmitted = seabedLit * transmittance + bodyScatter * (1.0 - transmittance);

  float foamTex = fbm2(xz * 0.55 + vec2(uTime * 0.12, -uTime * 0.08));
  float crestFoam = smoothstep(0.12, 0.85, foam * (0.55 + 0.85 * foamTex));

  float shoreFoam = 0.0;
  if (uHasShore > 0.5) {
    float shallow = 1.0 - smoothstep(0.02, max(uShoreDepth, 0.05), localDepth);
    float swash = 0.5 + 0.5 * sin(localDepth * 14.0 - uTime * 2.4 + foamTex * 3.8);
    shoreFoam = shallow * smoothstep(0.22, 0.78, swash * 0.65 + foamTex * 0.55);
  }

  float totalFoam = clamp((crestFoam + shoreFoam) * uFoamIntensity, 0.0, 1.0);
  vec3 foamLit = uFoamColor * (sunLight * (max(dot(n, sunDir), 0.0) * 0.55 + 0.2) + skyAmb * 0.72);

  vec3 waterCol = skyRefl * F + transmitted * (1.0 - F) + glint;
  vec3 finalCol = mix(waterCol, foamLit, totalFoam);
  fragColor = vec4(max(finalCol, vec3(0.0)), uOpacity);
}
`;

function createEmptyHalfFloatTexture(size: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    new Uint16Array(size * size * 4),
    size,
    size,
    THREE.RGBAFormat,
    THREE.HalfFloatType,
  );
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function createFftTarget(size: number, generateMipmaps: boolean): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(size, size, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    magFilter: THREE.LinearFilter,
    minFilter: generateMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
    generateMipmaps,
    depthBuffer: false,
    stencilBuffer: false,
  });
}

function normalizeDir(
  input: readonly [number, number, number] | THREE.Vector3 | undefined,
  fallback: readonly [number, number, number],
): THREE.Vector3 {
  const out = new THREE.Vector3();
  if (input instanceof THREE.Vector3) {
    if (Number.isFinite(input.x) && Number.isFinite(input.y) && Number.isFinite(input.z) && input.lengthSq() > 1e-12) {
      return out.copy(input).normalize();
    }
  } else if (input) {
    const [x, y, z] = input;
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) && x * x + y * y + z * z > 1e-12) {
      return out.set(x, y, z).normalize();
    }
  }
  return out.set(fallback[0], fallback[1], fallback[2]).normalize();
}

export function createFftOcean(
  renderer: THREE.WebGLRenderer | null,
  opts: FftOceanOptions = {},
): FftOceanHandle {
  const quality = opts.quality ?? "draft";
  const qDef = resolveQualityDefaults(quality);
  const cascadeCount = clamp(Math.round(positiveOr(opts.cascades, qDef.cascades)), 2, 4);
  const fftSize: 64 | 128 | 256 =
    opts.fftSize === 64 || opts.fftSize === 128 || opts.fftSize === 256 ? opts.fftSize : qDef.fftSize;

  const jerlovType = opts.jerlovType ?? "IB";
  if (!Object.hasOwn(JERLOV_WATER_PROFILES, jerlovType)) {
    throw new Error(
      `Unknown Jerlov water type ${JSON.stringify(jerlovType)}; expected ${Object.keys(JERLOV_WATER_PROFILES).join(" | ")}`,
    );
  }
  const jerlov = JERLOV_WATER_PROFILES[jerlovType];

  const [width, depthSize] = Array.isArray(opts.size)
    ? [positiveOr(opts.size[0], 600), positiveOr(opts.size[1], 600)]
    : [
        positiveOr(opts.size as number | undefined, 600),
        positiveOr(opts.size as number | undefined, 600),
      ];
  const segments = clamp(Math.round(positiveOr(opts.segments, qDef.segments)), 8, 512);
  let windSpeed = positiveOr(opts.windSpeed, 12);
  let windDirection = finiteOr(opts.windDirection, 0.75);
  const fetch = positiveOr(opts.fetch, 80000);
  const choppiness = clamp(finiteOr(opts.choppiness, 1.15), 0, 2.5);
  const swell = clamp(finiteOr(opts.swell, 0.35), 0, 1);
  const depth = positiveOr(opts.depth, 35);
  const seed = Math.round(finiteOr(opts.seed, 17));
  const opacity = clamp(finiteOr(opts.opacity, 1), 0, 1);
  const hasShore = typeof opts.shoreY === "number" && Number.isFinite(opts.shoreY);

  const scales: number[] = [];
  for (let i = 0; i < 4; i++) {
    scales.push(positiveOr(opts.lengthScales?.[i], DEFAULT_LENGTH_SCALES[i]));
  }

  const cascades: CascadeGpu[] = [];
  const kBounds = (i: number): [number, number] => {
    const nyquist = (Math.PI * fftSize) / scales[i];
    const kMin = i === 0 ? 1e-4 : (Math.PI * fftSize) / scales[i - 1] * 0.42;
    const kMax = i === cascadeCount - 1 ? nyquist : nyquist * 0.92;
    return [kMin, kMax];
  };

  for (let i = 0; i < cascadeCount; i++) {
    const [kMin, kMax] = kBounds(i);
    const built = buildCascadeH0(
      fftSize,
      scales[i],
      kMin,
      kMax,
      windSpeed,
      windDirection,
      fetch,
      depth,
      swell,
      seed + i * 97,
    );
    const h0Texture = new THREE.DataTexture(
      packHalfFloatRgba(built.h0Float),
      fftSize,
      fftSize,
      THREE.RGBAFormat,
      THREE.HalfFloatType,
    );
    h0Texture.minFilter = THREE.NearestFilter;
    h0Texture.magFilter = THREE.NearestFilter;
    h0Texture.needsUpdate = true;

    cascades.push({
      lengthScale: scales[i],
      kMin,
      kMax,
      h0Texture,
      dispFoamRT: createFftTarget(fftSize, false),
      slopeVarRT: createFftTarget(fftSize, true),
      cpuModes: built.cpuModes,
    });
  }

  const fallbackTex = createEmptyHalfFloatTexture(4);
  const pingRT = createFftTarget(fftSize, false);
  const pongRT = createFftTarget(fftSize, false);
  const batch0RT = createFftTarget(fftSize, false);
  const batch1RT = createFftTarget(fftSize, false);

  const passGeo = new THREE.PlaneGeometry(2, 2);
  const passCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const passScene = new THREE.Scene();

  const spectrumMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader: SPECTRUM_TIME_FRAGMENT,
    uniforms: {
      uH0: { value: cascades[0].h0Texture },
      uTime: { value: 0 },
      uLengthScale: { value: scales[0] },
      uDepth: { value: depth },
      uN: { value: fftSize },
      uBatch: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
  });

  const ifftMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader: STOCKHAM_IFFT_FRAGMENT,
    uniforms: {
      uSource: { value: pingRT.texture },
      uN: { value: fftSize },
      uSubSize: { value: 2 },
      uHorizontal: { value: 1 },
    },
    depthTest: false,
    depthWrite: false,
  });

  const combineDispMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader: COMBINE_DISP_FOAM_FRAGMENT,
    uniforms: {
      uBatch0: { value: batch0RT.texture },
      uBatch1: { value: batch1RT.texture },
      uChoppiness: { value: choppiness },
      uFoamThreshold: { value: finiteOr(opts.foamThreshold, 0.72) },
    },
    depthTest: false,
    depthWrite: false,
  });

  const combineSlopeMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader: COMBINE_SLOPE_VAR_FRAGMENT,
    uniforms: {
      uBatch1: { value: batch1RT.texture },
    },
    depthTest: false,
    depthWrite: false,
  });

  const passQuad = new THREE.Mesh(passGeo, spectrumMat);
  passQuad.frustumCulled = false;
  passScene.add(passQuad);

  const stages = Math.round(Math.log2(fftSize));

  const runPass = (
    r: THREE.WebGLRenderer,
    mat: THREE.ShaderMaterial,
    target: THREE.WebGLRenderTarget,
  ): void => {
    passQuad.material = mat;
    r.setRenderTarget(target);
    r.render(passScene, passCam);
  };

  const run2DIfft = (
    r: THREE.WebGLRenderer,
    cascade: CascadeGpu,
    time: number,
    batch: 0 | 1,
    finalTarget: THREE.WebGLRenderTarget,
  ): void => {
    spectrumMat.uniforms.uH0.value = cascade.h0Texture;
    spectrumMat.uniforms.uTime.value = time;
    spectrumMat.uniforms.uLengthScale.value = cascade.lengthScale;
    spectrumMat.uniforms.uBatch.value = batch;
    runPass(r, spectrumMat, pingRT);

    let readRT = pingRT;
    let writeRT = pongRT;

    ifftMat.uniforms.uHorizontal.value = 1;
    for (let s = 1; s <= stages; s++) {
      ifftMat.uniforms.uSubSize.value = 1 << s;
      ifftMat.uniforms.uSource.value = readRT.texture;
      runPass(r, ifftMat, writeRT);
      const tmp = readRT;
      readRT = writeRT;
      writeRT = tmp;
    }

    ifftMat.uniforms.uHorizontal.value = 0;
    for (let s = 1; s <= stages; s++) {
      ifftMat.uniforms.uSubSize.value = 1 << s;
      ifftMat.uniforms.uSource.value = readRT.texture;
      const outTarget = s === stages ? finalTarget : writeRT;
      runPass(r, ifftMat, outTarget);
      if (s < stages) {
        const tmp = readRT;
        readRT = writeRT;
        writeRT = tmp;
      }
    }
  };

  const sunDir = normalizeDir(opts.sunDir, [-0.45, 0.62, -0.64]);
  const extinction = new THREE.Vector3(
    jerlov.sigmaA[0] + jerlov.sigmaS[0] * 0.25,
    jerlov.sigmaA[1] + jerlov.sigmaS[1] * 0.25,
    jerlov.sigmaA[2] + jerlov.sigmaS[2] * 0.25,
  );

  const dispTex = (i: number): THREE.Texture =>
    i < cascades.length ? cascades[i].dispFoamRT.texture : fallbackTex;
  const slopeTex = (i: number): THREE.Texture =>
    i < cascades.length ? cascades[i].slopeVarRT.texture : fallbackTex;

  const material = new THREE.ShaderMaterial({
    name: `fft-ocean-${quality}`,
    glslVersion: THREE.GLSL3,
    uniforms: {
      uDisp0: { value: dispTex(0) },
      uDisp1: { value: dispTex(1) },
      uDisp2: { value: dispTex(2) },
      uDisp3: { value: dispTex(3) },
      uSlope0: { value: slopeTex(0) },
      uSlope1: { value: slopeTex(1) },
      uSlope2: { value: slopeTex(2) },
      uSlope3: { value: slopeTex(3) },
      uLengthScales: { value: new THREE.Vector4(scales[0], scales[1], scales[2], scales[3]) },
      uCascadeCount: { value: cascadeCount },
      uTime: { value: 0 },
      uDepth: { value: depth },
      uShoreY: { value: hasShore ? opts.shoreY! : 0 },
      uHasShore: { value: hasShore ? 1 : 0 },
      uShoreDepth: { value: positiveOr(opts.shoreDepth, 0.6) },
      uRoughness: { value: clamp(finiteOr(opts.roughness, 0.04), 0.01, 0.85) },
      uExtinction: { value: extinction },
      uScatterColor: { value: new THREE.Color(opts.scatterColor ?? jerlov.scatterColor) },
      uSeabedColor: { value: new THREE.Color(opts.seabedColor ?? "#1a282c") },
      uCrestColor: { value: new THREE.Color(opts.crestColor ?? jerlov.crestColor) },
      uHenyeyG: { value: jerlov.henyeyGreensteinG },
      uFoamIntensity: { value: Math.max(0, finiteOr(opts.foamIntensity, 0.85)) },
      uFoamColor: { value: new THREE.Color(opts.foamColor ?? "#eef4f8") },
      uSunDir: { value: sunDir },
      uSunColor: { value: new THREE.Color(opts.sunColor ?? "#fff2d8") },
      uSunIntensity: { value: Math.max(0, finiteOr(opts.sunIntensity, 3.4)) },
      uSkyZenith: { value: new THREE.Color(opts.skyZenith ?? "#1a4685") },
      uSkyHorizon: { value: new THREE.Color(opts.skyHorizon ?? "#9ab8d4") },
      uSnellsWindow: { value: opts.snellsWindow ? 1 : 0 },
      uOpacity: { value: opacity },
    },
    vertexShader: FFT_OCEAN_VERTEX,
    fragmentShader: FFT_OCEAN_FRAGMENT,
    transparent: opacity < 1,
    depthWrite: opacity >= 1,
    side: opts.snellsWindow ? THREE.DoubleSide : THREE.FrontSide,
    fog: false,
  });

  const geometry = new THREE.PlaneGeometry(width, depthSize, segments, segments);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "fft-ocean";
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = finiteOr(opts.y, 0);

  let disposed = false;
  let lastFftTime = Number.NaN;

  const update = (t: number): void => {
    if (disposed) return;
    const time = Number.isFinite(t) ? t : 0;
    material.uniforms.uTime.value = time;
    if (!renderer || time === lastFftTime) return;

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      lastFftTime = Number.NaN;
      for (let i = 0; i < cascades.length; i++) {
        const c = cascades[i];
        run2DIfft(renderer, c, time, 0, batch0RT);
        run2DIfft(renderer, c, time, 1, batch1RT);
        runPass(renderer, combineDispMat, c.dispFoamRT);
        runPass(renderer, combineSlopeMat, c.slopeVarRT);
      }
      lastFftTime = time;
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
    }
  };

  const sampleHeight = (x: number, z: number, t: number): number => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return mesh.position.y;
    const time = Number.isFinite(t) ? t : 0;
    let h = mesh.position.y;
    for (let c = 0; c < cascades.length; c++) {
      const modes = cascades[c].cpuModes;
      for (let i = 0; i < modes.length; i++) {
        const m = modes[i];
        const wt = m.omega * time;
        const cw = Math.cos(wt);
        const sw = -Math.sin(wt);
        const hRe = m.h0Re * cw - m.h0Im * sw + (m.h0NegRe * cw + m.h0NegIm * sw);
        const hIm = m.h0Re * sw + m.h0Im * cw + (m.h0NegIm * cw - m.h0NegRe * sw);
        const phase = m.kx * x + m.kz * z;
        h += hRe * Math.cos(phase) - hIm * Math.sin(phase);
      }
    }
    return h;
  };

  const setWind = (speed: number, dirRad: number): void => {
    lastFftTime = Number.NaN;
    windSpeed = positiveOr(speed, windSpeed);
    windDirection = finiteOr(dirRad, windDirection);
    for (let i = 0; i < cascades.length; i++) {
      const c = cascades[i];
      const built = buildCascadeH0(
        fftSize,
        c.lengthScale,
        c.kMin,
        c.kMax,
        windSpeed,
        windDirection,
        fetch,
        depth,
        swell,
        seed + i * 97,
      );
      const data = c.h0Texture.image.data as Uint16Array;
      const packed = packHalfFloatRgba(built.h0Float);
      data.set(packed);
      c.h0Texture.needsUpdate = true;
      c.cpuModes = built.cpuModes;
    }
  };

  const setSun = (
    dir: readonly [number, number, number] | THREE.Vector3,
    color?: THREE.ColorRepresentation,
    intensity?: number,
  ): void => {
    material.uniforms.uSunDir.value.copy(normalizeDir(dir, [-0.45, 0.62, -0.64]));
    if (color !== undefined) material.uniforms.uSunColor.value.set(color);
    if (intensity !== undefined && Number.isFinite(intensity)) {
      material.uniforms.uSunIntensity.value = Math.max(0, intensity);
    }
  };

  const setSky = (
    zenith: THREE.ColorRepresentation,
    horizon: THREE.ColorRepresentation,
  ): void => {
    material.uniforms.uSkyZenith.value.set(zenith);
    material.uniforms.uSkyHorizon.value.set(horizon);
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
    passGeo.dispose();
    spectrumMat.dispose();
    ifftMat.dispose();
    combineDispMat.dispose();
    combineSlopeMat.dispose();
    pingRT.dispose();
    pongRT.dispose();
    batch0RT.dispose();
    batch1RT.dispose();
    fallbackTex.dispose();
    for (let i = 0; i < cascades.length; i++) {
      cascades[i].h0Texture.dispose();
      cascades[i].dispFoamRT.dispose();
      cascades[i].slopeVarRT.dispose();
    }
  };

  return {
    mesh,
    material,
    cascadeCount,
    fftSize,
    update,
    sampleHeight,
    setWind,
    setSun,
    setSky,
    dispose,
  };
}
