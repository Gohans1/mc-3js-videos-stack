import * as THREE from "three";
import { createCanvas, type CanvasLike } from "film-stage/canvas";

import artPaintingUrl from "../assets/textures/art_painting.jpg";
import asphaltArmUrl from "../assets/textures/asphalt_arm.jpg";
import asphaltDiffUrl from "../assets/textures/asphalt_diff.jpg";
import asphaltNorUrl from "../assets/textures/asphalt_nor.jpg";
import brushedSteelDiffUrl from "../assets/textures/brushed_steel_diff.jpg";
import brushedSteelNorUrl from "../assets/textures/brushed_steel_nor.jpg";
import cardboardKraftDiffUrl from "../assets/textures/cardboard_kraft_diff.jpg";
import cardboardKraftNorUrl from "../assets/textures/cardboard_kraft_nor.jpg";
import carpetGreyUrl from "../assets/textures/carpet_grey.jpg";
import concreteArmUrl from "../assets/textures/concrete_arm.jpg";
import concreteDiffUrl from "../assets/textures/concrete_diff.jpg";
import concreteNorUrl from "../assets/textures/concrete_nor.jpg";
import darkWoodArmUrl from "../assets/textures/dark_wood_arm.jpg";
import darkWoodDiffUrl from "../assets/textures/dark_wood_diff.jpg";
import darkWoodNorUrl from "../assets/textures/dark_wood_nor.jpg";
import facadeAUrl from "../assets/textures/facade_a.jpg";
import facadeBUrl from "../assets/textures/facade_b.jpg";
import facadeCUrl from "../assets/textures/facade_c.jpg";
import facadeDUrl from "../assets/textures/facade_d.jpg";
import leatherGrainDiffUrl from "../assets/textures/leather_grain_diff.jpg";
import leatherGrainNorUrl from "../assets/textures/leather_grain_nor.jpg";
import marbleFloorUrl from "../assets/textures/marble_floor.jpg";
import monitorUiScreenUrl from "../assets/textures/monitor_ui_screen.jpg";
import oakWoodArmUrl from "../assets/textures/oak_wood_arm.jpg";
import oakWoodDiffUrl from "../assets/textures/oak_wood_diff.jpg";
import oakWoodNorUrl from "../assets/textures/oak_wood_nor.jpg";
import plasterArmUrl from "../assets/textures/plaster_arm.jpg";
import plasterDiffUrl from "../assets/textures/plaster_diff.jpg";
import plasterNorUrl from "../assets/textures/plaster_nor.jpg";
import rugHerringboneUrl from "../assets/textures/rug_herringbone.jpg";
import sidewalkPaversUrl from "../assets/textures/sidewalk_pavers.jpg";
import skylineDayUrl from "../assets/textures/skyline_day.jpg";
import skylineNightUrl from "../assets/textures/skyline_night.jpg";
import tvNewsScreenUrl from "../assets/textures/tv_news_screen.jpg";
import walnutWallUrl from "../assets/textures/walnut_wall.jpg";
import wovenFabricDiffUrl from "../assets/textures/woven_fabric_diff.jpg";
import wovenFabricNorUrl from "../assets/textures/woven_fabric_nor.jpg";
import { clearSharedPropCache, createRng, markCachedMaterialTexture } from "./shared";

export type BundledTextureLoaderFn = (name: BundledTextureName, url: string) => Promise<THREE.Texture>;

export interface PbrMaterialOptions {
  color?: THREE.ColorRepresentation;
  repeat?: [number, number];
  roughness?: number;
  metalness?: number;
  bumpScale?: number;
  seed?: number;
  resolution?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  sheen?: number;
  sheenColor?: THREE.ColorRepresentation;
  sheenRoughness?: number;
  side?: THREE.Side;
  pattern?: "plain" | "plaid" | "herringbone" | "stripe";
  accentColor?: THREE.ColorRepresentation;
  shared?: boolean;
  unique?: boolean;
  mutable?: boolean;
}

export type BundledTextureName =
  | "tv_news"
  | "monitor_ui"
  | "dark_wood_diff"
  | "dark_wood_nor"
  | "dark_wood_arm"
  | "oak_wood_diff"
  | "oak_wood_nor"
  | "oak_wood_arm"
  | "concrete_diff"
  | "concrete_nor"
  | "concrete_arm"
  | "asphalt_diff"
  | "asphalt_nor"
  | "asphalt_arm"
  | "plaster_diff"
  | "plaster_nor"
  | "plaster_arm"
  | "brushed_steel_diff"
  | "brushed_steel_nor"
  | "cardboard_kraft_diff"
  | "cardboard_kraft_nor"
  | "woven_fabric_diff"
  | "woven_fabric_nor"
  | "leather_grain_diff"
  | "leather_grain_nor"
  | "facade_a"
  | "facade_b"
  | "facade_c"
  | "facade_d"
  | "sidewalk_pavers"
  | "skyline_day"
  | "skyline_night"
  | "carpet_grey"
  | "marble_floor"
  | "rug_herringbone"
  | "walnut_wall"
  | "art_painting";

type MaterialKind =
  | "wood"
  | "metal"
  | "paintedMetal"
  | "fabric"
  | "plastic"
  | "concrete"
  | "cardboard"
  | "rubber"
  | "leather"
  | "paper"
  | "ceramic"
  | "plaster";

type PatternKind = NonNullable<PbrMaterialOptions["pattern"]>;
type RgbTuple = readonly [number, number, number];

interface BundledEntrySpec {
  url: string;
  srgb: boolean;
}

const BUNDLED_SPECS: Readonly<Record<BundledTextureName, BundledEntrySpec>> = {
  tv_news: { url: tvNewsScreenUrl, srgb: true },
  monitor_ui: { url: monitorUiScreenUrl, srgb: true },
  dark_wood_diff: { url: darkWoodDiffUrl, srgb: true },
  dark_wood_nor: { url: darkWoodNorUrl, srgb: false },
  dark_wood_arm: { url: darkWoodArmUrl, srgb: false },
  oak_wood_diff: { url: oakWoodDiffUrl, srgb: true },
  oak_wood_nor: { url: oakWoodNorUrl, srgb: false },
  oak_wood_arm: { url: oakWoodArmUrl, srgb: false },
  concrete_diff: { url: concreteDiffUrl, srgb: true },
  concrete_nor: { url: concreteNorUrl, srgb: false },
  concrete_arm: { url: concreteArmUrl, srgb: false },
  asphalt_diff: { url: asphaltDiffUrl, srgb: true },
  asphalt_nor: { url: asphaltNorUrl, srgb: false },
  asphalt_arm: { url: asphaltArmUrl, srgb: false },
  plaster_diff: { url: plasterDiffUrl, srgb: true },
  plaster_nor: { url: plasterNorUrl, srgb: false },
  plaster_arm: { url: plasterArmUrl, srgb: false },
  brushed_steel_diff: { url: brushedSteelDiffUrl, srgb: true },
  brushed_steel_nor: { url: brushedSteelNorUrl, srgb: false },
  cardboard_kraft_diff: { url: cardboardKraftDiffUrl, srgb: true },
  cardboard_kraft_nor: { url: cardboardKraftNorUrl, srgb: false },
  woven_fabric_diff: { url: wovenFabricDiffUrl, srgb: true },
  woven_fabric_nor: { url: wovenFabricNorUrl, srgb: false },
  leather_grain_diff: { url: leatherGrainDiffUrl, srgb: true },
  leather_grain_nor: { url: leatherGrainNorUrl, srgb: false },
  facade_a: { url: facadeAUrl, srgb: true },
  facade_b: { url: facadeBUrl, srgb: true },
  facade_c: { url: facadeCUrl, srgb: true },
  facade_d: { url: facadeDUrl, srgb: true },
  sidewalk_pavers: { url: sidewalkPaversUrl, srgb: true },
  skyline_day: { url: skylineDayUrl, srgb: true },
  skyline_night: { url: skylineNightUrl, srgb: true },
  carpet_grey: { url: carpetGreyUrl, srgb: true },
  marble_floor: { url: marbleFloorUrl, srgb: true },
  rug_herringbone: { url: rugHerringboneUrl, srgb: true },
  walnut_wall: { url: walnutWallUrl, srgb: true },
  art_painting: { url: artPaintingUrl, srgb: true },
};

interface NoiseTable {
  perm: Uint8Array;
  vals: Float32Array;
  offsets: Float32Array;
}

interface WorleyGrid {
  cellsX: number;
  cellsY: number;
  px: Float32Array;
  py: Float32Array;
  tone: Float32Array;
}

interface PixelSample {
  r: number;
  g: number;
  b: number;
  roughness: number;
  bump: number;
}

interface MaterialSpec {
  defaultColor: string;
  defaultRoughness: number;
  defaultMetalness: number;
  defaultBumpScale: number;
  isMetal: boolean;
}

interface CachedTriplet {
  map: THREE.CanvasTexture | null;
  roughnessMap: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
}

interface ResolvedTriplet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture | null;
}

interface CachedMapBump {
  map: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
}

interface PendingUpgrade {
  matRef: WeakRef<THREE.MeshStandardMaterial>;
  kind: MaterialKind;
  opts: PbrMaterialOptions;
  fallbackTexs: THREE.CanvasTexture[];
}

const MATERIAL_SPECS: Readonly<Record<MaterialKind, MaterialSpec>> = {
  wood: {
    defaultColor: "#7c5438",
    defaultRoughness: 0.54,
    defaultMetalness: 0,
    defaultBumpScale: 0.008,
    isMetal: false,
  },
  metal: {
    defaultColor: "#b4bac2",
    defaultRoughness: 0.32,
    defaultMetalness: 0.85,
    defaultBumpScale: 0.004,
    isMetal: true,
  },
  paintedMetal: {
    defaultColor: "#4a545e",
    defaultRoughness: 0.42,
    defaultMetalness: 0.15,
    defaultBumpScale: 0.005,
    isMetal: false,
  },
  fabric: {
    defaultColor: "#5e6d7e",
    defaultRoughness: 0.86,
    defaultMetalness: 0,
    defaultBumpScale: 0.012,
    isMetal: false,
  },
  plastic: {
    defaultColor: "#3c4046",
    defaultRoughness: 0.48,
    defaultMetalness: 0,
    defaultBumpScale: 0.004,
    isMetal: false,
  },
  concrete: {
    defaultColor: "#8e8c86",
    defaultRoughness: 0.86,
    defaultMetalness: 0,
    defaultBumpScale: 0.016,
    isMetal: false,
  },
  cardboard: {
    defaultColor: "#9b7a54",
    defaultRoughness: 0.88,
    defaultMetalness: 0,
    defaultBumpScale: 0.011,
    isMetal: false,
  },
  rubber: {
    defaultColor: "#2e3034",
    defaultRoughness: 0.8,
    defaultMetalness: 0,
    defaultBumpScale: 0.012,
    isMetal: false,
  },
  leather: {
    defaultColor: "#5c3a28",
    defaultRoughness: 0.56,
    defaultMetalness: 0,
    defaultBumpScale: 0.011,
    isMetal: false,
  },
  paper: {
    defaultColor: "#d0cabd",
    defaultRoughness: 0.88,
    defaultMetalness: 0,
    defaultBumpScale: 0.005,
    isMetal: false,
  },
  ceramic: {
    defaultColor: "#cfc9be",
    defaultRoughness: 0.24,
    defaultMetalness: 0,
    defaultBumpScale: 0.003,
    isMetal: false,
  },
  plaster: {
    defaultColor: "#beb9ae",
    defaultRoughness: 0.84,
    defaultMetalness: 0,
    defaultBumpScale: 0.01,
    isMetal: false,
  },
};

const baseMapBumpCache = new Map<string, CachedMapBump>();
const roughnessCache = new Map<string, THREE.CanvasTexture>();
const repeatTripletCache = new Map<string, CachedTriplet>();
const trackedTextures = new Set<THREE.Texture>();
const bundledTextures = new Map<BundledTextureName, THREE.Texture>();
const bundledLoadPromises = new Map<BundledTextureName, Promise<THREE.Texture | null>>();
const bundledRepeatCache = new Map<string, THREE.Texture>();
const pendingUpgrades: PendingUpgrade[] = [];
const fallbackUsers = new Map<THREE.Texture, Set<WeakRef<THREE.Material>>>();
const flyweightMaterialCache = new Map<string, THREE.MeshStandardMaterial>();
const disposeHookedMaterials = new WeakSet<THREE.Material>();
const disposedMaterials = new WeakSet<THREE.Material>();
let cacheGeneration = 0;
let preloadPromise: Promise<void> | null = null;
let bundledLoaderInstance: THREE.TextureLoader | null = null;
let bundledTextureLoaderOverride: BundledTextureLoaderFn | null = null;

function isBrowserEnv(): boolean {
  return typeof Image !== "undefined" && typeof document !== "undefined";
}

function canLoadBundled(): boolean {
  return isBrowserEnv() || bundledTextureLoaderOverride !== null;
}

export function setBundledTextureLoaderForTest(loader: BundledTextureLoaderFn | null): void {
  bundledTextureLoaderOverride = loader;
}

