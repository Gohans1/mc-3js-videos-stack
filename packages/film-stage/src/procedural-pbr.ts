import * as THREE from "three";

import { addMaterialHook } from "./material-hooks";
import { mulberry32 } from "./random";
import { GLSL_CHUNKS } from "./shaders";

export type ProceduralWoodSpecies = "keyaki" | "sugi" | "hinoki" | "kuri" | "charred";
export type ProceduralWoodFinish = "raw" | "oil" | "wax" | "urushi";

export interface ProceduralWoodOptions {
  species?: ProceduralWoodSpecies;
  finish?: ProceduralWoodFinish;
  pale?: THREE.ColorRepresentation;
  dark?: THREE.ColorRepresentation;
  roughness?: number;
  grainScale?: number;
  axis?: 0 | 1 | 2;
  ringFreq?: number;
  offAxis?: number;
  bump?: number;
  rays?: number;
  checks?: number;
  tool?: number;
  seed?: number;
  figure?: readonly [number, number, number, number];
  lacquer?: readonly [number, number, number, number];
  envMap?: THREE.Texture | null;
  envMapIntensity?: number;
  renderer?: THREE.WebGLRenderer;
  noiseSize?: number;
}

export type ProceduralMetalAlloy = "steel" | "brass" | "gold" | "copper";
export type ProceduralMetalFinish = "polished" | "brushed" | "aged";

export interface ProceduralMetalOptions {
  alloy?: ProceduralMetalAlloy;
  finish?: ProceduralMetalFinish;
  edgeWear?: boolean;
  color?: THREE.ColorRepresentation;
  patinaColor?: THREE.ColorRepresentation;
  roughness?: number;
  roughnessFloor?: number;
  anisotropy?: number;
  anisotropyRotation?: number;
  envMap?: THREE.Texture | null;
  envMapIntensity?: number;
}

export type ProceduralClothPreset = "linen" | "silk" | "wool";
export type ProceduralClothWeave = "plain" | "twill" | "satin";

export interface ProceduralClothOptions {
  preset?: ProceduralClothPreset;
  weave?: ProceduralClothWeave;
  color?: THREE.ColorRepresentation;
  secondaryColor?: THREE.ColorRepresentation;
  sheenColor?: THREE.ColorRepresentation;
  wearColor?: THREE.ColorRepresentation;
  shot?: number;
  dyeVariation?: number;
  wearStrength?: number;
  roughness?: number;
  sheen?: number;
  sheenRoughness?: number;
  anisotropy?: number;
  crease?: number;
  translucency?: number;
  threadPitch?: number;
  threadsPerTile?: number;
  textureSize?: number;
  seed?: number;
  envMap?: THREE.Texture | null;
  envMapIntensity?: number;
}

export type ProceduralPaperStock = "washi" | "cotton" | "kraft";

export interface ProceduralPaperOptions {
  stock?: ProceduralPaperStock;
  color?: THREE.ColorRepresentation;
  edgeTone?: THREE.ColorRepresentation;
  roughness?: number;
  sheen?: number;
  sheenRoughness?: number;
  bumpHeight?: number;
  age?: number;
  translucency?: number;
  seed?: number;
  textureSize?: number;
  envMap?: THREE.Texture | null;
  envMapIntensity?: number;
  renderer?: THREE.WebGLRenderer;
}

export interface MetalStudioCardsOptions {
  sigma?: number;
  near?: number;
  far?: number;
  windowRadiance?: readonly [number, number, number];
  background?: THREE.ColorRepresentation;
}

export interface MetalStudioCardsHandle {
  texture: THREE.Texture;
  target: THREE.WebGLRenderTarget;
  dispose: () => void;
}

const PROCEDURAL_NOISE_GLSL = `
float procHash12(vec2 p) {
  return fsHash12(p + vec2(37.0, 91.0));
}
vec2 procHash22(vec2 p) {
  return fsHash22(p + vec2(17.0, 53.0)) * 2.0 - 1.0;
}
float procGnoise(vec2 x) {
  vec2 i = floor(x);
  vec2 w = fract(x);
  vec2 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  float a = dot(procHash22(i), w);
  float b = dot(procHash22(i + vec2(1.0, 0.0)), w - vec2(1.0, 0.0));
  float c = dot(procHash22(i + vec2(0.0, 1.0)), w - vec2(0.0, 1.0));
  float d = dot(procHash22(i + vec2(1.0, 1.0)), w - vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 0.70 + 0.5;
}
float procFbm(vec2 p, int oct) {
  float s = 0.0;
  float a = 0.5;
  float n = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    s += a * procGnoise(p);
    n += a;
    p = p * 2.03 + vec2(7.1, 11.3);
    a *= 0.5;
  }
  return s / max(n, 1e-5);
}
`;

const MAX_IDLE_PBR_CACHE_ENTRIES = 24;

interface CacheEntry<V> {
  value: V;
  refs: number;
  disposed: boolean;
}

interface CacheLease<V> {
  value: V;
  retain: () => CacheLease<V>;
  release: () => void;
}

class RefCountedLruCache<K, V> {
  private readonly entries = new Map<K, CacheEntry<V>>();
  private readonly maxIdle: number;
  private readonly disposeValue: (value: V) => void;
  private readonly markNeedsUpdate?: (value: V) => void;

  constructor(
    maxIdle: number,
    disposeValue: (value: V) => void,
    markNeedsUpdate?: (value: V) => void,
  ) {
    this.maxIdle = maxIdle;
    this.disposeValue = disposeValue;
    this.markNeedsUpdate = markNeedsUpdate;
  }

  private touch(key: K, entry: CacheEntry<V>): void {
    if (this.entries.get(key) === entry) {
      this.entries.delete(key);
      this.entries.set(key, entry);
    }
  }

  private evictIdle(): void {
    let idleCount = 0;
    for (const entry of this.entries.values()) {
      if (entry.refs === 0) idleCount++;
    }
    if (idleCount <= this.maxIdle) return;
    for (const [key, entry] of this.entries) {
      if (idleCount <= this.maxIdle) break;
      if (entry.refs > 0) continue;
      this.entries.delete(key);
      if (!entry.disposed) {
        entry.disposed = true;
        this.disposeValue(entry.value);
      }
      idleCount--;
    }
  }

  private makeLease(key: K, entry: CacheEntry<V>): CacheLease<V> {
    let released = false;
    return {
      value: entry.value,
      retain: () => {
        if (entry.disposed) {
          entry.disposed = false;
          this.markNeedsUpdate?.(entry.value);
        }
        entry.refs++;
        this.touch(key, entry);
        return this.makeLease(key, entry);
      },
      release: () => {
        if (released) return;
        released = true;
        entry.refs = Math.max(0, entry.refs - 1);
        if (entry.refs === 0) {
          if (this.entries.get(key) === entry) {
            this.touch(key, entry);
            this.evictIdle();
          } else if (!entry.disposed) {
            entry.disposed = true;
            this.disposeValue(entry.value);
          }
        }
      },
    };
  }

  acquire(key: K, build: () => V): CacheLease<V> {
    let entry = this.entries.get(key);
    if (entry) {
      entry.refs++;
      this.touch(key, entry);
      return this.makeLease(key, entry);
    }
    entry = { value: build(), refs: 1, disposed: false };
    this.entries.set(key, entry);
    return this.makeLease(key, entry);
  }

  getOrCreateIdle(key: K, build: () => V): V {
    let entry = this.entries.get(key);
    if (entry) {
      this.touch(key, entry);
      return entry.value;
    }
    entry = { value: build(), refs: 0, disposed: false };
    this.entries.set(key, entry);
    this.evictIdle();
    return entry.value;
  }

  clearAndDispose(): void {
    for (const entry of this.entries.values()) {
      if (!entry.disposed) {
        entry.disposed = true;
        this.disposeValue(entry.value);
      }
    }
    this.entries.clear();
  }
}

interface ClothTexPair {
  normal: THREE.DataTexture;
  info: THREE.DataTexture;
}

interface PbrMapTriple {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
}

function disposePbrMapTriple(triple: PbrMapTriple): void {
  triple.map.dispose();
  triple.normalMap.dispose();
  triple.roughnessMap.dispose();
}

function markPbrMapTripleNeedsUpdate(triple: PbrMapTriple): void {
  triple.map.needsUpdate = true;
  triple.normalMap.needsUpdate = true;
  triple.roughnessMap.needsUpdate = true;
}

let noiseFieldCache = new WeakMap<THREE.WebGLRenderer, Map<number, THREE.WebGLRenderTarget>>();
const ALL_NOISE_FIELDS = new Set<WeakRef<THREE.WebGLRenderTarget>>();
const CPU_NOISE_CACHE = new RefCountedLruCache<number, THREE.DataTexture>(
  MAX_IDLE_PBR_CACHE_ENTRIES,
  (tex) => tex.dispose(),
  (tex) => {
    tex.needsUpdate = true;
  },
);
const CLOTH_TEX_CACHE = new RefCountedLruCache<string, ClothTexPair>(
  MAX_IDLE_PBR_CACHE_ENTRIES,
  (pair) => {
    pair.normal.dispose();
    pair.info.dispose();
  },
  (pair) => {
    pair.normal.needsUpdate = true;
    pair.info.needsUpdate = true;
  },
);
const PAPER_TEX_CACHE = new RefCountedLruCache<string, THREE.DataTexture>(
  MAX_IDLE_PBR_CACHE_ENTRIES,
  (tex) => tex.dispose(),
  (tex) => {
    tex.needsUpdate = true;
  },
);
const STONE_TEX_CACHE = new RefCountedLruCache<string, PbrMapTriple>(
  MAX_IDLE_PBR_CACHE_ENTRIES,
  disposePbrMapTriple,
  markPbrMapTripleNeedsUpdate,
);
const POOL_TILE_TEX_CACHE = new RefCountedLruCache<string, PbrMapTriple>(
  MAX_IDLE_PBR_CACHE_ENTRIES,
  disposePbrMapTriple,
  markPbrMapTripleNeedsUpdate,
);
const PLASTER_TEX_CACHE = new RefCountedLruCache<string, PbrMapTriple>(
  MAX_IDLE_PBR_CACHE_ENTRIES,
  disposePbrMapTriple,
  markPbrMapTripleNeedsUpdate,
);
const NOISE_3D_CACHE = new RefCountedLruCache<string, THREE.Data3DTexture>(
  MAX_IDLE_PBR_CACHE_ENTRIES,
  (tex) => tex.dispose(),
  (tex) => {
    tex.needsUpdate = true;
  },
);
let woodSerialCounter = 0;

function pruneNoiseFieldRefs(exclude?: ReadonlySet<THREE.WebGLRenderTarget>): void {
  for (const ref of ALL_NOISE_FIELDS) {
    const rt = ref.deref();
    if (rt === undefined || exclude?.has(rt)) {
      ALL_NOISE_FIELDS.delete(ref);
    }
  }
}

