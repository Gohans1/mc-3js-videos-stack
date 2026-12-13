import * as THREE from "three";
import { createCanvas, type CanvasLike } from "film-stage/canvas";

import asphaltArmUrl from "../assets/textures/asphalt_arm.jpg";
import asphaltDiffUrl from "../assets/textures/asphalt_diff.jpg";
import asphaltNorUrl from "../assets/textures/asphalt_nor.jpg";
import brushedSteelDiffUrl from "../assets/textures/brushed_steel_diff.jpg";
import brushedSteelNorUrl from "../assets/textures/brushed_steel_nor.jpg";
import cardboardKraftDiffUrl from "../assets/textures/cardboard_kraft_diff.jpg";
import cardboardKraftNorUrl from "../assets/textures/cardboard_kraft_nor.jpg";
import concreteArmUrl from "../assets/textures/concrete_arm.jpg";
import concreteDiffUrl from "../assets/textures/concrete_diff.jpg";
import concreteNorUrl from "../assets/textures/concrete_nor.jpg";
import darkWoodArmUrl from "../assets/textures/dark_wood_arm.jpg";
import darkWoodDiffUrl from "../assets/textures/dark_wood_diff.jpg";
import darkWoodNorUrl from "../assets/textures/dark_wood_nor.jpg";
import leatherGrainDiffUrl from "../assets/textures/leather_grain_diff.jpg";
import leatherGrainNorUrl from "../assets/textures/leather_grain_nor.jpg";
import monitorUiScreenUrl from "../assets/textures/monitor_ui_screen.jpg";
import oakWoodArmUrl from "../assets/textures/oak_wood_arm.jpg";
import oakWoodDiffUrl from "../assets/textures/oak_wood_diff.jpg";
import oakWoodNorUrl from "../assets/textures/oak_wood_nor.jpg";
import plasterArmUrl from "../assets/textures/plaster_arm.jpg";
import plasterDiffUrl from "../assets/textures/plaster_diff.jpg";
import plasterNorUrl from "../assets/textures/plaster_nor.jpg";
import tvNewsScreenUrl from "../assets/textures/tv_news_screen.jpg";
import wovenFabricDiffUrl from "../assets/textures/woven_fabric_diff.jpg";
import wovenFabricNorUrl from "../assets/textures/woven_fabric_nor.jpg";
import { createRng } from "./shared";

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
  | "leather_grain_nor";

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
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

interface CachedMapBump {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

interface PendingUpgrade {
  matRef: WeakRef<THREE.MeshStandardMaterial>;
  kind: MaterialKind;
  opts: PbrMaterialOptions;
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
const bundledRepeatCache = new Map<string, THREE.Texture>();
const pendingUpgrades: PendingUpgrade[] = [];
let preloadPromise: Promise<void> | null = null;

function isBrowserEnv(): boolean {
  return typeof Image !== "undefined" && typeof document !== "undefined";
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
  return tex;
}

function cloneTextureWithRepeat(
  base: THREE.Texture,
  rx: number,
  ry: number,
): THREE.Texture {
  const cloned = base.clone();
  cloned.wrapS = THREE.RepeatWrapping;
  cloned.wrapT = THREE.RepeatWrapping;
  cloned.anisotropy = 8;
  cloned.repeat.set(rx, ry);
  cloned.needsUpdate = true;
  trackedTextures.add(cloned);
  return cloned;
}

function cloneCanvasWithRepeat(
  base: THREE.CanvasTexture,
  rx: number,
  ry: number,
): THREE.CanvasTexture {
  return cloneTextureWithRepeat(base, rx, ry) as THREE.CanvasTexture;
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

export function preloadPropTextures(): Promise<void> {
  if (!isBrowserEnv()) return Promise.resolve();
  if (preloadPromise) return preloadPromise;

  const loader = new THREE.TextureLoader();
  const entries = Object.entries(BUNDLED_SPECS) as Array<[BundledTextureName, BundledEntrySpec]>;

  preloadPromise = Promise.allSettled(
    entries.map(async ([name, entry]) => {
      const tex = await loader.loadAsync(entry.url);
      tex.colorSpace = entry.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 8;
      tex.needsUpdate = true;
      bundledTextures.set(name, tex);
    }),
  ).then(() => {
    for (let i = pendingUpgrades.length - 1; i >= 0; i--) {
      const item = pendingUpgrades[i]!;
      const mat = item.matRef.deref();
      if (mat) {
        applyBundledToMaterial(mat, item.kind, item.opts);
      }
      pendingUpgrades.splice(i, 1);
    }
  });

  return preloadPromise;
}

export function getBundledTexture(name: BundledTextureName): THREE.Texture | null {
  return bundledTextures.get(name) ?? null;
}

function getOrCreateTriplet(
  kind: MaterialKind,
  opts: PbrMaterialOptions,
): { triplet: CachedTriplet; baseRgb: RgbTuple; targetRoughness: number; metalness: number; bumpScale: number } {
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

  if (!mapBump || !roughnessMap) {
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
        bumpMap: buildCanvasTexture(res, generated.bump, false),
      };
      baseMapBumpCache.set(mapBumpKey, mapBump);
    }
    if (!roughnessMap) {
      roughnessMap = buildCanvasTexture(res, generated.roughness, false);
      roughnessCache.set(tripletKey, roughnessMap);
    }
  }

  const [rx, ry] = parseRepeat(opts);
  if (rx === 1 && ry === 1) {
    return {
      triplet: {
        map: mapBump.map,
        roughnessMap,
        bumpMap: mapBump.bumpMap,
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
      map: cloneCanvasWithRepeat(mapBump.map, rx, ry),
      roughnessMap: cloneCanvasWithRepeat(roughnessMap, rx, ry),
      bumpMap: cloneCanvasWithRepeat(mapBump.bumpMap, rx, ry),
    };
    repeatTripletCache.set(repeatKey, repeatTriplet);
  }

  return {
    triplet: repeatTriplet,
    baseRgb,
    targetRoughness,
    metalness,
    bumpScale,
  };
}

function attachBundledOrQueue(
  mat: THREE.MeshStandardMaterial,
  kind: MaterialKind,
  opts: PbrMaterialOptions,
): void {
  if (applyBundledToMaterial(mat, kind, opts)) return;
  if (isBrowserEnv()) {
    pendingUpgrades.push({ matRef: new WeakRef(mat), kind, opts });
    void preloadPropTextures();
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

function createStandardPbr(kind: MaterialKind, opts: PbrMaterialOptions = {}): THREE.MeshStandardMaterial {
  const spec = MATERIAL_SPECS[kind];
  if (bundledTextures.size > 0 && FULL_BUNDLED_KINDS.has(kind)) {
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
  if (bundledTextures.size > 0 && (opts.pattern ?? "plain") === "plain") {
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
}

export function pbrPlaster(opts: PbrMaterialOptions = {}): THREE.MeshStandardMaterial {
  return createStandardPbr("plaster", opts);
}

export function clearMaterialCache(): void {
  for (const tex of trackedTextures) {
    tex.dispose();
  }
  for (const tex of bundledTextures.values()) {
    tex.dispose();
  }
  trackedTextures.clear();
  baseMapBumpCache.clear();
  roughnessCache.clear();
  repeatTripletCache.clear();
  bundledTextures.clear();
  bundledRepeatCache.clear();
  pendingUpgrades.length = 0;
  preloadPromise = null;
}