export function getMaterialCacheStats(): {
  bundledLoaded: number;
  baseMapBump: number;
  roughness: number;
  repeatTriplet: number;
  trackedTextures: number;
  flyweightMaterials: number;
} {
  return {
    bundledLoaded: bundledTextures.size,
    baseMapBump: baseMapBumpCache.size,
    roughness: roughnessCache.size,
    repeatTriplet: repeatTripletCache.size,
    trackedTextures: trackedTextures.size,
    flyweightMaterials: flyweightMaterialCache.size,
  };
}

function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

function clampByte(value: number, lo = 0, hi = 255): number {
  const rounded = Math.round(value);
  return rounded < lo ? lo : rounded > hi ? hi : rounded;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function quintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function modInt(n: number, period: number): number {
  const r = n % period;
  return r < 0 ? r + period : r;
}

function fract(x: number): number {
  return x - Math.floor(x);
}

function toHex2(n: number): string {
  return clampByte(n).toString(16).padStart(2, "0");
}

function toNormalizedHex(rgb: RgbTuple): string {
  return `${toHex2(rgb[0])}${toHex2(rgb[1])}${toHex2(rgb[2])}`;
}

function srgbToRgb255(
  color: THREE.ColorRepresentation,
  minChannel: number,
  maxChannel: number,
): RgbTuple {
  const c = new THREE.Color(color).convertLinearToSRGB();
  return [
    clampByte(c.r * 255, minChannel, maxChannel),
    clampByte(c.g * 255, minChannel, maxChannel),
    clampByte(c.b * 255, minChannel, maxChannel),
  ];
}

function rgbTupleToColor(rgb: RgbTuple, liftWhite = 0): THREE.Color {
  const r = lerp(rgb[0], 235, liftWhite) / 255;
  const g = lerp(rgb[1], 235, liftWhite) / 255;
  const b = lerp(rgb[2], 235, liftWhite) / 255;
  return new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
}

function deriveAccentRgb(base: RgbTuple, minChannel: number, maxChannel: number): RgbTuple {
  const luma = 0.299 * base[0] + 0.587 * base[1] + 0.114 * base[2];
  const shift = luma > 128 ? -44 : 46;
  return [
    clampByte(base[0] + shift, minChannel, maxChannel),
    clampByte(base[1] + shift * 0.92, minChannel, maxChannel),
    clampByte(base[2] + shift * 0.84, minChannel, maxChannel),
  ];
}

function createNoiseTable(seed: number): NoiseTable {
  const rng = createRng(seed);
  const perm = new Uint8Array(256);
  const vals = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    perm[i] = i;
    vals[i] = rng();
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = perm[i]!;
    perm[i] = perm[j]!;
    perm[j] = tmp;
  }
  const offsets = new Float32Array(16);
  for (let i = 0; i < 16; i++) {
    offsets[i] = rng();
  }
  return { perm, vals, offsets };
}

function hashCell(table: NoiseTable, ix: number, iy: number, px: number, py: number): number {
  const wx = modInt(ix, px);
  const wy = modInt(iy, py);
  const idx = (table.perm[wx & 255]! + wy) & 255;
  return table.vals[idx]!;
}

function periodicNoise(table: NoiseTable, u: number, v: number, px: number, py: number): number {
  const sx = u * px;
  const sy = v * py;
  const ix0 = Math.floor(sx);
  const iy0 = Math.floor(sy);
  const fx = quintic(sx - ix0);
  const fy = quintic(sy - iy0);

  const v00 = hashCell(table, ix0, iy0, px, py);
  const v10 = hashCell(table, ix0 + 1, iy0, px, py);
  const v01 = hashCell(table, ix0, iy0 + 1, px, py);
  const v11 = hashCell(table, ix0 + 1, iy0 + 1, px, py);

  const nx0 = v00 + (v10 - v00) * fx;
  const nx1 = v01 + (v11 - v01) * fx;
  return nx0 + (nx1 - nx0) * fy;
}

function periodicFbm(
  table: NoiseTable,
  u: number,
  v: number,
  basePeriodX: number,
  basePeriodY: number,
  octaves: number,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePeriodX;
  let py = basePeriodY;
  for (let i = 0; i < octaves; i++) {
    const ox = table.offsets[(i * 2) & 15]!;
    const oy = table.offsets[(i * 2 + 1) & 15]!;
    sum += periodicNoise(table, u + ox, v + oy, px, py) * amp;
    norm += amp;
    amp *= 0.5;
    px *= 2;
    py *= 2;
  }
  return sum / norm;
}

function buildWorleyGrid(seed: number, cellsX: number, cellsY: number): WorleyGrid {
  const rng = createRng(seed ^ 0x9e3779b9);
  const total = cellsX * cellsY;
  const px = new Float32Array(total);
  const py = new Float32Array(total);
  const tone = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    px[i] = 0.14 + 0.72 * rng();
    py[i] = 0.14 + 0.72 * rng();
    tone[i] = rng();
  }
  return { cellsX, cellsY, px, py, tone };
}