function smoothCubic(a: number, b: number, x: number): number {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

function getPeriodicGradientTable(periodX: number, seed: number, periodY = periodX): Float32Array {
  const px = Math.max(1, Math.round(periodX));
  const py = Math.max(1, Math.round(periodY));
  const table = new Float32Array(px * py * 2);
  const rand = mulberry32(Math.round(seed * 131 + px * 17 + py * 31));
  for (let i = 0; i < px * py; i++) {
    const ang = rand() * Math.PI * 2;
    table[i * 2] = Math.cos(ang);
    table[i * 2 + 1] = Math.sin(ang);
  }
  return table;
}

function samplePeriodicField(
  dim: number,
  freqX: number,
  freqY: number,
  periodX: number,
  seed: number,
  offsetX = 0,
  offsetY = 0,
  periodY = periodX,
): Float32Array {
  const perX = Math.max(1, Math.round(periodX));
  const perY = Math.max(1, Math.round(periodY));
  const table = getPeriodicGradientTable(perX, seed, perY);
  const out = new Float32Array(dim * dim);
  for (let y = 0; y < dim; y++) {
    const fy = ((y + 0.5) / dim) * freqY + offsetY;
    const py = Math.floor(fy);
    const wy = fy - py;
    const uy = wy * wy * wy * (wy * (wy * 6 - 15) + 10);
    const my0 = ((py % perY) + perY) % perY;
    const my1 = (my0 + 1) % perY;
    for (let x = 0; x < dim; x++) {
      const fx = ((x + 0.5) / dim) * freqX + offsetX;
      const px = Math.floor(fx);
      const wx = fx - px;
      const ux = wx * wx * wx * (wx * (wx * 6 - 15) + 10);
      const mx0 = ((px % perX) + perX) % perX;
      const mx1 = (mx0 + 1) % perX;
      const i00 = (my0 * perX + mx0) * 2;
      const i10 = (my0 * perX + mx1) * 2;
      const i01 = (my1 * perX + mx0) * 2;
      const i11 = (my1 * perX + mx1) * 2;
      const a = table[i00]! * wx + table[i00 + 1]! * wy;
      const b = table[i10]! * (wx - 1) + table[i10 + 1]! * wy;
      const c = table[i01]! * wx + table[i01 + 1]! * (wy - 1);
      const d = table[i11]! * (wx - 1) + table[i11 + 1]! * (wy - 1);
      const m0 = a + (b - a) * ux;
      const m1 = c + (d - c) * ux;
      const val = (m0 + (m1 - m0) * uy) * 0.7 + 0.5;
      out[y * dim + x] = val < 0 ? 0 : val > 1 ? 1 : val;
    }
  }
  return out;
}

function buildCpuPeriodicNoiseTexture(dim: number): THREE.DataTexture {
  const per = dim >= 512 ? 64 : Math.max(8, Math.floor(dim / 8));
  const f0 = samplePeriodicField(dim, per, per, per, 1, 0.19, 0.37);
  const f1 = samplePeriodicField(dim, per * 2, per * 2, per * 2, 17, 9.13, 9.29);
  const f2 = samplePeriodicField(dim, per * 4, per * 4, per * 4, 31, 27.23, 27.41);
  const s0 = samplePeriodicField(dim, per, per, per, 53, 31.7, 11.9);
  const data = new Uint8Array(dim * dim * 4);
  for (let i = 0; i < dim * dim; i++) {
    const n = f0[i]!;
    const f = n * 0.6 + f1[i]! * 0.27 + f2[i]! * 0.13;
    const idx = i * 4;
    data[idx] = Math.round(n * 255);
    data[idx + 1] = Math.round(f * 255);
    data[idx + 2] = Math.round(s0[i]! * 255);
    data[idx + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, dim, dim, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.userData = { ...tex.userData, shared: true };
  tex.needsUpdate = true;
  return tex;
}

function acquireCpuPeriodicNoiseTexture(size = 512): THREE.DataTexture {
  const dim = Math.max(32, Math.min(512, Math.round(size)));
  return CPU_NOISE_CACHE.getOrCreateIdle(dim, () => buildCpuPeriodicNoiseTexture(dim));
}

function acquireCpuPeriodicNoiseLease(size = 512): CacheLease<THREE.DataTexture> {
  const dim = Math.max(32, Math.min(512, Math.round(size)));
  return CPU_NOISE_CACHE.acquire(dim, () => buildCpuPeriodicNoiseTexture(dim));
}

function acquireProceduralNoiseFieldLease(
  renderer?: THREE.WebGLRenderer,
  size = 1024,
): { texture: THREE.Texture; lease: CacheLease<THREE.DataTexture> | null } {
  const dim = Math.max(64, Math.min(2048, Math.round(size)));
  if (!renderer || typeof renderer.render !== "function" || typeof renderer.setRenderTarget !== "function") {
    const lease = acquireCpuPeriodicNoiseLease(Math.min(dim, 512));
    return { texture: lease.value, lease };
  }
  return { texture: acquireProceduralNoiseField(renderer, size), lease: null };
}

export function acquireProceduralNoiseField(
  renderer?: THREE.WebGLRenderer,
  size = 1024,
): THREE.Texture {
  const dim = Math.max(64, Math.min(2048, Math.round(size)));
  if (!renderer || typeof renderer.render !== "function" || typeof renderer.setRenderTarget !== "function") {
    return acquireCpuPeriodicNoiseTexture(Math.min(dim, 512));
  }
  let bySize = noiseFieldCache.get(renderer);
  if (!bySize) {
    bySize = new Map();
    noiseFieldCache.set(renderer, bySize);
  }
  const existing = bySize.get(dim);
  if (existing) return existing.texture;

  const rt = new THREE.WebGLRenderTarget(dim, dim, {
    type: THREE.UnsignedByteType,
    depthBuffer: false,
    stencilBuffer: false,
    samples: 0,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
  });
  rt.texture.name = "procedural-periodic-noise-field";
  rt.texture.colorSpace = THREE.NoColorSpace;
  rt.texture.userData = { ...rt.texture.userData, shared: true };

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const bakeMat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: `${GLSL_CHUNKS.pcgHash}
varying vec2 vUv;
vec2 pHash2(vec2 p) {
  return fsHash22(p) * 2.0 - 1.0;
}
float periodicNoise(vec2 x, float period) {
  vec2 p = floor(x);
  vec2 w = fract(x);
  vec2 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  float a = dot(pHash2(mod(p, period)), w);
  float b = dot(pHash2(mod(p + vec2(1.0, 0.0), period)), w - vec2(1.0, 0.0));
  float c = dot(pHash2(mod(p + vec2(0.0, 1.0), period)), w - vec2(0.0, 1.0));
  float d = dot(pHash2(mod(p + vec2(1.0, 1.0), period)), w - vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 0.70 + 0.5;
}
void main() {
  vec2 p = vUv * 64.0;
  float n = periodicNoise(p, 64.0);
  float f = n * 0.60
          + periodicNoise(p * 2.0 + 9.0, 128.0) * 0.27
          + periodicNoise(p * 4.0 + 27.0, 256.0) * 0.13;
  float b = periodicNoise(p + vec2(31.7, 11.9), 64.0);
  gl_FragColor = vec4(n, f, b, 1.0);
}`,
  });
  const quadScene = new THREE.Scene();
  const quadMesh = new THREE.Mesh(quadGeo, bakeMat);
  quadMesh.frustumCulled = false;
  quadScene.add(quadMesh);

  const prevTarget = renderer.getRenderTarget();
  try {
    renderer.setRenderTarget(rt);
    renderer.render(quadScene, quadCam);
  } catch (err) {
    rt.dispose();
    throw err;
  } finally {
    renderer.setRenderTarget(prevTarget);
    quadGeo.dispose();
    bakeMat.dispose();
  }

  bySize.set(dim, rt);
  pruneNoiseFieldRefs();
  ALL_NOISE_FIELDS.add(new WeakRef(rt));
  return rt.texture;
}

export function disposeProceduralNoiseField(renderer?: THREE.WebGLRenderer): void {
  if (renderer) {
    const bySize = noiseFieldCache.get(renderer);
    if (bySize) {
      const owned = new Set(bySize.values());
      pruneNoiseFieldRefs(owned);
      for (const rt of owned) rt.dispose();
      bySize.clear();
      noiseFieldCache.delete(renderer);
    } else {
      pruneNoiseFieldRefs();
    }
    return;
  }
  for (const ref of ALL_NOISE_FIELDS) {
    ref.deref()?.dispose();
  }
  ALL_NOISE_FIELDS.clear();
  noiseFieldCache = new WeakMap();
  CPU_NOISE_CACHE.clearAndDispose();
}

export function disposeProceduralPbrCaches(renderer?: THREE.WebGLRenderer): void {
  disposeProceduralNoiseField(renderer);
  if (!renderer) {
    CLOTH_TEX_CACHE.clearAndDispose();
    PAPER_TEX_CACHE.clearAndDispose();
    STONE_TEX_CACHE.clearAndDispose();
    POOL_TILE_TEX_CACHE.clearAndDispose();
    PLASTER_TEX_CACHE.clearAndDispose();
    NOISE_3D_CACHE.clearAndDispose();
  }
}

interface WoodSpeciesPreset {
  pale: number;
  dark: number;
  rough: number;
  grain: number;
  ringFreq: number;
  offAxis: number;
  bump: number;
  rays: number;
  checks: number;
  tool: number;
}

const WOOD_SPECIES: Readonly<Record<ProceduralWoodSpecies, WoodSpeciesPreset>> = {
  keyaki: {
    pale: 0x8a5f38,
    dark: 0x3d2412,
    rough: 0.62,
    grain: 1.5,
    ringFreq: 20,
    offAxis: 0.75,
    bump: 0.1,
    rays: 0.35,
    checks: 0.02,
    tool: 0.12,
  },
  sugi: {
    pale: 0xc8a579,
    dark: 0x9b774d,
    rough: 0.58,
    grain: 1.8,
    ringFreq: 30,
    offAxis: 2.8,
    bump: 0.06,
    rays: 0.3,
    checks: 0.02,
    tool: 0.3,
  },
  hinoki: {
    pale: 0xd8c096,
    dark: 0x8a6b40,
    rough: 0.5,
    grain: 2.2,
    ringFreq: 42,
    offAxis: 1.6,
    bump: 0.04,
    rays: 0.15,
    checks: 0.0,
    tool: 0.2,
  },
  kuri: {
    pale: 0x6f4d2c,
    dark: 0x2c1a0b,
    rough: 0.55,
    grain: 3.0,
    ringFreq: 22,
    offAxis: 1.4,
    bump: 0.08,
    rays: 0.5,
    checks: 0.1,
    tool: 0.15,
  },
  charred: {
    pale: 0x2a2018,
    dark: 0x0e0a07,
    rough: 0.9,
    grain: 1.4,
    ringFreq: 16,
    offAxis: 0.6,
    bump: 0.14,
    rays: 0.0,
    checks: 0.35,
    tool: 0.08,
  },
};

const WOOD_FINISHES: Readonly<
  Record<ProceduralWoodFinish, { clearcoat: number; clearcoatRoughness: number; mode: number }>
> = {
  raw: { clearcoat: 0, clearcoatRoughness: 0.5, mode: 0 },
  oil: { clearcoat: 0.1, clearcoatRoughness: 0.55, mode: 1 },
  wax: { clearcoat: 0.22, clearcoatRoughness: 0.38, mode: 2 },
  urushi: { clearcoat: 0.42, clearcoatRoughness: 0.4, mode: 3 },
};

const WOOD_GLSL = `
struct ProcWood { vec3 col; float rough; float h; };
vec3 procTimberField(vec2 p) { return texture2D(uWoodField, p / 64.0).rgb; }
float procTimberN(vec2 p) { return procTimberField(p).r; }
ProcWood procWoodSample(vec3 p) {
  vec3 q = p * uGrainScale;
  vec2 cross2 = (uAxis < 0.5) ? q.yz : (uAxis < 1.5 ? q.xz : q.xy);
  float along = (uAxis < 0.5) ? q.x : (uAxis < 1.5 ? q.y : q.z);
  vec3 grainAxis = (uAxis < 0.5) ? vec3(1.0, 0.0, 0.0) : (uAxis < 1.5 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0));
  float endgrain = pow(abs(dot(normalize(vWoodNormal), grainAxis)), 6.0);
  vec2 seed = vec2(uWoodSeed, uWoodSeed * 0.637);
  float across = cross2.x + cross2.y * 0.63;
  vec2 grainP = vec2(across, along);
  vec3 broad = procTimberField(grainP * vec2(0.92, 0.22) + seed);
  vec3 curl = procTimberField(grainP * vec2(2.3, 0.38) + seed + 17.0);

  vec2 kg = grainP / vec2(1.85, 4.6) + seed * 0.19;
  vec2 ki = floor(kg);
  vec2 kr = procHash22(ki + seed);
  vec2 kp = (fract(kg) - 0.5 - kr * 0.23) * vec2(1.85, 4.6);
  float hasKnot = step(0.71, procHash12(ki + seed * 2.7));
  float knotR = length(kp * vec2(1.0, 0.30));
  vec2 edgeFade = smoothstep(vec2(0.0), vec2(0.15), fract(kg))
                * smoothstep(vec2(0.0), vec2(0.15), 1.0 - fract(kg));
  float knotFlow = hasKnot * exp(-knotR * knotR * 21.0) * edgeFade.x * edgeFade.y;
  float knotCore = hasKnot * (1.0 - smoothstep(0.026, 0.080, knotR));

  float pithDrift = (broad.r - 0.5) * 0.72 + (curl.r - 0.5) * 0.19;
  vec2 radial = cross2 + vec2(-pithDrift, uOffAxis + 0.48);
  radial.x += knotFlow * kp.x * 0.85;
  float radius = length(radial * vec2(1.0, 0.56));
  float growth = radius * uRingFreq;
  growth += (procTimberN(vec2(growth * 0.31, uWoodSeed + 4.2)) - 0.5) * 2.5;
  growth += (curl.g - 0.5) * 0.80 + knotFlow * 0.60;
  float ring = floor(growth);
  float phase = fract(growth);
  float annual = procTimberN(vec2(ring * 0.73, uWoodSeed + 25.0));
  float lateWidth = 0.065 + annual * 0.21;
  float late = smoothstep(0.94 - lateWidth, 0.97 - lateWidth, phase)
             * (1.0 - smoothstep(0.965, 1.0, phase));
  float ringPx = fwidth(growth);
  late = mix(late, lateWidth * 0.65, smoothstep(0.16, 0.72, ringPx));
  float early = pow(clamp(phase, 0.0, 1.0), 1.6);
  early = mix(early, 0.38, smoothstep(0.18, 0.72, ringPx));

  float fiberX = across + pithDrift * 0.25 + knotFlow * kp.x * 0.38;
  vec2 vesselP = mix(vec2(fiberX * 96.0, along * 7.5), cross2 * 88.0, endgrain);
  vec3 vessels = procTimberField(vesselP + seed);
  float vesselPx = max(length(dFdx(vesselP)), length(dFdy(vesselP)));
  float pores = smoothstep(0.59, 0.75, vessels.r) * smoothstep(0.40, 0.65, vessels.b);
  pores *= 1.0 - smoothstep(0.22, 0.90, vesselPx);
  vec2 fibreP = vec2(fiberX * 230.0, along * 2.4) + seed;
  float fibres = (procTimberN(fibreP) - 0.5) * (1.0 - endgrain * 0.75);
  float fibrePx = max(length(dFdx(fibreP)), length(dFdy(fibreP)));
  fibres *= 1.0 - smoothstep(0.18, 0.85, fibrePx);
  vec2 rayP = vec2(across * 13.0, along * 115.0) + seed + 31.0;
  vec3 rayField = procTimberField(rayP);
  float rays = smoothstep(0.64, 0.78, rayField.r) * smoothstep(0.42, 0.66, rayField.b) * uRays;
  float rayPx = max(length(dFdx(rayP)), length(dFdy(rayP)));
  rays *= 1.0 - smoothstep(0.15, 0.65, rayPx);
  float checks = smoothstep(0.70, 0.82, curl.b) * uChecks;
  checks *= smoothstep(0.46, 0.66, vessels.b) * (1.0 - endgrain * 0.5);
  checks *= 1.0 - smoothstep(0.16, 0.65, vesselPx);

  float tone = 0.075 + late * 0.40 + early * 0.070 + pores * 0.25 - fibres * 0.16
             + (broad.g - 0.5) * 0.23 + knotCore * 0.44 + knotFlow * 0.075;
  ProcWood w;
  w.col = mix(uPale, uDark, clamp(tone, 0.035, 0.83));
  w.col *= 0.93 + annual * 0.095 + (curl.b - 0.5) * 0.045;
  w.col = mix(w.col, uDark * 0.68, checks * 0.33);
  w.col = mix(w.col, uPale * 1.035, rays * 0.26);
  w.col *= 1.0 - endgrain * (0.045 + pores * 0.10);
  w.rough = 0.91 + late * 0.13 + pores * 0.19 + (broad.b - 0.5) * 0.20
          - rays * 0.075 + knotCore * 0.10 + endgrain * 0.14;
  float ringRelief = 1.0 - smoothstep(0.07, 0.24, ringPx);
  float poreRelief = 1.0 - smoothstep(0.05, 0.18, vesselPx);
  float tool = (procTimberN(vec2(along * 17.0, across * 0.4) + seed) - 0.5) * uTool;
  w.h = late * 0.20 * ringRelief - pores * 0.42 * poreRelief + fibres * 0.09
      + rays * 0.06 + tool * 0.045 - checks * 0.20;
  return w;
}
`;

export function createProceduralWood(
  opts: ProceduralWoodOptions = {},
): THREE.MeshPhysicalMaterial {
  const speciesId = opts.species ?? "keyaki";
  const species = WOOD_SPECIES[speciesId];
  const finishId = opts.finish ?? "oil";
  const finish = WOOD_FINISHES[finishId];
  const baseRough = Math.max(0.43, opts.roughness ?? species.rough);
  const envMapIntensity = opts.envMapIntensity ?? 0.66;
  const serial = opts.seed ?? (++woodSerialCounter) * 7.113;

  const material = new THREE.MeshPhysicalMaterial({
    name: `procedural-wood-${speciesId}-${finishId}`,
    color: 0xffffff,
    roughness: baseRough,
    metalness: 0,
    clearcoat: finish.clearcoat,
    clearcoatRoughness: finish.clearcoatRoughness,
    ior: 1.43,
    specularIntensity: 0.72,
    envMapIntensity,
  });
  if (opts.envMap !== undefined) {
    material.envMap = opts.envMap;
  }

  const { texture: fieldTex, lease: fieldLease } = acquireProceduralNoiseFieldLease(
    opts.renderer,
    opts.noiseSize ?? 1024,
  );
  const fig = opts.figure ?? [0, 0, 0, 0];
  const lac = opts.lacquer ?? [0.5, 0.55, 0.15, 0.5];

  addMaterialHook(material, {
    id: "procedural-wood",
    key: `procedural-wood-${finishId}`,
    priority: 10,
    uniforms: {
      uWoodField: { value: fieldTex },
      uPale: { value: new THREE.Color(opts.pale ?? species.pale) },
      uDark: { value: new THREE.Color(opts.dark ?? species.dark) },
      uGrainScale: { value: Math.max(0.05, opts.grainScale ?? species.grain) },
      uAxis: { value: opts.axis ?? 1 },
      uRingFreq: { value: Math.max(0.5, opts.ringFreq ?? species.ringFreq) },
      uOffAxis: { value: opts.offAxis ?? species.offAxis },
      uBump: { value: Math.max(0, opts.bump ?? species.bump) * 0.02 },
      uRays: { value: Math.max(0, opts.rays ?? species.rays) },
      uChecks: { value: Math.max(0, opts.checks ?? species.checks) },
      uTool: { value: Math.max(0, opts.tool ?? species.tool) },
      uWoodSeed: { value: serial },
      uWoodFinish: { value: finish.mode },
      uFig: { value: new THREE.Vector4(fig[0], fig[1], fig[2], fig[3]) },
      uLac: { value: new THREE.Vector4(lac[0], lac[1], lac[2], lac[3]) },
    },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nuniform vec4 uFig;\nvarying vec3 vWoodOP;\nvarying vec3 vWoodNormal;",
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
vWoodOP = position + vec3(0.0, uFig.z + position.x * uFig.x, uFig.w + position.x * uFig.y);
vWoodNormal = normal;`,
        );

      let frag = shader.fragmentShader;
      const neededChunks = [GLSL_CHUNKS.pcgHash, GLSL_CHUNKS.mikkelsenBump].filter(
        (c, i) => !frag.includes(i === 0 ? "FS_CHUNK_PCG_HASH" : "FS_CHUNK_MIKKELSEN_BUMP"),
      );
      frag = frag.replace(
        "#include <common>",
        `#include <common>
${neededChunks.join("\n")}
varying vec3 vWoodOP;
varying vec3 vWoodNormal;
uniform sampler2D uWoodField;
uniform vec3 uPale;
uniform vec3 uDark;
uniform float uGrainScale;
uniform float uAxis;
uniform float uRingFreq;
uniform float uOffAxis;
uniform float uBump;
uniform float uRays;
uniform float uChecks;
uniform float uTool;
uniform float uWoodSeed;
uniform float uWoodFinish;
uniform vec4 uLac;
${PROCEDURAL_NOISE_GLSL}
${WOOD_GLSL}`,
      );
      frag = frag.replace(
        "#include <map_fragment>",
        `#include <map_fragment>
ProcWood procW = procWoodSample(vWoodOP);
diffuseColor.rgb *= procW.col;
if (uWoodFinish > 0.5 && uWoodFinish < 1.5) {
  diffuseColor.rgb = pow(max(diffuseColor.rgb, vec3(0.0)), vec3(1.16));
  procW.rough *= 0.88;
} else if (uWoodFinish > 2.5) {
  vec3 an = abs(normalize(vWoodNormal));
  vec3 ga = uAxis < 0.5 ? vec3(1.0, 0.0, 0.0) : (uAxis < 1.5 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0));
  float eg = pow(dot(an, ga), 6.0);
  float arris = smoothstep(0.03, 0.17, 1.0 - max(an.x, max(an.y, an.z)));
  float rub = arris * smoothstep(-0.12, 0.30, procGnoise(vWoodOP.xy * 31.0 + vWoodOP.zx * 17.0) - 0.5);
  vec3 lc = diffuseColor.rgb;
  float lumaRatio = dot(lc, vec3(0.3, 0.55, 0.15)) / max(dot(uPale, vec3(0.3, 0.55, 0.15)), 1e-4);
  lc *= pow(clamp(lumaRatio, 0.03, 1.2), uLac.x) * (1.0 - eg * uLac.y);
  lc *= mix(vec3(1.0), vec3(1.0, 0.88, 0.76), uLac.z);
  diffuseColor.rgb = mix(lc, uPale * 0.95, rub * uLac.w);
  procW.rough = mix(procW.rough, 1.35, rub * 0.6);
}`,
      );
      frag = frag.replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughness * procW.rough, 0.35, 1.0);`,
      );
      frag = frag.replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
normal = fsMikkelsenPerturbNormal(-vViewPosition, normal, procW.h, uBump, faceDirection);`,
      );
      frag = frag.replace(
        "#include <lights_physical_fragment>",
        `#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
material.clearcoatRoughness = clamp(material.clearcoatRoughness * (0.4 + 0.6 * pow(clamp(procW.rough, 0.0, 1.2), 3.0)), 0.04, 1.0);
#endif`,
      );
      shader.fragmentShader = frag;
    },
  });

  return bindOwnedClonesDispose(material, [], fieldLease);
}

