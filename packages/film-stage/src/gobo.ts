import * as THREE from "three/webgpu";
import { IESLoader } from "three/addons/loaders/IESLoader.js";

import { GOBO_PRESET_IDS, type GoboPresetId } from "./lights-meta";

export { GOBO_PRESET_IDS, type GoboPresetId };

export interface GoboTextureOptions {
  size?: number;
  seed?: number;
}

export interface IesSpotMapOptions {
  size?: number;
  coneAngleRad?: number;
  gamma?: number;
  colorSpace?: THREE.ColorSpace;
  normalize?: boolean;
  edgeFade?: boolean;
  rotationRad?: number;
}

export interface LoadIesSpotMapOptions extends IesSpotMapOptions {
  loader?: IESLoader;
}

export const ANIMATED_GOBO_PRESET_IDS = [
  "causticsPool",
  "venetianBlinds",
  "windowRain",
  "palmFronds",
  "forestCanopy",
  "campfireFlicker",
  "jailBars",
  "cathedralArch",
  "spinningFan",
  "tvFlicker",
  "neonSign",
  "policeSiren",
  "trainWindows",
  "waterRipples",
  "cloudShadows",
  "fireEscape",
  "stageSpot",
  "discoMirror",
  "blindsWind",
] as const;

export type AnimatedGoboPresetId = (typeof ANIMATED_GOBO_PRESET_IDS)[number];

export interface AnimatedGoboOptions {
  size?: number;
  seed?: number;
  speed?: number;
  intensity?: number;
  monochrome?: boolean;
}

export interface AnimatedGoboHandle {
  preset: AnimatedGoboPresetId;
  texture: THREE.DataTexture;
  update: (t: number) => void;
  dispose: () => void;
}

const goboCache = new Map<GoboPresetId, THREE.DataTexture>();

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function fract(v: number): number {
  return v - Math.floor(v);
}