function sampleWorley(
  grid: WorleyGrid,
  u: number,
  v: number,
  out: { d1: number; d2: number; tone: number },
): void {
  const gx = fract(u) * grid.cellsX;
  const gy = fract(v) * grid.cellsY;
  const cx = Math.floor(gx);
  const cy = Math.floor(gy);
  const fx = gx - cx;
  const fy = gy - cy;

  let d1 = 99;
  let d2 = 99;
  let bestTone = 0.5;

  for (let dy = -1; dy <= 1; dy++) {
    const ncy = modInt(cy + dy, grid.cellsY);
    const rowOffset = ncy * grid.cellsX;
    for (let dx = -1; dx <= 1; dx++) {
      const ncx = modInt(cx + dx, grid.cellsX);
      const idx = rowOffset + ncx;
      const rx = dx + grid.px[idx]! - fx;
      const ry = dy + grid.py[idx]! - fy;
      const d = Math.hypot(rx, ry);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        bestTone = grid.tone[idx]!;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }

  out.d1 = d1;
  out.d2 = d2;
  out.tone = bestTone;
}

function writeAlbedoPixel(
  buf: Uint8ClampedArray,
  idx: number,
  r: number,
  g: number,
  b: number,
  minChan: number,
  maxChan: number,
): void {
  buf[idx] = clampByte(r, minChan, maxChan);
  buf[idx + 1] = clampByte(g, minChan, maxChan);
  buf[idx + 2] = clampByte(b, minChan, maxChan);
  buf[idx + 3] = 255;
}

function writeGrayPixel(buf: Uint8ClampedArray, idx: number, value01: number): void {
  const byte = clampByte(value01 * 255, 0, 255);
  buf[idx] = byte;
  buf[idx + 1] = byte;
  buf[idx + 2] = byte;
  buf[idx + 3] = 255;
}

function generatePixels(
  kind: MaterialKind,
  res: number,
  baseRgb: RgbTuple,
  accentRgb: RgbTuple,
  pattern: PatternKind,
  seed: number,
  targetRoughness: number,
): { albedo: Uint8ClampedArray; roughness: Uint8ClampedArray; bump: Uint8ClampedArray } {
  const totalPixels = res * res;
  const albedo = new Uint8ClampedArray(totalPixels * 4);
  const roughness = new Uint8ClampedArray(totalPixels * 4);
  const bump = new Uint8ClampedArray(totalPixels * 4);

  const spec = MATERIAL_SPECS[kind];
  const minChan = 0x28;
  const maxChan = spec.isMetal ? 0xe4 : 0xd8;
  const table = createNoiseTable(seed);

  const worleyLeather = kind === "leather" ? buildWorleyGrid(seed + 17, 18, 18) : null;
  const worleyConcrete = kind === "concrete" ? buildWorleyGrid(seed + 31, 14, 14) : null;
  const worleyRubber = kind === "rubber" ? buildWorleyGrid(seed + 43, 22, 22) : null;
  const worleyPainted = kind === "paintedMetal" ? buildWorleyGrid(seed + 59, 24, 24) : null;
  const worleyPlastic = kind === "plastic" ? buildWorleyGrid(seed + 71, 32, 32) : null;

  const worleyOut = { d1: 0, d2: 0, tone: 0.5 };
  const sample: PixelSample = { r: 0, g: 0, b: 0, roughness: targetRoughness, bump: 0.5 };

  const br = baseRgb[0];
  const bg = baseRgb[1];
  const bb = baseRgb[2];
  const ar = accentRgb[0];
  const ag = accentRgb[1];
  const ab = accentRgb[2];

  for (let y = 0; y < res; y++) {
    const v = y / res;
    for (let x = 0; x < res; x++) {
      const u = x / res;
      const pIdx = (y * res + x) * 4;

      if (kind === "wood") {
        const planks = 4;
        const plankCoord = u * planks;
        const plankIdx = Math.floor(plankCoord);
        const plankU = plankCoord - plankIdx;
        const plankShift = hashCell(table, plankIdx, 3, planks, 8) - 0.5;
        const seamDist = Math.min(plankU, 1 - plankU);
        const seam = 1 - smoothstep(0.0, 0.028, seamDist);

        const macro = periodicFbm(table, u, v, 3, 2, 3);
        const warp = periodicFbm(table, u + plankShift * 0.37, v, 4, 3, 3);
        const bow = Math.sin(v * Math.PI * 2 + plankIdx * 1.9) * 0.35;
        const ringPhase = (plankU * 3.4 + warp * 2.1 + bow) * Math.PI * 2;
        const ringWave = 0.5 + 0.5 * Math.sin(ringPhase);
        const fineRing = 0.5 + 0.5 * Math.sin(ringPhase * 3.0 + macro * 2.4);
        const ring = ringWave * 0.72 + fineRing * 0.28;

        const poreField = periodicNoise(table, u + plankShift * 0.21, v, 48, 8);
        const pore = smoothstep(0.68, 0.9, poreField);

        const toneMul = 0.8 + ring * 0.26 + plankShift * 0.14 + (macro - 0.5) * 0.12 - pore * 0.18 - seam * 0.24;
        const warmShift = (ring - 0.5) * 14 + plankShift * 10;

        sample.r = br * toneMul + warmShift;
        sample.g = bg * toneMul + warmShift * 0.45;
        sample.b = bb * toneMul - warmShift * 0.35;
        sample.roughness = clamp(
          targetRoughness + (0.5 - ring) * 0.28 + (pore - 0.08) * 0.18 + seam * 0.16 + (macro - 0.5) * 0.08,
          0.18,
          0.95,
        );
        sample.bump = clamp(0.48 + ring * 0.28 - pore * 0.34 - seam * 0.36, 0, 1);
      } else if (kind === "metal") {
        const streakLow = periodicNoise(table, u, v, 3, 36);
        const streakMid = periodicNoise(table, u, v, 6, 84);
        const streakFine = periodicNoise(table, u, v, 12, 168);
        const streaks = streakLow * 0.35 + streakMid * 0.4 + streakFine * 0.25;

        const smudge = periodicFbm(table, u, v, 3, 3, 3);
        const smudgeMask = smoothstep(0.52, 0.76, smudge);

        const scratchA = periodicNoise(table, u + v * 0.5, v, 48, 24);
        const scratchB = periodicNoise(table, u - v * 0.35, v, 36, 36);
        const scratch = Math.max(smoothstep(0.84, 0.95, scratchA), smoothstep(0.86, 0.96, scratchB));

        const lum = 0.88 + (streaks - 0.5) * 0.2 - smudgeMask * 0.08 + scratch * 0.09;
        sample.r = br * lum;
        sample.g = bg * lum;
        sample.b = bb * lum;
        sample.roughness = clamp(
          targetRoughness + (0.5 - streaks) * 0.14 + (smudgeMask - 0.2) * 0.16 - scratch * 0.08,
          0.12,
          0.88,
        );
        sample.bump = clamp(0.48 + (streaks - 0.5) * 0.36 - scratch * 0.26, 0, 1);
      } else if (kind === "paintedMetal") {
        sampleWorley(worleyPainted!, u, v, worleyOut);
        const peelFbm = periodicFbm(table, u, v, 16, 16, 3);
        const sprayMottle = periodicFbm(table, u, v, 4, 4, 2);
        const peel = Math.sin(worleyOut.d1 * 7.5) * 0.35 + peelFbm * 0.65;

        const tone = 0.94 + (sprayMottle - 0.5) * 0.1 + (peel - 0.5) * 0.05;
        sample.r = br * tone;
        sample.g = bg * tone;
        sample.b = bb * tone;
        sample.roughness = clamp(
          targetRoughness + (sprayMottle - 0.5) * 0.18 + (0.5 - peel) * 0.08,
          0.18,
          0.88,
        );
        sample.bump = clamp(0.32 + peel * 0.48, 0, 1);
      } else if (kind === "fabric") {
        const threads = 32;
        const wx = u * threads;
        const wy = v * threads;
        const ix = Math.floor(wx);
        const iy = Math.floor(wy);
        const fx = wx - ix;
        const fy = wy - iy;

        const crownX = Math.sin(fx * Math.PI);
        const crownY = Math.sin(fy * Math.PI);
        const warpTop = ((ix + iy) & 1) === 0;
        const slub = periodicFbm(table, u, v, 4, 4, 3);
        const lint = periodicNoise(table, u, v, 24, 24);

        let cr = br;
        let cg = bg;
        let cb = bb;

        if (pattern === "plaid") {
          const bandU = modInt(ix, 16);
          const bandV = modInt(iy, 16);
          const inWarpBand = bandU < 4 || (bandU >= 8 && bandU < 10);
          const inWeftBand = bandV < 4 || (bandV >= 8 && bandV < 10);
          const mixWeight = warpTop ? (inWarpBand ? 0.72 : 0.15) : (inWeftBand ? 0.72 : 0.15);
          const darkCross = bandU >= 12 && bandU < 14 && bandV >= 12 && bandV < 14 ? 0.72 : 1;
          cr = lerp(br, ar, mixWeight) * darkCross;
          cg = lerp(bg, ag, mixWeight) * darkCross;
          cb = lerp(bb, ab, mixWeight) * darkCross;
        } else if (pattern === "stripe") {
          const bandU = modInt(ix, 12);
          const stripeMix = bandU < 3 ? 0.85 : bandU === 5 ? 0.5 : 0;
          cr = lerp(br, ar, stripeMix);
          cg = lerp(bg, ag, stripeMix);
          cb = lerp(bb, ab, stripeMix);
        } else if (pattern === "herringbone") {
          const chevronPeriod = 8;
          const half = 4;
          const col = modInt(ix, chevronPeriod);
          const dir = col < half ? 1 : -1;
          const twill = modInt(iy + dir * col, 4);
          const herringboneAccent = twill < 2 ? 0.65 : 0.08;
          cr = lerp(br, ar, herringboneAccent);
          cg = lerp(bg, ag, herringboneAccent);
          cb = lerp(bb, ab, herringboneAccent);
        } else {
          const threadVar = warpTop ? 1.03 : 0.94;
          cr = br * threadVar;
          cg = bg * threadVar;
          cb = bb * threadVar;
        }

        const yarnHeight = warpTop ? 0.35 + crownX * 0.65 : 0.35 + crownY * 0.65;
        const weaveShade = 0.74 + yarnHeight * 0.32 + (slub - 0.5) * 0.12 + (lint - 0.5) * 0.06;

        sample.r = cr * weaveShade;
        sample.g = cg * weaveShade;
        sample.b = cb * weaveShade;
        sample.roughness = clamp(
          targetRoughness + (0.76 - yarnHeight) * 0.16 + (slub - 0.5) * 0.08,
          0.55,
          0.98,
        );
        sample.bump = clamp(0.18 + yarnHeight * 0.72 + (slub - 0.5) * 0.16, 0, 1);
      } else if (kind === "plastic") {
        sampleWorley(worleyPlastic!, u, v, worleyOut);
        const stipple = periodicFbm(table, u, v, 24, 24, 3);
        const glossPatch = periodicFbm(table, u, v, 3, 3, 2);
        const cellDome = clamp(1 - worleyOut.d1 * 1.4, 0, 1);
        const grain = cellDome * 0.45 + stipple * 0.55;

        const tone = 0.93 + (glossPatch - 0.5) * 0.09 + (grain - 0.5) * 0.07;
        sample.r = br * tone;
        sample.g = bg * tone;
        sample.b = bb * tone;
        sample.roughness = clamp(
          targetRoughness + (glossPatch - 0.5) * 0.22 + (0.5 - grain) * 0.1,
          0.22,
          0.86,
        );
        sample.bump = clamp(0.28 + grain * 0.52, 0, 1);
      } else if (kind === "concrete") {
        sampleWorley(worleyConcrete!, u, v, worleyOut);
        const macroCloud = periodicFbm(table, u, v, 3, 3, 3);
        const grit = periodicFbm(table, u, v, 12, 12, 3);
        const rainStreak = periodicNoise(table, u, v, 16, 3);
        const pitNoise = periodicNoise(table, u, v, 16, 16);
        const pit = Math.max(
          smoothstep(0.76, 0.92, pitNoise),
          1 - smoothstep(0.0, 0.18, worleyOut.d1 + worleyOut.tone * 0.12),
        );

        const streakDark = smoothstep(0.45, 0.85, rainStreak) * 0.1;
        const aggTone = 0.84 + (macroCloud - 0.5) * 0.26 + (grit - 0.5) * 0.22 - streakDark - pit * 0.24;
        const mineralTint = (grit - 0.5) * 12;

        sample.r = br * aggTone + mineralTint;
        sample.g = bg * aggTone + mineralTint * 0.4;
        sample.b = bb * aggTone - mineralTint * 0.5;
        sample.roughness = clamp(
          targetRoughness + (0.5 - macroCloud) * 0.16 + (pit - 0.06) * 0.12 + (grit - 0.5) * 0.12,
          0.55,
          0.98,
        );
        sample.bump = clamp(0.45 + grit * 0.35 + macroCloud * 0.15 - pit * 0.58, 0, 1);
      } else if (kind === "cardboard") {
        const flute = 0.5 + 0.5 * Math.sin(u * 28 * Math.PI * 2);
        const pulp = periodicFbm(table, u, v, 5, 5, 3);
        const fiberA = periodicNoise(table, u, v, 32, 8);
        const fiberB = periodicNoise(table, u, v, 12, 36);
        const darkFleck = smoothstep(0.79, 0.91, fiberA);
        const paleFleck = smoothstep(0.81, 0.93, fiberB);

        const tone = 0.88 + (pulp - 0.5) * 0.18 + (flute - 0.5) * 0.08 - darkFleck * 0.18 + paleFleck * 0.12;
        sample.r = br * tone + paleFleck * 8;
        sample.g = bg * tone + paleFleck * 5;
        sample.b = bb * tone - darkFleck * 6;
        sample.roughness = clamp(
          targetRoughness + (pulp - 0.5) * 0.12 + darkFleck * 0.08,
          0.68,
          0.98,
        );
        sample.bump = clamp(0.32 + flute * 0.36 + (pulp - 0.5) * 0.24 + (fiberA - 0.5) * 0.18, 0, 1);
      } else if (kind === "rubber") {
        sampleWorley(worleyRubber!, u, v, worleyOut);
        const macro = periodicFbm(table, u, v, 4, 4, 2);
        const crumb = periodicFbm(table, u, v, 24, 24, 3);
        const scuff = smoothstep(0.62, 0.86, periodicNoise(table, u, v, 4, 18));
        const pebble = clamp(1 - worleyOut.d1 * 1.45, 0, 1);

        const tone = 0.86 + (macro - 0.5) * 0.18 + (crumb - 0.5) * 0.16 + scuff * 0.18;
        sample.r = br * tone + scuff * 8;
        sample.g = bg * tone + scuff * 8;
        sample.b = bb * tone + scuff * 8;
        sample.roughness = clamp(
          targetRoughness + (0.5 - pebble) * 0.14 - (scuff - 0.12) * 0.18 + (macro - 0.5) * 0.12,
          0.45,
          0.98,
        );
        sample.bump = clamp(0.28 + pebble * 0.42 + crumb * 0.25 - scuff * 0.12, 0, 1);
      } else if (kind === "leather") {
        const warpU = u + (periodicFbm(table, u, v, 6, 6, 2) - 0.5) * 0.045;
        const warpV = v + (periodicFbm(table, u + 0.37, v + 0.19, 6, 6, 2) - 0.5) * 0.045;
        sampleWorley(worleyLeather!, warpU, warpV, worleyOut);

        const edge = worleyOut.d2 - worleyOut.d1;
        const pebbleDome = smoothstep(0.02, 0.26, edge);
        const hideMottle = periodicFbm(table, u, v, 3, 3, 3);
        const creaseWave = periodicNoise(table, u + v * 0.4, v, 6, 12);
        const crease = 1 - smoothstep(0.42, 0.56, Math.abs(creaseWave - 0.5) * 2);

        const tone = 0.78 + pebbleDome * 0.24 + (hideMottle - 0.5) * 0.2 + (worleyOut.tone - 0.5) * 0.08 - crease * 0.12;
        sample.r = br * tone + (pebbleDome - 0.5) * 8;
        sample.g = bg * tone + (pebbleDome - 0.5) * 4;
        sample.b = bb * tone;
        sample.roughness = clamp(
          targetRoughness + (0.65 - pebbleDome) * 0.28 + (crease - 0.1) * 0.1 + (hideMottle - 0.5) * 0.08,
          0.26,
          0.92,
        );
        sample.bump = clamp(0.16 + pebbleDome * 0.68 - crease * 0.24, 0, 1);
      } else if (kind === "paper") {
        const pulp = periodicFbm(table, u, v, 4, 4, 3);
        const fiberH = periodicNoise(table, u, v, 16, 48);
        const fiberV = periodicNoise(table, u, v, 48, 16);
        const flecks = periodicNoise(table, u, v, 48, 48);
        const darkSpeck = smoothstep(0.86, 0.95, flecks);

        const tone = 0.94 + (pulp - 0.5) * 0.1 + (fiberH - 0.5) * 0.05 + (fiberV - 0.5) * 0.05 - darkSpeck * 0.1;
        sample.r = br * tone;
        sample.g = bg * tone;
        sample.b = bb * tone - darkSpeck * 5;
        sample.roughness = clamp(
          targetRoughness + (pulp - 0.5) * 0.1 + (0.5 - fiberH) * 0.06,
          0.7,
          0.98,
        );
        sample.bump = clamp(0.38 + (pulp - 0.5) * 0.24 + (fiberH + fiberV - 1) * 0.28, 0, 1);
      } else if (kind === "plaster") {
        const trowel = periodicFbm(table, u, v, 3, 3, 3);
        const sand = periodicFbm(table, u, v, 16, 16, 3);
        const subtleBrush = periodicNoise(table, u, v, 8, 24);
        const tone = 0.91 + (trowel - 0.5) * 0.14 + (sand - 0.5) * 0.09 + (subtleBrush - 0.5) * 0.05;
        sample.r = br * tone;
        sample.g = bg * tone;
        sample.b = bb * tone;
        sample.roughness = clamp(
          targetRoughness + (0.5 - trowel) * 0.14 + (sand - 0.5) * 0.1,
          0.62,
          0.98,
        );
        sample.bump = clamp(0.35 + trowel * 0.34 + (sand - 0.5) * 0.35, 0, 1);
      } else {
        const kilnCloud = periodicFbm(table, u, v, 4, 4, 3);
        const wheelWarp = periodicNoise(table, u, v, 4, 8);
        const wheelBand = 0.5 + 0.5 * Math.sin((v * 14 + wheelWarp * 0.25) * Math.PI * 2);
        const speck = smoothstep(0.91, 0.97, periodicNoise(table, u, v, 32, 32));

        const tone = 0.95 + (kilnCloud - 0.5) * 0.09 + (wheelBand - 0.5) * 0.03 - speck * 0.18;
        sample.r = br * tone;
        sample.g = bg * tone;
        sample.b = bb * tone;
        sample.roughness = clamp(
          targetRoughness + (kilnCloud - 0.5) * 0.12 + speck * 0.14,
          0.12,
          0.65,
        );
        sample.bump = clamp(0.42 + wheelBand * 0.18 + (kilnCloud - 0.5) * 0.2, 0, 1);
      }

      writeAlbedoPixel(albedo, pIdx, sample.r, sample.g, sample.b, minChan, maxChan);
      writeGrayPixel(roughness, pIdx, sample.roughness);
      writeGrayPixel(bump, pIdx, sample.bump);
    }
  }

  return { albedo, roughness, bump };
}

function buildCanvasTexture(
  res: number,
  pixels: Uint8ClampedArray,
  srgb: boolean,
): THREE.CanvasTexture {
  const canvas: CanvasLike = createCanvas(res, res);
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(res, res);
    img.data.set(pixels);
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  trackedTextures.add(tex);
  markCachedMaterialTexture(tex);
  return tex;
}

function cloneTextureWithRepeat(
  base: THREE.Texture,
  rx: number,
  ry: number,
): THREE.Texture {
  const prevSourceVersion = base.source.version;
  const cloned = base.clone();
  cloned.wrapS = THREE.RepeatWrapping;
  cloned.wrapT = THREE.RepeatWrapping;
  cloned.anisotropy = 8;
  cloned.repeat.set(rx, ry);
  if (prevSourceVersion > 0) {
    base.source.version = prevSourceVersion;
  }
  trackedTextures.add(cloned);
  markCachedMaterialTexture(cloned);
  return cloned;
}

const repeatBaseTextureMap = new WeakMap<THREE.CanvasTexture, THREE.CanvasTexture>();

function cloneCanvasWithRepeat(
  base: THREE.CanvasTexture,
  rx: number,
  ry: number,
): THREE.CanvasTexture {
  const cloned = cloneTextureWithRepeat(base, rx, ry) as THREE.CanvasTexture;
  repeatBaseTextureMap.set(cloned, base);
  return cloned;
}

function parseRepeat(opts: PbrMaterialOptions): [number, number] {
  const rx = opts.repeat && Number.isFinite(opts.repeat[0]) ? opts.repeat[0] : 1;
  const ry = opts.repeat && Number.isFinite(opts.repeat[1]) ? opts.repeat[1] : 1;
  return [rx, ry];
}

function getBundledRepeated(name: BundledTextureName, rx: number, ry: number): THREE.Texture | null {
  const base = bundledTextures.get(name);
  if (!base) return null;
  if (rx === 1 && ry === 1) return base;
  const key = `${name}|${rx}x${ry}`;
  let cached = bundledRepeatCache.get(key);
  if (!cached) {
    cached = cloneTextureWithRepeat(base, rx, ry);
    bundledRepeatCache.set(key, cached);
  }
  return cached;
}

function applyBundledToMaterial(
  mat: THREE.MeshStandardMaterial,
  kind: MaterialKind,
  opts: PbrMaterialOptions,
): boolean {
  const spec = MATERIAL_SPECS[kind];
  const [rx, ry] = parseRepeat(opts);
  const hasColor = opts.color !== undefined;
  const minChan = 0x28;
  const maxChan = spec.isMetal ? 0xe4 : 0xd8;
  const baseRgb = srgbToRgb255(opts.color ?? spec.defaultColor, minChan, maxChan);

  if (kind === "wood") {
    const c = new THREE.Color().setRGB(baseRgb[0] / 255, baseRgb[1] / 255, baseRgb[2] / 255, THREE.SRGBColorSpace);
    const useDark = hasColor && c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722 < 0.14;
    const prefix = useDark ? "dark_wood" : "oak_wood";
    const diff = getBundledRepeated(`${prefix}_diff`, rx, ry);
    const nor = getBundledRepeated(`${prefix}_nor`, rx, ry);
    const arm = getBundledRepeated(`${prefix}_arm`, rx, ry);
    if (!diff || !nor || !arm) return false;

    mat.map = diff;
    mat.normalMap = nor;
    mat.normalScale.set(0.85, 0.85);
    mat.roughnessMap = arm;
    mat.aoMap = arm;
    mat.aoMapIntensity = 0.65;
    mat.bumpMap = null;
    mat.roughness = opts.roughness !== undefined ? clamp(opts.roughness / 0.65, 0.25, 1.35) : 1.0;
    mat.color = hasColor ? rgbTupleToColor(baseRgb, 0.45) : new THREE.Color(0xffffff);
    mat.needsUpdate = true;
    return true;
  }

  if (kind === "metal") {
    const diff = getBundledRepeated("brushed_steel_diff", rx, ry);
    const nor = getBundledRepeated("brushed_steel_nor", rx, ry);
    if (!diff || !nor) return false;

    mat.map = diff;
    mat.normalMap = nor;
    mat.normalScale.set(0.55, 0.55);
    mat.bumpMap = null;
    mat.roughnessMap = null;
    mat.roughness = clamp(opts.roughness ?? spec.defaultRoughness, 0.12, 0.95);
    mat.metalness = clamp(opts.metalness ?? spec.defaultMetalness, 0, 1);
    mat.color = hasColor ? rgbTupleToColor(baseRgb, 0.2) : new THREE.Color(0xd8dce0);
    mat.needsUpdate = true;
    return true;
  }

  if (kind === "paintedMetal") {
    const nor = getBundledRepeated("brushed_steel_nor", rx, ry);
    if (!nor) return false;

    mat.normalMap = nor;
    mat.normalScale.set(0.28, 0.28);
    mat.bumpMap = null;
    mat.color = new THREE.Color(0xffffff);
    mat.needsUpdate = true;
    return true;
  }

  if (kind === "fabric") {
    const nor = getBundledRepeated("woven_fabric_nor", rx, ry);
    if (!nor) return false;
    const pattern = opts.pattern ?? "plain";
    mat.normalMap = nor;
    mat.normalScale.set(0.8, 0.8);
    mat.bumpMap = null;
    if (pattern === "plain") {
      const diff = getBundledRepeated("woven_fabric_diff", rx, ry);
      if (!diff) return false;
      mat.map = diff;
      mat.color = rgbTupleToColor(baseRgb, 0.12);
      if (!mat.roughnessMap) {
        mat.roughness = clamp(opts.roughness ?? spec.defaultRoughness, 0.12, 0.98);
      }
    }
    mat.needsUpdate = true;
    return true;
  }

  if (kind === "concrete") {
    const diff = getBundledRepeated("concrete_diff", rx, ry);
    const nor = getBundledRepeated("concrete_nor", rx, ry);
    const arm = getBundledRepeated("concrete_arm", rx, ry);
    if (!diff || !nor || !arm) return false;

    mat.map = diff;
    mat.normalMap = nor;
    mat.normalScale.set(1.0, 1.0);
    mat.roughnessMap = arm;
    mat.aoMap = arm;
    mat.aoMapIntensity = 0.7;
    mat.bumpMap = null;
    mat.roughness = opts.roughness !== undefined ? clamp(opts.roughness / 0.85, 0.3, 1.2) : 1.0;
    mat.color = hasColor ? rgbTupleToColor(baseRgb, 0.25) : new THREE.Color(0xebe8e2);
    mat.needsUpdate = true;
    return true;
  }

  if (kind === "cardboard") {
    const diff = getBundledRepeated("cardboard_kraft_diff", rx, ry);
    const nor = getBundledRepeated("cardboard_kraft_nor", rx, ry);
    if (!diff || !nor) return false;

    mat.map = diff;
    mat.normalMap = nor;
    mat.normalScale.set(0.75, 0.75);
    mat.bumpMap = null;
    if (!mat.roughnessMap) {
      mat.roughness = clamp(opts.roughness ?? spec.defaultRoughness, 0.12, 0.98);
    }
    mat.color = hasColor ? rgbTupleToColor(baseRgb, 0.45) : new THREE.Color(0xffffff);
    mat.needsUpdate = true;
    return true;
  }

  if (kind === "rubber") {
    const diff = getBundledRepeated("asphalt_diff", rx, ry);
    const nor = getBundledRepeated("asphalt_nor", rx, ry);
    const arm = getBundledRepeated("asphalt_arm", rx, ry);
    if (!diff || !nor || !arm) return false;

    mat.map = diff;
    mat.normalMap = nor;
    mat.normalScale.set(0.9, 0.9);
    mat.roughnessMap = arm;
    mat.aoMap = arm;
    mat.aoMapIntensity = 0.7;
    mat.bumpMap = null;
    mat.roughness = opts.roughness !== undefined ? clamp(opts.roughness / 0.85, 0.3, 1.2) : 1.0;
    mat.color = hasColor ? rgbTupleToColor(baseRgb, 0.18) : new THREE.Color(0x52565c);
    mat.needsUpdate = true;
    return true;
  }

  if (kind === "leather") {
    const diff = getBundledRepeated("leather_grain_diff", rx, ry);
    const nor = getBundledRepeated("leather_grain_nor", rx, ry);
    if (!diff || !nor) return false;

    mat.map = diff;
    mat.normalMap = nor;
    mat.normalScale.set(0.9, 0.9);
    mat.bumpMap = null;
    if (!mat.roughnessMap) {
      mat.roughness = clamp(opts.roughness ?? spec.defaultRoughness, 0.12, 0.98);
    }
    mat.color = hasColor ? rgbTupleToColor(baseRgb, 0.45) : new THREE.Color(0xffffff);
    mat.needsUpdate = true;
    return true;
  }

  if (kind === "plaster") {
    const diff = getBundledRepeated("plaster_diff", rx, ry);
    const nor = getBundledRepeated("plaster_nor", rx, ry);
    const arm = getBundledRepeated("plaster_arm", rx, ry);
    if (!diff || !nor || !arm) return false;

    mat.map = diff;
    mat.normalMap = nor;
    mat.normalScale.set(0.8, 0.8);
    mat.roughnessMap = arm;
    mat.aoMap = arm;
    mat.aoMapIntensity = 0.6;
    mat.bumpMap = null;
    mat.roughness = opts.roughness !== undefined ? clamp(opts.roughness / 0.85, 0.3, 1.2) : 1.0;
    mat.color = hasColor ? rgbTupleToColor(baseRgb, 0.25) : new THREE.Color(0xf0ece4);
    mat.needsUpdate = true;
    return true;
  }

  return false;
}

function bundledNamesForMaterial(kind: MaterialKind, opts: PbrMaterialOptions): BundledTextureName[] {
  if (kind === "wood") {
    const spec = MATERIAL_SPECS.wood;
    const baseRgb = srgbToRgb255(opts.color ?? spec.defaultColor, 0x28, 0xd8);
    const c = new THREE.Color().setRGB(baseRgb[0] / 255, baseRgb[1] / 255, baseRgb[2] / 255, THREE.SRGBColorSpace);
    const useDark = opts.color !== undefined && c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722 < 0.14;
    const prefix = useDark ? "dark_wood" : "oak_wood";
    return [`${prefix}_diff`, `${prefix}_nor`, `${prefix}_arm`];
  }
  if (kind === "metal") return ["brushed_steel_diff", "brushed_steel_nor"];
  if (kind === "paintedMetal") return ["brushed_steel_nor"];
  if (kind === "fabric") {
    return (opts.pattern ?? "plain") === "plain"
      ? ["woven_fabric_diff", "woven_fabric_nor"]
      : ["woven_fabric_nor"];
  }
  if (kind === "concrete") return ["concrete_diff", "concrete_nor", "concrete_arm"];
  if (kind === "cardboard") return ["cardboard_kraft_diff", "cardboard_kraft_nor"];
  if (kind === "rubber") return ["asphalt_diff", "asphalt_nor", "asphalt_arm"];
  if (kind === "leather") return ["leather_grain_diff", "leather_grain_nor"];
  if (kind === "plaster") return ["plaster_diff", "plaster_nor", "plaster_arm"];
  return [];
}

function hasBundledForMaterial(kind: MaterialKind, opts: PbrMaterialOptions): boolean {
  const names = bundledNamesForMaterial(kind, opts);
  return names.length > 0 && names.every((n) => bundledTextures.has(n));
}

function loadBundledTexture(name: BundledTextureName): Promise<THREE.Texture | null> {
  const ready = bundledTextures.get(name);
  if (ready) return Promise.resolve(ready);
  if (!canLoadBundled()) return Promise.resolve(null);
  const existing = bundledLoadPromises.get(name);
  if (existing) return existing;

  const gen = cacheGeneration;
  const entry = BUNDLED_SPECS[name];
  let loaderPromise!: Promise<THREE.Texture | null>;
  loaderPromise = (async (): Promise<THREE.Texture | null> => {
    try {
      const tex = bundledTextureLoaderOverride
        ? await bundledTextureLoaderOverride(name, entry.url)
        : await (bundledLoaderInstance ??= new THREE.TextureLoader()).loadAsync(entry.url);
      if (gen !== cacheGeneration) {
        tex.dispose();
        if (bundledLoadPromises.get(name) === loaderPromise) {
          bundledLoadPromises.delete(name);
        }
        return null;
      }
      tex.colorSpace = entry.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 8;
      if (tex.source.version === 0) tex.needsUpdate = true;
      bundledTextures.set(name, tex);
      markCachedMaterialTexture(tex);
      return tex;
    } catch {
      if (bundledLoadPromises.get(name) === loaderPromise) {
        bundledLoadPromises.delete(name);
      }
      return null;
    }
  })();
  bundledLoadPromises.set(name, loaderPromise);
  return loaderPromise;
}

function evictOrphanedFallbackTexture(tex: THREE.Texture): void {
  trackedTextures.delete(tex);
  fallbackUsers.delete(tex);
  for (const [k, v] of baseMapBumpCache) {
    if (v.map === tex) v.map = null;
    if (v.bumpMap === tex) v.bumpMap = null;
    if (!v.map && !v.bumpMap) baseMapBumpCache.delete(k);
  }
  for (const [k, v] of roughnessCache) {
    if (v === tex) roughnessCache.delete(k);
  }
  for (const [k, v] of repeatTripletCache) {
    if (v.map === tex) v.map = null;
    if (v.roughnessMap === tex) v.roughnessMap = null;
    if (v.bumpMap === tex) v.bumpMap = null;
    if (!v.map && !v.roughnessMap && !v.bumpMap) repeatTripletCache.delete(k);
  }
  tex.dispose();
}

function materialStillUsesFallback(
  mat: THREE.MeshStandardMaterial,
  tex: THREE.CanvasTexture,
): boolean {
  const slots = [mat.map, mat.roughnessMap, mat.bumpMap];
  for (const slot of slots) {
    if (slot === tex) return true;
    if (slot instanceof THREE.CanvasTexture && repeatBaseTextureMap.get(slot) === tex) {
      return true;
    }
  }
  return false;
}

function releaseFallbackFromMaterial(
  mat: THREE.MeshStandardMaterial,
  fallbackTexs: Iterable<THREE.CanvasTexture>,
  forceRelease = false,
): void {
  for (const tex of fallbackTexs) {
    if (!forceRelease && materialStillUsesFallback(mat, tex)) continue;
    const users = fallbackUsers.get(tex);
    if (!users) continue;
    for (const ref of users) {
      const target = ref.deref();
      if (!target || target === mat || disposedMaterials.has(target)) users.delete(ref);
    }
    if (users.size === 0 && !pendingUpgrades.some((p) => p.fallbackTexs.includes(tex))) {
      evictOrphanedFallbackTexture(tex);
    }
  }
}

function ensureDisposeReleaseHook(mat: THREE.MeshStandardMaterial): void {
  if (disposeHookedMaterials.has(mat)) return;
  disposeHookedMaterials.add(mat);
  mat.addEventListener("dispose", () => {
    releaseDisposedMaterial(mat);
  });
}

export function releaseDisposedMaterial(mat: THREE.MeshStandardMaterial): void {
  disposedMaterials.add(mat);
  const candidates = new Set<THREE.CanvasTexture>(collectFallbackTextures(mat));
  for (let i = pendingUpgrades.length - 1; i >= 0; i--) {
    const item = pendingUpgrades[i]!;
    if (item.matRef.deref() === mat) {
      pendingUpgrades.splice(i, 1);
      for (const tex of item.fallbackTexs) candidates.add(tex);
    }
  }
  releaseFallbackFromMaterial(mat, candidates, true);
}

function flushPendingUpgrades(): void {
  for (let i = pendingUpgrades.length - 1; i >= 0; i--) {
    const item = pendingUpgrades[i]!;
    const mat = item.matRef.deref();
    if (!mat || disposedMaterials.has(mat)) {
      pendingUpgrades.splice(i, 1);
      for (const tex of item.fallbackTexs) {
        const users = fallbackUsers.get(tex);
        if (!users) continue;
        for (const ref of users) {
          const target = ref.deref();
          if (!target || target === mat || disposedMaterials.has(target)) users.delete(ref);
        }
        if (users.size === 0 && !pendingUpgrades.some((p) => p.fallbackTexs.includes(tex))) {
          evictOrphanedFallbackTexture(tex);
        }
      }
      continue;
    }
    if (!hasBundledForMaterial(item.kind, item.opts)) continue;
    if (applyBundledToMaterial(mat, item.kind, item.opts)) {
      pendingUpgrades.splice(i, 1);
      releaseFallbackFromMaterial(mat, item.fallbackTexs);
    }
  }
}

function preloadKindTextures(kind: MaterialKind, opts: PbrMaterialOptions): Promise<void> {
  if (!canLoadBundled()) return Promise.resolve();
  const names = bundledNamesForMaterial(kind, opts);
  if (names.length === 0) return Promise.resolve();
  return Promise.all(names.map((n) => loadBundledTexture(n))).then(() => {
    flushPendingUpgrades();
  });
}

export function preloadPropTextures(): Promise<void> {
  if (!canLoadBundled()) return Promise.resolve();
  if (preloadPromise) return preloadPromise;

  const names = Object.keys(BUNDLED_SPECS) as BundledTextureName[];
  const pending = Promise.all(names.map((name) => loadBundledTexture(name))).then((results) => {
    flushPendingUpgrades();
    if (results.some((tex) => tex === null) && preloadPromise === pending) {
      preloadPromise = null;
    }
  });
  preloadPromise = pending;

  return pending;
}

export function getBundledTexture(name: BundledTextureName): THREE.Texture | null {
  return bundledTextures.get(name) ?? null;
}

export function getBundledTextureUrl(name: BundledTextureName): string {
  return BUNDLED_SPECS[name].url;
}

export function whenBundledTextureReady(
  name: BundledTextureName,
  onReady: (texture: THREE.Texture) => void,
): void {
  const cached = bundledTextures.get(name);
  if (cached) {
    onReady(cached);
    return;
  }
  if (!canLoadBundled()) return;
  const gen = cacheGeneration;
  void loadBundledTexture(name).then((loaded) => {
    if (loaded && gen === cacheGeneration) onReady(loaded);
  });
}

function getOrCreateTriplet(
  kind: MaterialKind,
  opts: PbrMaterialOptions,
): { triplet: ResolvedTriplet; baseRgb: RgbTuple; targetRoughness: number; metalness: number; bumpScale: number } {
  const spec = MATERIAL_SPECS[kind];
  const minChan = 0x28;
  const maxChan = spec.isMetal ? 0xe4 : 0xd8;

  const res = Math.max(16, Math.min(2048, Math.round(opts.resolution ?? 256)));
  const seed = Math.trunc(opts.seed ?? 1) >>> 0;
  const pattern: PatternKind = opts.pattern ?? "plain";
  const targetRoughness = clamp(opts.roughness ?? spec.defaultRoughness, 0.12, 0.98);
  const metalness = clamp(opts.metalness ?? spec.defaultMetalness, 0, 1);
  const bumpScale = opts.bumpScale ?? spec.defaultBumpScale;

  const baseRgb = srgbToRgb255(opts.color ?? spec.defaultColor, minChan, maxChan);
  const accentRgb =
    opts.accentColor !== undefined
      ? srgbToRgb255(opts.accentColor, minChan, maxChan)
      : deriveAccentRgb(baseRgb, minChan, maxChan);

  const hexColor = toNormalizedHex(baseRgb);
  const accentHex = toNormalizedHex(accentRgb);
  const roughnessKey = Math.round(targetRoughness * 100);

  const mapBumpKey = `${kind}|${hexColor}|${pattern}|${accentHex}|${seed}|${res}`;
  const tripletKey = `${mapBumpKey}|r${roughnessKey}`;

  let mapBump = baseMapBumpCache.get(mapBumpKey);
  let roughnessMap = roughnessCache.get(tripletKey);
  const needBump = !hasBundledForMaterial(kind, opts);

  if (!mapBump?.map || (needBump && !mapBump?.bumpMap) || !roughnessMap) {
    const generated = generatePixels(
      kind,
      res,
      baseRgb,
      accentRgb,
      pattern,
      seed,
      targetRoughness,
    );
    if (!mapBump) {
      mapBump = {
        map: buildCanvasTexture(res, generated.albedo, true),
        bumpMap: needBump ? buildCanvasTexture(res, generated.bump, false) : null,
      };
      baseMapBumpCache.set(mapBumpKey, mapBump);
    } else {
      if (!mapBump.map) {
        mapBump.map = buildCanvasTexture(res, generated.albedo, true);
      }
      if (needBump && !mapBump.bumpMap) {
        mapBump.bumpMap = buildCanvasTexture(res, generated.bump, false);
      }
    }
    if (!roughnessMap) {
      roughnessMap = buildCanvasTexture(res, generated.roughness, false);
      roughnessCache.set(tripletKey, roughnessMap);
    }
  }

  const baseMap = mapBump.map!;
  const baseBump = needBump ? mapBump.bumpMap : null;

  const [rx, ry] = parseRepeat(opts);
  if (rx === 1 && ry === 1) {
    return {
      triplet: {
        map: baseMap,
        roughnessMap,
        bumpMap: baseBump,
      },
      baseRgb,
      targetRoughness,
      metalness,
      bumpScale,
    };
  }

  const repeatKey = `${tripletKey}|${rx}x${ry}`;
  let repeatTriplet = repeatTripletCache.get(repeatKey);
  if (!repeatTriplet) {
    repeatTriplet = {
      map: cloneCanvasWithRepeat(baseMap, rx, ry),
      roughnessMap: cloneCanvasWithRepeat(roughnessMap, rx, ry),
      bumpMap: baseBump ? cloneCanvasWithRepeat(baseBump, rx, ry) : null,
    };
    repeatTripletCache.set(repeatKey, repeatTriplet);
  } else {
    if (!repeatTriplet.map) {
      repeatTriplet.map = cloneCanvasWithRepeat(baseMap, rx, ry);
    }
    if (!repeatTriplet.roughnessMap) {
      repeatTriplet.roughnessMap = cloneCanvasWithRepeat(roughnessMap, rx, ry);
    }
    if (needBump && !repeatTriplet.bumpMap && baseBump) {
      repeatTriplet.bumpMap = cloneCanvasWithRepeat(baseBump, rx, ry);
    }
  }

  const repMap = repeatTriplet.map!;
  const repRough = repeatTriplet.roughnessMap!;
  return {
    triplet: {
      map: repMap,
      roughnessMap: repRough,
      bumpMap: needBump ? repeatTriplet.bumpMap : null,
    },
    baseRgb,
    targetRoughness,
    metalness,
    bumpScale,
  };
}

function registerFallbackUsers(mat: THREE.MeshStandardMaterial, texs: THREE.CanvasTexture[]): void {
  if (disposedMaterials.has(mat)) return;
  ensureDisposeReleaseHook(mat);
  for (const tex of texs) {
    let set = fallbackUsers.get(tex);
    if (!set) {
      set = new Set();
      fallbackUsers.set(tex, set);
    }
    let already = false;
    for (const ref of set) {
      const target = ref.deref();
      if (!target) set.delete(ref);
      else if (target === mat) already = true;
    }
    if (!already) set.add(new WeakRef(mat));
  }
}

function collectFallbackTexturesFromSlots(
  slots: Array<THREE.Texture | null | undefined>,
  onlyTracked = false,
): THREE.CanvasTexture[] {
  const seen = new Set<THREE.CanvasTexture>();
  const out: THREE.CanvasTexture[] = [];
  const add = (t: THREE.Texture | null | undefined) => {
    if (!(t instanceof THREE.CanvasTexture)) return;
    if ((!onlyTracked || fallbackUsers.has(t)) && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
    const base = repeatBaseTextureMap.get(t);
    if (base && (!onlyTracked || fallbackUsers.has(base)) && !seen.has(base)) {
      seen.add(base);
      out.push(base);
    }
  };
  for (const slot of slots) add(slot);
  return out;
}

function collectFallbackTextures(mat: THREE.MeshStandardMaterial): THREE.CanvasTexture[] {
  return collectFallbackTexturesFromSlots([mat.map, mat.roughnessMap, mat.bumpMap]);
}

export function registerFallbackTextureUser(
  target: THREE.MeshStandardMaterial,
  ...extraTextures: Array<THREE.Texture | null | undefined>
): void {
  const texs = collectFallbackTexturesFromSlots(
    [target.map, target.roughnessMap, target.bumpMap, ...extraTextures],
    true,
  );
  if (texs.length > 0) {
    registerFallbackUsers(target, texs);
  }
}

export function cancelPendingTextureUpgrade(
  mat: THREE.MeshStandardMaterial,
  opts?: { disposed?: boolean },
): void {
  if (opts?.disposed) {
    releaseDisposedMaterial(mat);
    return;
  }
  const candidates = new Set<THREE.CanvasTexture>();
  for (let i = pendingUpgrades.length - 1; i >= 0; i--) {
    const item = pendingUpgrades[i]!;
    if (item.matRef.deref() === mat) {
      pendingUpgrades.splice(i, 1);
      for (const tex of item.fallbackTexs) candidates.add(tex);
    }
  }
  if (candidates.size > 0) {
    releaseFallbackFromMaterial(mat, candidates, false);
  }
}

export interface BorrowPbrDetailOptions {
  roughnessMap?: boolean;
  bumpScale?: number;
  bumpScaleMultiplier?: number;
  fallbackRoughness?: number;
}

export function borrowPbrDetailMaps(
  target: THREE.MeshStandardMaterial,
  src: THREE.MeshStandardMaterial,
  opts: BorrowPbrDetailOptions = {},
): void {
  if (src.normalMap) {
    target.normalMap = src.normalMap;
    target.normalScale.copy(src.normalScale);
  }
  if (src.bumpMap) {
    target.bumpMap = src.bumpMap;
    target.bumpScale =
      opts.bumpScale !== undefined
        ? opts.bumpScale
        : src.bumpScale * (opts.bumpScaleMultiplier ?? 1);
  } else {
    target.bumpMap = null;
  }
  if (opts.roughnessMap) {
    if (src.roughnessMap) {
      target.roughnessMap = src.roughnessMap;
      target.roughness = 1.0;
    } else {
      target.roughnessMap = null;
      target.roughness = opts.fallbackRoughness ?? src.roughness;
    }
  }
  registerFallbackTextureUser(target);
}

function attachBundledOrQueue(
  mat: THREE.MeshStandardMaterial,
  kind: MaterialKind,
  opts: PbrMaterialOptions,
): void {
  if (disposedMaterials.has(mat)) return;
  if (bundledNamesForMaterial(kind, opts).length === 0) return;
  if (hasBundledForMaterial(kind, opts) && applyBundledToMaterial(mat, kind, opts)) {
    registerFallbackTextureUser(mat);
    return;
  }
  if (canLoadBundled()) {
    const fallbackTexs = collectFallbackTextures(mat);
    if (fallbackTexs.length > 0) {
      registerFallbackUsers(mat, fallbackTexs);
      pendingUpgrades.push({ matRef: new WeakRef(mat), kind, opts, fallbackTexs });
    }
    void preloadKindTextures(kind, opts);
  }
}

const FULL_BUNDLED_KINDS = new Set<MaterialKind>([
  "wood",
  "metal",
  "concrete",
  "cardboard",
  "rubber",
  "leather",
  "plaster",
]);

function normColorKey(c: THREE.ColorRepresentation | undefined): string {
  if (c === undefined) return "";
  return new THREE.Color(c).getHexString();
}

function materialFlyweightKey(kind: MaterialKind, opts: PbrMaterialOptions): string {
  const [rx, ry] = parseRepeat(opts);
  const res = Math.max(16, Math.min(2048, Math.round(opts.resolution ?? 256)));
  const seed = Math.trunc(opts.seed ?? 1) >>> 0;
  return [
    kind,
    normColorKey(opts.color),
    `${rx}x${ry}`,
    opts.roughness ?? "",
    opts.metalness ?? "",
    opts.bumpScale ?? "",
    seed,
    res,
    opts.clearcoat ?? "",
    opts.clearcoatRoughness ?? "",
    opts.sheen ?? "",
    normColorKey(opts.sheenColor),
    opts.sheenRoughness ?? "",
    opts.side ?? THREE.FrontSide,
    opts.pattern ?? "plain",
    normColorKey(opts.accentColor),
  ].join("|");
}

function withFlyweightCache<T extends THREE.MeshStandardMaterial>(
  kind: MaterialKind,
  opts: PbrMaterialOptions,
  build: () => T,
): T {
  if (!opts.shared || opts.unique || opts.mutable) {
    return build();
  }
  const key = materialFlyweightKey(kind, opts);
  const existing = flyweightMaterialCache.get(key) as T | undefined;
  if (existing) return existing;
  const mat = build();
  mat.userData = { ...mat.userData, shared: true, cached: true };
  flyweightMaterialCache.set(key, mat);
  return mat;
}

function createStandardPbr(kind: MaterialKind, opts: PbrMaterialOptions = {}): THREE.MeshStandardMaterial {
  return withFlyweightCache(kind, opts, () => {
    const spec = MATERIAL_SPECS[kind];
    if (FULL_BUNDLED_KINDS.has(kind) && hasBundledForMaterial(kind, opts)) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: clamp(opts.roughness ?? spec.defaultRoughness, 0.12, 0.98),
        metalness: clamp(opts.metalness ?? spec.defaultMetalness, 0, 1),
        side: opts.side ?? THREE.FrontSide,
      });
      if (applyBundledToMaterial(mat, kind, opts)) {
        return mat;
      }
    }
    const { triplet, metalness, bumpScale } = getOrCreateTriplet(kind, opts);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: triplet.map,
      roughnessMap: triplet.roughnessMap,
      bumpMap: triplet.bumpMap,
      bumpScale,
      roughness: 1.0,
      metalness,
      side: opts.side ?? THREE.FrontSide,
    });
    attachBundledOrQueue(mat, kind, opts);
    return mat;
  });
}