const METAL_F0: Readonly<Record<ProceduralMetalAlloy, readonly [number, number, number]>> = {
  steel: [0.56, 0.57, 0.58],
  brass: [0.89, 0.72, 0.36],
  gold: [1.0, 0.71, 0.29],
  copper: [0.95, 0.64, 0.54],
};

const METAL_PATINA: Readonly<Record<ProceduralMetalAlloy, readonly [number, number, number]>> = {
  steel: [0.16, 0.055, 0.02],
  brass: [0.09, 0.055, 0.02],
  gold: [0.13, 0.085, 0.03],
  copper: [0.1, 0.34, 0.27],
};

const METAL_FINISH_DEFAULTS: Readonly<
  Record<ProceduralMetalFinish, { rough: number; env: number; mode: number }>
> = {
  polished: { rough: 0.09, env: 1.0, mode: 0 },
  brushed: { rough: 0.26, env: 0.72, mode: 1 },
  aged: { rough: 0.36, env: 0.85, mode: 2 },
};

export function createProceduralMetal(
  opts: ProceduralMetalOptions = {},
): THREE.MeshPhysicalMaterial {
  const alloy = opts.alloy ?? "steel";
  const finishId = opts.finish ?? "brushed";
  const f = METAL_FINISH_DEFAULTS[finishId];
  const roughness = Math.max(0.04, opts.roughness ?? f.rough);
  const floor = Math.max(0.03, Math.min(0.85, opts.roughnessFloor ?? 0.05));
  const anisotropy = Math.max(0.0001, Math.min(1, opts.anisotropy ?? (finishId === "brushed" ? 0.85 : 0.0001)));
  const envMapIntensity = opts.envMapIntensity ?? f.env;
  const edgeWear = opts.edgeWear !== false ? 1 : 0;

  const baseColor = new THREE.Color();
  if (opts.color !== undefined) baseColor.set(opts.color);
  else {
    const f0 = METAL_F0[alloy];
    baseColor.setRGB(f0[0], f0[1], f0[2], THREE.LinearSRGBColorSpace);
  }
  const patColor = new THREE.Color();
  if (opts.patinaColor !== undefined) patColor.set(opts.patinaColor);
  else {
    const pat = METAL_PATINA[alloy];
    patColor.setRGB(pat[0], pat[1], pat[2], THREE.LinearSRGBColorSpace);
  }

  const material = new THREE.MeshPhysicalMaterial({
    name: `procedural-metal-${alloy}-${finishId}`,
    color: baseColor,
    roughness,
    metalness: 1.0,
    anisotropy,
    anisotropyRotation: opts.anisotropyRotation ?? 0,
    envMapIntensity,
  });
  if (opts.envMap !== undefined) {
    material.envMap = opts.envMap;
  }

  addMaterialHook(material, {
    id: "procedural-metal",
    key: `procedural-metal-${finishId}`,
    priority: 10,
    uniforms: {
      uMetalFinish: { value: f.mode },
      uMetalFloor: { value: floor },
      uMetalEdgeWear: { value: edgeWear },
      uMetalPatina: { value: patColor },
    },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vStP;\nvarying vec3 vStN;")
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvStP = position;\nvStN = normal;",
        );

      let frag = shader.fragmentShader;
      const neededChunks = [GLSL_CHUNKS.pcgHash, GLSL_CHUNKS.mikkelsenBump].filter(
        (c, i) => !frag.includes(i === 0 ? "FS_CHUNK_PCG_HASH" : "FS_CHUNK_MIKKELSEN_BUMP"),
      );
      frag = frag.replace(
        "#include <common>",
        `#include <common>
${neededChunks.join("\n")}
varying vec3 vStP;
varying vec3 vStN;
uniform float uMetalFinish;
uniform float uMetalFloor;
uniform float uMetalEdgeWear;
uniform vec3 uMetalPatina;
${PROCEDURAL_NOISE_GLSL}`,
      );
      frag = frag.replace(
        "#include <color_fragment>",
        `#include <color_fragment>
vec2 sp = vStP.xy + vStP.z * vec2(0.31, 0.17);
float spw = max(length(dFdx(sp)), length(dFdy(sp)));
float forge = mix(procGnoise(sp * 24.0), 0.5, smoothstep(0.18, 0.60, spw * 24.0));
float polish = mix(procGnoise(vec2(sp.x * 420.0, sp.y * 4.0)), 0.5, smoothstep(0.15, 0.55, spw * 420.0));
float lamination = smoothstep(0.38, 0.63, procGnoise(sp * vec2(3.0, 12.0)));
diffuseColor.rgb *= (0.96 + forge * 0.06) * (0.97 + lamination * 0.03);
float stRough = clamp(roughness + (forge - 0.5) * 0.075 + (polish - 0.5) * 0.13 + (1.0 - lamination) * 0.035, uMetalFloor, max(0.86, uMetalFloor));
float dev = stRough - roughness;
float fw = max(length(dFdx(vStP)), length(dFdy(vStP)));
float edgeK = uMetalEdgeWear * smoothstep(0.03, 0.30, 1.0 - max(max(abs(vStN.x), abs(vStN.y)), abs(vStN.z)));
float smear = smoothstep(0.52, 0.78, procFbm(vStP.xy * vec2(11.0, 9.0) + vStP.z * 7.0 + 3.0, 3));
vec2 s1 = vec2(vStP.x * 0.83 + vStP.y * 0.56, vStP.z * 0.9 - vStP.y * 0.4 + vStP.x * 0.2);
vec2 s2 = vec2(vStP.x * 0.30 - vStP.y * 0.95, vStP.z * 0.8 + vStP.x * 0.6);
float sc1 = smoothstep(0.80, 0.93, procGnoise(vec2(s1.x * 640.0, s1.y * 7.0)));
float sc2 = smoothstep(0.82, 0.94, procGnoise(vec2(s2.x * 900.0, s2.y * 11.0)));
float scr = max(sc1, sc2) * (1.0 - smoothstep(0.2, 0.8, fw * 640.0));
float mg = mix(0.5, procGnoise(vec2((vStP.y + vStP.z * 0.7) * 2600.0, vStP.x * 160.0)), 1.0 - smoothstep(0.15, 0.7, fw * 2600.0));
float agedPat = 0.0;
float agedH = 0.0;
if (uMetalFinish > 1.5) {
  float patBig = smoothstep(0.38, 0.66, procFbm(vStP.xy * vec2(4.0, 3.5) + vStP.zy * 2.0 + 1.3, 3));
  float patFine = smoothstep(0.52, 0.70, procFbm(vStP.xy * vec2(70.0, 55.0) + vStP.zy * 30.0 + 7.1, 5));
  float patDust = mix(1.0, smoothstep(0.30, 0.72, procGnoise(vStP.zy * vec2(900.0, 700.0) + vStP.x * 300.0)), 1.0 - smoothstep(0.2, 0.8, fw * 900.0));
  float pat = patBig * patFine * patDust;
  float pit = procFbm(vStP.zy * vec2(120.0, 90.0) + vStP.x * 60.0, 3);
  pat = clamp(pat * (1.0 - edgeK * 0.92) * 1.15 + smear * 0.06 * (1.0 - edgeK), 0.0, 1.0);
  diffuseColor.rgb *= mix(1.0, 0.66, pat * 0.6);
  diffuseColor.rgb = mix(diffuseColor.rgb, uMetalPatina * (0.75 + pit * 0.5), pat * 0.85);
  agedPat = pat;
  agedH = (pit - 0.5) * 0.00006 * pat + (procFbm(vStP.zy * vec2(380.0, 300.0), 2) - 0.5) * 0.000012;
}`,
      );
      frag = frag.replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
if (uMetalFinish < 0.5) {
  float mMin = max(uMetalFloor, 0.045);
  roughnessFactor = clamp(roughness + dev * 0.30 + smear * 0.11 + scr * 0.24 + (mg - 0.5) * 0.05, mMin, max(0.60, mMin));
} else if (uMetalFinish < 1.5) {
  float bw = 1.0 - smoothstep(0.2, 0.8, fw * 520.0);
  float st1 = mix(0.5, procGnoise(vec2((vStP.y + vStP.z) * 520.0, vStP.x * 5.0)), bw);
  float st2 = mix(0.5, procGnoise(vec2((vStP.y * 0.7 - vStP.z) * 1500.0, vStP.x * 9.0 + 4.0)), 1.0 - smoothstep(0.2, 0.8, fw * 1500.0));
  float mMin = max(uMetalFloor, 0.10);
  roughnessFactor = clamp(roughness + dev * 0.30 + (st1 - 0.5) * 0.18 + (st2 - 0.5) * 0.10 + smear * 0.07 + scr * 0.16 + (mg - 0.5) * 0.10 - edgeK * 0.08, mMin, max(0.75, mMin));
} else {
  float mMin = max(uMetalFloor, 0.10);
  roughnessFactor = clamp(roughness + dev * 1.30 + agedPat * 0.42 + smear * 0.08 + scr * 0.22 + (mg - 0.5) * 0.14 - edgeK * 0.26, mMin, max(0.95, mMin));
}`,
      );
      frag = frag.replace(
        "#include <metalnessmap_fragment>",
        `#include <metalnessmap_fragment>
metalnessFactor = 1.0 - agedPat * 0.72;`,
      );
      frag = frag.replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
if (uMetalFinish > 1.5) {
  normal = fsMikkelsenPerturbNormal(-vViewPosition, normal, agedH, 0.9, faceDirection);
}`,
      );
      shader.fragmentShader = frag;
    },
  });

  return material;
}