function smoothstep(e0: number, e1: number, x: number): number {
  if (e0 === e1) return x < e0 ? 0 : 1;
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function linearToSrgb(c: number): number {
  const clamped = clamp01(c);
  return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055;
}

function pcg1d(v: number): number {
  let state = (Math.imul(v | 0, 747796405) + 2891336453) >>> 0;
  let word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
  word = ((word >>> 22) ^ word) >>> 0;
  return word / 4294967295;
}

function hash2d(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise(u: number, v: number, freq: number, seed: number): number {
  const x = u * freq;
  const y = v * freq;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const n00 = hash2d(xi, yi, seed);
  const n10 = hash2d(xi + 1, yi, seed);
  const n01 = hash2d(xi, yi + 1, seed);
  const n11 = hash2d(xi + 1, yi + 1, seed);
  return (n00 * (1 - sx) + n10 * sx) * (1 - sy) + (n01 * (1 - sx) + n11 * sx) * sy;
}

function fbm2d(u: number, v: number, freq: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let f = freq;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(u, v, f, seed + i * 31);
    norm += amp;
    amp *= 0.5;
    f *= 2.02;
  }
  return norm > 0 ? sum / norm : 0;
}

function sampleGobo(preset: GoboPresetId, u: number, v: number, seed: number): number {
  const dx = (u - 0.5) * 2;
  const dy = (v - 0.5) * 2;
  const r = Math.hypot(dx, dy);
  const radialFade = 1 - smoothstep(0.72, 1.0, r);

  switch (preset) {
    case "window": {
      const frame =
        smoothstep(0.08, 0.12, u) *
        smoothstep(0.08, 0.12, 1 - u) *
        smoothstep(0.08, 0.12, v) *
        smoothstep(0.08, 0.12, 1 - v);
      const mullionX = smoothstep(0.025, 0.045, Math.abs(u - 0.5));
      const mullionY = smoothstep(0.025, 0.045, Math.abs(v - 0.5));
      return frame * mullionX * mullionY;
    }
    case "blinds": {
      const frame =
        smoothstep(0.05, 0.1, u) *
        smoothstep(0.05, 0.1, 1 - u) *
        smoothstep(0.06, 0.12, v) *
        smoothstep(0.06, 0.12, 1 - v);
      const slats = (v * 9) % 1;
      const opening = smoothstep(0.22, 0.32, slats) * (1 - smoothstep(0.72, 0.82, slats));
      return frame * opening;
    }
    case "foliage": {
      const f1 = valueNoise(u, v, 7, seed);
      const f2 = valueNoise(u + 0.37, v + 0.19, 15, seed + 17);
      const dapple = smoothstep(0.38, 0.68, f1 * 0.65 + f2 * 0.35);
      return radialFade * dapple;
    }
    case "grate": {
      const gx = (u * 6) % 1;
      const gy = (v * 6) % 1;
      const cellX = smoothstep(0.14, 0.22, gx) * (1 - smoothstep(0.78, 0.86, gx));
      const cellY = smoothstep(0.14, 0.22, gy) * (1 - smoothstep(0.78, 0.86, gy));
      return radialFade * cellX * cellY;
    }
    case "ies-cone": {
      const core = Math.pow(clamp01(1 - r), 1.8);
      const ring = 0.22 * Math.exp(-Math.pow((r - 0.52) / 0.14, 2));
      return clamp01((core * 0.88 + ring) * (1 - smoothstep(0.84, 1.0, r)));
    }
    case "ies-wallwash": {
      const scallop = 0.72 + 0.28 * Math.cos(Math.atan2(dy, dx) * 2);
      const falloff = Math.pow(clamp01(1 - r * 0.92), 1.35);
      const topCut = smoothstep(0.06, 0.24, v);
      return clamp01(falloff * scallop * topCut * (1 - smoothstep(0.86, 1.0, r)));
    }
    case "soft-spot":
    default: {
      return Math.pow(clamp01(1 - smoothstep(0.18, 0.96, r)), 1.5);
    }
  }
}

export function createGoboTexture(
  preset: GoboPresetId,
  opts: GoboTextureOptions = {},
): THREE.DataTexture {
  const size = Math.max(16, Math.min(512, Math.round(opts.size ?? 128)));
  const seed = Math.round(opts.seed ?? 13);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const lum = Math.round(clamp01(sampleGobo(preset, u, v, seed)) * 255);
      const idx = (y * size + x) * 4;
      data[idx] = lum;
      data[idx + 1] = lum;
      data[idx + 2] = lum;
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function getCachedGoboTexture(preset: GoboPresetId): THREE.DataTexture {
  const existing = goboCache.get(preset);
  if (existing) return existing;
  const tex = createGoboTexture(preset);
  tex.userData = { ...tex.userData, shared: true };
  goboCache.set(preset, tex);
  return tex;
}

export function disposeGoboCache(): void {
  for (const tex of goboCache.values()) tex.dispose();
  goboCache.clear();
}

function readIesScalar(
  raw: ArrayLike<number>,
  index: number,
  isHalfFloat: boolean,
  isUint8: boolean,
): number {
  const val = raw[index] ?? 0;
  if (isHalfFloat) return THREE.DataUtils.fromHalfFloat(val);
  if (isUint8) return val / 255;
  return val;
}

export function iesToSpotMap(
  iesDataTexture: THREE.DataTexture,
  opts: IesSpotMapOptions = {},
): THREE.DataTexture {
  const img = iesDataTexture.image as {
    data?: ArrayLike<number>;
    width?: number;
    height?: number;
  };
  const raw = img?.data;
  const srcW = Math.max(1, Math.round(img?.width ?? 0));
  const srcH = Math.max(1, Math.round(img?.height ?? 0));
  if (!raw || raw.length === 0) {
    throw new Error("iesToSpotMap: iesDataTexture has no pixel data");
  }

  const stride = Math.max(1, Math.floor(raw.length / (srcW * srcH)));
  const isHalfFloat =
    iesDataTexture.type === THREE.HalfFloatType || raw instanceof Uint16Array;
  const isUint8 =
    iesDataTexture.type === THREE.UnsignedByteType || raw instanceof Uint8Array;
  const transposed = srcW === 360 && srcH === 180;
  const phiCount = transposed ? srcH : srcW;
  const thetaCount = transposed ? srcW : srcH;

  const samplePolar = (phiIdx: number, thetaIdx: number): number => {
    const p = clamp(phiIdx, 0, phiCount - 1);
    const th = thetaCount <= 1 ? 0 : ((thetaIdx % thetaCount) + thetaCount) % thetaCount;
    const pixelIndex = transposed ? p * srcW + th : th * srcW + p;
    return Math.max(0, readIesScalar(raw, pixelIndex * stride, isHalfFloat, isUint8));
  };

  const sampleBilinear = (phiDeg: number, thetaDeg: number): number => {
    const pf = clamp(phiDeg / 180, 0, 1) * (phiCount - 1);
    const p0 = Math.floor(pf);
    const p1 = Math.min(phiCount - 1, p0 + 1);
    const fp = pf - p0;

    if (thetaCount <= 1) {
      const a = samplePolar(p0, 0);
      const b = samplePolar(p1, 0);
      return a + (b - a) * fp;
    }

    const tf = (((thetaDeg % 360) + 360) % 360) * (thetaCount / 360);
    const t0 = Math.floor(tf);
    const t1 = (t0 + 1) % thetaCount;
    const ft = tf - t0;

    const v00 = samplePolar(p0, t0);
    const v10 = samplePolar(p1, t0);
    const v01 = samplePolar(p0, t1);
    const v11 = samplePolar(p1, t1);
    const top = v00 + (v10 - v00) * fp;
    const bot = v01 + (v11 - v01) * fp;
    return top + (bot - top) * ft;
  };

  const size = clamp(Math.round(opts.size ?? 256), 32, 1024);
  const coneAngleRad = clamp(opts.coneAngleRad ?? Math.PI / 3, 0.05, Math.PI * 0.495);
  const gamma = Math.max(0.05, opts.gamma ?? 1);
  const colorSpace = opts.colorSpace ?? THREE.SRGBColorSpace;
  const encodeSrgb = colorSpace === THREE.SRGBColorSpace;
  const normalize = opts.normalize ?? true;
  const edgeFade = opts.edgeFade ?? true;
  const rotDeg = ((opts.rotationRad ?? 0) * 180) / Math.PI;
  const tanHalf = Math.tan(coneAngleRad);

  const linearBuf = new Float32Array(size * size);
  let peak = 0;
  for (let y = 0; y < size; y++) {
    const ny = ((y + 0.5) / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const phiDeg = (Math.atan(r * tanHalf) * 180) / Math.PI;
      const thetaDeg = ((Math.atan2(ny, nx) * 180) / Math.PI + 360 + rotDeg) % 360;
      let val = sampleBilinear(phiDeg, thetaDeg);
      if (edgeFade) {
        val *= 1 - smoothstep(0.92, 1.0, r);
      }
      linearBuf[y * size + x] = val;
      if (val > peak) peak = val;
    }
  }

  const invPeak = normalize && peak > 1e-6 ? 1 / peak : 1;
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < linearBuf.length; i++) {
    const shaped = Math.pow(clamp01(linearBuf[i]! * invPeak), gamma);
    const encoded = encodeSrgb ? linearToSrgb(shaped) : shaped;
    const byte = clamp(Math.round(encoded * 255), 0, 255);
    const o = i * 4;
    out[o] = byte;
    out[o + 1] = byte;
    out[o + 2] = byte;
    out[o + 3] = 255;
  }

  const tex = new THREE.DataTexture(out, size, size, THREE.RGBAFormat);
  tex.colorSpace = colorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

type TypedIESLoader = IESLoader & { type?: THREE.TextureDataType };

export async function loadIesSpotMap(
  url: string,
  opts: LoadIesSpotMapOptions = {},
): Promise<THREE.DataTexture> {
  const loader = (opts.loader ?? new IESLoader()) as TypedIESLoader;
  const prevType = loader.type;
  loader.type = THREE.FloatType;
  let iesTex: THREE.DataTexture | null = null;
  try {
    iesTex = await loader.loadAsync(url);
    return iesToSpotMap(iesTex, opts);
  } finally {
    if (prevType !== undefined) loader.type = prevType;
    iesTex?.dispose();
  }
}

type RgbOut = [number, number, number];

function writeRgb(out: RgbOut, r: number, g: number, b: number): void {
  out[0] = clamp01(r);
  out[1] = clamp01(g);
  out[2] = clamp01(b);
}

function sampleAnimatedPreset(
  preset: AnimatedGoboPresetId,
  u: number,
  v: number,
  t: number,
  seed: number,
  out: RgbOut,
): void {
  const dx = (u - 0.5) * 2;
  const dy = (v - 0.5) * 2;
  const r = Math.hypot(dx, dy);
  const radial = 1 - smoothstep(0.76, 1.0, r);

  switch (preset) {
    case "causticsPool": {
      const p1 = Math.sin((u * 9 + v * 5) * Math.PI + t * 1.4 + valueNoise(u + t * 0.08, v, 4, seed) * 3.2);
      const p2 = Math.sin((u * 6 - v * 10) * Math.PI - t * 1.15 + valueNoise(u, v - t * 0.07, 5, seed + 11) * 3.1);
      const ridge1 = Math.pow(clamp01(1 - Math.abs(p1)), 3.2);
      const ridge2 = Math.pow(clamp01(1 - Math.abs(p2)), 3.2);
      const c = clamp01((ridge1 + ridge2) * 0.72 + 0.14) * radial;
      writeRgb(out, c * 0.78, c * 0.96, c);
      return;
    }
    case "venetianBlinds": {
      const frame =
        smoothstep(0.06, 0.1, u) *
        smoothstep(0.06, 0.1, 1 - u) *
        smoothstep(0.06, 0.1, v) *
        smoothstep(0.06, 0.1, 1 - v);
      const tilt = 0.08 * Math.sin(t * 0.75);
      const slat = fract(v * 11 + tilt * 0.25);
      const opening =
        smoothstep(0.18 + tilt, 0.26 + tilt, slat) *
        (1 - smoothstep(0.72 - tilt, 0.8 - tilt, slat));
      const cord =
        smoothstep(0.008, 0.016, Math.abs(u - 0.24)) *
        smoothstep(0.008, 0.016, Math.abs(u - 0.76));
      const lum = frame * opening * cord;
      writeRgb(out, lum, lum, lum);
      return;
    }
    case "windowRain": {
      const frame =
        smoothstep(0.07, 0.11, u) *
        smoothstep(0.07, 0.11, 1 - u) *
        smoothstep(0.07, 0.11, v) *
        smoothstep(0.07, 0.11, 1 - v);
      const mullion =
        smoothstep(0.02, 0.036, Math.abs(u - 0.5)) *
        smoothstep(0.02, 0.036, Math.abs(v - 0.5));
      const col = Math.floor(u * 18);
      const colU = fract(u * 18);
      const colHash = hash2d(col, 3, seed);
      const dropSpeed = 0.45 + colHash * 0.65;
      const dropPos = fract(v * 3.5 + t * dropSpeed + colHash * 7);
      const streak =
        Math.exp(-Math.pow((colU - 0.5) / 0.17, 2)) *
        smoothstep(0.0, 0.18, dropPos) *
        (1 - smoothstep(0.22, 0.85, dropPos));
      const bead =
        Math.exp(-Math.pow((colU - 0.5) / 0.22, 2)) *
        Math.exp(-Math.pow((dropPos - 0.14) / 0.07, 2));
      const glass = clamp01(0.55 - streak * 0.32 + bead * 0.48);
      const lum = frame * mullion * glass;
      writeRgb(out, lum * 0.88, lum * 0.94, lum);
      return;
    }
    case "palmFronds": {
      const sway = Math.sin(t * 1.15) * 0.07 + Math.sin(t * 2.1 + 1.3) * 0.025;
      const su = u + sway * (1 - v);
      const sv = v + sway * 0.25 * u;
      let shade = 0;
      for (let i = 0; i < 4; i++) {
        const angle = -0.75 + i * 0.48 + sway * (0.6 + i * 0.2);
        const ca = Math.cos(angle);
        const sa = Math.sin(angle);
        const px = (su - 0.15) * ca + (sv - 0.15) * sa;
        const py = -(su - 0.15) * sa + (sv - 0.15) * ca;
        const stem = Math.exp(-Math.pow(py / 0.022, 2)) * smoothstep(0, 0.1, px);
        const leafletCoord = fract(px * 16 - Math.abs(py) * 4);
        const leaflet =
          smoothstep(0.25, 0.45, leafletCoord) *
          (1 - smoothstep(0.65, 0.85, leafletCoord)) *
          (1 - smoothstep(0.04, 0.34, Math.abs(py))) *
          smoothstep(0.04, 0.18, px);
        shade = Math.max(shade, stem, leaflet * 0.92);
      }
      const lum = radial * clamp01(1 - shade * 0.92);
      writeRgb(out, lum, lum * 0.99, lum * 0.94);
      return;
    }
    case "forestCanopy": {
      const driftX = t * 0.055;
      const driftY = Math.sin(t * 0.65) * 0.03;
      const n1 = fbm2d(u + driftX, v + driftY, 5.5, seed, 3);
      const n2 = valueNoise(u - driftX * 0.7, v + driftY * 1.3, 13, seed + 41);
      const dapple = smoothstep(0.36, 0.68, n1 * 0.68 + n2 * 0.32);
      const lum = radial * dapple;
      writeRgb(out, lum * 1.0, lum * 0.97, lum * 0.84);
      return;
    }
    case "campfireFlicker": {
      const f =
        0.74 +
        0.14 * Math.sin(t * 9.3 + 0.4) +
        0.08 * Math.sin(t * 17.7 + 2.1) +
        0.06 * Math.sin(t * 29.1 + 0.9);
      const tongue = fbm2d(u * 1.1, v - t * 0.55, 4.5, seed + 7, 3);
      const core = Math.pow(clamp01(1 - r * 0.95), 1.4) * (0.68 + 0.45 * tongue) * f;
      writeRgb(out, core * 1.0, core * 0.58, core * 0.22);
      return;
    }
    case "jailBars": {
      const sway = Math.sin(t * 0.6) * 0.012;
      const bx = fract((u + sway) * 6);
      const bar = smoothstep(0.14, 0.2, bx) * (1 - smoothstep(0.8, 0.86, bx));
      const cross1 = smoothstep(0.035, 0.055, Math.abs(v - 0.28));
      const cross2 = smoothstep(0.035, 0.055, Math.abs(v - 0.72));
      const lum = radial * bar * cross1 * cross2;
      writeRgb(out, lum, lum, lum);
      return;
    }
    case "cathedralArch": {
      const archCenterY = 0.48;
      const leftR = Math.hypot(u - 0.85, v - archCenterY);
      const rightR = Math.hypot(u - 0.15, v - archCenterY);
      const insideArch =
        v >= archCenterY
          ? smoothstep(0.76, 0.72, leftR) * smoothstep(0.76, 0.72, rightR)
          : smoothstep(0.14, 0.18, u) * smoothstep(0.14, 0.18, 1 - u);
      const baseCut = smoothstep(0.06, 0.1, v);
      const lancet1 = smoothstep(0.016, 0.03, Math.abs(u - 0.36));
      const lancet2 = smoothstep(0.016, 0.03, Math.abs(u - 0.64));
      const roseD = Math.hypot(u - 0.5, v - 0.68);
      const roseRing = smoothstep(0.014, 0.026, Math.abs(roseD - 0.13));
      const shimmer = 0.92 + 0.08 * Math.sin(t * 0.9 + u * 6 + v * 4);
      const mask = insideArch * baseCut * lancet1 * lancet2 * roseRing * shimmer;
      const stained = smoothstep(0.55, 0.82, v);
      writeRgb(
        out,
        mask * (0.95 + 0.05 * stained),
        mask * (0.92 - 0.12 * stained),
        mask * (0.86 + 0.14 * stained),
      );
      return;
    }
    case "spinningFan": {
      const ang = Math.atan2(dy, dx) + t * 2.6;
      const hub = smoothstep(0.13, 0.17, r);
      const sector = Math.abs(Math.sin(ang * 2));
      const bladeMask = r < 0.84 ? smoothstep(0.24, 0.32, sector) : 1;
      const lum = radial * hub * bladeMask;
      writeRgb(out, lum, lum, lum);
      return;
    }
    case "tvFlicker": {
      const frame =
        smoothstep(0.08, 0.14, u) *
        smoothstep(0.08, 0.14, 1 - u) *
        smoothstep(0.14, 0.2, v) *
        smoothstep(0.14, 0.2, 1 - v);
      const cutIdx = Math.floor(t * 2.4);
      const cutFrac = fract(t * 2.4);
      const cA = pcg1d(cutIdx * 17 + seed);
      const cB = pcg1d((cutIdx + 1) * 17 + seed);
      const blend = smoothstep(0.85, 1.0, cutFrac);
      const hue = cA + (cB - cA) * blend;
      const pulse = 0.72 + 0.28 * pcg1d(Math.floor(t * 14) + seed * 3);
      const scan = 0.92 + 0.08 * Math.sin((v * 48 + t * 4) * Math.PI * 2);
      const rCol = (0.45 + 0.45 * Math.sin(hue * 6.283)) * frame * pulse * scan;
      const gCol = (0.58 + 0.32 * Math.sin(hue * 6.283 + 2.1)) * frame * pulse * scan;
      const bCol = (0.82 + 0.18 * Math.sin(hue * 6.283 + 4.2)) * frame * pulse * scan;
      writeRgb(out, rCol, gCol, bCol);
      return;
    }
    case "neonSign": {
      const outer =
        smoothstep(0.025, 0.055, Math.abs(Math.max(Math.abs(dx), Math.abs(dy)) - 0.62));
      const borderTube = 1 - outer;
      const barTube =
        (1 - smoothstep(0.02, 0.06, Math.abs(dy))) * smoothstep(0.55, 0.42, Math.abs(dx));
      const buzz = 0.88 + 0.12 * Math.sin(t * 60);
      const slot = Math.floor(t * 7);
      const dropHash = pcg1d(slot * 29 + seed);
      const sputter = dropHash < 0.12 ? 0.18 : 1.0;
      const glow = clamp01((borderTube * 0.9 + barTube * 1.1) * buzz * sputter);
      writeRgb(out, glow * 1.0, glow * 0.28 + barTube * 0.55 * sputter, glow * 0.85);
      return;
    }
    case "policeSiren": {
      const ang = Math.atan2(dy, dx);
      const redBeam = Math.pow(clamp01(Math.cos(ang - t * 6.5) * 0.5 + 0.5), 4.0);
      const blueBeam = Math.pow(clamp01(Math.cos(ang + t * 6.5 + Math.PI) * 0.5 + 0.5), 4.0);
      const strobe = 0.72 + 0.28 * Math.sin(t * 28);
      const rVal = redBeam * radial * strobe;
      const bVal = blueBeam * radial * (1.44 - strobe);
      writeRgb(out, rVal, (rVal + bVal) * 0.12, bVal);
      return;
    }
    case "trainWindows": {
      const sx = fract(u * 2.5 - t * 1.35);
      const winX = smoothstep(0.08, 0.15, sx) * (1 - smoothstep(0.82, 0.89, sx));
      const winY = smoothstep(0.2, 0.27, v) * (1 - smoothstep(0.73, 0.8, v));
      const corner = 1 - smoothstep(0.46, 0.55, Math.hypot((sx - 0.485) * 1.1, (v - 0.5) * 1.4));
      const lum = clamp01(winX * winY * (0.4 + 0.6 * corner));
      writeRgb(out, lum * 1.0, lum * 0.95, lum * 0.86);
      return;
    }
    case "waterRipples": {
      let wave = 0;
      for (let i = 0; i < 4; i++) {
        const period = 2.4 + i * 0.45;
        const cycle = Math.floor((t + i * 0.7) / period);
        const age = fract((t + i * 0.7) / period);
        const cx = 0.2 + 0.6 * hash2d(cycle, i * 13, seed);
        const cy = 0.2 + 0.6 * hash2d(cycle, i * 13 + 7, seed);
        const dist = Math.hypot(u - cx, v - cy);
        const front = age * 0.65;
        const env = Math.exp(-Math.pow((dist - front) / 0.12, 2)) * (1 - age);
        wave += Math.sin((dist - front) * 44) * env;
      }
      const lum = radial * clamp01(0.55 + wave * 0.45);
      writeRgb(out, lum * 0.84, lum * 0.96, lum);
      return;
    }
    case "cloudShadows": {
      const driftU = u + t * 0.04;
      const driftV = v + t * 0.018;
      const cloud = fbm2d(driftU, driftV, 3.2, seed + 19, 4);
      const gap = smoothstep(0.32, 0.72, cloud);
      const lum = radial * (0.22 + 0.78 * gap);
      writeRgb(out, lum, lum, lum);
      return;
    }
    case "fireEscape": {
      const sway = Math.sin(t * 0.7) * 0.008;
      const su = u + sway;
      const diag = Math.abs(su * 0.82 - v * 0.82 + 0.06);
      const stringer =
        smoothstep(0.018, 0.032, Math.abs(diag - 0.18)) *
        smoothstep(0.018, 0.032, Math.abs(diag));
      const tread =
        diag < 0.18
          ? smoothstep(0.12, 0.22, fract((su + v) * 8))
          : 1;
      const rail =
        smoothstep(0.014, 0.026, Math.abs(v - 0.22)) *
        smoothstep(0.014, 0.026, Math.abs(v - 0.78));
      const picket =
        v > 0.22 && v < 0.78 ? smoothstep(0.08, 0.14, fract(su * 14)) : 1;
      const lum = radial * stringer * tread * rail * (0.35 + 0.65 * picket);
      writeRgb(out, lum, lum, lum);
      return;
    }
    case "stageSpot": {
      const panX = Math.sin(t * 0.55) * 0.05;
      const panY = Math.cos(t * 0.42) * 0.04;
      const sr = Math.hypot(dx - panX, dy - panY);
      const iris = 1 - smoothstep(0.68, 0.82, sr);
      const fresnel = 0.9 + 0.1 * Math.cos(sr * 18);
      const hotspot = 0.75 + 0.25 * Math.pow(clamp01(1 - sr), 1.6);
      const lum = iris * fresnel * hotspot;
      writeRgb(out, lum, lum * 0.98, lum * 0.95);
      return;
    }
    case "discoMirror": {
      const gx = fract(u * 8 + t * 0.55);
      const gy = fract(v * 8 + Math.sin(t * 0.4) * 0.2);
      const ix = Math.floor(u * 8 + t * 0.55);
      const iy = Math.floor(v * 8 + Math.sin(t * 0.4) * 0.2);
      const d = Math.hypot(gx - 0.5, gy - 0.5);
      const facet = 1 - smoothstep(0.14, 0.28, d);
      const h = hash2d(ix, iy, seed);
      const glint = Math.pow(clamp01(Math.sin(t * 3.5 + h * 18) * 0.5 + 0.5), 2.5);
      const m = radial * facet * (0.35 + 0.65 * glint);
      writeRgb(
        out,
        m * (0.65 + 0.35 * Math.sin(h * 6.283)),
        m * (0.65 + 0.35 * Math.sin(h * 6.283 + 2.1)),
        m * (0.65 + 0.35 * Math.sin(h * 6.283 + 4.2)),
      );
      return;
    }
    case "blindsWind":
    default: {
      const frame =
        smoothstep(0.05, 0.1, u) *
        smoothstep(0.05, 0.1, 1 - u) *
        smoothstep(0.05, 0.1, v) *
        smoothstep(0.05, 0.1, 1 - v);
      const wave =
        Math.sin(v * 10 - t * 3.1 + u * 2.2) * 0.14 +
        Math.sin(v * 21 - t * 5.2) * 0.05;
      const slat = fract(v * 10 + wave);
      const opening = smoothstep(0.2, 0.32, slat) * (1 - smoothstep(0.7, 0.82, slat));
      const lum = frame * opening;
      writeRgb(out, lum, lum, lum);
      return;
    }
  }
}

export function createAnimatedGobo(
  preset: AnimatedGoboPresetId,
  opts: AnimatedGoboOptions = {},
): AnimatedGoboHandle {
  const size = clamp(Math.round(opts.size ?? 128), 32, 512);
  const seed = Math.round(opts.seed ?? 17);
  const speed = Number.isFinite(opts.speed) ? opts.speed! : 1;
  const intensity = Math.max(0, Number.isFinite(opts.intensity) ? opts.intensity! : 1);
  const monochrome = opts.monochrome === true;

  const data = new Uint8Array(size * size * 4);
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;

  const rgb: RgbOut = [0, 0, 0];
  let lastT = Number.NaN;
  let disposed = false;

  const update = (t: number) => {
    if (disposed) return;
    const safeT = Number.isFinite(t) ? t * speed : 0;
    if (safeT === lastT) return;
    lastT = safeT;

    for (let y = 0; y < size; y++) {
      const v = (y + 0.5) / size;
      for (let x = 0; x < size; x++) {
        const u = (x + 0.5) / size;
        sampleAnimatedPreset(preset, u, v, safeT, seed, rgb);
        let r = clamp01(rgb[0] * intensity);
        let g = clamp01(rgb[1] * intensity);
        let b = clamp01(rgb[2] * intensity);
        if (monochrome) {
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          r = lum;
          g = lum;
          b = lum;
        }
        const idx = (y * size + x) * 4;
        data[idx] = Math.round(r * 255);
        data[idx + 1] = Math.round(g * 255);
        data[idx + 2] = Math.round(b * 255);
        data[idx + 3] = 255;
      }
    }
    texture.needsUpdate = true;
  };

  update(0);

  return {
    preset,
    texture,
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      texture.dispose();
    },
  };
}

export interface StainedGlassLightOptions {
  size?: number;
  seed?: number;
  palette?: readonly THREE.ColorRepresentation[];
  leadWidth?: number;
  cells?: number;
  paneWidth?: number;
  paneHeight?: number;
  position?: readonly [number, number, number] | THREE.Vector3;
  target?: readonly [number, number, number] | THREE.Vector3;
  lightOffset?: number;
  intensity?: number;
  distance?: number;
  angle?: number;
  penumbra?: number;
  decay?: number;
  castShadow?: boolean;
  shadowMapSize?: number;
  emissiveIntensity?: number;
  transmission?: number;
  bounceIntensity?: number;
  name?: string;
}

export interface StainedGlassLightHandle {
  group: THREE.Group;
  texture: THREE.DataTexture;
  pane: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshPhysicalMaterial>;
  material: THREE.MeshPhysicalMaterial;
  light: THREE.SpotLight;
  bounceLight: THREE.PointLight;
  bounceColor: THREE.Color;
  dispose(): void;
}

const DEFAULT_STAINED_GLASS_PALETTE: readonly number[] = [
  0x2357b8,
  0xd98a2b,
  0xb8293d,
  0x248c5a,
  0x6e3ca6,
];

function disposeShadowRenderTargets(shadow: THREE.LightShadow): void {
  const shadowWithPass = shadow as THREE.LightShadow & {
    mapPass?: THREE.RenderTarget | null;
  };
  if (shadow.map) {
    if (shadow.map.depthTexture) {
      shadow.map.depthTexture.dispose();
      shadow.map.depthTexture = null;
    }
    shadow.map.dispose();
    shadow.map = null;
  }
  if (shadowWithPass.mapPass) {
    if (shadowWithPass.mapPass.depthTexture) {
      shadowWithPass.mapPass.depthTexture.dispose();
      shadowWithPass.mapPass.depthTexture = null;
    }
    shadowWithPass.mapPass.dispose();
    shadowWithPass.mapPass = null;
  }
}

export function createStainedGlassLight(
  opts: StainedGlassLightOptions = {},
): StainedGlassLightHandle {
  const size = clamp(Math.round(opts.size ?? 256), 32, 1024);
  const seed = Math.round(opts.seed ?? 41);
  const cellCount = clamp(Math.round(opts.cells ?? 18), 4, 64);
  const leadWidth = clamp(opts.leadWidth ?? 0.06, 0.01, 0.25);
  const paneWidth = Math.max(0.1, opts.paneWidth ?? 1.6);
  const paneHeight = Math.max(0.1, opts.paneHeight ?? 2.4);
  const rawPalette = opts.palette && opts.palette.length > 0 ? opts.palette : DEFAULT_STAINED_GLASS_PALETTE;
  const palette = rawPalette.map((c) => new THREE.Color(c));

  const sites: Array<{ x: number; y: number; color: THREE.Color }> = [];
  for (let i = 0; i < cellCount; i++) {
    const sx = 0.08 + 0.84 * hash2d(i, 1, seed);
    const sy = 0.08 + 0.84 * hash2d(i, 7, seed + 13);
    const col = palette[i % palette.length]!;
    sites.push({ x: sx, y: sy, color: col });
  }

  const data = new Uint8Array(size * size * 4);
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  const totalPixels = size * size;

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      let d1 = 9;
      let d2 = 9;
      let nearest = sites[0]!;
      for (let i = 0; i < sites.length; i++) {
        const s = sites[i]!;
        const d = Math.hypot(u - s.x, v - s.y);
        if (d < d1) {
          d2 = d1;
          d1 = d;
          nearest = s;
        } else if (d < d2) {
          d2 = d;
        }
      }
      const edgeGap = (d2 - d1) * Math.sqrt(cellCount);
      const borderEdge = Math.min(u, 1 - u, v, 1 - v);
      const leadMask =
        smoothstep(leadWidth * 0.55, leadWidth * 1.15, edgeGap) *
        smoothstep(0.02, 0.05, borderEdge);
      const ripple = 0.86 + 0.14 * valueNoise(u, v, 12, seed + 29);
      const lr = clamp01(nearest.color.r * ripple * leadMask);
      const lg = clamp01(nearest.color.g * ripple * leadMask);
      const lb = clamp01(nearest.color.b * ripple * leadMask);
      const sr = linearToSrgb(lr);
      const sg = linearToSrgb(lg);
      const sb = linearToSrgb(lb);
      sumR += lr;
      sumG += lg;
      sumB += lb;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(sr * 255);
      data[idx + 1] = Math.round(sg * 255);
      data[idx + 2] = Math.round(sb * 255);
      data[idx + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  const bounceColor = new THREE.Color(
    sumR / totalPixels,
    sumG / totalPixels,
    sumB / totalPixels,
  );

  const pos =
    opts.position instanceof THREE.Vector3
      ? opts.position.clone()
      : new THREE.Vector3(...(opts.position ?? [0, 2.4, -3]));
  const targetPos =
    opts.target instanceof THREE.Vector3
      ? opts.target.clone()
      : new THREE.Vector3(...(opts.target ?? [0, 0, 1.5]));
  const forward = new THREE.Vector3().subVectors(targetPos, pos);
  if (forward.lengthSq() > 1e-6) forward.normalize();
  else forward.set(0, -0.4, 0.9).normalize();

  const paneGeo = new THREE.PlaneGeometry(paneWidth, paneHeight);
  const material = new THREE.MeshPhysicalMaterial({
    name: `${opts.name ?? "stained-glass"}-pane-mat`,
    color: 0xffffff,
    map: texture,
    emissive: 0xffffff,
    emissiveMap: texture,
    emissiveIntensity: Math.max(0, opts.emissiveIntensity ?? 1.1),
    transmission: clamp01(opts.transmission ?? 0.65),
    transparent: false,
    roughness: 0.18,
    metalness: 0,
    ior: 1.52,
    thickness: 0.04,
    side: THREE.DoubleSide,
  });

  const pane = new THREE.Mesh(paneGeo, material);
  pane.name = `${opts.name ?? "stained-glass"}-pane`;
  pane.castShadow = false;
  pane.userData.noShadowCast = true;
  pane.position.copy(pos);
  pane.lookAt(targetPos);

  const intensity = Math.max(0, opts.intensity ?? 18);
  const lightOffset = Math.max(0.2, opts.lightOffset ?? 2.0);
  const light = new THREE.SpotLight(
    0xffffff,
    intensity,
    opts.distance ?? 24,
    opts.angle ?? Math.PI / 5,
    clamp01(opts.penumbra ?? 0.25),
    opts.decay ?? 2,
  );
  light.name = `${opts.name ?? "stained-glass"}-spot`;
  light.map = texture;
  light.position.copy(pos).addScaledVector(forward, -lightOffset);
  light.target.position.copy(targetPos);
  light.castShadow = opts.castShadow ?? true;
  const shadowMapSize = clamp(Math.round(opts.shadowMapSize ?? 1024), 128, 4096);
  light.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  light.shadow.bias = -0.0003;
  light.shadow.normalBias = 0.004;

  const bounceLight = new THREE.PointLight(
    bounceColor.clone(),
    Math.max(0, opts.bounceIntensity ?? intensity * 0.12),
    opts.distance ?? 18,
    opts.decay ?? 2,
  );
  bounceLight.name = `${opts.name ?? "stained-glass"}-bounce`;
  bounceLight.castShadow = false;
  bounceLight.position.copy(targetPos).addScaledVector(forward, -0.4);

  const group = new THREE.Group();
  group.name = opts.name ?? "stained-glass-light";
  group.add(pane, light, light.target, bounceLight);

  let disposed = false;
  return {
    group,
    texture,
    pane,
    material,
    light,
    bounceLight,
    bounceColor,
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      paneGeo.dispose();
      material.dispose();
      texture.dispose();
      disposeShadowRenderTargets(light.shadow);
      disposeShadowRenderTargets(bounceLight.shadow);
      light.dispose();
      bounceLight.dispose();
    },
  };
}