export function pbrWood(opts: PbrMaterialOptions = {}): THREE.MeshStandardMaterial {
  return createStandardPbr("wood", opts);
}

export function pbrMetal(opts: PbrMaterialOptions = {}): THREE.MeshStandardMaterial {
  return createStandardPbr("metal", opts);
}

export function pbrPaintedMetal(opts: PbrMaterialOptions = {}): THREE.MeshStandardMaterial {
  return createStandardPbr("paintedMetal", opts);
}

export function pbrFabric(opts: PbrMaterialOptions = {}): THREE.MeshPhysicalMaterial {
  return withFlyweightCache("fabric", opts, () => {
    const spec = MATERIAL_SPECS.fabric;
    const baseRgb = srgbToRgb255(opts.color ?? spec.defaultColor, 0x28, 0xd8);
    const sheenColor =
      opts.sheenColor !== undefined
        ? new THREE.Color(opts.sheenColor)
        : new THREE.Color().setRGB(
            clampByte(baseRgb[0] * 1.15 + 24, 0x28, 0xd8) / 255,
            clampByte(baseRgb[1] * 1.15 + 24, 0x28, 0xd8) / 255,
            clampByte(baseRgb[2] * 1.15 + 24, 0x28, 0xd8) / 255,
            THREE.SRGBColorSpace,
          );
    if ((opts.pattern ?? "plain") === "plain" && hasBundledForMaterial("fabric", opts)) {
      const mat = new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        roughness: clamp(opts.roughness ?? spec.defaultRoughness, 0.12, 0.98),
        metalness: clamp(opts.metalness ?? spec.defaultMetalness, 0, 1),
        sheen: opts.sheen ?? 0.85,
        sheenRoughness: opts.sheenRoughness ?? 0.65,
        sheenColor,
        clearcoat: opts.clearcoat ?? 0,
        clearcoatRoughness: opts.clearcoatRoughness ?? 0.5,
        side: opts.side ?? THREE.FrontSide,
      });
      if (applyBundledToMaterial(mat, "fabric", opts)) {
        return mat;
      }
    }
    const { triplet, metalness, bumpScale } = getOrCreateTriplet("fabric", opts);
    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: triplet.map,
      roughnessMap: triplet.roughnessMap,
      bumpMap: triplet.bumpMap,
      bumpScale,
      roughness: 1.0,
      metalness,
      sheen: opts.sheen ?? 0.85,
      sheenRoughness: opts.sheenRoughness ?? 0.65,
      sheenColor,
      clearcoat: opts.clearcoat ?? 0,
      clearcoatRoughness: opts.clearcoatRoughness ?? 0.5,
      side: opts.side ?? THREE.FrontSide,
    });
    attachBundledOrQueue(mat, "fabric", opts);
    return mat;
  });
}