interface ClothPresetSpec {
  weave: ProceduralClothWeave;
  nt: number;
  pitch: number;
  twist: number;
  slub: number;
  slopeStrength: number;
  dye0: number;
  dye1: number;
  shot: number;
  dvar: number;
  wearK: number;
  wearCol: number;
  rough: number;
  sheen: number;
  sheenR: number;
  sheenC: number;
  aniso: number;
  trans: number;
  crease: number;
}

const CLOTH_PRESETS: Readonly<Record<ProceduralClothPreset, ClothPresetSpec>> = {
  linen: {
    weave: "plain",
    nt: 32,
    pitch: 0.0016,
    twist: 0.1,
    slub: 0.55,
    slopeStrength: 2.6,
    dye0: 0x9c8f78,
    dye1: 0x8c7f68,
    shot: 0.0,
    dvar: 0.55,
    wearK: 0.55,
    wearCol: 0xcbbfa6,
    rough: 0.9,
    sheen: 0.55,
    sheenR: 0.55,
    sheenC: 0xcfc2a8,
    aniso: 0.0001,
    trans: 0.6,
    crease: 0.9,
  },
  silk: {
    weave: "satin",
    nt: 40,
    pitch: 0.0007,
    twist: 0.0,
    slub: 0.06,
    slopeStrength: 1.5,
    dye0: 0x5f0f1c,
    dye1: 0xb87a2c,
    shot: 1.0,
    dvar: 0.25,
    wearK: 0.0,
    wearCol: 0xd8b4a0,
    rough: 0.36,
    sheen: 0.5,
    sheenR: 0.28,
    sheenC: 0xffb59a,
    aniso: 0.85,
    trans: 1.05,
    crease: 0.18,
  },
  wool: {
    weave: "twill",
    nt: 24,
    pitch: 0.0026,
    twist: 0.14,
    slub: 0.7,
    slopeStrength: 2.9,
    dye0: 0x2e4068,
    dye1: 0x394b76,
    shot: 0.0,
    dvar: 0.45,
    wearK: 0.5,
    wearCol: 0x7d8bab,
    rough: 0.96,
    sheen: 1.0,
    sheenR: 0.82,
    sheenC: 0x7f93c2,
    aniso: 0.0001,
    trans: 0.06,
    crease: 1.0,
  },
};