export function pbrPlastic(opts: PbrMaterialOptions = {}): THREE.MeshStandardMaterial {
  return createStandardPbr("plastic", opts);
}

export function pbrConcrete(opts: PbrMaterialOptions = {}): THREE.MeshStandardMaterial {
  return createStandardPbr("concrete", opts);
}

export function pbrCardboard(opts: PbrMaterialOptions = {}): THREE.MeshStandardMaterial {
  return createStandardPbr("cardboard", opts);
}

export function pbrRubber(opts: PbrMaterialOptions = {}): THREE.MeshStandardMaterial {
  return createStandardPbr("rubber", opts);
}

export function pbrLeather(opts: PbrMaterialOptions = {}): THREE.MeshStandardMaterial {
  return createStandardPbr("leather", opts);
}

export function pbrPaper(opts: PbrMaterialOptions = {}): THREE.MeshStandardMaterial {
  return createStandardPbr("paper", opts);
}

export function pbrCeramic(opts: PbrMaterialOptions = {}): THREE.MeshPhysicalMaterial {
  return withFlyweightCache("ceramic", opts, () => {
    const { triplet, metalness, bumpScale } = getOrCreateTriplet("ceramic", opts);
    return new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: triplet.map,
      roughnessMap: triplet.roughnessMap,
      bumpMap: triplet.bumpMap,
      bumpScale,
      roughness: 1.0,
      metalness,
      clearcoat: opts.clearcoat ?? 0.85,
      clearcoatRoughness: opts.clearcoatRoughness ?? 0.14,
      sheen: opts.sheen ?? 0,
      sheenRoughness: opts.sheenRoughness ?? 0.5,
      side: opts.side ?? THREE.FrontSide,
    });
  });
}

export function pbrPlaster(opts: PbrMaterialOptions = {}): THREE.MeshStandardMaterial {
  return createStandardPbr("plaster", opts);
}

export function clearMaterialCache(): void {
  cacheGeneration += 1;
  for (const mat of flyweightMaterialCache.values()) {
    mat.dispose();
  }
  for (const tex of trackedTextures) {
    tex.dispose();
  }
  for (const tex of bundledTextures.values()) {
    tex.dispose();
  }
  flyweightMaterialCache.clear();
  trackedTextures.clear();
  baseMapBumpCache.clear();
  roughnessCache.clear();
  repeatTripletCache.clear();
  bundledTextures.clear();
  bundledLoadPromises.clear();
  bundledRepeatCache.clear();
  fallbackUsers.clear();
  pendingUpgrades.length = 0;
  preloadPromise = null;
  clearSharedPropCache();
}

export interface KagePbrTextureSet {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  rough: THREE.CanvasTexture;
  dispose: () => void;
}

export interface KageShojiTextureSet {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  dispose: () => void;
}

export interface KageWoodOptions {
  seed?: number;
  base?: readonly [number, number, number];
  boards?: number;
  roughByte?: number;
  relief?: number;
  size?: number;
  repeat?: readonly [number, number];
}

export interface KageStoneOptions {
  seed?: number;
  base?: readonly [number, number, number];
  moss?: number;
  relief?: number;
  size?: number;
  repeat?: readonly [number, number];
}

export interface KageLacquerOptions {
  seed?: number;
  woodSeed?: number;
  relief?: number;
  size?: number;
  repeat?: readonly [number, number];
}

export interface KageShojiOptions {
  width?: number;
  height?: number;
  cols?: number;
  rows?: number;
  paperColor?: readonly [number, number, number];
  paperAlpha?: number;
  frameColor?: readonly [number, number, number];
  relief?: number;
  repeat?: readonly [number, number];
}

function kageBlendPixel(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  const ix = x | 0;
  const iy = y | 0;
  if (ix < 0 || ix >= w || iy < 0 || iy >= h || a <= 0) return;
  const i = (iy * w + ix) * 4;
  const inv = 1 - a;
  buf[i] = clampByte(buf[i]! * inv + r * a, 0, 255);
  buf[i + 1] = clampByte(buf[i + 1]! * inv + g * a, 0, 255);
  buf[i + 2] = clampByte(buf[i + 2]! * inv + b * a, 0, 255);
  buf[i + 3] = 255;
}

function kageFillRect(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  r: number,
  g: number,
  b: number,
  a = 1,
  clipX0 = 0,
  clipX1 = w,
): void {
  const sx = Math.max(clipX0, Math.floor(x0));
  const ex = Math.min(clipX1 - 1, Math.floor(x0 + rw));
  const sy = Math.max(0, Math.floor(y0));
  const ey = Math.min(h - 1, Math.floor(y0 + rh));
  for (let y = sy; y <= ey; y++) {
    for (let x = sx; x <= ex; x++) {
      kageBlendPixel(buf, w, h, x, y, r, g, b, a);
    }
  }
}

function kageFillVStreak(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  r: number,
  g: number,
  b: number,
  peakAlpha: number,
): void {
  const sx = Math.max(0, Math.floor(x0));
  const ex = Math.min(w - 1, Math.floor(x0 + rw));
  const sy = Math.max(0, Math.floor(y0));
  const ey = Math.min(h - 1, Math.floor(y0 + rh));
  const invH = 1 / Math.max(1, rh);
  for (let y = sy; y <= ey; y++) {
    const t = (y - y0) * invH;
    const wAlpha = t < 0.3 ? t / 0.3 : (1 - t) / 0.7;
    const a = peakAlpha * Math.max(0, wAlpha);
    if (a <= 0.002) continue;
    for (let x = sx; x <= ex; x++) {
      kageBlendPixel(buf, w, h, x, y, r, g, b, a);
    }
  }
}

function kageDrawLine(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  lineWidth: number,
  r: number,
  g: number,
  b: number,
  a: number,
  clipX0 = 0,
  clipX1 = w,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
  const rad = Math.max(0.5, lineWidth * 0.5);
  const ir = Math.ceil(rad);
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const cx = x0 + dx * t;
    const cy = y0 + dy * t;
    const ix0 = Math.max(clipX0, Math.floor(cx - ir));
    const ix1 = Math.min(clipX1 - 1, Math.ceil(cx + ir));
    const iy0 = Math.max(0, Math.floor(cy - ir));
    const iy1 = Math.min(h - 1, Math.ceil(cy + ir));
    for (let y = iy0; y <= iy1; y++) {
      for (let x = ix0; x <= ix1; x++) {
        const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (dist <= rad) {
          const edgeA = a * clamp(1 - (dist - (rad - 0.8)) / 0.8, 0.25, 1);
          kageBlendPixel(buf, w, h, x, y, r, g, b, edgeA);
        }
      }
    }
  }
}

function kageFillEllipse(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rot: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  const maxR = Math.ceil(Math.max(rx, ry)) + 1;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const x0 = Math.max(0, Math.floor(cx - maxR));
  const x1 = Math.min(w - 1, Math.ceil(cx + maxR));
  const y0 = Math.max(0, Math.floor(cy - maxR));
  const y1 = Math.min(h - 1, Math.ceil(cy + maxR));
  const irx = 1 / Math.max(0.3, rx);
  const iry = 1 / Math.max(0.3, ry);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const lx = (dx * cos + dy * sin) * irx;
      const ly = (-dx * sin + dy * cos) * iry;
      if (lx * lx + ly * ly <= 1) {
        kageBlendPixel(buf, w, h, x, y, r, g, b, a);
      }
    }
  }
}