function bakeWeaveTextures(params: {
  weave: ProceduralClothWeave;
  nt: number;
  pitch: number;
  twist: number;
  slub: number;
  slopeStrength: number;
  size: number;
  seed: number;
}): CacheLease<ClothTexPair> {
  const nw = Math.max(64, Math.min(1024, Math.round(params.size)));
  const nt = Math.max(4, Math.round(params.nt));
  const key = `${params.weave}:${nt}:${params.pitch}:${params.twist}:${params.slub}:${params.slopeStrength}:${nw}:${params.seed}`;
  return CLOTH_TEX_CACHE.acquire(key, () => {
    const r = mulberry32(params.seed);
    const px = nw / nt;
    const over = (a: number, b: number) => {
      const aa = ((a % nt) + nt) % nt;
      const bb = ((b % nt) + nt) % nt;
      if (params.weave === "plain") return ((aa + bb) & 1) === 0 ? 1 : 0;
      if (params.weave === "twill") return (aa + bb) % 3 < 2 ? 1 : 0;
      return (2 * aa + bb) % 5 === 0 ? 0 : 1;
    };
    const th: Array<{ w: number; t: number; s: number; a: number }> = [];
    for (let i = 0; i < 2 * nt; i++) {
      th.push({ w: 0.8 + 0.17 * r(), t: r(), s: r(), a: r() * 0.34 * params.slub });
    }
    const slubFn = (T: { s: number; a: number }, u: number) => {
      const d = ((u - T.s + 1.5) % 1) - 0.5;
      return 1 + T.a * Math.exp((-d * d) / 0.0081);
    };
    const H = new Float32Array(nw * nw);
    const N8 = new Uint8Array(nw * nw * 4);
    const I8 = new Uint8Array(nw * nw * 4);

    for (let y = 0; y < nw; y++) {
      for (let x = 0; x < nw; x++) {
        const a = (x + 0.5) / px;
        const b = (y + 0.5) / px;
        const A = Math.floor(a);
        const B = Math.floor(b);
        const fa = a - A - 0.5;
        const fb = b - B - 0.5;
        const TA = th[((A % nt) + nt) % nt]!;
        const TB = th[nt + (((B % nt) + nt) % nt)]!;
        const ca = fa / (0.5 * Math.min(0.98, TA.w * slubFn(TA, b / nt)));
        const cb = fb / (0.5 * Math.min(0.98, TB.w * slubFn(TB, a / nt)));
        const o0 = over(A, B);
        const ow = o0 + (over(A, fb < 0 ? B - 1 : B + 1) - o0) * 0.5 * smoothCubic(0.05, 0.5, Math.abs(fb));
        const wf = 1 - o0;
        const of = wf + (1 - over(fa < 0 ? A - 1 : A + 1, B) - wf) * 0.5 * smoothCubic(0.05, 0.5, Math.abs(fa));
        let hw = Math.sqrt(Math.max(0, 1 - ca * ca)) * (0.3 + 0.7 * ow);
        let hf = Math.sqrt(Math.max(0, 1 - cb * cb)) * (0.3 + 0.7 * of);
        if (params.twist) {
          hw += params.twist * 0.22 * Math.sin(6.2832 * (b * 5 + fa * 1.3)) * Math.sqrt(Math.max(0, 1 - ca * ca));
          hf += params.twist * 0.22 * Math.sin(6.2832 * (a * 5 + fb * 1.3)) * Math.sqrt(Math.max(0, 1 - cb * cb));
        }
        const idx = y * nw + x;
        const top = hw >= hf;
        H[idx] = Math.max(hw, hf);
        I8[idx * 4] = Math.round(Math.min(1, H[idx]!) * 255);
        I8[idx * 4 + 1] = Math.round((top ? TA.t : TB.t) * 255);
        I8[idx * 4 + 2] = top ? 0 : 255;
        I8[idx * 4 + 3] = 255;
      }
    }

    for (let y = 0; y < nw; y++) {
      for (let x = 0; x < nw; x++) {
        const idx = y * nw + x;
        const gx = (H[y * nw + ((x + 1) % nw)]! - H[y * nw + ((x + nw - 1) % nw)]!) * 0.5 * params.slopeStrength;
        const gy = (H[((y + 1) % nw) * nw + x]! - H[((y + nw - 1) % nw) * nw + x]!) * 0.5 * params.slopeStrength;
        const len = Math.hypot(gx, gy, 1);
        N8[idx * 4] = Math.round(((-gx / len) * 0.5 + 0.5) * 255);
        N8[idx * 4 + 1] = Math.round(((-gy / len) * 0.5 + 0.5) * 255);
        N8[idx * 4 + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
        N8[idx * 4 + 3] = 255;
      }
    }

    const rep = 1 / Math.max(nt * params.pitch, 1e-4);
    const makeTex = (d: Uint8Array) => {
      const t = new THREE.DataTexture(d, nw, nw, THREE.RGBAFormat);
      t.colorSpace = THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.anisotropy = 8;
      t.repeat.set(rep, rep);
      t.userData = { ...t.userData, shared: true };
      t.needsUpdate = true;
      return t;
    };
    return { normal: makeTex(N8), info: makeTex(I8) };
  });
}

export function createProceduralCloth(
  opts: ProceduralClothOptions = {},
): THREE.MeshPhysicalMaterial {
  const presetId = opts.preset ?? "linen";
  const spec = CLOTH_PRESETS[presetId];
  const weave = opts.weave ?? spec.weave;
  const pitch = Math.max(0.0002, opts.threadPitch ?? spec.pitch);
  const nt = Math.max(4, Math.round(opts.threadsPerTile ?? spec.nt));
  const bakedLease = bakeWeaveTextures({
    weave,
    nt,
    pitch,
    twist: spec.twist,
    slub: spec.slub,
    slopeStrength: spec.slopeStrength,
    size: opts.textureSize ?? 512,
    seed: opts.seed ?? 17,
  });
  const baked = bakedLease.value;

  const sheen = Math.max(0.0001, Math.min(1, opts.sheen ?? spec.sheen));
  const anisotropy = Math.max(0.0001, Math.min(1, opts.anisotropy ?? spec.aniso));
  const material = new THREE.MeshPhysicalMaterial({
    name: `procedural-cloth-${presetId}-${weave}`,
    color: 0xffffff,
    normalMap: baked.normal,
    normalScale: new THREE.Vector2(1, 1),
    roughness: THREE.MathUtils.clamp(opts.roughness ?? spec.rough, 0.05, 1),
    metalness: 0,
    sheen,
    sheenRoughness: THREE.MathUtils.clamp(opts.sheenRoughness ?? spec.sheenR, 0.05, 1),
    sheenColor: new THREE.Color(opts.sheenColor ?? spec.sheenC),
    anisotropy,
    side: THREE.DoubleSide,
    envMapIntensity: opts.envMapIntensity ?? 0.75,
  });
  if (opts.envMap !== undefined) {
    material.envMap = opts.envMap;
  }

  addMaterialHook(material, {
    id: "procedural-cloth",
    key: `procedural-cloth-${presetId}-${weave}`,
    priority: 10,
    uniforms: {
      uWeaveInfo: { value: baked.info },
      uDye0: { value: new THREE.Color(opts.color ?? spec.dye0) },
      uDye1: { value: new THREE.Color(opts.secondaryColor ?? spec.dye1) },
      uWearCol: { value: new THREE.Color(opts.wearColor ?? spec.wearCol) },
      uShot: { value: THREE.MathUtils.clamp(opts.shot ?? spec.shot, 0, 1) },
      uVar: { value: THREE.MathUtils.clamp(opts.dyeVariation ?? spec.dvar, 0, 1) },
      uWearK: { value: THREE.MathUtils.clamp(opts.wearStrength ?? spec.wearK, 0, 1) },
      uCrease: { value: Math.max(0, opts.crease ?? spec.crease) },
      uTrans: { value: Math.max(0, opts.translucency ?? spec.trans) },
      uPitch: { value: pitch },
      uBackDir: { value: new THREE.Vector3(0.55, 0.3, -0.78).normalize() },
      uBackCol: { value: new THREE.Color(1, 0.72, 0.4) },
    },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vClothUv;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvClothUv = uv;");

      let frag = shader.fragmentShader;
      const neededChunks = [GLSL_CHUNKS.pcgHash, GLSL_CHUNKS.mikkelsenBump].filter(
        (c, i) => !frag.includes(i === 0 ? "FS_CHUNK_PCG_HASH" : "FS_CHUNK_MIKKELSEN_BUMP"),
      );
      frag = frag.replace(
        "#include <common>",
        `#include <common>
${neededChunks.join("\n")}
varying vec2 vClothUv;
uniform sampler2D uWeaveInfo;
uniform vec3 uDye0;
uniform vec3 uDye1;
uniform vec3 uWearCol;
uniform vec3 uBackDir;
uniform vec3 uBackCol;
uniform float uShot;
uniform float uVar;
uniform float uWearK;
uniform float uCrease;
uniform float uTrans;
uniform float uPitch;
${PROCEDURAL_NOISE_GLSL}`,
      );
      frag = frag.replace(
        "#include <color_fragment>",
        `#include <color_fragment>
vec4 wv = texture2D(uWeaveInfo, vNormalMapUv);
float wvPx = max(length(dFdx(vNormalMapUv)), length(dFdy(vNormalMapUv)));
float wvFade = 1.0 - smoothstep(0.18, 0.75, wvPx * 32.0);
float blot = procFbm(vClothUv * vec2(2.3, 1.9) + 1.7, 3);
float strk = procGnoise(vec2(vClothUv.x / max(uPitch, 1e-4) * 0.5, vClothUv.y * 1.4));
vec3 dye = mix(uDye0, uDye1, wv.b * uShot);
dye *= 1.0 + uVar * ((blot - 0.5) * 0.62 + (strk - 0.5) * 0.22);
float tone = mix(0.86, 1.14, mix(0.5, wv.g, wvFade));
float cav = mix(0.5, 1.0, smoothstep(0.05, 0.85, mix(0.7, wv.r, wvFade)));
float wear = clamp((procFbm(vClothUv * 5.0 + 3.1, 3) - 0.25) * 0.5 * (0.25 + wv.r), 0.0, 1.0) * uWearK;
dye = mix(dye, uWearCol, wear * wv.r);
diffuseColor.rgb *= dye * tone * cav;`,
      );
      frag = frag.replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor * mix(1.04, 0.90, mix(0.5, wv.r, wvFade)), 0.05, 1.0);`,
      );
      frag = frag.replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
float hC = procFbm(vec2(vClothUv.x * 7.0, vClothUv.y * 2.6) + 11.0, 3) * 0.8 + procGnoise(vec2(vClothUv.x * 16.5, vClothUv.y * 4.5)) * 0.2;
float hCPx = length(fwidth(vClothUv * vec2(16.5, 4.5)));
float creaseFade = 1.0 - smoothstep(0.18, 0.72, hCPx);
normal = fsMikkelsenPerturbNormal(-vViewPosition, normal, hC * creaseFade, uCrease * 0.016, faceDirection);`,
      );
      frag = frag.replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
vec3 clothBackL = normalize((viewMatrix * vec4(uBackDir, 0.0)).xyz);
float clothTr = max(0.0, -dot(normal, clothBackL));
float clothGap = mix(1.0, 0.42, smoothstep(0.25, 0.9, wv.r));
float clothThin = 0.72 + 0.56 * procFbm(vClothUv * vec2(3.1, 2.4) + 5.0, 3);
totalEmissiveRadiance += uTrans * uBackCol * (dye * vec3(1.7, 1.2, 0.85)) * pow(clothTr, 1.15) * clothGap * clothThin * 0.25;`,
      );
      shader.fragmentShader = frag;
    },
  });

  return bindOwnedClonesDispose(material, [], bakedLease);
}

interface PaperStockSpec {
  tint: number;
  fa: readonly [number, number];
  fb: readonly [number, number];
  fibreRelief: number;
  bumpHeight: number;
  tooth: number;
  toothAmp: number;
  laid: readonly [number, number, number];
  rough: number;
  sheen: number;
  trans: number;
}

const PAPER_STOCKS: Readonly<Record<ProceduralPaperStock, PaperStockSpec>> = {
  washi: {
    tint: 0xf0e8d2,
    fa: [1.9, 54],
    fb: [44, 2.3],
    fibreRelief: 0.55,
    bumpHeight: 0.0017,
    tooth: 230,
    toothAmp: 0.09,
    laid: [110, 0.28, 0.0],
    rough: 0.93,
    sheen: 0.4,
    trans: 1.0,
  },
  cotton: {
    tint: 0xf0eee6,
    fa: [15, 17],
    fb: [16, 14],
    fibreRelief: 0.32,
    bumpHeight: 0.0024,
    tooth: 430,
    toothAmp: 0.17,
    laid: [150, 0.55, 0.5],
    rough: 0.9,
    sheen: 0.25,
    trans: 0.42,
  },
  kraft: {
    tint: 0xa88f70,
    fa: [7, 26],
    fb: [26, 7],
    fibreRelief: 0.8,
    bumpHeight: 0.0034,
    tooth: 300,
    toothAmp: 0.2,
    laid: [0, 0, 0],
    rough: 0.96,
    sheen: 0.1,
    trans: 0.16,
  },
};

function bakePaperFiberTexture(
  stockId: ProceduralPaperStock,
  size = 256,
  seed = 41,
): CacheLease<THREE.DataTexture> {
  const dim = Math.max(64, Math.min(1024, Math.round(size)));
  const key = `${stockId}:${dim}:${seed}`;
  return PAPER_TEX_CACHE.acquire(key, () => {
    const spec = PAPER_STOCKS[stockId];
    const formA = samplePeriodicField(dim, 4, 4, 4, seed);
    const formB = samplePeriodicField(dim, 12, 12, 12, seed + 13);
    const fibA = samplePeriodicField(dim, spec.fa[0], spec.fa[1], 16, seed + 29);
    const fibB = samplePeriodicField(dim, spec.fb[0], spec.fb[1], 16, seed + 47);
    const toothA = samplePeriodicField(dim, 32, 32, 32, seed + 71);
    const toothB = samplePeriodicField(dim, 64, 64, 64, seed + 89);
    const speckF = samplePeriodicField(dim, 48, 48, 48, seed + 109);
    const data = new Uint8Array(dim * dim * 4);

    for (let y = 0; y < dim; y++) {
      const v = y / dim;
      const laid =
        spec.laid[0] > 0
          ? smoothCubic(0.35, 1, 0.5 + 0.5 * Math.sin(6.2832 * (v * (spec.laid[0] * 0.25))))
          : 0.5;
      for (let x = 0; x < dim; x++) {
        const i = y * dim + x;
        const form = formA[i]! * 0.62 + formB[i]! * 0.38;
        const fa = 1 - Math.abs(fibA[i]! * 2 - 1);
        const fb = 1 - Math.abs(fibB[i]! * 2 - 1);
        const fibre = Math.max(smoothCubic(0.72, 0.96, fa), smoothCubic(0.72, 0.96, fb));
        const tooth = toothA[i]! * 0.65 + toothB[i]! * 0.35;
        const speck = speckF[i]! > 0.88 ? 1 : 0;
        const h = Math.min(
          1,
          Math.max(
            0,
            0.5 +
              (form - 0.5) * 0.14 +
              fibre * spec.fibreRelief * 0.34 +
              (tooth - 0.5) * spec.toothAmp -
              speck * 0.2 +
              (laid - 0.5) * spec.laid[1] * 0.16,
          ),
        );
        const idx = i * 4;
        data[idx] = Math.round(h * 255);
        data[idx + 1] = Math.round(Math.min(1, Math.max(0, form + (0.5 - laid) * spec.laid[1] * 0.12)) * 255);
        data[idx + 2] = Math.round(Math.min(1, fibre) * 255);
        data[idx + 3] = Math.round(speck * 255);
      }
    }
    const tex = new THREE.DataTexture(data, dim, dim, THREE.RGBAFormat);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 8;
    tex.userData = { ...tex.userData, shared: true };
    tex.needsUpdate = true;
    return tex;
  });
}

export function createProceduralPaper(
  opts: ProceduralPaperOptions = {},
): THREE.MeshPhysicalMaterial {
  const stockId = opts.stock ?? "washi";
  const spec = PAPER_STOCKS[stockId];
  const fiberLease = bakePaperFiberTexture(stockId, opts.textureSize ?? 256, opts.seed ?? 41);
  const fiberTex = fiberLease.value;

  const sheen = Math.max(0.0001, Math.min(1, opts.sheen ?? spec.sheen));
  const material = new THREE.MeshPhysicalMaterial({
    name: `procedural-paper-${stockId}`,
    color: 0xffffff,
    roughness: THREE.MathUtils.clamp(opts.roughness ?? spec.rough, 0.3, 1),
    metalness: 0,
    ior: 1.45,
    specularIntensity: 0.4,
    sheen,
    sheenRoughness: THREE.MathUtils.clamp(opts.sheenRoughness ?? 0.55, 0.05, 1),
    sheenColor: new THREE.Color(0xfff3dc),
    anisotropy: 0.0001,
    side: THREE.DoubleSide,
    envMapIntensity: opts.envMapIntensity ?? 0.65,
  });
  if (opts.envMap !== undefined) {
    material.envMap = opts.envMap;
  }

  addMaterialHook(material, {
    id: "procedural-paper",
    key: `procedural-paper-${stockId}`,
    priority: 10,
    uniforms: {
      uPaperField: { value: fiberTex },
      uPaperTint: { value: new THREE.Color(opts.color ?? spec.tint) },
      uPaperEdgeTone: { value: new THREE.Color(opts.edgeTone ?? 0xf0e4ce) },
      uPaperHeight: { value: Math.max(0, opts.bumpHeight ?? spec.bumpHeight) },
      uPaperAge: { value: THREE.MathUtils.clamp(opts.age ?? 0.25, 0, 1) },
      uPaperTrans: { value: Math.max(0, opts.translucency ?? spec.trans) },
    },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vPaperUv;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPaperUv = uv;");

      let frag = shader.fragmentShader;
      const neededChunks = [GLSL_CHUNKS.pcgHash, GLSL_CHUNKS.mikkelsenBump].filter(
        (c, i) => !frag.includes(i === 0 ? "FS_CHUNK_PCG_HASH" : "FS_CHUNK_MIKKELSEN_BUMP"),
      );
      frag = frag.replace(
        "#include <common>",
        `#include <common>
${neededChunks.join("\n")}
varying vec2 vPaperUv;
uniform sampler2D uPaperField;
uniform vec3 uPaperTint;
uniform vec3 uPaperEdgeTone;
uniform float uPaperHeight;
uniform float uPaperAge;
uniform float uPaperTrans;
${PROCEDURAL_NOISE_GLSL}`,
      );
      frag = frag.replace(
        "#include <color_fragment>",
        `#include <color_fragment>
vec4 pF = texture2D(uPaperField, vPaperUv);
float paperPx = max(length(dFdx(vPaperUv)), length(dFdy(vPaperUv)));
float paperDetailFade = 1.0 - smoothstep(0.12, 0.65, paperPx * 64.0);
float fox = smoothstep(0.78, 0.90, procFbm(vPaperUv * 13.0 + 3.0, 3)) * uPaperAge * 0.55;
float pd = 0.92 + (pF.g - 0.5) * 0.28 + pF.b * 0.10;
vec3 pAlb = uPaperTint * pd;
pAlb = mix(pAlb, vec3(0.30, 0.22, 0.14) * uPaperTint * 2.2, clamp(pF.a * 0.7 * paperDetailFade, 0.0, 0.8));
pAlb = mix(pAlb, pAlb * vec3(0.68, 0.50, 0.30), clamp(fox, 0.0, 1.0));
diffuseColor.rgb *= pAlb;`,
      );
      frag = frag.replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor + (0.5 - pF.x) * 0.28, 0.3, 1.0);`,
      );
      frag = frag.replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
normal = fsMikkelsenPerturbNormal(-vViewPosition, normal, pF.x * paperDetailFade, uPaperHeight, faceDirection);`,
      );
      frag = frag.replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
float pEdge = smoothstep(0.0, 0.24, min(min(vPaperUv.x, 1.0 - vPaperUv.x), min(vPaperUv.y, 1.0 - vPaperUv.y)));
float pTrans = max(0.0, 0.74 + (0.5 - pF.g) * 0.85 - pF.b * 0.22 - pF.a * 0.45) * uPaperTrans * (0.55 + 0.45 * pEdge);
totalEmissiveRadiance += uPaperEdgeTone * (pTrans * 0.08);`,
      );
      shader.fragmentShader = frag;
    },
  });

  return bindOwnedClonesDispose(material, [], fiberLease);
}