function kageFbmBuffer(w: number, h: number, seed: number, octaves = 5, baseCells = 3, contrast = 1): Uint8ClampedArray {
  const out = new Float32Array(w * h).fill(0.5);
  let cells = baseCells;
  let alpha = 1;
  for (let o = 0; o < octaves; o++) {
    const rng = createRng((seed + o * 977) >>> 0);
    const grid = new Float32Array(cells * cells);
    for (let k = 0; k < grid.length; k++) {
      grid[k] = clamp(0.5 + (rng() - 0.5) * contrast, 0, 1);
    }
    for (let y = 0; y < h; y++) {
      const gy = (y / h) * cells;
      const y0 = Math.floor(gy) % cells;
      const y1 = (y0 + 1) % cells;
      const fy = gy - Math.floor(gy);
      const sy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < w; x++) {
        const gx = (x / w) * cells;
        const x0 = Math.floor(gx) % cells;
        const x1 = (x0 + 1) % cells;
        const fx = gx - Math.floor(gx);
        const sx = fx * fx * (3 - 2 * fx);
        const a = grid[y0 * cells + x0]!;
        const b = grid[y0 * cells + x1]!;
        const c = grid[y1 * cells + x0]!;
        const d = grid[y1 * cells + x1]!;
        const v = a + (b - a) * sx + (c + (d - c) * sx - (a + (b - a) * sx)) * sy;
        const idx = y * w + x;
        if (o === 0) {
          out[idx] = v;
        } else {
          const cur = out[idx]!;
          const ov = cur < 0.5 ? 2 * cur * v : 1 - 2 * (1 - cur) * (1 - v);
          out[idx] = cur * (1 - alpha) + ov * alpha;
        }
      }
    }
    cells *= 2;
    alpha *= 0.62;
  }
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = clampByte(out[i]! * 255, 0, 255);
    rgba[i * 4] = v;
    rgba[i * 4 + 1] = v;
    rgba[i * 4 + 2] = v;
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

function kageNormalFromHeight(heightRgba: Uint8ClampedArray, w: number, h: number, strength = 2.4): Uint8ClampedArray {
  const blurred = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const ym = (y + h - 1) % h;
    const yp = (y + 1) % h;
    for (let x = 0; x < w; x++) {
      const xm = (x + w - 1) % w;
      const xp = (x + 1) % w;
      const sum =
        heightRgba[(ym * w + xm) * 4]! +
        heightRgba[(ym * w + x) * 4]! * 2 +
        heightRgba[(ym * w + xp) * 4]! +
        heightRgba[(y * w + xm) * 4]! * 2 +
        heightRgba[(y * w + x) * 4]! * 4 +
        heightRgba[(y * w + xp) * 4]! * 2 +
        heightRgba[(yp * w + xm) * 4]! +
        heightRgba[(yp * w + x) * 4]! * 2 +
        heightRgba[(yp * w + xp) * 4]!;
      blurred[y * w + x] = sum / (16 * 255);
    }
  }
  const out = new Uint8ClampedArray(w * h * 4);
  const at = (x: number, y: number) => blurred[((y + h) % h) * w + ((x + w) % w)]!;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const gy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const nx = -gx;
      const ny = gy;
      const nz = 1;
      const il = 1 / Math.hypot(nx, ny, nz);
      const i = (y * w + x) * 4;
      out[i] = clampByte((nx * il * 0.5 + 0.5) * 255, 0, 255);
      out[i + 1] = clampByte((ny * il * 0.5 + 0.5) * 255, 0, 255);
      out[i + 2] = clampByte((nz * il * 0.5 + 0.5) * 255, 0, 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

function kageBufferToCanvasTexture(
  pixels: Uint8ClampedArray,
  w: number,
  h: number,
  srgb: boolean,
  repeat?: readonly [number, number],
): THREE.CanvasTexture {
  const canvas: CanvasLike = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(w, h);
    img.data.set(pixels);
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (repeat) tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = 8;
  tex.userData.owned = true;
  tex.needsUpdate = true;
  return tex;
}

function generateKageWoodBuffers(opts: KageWoodOptions = {}): {
  w: number;
  h: number;
  col: Uint8ClampedArray;
  hgt: Uint8ClampedArray;
  rgh: Uint8ClampedArray;
} {
  const W = Math.max(64, Math.min(1024, Math.round(opts.size ?? 512)));
  const H = W;
  const col = new Uint8ClampedArray(W * H * 4);
  const hgt = new Uint8ClampedArray(W * H * 4);
  const rgh = new Uint8ClampedArray(W * H * 4);
  const rnd = createRng(opts.seed ?? 3);
  const base = opts.base ?? [30, 23, 19];
  const roughVal = opts.roughByte ?? 0xd6;

  for (let i = 0; i < W * H; i++) {
    const j = i * 4;
    col[j] = base[0];
    col[j + 1] = base[1];
    col[j + 2] = base[2];
    col[j + 3] = 255;
    hgt[j] = hgt[j + 1] = hgt[j + 2] = 128;
    hgt[j + 3] = 255;
    rgh[j] = rgh[j + 1] = rgh[j + 2] = roughVal;
    rgh[j + 3] = 255;
  }

  const nb = opts.boards === undefined ? 7 : opts.boards;
  const cuts = [0];
  if (nb > 0) {
    const ws: number[] = [];
    let sum = 0;
    for (let i = 0; i < nb; i++) {
      const v = 0.7 + rnd() * 0.6;
      ws.push(v);
      sum += v;
    }
    let acc = 0;
    for (const v of ws) {
      acc += (v / sum) * W;
      cuts.push(acc);
    }
  } else {
    cuts.push(W);
  }

  const strokePts = (
    pts: Array<[number, number]>,
    buf: Uint8ClampedArray,
    r: number,
    g: number,
    b: number,
    a: number,
    lw: number,
    cx0: number,
    cx1: number,
  ) => {
    for (let i = 1; i < pts.length; i++) {
      kageDrawLine(buf, W, H, pts[i - 1]![0], pts[i - 1]![1], pts[i]![0], pts[i]![1], lw, r, g, b, a, cx0, cx1);
    }
  };

  for (let b = 0; b < cuts.length - 1; b++) {
    const x0 = cuts[b]!;
    const x1 = cuts[b + 1]!;
    const bw = x1 - x0;
    const cx0 = Math.max(0, Math.floor(x0));
    const cx1 = Math.min(W, Math.ceil(x1));
    const tone = 0.8 + rnd() * 0.44;
    const pith = x0 + bw * (rnd() * 2.8 - 0.9);
    const d0 = bw * (0.12 + rnd() * 1.7);
    const amp = bw * (0.1 + rnd() * 0.4);
    const per = 1 + ((rnd() * 2) | 0);
    const ph = rnd() * Math.PI * 2;
    const dAt = (y: number) => d0 + Math.sin((y / H) * Math.PI * 2 * per + ph) * amp;
    const gap = (2.4 + rnd() * 5.0) * (W / 512);

    kageFillRect(col, W, H, x0, 0, bw, H, base[0] * tone, base[1] * tone, base[2] * tone, 1, cx0, cx1);

    for (let k = 1; k * gap < bw * 3.4 + d0 + amp; k++) {
      const rr = k * gap * (0.88 + rnd() * 0.24);
      const dark = 0.42 + rnd() * 0.38;
      const wide = (0.8 + rnd() * 1.9) * (W / 512);
      for (const side of [-1, 1]) {
        let pts: Array<[number, number]> = [];
        const flush = () => {
          if (pts.length >= 2) {
            strokePts(pts, col, 0, 0, 0, dark, wide, cx0, cx1);
            strokePts(pts, hgt, 0, 0, 0, dark * 0.8, wide, cx0, cx1);
            const earlyPts = pts.map(([qx, qy]): [number, number] => [qx + side * (wide + 0.6), qy]);
            strokePts(earlyPts, col, 150, 120, 96, dark * 0.3, wide * 0.7, cx0, cx1);
          }
          pts = [];
        };
        for (let y = -3; y <= H + 3; y += 3) {
          const d = dAt(y);
          const q = rr * rr - d * d;
          if (q <= 0) {
            flush();
            continue;
          }
          pts.push([pith + side * Math.sqrt(q), y]);
        }
        flush();
      }
    }

    const poreCount = Math.round(220 * (W / 512));
    for (let i = 0; i < poreCount; i++) {
      const px2 = x0 + rnd() * bw;
      const py = rnd() * H;
      const ln = (1.5 + rnd() * 6) * (W / 512);
      kageFillRect(col, W, H, px2, py, 0.7 + rnd() * 0.7, ln, 0, 0, 0, 0.1 + rnd() * 0.22, cx0, cx1);
      kageFillRect(hgt, W, H, px2, py, 0.8, ln, 0, 0, 0, 0.22, cx0, cx1);
    }

    if (rnd() > 0.55) {
      const kx = x0 + bw * (0.2 + rnd() * 0.6);
      const ky = rnd() * H;
      const kr = (2.5 + rnd() * 5) * (W / 512);
      for (let i = 5; i >= 1; i--) {
        const t = i / 5;
        kageFillEllipse(col, W, H, kx, ky, kr * t * 1.5, kr * t * 2.4, 0, 0, 0, 0, 0.32 - t * 0.14);
        kageFillEllipse(hgt, W, H, kx, ky, kr * t * 1.5, kr * t * 2.4, 0, 0, 0, 0, 0.2);
      }
    }

    for (let i = 0; i < 5; i++) {
      const sx = x0 + rnd() * bw;
      const sy = rnd() * H;
      const ln = (20 + rnd() * 120) * (W / 512);
      const pts: Array<[number, number]> = [];
      for (let y = sy; y < sy + ln; y += 6) pts.push([sx + Math.sin(y * 0.07) * 1.4, y]);
      const lw = 0.7 + rnd() * 1.2;
      strokePts(pts, col, 0, 0, 0, 0.62, lw, cx0, cx1);
      strokePts(pts, hgt, 0, 0, 0, 0.55, lw, cx0, cx1);
    }

    if (nb > 0) {
      kageFillRect(col, W, H, x1 - 1.1, 0, 2.2, H, 0, 0, 0, 0.8);
      kageFillRect(col, W, H, x1 + 1.1, 0, 1.1, H, 158, 130, 106, 0.14);
      kageFillRect(hgt, W, H, x1 - 1.3, 0, 2.6, H, 0, 0, 0, 0.85);
      kageFillRect(hgt, W, H, x1 + 1.3, 0, 1.6, H, 255, 255, 255, 0.35);
      kageFillRect(rgh, W, H, x1 - 1.6, 0, 3.2, H, 255, 255, 255, 0.5);
    }
  }

  for (let i = 0; i < 90; i++) {
    const sx = rnd() * W;
    const top = rnd() * H;
    const ln = H * (0.15 + rnd() * 0.5);
    kageFillVStreak(col, W, H, sx, top, 0.8 + rnd() * 3.4, ln, 0, 0, 0, 0.1 + rnd() * 0.16);
  }

  return { w: W, h: H, col, hgt, rgh };
}

export function createKageWoodTextures(opts: KageWoodOptions = {}): KagePbrTextureSet {
  const { w, h, col, hgt, rgh } = generateKageWoodBuffers(opts);
  const normalBuf = kageNormalFromHeight(hgt, w, h, opts.relief ?? 2.4);
  const map = kageBufferToCanvasTexture(col, w, h, true, opts.repeat);
  const normal = kageBufferToCanvasTexture(normalBuf, w, h, false, opts.repeat);
  const rough = kageBufferToCanvasTexture(rgh, w, h, false, opts.repeat);
  return {
    map,
    normal,
    rough,
    dispose: () => {
      map.dispose();
      normal.dispose();
      rough.dispose();
    },
  };
}

export function createKageStoneTextures(opts: KageStoneOptions = {}): KagePbrTextureSet {
  const W = Math.max(64, Math.min(1024, Math.round(opts.size ?? 512)));
  const H = W;
  const col = new Uint8ClampedArray(W * H * 4);
  const hgt = new Uint8ClampedArray(W * H * 4);
  const rgh = new Uint8ClampedArray(W * H * 4);
  const rnd = createRng(opts.seed ?? 17);
  const base = opts.base ?? [46, 51, 53];

  for (let i = 0; i < W * H; i++) {
    const j = i * 4;
    col[j] = base[0];
    col[j + 1] = base[1];
    col[j + 2] = base[2];
    col[j + 3] = 255;
    hgt[j] = hgt[j + 1] = hgt[j + 2] = 128;
    hgt[j + 3] = 255;
    rgh[j] = rgh[j + 1] = rgh[j + 2] = 232;
    rgh[j + 3] = 255;
  }

  const scale = W / 512;
  const speck = (
    count: number,
    r: number,
    g: number,
    b: number,
    aMin: number,
    aRange: number,
    smin: number,
    smax: number,
    hVal: number | null,
    hAlpha: number,
  ) => {
    const n = Math.round(count * scale * scale);
    for (let i = 0; i < n; i++) {
      const s = (smin + rnd() * (smax - smin)) * scale;
      const px = rnd() * W;
      const py = rnd() * H;
      const a = aMin + rnd() * aRange;
      kageFillEllipse(col, W, H, px, py, s, s * (0.55 + rnd() * 0.85), rnd() * Math.PI * 2, r, g, b, a);
      if (hVal !== null) {
        kageFillEllipse(hgt, W, H, px, py, s, s * 0.8, 0, hVal, hVal, hVal, hAlpha);
      }
    }
  };

  speck(3400, 206, 210, 204, 0.06, 0.2, 0.6, 2.8, 255, 0.13);
  speck(2000, 126, 136, 134, 0.07, 0.2, 0.8, 3.4, null, 0);
  speck(1300, 8, 10, 12, 0.14, 0.38, 0.5, 2.4, 0, 0.16);

  for (let i = 0; i < 220; i++) {
    const py = rnd() * H;
    const px = rnd() * W;
    const len = (5 + rnd() * 24) * scale;
    const ang = -0.26 + rnd() * 0.52;
    const dx = Math.cos(ang) * len;
    const dy = Math.sin(ang) * len;
    const nx = -Math.sin(ang) * 1.5;
    const ny = Math.cos(ang) * 1.5;
    kageDrawLine(col, W, H, px, py, px + dx, py + dy, 1.5, 0, 0, 0, 0.22);
    kageDrawLine(col, W, H, px + nx, py + ny, px + dx + nx, py + dy + ny, 1.0, 210, 216, 212, 0.08);
    kageDrawLine(hgt, W, H, px, py, px + dx, py + dy, 1.5, 0, 0, 0, 0.34);
    kageDrawLine(hgt, W, H, px + nx, py + ny, px + dx + nx, py + dy + ny, 1.0, 255, 255, 255, 0.26);
  }

  for (let i = 0; i < 260; i++) {
    const px = rnd() * W;
    const py = rnd() * H;
    const rr = (0.8 + rnd() * rnd() * 5) * scale;
    kageFillEllipse(col, W, H, px, py, rr, rr, 0, 0, 0, 0, 0.32);
    kageFillEllipse(hgt, W, H, px, py, rr * 0.8, rr * 0.8, 0, 0, 0, 0, 0.4);
  }

  for (let i = 0; i < 16; i++) {
    let px = rnd() * W;
    let py = rnd() * H;
    let a = rnd() * Math.PI * 2;
    const lw = 0.7 + rnd() * 0.9;
    for (let k = 0; k < 24; k++) {
      a += (rnd() - 0.5) * 0.9;
      const nx = px + Math.cos(a) * 9 * scale;
      const ny = py + Math.sin(a) * 9 * scale;
      kageDrawLine(col, W, H, px, py, nx, ny, lw, 0, 0, 0, 0.46);
      kageDrawLine(hgt, W, H, px, py, nx, ny, lw, 0, 0, 0, 0.55);
      px = nx;
      py = ny;
    }
  }

  const amt = opts.moss ?? 1;
  for (let i = 0; i < W * H; i++) {
    const t = clamp((0.5 - hgt[i * 4]! / 255) * 4.2, 0, 1) * amt;
    if (t <= 0) continue;
    const j = i * 4;
    col[j] = col[j]! + (30 - col[j]!) * t * 0.75;
    col[j + 1] = col[j + 1]! + (44 - col[j + 1]!) * t * 0.95;
    col[j + 2] = col[j + 2]! + (28 - col[j + 2]!) * t * 0.85;
    const rv = rgh[j]! + (255 - rgh[j]!) * t * 0.5;
    rgh[j] = rgh[j + 1] = rgh[j + 2] = rv;
  }

  const normalBuf = kageNormalFromHeight(hgt, W, H, opts.relief ?? 3.2);
  const map = kageBufferToCanvasTexture(col, W, H, true, opts.repeat);
  const normal = kageBufferToCanvasTexture(normalBuf, W, H, false, opts.repeat);
  const rough = kageBufferToCanvasTexture(rgh, W, H, false, opts.repeat);
  return {
    map,
    normal,
    rough,
    dispose: () => {
      map.dispose();
      normal.dispose();
      rough.dispose();
    },
  };
}

export function createKageLacquerTextures(opts: KageLacquerOptions = {}): KagePbrTextureSet {
  const size = Math.max(64, Math.min(1024, Math.round(opts.size ?? 512)));
  const wood = generateKageWoodBuffers({ seed: opts.woodSeed ?? 131, base: [34, 22, 17], boards: 0, size });
  const W = wood.w;
  const H = wood.h;
  const col = new Uint8ClampedArray(wood.col);
  const hgt = new Uint8ClampedArray(W * H * 4);
  const rgh = new Uint8ClampedArray(W * H * 4);
  const rnd = createRng(opts.seed ?? 5);

  const fbmPigment = kageFbmBuffer(W, H, 313, 5, 3, 1);
  const fbmRough = kageFbmBuffer(W, H, 401, 4, 6, 1.2);

  for (let i = 0; i < W * H; i++) {
    const j = i * 4;
    const wr = wood.col[j]! / 255;
    const wg = wood.col[j + 1]! / 255;
    const wb = wood.col[j + 2]! / 255;
    let r = (wood.col[j]! * 0.2 + 124 * 0.8) / 255;
    let g = (wood.col[j + 1]! * 0.2 + 22 * 0.8) / 255;
    let b = (wood.col[j + 2]! * 0.2 + 16 * 0.8) / 255;
    r = r * (1 - 0.42) + r * wr * 0.42;
    g = g * (1 - 0.42) + g * wg * 0.42;
    b = b * (1 - 0.42) + b * wb * 0.42;
    const fv = fbmPigment[j]! / 255;
    const ov = (c: number) => (c < 0.5 ? 2 * c * fv : 1 - 2 * (1 - c) * (1 - fv));
    col[j] = clampByte((r * 0.5 + ov(r) * 0.5) * 255, 0, 255);
    col[j + 1] = clampByte((g * 0.5 + ov(g) * 0.5) * 255, 0, 255);
    col[j + 2] = clampByte((b * 0.5 + ov(b) * 0.5) * 255, 0, 255);
    col[j + 3] = 255;
    hgt[j] = hgt[j + 1] = hgt[j + 2] = 128;
    hgt[j + 3] = 255;
    rgh[j] = rgh[j + 1] = rgh[j + 2] = 140;
    rgh[j + 3] = 255;
  }

  const scale = W / 512;
  for (let i = 0; i < 190; i++) {
    let px = rnd() * W;
    let py = rnd() * H;
    let a = rnd() * Math.PI * 2;
    const ca = 0.28 + rnd() * 0.4;
    const lw = 0.5 + rnd() * 0.7;
    const segs = 5 + Math.floor(rnd() * 9);
    for (let k = 0; k < segs; k++) {
      a += (rnd() - 0.5) * 1.5;
      const nx = px + Math.cos(a) * (5 + rnd() * 9) * scale;
      const ny = py + Math.sin(a) * (5 + rnd() * 9) * scale;
      kageDrawLine(col, W, H, px, py, nx, ny, lw, 24, 8, 6, ca);
      kageDrawLine(hgt, W, H, px, py, nx, ny, lw, 0, 0, 0, 0.42);
      px = nx;
      py = ny;
    }
  }

  for (let i = 0; i < 40; i++) {
    const px = rnd() * W;
    const py = rnd() * H;
    const rad = (2 + rnd() * rnd() * 17) * scale;
    const pts: Array<[number, number]> = [];
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2;
      const rr = rad * (0.55 + rnd() * 0.75);
      pts.push([px + Math.cos(a) * rr, py + Math.sin(a) * rr]);
    }
    const maxR = Math.ceil(rad * 1.35) + 2;
    const x0 = Math.max(0, Math.floor(px - maxR));
    const x1 = Math.min(W - 1, Math.ceil(px + maxR));
    const y0 = Math.max(0, Math.floor(py - maxR));
    const y1 = Math.min(H - 1, Math.ceil(py + maxR));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        let inside = false;
        for (let p = 0, q = pts.length - 1; p < pts.length; q = p++) {
          const xp = pts[p]![0];
          const yp = pts[p]![1];
          const xq = pts[q]![0];
          const yq = pts[q]![1];
          if (yp > y !== yq > y && x < ((xq - xp) * (y - yp)) / (yq - yp + 1e-9) + xp) {
            inside = !inside;
          }
        }
        if (inside) {
          const j = (y * W + x) * 4;
          col[j] = clampByte(wood.col[j]! * 0.78, 0, 255);
          col[j + 1] = clampByte(wood.col[j + 1]! * 0.78, 0, 255);
          col[j + 2] = clampByte(wood.col[j + 2]! * 0.78, 0, 255);
          kageBlendPixel(hgt, W, H, x, y, 0, 0, 0, 0.34);
          kageBlendPixel(rgh, W, H, x, y, 240, 240, 240, 0.75);
        }
      }
    }
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k]!;
      const q = pts[(k + 1) % pts.length]!;
      kageDrawLine(col, W, H, p[0], p[1], q[0], q[1], 1.2, 196, 110, 76, 0.3);
      kageDrawLine(hgt, W, H, p[0], p[1], q[0], q[1], 1.6, 255, 255, 255, 0.3);
    }
  }

  for (let i = 0; i < 120; i++) {
    const sx = rnd() * W;
    const top = rnd() * H;
    const ln = H * (0.2 + rnd() * 0.6);
    if (rnd() > 0.5) kageFillVStreak(col, W, H, sx, top, 0.6 + rnd() * 2.6, ln, 12, 4, 4, 0.24);
    else kageFillVStreak(col, W, H, sx, top, 0.6 + rnd() * 2.6, ln, 210, 150, 120, 0.05);
  }

  for (let i = 0; i < W * H; i++) {
    const j = i * 4;
    const v = rgh[j]! * (0.4 + 0.6 * (fbmRough[j]! / 255));
    rgh[j] = rgh[j + 1] = rgh[j + 2] = clampByte(v, 0, 255);
  }

  const normalBuf = kageNormalFromHeight(hgt, W, H, opts.relief ?? 2.2);
  const map = kageBufferToCanvasTexture(col, W, H, true, opts.repeat);
  const normal = kageBufferToCanvasTexture(normalBuf, W, H, false, opts.repeat);
  const rough = kageBufferToCanvasTexture(rgh, W, H, false, opts.repeat);
  return {
    map,
    normal,
    rough,
    dispose: () => {
      map.dispose();
      normal.dispose();
      rough.dispose();
    },
  };
}