export function createMetalStudioCards(
  renderer: THREE.WebGLRenderer,
  opts: MetalStudioCardsOptions = {},
): MetalStudioCardsHandle {
  const studio = new THREE.Scene();
  studio.background = new THREE.Color(opts.background ?? 0x0b0d0f);
  if (opts.background === undefined) {
    studio.background.setRGB(0.045, 0.05, 0.06);
  }
  const winRad = opts.windowRadiance ?? [3.8, 3.55, 3.05];
  const meshes: THREE.Mesh[] = [];

  const addCard = (
    w: number,
    h: number,
    pos: readonly [number, number, number],
    rad: readonly [number, number, number],
  ) => {
    const geo = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(rad[0], rad[1], rad[2]),
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(0, 0, 0);
    studio.add(mesh);
    meshes.push(mesh);
  };

  const windowFrame = new THREE.Group();
  windowFrame.position.set(-5.0, 4.2, 4.8);
  windowFrame.lookAt(0, 0, 0);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 4; col++) {
      const geo = new THREE.PlaneGeometry(1.08, 1.2);
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(winRad[0], winRad[1], winRad[2]),
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const pane = new THREE.Mesh(geo, mat);
      pane.position.set((col - 1.5) * 1.3, (row - 1) * 1.47, 0);
      windowFrame.add(pane);
      meshes.push(pane);
    }
  }
  studio.add(windowFrame);

  addCard(3.0, 5.4, [6.0, 1.6, 2.0], [0.52, 0.68, 0.9]);
  addCard(2.0, 4.6, [2.5, 2.2, -5.5], [1.5, 1.22, 0.88]);
  addCard(7.5, 2.2, [0, 6.0, 0], [0.52, 0.55, 0.6]);
  addCard(9.0, 9.0, [0, -4.0, 0], [0.18, 0.12, 0.07]);

  const sigma = Math.max(0.001, opts.sigma ?? 0.006);
  const near = opts.near ?? 0.1;
  const far = opts.far ?? 40;
  const pmrem = new THREE.PMREMGenerator(renderer);
  let target: THREE.WebGLRenderTarget;
  try {
    target = pmrem.fromScene(studio, sigma, near, far);
  } finally {
    pmrem.dispose();
    for (const m of meshes) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }

  let disposed = false;
  return {
    texture: target.texture,
    target,
    dispose() {
      if (disposed) return;
      disposed = true;
      target.dispose();
    },
  };
}

export interface PeriodicNoise3DOptions {
  size?: number;
  octaves?: readonly [number, number, number, number];
  seed?: number;
}

function getPeriodicGradTable3D(period: number, seed: number): Float32Array {
  const p = Math.max(1, Math.round(period));
  const table = new Float32Array(p * p * p * 3);
  const rand = mulberry32(Math.round(seed * 257 + p * 31));
  for (let i = 0; i < p * p * p; i++) {
    const z = rand() * 2 - 1;
    const phi = rand() * Math.PI * 2;
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    table[i * 3] = r * Math.cos(phi);
    table[i * 3 + 1] = r * Math.sin(phi);
    table[i * 3 + 2] = z;
  }
  return table;
}

function writePeriodicOctave3D(
  out: Uint8Array,
  channelOffset: number,
  dim: number,
  period: number,
  seed: number,
): void {
  const p = Math.max(1, Math.round(period));
  const p2 = p * p;
  const table = getPeriodicGradTable3D(p, seed);
  const invDim = 1 / dim;
  for (let z = 0; z < dim; z++) {
    const fz = (z + 0.5) * invDim * p;
    const pz = Math.floor(fz);
    const wz = fz - pz;
    const uz = wz * wz * wz * (wz * (wz * 6 - 15) + 10);
    const mz0 = ((pz % p) + p) % p;
    const mz1 = (mz0 + 1) % p;
    for (let y = 0; y < dim; y++) {
      const fy = (y + 0.5) * invDim * p;
      const py = Math.floor(fy);
      const wy = fy - py;
      const uy = wy * wy * wy * (wy * (wy * 6 - 15) + 10);
      const my0 = ((py % p) + p) % p;
      const my1 = (my0 + 1) % p;
      const rowBase = (z * dim + y) * dim;
      for (let x = 0; x < dim; x++) {
        const fx = (x + 0.5) * invDim * p;
        const px = Math.floor(fx);
        const wx = fx - px;
        const ux = wx * wx * wx * (wx * (wx * 6 - 15) + 10);
        const mx0 = ((px % p) + p) % p;
        const mx1 = (mx0 + 1) % p;

        const i000 = (mz0 * p2 + my0 * p + mx0) * 3;
        const i100 = (mz0 * p2 + my0 * p + mx1) * 3;
        const i010 = (mz0 * p2 + my1 * p + mx0) * 3;
        const i110 = (mz0 * p2 + my1 * p + mx1) * 3;
        const i001 = (mz1 * p2 + my0 * p + mx0) * 3;
        const i101 = (mz1 * p2 + my0 * p + mx1) * 3;
        const i011 = (mz1 * p2 + my1 * p + mx0) * 3;
        const i111 = (mz1 * p2 + my1 * p + mx1) * 3;

        const n000 = table[i000]! * wx + table[i000 + 1]! * wy + table[i000 + 2]! * wz;
        const n100 = table[i100]! * (wx - 1) + table[i100 + 1]! * wy + table[i100 + 2]! * wz;
        const n010 = table[i010]! * wx + table[i010 + 1]! * (wy - 1) + table[i010 + 2]! * wz;
        const n110 = table[i110]! * (wx - 1) + table[i110 + 1]! * (wy - 1) + table[i110 + 2]! * wz;
        const n001 = table[i001]! * wx + table[i001 + 1]! * wy + table[i001 + 2]! * (wz - 1);
        const n101 = table[i101]! * (wx - 1) + table[i101 + 1]! * wy + table[i101 + 2]! * (wz - 1);
        const n011 = table[i011]! * wx + table[i011 + 1]! * (wy - 1) + table[i011 + 2]! * (wz - 1);
        const n111 = table[i111]! * (wx - 1) + table[i111 + 1]! * (wy - 1) + table[i111 + 2]! * (wz - 1);

        const m00 = n000 + (n100 - n000) * ux;
        const m10 = n010 + (n110 - n010) * ux;
        const m01 = n001 + (n101 - n001) * ux;
        const m11 = n011 + (n111 - n011) * ux;
        const m0 = m00 + (m10 - m00) * uy;
        const m1 = m01 + (m11 - m01) * uy;
        const v = (m0 + (m1 - m0) * uz) * 0.65 + 0.5;
        const clamped = v < 0 ? 0 : v > 1 ? 1 : v;
        out[(rowBase + x) * 4 + channelOffset] = Math.round(clamped * 255);
      }
    }
  }
}

export function createPeriodicNoise3D(opts: PeriodicNoise3DOptions = {}): THREE.Data3DTexture {
  const dim = THREE.MathUtils.clamp(Math.round(opts.size ?? 80), 16, 128);
  const octaves: readonly [number, number, number, number] = opts.octaves ?? [5, 9, 17, 31];
  const seed = Math.round(opts.seed ?? 17);
  const key = `${dim}:${octaves.join(",")}:${seed}`;
  return NOISE_3D_CACHE.getOrCreateIdle(key, () => {
    const data = new Uint8Array(dim * dim * dim * 4);
    writePeriodicOctave3D(data, 0, dim, octaves[0], seed + 11);
    writePeriodicOctave3D(data, 1, dim, octaves[1], seed + 37);
    writePeriodicOctave3D(data, 2, dim, octaves[2], seed + 73);
    writePeriodicOctave3D(data, 3, dim, octaves[3], seed + 131);

    const tex = new THREE.Data3DTexture(data, dim, dim, dim);
    tex.format = THREE.RGBAFormat;
    tex.type = THREE.UnsignedByteType;
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.wrapR = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.unpackAlignment = 1;
    tex.userData = { ...tex.userData, shared: true };
    tex.needsUpdate = true;
    return tex;
  });
}

function clamp01Local(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function hash2dInt(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function buildPbrDataTexture(
  data: Uint8Array,
  dim: number,
  colorSpace: THREE.ColorSpace,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, dim, dim, THREE.RGBAFormat);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.userData = { ...tex.userData, shared: true };
  tex.needsUpdate = true;
  return tex;
}

function buildNormalDataFromHeight(height: Float32Array, dim: number, bumpScale: number): Uint8Array {
  const normalBytes = new Uint8Array(dim * dim * 4);
  const strength = Math.max(0.05, bumpScale);
  for (let y = 0; y < dim; y++) {
    const ym = (y - 1 + dim) % dim;
    const yp = (y + 1) % dim;
    for (let x = 0; x < dim; x++) {
      const xm = (x - 1 + dim) % dim;
      const xp = (x + 1) % dim;
      const dx = (height[y * dim + xp]! - height[y * dim + xm]!) * strength;
      const dy = (height[yp * dim + x]! - height[ym * dim + x]!) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;
      const idx = (y * dim + x) * 4;
      normalBytes[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      normalBytes[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalBytes[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalBytes[idx + 3] = 255;
    }
  }
  return normalBytes;
}

function buildScalarGrayRgba(values: Float32Array, dim: number): Uint8Array {
  const bytes = new Uint8Array(dim * dim * 4);
  for (let i = 0; i < dim * dim; i++) {
    const b = Math.round(clamp01Local(values[i]!) * 255);
    const idx = i * 4;
    bytes[idx] = b;
    bytes[idx + 1] = b;
    bytes[idx + 2] = b;
    bytes[idx + 3] = 255;
  }
  return bytes;
}

function writeLinearColorSrgb(bytes: Uint8Array, idx: number, c: THREE.Color): void {
  bytes[idx] = Math.round(clamp01Local(c.r) ** (1 / 2.2) * 255);
  bytes[idx + 1] = Math.round(clamp01Local(c.g) ** (1 / 2.2) * 255);
  bytes[idx + 2] = Math.round(clamp01Local(c.b) ** (1 / 2.2) * 255);
  bytes[idx + 3] = 255;
}

function finalizePbrMapTriple(
  albedoBytes: Uint8Array,
  heightBuf: Float32Array,
  roughBuf: Float32Array,
  dim: number,
  bumpScale: number,
): PbrMapTriple {
  return {
    map: buildPbrDataTexture(albedoBytes, dim, THREE.SRGBColorSpace),
    normalMap: buildPbrDataTexture(buildNormalDataFromHeight(heightBuf, dim, bumpScale), dim, THREE.NoColorSpace),
    roughnessMap: buildPbrDataTexture(buildScalarGrayRgba(roughBuf, dim), dim, THREE.NoColorSpace),
  };
}
function cloneMaterialMapWithRepeat(
  base: THREE.DataTexture,
  rx: number,
  ry: number,
): THREE.DataTexture {
  const copy = base.clone();
  const nextUserData = { ...copy.userData };
  delete nextUserData.shared;
  delete nextUserData.cached;
  delete nextUserData.isPersistent;
  copy.userData = nextUserData;
  copy.repeat.set(rx, ry);
  return copy;
}

function resolveMaterialMaps(
  maps: PbrMapTriple,
  repeat?: number | readonly [number, number],
): { maps: PbrMapTriple; ownedClones: THREE.DataTexture[] } {
  if (repeat === undefined) return { maps, ownedClones: [] };
  const rawX = Array.isArray(repeat) ? repeat[0] : (repeat as number);
  const rawY = Array.isArray(repeat) ? repeat[1] : (repeat as number);
  const rx = typeof rawX === "number" && Number.isFinite(rawX) && rawX > 0 ? rawX : 1;
  const ry = typeof rawY === "number" && Number.isFinite(rawY) && rawY > 0 ? rawY : 1;
  if (rx === 1 && ry === 1) return { maps, ownedClones: [] };
  const map = cloneMaterialMapWithRepeat(maps.map, rx, ry);
  const normalMap = cloneMaterialMapWithRepeat(maps.normalMap, rx, ry);
  const roughnessMap = cloneMaterialMapWithRepeat(maps.roughnessMap, rx, ry);
  return {
    maps: { map, normalMap, roughnessMap },
    ownedClones: [map, normalMap, roughnessMap],
  };
}

function bindOwnedClonesDispose<T extends THREE.Material>(
  material: T,
  ownedClones: readonly THREE.DataTexture[],
  cacheLease?: CacheLease<unknown> | null,
): T {
  if (ownedClones.length === 0 && !cacheLease) return material;
  const baseDispose = material.dispose.bind(material);
  const baseClone = material.clone;
  let resourcesDisposed = false;
  material.dispose = () => {
    if (!resourcesDisposed) {
      resourcesDisposed = true;
      for (let i = 0; i < ownedClones.length; i++) {
        ownedClones[i]!.dispose();
      }
      cacheLease?.release();
    }
    baseDispose();
  };
  (material as { clone: () => T }).clone = function cloneWithOwnedTextures(this: T): T {
    const cloned = baseClone.call(this) as T;
    const retainedLease = cacheLease ? cacheLease.retain() : null;
    const clonedOwned: THREE.DataTexture[] = [];
    if (ownedClones.length > 0) {
      const ownedSet = new Set<THREE.Texture>(ownedClones);
      const target = cloned as unknown as Record<string, unknown>;
      for (const slot of ["map", "normalMap", "roughnessMap"] as const) {
        const cur = target[slot];
        if (cur instanceof THREE.DataTexture && ownedSet.has(cur)) {
          const fresh = cloneMaterialMapWithRepeat(cur, cur.repeat.x, cur.repeat.y);
          target[slot] = fresh;
          clonedOwned.push(fresh);
        }
      }
    }
    return bindOwnedClonesDispose(cloned, clonedOwned, retainedLease);
  };
  return material;
}

export type ProceduralStoneKind = "limestone" | "travertine" | "aggregate";

export interface ProceduralStoneOptions {
  kind?: ProceduralStoneKind;
  color?: THREE.ColorRepresentation;
  secondaryColor?: THREE.ColorRepresentation;
  poreColor?: THREE.ColorRepresentation;
  roughness?: number;
  roughnessSpread?: number;
  bumpScale?: number;
  poreStrength?: number;
  seed?: number;
  textureSize?: number;
  repeat?: number | readonly [number, number];
  envMap?: THREE.Texture | null;
  envMapIntensity?: number;
}

const STONE_DEFAULTS: Readonly<
  Record<
    ProceduralStoneKind,
    { base: number; secondary: number; pore: number; rough: number; spread: number; bump: number; poreStr: number }
  >
> = {
  limestone: {
    base: 0xc8bfa8,
    secondary: 0xb2a78e,
    pore: 0x736957,
    rough: 0.78,
    spread: 0.16,
    bump: 2.2,
    poreStr: 0.65,
  },
  travertine: {
    base: 0xd0be9d,
    secondary: 0xaa926c,
    pore: 0x6b583f,
    rough: 0.72,
    spread: 0.18,
    bump: 2.6,
    poreStr: 0.75,
  },
  aggregate: {
    base: 0x8f8a82,
    secondary: 0xbdb6aa,
    pore: 0x4b4742,
    rough: 0.84,
    spread: 0.22,
    bump: 3.1,
    poreStr: 0.55,
  },
};

function bakeProceduralStoneMaps(
  kind: ProceduralStoneKind,
  opts: ProceduralStoneOptions,
): CacheLease<PbrMapTriple> {
  const spec = STONE_DEFAULTS[kind];
  const dim = THREE.MathUtils.clamp(Math.round(opts.textureSize ?? 256), 64, 1024);
  const seed = Math.round(opts.seed ?? 31);
  const baseCol = new THREE.Color(opts.color ?? spec.base);
  const secCol = new THREE.Color(opts.secondaryColor ?? spec.secondary);
  const poreCol = new THREE.Color(opts.poreColor ?? spec.pore);
  const roughBase = THREE.MathUtils.clamp(opts.roughness ?? spec.rough, 0.15, 0.98);
  const roughSpread = THREE.MathUtils.clamp(opts.roughnessSpread ?? spec.spread, 0, 0.5);
  const bumpScale = Math.max(0.1, opts.bumpScale ?? spec.bump);
  const poreStrength = THREE.MathUtils.clamp(opts.poreStrength ?? spec.poreStr, 0, 1);

  const key = [
    kind,
    dim,
    seed,
    baseCol.getHexString(),
    secCol.getHexString(),
    poreCol.getHexString(),
    roughBase.toFixed(3),
    roughSpread.toFixed(3),
    bumpScale.toFixed(2),
    poreStrength.toFixed(3),
  ].join(":");
  return STONE_TEX_CACHE.acquire(key, () => {
    const fLow = samplePeriodicField(dim, 4, 4, 4, seed);
    const fMid = samplePeriodicField(dim, 10, 10, 10, seed + 17);
    const fFine = samplePeriodicField(dim, 28, 28, 28, seed + 43);
    const fPore = samplePeriodicField(dim, 36, 36, 36, seed + 79);
    const fBand =
      kind === "travertine"
        ? samplePeriodicField(dim, 4, 24, 4, seed + 113, 0, 0, 24)
        : samplePeriodicField(dim, 16, 16, 16, seed + 113);

    const albedoBytes = new Uint8Array(dim * dim * 4);
    const heightBuf = new Float32Array(dim * dim);
    const roughBuf = new Float32Array(dim * dim);

    const tmp = new THREE.Color();
    for (let y = 0; y < dim; y++) {
      const v = y / dim;
      for (let x = 0; x < dim; x++) {
        const u = x / dim;
        const i = y * dim + x;
        const macro = fLow[i]! * 0.58 + fMid[i]! * 0.42;
        const grain = fFine[i]!;
        let h = 0.55 + (macro - 0.5) * 0.22 + (grain - 0.5) * 0.16;
        let secMix = clamp01Local(macro * 1.15 - 0.12);
        let pit = 0;
        let rough = roughBase + (macro - 0.5) * roughSpread + (grain - 0.5) * (roughSpread * 0.5);

        if (kind === "limestone") {
          pit = smoothCubic(0.74, 0.9, fPore[i]!) * poreStrength;
          const fleck = smoothCubic(0.84, 0.95, fBand[i]!) * 0.22;
          h -= pit * 0.42;
          secMix = clamp01Local(secMix + fleck);
          rough += pit * 0.16;
        } else if (kind === "travertine") {
          const strata = 0.5 + 0.5 * Math.sin((v * 8 + (fLow[i]! - 0.5) * 1.4) * Math.PI * 2);
          const vug = smoothCubic(0.68, 0.87, fBand[i]!) * smoothCubic(0.42, 0.72, fPore[i]!) * poreStrength;
          secMix = clamp01Local(strata * 0.65 + (fMid[i]! - 0.5) * 0.4);
          pit = vug;
          h += (strata - 0.5) * 0.12 - pit * 0.48;
          rough += pit * 0.18 - strata * 0.06;
        } else {
          const cellFreq = 18;
          const gx = u * cellFreq;
          const gy = v * cellFreq;
          const ix = Math.floor(gx);
          const iy = Math.floor(gy);
          let bestD = 9;
          let pebbleSeed = 0;
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              const cx = ((ix + ox) % cellFreq + cellFreq) % cellFreq;
              const cy = ((iy + oy) % cellFreq + cellFreq) % cellFreq;
              const jx = ix + ox + 0.2 + 0.6 * hash2dInt(cx, cy, seed + 5);
              const jy = iy + oy + 0.2 + 0.6 * hash2dInt(cx, cy, seed + 19);
              const d = Math.hypot(gx - jx, gy - jy);
              if (d < bestD) {
                bestD = d;
                pebbleSeed = hash2dInt(cx, cy, seed + 41);
              }
            }
          }
          const pebble = 1 - smoothCubic(0.24, 0.4, bestD);
          secMix = clamp01Local(pebble * (0.45 + 0.55 * pebbleSeed));
          pit = (1 - pebble) * smoothCubic(0.68, 0.88, fPore[i]!) * poreStrength * 0.7;
          h = 0.42 + pebble * 0.36 + (grain - 0.5) * 0.12 - pit * 0.24;
          rough = roughBase + (1 - pebble) * 0.14 - pebble * (0.14 + 0.08 * pebbleSeed);
        }

        tmp.copy(baseCol).lerp(secCol, secMix).lerp(poreCol, clamp01Local(pit * 0.85));
        writeLinearColorSrgb(albedoBytes, i * 4, tmp);
        heightBuf[i] = clamp01Local(h);
        roughBuf[i] = clamp01Local(rough);
      }
    }

    return finalizePbrMapTriple(albedoBytes, heightBuf, roughBuf, dim, bumpScale);
  });
}

export function createProceduralStone(
  opts: ProceduralStoneOptions = {},
): THREE.MeshStandardMaterial {
  const kind: ProceduralStoneKind = opts.kind ?? "limestone";
  const mapsLease = bakeProceduralStoneMaps(kind, opts);
  const { maps, ownedClones } = resolveMaterialMaps(mapsLease.value, opts.repeat);

  const material = new THREE.MeshStandardMaterial({
    name: `procedural-stone-${kind}`,
    color: 0xffffff,
    map: maps.map,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(1, 1),
    roughnessMap: maps.roughnessMap,
    roughness: 1,
    metalness: 0,
    envMapIntensity: opts.envMapIntensity ?? 0.85,
  });
  if (opts.envMap !== undefined) {
    material.envMap = opts.envMap;
  }
  return bindOwnedClonesDispose(material, ownedClones, mapsLease);
}

export interface ProceduralPoolTileOptions {
  color?: THREE.ColorRepresentation;
  groutColor?: THREE.ColorRepresentation;
  biscuitColor?: THREE.ColorRepresentation;
  tilesPerRepeat?: number | readonly [number, number];
  groutWidth?: number;
  glaze?: number;
  roughness?: number;
  roughnessJitter?: number;
  chipStrength?: number;
  bevelStrength?: number;
  seed?: number;
  textureSize?: number;
  repeat?: number | readonly [number, number];
  envMap?: THREE.Texture | null;
  envMapIntensity?: number;
}

function bakeProceduralPoolTileMaps(opts: ProceduralPoolTileOptions): CacheLease<PbrMapTriple> {
  const dim = THREE.MathUtils.clamp(Math.round(opts.textureSize ?? 256), 64, 1024);
  const seed = Math.round(opts.seed ?? 53);
  const tilesX = Math.max(
    1,
    Math.round(Array.isArray(opts.tilesPerRepeat) ? opts.tilesPerRepeat[0] : (opts.tilesPerRepeat ?? 6)),
  );
  const tilesY = Math.max(
    1,
    Math.round(Array.isArray(opts.tilesPerRepeat) ? opts.tilesPerRepeat[1] : (opts.tilesPerRepeat ?? 6)),
  );
  const groutWidth = THREE.MathUtils.clamp(opts.groutWidth ?? 0.06, 0.01, 0.25);
  const glaze = THREE.MathUtils.clamp(opts.glaze ?? 0.82, 0, 1);
  const baseRough = THREE.MathUtils.clamp(opts.roughness ?? (0.34 - glaze * 0.2), 0.05, 0.95);
  const roughJitter = THREE.MathUtils.clamp(opts.roughnessJitter ?? 0.14, 0, 0.45);
  const chipStrength = THREE.MathUtils.clamp(opts.chipStrength ?? 0.18, 0, 1);
  const bevelStrength = Math.max(0.1, opts.bevelStrength ?? 2.8);

  const tileCol = new THREE.Color(opts.color ?? 0x1e4c5a);
  const groutCol = new THREE.Color(opts.groutColor ?? 0x6f7370);
  const biscuitCol = new THREE.Color(opts.biscuitColor ?? 0xb8ad9c);

  const key = [
    dim,
    seed,
    tilesX,
    tilesY,
    groutWidth.toFixed(3),
    glaze.toFixed(3),
    baseRough.toFixed(3),
    roughJitter.toFixed(3),
    chipStrength.toFixed(3),
    bevelStrength.toFixed(2),
    tileCol.getHexString(),
    groutCol.getHexString(),
    biscuitCol.getHexString(),
  ].join(":");
  return POOL_TILE_TEX_CACHE.acquire(key, () => {
    const fGlaze = samplePeriodicField(dim, 12, 12, 12, seed);
    const fMicro = samplePeriodicField(dim, 32, 32, 32, seed + 29);

    const albedoBytes = new Uint8Array(dim * dim * 4);
    const heightBuf = new Float32Array(dim * dim);
    const roughBuf = new Float32Array(dim * dim);
    const tmp = new THREE.Color();

    const halfGrout = groutWidth * 0.5;
    const bevelSpan = halfGrout + 0.075;

    for (let y = 0; y < dim; y++) {
      const ty = ((y + 0.5) / dim) * tilesY;
      const cy = Math.floor(ty) % tilesY;
      const fy = ty - Math.floor(ty);
      for (let x = 0; x < dim; x++) {
        const tx = ((x + 0.5) / dim) * tilesX;
        const cx = Math.floor(tx) % tilesX;
        const fx = tx - Math.floor(tx);
        const i = y * dim + x;

        const edgeDist = Math.min(fx, 1 - fx, fy, 1 - fy);
        const cornerDist = Math.hypot(Math.min(fx, 1 - fx), Math.min(fy, 1 - fy));

        const cellRandA = hash2dInt(cx, cy, seed + 7);
        const cellRandB = hash2dInt(cx, cy, seed + 23);
        const cornerIdx = (fx > 0.5 ? 1 : 0) + (fy > 0.5 ? 2 : 0);
        const cornerRand = hash2dInt(cx * 3 + cornerIdx, cy * 5 + cornerIdx, seed + 97);

        const groutMask = 1 - smoothCubic(halfGrout * 0.7, halfGrout * 1.15, edgeDist);
        const bevelMask = smoothCubic(halfGrout * 0.9, bevelSpan, edgeDist);
        const chipActive = chipStrength > 0.001 && cornerRand > 1 - chipStrength * 0.42;
        const chipMask = chipActive
          ? (1 - smoothCubic(halfGrout + 0.02, halfGrout + 0.11 + fMicro[i]! * 0.06, cornerDist)) *
            (1 - groutMask)
          : 0;

        const mineral = 0.84 + 0.28 * fGlaze[i]! + (cellRandA - 0.5) * 0.22;
        const ripple = (fGlaze[i]! - 0.5) * 0.05 + (fMicro[i]! - 0.5) * 0.025;
        const jointAo = 0.78 + 0.22 * bevelMask;

        tmp.copy(tileCol).multiplyScalar(mineral * jointAo);
        tmp.offsetHSL((cellRandB - 0.5) * 0.025, 0, (cellRandA - 0.5) * 0.03);
        if (chipMask > 0.001) tmp.lerp(biscuitCol, chipMask * 0.88);
        tmp.lerp(groutCol, groutMask);

        const h = (0.85 * bevelMask - groutMask * 0.58 - chipMask * 0.26) + ripple * (1 - groutMask);
        let rough =
          baseRough +
          (cellRandB - 0.5) * roughJitter +
          (fMicro[i]! - 0.5) * (roughJitter * 0.5);
        rough = rough + (1 - bevelMask) * 0.12;
        rough = rough + (0.84 - rough) * chipMask;
        rough = rough + (0.9 - rough) * groutMask;

        writeLinearColorSrgb(albedoBytes, i * 4, tmp);
        heightBuf[i] = clamp01Local(0.5 + h * 0.45);
        roughBuf[i] = clamp01Local(rough);
      }
    }

    return finalizePbrMapTriple(albedoBytes, heightBuf, roughBuf, dim, bevelStrength);
  });
}

export function createProceduralPoolTile(
  opts: ProceduralPoolTileOptions = {},
): THREE.MeshPhysicalMaterial {
  const mapsLease = bakeProceduralPoolTileMaps(opts);
  const { maps, ownedClones } = resolveMaterialMaps(mapsLease.value, opts.repeat);

  const glaze = THREE.MathUtils.clamp(opts.glaze ?? 0.82, 0, 1);
  const material = new THREE.MeshPhysicalMaterial({
    name: "procedural-pool-tile",
    color: 0xffffff,
    map: maps.map,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(1, 1),
    roughnessMap: maps.roughnessMap,
    roughness: 1,
    metalness: 0,
    ior: 1.52,
    clearcoat: glaze * 0.35,
    clearcoatRoughness: 0.14,
    envMapIntensity: opts.envMapIntensity ?? 0.95,
  });
  if (opts.envMap !== undefined) {
    material.envMap = opts.envMap;
  }
  return bindOwnedClonesDispose(material, ownedClones, mapsLease);
}

export interface ProceduralPlasterOptions {
  color?: THREE.ColorRepresentation;
  secondaryColor?: THREE.ColorRepresentation;
  roughness?: number;
  roughnessSpread?: number;
  trowelStrength?: number;
  bumpScale?: number;
  age?: number;
  seed?: number;
  textureSize?: number;
  repeat?: number | readonly [number, number];
  envMap?: THREE.Texture | null;
  envMapIntensity?: number;
}

function bakeProceduralPlasterMaps(opts: ProceduralPlasterOptions): CacheLease<PbrMapTriple> {
  const dim = THREE.MathUtils.clamp(Math.round(opts.textureSize ?? 256), 64, 1024);
  const seed = Math.round(opts.seed ?? 67);
  const baseCol = new THREE.Color(opts.color ?? 0xd8d0c2);
  const secCol = new THREE.Color(opts.secondaryColor ?? 0xbcb19f);
  const roughBase = THREE.MathUtils.clamp(opts.roughness ?? 0.82, 0.25, 0.98);
  const roughSpread = THREE.MathUtils.clamp(opts.roughnessSpread ?? 0.16, 0, 0.45);
  const trowelStrength = THREE.MathUtils.clamp(opts.trowelStrength ?? 0.65, 0, 1);
  const bumpScale = Math.max(0.1, opts.bumpScale ?? 1.8);
  const age = THREE.MathUtils.clamp(opts.age ?? 0.25, 0, 1);

  const key = [
    dim,
    seed,
    baseCol.getHexString(),
    secCol.getHexString(),
    roughBase.toFixed(3),
    roughSpread.toFixed(3),
    trowelStrength.toFixed(3),
    bumpScale.toFixed(2),
    age.toFixed(3),
  ].join(":");
  return PLASTER_TEX_CACHE.acquire(key, () => {
    const fBroad = samplePeriodicField(dim, 3, 3, 3, seed);
    const fTrowel = samplePeriodicField(dim, 7, 11, 7, seed + 19, 0, 0, 11);
    const fSand = samplePeriodicField(dim, 40, 40, 40, seed + 53);
    const fPit = samplePeriodicField(dim, 24, 24, 24, seed + 89);

    const albedoBytes = new Uint8Array(dim * dim * 4);
    const heightBuf = new Float32Array(dim * dim);
    const roughBuf = new Float32Array(dim * dim);
    const tmp = new THREE.Color();

    for (let i = 0; i < dim * dim; i++) {
      const broad = fBroad[i]!;
      const trowel = smoothCubic(0.28, 0.72, fTrowel[i]!) * trowelStrength;
      const sand = fSand[i]! - 0.5;
      const pit = smoothCubic(0.76, 0.93, fPit[i]!) * age;

      const shadeMix = clamp01Local((broad - 0.5) * 0.6 + trowel * 0.48 + pit * 0.4);
      tmp.copy(baseCol).lerp(secCol, shadeMix);
      tmp.multiplyScalar(1 - pit * 0.16);

      const h = 0.55 + (broad - 0.5) * 0.18 + (trowel - 0.3) * 0.24 + sand * 0.14 - pit * 0.28;
      const rough = roughBase + (broad - 0.5) * roughSpread - trowel * (roughSpread * 0.35) + pit * 0.14;

      writeLinearColorSrgb(albedoBytes, i * 4, tmp);
      heightBuf[i] = clamp01Local(h);
      roughBuf[i] = clamp01Local(rough);
    }

    return finalizePbrMapTriple(albedoBytes, heightBuf, roughBuf, dim, bumpScale);
  });
}

export function createProceduralPlaster(
  opts: ProceduralPlasterOptions = {},
): THREE.MeshStandardMaterial {
  const mapsLease = bakeProceduralPlasterMaps(opts);
  const { maps, ownedClones } = resolveMaterialMaps(mapsLease.value, opts.repeat);

  const material = new THREE.MeshStandardMaterial({
    name: "procedural-plaster",
    color: 0xffffff,
    map: maps.map,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(1, 1),
    roughnessMap: maps.roughnessMap,
    roughness: 1,
    metalness: 0,
    envMapIntensity: opts.envMapIntensity ?? 0.72,
  });
  if (opts.envMap !== undefined) {
    material.envMap = opts.envMap;
  }
  return bindOwnedClonesDispose(material, ownedClones, mapsLease);
}