export function createKageShojiTexture(opts: KageShojiOptions = {}): KageShojiTextureSet {
  const W = Math.max(64, Math.min(2048, Math.round(opts.width ?? 1024)));
  const H = Math.max(64, Math.min(2048, Math.round(opts.height ?? 768)));
  const cols = Math.max(2, Math.round(opts.cols ?? 12));
  const rows = Math.max(2, Math.round(opts.rows ?? 9));
  const paperColor = opts.paperColor ?? [228, 222, 206];
  const paperAlpha = clamp(opts.paperAlpha ?? 0.055, 0, 1);
  const frameColor = opts.frameColor ?? [10, 8, 7];

  const col = new Uint8ClampedArray(W * H * 4);
  const hgt = new Uint8ClampedArray(W * H * 4);
  const pA = Math.round(paperAlpha * 255);

  for (let i = 0; i < W * H; i++) {
    const j = i * 4;
    col[j] = paperColor[0];
    col[j + 1] = paperColor[1];
    col[j + 2] = paperColor[2];
    col[j + 3] = pA;
    hgt[j] = hgt[j + 1] = hgt[j + 2] = 96;
    hgt[j + 3] = 255;
  }

  const barW = Math.max(2, Math.round(5 * (W / 1024)));
  const frameW = Math.max(4, Math.round(13 * (W / 1024)));
  const paintBar = (x0: number, y0: number, rw: number, rh: number, r: number, g: number, b: number, a: number) => {
    const sx = Math.max(0, Math.floor(x0));
    const ex = Math.min(W - 1, Math.floor(x0 + rw));
    const sy = Math.max(0, Math.floor(y0));
    const ey = Math.min(H - 1, Math.floor(y0 + rh));
    for (let y = sy; y <= ey; y++) {
      for (let x = sx; x <= ex; x++) {
        const j = (y * W + x) * 4;
        const dstA = col[j + 3]! / 255;
        const outA = a + dstA * (1 - a);
        if (outA > 1e-5) {
          col[j] = clampByte((r * a + col[j]! * dstA * (1 - a)) / outA, 0, 255);
          col[j + 1] = clampByte((g * a + col[j + 1]! * dstA * (1 - a)) / outA, 0, 255);
          col[j + 2] = clampByte((b * a + col[j + 2]! * dstA * (1 - a)) / outA, 0, 255);
        }
        col[j + 3] = clampByte(outA * 255, 0, 255);
        hgt[j] = hgt[j + 1] = hgt[j + 2] = 220;
      }
    }
  };

  for (let i = 1; i < cols; i++) {
    paintBar((W / cols) * i - barW * 0.5, 0, barW, H, frameColor[0], frameColor[1], frameColor[2], 0.88);
  }
  for (let j = 1; j < rows; j++) {
    paintBar(0, (H / rows) * j - barW * 0.5, W, barW, frameColor[0], frameColor[1], frameColor[2], 0.88);
  }
  paintBar(0, 0, W, frameW, 8, 6, 5, 0.95);
  paintBar(0, H - frameW, W, frameW, 8, 6, 5, 0.95);
  paintBar(0, 0, frameW, H, 8, 6, 5, 0.95);
  paintBar(W - frameW, 0, frameW, H, 8, 6, 5, 0.95);
  paintBar(W * 0.5 - frameW * 0.5, 0, frameW, H, 8, 6, 5, 0.95);

  const normalBuf = kageNormalFromHeight(hgt, W, H, opts.relief ?? 2.4);
  const map = kageBufferToCanvasTexture(col, W, H, true, opts.repeat);
  const normal = kageBufferToCanvasTexture(normalBuf, W, H, false, opts.repeat);
  return {
    map,
    normal,
    dispose: () => {
      map.dispose();
      normal.dispose();
    },
  };
}
