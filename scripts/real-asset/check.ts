import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import {
  type Document,
  type Material,
  type Node,
  NodeIO,
  Primitive,
  type Texture,
} from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { getBounds } from "@gltf-transform/functions";
import { MeshoptDecoder } from "meshoptimizer";
import sharp, { type OverlayOptions } from "sharp";

import type { RenderResult } from "../../packages/film-stage/src/check-page";
import {
  type ColourMap,
  drawnSource,
  gltfColourMaps,
  tileEdge,
  writeColourMapSheet,
} from "./colour-maps";
import { gltfPieceLayout } from "./fab";
import { SPEC_GLOSS, UNLIT } from "./glb";
import { modelParts } from "./parts";
import { CHROME_HYGIENE_ARGV, createWebViewProfile, removeProfileDir } from "../webview-profile.ts";

export type CheckSeverity = "error" | "warn";
export type CheckWarning = { code: string; severity: CheckSeverity; message: string };
export type Size3 = [number, number, number];

export interface GeometryHealthAudit {
  nonFinitePositions: number;
  degenerateTris: number;
  nonManifoldEdges: number;
  boundaryEdges: number;
  warnings: CheckWarning[];
}

export interface DrawBudgetContributor {
  name: string;
  meshName: string;
  uniqueTriangles: number;
  instanceCount: number;
  drawnTriangles: number;
  drawnPrimitives: number;
}

export interface SceneDrawBudgetAudit {
  uniqueTriangles: number;
  drawnTriangles: number;
  drawnPrimitives: number;
  topContributors: DrawBudgetContributor[];
}

export interface Uv1LightmapAudit {
  primitivesChecked: number;
  outOfUnitSquareVerts: number;
  collapsedUvTris: number;
  highAnisotropyTris: number;
  estimatedOverlapPct: number;
}

export interface UvChannelsAudit {
  uv0Missing: number;
  hasUv1: boolean;
  uv1LightmapAudit: Uv1LightmapAudit | null;
  warnings: CheckWarning[];
}

export interface ModelCheckReport {
  file: string;
  sheet: string | null;
  mapSheet?: string;
  colourMaps?: ColourMap[];
  ok: boolean;
  size: Size3 | null;
  min: Size3 | null;
  max: Size3 | null;
  triangles: number;
  uniqueTriangles?: number;
  drawnTriangles?: number;
  drawnPrimitives?: number;
  topContributors?: DrawBudgetContributor[];
  meshes: number;
  parts: number;
  layout: "single" | "variants" | "assembled" | "rigged";
  materials: number;
  texturedMaterials: number;
  maxTexPx: number;
  vramMB: number;
  skins: number;
  shapes: number;
  clips: number;
  fileMB: number;
  geometryHealth?: Omit<GeometryHealthAudit, "warnings">;
  uvAudit?: Omit<UvChannelsAudit, "warnings">;
  warnings: CheckWarning[];
  next: string;
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const r1 = (x: number) => Math.round(x * 10) / 10;

const LARGE_STRUCTURE_RE =
  /\b(?:building|house|cabin|tower|bridge|street|road|highway|terrain|landscape|cliff|mountain|city|village|warehouse|hangar|ship|boat|plane|aircraft|train|tunnel|forest|castle|church|factory|stadium|barn|garage|sky|wall|facade|fence|pier)\b/i;

const CATEGORY_HEIGHTS: [RegExp, string, number, number][] = [
  [/\b(?:chair|stool|armchair|recliner)\b/i, "chair", 0.3, 1.8],
  [/\b(?:sofa|couch|loveseat|bench)\b/i, "sofa/bench", 0.4, 1.6],
  [/\b(?:table|desk|counter|workbench)\b/i, "table/desk", 0.35, 1.5],
  [/\b(?:bed|mattress|cot)\b/i, "bed", 0.25, 2.2],
  [
    /\b(?:bottle|mug|cup|glass|can|phone|smartphone|laptop|book|lamp|lantern|shoe|boot|hat|helmet|hammer|wrench|knife|plate|bowl|vase)\b/i,
    "handheld prop",
    0.02,
    1.4,
  ],
  [/\b(?:barrel|crate|drum|trashcan|bin|bucket|suitcase|backpack)\b/i, "barrel/crate", 0.15, 2.2],
  [/\b(?:door|doorway)\b/i, "door", 1.5, 3.6],
  [
    /\b(?:car|sedan|suv|coupe|taxi|cruiser|truck|van|bus|ambulance|jeep|tractor)\b/i,
    "vehicle",
    0.9,
    4.8,
  ],
  [/\b(?:hydrant|mailbox|bollard|cone)\b/i, "street prop", 0.25, 1.8],
];

const ORGANIC_MATTE_RE =
  /\b(?:fern|leaf|leaves|grass|bush|shrub|tree|bark|moss|rock|stone|brick|wood|fabric|cloth|carpet|dirt|soil|sand|paper|cardboard|concrete|plaster|wall|mud)\b/i;

const isLowerLod = (node: Node) => {
  const lod = (node.getExtras() as { lod?: { index?: number } })?.lod?.index;
  return typeof lod === "number" && lod > 0;
};

const hasPrimaryMesh = (node: Node): boolean => {
  if (isLowerLod(node)) return false;
  return Boolean(node.getMesh()) || node.listChildren().some(hasPrimaryMesh);
};

const disposeTree = (node: Node) => {
  for (const child of node.listChildren()) disposeTree(child);
  node.dispose();
};

function readGltfJson(path: string): Parameters<typeof gltfPieceLayout>[0] | null {
  try {
    if (/\.glb$/i.test(path)) {
      const buf = readFileSync(path);
      if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) return null;
      const chunkLen = buf.readUInt32LE(12);
      if (20 + chunkLen > buf.length) return null;
      return JSON.parse(buf.subarray(20, 20 + chunkLen).toString("utf8"));
    }
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function missingExternalUris(gltfPath: string): string[] {
  if (!/\.gltf$/i.test(gltfPath)) return [];
  let raw: { buffers?: { uri?: string }[]; images?: { uri?: string }[] };
  try {
    raw = JSON.parse(readFileSync(gltfPath, "utf8"));
  } catch {
    return [];
  }
  const baseDir = dirname(gltfPath);
  const missing: string[] = [];
  for (const item of [...(raw.buffers ?? []), ...(raw.images ?? [])]) {
    const uri = item?.uri;
    if (!uri || /^data:/i.test(uri) || /^https?:/i.test(uri)) continue;
    const decoded = decodeURIComponent(uri);
    if (!existsSync(resolve(baseDir, decoded))) missing.push(uri);
  }
  return missing;
}

const KTX2_MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a] as const;

export interface Ktx2HeaderInfo {
  width: number;
  height: number;
  levelCount: number;
  supercompressionScheme: number;
  srgb: boolean;
}

export function parseKtx2Header(bytes: Uint8Array | Buffer): Ktx2HeaderInfo | null {
  if (bytes.byteLength < 80) return null;
  for (let i = 0; i < KTX2_MAGIC.length; i++) {
    if (bytes[i] !== KTX2_MAGIC[i]) return null;
  }
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = v.getUint32(20, true);
  const height = v.getUint32(24, true);
  if (width === 0 || height === 0) return null;
  const levelCount = v.getUint32(40, true);
  const supercompressionScheme = v.getUint32(44, true);
  const dfdOff = v.getUint32(48, true);
  const dfdLen = v.getUint32(52, true);
  const srgb = dfdLen >= 16 && dfdOff + 15 < bytes.byteLength ? bytes[dfdOff + 14] === 2 : false;
  return { width, height, levelCount, supercompressionScheme, srgb };
}

export interface Ktx2FormatInfo extends Ktx2HeaderInfo {
  vkFormat: number;
  bytesPerTexel: number;
  mipFactor: number;
}

export function ktx2BytesPerTexel(vkFormat: number): number {
  if (vkFormat === 131 || vkFormat === 132 || vkFormat === 133 || vkFormat === 134) return 0.5;
  if (vkFormat === 139 || vkFormat === 140) return 0.5;
  if (vkFormat >= 147 && vkFormat <= 150) return 0.5;
  if (vkFormat === 153 || vkFormat === 154) return 0.5;
  if (vkFormat >= 135 && vkFormat <= 138) return 1.0;
  if (vkFormat >= 141 && vkFormat <= 146) return 1.0;
  if (vkFormat === 151 || vkFormat === 152 || vkFormat === 155 || vkFormat === 156) return 1.0;
  if (vkFormat === 157 || vkFormat === 158) return 1.0;
  if (vkFormat === 159 || vkFormat === 160) return 0.8;
  if (vkFormat === 161 || vkFormat === 162) return 0.64;
  if (vkFormat === 163 || vkFormat === 164) return 16 / 30;
  if (vkFormat === 165 || vkFormat === 166) return 16 / 36;
  if (vkFormat === 167 || vkFormat === 168) return 0.4;
  if (vkFormat === 169 || vkFormat === 170) return 16 / 48;
  if (vkFormat === 171 || vkFormat === 172) return 0.25;
  if (vkFormat >= 9 && vkFormat <= 15) return 1.0;
  if (vkFormat >= 16 && vkFormat <= 22) return 2.0;
  if (vkFormat >= 23 && vkFormat <= 36) return 4.0;
  if (vkFormat >= 37 && vkFormat <= 50) return 4.0;
  if (vkFormat >= 70 && vkFormat <= 76) return 2.0;
  if (vkFormat >= 77 && vkFormat <= 83) return 4.0;
  if (vkFormat >= 91 && vkFormat <= 97) return 8.0;
  if (vkFormat === 100) return 4.0;
  if (vkFormat === 103) return 8.0;
  if (vkFormat >= 107 && vkFormat <= 109) return 16.0;
  return 1.0;
}

export function parseKtx2FormatInfo(bytes: Uint8Array | Buffer): Ktx2FormatInfo | null {
  const header = parseKtx2Header(bytes);
  if (!header) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vkFormat = v.getUint32(12, true);
  const bytesPerTexel = ktx2BytesPerTexel(vkFormat);
  const mipFactor = header.levelCount === 0 || header.levelCount > 1 ? 4 / 3 : 1;
  return { ...header, vkFormat, bytesPerTexel, mipFactor };
}

export function isKtx2Bytes(bytes: Uint8Array | Buffer): boolean {
  return parseKtx2Header(bytes) !== null;
}

export function readImageDimensions(bytes: Uint8Array | Buffer): [number, number] | null {
  const ktx = parseKtx2Header(bytes);
  if (ktx) return [ktx.width, ktx.height];
  if (
    bytes.byteLength >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return [v.getUint32(16, false), v.getUint32(20, false)];
  }
  if (
    bytes.byteLength >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45
  ) {
    const chunk = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
    if (chunk === "VP8X") {
      const w = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
      const h = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
      return [w, h];
    }
    if (chunk === "VP8 " && bytes.byteLength >= 30) {
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff];
    }
    if (chunk === "VP8L" && bytes.byteLength >= 25) {
      const bits = bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! << 24);
      return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
    }
  }
  if (bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.byteLength) {
      if (bytes[i] !== 0xff) break;
      const marker = bytes[i + 1]!;
      if (marker === 0xd9 || marker === 0xda) break;
      const len = (bytes[i + 2]! << 8) | bytes[i + 3]!;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb)
      ) {
        return [(bytes[i + 7]! << 8) | bytes[i + 8]!, (bytes[i + 5]! << 8) | bytes[i + 6]!];
      }
      i += 2 + len;
    }
  }
  return null;
}

function labelForScaleCheck(filePath: string, extraLabel?: string): string {
  const base = basename(filePath, extname(filePath));
  const parent = basename(dirname(filePath));
  return `${extraLabel ?? ""} ${parent} ${base}`.replace(/[_-]+/g, " ").trim();
}

function evaluateBoundsWarnings(
  filePath: string,
  size: Size3,
  min: Size3,
  max: Size3,
  glossyNoMapMaterials: number,
  extraLabel?: string,
): CheckWarning[] {
  const warnings: CheckWarning[] = [];
  const [w, h, d] = size;
  const maxDim = Math.max(w, h, d);
  const nameText = labelForScaleCheck(filePath, extraLabel);
  if (Math.abs(min[1]) > 0.05) {
    const dir =
      min[1] > 0 ? `floats ${min[1]} m above y=0` : `sinks ${Math.abs(min[1])} m below y=0`;
    warnings.push({
      code: "off-ground",
      severity: "warn",
      message: `base ${dir} (wrap with standModel(m, ${r3(Math.max(h, 0.1))}) to ground at y=0)`,
    });
  }
  const cx = (min[0] + max[0]) / 2;
  const cz = (min[2] + max[2]) / 2;
  const offCenter = Math.hypot(cx, cz);
  const horizSpan = Math.max(w, d, 0.2);
  if (offCenter > Math.max(0.5, horizSpan * 0.75)) {
    warnings.push({
      code: "off-center",
      severity: "warn",
      message: `pivot is ${r3(offCenter)} m off horizontal center [${r3(cx)}, ${r3(cz)}] (use standModel or pickPart)`,
    });
  }
  if (maxDim > 30 && !LARGE_STRUCTURE_RE.test(nameText)) {
    warnings.push({
      code: "huge-scale",
      severity: "warn",
      message: `export spans ${r3(maxDim)} m (likely cm/mm export scale; call standModel(m, <targetHeight>))`,
    });
  } else if (maxDim > 0 && maxDim < 0.02) {
    warnings.push({
      code: "tiny-scale",
      severity: "warn",
      message: `export spans only ${r3(maxDim)} m (likely wrong unit scale; call standModel(m, <targetHeight>))`,
    });
  }
  for (const [re, label, lo, hi] of CATEGORY_HEIGHTS) {
    if (!re.test(nameText)) continue;
    if (h > hi * 2.2 || h < lo * 0.25) {
      warnings.push({
        code: "name-scale-mismatch",
        severity: "warn",
        message: `height ${h} m looks implausible for a ${label} (expected ~${lo}–${hi} m); scale with standModel(m, ${r3((lo + hi) / 2)})`,
      });
    }
    break;
  }
  if (ORGANIC_MATTE_RE.test(nameText) && glossyNoMapMaterials > 0) {
    warnings.push({
      code: "glossy-organic",
      severity: "warn",
      message: `${glossyNoMapMaterials} material(s) have roughness <= 0.15 without a roughness map (may look plastic/glossy)`,
    });
  }
  return warnings;
}

function evaluateWarnings(input: {
  filePath: string;
  label?: string;
  size: Size3 | null;
  min: Size3 | null;
  max: Size3 | null;
  triangles: number;
  layout: ModelCheckReport["layout"];
  parts: number;
  materials: number;
  texturedMaterials: number;
  whiteUntexturedMaterials: number;
  glossyNoMapMaterials: number;
  maxTexPx: number;
  vramMB: number;
  extensions: string[];
  missingFiles: string[];
  runtimeErrors: string[];
  pieceNames: string[];
}): CheckWarning[] {
  const warnings: CheckWarning[] = [];
  if (input.missingFiles.length) {
    warnings.push({
      code: "missing-file",
      severity: "error",
      message: `missing external file(s): ${input.missingFiles.join(", ")}`,
    });
  }
  if (input.extensions.includes(SPEC_GLOSS)) {
    warnings.push({
      code: "spec-gloss",
      severity: "error",
      message:
        "uses KHR_materials_pbrSpecularGlossiness (three.js draws it white; re-fetch via real-asset get to convert to metal/rough)",
    });
  }
  if (input.extensions.includes(UNLIT)) {
    warnings.push({
      code: "unlit",
      severity: "warn",
      message: "uses KHR_materials_unlit (ignores scene lights and casts flat colour)",
    });
  }
  if (input.triangles === 0 && !input.missingFiles.length) {
    warnings.push({
      code: "empty",
      severity: "error",
      message: "model has 0 triangles (no drawable mesh geometry)",
    });
  }
  if (
    input.materials > 0 &&
    input.texturedMaterials === 0 &&
    input.whiteUntexturedMaterials === input.materials
  ) {
    warnings.push({
      code: "untextured-white",
      severity: "warn",
      message: `all ${input.materials} material(s) are plain near-white with no colour texture (likely missing texture or raw clay)`,
    });
  }
  if (input.size && input.min && input.max) {
    warnings.push(
      ...evaluateBoundsWarnings(
        input.filePath,
        input.size,
        input.min,
        input.max,
        input.glossyNoMapMaterials,
        input.label,
      ),
    );
  }
  if (input.triangles > 150_000) {
    warnings.push({
      code: "high-poly",
      severity: "warn",
      message: `${input.triangles.toLocaleString("en-US")} triangles is heavy for real-time rendering (re-fetch with --slim)`,
    });
  }
  if (input.maxTexPx > 2048 || input.vramMB > 128) {
    warnings.push({
      code: "heavy-textures",
      severity: "warn",
      message: `textures peak at ${input.maxTexPx}px (~${input.vramMB} MB VRAM decoded; re-fetch with --res 2k or --slim)`,
    });
  }
  if (input.layout === "variants") {
    const sample = input.pieceNames.slice(0, 4).join(", ");
    warnings.push({
      code: "multi-piece-kit",
      severity: "warn",
      message: `${input.pieceNames.length} overlapping variants stacked at origin${sample ? ` (${sample})` : ""}; use pickPart(m, name) or scatterModel(m, { variants: true })`,
    });
  }
  for (const err of input.runtimeErrors) {
    warnings.push({
      code: "runtime-error",
      severity: "error",
      message: `WebGL runtime error: ${err}`,
    });
  }
  return warnings;
}

async function blendsNothing(mat: Material): Promise<boolean> {
  if (mat.getAlphaMode() !== "BLEND" || mat.getBaseColorFactor()[3] < 0.999) return false;
  if (mat.getExtension("KHR_materials_transmission")) return false;
  const tex = mat.getBaseColorTexture();
  if (!tex) return true;
  const image = tex.getImage();
  if (!image || tex.getMimeType() === "image/ktx2") return false;
  return (await sharp(image).stats()).isOpaque;
}

const DIRECTX_NAME_RE = /(?:^|[_\-.])(?:nor_dx|normal_?dx|normaldx|directx)(?:[_\-.]|$)/i;

export async function analyzeArmRoughness(
  bytes: Uint8Array | Buffer,
  label: string,
): Promise<{ meanRoughness: number; medianRoughness: number; meanMetal: number; warning?: CheckWarning }> {
  const { data, info } = await sharp(bytes)
    .resize(128, 128, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const total = info.width * info.height;
  const hist = new Int32Array(256);
  let sumG = 0;
  let sumB = 0;
  for (let i = 0; i < total; i++) {
    const g = data[i * 3 + 1] ?? 0;
    const b = data[i * 3 + 2] ?? 0;
    sumG += g;
    sumB += b;
    hist[g] = (hist[g] ?? 0) + 1;
  }
  const meanRoughness = r3(sumG / (Math.max(1, total) * 255));
  const meanMetal = r3(sumB / (Math.max(1, total) * 255));
  let acc = 0;
  let medianByte = 0;
  const half = total / 2;
  for (let b = 0; b < 256; b++) {
    acc += hist[b] ?? 0;
    if (acc >= half) {
      medianByte = b;
      break;
    }
  }
  const medianRoughness = r3(medianByte / 255);
  if (meanMetal < 0.25 && (meanRoughness < 0.05 || medianRoughness < 0.05)) {
    return {
      meanRoughness,
      medianRoughness,
      meanMetal,
      warning: {
        code: "near-zero-roughness",
        severity: "warn",
        message: `${label} has near-zero green-channel roughness (mean ${meanRoughness}, median ${medianRoughness} < 0.05; causes mirror-wet plastic sheen — clamp or boost roughness)`,
      },
    };
  }
  return { meanRoughness, medianRoughness, meanMetal };
}

export async function analyzeNormalOrientation(
  normalBytes: (Uint8Array | Buffer) | null,
  label: string,
  ref?: { bytes: Uint8Array | Buffer; kind: "disp" | "proxy"; channel?: number },
): Promise<{ corrX: number; corrY: number; probableDirectX: boolean; warning?: CheckWarning }> {
  if (DIRECTX_NAME_RE.test(label)) {
    return {
      corrX: 0,
      corrY: 0,
      probableDirectX: true,
      warning: {
        code: "directx-normal-y",
        severity: "warn",
        message: `${label} looks like a DirectX normal map (_nor_dx / NormalDX); Three.js expects OpenGL +Y normals (flip G channel: 255 - G)`,
      },
    };
  }
  if (!normalBytes || !ref) {
    return { corrX: 0, corrY: 0, probableDirectX: false };
  }
  const size = 128;
  const nBuf = await sharp(normalBytes)
    .resize(size, size, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();
  const rBuf = await sharp(ref.bytes)
    .resize(size, size, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();
  const valAt = (idx: number) => {
    if (ref.channel !== undefined) return rBuf[idx * 3 + ref.channel] ?? 0;
    return (
      0.299 * (rBuf[idx * 3] ?? 0) +
      0.587 * (rBuf[idx * 3 + 1] ?? 0) +
      0.114 * (rBuf[idx * 3 + 2] ?? 0)
    );
  };
  let dxDot = 0;
  let nx2 = 0;
  let px2 = 0;
  let dyDot = 0;
  let ny2 = 0;
  let py2 = 0;
  for (let row = 1; row < size - 1; row++) {
    for (let col = 1; col < size - 1; col++) {
      const idx = row * size + col;
      const nx = ((nBuf[idx * 3] ?? 128) - 128) / 128;
      const ny = ((nBuf[idx * 3 + 1] ?? 128) - 128) / 128;
      const dpx = (valAt(row * size + col + 1) - valAt(row * size + col - 1)) / 255;
      const dpy = (valAt((row + 1) * size + col) - valAt((row - 1) * size + col)) / 255;
      dxDot += nx * dpx;
      nx2 += nx * nx;
      px2 += dpx * dpx;
      dyDot += ny * dpy;
      ny2 += ny * ny;
      py2 += dpy * dpy;
    }
  }
  const corrX = r3(dxDot / (Math.sqrt(nx2 * px2) || 1));
  const corrY = r3(dyDot / (Math.sqrt(ny2 * py2) || 1));
  const probableDirectX =
    ref.kind === "disp"
      ? corrY <= -0.15 && corrX <= -0.1
      : Math.abs(corrX) >= 0.12 && Math.abs(corrY) >= 0.12 && corrX * corrY > 0.02;
  if (probableDirectX) {
    return {
      corrX,
      corrY,
      probableDirectX: true,
      warning: {
        code: "directx-normal-y",
        severity: "warn",
        message: `${label} has probable DirectX inverted normal-map Y channel (corrX=${corrX}, corrY=${corrY}); flip green channel (255 - G) for Three.js OpenGL tangent space`,
      },
    };
  }
  return { corrX, corrY, probableDirectX: false };
}

async function surfaceCheckWarnings(
  files: { arm?: string; nor?: string; disp?: string; diff?: string },
): Promise<CheckWarning[]> {
  const warnings: CheckWarning[] = [];
  if (files.arm && existsSync(files.arm)) {
    try {
      const armBytes = readFileSync(files.arm);
      if (!isKtx2Bytes(armBytes)) {
        const armRes = await analyzeArmRoughness(armBytes, basename(files.arm));
        if (armRes.warning) warnings.push(armRes.warning);
      }
    } catch {
    }
  }
  if (files.nor && existsSync(files.nor)) {
    try {
      const norBytes = readFileSync(files.nor);
      if (!isKtx2Bytes(norBytes)) {
        const dispBytes = files.disp && existsSync(files.disp) ? readFileSync(files.disp) : null;
        const diffBytes = files.diff && existsSync(files.diff) ? readFileSync(files.diff) : null;
        const armBytes = files.arm && existsSync(files.arm) ? readFileSync(files.arm) : null;
        const ref =
          dispBytes && !isKtx2Bytes(dispBytes)
            ? { bytes: dispBytes, kind: "disp" as const, channel: 0 }
            : diffBytes && !isKtx2Bytes(diffBytes)
              ? { bytes: diffBytes, kind: "proxy" as const }
              : armBytes && !isKtx2Bytes(armBytes)
                ? { bytes: armBytes, kind: "proxy" as const, channel: 0 }
                : undefined;
        const norRes = await analyzeNormalOrientation(norBytes, basename(files.nor), ref);
        if (norRes.warning) warnings.push(norRes.warning);
      }
    } catch {
    }
  }
  return warnings;
}

export async function inspectSurfaceDir(dirPath: string): Promise<ModelCheckReport> {
  const abs = resolve(dirPath);
  const entries = readdirSync(abs);
  const surfaceJsonPath = join(abs, "surface.json");
  const hasSurfaceJson = existsSync(surfaceJsonPath);
  let armRel: string | undefined;
  let norRel: string | undefined;
  let dispRel: string | undefined;
  let diffRel: string | undefined;
  let aoRel: string | undefined;
  let roughRel: string | undefined;
  const extraRels: string[] = [];
  if (hasSurfaceJson) {
    try {
      const surf = JSON.parse(readFileSync(surfaceJsonPath, "utf8")) as {
        map?: string;
        colors?: string[];
        normalMap?: string;
        roughnessMap?: string;
        aoMap?: string;
        metalnessMap?: string;
        alphaMap?: string;
        emissiveMap?: string;
        displacementMap?: string;
      };
      diffRel = surf.map;
      norRel = surf.normalMap;
      aoRel = surf.aoMap;
      roughRel = surf.roughnessMap;
      armRel =
        surf.roughnessMap && surf.aoMap && surf.roughnessMap === surf.aoMap
          ? surf.roughnessMap
          : (surf.roughnessMap ?? surf.aoMap);
      dispRel = surf.displacementMap;
      for (const extra of [...(surf.colors ?? []), surf.aoMap, surf.roughnessMap, surf.metalnessMap, surf.alphaMap, surf.emissiveMap]) {
        if (extra) extraRels.push(extra);
      }
    } catch {
    }
  }
  const exts = "(?:jpe?g|png|webp|ktx2)";
  armRel ??= entries.find((f) => new RegExp(`_(?:arm|orm)(?:_\\d+[kK])?\\.${exts}$`, "i").test(f));
  norRel ??= entries.find((f) => new RegExp(`_(?:nor_gl|nor_dx|NormalGL|NormalDX|N)(?:_\\d+[kK])?\\.${exts}$`, "i").test(f));
  if (!hasSurfaceJson) {
    dispRel ??= entries.find((f) => new RegExp(`_(?:disp|Displacement|D)(?:_\\d+[kK])?\\.${exts}$`, "i").test(f));
  }
  diffRel ??= entries.find((f) => new RegExp(`_(?:diff|col_?\\d+|Color|B)(?:_\\d+[kK])?\\.${exts}$`, "i").test(f));
  aoRel ??= entries.find((f) => new RegExp(`_(?:AmbientOcclusion|ao)(?:_\\d+[kK])?\\.${exts}$`, "i").test(f));
  roughRel ??= entries.find((f) => new RegExp(`_(?:Roughness|rough)(?:_\\d+[kK])?\\.${exts}$`, "i").test(f));
  if (!armRel && roughRel) armRel = roughRel;

  const warnings = await surfaceCheckWarnings({
    arm: armRel ? join(abs, armRel) : undefined,
    nor: norRel ? join(abs, norRel) : undefined,
    disp: dispRel ? join(abs, dispRel) : undefined,
    diff: diffRel ? join(abs, diffRel) : undefined,
  });

  const texPaths = [diffRel, norRel, armRel, aoRel, roughRel, dispRel, ...extraRels]
    .filter((f): f is string => Boolean(f))
    .map((f) => join(abs, f))
    .filter((p) => existsSync(p));
  let maxTexPx = 0;
  let vramBytes = 0;
  let fileBytes = 0;
  for (const p of new Set(texPaths)) {
    const raw = readFileSync(p);
    fileBytes += statSync(p).size;
    const dims = readImageDimensions(raw);
    if (!dims) continue;
    maxTexPx = Math.max(maxTexPx, dims[0], dims[1]);
    const ktx = parseKtx2FormatInfo(raw);
    const bpp = ktx ? ktx.bytesPerTexel : 4;
    const mip = ktx ? ktx.mipFactor : 4 / 3;
    vramBytes += dims[0] * dims[1] * bpp * mip;
  }

  const vramMB = r1(vramBytes / (1024 * 1024));
  if (aoRel && roughRel && aoRel !== roughRel) {
    warnings.push({
      code: "unpacked-surface",
      severity: "warn",
      message: `separate AO (${aoRel}) and Roughness (${roughRel}) maps waste VRAM; run bun run real-asset pack-surface <dir> --ktx2`,
    });
  }
  if (dispRel) {
    warnings.push({
      code: "unused-displacement",
      severity: "warn",
      message: `displacement map (${dispRel}) is unused by standard PBR surfaces and wastes disk/VRAM; omit or run pack-surface --ktx2`,
    });
  }
  if (maxTexPx > 2048 || vramMB > 32) {
    warnings.push({
      code: "heavy-textures",
      severity: "warn",
      message: `surface textures peak at ${maxTexPx}px (~${vramMB} MB VRAM decoded; run real-asset compress <dir> --ktx2)`,
    });
  }

  const base = {
    file: abs,
    sheet: null,
    ok: !warnings.some((w) => w.severity === "error"),
    size: null,
    min: null,
    max: null,
    triangles: 0,
    meshes: 0,
    parts: 0,
    layout: "single" as const,
    materials: 1,
    texturedMaterials: diffRel ? 1 : 0,
    maxTexPx,
    vramMB,
    skins: 0,
    shapes: 0,
    clips: 0,
    fileMB: r1(fileBytes / 1e6),
    warnings,
  };
  return { ...base, next: nextAction(base) };
}

function nextAction(report: Omit<ModelCheckReport, "next">): string {
  const codes = new Set(report.warnings.map((w) => w.code));
  if (
    !report.ok ||
    codes.has("missing-file") ||
    codes.has("empty") ||
    codes.has("spec-gloss") ||
    codes.has("runtime-error") ||
    codes.has("skin-weights-invalid")
  )
    return "fix or replace this asset before placing it in a scene";
  const hints: string[] = [];
  if (codes.has("high-poly") || codes.has("heavy-textures")) hints.push("re-fetch with --slim");
  if (codes.has("multi-piece-kit"))
    hints.push(
      'pick one piece with pickPart(m, "<name>") or scatterModel(..., { variants: true })',
    );
  if (
    codes.has("off-ground") ||
    codes.has("off-center") ||
    codes.has("huge-scale") ||
    codes.has("tiny-scale") ||
    codes.has("name-scale-mismatch")
  )
    hints.push("wrap with standModel(m, <targetHeight>)");
  if (report.sheet) hints.push(`open ${report.sheet} with read_file to inspect look and scale`);
  if (report.mapSheet)
    hints.push(`open ${report.mapSheet} to see what is painted on it (printed brands, atlas regions)`);
  return hints.length ? hints.join("; ") : "ready to load with loadModel(...)";
}

const HAIR_NAME_RE = /(?:hair|lash|brow|beard|mustache|fur)/i;

export interface SkinWeightAuditResult {
  weightedPrimitives: number;
  unweightedVertices: number;
  unnormalizedVertices: number;
  invalidJointVertices: number;
  maxWeightSumError: number;
  warnings: CheckWarning[];
}

export function auditSurfaceSkinWeights(
  docOrRoot: Document | ReturnType<Document["getRoot"]>,
  mrStatsByMaterial?: Map<Material, { meanRoughness: number; meanMetal: number }>,
): SkinWeightAuditResult {
  const root = "getRoot" in docOrRoot ? docOrRoot.getRoot() : docOrRoot;
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  const nodes = scene ? (() => {
    const out: Node[] = [];
    scene.traverse((n) => out.push(n));
    return out;
  })() : root.listNodes();

  let weightedPrimitives = 0;
  let unweightedVertices = 0;
  let unnormalizedVertices = 0;
  let invalidJointVertices = 0;
  let maxWeightSumError = 0;
  let mismatchedBuffers = 0;
  const warnings: CheckWarning[] = [];
  const hairChecked = new Set<Material>();

  for (const node of nodes) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const skin = node.getSkin();
    const nodeOrMeshHair = HAIR_NAME_RE.test(node.getName()) || HAIR_NAME_RE.test(mesh.getName());

    for (const primitive of mesh.listPrimitives()) {
      const mat = primitive.getMaterial();
      if (mat && !hairChecked.has(mat)) {
        const baseTex = mat.getBaseColorTexture();
        const isHair =
          nodeOrMeshHair ||
          HAIR_NAME_RE.test(mat.getName()) ||
          HAIR_NAME_RE.test(baseTex?.getName() ?? "") ||
          HAIR_NAME_RE.test(baseTex?.getURI() ?? "");
        if (isHair) {
          hairChecked.add(mat);
          const [r, g, b] = mat.getBaseColorFactor();
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          const darkOrTextured = luma < 0.35 || Boolean(baseTex);
          const mrTex = mat.getMetallicRoughnessTexture();
          const mrStats = mrStatsByMaterial?.get(mat);
          const metal = mrStats ? mat.getMetallicFactor() * mrStats.meanMetal : mat.getMetallicFactor();
          const rough = mrStats ? mat.getRoughnessFactor() * mrStats.meanRoughness : mat.getRoughnessFactor();
          const hasBadMetal = (!mrTex || Boolean(mrStats)) && metal > 0.05;
          const hasBadRough = (!mrTex || Boolean(mrStats)) && rough < 0.42;
          if (darkOrTextured && (hasBadMetal || hasBadRough)) {
            const label = mat.getName() || mesh.getName() || node.getName() || "hair";
            warnings.push({
              code: "dark-hair-sheen",
              severity: "warn",
              message: `dark hair material '${label}' has metalness=${r3(metal)}, roughness=${r3(rough)} (< 0.42 turns silver under rim lights; set metalness=0 and roughness>=0.42)`,
            });
          }
        }
      }

      if (!skin) continue;
      const mode = primitive.getMode();
      if (
        mode !== Primitive.Mode.TRIANGLES &&
        mode !== Primitive.Mode.TRIANGLE_STRIP &&
        mode !== Primitive.Mode.TRIANGLE_FAN
      ) {
        continue;
      }
      const pos = primitive.getAttribute("POSITION");
      if (!pos) continue;
      const count = pos.getCount();
      const weightSemantics = primitive.listSemantics().filter((s) => /^WEIGHTS_\d+$/.test(s));
      const jointSemantics = primitive.listSemantics().filter((s) => /^JOINTS_\d+$/.test(s));
      if (weightSemantics.length === 0 && jointSemantics.length === 0) continue;

      weightedPrimitives++;
      const sets: {
        weights: NonNullable<ReturnType<Primitive["getAttribute"]>>;
        indices: NonNullable<ReturnType<Primitive["getAttribute"]>>;
        w: number[];
        j: number[];
      }[] = [];
      let badPair = weightSemantics.length !== jointSemantics.length;
      for (const semantic of weightSemantics) {
        const weights = primitive.getAttribute(semantic);
        const indices = primitive.getAttribute(semantic.replace("WEIGHTS_", "JOINTS_"));
        if (!weights || !indices || weights.getCount() !== count || indices.getCount() !== count) {
          badPair = true;
          continue;
        }
        sets.push({ weights, indices, w: [], j: [] });
      }
      if (badPair) {
        mismatchedBuffers++;
        continue;
      }

      const skinJoints = skin.listJoints();
      const indexArr = primitive.getIndices()?.getArray();
      let used: Uint8Array | null = null;
      if (indexArr) {
        used = new Uint8Array(count);
        for (let i = 0; i < indexArr.length; i++) {
          const v = indexArr[i]!;
          if (v < count) used[v] = 1;
        }
      }

      for (let vertex = 0; vertex < count; vertex++) {
        if (used && !used[vertex]) continue;
        let sum = 0;
        let badVertex = false;
        for (const set of sets) {
          set.weights.getElement(vertex, set.w);
          set.indices.getElement(vertex, set.j);
          for (let k = 0; k < set.w.length; k++) {
            const weight = set.w[k] ?? 0;
            const jointIdx = set.j[k] ?? -1;
            if (weight === 0) continue;
            if (!Number.isFinite(weight) || weight < 0 || !skinJoints[jointIdx]) {
              badVertex = true;
              continue;
            }
            sum += weight;
          }
        }
        if (badVertex) {
          invalidJointVertices++;
          continue;
        }
        if (sum === 0) {
          unweightedVertices++;
          continue;
        }
        const err = Math.abs(sum - 1);
        if (err > maxWeightSumError) maxWeightSumError = err;
        if (err > 0.02) unnormalizedVertices++;
      }
    }
  }

  if (mismatchedBuffers > 0 || invalidJointVertices > 0) {
    warnings.push({
      code: "skin-weights-invalid",
      severity: "error",
      message: `skinned mesh has ${mismatchedBuffers} mismatched buffer(s) and ${invalidJointVertices} vertex/vertices with invalid weights or out-of-range joints`,
    });
  }
  if (unweightedVertices > 0) {
    warnings.push({
      code: "skin-weights-zero",
      severity: "warn",
      message: `${unweightedVertices} skinned surface vertex/vertices have zero joint weight sum (will collapse or stay frozen at origin)`,
    });
  }
  if (unnormalizedVertices > 0) {
    warnings.push({
      code: "skin-weights-unnormalized",
      severity: "warn",
      message: `${unnormalizedVertices} skinned vertex/vertices have unnormalized weight sum (max error ${r3(maxWeightSumError)})`,
    });
  }

  return {
    weightedPrimitives,
    unweightedVertices,
    unnormalizedVertices,
    invalidJointVertices,
    maxWeightSumError: r3(maxWeightSumError),
    warnings,
  };
}

function auditedMeshesOf(doc: Document) {
  const root = doc.getRoot();
  const usedMeshes = new Set<ReturnType<typeof root.listMeshes>[number]>();
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (mesh) usedMeshes.add(mesh);
  }
  return usedMeshes.size > 0 ? [...usedMeshes] : root.listMeshes();
}

function edgeKey(u: number, v: number, stride: number): number | string {
  const lo = u < v ? u : v;
  const hi = u < v ? v : u;
  return stride > 0 ? lo * stride + hi : `${lo}:${hi}`;
}

export function auditGeometryHealth(doc: Document): GeometryHealthAudit {
  let nonFinitePositions = 0;
  let degenerateTris = 0;
  let nonManifoldEdges = 0;
  let boundaryEdges = 0;
  const p0 = [0, 0, 0];
  const p1 = [0, 0, 0];
  const p2 = [0, 0, 0];

  for (const mesh of auditedMeshesOf(doc)) {
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMode() !== Primitive.Mode.TRIANGLES) continue;
      const pos = prim.getAttribute("POSITION");
      if (!pos) continue;
      const vertCount = pos.getCount();
      let primHasNonFinite = false;
      for (let v = 0; v < vertCount; v++) {
        pos.getElement(v, p0);
        if (!Number.isFinite(p0[0]) || !Number.isFinite(p0[1]) || !Number.isFinite(p0[2])) {
          nonFinitePositions++;
          primHasNonFinite = true;
        }
      }

      const idx = prim.getIndices();
      const indexCount = idx ? idx.getCount() : vertCount;
      const triCount = Math.floor(indexCount / 3);
      const stride = vertCount < 67_108_864 ? 67_108_864 : 0;
      const edgeCounts = new Map<number | string, number>();

      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getScalar(t * 3) : t * 3;
        const i1 = idx ? idx.getScalar(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getScalar(t * 3 + 2) : t * 3 + 2;
        if (i0 >= vertCount || i1 >= vertCount || i2 >= vertCount || i0 < 0 || i1 < 0 || i2 < 0) {
          degenerateTris++;
          continue;
        }
        if (i0 === i1 || i1 === i2 || i0 === i2) {
          degenerateTris++;
          continue;
        }
        pos.getElement(i0, p0);
        pos.getElement(i1, p1);
        pos.getElement(i2, p2);
        const finite =
          !primHasNonFinite ||
          (Number.isFinite(p0[0]) &&
            Number.isFinite(p0[1]) &&
            Number.isFinite(p0[2]) &&
            Number.isFinite(p1[0]) &&
            Number.isFinite(p1[1]) &&
            Number.isFinite(p1[2]) &&
            Number.isFinite(p2[0]) &&
            Number.isFinite(p2[1]) &&
            Number.isFinite(p2[2]));
        if (!finite) {
          degenerateTris++;
          continue;
        }
        const abx = p1[0]! - p0[0]!;
        const aby = p1[1]! - p0[1]!;
        const abz = p1[2]! - p0[2]!;
        const acx = p2[0]! - p0[0]!;
        const acy = p2[1]! - p0[1]!;
        const acz = p2[2]! - p0[2]!;
        const cx = aby * acz - abz * acy;
        const cy = abz * acx - abx * acz;
        const cz = abx * acy - aby * acx;
        if (Math.hypot(cx, cy, cz) <= 1e-12) degenerateTris++;
        const pairs: [number, number][] = [
          [i0, i1],
          [i1, i2],
          [i2, i0],
        ];
        for (const [u, v] of pairs) {
          if (u === v) continue;
          const k = edgeKey(u, v, stride);
          edgeCounts.set(k, (edgeCounts.get(k) ?? 0) + 1);
        }
      }

      for (const count of edgeCounts.values()) {
        if (count > 2) nonManifoldEdges++;
        else if (count === 1) boundaryEdges++;
      }
    }
  }

  const warnings: CheckWarning[] = [];
  if (nonFinitePositions > 0) {
    warnings.push({
      code: "non-finite-positions",
      severity: "error",
      message: `${nonFinitePositions} vertex position(s) contain NaN or Infinity`,
    });
  }
  if (degenerateTris > 0) {
    warnings.push({
      code: "degenerate-tris",
      severity: "warn",
      message: `${degenerateTris} degenerate triangle(s) (zero area or duplicate indices)`,
    });
  }
  if (nonManifoldEdges > 0) {
    warnings.push({
      code: "non-manifold-edges",
      severity: "warn",
      message: `${nonManifoldEdges} non-manifold edge(s) shared by > 2 triangles`,
    });
  }
  return { nonFinitePositions, degenerateTris, nonManifoldEdges, boundaryEdges, warnings };
}

function primitiveTriangleCount(prim: ReturnType<ReturnType<Document["getRoot"]>["listMeshes"]>[number]["listPrimitives"] extends () => (infer P)[] ? P : never): number {
  const idx = prim.getIndices();
  const pos = prim.getAttribute("POSITION");
  const mode = prim.getMode();
  const count = idx ? idx.getCount() : (pos?.getCount() ?? 0);
  if (mode === Primitive.Mode.TRIANGLES) return Math.floor(count / 3);
  if (mode === Primitive.Mode.TRIANGLE_STRIP || mode === Primitive.Mode.TRIANGLE_FAN) {
    return Math.max(0, count - 2);
  }
  return 0;
}

function nodeGpuInstanceCount(node: Node): number {
  const ext = node.getExtension("EXT_mesh_gpu_instancing") as {
    getAttribute?: (semantic: string) => { getCount(): number } | null;
    listAttributes?: () => { getCount(): number }[];
  } | null;
  if (!ext) return 1;
  const translation = ext.getAttribute?.("TRANSLATION");
  if (translation) return Math.max(0, translation.getCount());
  const firstAttr = ext.listAttributes?.()[0];
  return firstAttr ? Math.max(0, firstAttr.getCount()) : 1;
}

export function auditSceneDrawBudget(doc: Document): SceneDrawBudgetAudit {
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  const meshStats = new Map<ReturnType<typeof root.listMeshes>[number], { tris: number; prims: number }>();
  const getMeshStats = (mesh: ReturnType<typeof root.listMeshes>[number]) => {
    const cached = meshStats.get(mesh);
    if (cached) return cached;
    let tris = 0;
    const prims = mesh.listPrimitives().length;
    for (const prim of mesh.listPrimitives()) tris += primitiveTriangleCount(prim);
    const stats = { tris, prims };
    meshStats.set(mesh, stats);
    return stats;
  };

  const uniqueMeshes = new Set<ReturnType<typeof root.listMeshes>[number]>();
  const contributors: DrawBudgetContributor[] = [];
  let drawnTriangles = 0;
  let drawnPrimitives = 0;

  const visitNode = (node: Node) => {
    const mesh = node.getMesh();
    if (mesh) {
      uniqueMeshes.add(mesh);
      const { tris, prims } = getMeshStats(mesh);
      const instanceCount = nodeGpuInstanceCount(node);
      const nodeDrawnTris = tris * instanceCount;
      const nodeDrawnPrims = prims * instanceCount;
      drawnTriangles += nodeDrawnTris;
      drawnPrimitives += nodeDrawnPrims;
      contributors.push({
        name: node.getName() || mesh.getName() || "mesh",
        meshName: mesh.getName() || node.getName() || "mesh",
        uniqueTriangles: tris,
        instanceCount,
        drawnTriangles: nodeDrawnTris,
        drawnPrimitives: nodeDrawnPrims,
      });
    }
    for (const child of node.listChildren()) visitNode(child);
  };

  if (scene) {
    for (const child of scene.listChildren()) visitNode(child);
  } else {
    for (const node of root.listNodes()) {
      if (!node.getParentNode()) visitNode(node);
    }
  }

  if (uniqueMeshes.size === 0 && root.listMeshes().length > 0) {
    for (const mesh of root.listMeshes()) {
      uniqueMeshes.add(mesh);
      const { tris, prims } = getMeshStats(mesh);
      drawnTriangles += tris;
      drawnPrimitives += prims;
      contributors.push({
        name: mesh.getName() || "mesh",
        meshName: mesh.getName() || "mesh",
        uniqueTriangles: tris,
        instanceCount: 1,
        drawnTriangles: tris,
        drawnPrimitives: prims,
      });
    }
  }

  let uniqueTriangles = 0;
  for (const mesh of uniqueMeshes) uniqueTriangles += getMeshStats(mesh).tris;

  contributors.sort((a, b) => b.drawnTriangles - a.drawnTriangles || b.drawnPrimitives - a.drawnPrimitives);
  return {
    uniqueTriangles,
    drawnTriangles,
    drawnPrimitives,
    topContributors: contributors.slice(0, 3),
  };
}

function hasAnyTexture(mat: Material | null): boolean {
  if (!mat) return false;
  return Boolean(
    mat.getBaseColorTexture() ||
      mat.getMetallicRoughnessTexture() ||
      mat.getNormalTexture() ||
      mat.getOcclusionTexture() ||
      mat.getEmissiveTexture(),
  );
}

const UV_GRID_SIZE = 64;

function rasterizeUvTriangle(
  grid: Uint16Array,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  u2: number,
  v2: number,
) {
  const det = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
  if (Math.abs(det) <= 1e-10) return;
  const invDet = 1 / det;
  const minX = Math.max(0, Math.floor(Math.min(u0, u1, u2) * UV_GRID_SIZE));
  const maxX = Math.min(UV_GRID_SIZE - 1, Math.floor(Math.max(u0, u1, u2) * UV_GRID_SIZE));
  const minY = Math.max(0, Math.floor(Math.min(v0, v1, v2) * UV_GRID_SIZE));
  const maxY = Math.min(UV_GRID_SIZE - 1, Math.floor(Math.max(v0, v1, v2) * UV_GRID_SIZE));
  if (maxX < minX || maxY < minY) return;

  for (let gy = minY; gy <= maxY; gy++) {
    const py = (gy + 0.5) / UV_GRID_SIZE;
    for (let gx = minX; gx <= maxX; gx++) {
      const px = (gx + 0.5) / UV_GRID_SIZE;
      const w0 = ((u1 - px) * (v2 - py) - (u2 - px) * (v1 - py)) * invDet;
      const w1 = ((u2 - px) * (v0 - py) - (u0 - px) * (v2 - py)) * invDet;
      const w2 = 1 - w0 - w1;
      if (w0 > 1e-6 && w1 > 1e-6 && w2 > 1e-6) {
        const cell = gy * UV_GRID_SIZE + gx;
        grid[cell] = Math.min(65535, (grid[cell] ?? 0) + 1);
      }
    }
  }
}

export function auditUvChannels(doc: Document): UvChannelsAudit {
  let uv0Missing = 0;
  let hasUv1 = false;
  let primitivesChecked = 0;
  let outOfUnitSquareVerts = 0;
  let collapsedUvTris = 0;
  let highAnisotropyTris = 0;
  const grid = new Uint16Array(UV_GRID_SIZE * UV_GRID_SIZE);

  const p0 = [0, 0, 0];
  const p1 = [0, 0, 0];
  const p2 = [0, 0, 0];
  const uv0 = [0, 0];
  const uv1 = [0, 0];
  const uv2 = [0, 0];

  for (const mesh of auditedMeshesOf(doc)) {
    for (const prim of mesh.listPrimitives()) {
      const mat = prim.getMaterial();
      if (hasAnyTexture(mat) && !prim.getAttribute("TEXCOORD_0")) uv0Missing++;

      const uv1Attr = prim.getAttribute("TEXCOORD_1");
      if (!uv1Attr) continue;
      hasUv1 = true;
      primitivesChecked++;

      const idx = prim.getIndices();
      const uvCount = uv1Attr.getCount();
      if (idx) {
        const seen = new Uint8Array(uvCount);
        for (let k = 0; k < idx.getCount(); k++) {
          const vi = idx.getScalar(k);
          if (vi >= 0 && vi < uvCount && !seen[vi]) {
            seen[vi] = 1;
            uv1Attr.getElement(vi, uv0);
            const u = uv0[0]!;
            const v = uv0[1]!;
            if (!Number.isFinite(u) || !Number.isFinite(v) || u < -1e-4 || u > 1 + 1e-4 || v < -1e-4 || v > 1 + 1e-4) {
              outOfUnitSquareVerts++;
            }
          }
        }
      } else {
        for (let vi = 0; vi < uvCount; vi++) {
          uv1Attr.getElement(vi, uv0);
          const u = uv0[0]!;
          const v = uv0[1]!;
          if (!Number.isFinite(u) || !Number.isFinite(v) || u < -1e-4 || u > 1 + 1e-4 || v < -1e-4 || v > 1 + 1e-4) {
            outOfUnitSquareVerts++;
          }
        }
      }

      if (prim.getMode() !== Primitive.Mode.TRIANGLES) continue;
      const posAttr = prim.getAttribute("POSITION");
      if (!posAttr) continue;
      const posCount = posAttr.getCount();
      const triCount = Math.floor((idx ? idx.getCount() : Math.min(posCount, uvCount)) / 3);

      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getScalar(t * 3) : t * 3;
        const i1 = idx ? idx.getScalar(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getScalar(t * 3 + 2) : t * 3 + 2;
        if (i0 >= posCount || i1 >= posCount || i2 >= posCount || i0 >= uvCount || i1 >= uvCount || i2 >= uvCount) {
          continue;
        }
        posAttr.getElement(i0, p0);
        posAttr.getElement(i1, p1);
        posAttr.getElement(i2, p2);
        uv1Attr.getElement(i0, uv0);
        uv1Attr.getElement(i1, uv1);
        uv1Attr.getElement(i2, uv2);

        const e1x = p1[0]! - p0[0]!;
        const e1y = p1[1]! - p0[1]!;
        const e1z = p1[2]! - p0[2]!;
        const e2x = p2[0]! - p0[0]!;
        const e2y = p2[1]! - p0[1]!;
        const e2z = p2[2]! - p0[2]!;
        const cx = e1y * e2z - e1z * e2y;
        const cy = e1z * e2x - e1x * e2z;
        const cz = e1x * e2y - e1y * e2x;
        const area3d = 0.5 * Math.hypot(cx, cy, cz);
        if (!Number.isFinite(area3d) || area3d <= 1e-12) continue;

        const du1 = uv1[0]! - uv0[0]!;
        const dv1 = uv1[1]! - uv0[1]!;
        const du2 = uv2[0]! - uv0[0]!;
        const dv2 = uv2[1]! - uv0[1]!;
        const det = du1 * dv2 - du2 * dv1;
        const areaUv = 0.5 * Math.abs(det);
        if (!Number.isFinite(areaUv) || areaUv <= 1e-10) {
          collapsedUvTris++;
          continue;
        }

        const invDet = 1 / det;
        const jux = (dv2 * e1x - dv1 * e2x) * invDet;
        const juy = (dv2 * e1y - dv1 * e2y) * invDet;
        const juz = (dv2 * e1z - dv1 * e2z) * invDet;
        const jvx = (-du2 * e1x + du1 * e2x) * invDet;
        const jvy = (-du2 * e1y + du1 * e2y) * invDet;
        const jvz = (-du2 * e1z + du1 * e2z) * invDet;

        const a = jux * jux + juy * juy + juz * juz;
        const b = jux * jvx + juy * jvy + juz * jvz;
        const c = jvx * jvx + jvy * jvy + jvz * jvz;
        const tr = a + c;
        const disc = Math.sqrt(Math.max(0, (a - c) * (a - c) + 4 * b * b));
        const lambdaMax = 0.5 * (tr + disc);
        const lambdaMin = 0.5 * (tr - disc);
        if (lambdaMin <= 1e-24 || Math.sqrt(lambdaMax / lambdaMin) > 8) {
          highAnisotropyTris++;
        }

        rasterizeUvTriangle(grid, uv0[0]!, uv0[1]!, uv1[0]!, uv1[1]!, uv2[0]!, uv2[1]!);
      }
    }
  }

  let uv1LightmapAudit: Uv1LightmapAudit | null = null;
  const warnings: CheckWarning[] = [];
  if (uv0Missing > 0) {
    warnings.push({
      code: "uv0-missing",
      severity: "warn",
      message: `${uv0Missing} textured primitive(s) lack TEXCOORD_0`,
    });
  }

  if (hasUv1) {
    let coveredCells = 0;
    let overlapCells = 0;
    for (let i = 0; i < grid.length; i++) {
      const count = grid[i]!;
      if (count > 0) coveredCells++;
      if (count > 1) overlapCells++;
    }
    const estimatedOverlapPct = coveredCells > 0 ? r1((overlapCells / coveredCells) * 100) : 0;
    uv1LightmapAudit = {
      primitivesChecked,
      outOfUnitSquareVerts,
      collapsedUvTris,
      highAnisotropyTris,
      estimatedOverlapPct,
    };
    if (outOfUnitSquareVerts > 0) {
      warnings.push({
        code: "uv1-out-of-bounds",
        severity: "warn",
        message: `${outOfUnitSquareVerts} TEXCOORD_1 vertex/vertices lie outside [0, 1] lightmap bounds`,
      });
    }
    if (collapsedUvTris > 0) {
      warnings.push({
        code: "uv1-collapsed-tris",
        severity: "warn",
        message: `${collapsedUvTris} TEXCOORD_1 triangle(s) have collapsed UV area`,
      });
    }
    if (highAnisotropyTris > 0) {
      warnings.push({
        code: "uv1-high-anisotropy",
        severity: "warn",
        message: `${highAnisotropyTris} TEXCOORD_1 triangle(s) exceed 8x UV stretch anisotropy`,
      });
    }
    if (estimatedOverlapPct > 2) {
      warnings.push({
        code: "uv1-overlap",
        severity: "warn",
        message: `TEXCOORD_1 lightmap islands overlap across ~${estimatedOverlapPct}% of covered cells`,
      });
    }
  }

  return { uv0Missing, hasUv1, uv1LightmapAudit, warnings };
}

export async function inspectModel(
  filePath: string,
  opts: { label?: string } = {},
): Promise<ModelCheckReport> {
  const abs = resolve(filePath);
  const fileMB = existsSync(abs) ? r1(statSync(abs).size / 1e6) : 0;
  const missingFiles = missingExternalUris(abs);
  if (missingFiles.length) {
    const warnings = evaluateWarnings({
      filePath: abs,
      size: null,
      min: null,
      max: null,
      triangles: 0,
      layout: "single",
      parts: 0,
      materials: 0,
      texturedMaterials: 0,
      whiteUntexturedMaterials: 0,
      glossyNoMapMaterials: 0,
      maxTexPx: 0,
      vramMB: 0,
      extensions: [],
      missingFiles,
      runtimeErrors: [],
      pieceNames: [],
    });
    const base = {
      file: abs,
      sheet: null,
      ok: false,
      size: null,
      min: null,
      max: null,
      triangles: 0,
      meshes: 0,
      parts: 0,
      layout: "single" as const,
      materials: 0,
      texturedMaterials: 0,
      maxTexPx: 0,
      vramMB: 0,
      skins: 0,
      shapes: 0,
      clips: 0,
      fileMB,
      warnings,
    };
    return { ...base, next: nextAction(base) };
  }

  if (/\.fbx$/i.test(abs)) {
    const mp = await modelParts(abs);
    const warnings = evaluateWarnings({
      filePath: abs,
      label: opts.label,
      size: mp.size,
      min: mp.min,
      max: mp.max,
      triangles: mp.parts.reduce((s, p) => s + p.meshes, 0) > 0 ? 1 : 0,
      layout: mp.skins.length > 0 ? "rigged" : "single",
      parts: mp.parts.length,
      materials: mp.materials.length,
      texturedMaterials: mp.materials.filter((m) => m.maps.includes("baseColor")).length,
      whiteUntexturedMaterials: 0,
      glossyNoMapMaterials: 0,
      maxTexPx: 0,
      vramMB: 0,
      extensions: [],
      missingFiles: [],
      runtimeErrors: [],
      pieceNames: [],
    });
    const base = {
      file: abs,
      sheet: null,
      ok: !warnings.some((w) => w.severity === "error"),
      size: mp.size,
      min: mp.min,
      max: mp.max,
      triangles: 0,
      meshes: mp.parts.reduce((s, p) => s + p.meshes, 0),
      parts: mp.parts.length,
      layout: (mp.skins.length > 0 ? "rigged" : "single") as ModelCheckReport["layout"],
      materials: mp.materials.length,
      texturedMaterials: mp.materials.filter((m) => m.maps.includes("baseColor")).length,
      maxTexPx: 0,
      vramMB: 0,
      skins: mp.skins.length,
      shapes: mp.shapes,
      clips: mp.clips.length,
      fileMB,
      warnings,
    };
    return { ...base, next: nextAction(base) };
  }

  await MeshoptDecoder.ready;
  const doc = await new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ "meshopt.decoder": MeshoptDecoder })
    .read(abs);
  const root = doc.getRoot();
  const rawJson = readGltfJson(abs);
  const exts = [
    ...new Set([
      ...root.listExtensionsUsed().map((e) => e.extensionName),
      ...((rawJson as { extensionsUsed?: string[] } | null)?.extensionsUsed ?? []),
    ]),
  ];
  const scenes = root.listScenes();
  const topNodes = scenes.length ? scenes.flatMap((s) => s.listChildren()) : root.listNodes();
  if (topNodes.some(hasPrimaryMesh)) {
    for (const node of root.listNodes()) {
      if (!node.isDisposed() && isLowerLod(node)) disposeTree(node);
    }
  }

  const skins = root.listSkins();
  const joints = new Set(skins.flatMap((s) => s.listJoints()));
  const scene = root.getDefaultScene() ?? scenes[0];
  let triangles = 0;
  let meshes = 0;
  const usedMaterials = new Set<ReturnType<typeof root.listMaterials>[number]>();
  const usedTextures = new Set<ReturnType<typeof root.listTextures>[number]>();
  const shapeNames = new Set<string>();
  const rgbaPainted = new Set<Material>();
  let maxTargets = 0;

  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    meshes++;
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      const pos = prim.getAttribute("POSITION");
      const mode = prim.getMode();
      if (mode === 4) {
        triangles += Math.floor((idx ? idx.getCount() : (pos?.getCount() ?? 0)) / 3);
      } else if (mode === 5 || mode === 6) {
        const c = idx ? idx.getCount() : (pos?.getCount() ?? 0);
        triangles += Math.max(0, c - 2);
      }
      const mat = prim.getMaterial();
      if (mat) usedMaterials.add(mat);
      if (mat && prim.getAttribute("COLOR_0")?.getElementSize() === 4) rgbaPainted.add(mat);
      const targets = prim.listTargets();
      if (targets.length > maxTargets) maxTargets = targets.length;
      for (const t of targets) {
        const n = t.getName();
        if (n) shapeNames.add(n);
      }
    }
  }

  let texturedMaterials = 0;
  let whiteUntexturedMaterials = 0;
  let glossyNoMapMaterials = 0;
  const solidGlass: string[] = [];
  const surfaceWarnings: CheckWarning[] = [];
  const checkedSurfaceKeys = new Set<string>();
  const mrStatsByMaterial = new Map<Material, { meanRoughness: number; meanMetal: number }>();
  const mrStatsCache = new Map<Texture, { meanRoughness: number; meanMetal: number }>();
  for (const mat of usedMaterials) {
    const baseTex = mat.getBaseColorTexture();
    const mrTex = mat.getMetallicRoughnessTexture();
    const normTex = mat.getNormalTexture();
    const occTex = mat.getOcclusionTexture();
    const emTex = mat.getEmissiveTexture();
    for (const t of [baseTex, mrTex, normTex, occTex, emTex]) if (t) usedTextures.add(t);
    if (baseTex) {
      texturedMaterials++;
    } else {
      const [r, g, b] = mat.getBaseColorFactor();
      if (r >= 0.92 && g >= 0.92 && b >= 0.92) whiteUntexturedMaterials++;
    }
    if (!mrTex && mat.getRoughnessFactor() <= 0.15) glossyNoMapMaterials++;
    if (/glass/i.test(mat.getName()) && !rgbaPainted.has(mat) && (await blendsNothing(mat)))
      solidGlass.push(mat.getName());

    if (mrTex && mrTex.getMimeType() !== "image/ktx2") {
      const cached = mrStatsCache.get(mrTex);
      if (cached) {
        mrStatsByMaterial.set(mat, cached);
      } else {
        const mrImg = mrTex.getImage();
        const mrLabel = mrTex.getURI() || mrTex.getName() || mat.getName() || "metallicRoughnessTexture";
        if (mrImg) {
          try {
            const res = await analyzeArmRoughness(mrImg, mrLabel);
            const stats = { meanRoughness: res.meanRoughness, meanMetal: res.meanMetal };
            mrStatsCache.set(mrTex, stats);
            mrStatsByMaterial.set(mat, stats);
            if (res.warning) surfaceWarnings.push(res.warning);
          } catch {
          }
        }
      }
    }
    if (normTex && normTex.getMimeType() !== "image/ktx2") {
      const normImg = normTex.getImage() ?? null;
      const normLabel = normTex.getURI() || normTex.getName() || mat.getName() || "normalTexture";
      const key = `nor:${normLabel}`;
      if (!checkedSurfaceKeys.has(key)) {
        checkedSurfaceKeys.add(key);
        const baseImg = baseTex && baseTex.getMimeType() !== "image/ktx2" ? baseTex.getImage() : null;
        const occImg = occTex && occTex.getMimeType() !== "image/ktx2" ? occTex.getImage() : null;
        const refBytes = baseImg ?? occImg ?? null;
        try {
          const res = await analyzeNormalOrientation(
            normImg,
            normLabel,
            refBytes ? { bytes: refBytes, kind: "proxy", channel: baseImg ? undefined : 0 } : undefined,
          );
          if (res.warning) surfaceWarnings.push(res.warning);
        } catch {
        }
      }
    }
  }

  let maxTexPx = 0;
  let vramBytes = 0;
  const seenImageHashes = new Set<string>();
  const seenImageRefs = new Set<Uint8Array>();
  for (const tex of usedTextures) {
    const img = tex.getImage();
    if (!img) continue;
    if (seenImageRefs.has(img)) continue;
    seenImageRefs.add(img);
    const imgHash = createHash("sha1").update(img).digest("hex");
    if (seenImageHashes.has(imgHash)) continue;
    seenImageHashes.add(imgHash);
    let dims = readImageDimensions(img);
    if (!dims) {
      try {
        dims = tex.getSize();
      } catch {
        dims = null;
      }
    }
    if (!dims) continue;
    const [tw, th] = dims;
    if (tw > maxTexPx) maxTexPx = tw;
    if (th > maxTexPx) maxTexPx = th;
    const ktx = tex.getMimeType() === "image/ktx2" || isKtx2Bytes(img) ? parseKtx2FormatInfo(img) : null;
    const bpp = ktx ? ktx.bytesPerTexel : 4;
    const mip = ktx ? ktx.mipFactor : 4 / 3;
    vramBytes += tw * th * bpp * mip;
  }
  const vramMB = r1(vramBytes / (1024 * 1024));

  let size: Size3 | null = null;
  let min: Size3 | null = null;
  let max: Size3 | null = null;
  if (scene && skins.length === 0 && triangles > 0) {
    const raw = getBounds(scene);
    const lo = raw.min.map(r3) as Size3;
    const hi = raw.max.map(r3) as Size3;
    const sz = raw.max.map((v, i) => r3(v - raw.min[i]!)) as Size3;
    if (lo.every(Number.isFinite) && hi.every(Number.isFinite) && sz.every(Number.isFinite)) {
      min = lo;
      max = hi;
      size = sz;
    }
  }

  const pieceLayout = rawJson
    ? gltfPieceLayout(rawJson)
    : { pieces: [] as string[], rigged: skins.length > 0, overlappingVariants: false };
  const layout: ModelCheckReport["layout"] =
    skins.length > 0
      ? "rigged"
      : pieceLayout.overlappingVariants && pieceLayout.pieces.length > 1
        ? "variants"
        : pieceLayout.pieces.length > 1
          ? "assembled"
          : "single";

  const namedParts = root
    .listNodes()
    .filter(
      (n) => n.getName() && !joints.has(n) && Boolean(n.getMesh() || n.listChildren().length),
    ).length;

  if (solidGlass.length)
    surfaceWarnings.push({
      code: "solid-glass",
      severity: "warn",
      message: `${solidGlass.join(", ")}: blended with no alpha, so loadModel draws the glass solid (get a Poly Haven model again to wire its opacity map if it has one, else give the mesh clearGlass() from film-stage/surfaces)`,
    });

  const skinAudit = auditSurfaceSkinWeights(doc, mrStatsByMaterial);
  const geometryHealth = auditGeometryHealth(doc);
  const drawBudget = auditSceneDrawBudget(doc);
  const uvAudit = auditUvChannels(doc);
  const effectiveTriangles = Math.max(triangles, drawBudget.drawnTriangles);

  const warnings = [
    ...evaluateWarnings({
      filePath: abs,
      label: opts.label,
      size,
      min,
      max,
      triangles: effectiveTriangles,
      layout,
      parts: namedParts,
      materials: usedMaterials.size,
      texturedMaterials,
      whiteUntexturedMaterials,
      glossyNoMapMaterials,
      maxTexPx,
      vramMB,
      extensions: exts,
      missingFiles: [],
      runtimeErrors: [],
      pieceNames: pieceLayout.pieces,
    }),
    ...surfaceWarnings,
    ...skinAudit.warnings,
    ...geometryHealth.warnings,
    ...uvAudit.warnings,
  ];

  const base = {
    file: abs,
    sheet: null,
    ok: !warnings.some((w) => w.severity === "error"),
    size,
    min,
    max,
    triangles,
    uniqueTriangles: drawBudget.uniqueTriangles,
    drawnTriangles: drawBudget.drawnTriangles,
    drawnPrimitives: drawBudget.drawnPrimitives,
    topContributors: drawBudget.topContributors,
    meshes,
    parts: namedParts,
    layout,
    materials: usedMaterials.size,
    texturedMaterials,
    maxTexPx,
    vramMB,
    skins: skins.length,
    shapes: Math.max(shapeNames.size, maxTargets),
    clips: root.listAnimations().length,
    fileMB,
    geometryHealth: {
      nonFinitePositions: geometryHealth.nonFinitePositions,
      degenerateTris: geometryHealth.degenerateTris,
      nonManifoldEdges: geometryHealth.nonManifoldEdges,
      boundaryEdges: geometryHealth.boundaryEdges,
    },
    uvAudit: {
      uv0Missing: uvAudit.uv0Missing,
      hasUv1: uvAudit.hasUv1,
      uv1LightmapAudit: uvAudit.uv1LightmapAudit,
    },
    warnings,
  };
  return { ...base, next: nextAction(base) };
}

const MIME: Record<string, string> = {
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ktx2": "image/ktx2",
  ".fbx": "application/octet-stream",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
};

interface BunBuildArtifact extends Blob {
  path: string;
  kind: string;
}

interface BunRuntime {
  build(opts: { entrypoints: string[]; target: string }): Promise<{
    success: boolean;
    logs: unknown[];
    outputs: BunBuildArtifact[];
  }>;
  serve(opts: { port: number; fetch: (req: Request) => Response }): {
    url: URL;
    stop(closeActiveConnections?: boolean): void;
  };
  file(path: string): Blob;
  sleepSync?(ms: number): void;
  WebView: (new (opts: {
    backend: { type: string; argv: string[] };
    dataStore?: { directory: string };
  }) => {
    navigate(url: string): Promise<void>;
    evaluate(expr: string): Promise<unknown>;
    close(): void;
  }) & { closeAll?: () => void };
}

const bunRuntime = () => (globalThis as unknown as { Bun: BunRuntime }).Bun;

const CHECK_PAGE_ENTRY = fileURLToPath(
  new URL("../../packages/film-stage/src/check-page.ts", import.meta.url),
);
let bundledPage: Promise<{ files: Map<string, Blob>; entryJs: string }> | undefined;

async function getBundledPage() {
  return (bundledPage ??= (async () => {
    const built = await bunRuntime().build({
      entrypoints: [CHECK_PAGE_ENTRY],
      target: "browser",
    });
    if (!built.success)
      throw new AggregateError(built.logs, `could not bundle ${CHECK_PAGE_ENTRY}`);
    const files = new Map<string, Blob>(
      built.outputs.map((o) => [o.path.replace(/^\.\//, "/"), o]),
    );
    const entryJs = built.outputs.find((o) => o.kind === "entry-point")!.path.replace(/^\.\//, "/");
    return { files, entryJs };
  })());
}

const escXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function composeSheet(
  views: { label: string; jpegBase64: string }[],
  report: ModelCheckReport,
  outPath: string,
) {
  const tile = 512;
  const cols = 3;
  const rows = 2;
  const headerH = 64;
  const width = tile * cols;
  const height = headerH + tile * rows;
  const dims = report.size ? `${report.size.join(" x ")} m` : report.skins ? "rigged" : "empty";
  const badgeColor = !report.ok ? "#c93b3b" : report.warnings.length ? "#c98520" : "#2f8a4e";
  const badgeText = !report.ok
    ? `${report.warnings.length} ERROR`
    : report.warnings.length
      ? `${report.warnings.length} WARN`
      : "OK";
  const title = `${basename(report.file)}  |  ${dims}  |  ${report.triangles.toLocaleString("en-US")} tris  |  ${report.materials} mat (${report.maxTexPx ? `${report.maxTexPx}px, ~${report.vramMB} MB` : report.texturedMaterials ? "textured" : "no tex"})  |  1m grid`;
  const headerSvg = Buffer.from(
    `<svg width="${width}" height="${headerH}" xmlns="http://www.w3.org/2000/svg">
      <rect width="${width}" height="${headerH}" fill="#1a1d23"/>
      <text x="20" y="39" fill="#eef2f7" font-family="Segoe UI, Arial, sans-serif" font-size="20" font-weight="600">${escXml(title)}</text>
      <rect x="${width - 140}" y="14" width="120" height="36" rx="6" fill="${badgeColor}"/>
      <text x="${width - 80}" y="38" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="700" text-anchor="middle">${escXml(badgeText)}</text>
    </svg>`,
  );

  const composites: OverlayOptions[] = [{ input: headerSvg, top: 0, left: 0 }];
  for (let i = 0; i < Math.min(views.length, cols * rows); i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const left = col * tile;
    const top = headerH + row * tile;
    composites.push({ input: Buffer.from(views[i]!.jpegBase64, "base64"), top, left });
    const labelSvg = Buffer.from(
      `<svg width="170" height="30" xmlns="http://www.w3.org/2000/svg">
        <rect x="0" y="0" width="170" height="30" rx="4" fill="#111419" fill-opacity="0.78"/>
        <text x="10" y="20" fill="#f0f4f8" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="600">${escXml(views[i]!.label)}</text>
      </svg>`,
    );
    composites.push({ input: labelSvg, top: top + 10, left: left + 10 });
  }

  mkdirSync(dirname(outPath), { recursive: true });
  await sharp({
    create: { width, height, channels: 3, background: { r: 26, g: 29, b: 35 } },
  })
    .composite(composites)
    .jpeg({ quality: 90 })
    .toFile(outPath);
}

function assetServeRoot(absPath: string): string {
  const dirs = [dirname(absPath)];
  if (/\.gltf$/i.test(absPath)) {
    const raw = readGltfJson(absPath) as {
      buffers?: { uri?: string }[];
      images?: { uri?: string }[];
    } | null;
    for (const item of [...(raw?.buffers ?? []), ...(raw?.images ?? [])]) {
      const uri = item?.uri;
      if (!uri || /^data:/i.test(uri) || /^https?:/i.test(uri)) continue;
      dirs.push(dirname(resolve(dirname(absPath), decodeURIComponent(uri))));
    }
  }
  let root = dirs[0]!;
  for (const dir of dirs.slice(1)) {
    while (true) {
      const rel = relative(root, dir);
      if (!rel || (!rel.startsWith("..") && !isAbsolute(rel))) break;
      const parent = dirname(root);
      if (parent === root) break;
      root = parent;
    }
  }
  return root;
}

type BasisModule = {
  BASIS_URL_PREFIX: string;
  basisAssetFile: (project: string, urlPath: string) => string | null;
};

let basisModPromise: Promise<BasisModule> | undefined;
const loadBasisModule = () =>
  (basisModPromise ??= import(
    new URL("../../packages/live-studio/src/basis-assets.mjs", import.meta.url).href
  ) as Promise<BasisModule>);

export async function startCheckServer(
  serveRoot: string,
  bun = bunRuntime(),
  maps = new Map<string, Uint8Array>(),
) {
  const [{ files, entryJs }, { BASIS_URL_PREFIX, basisAssetFile }] = await Promise.all([
    getBundledPage(),
    loadBasisModule(),
  ]);
  return bun.serve({
    port: 0,
    fetch: (req: Request) => {
      const pathname = new URL(req.url).pathname;
      const map = maps.get(pathname);
      if (map) return new Response(new Uint8Array(map));
      if (pathname.startsWith(BASIS_URL_PREFIX)) {
        const basisFile = basisAssetFile(serveRoot, pathname);
        if (!basisFile) return new Response("not found", { status: 404 });
        const ext = extname(basisFile).toLowerCase();
        return new Response(bun.file(basisFile), {
          headers: { "content-type": MIME[ext] ?? "application/octet-stream" },
        });
      }
      if (pathname.startsWith("/asset/")) {
        const rel = pathname.slice("/asset/".length).split("/").map(decodeURIComponent).join(sep);
        const target = resolve(serveRoot, rel);
        const checkRel = relative(serveRoot, target);
        if (checkRel.startsWith("..") || isAbsolute(checkRel) || !existsSync(target))
          return new Response("not found", { status: 404 });
        const ext = extname(target).toLowerCase();
        return new Response(bun.file(target), {
          headers: { "content-type": MIME[ext] ?? "application/octet-stream" },
        });
      }
      const file = files.get(pathname);
      if (file) {
        return new Response(file, {
          headers: pathname.endsWith(".js")
            ? { "content-type": "text/javascript; charset=utf-8" }
            : undefined,
        });
      }
      if (pathname === "/") {
        return new Response(
          `<!doctype html><script>window.__bootErr="";window.addEventListener("error",e=>{window.__bootErr=e.message||String(e)});window.addEventListener("unhandledrejection",e=>{window.__bootErr=String(e.reason)});</script><script type="module" src="${entryJs}"></script>`,
          {
            headers: { "content-type": "text/html" },
          },
        );
      }
      return new Response("not found", { status: 404 });
    },
  });
}

const DEFAULT_CHECK_RENDER_TIMEOUT_MS = 120_000;
let needsWebViewPipeDrain = false;

function checkRenderTimeoutMs(explicit?: number): number {
  if (explicit !== undefined && Number.isFinite(explicit) && explicit > 0) return explicit;
  const raw = Number(process.env.REAL_ASSET_CHECK_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_CHECK_RENDER_TIMEOUT_MS;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      rejectPromise(new Error(`check render timed out after ${ms} ms (${label})`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolvePromise(value);
      },
      (err) => {
        clearTimeout(timer);
        rejectPromise(err);
      },
    );
  });
}

export async function checkModel(
  filePath: string,
  opts: {
    render?: boolean;
    out?: string;
    label?: string;
    timeoutMs?: number;
    bun?: Partial<BunRuntime>;
  } = {},
): Promise<ModelCheckReport> {
  const abs = resolve(filePath);
  const report = await inspectModel(abs, { label: opts.label });
  if (opts.render === false || !report.ok) return report;

  const serveRoot = assetServeRoot(abs);
  const assetUrl = `/asset/${relative(serveRoot, abs)
    .split(sep)
    .map(encodeURIComponent)
    .join("/")}`;
  const baseBun = bunRuntime();
  const bun: BunRuntime = opts.bun ? { ...baseBun, ...opts.bun } : baseBun;
  const isFbx = /\.fbx$/i.test(abs);
  const gltfMaps = isFbx ? [] : await gltfColourMaps(abs);
  const ktx2 = new Map(gltfMaps.flatMap((m) => (m.ktx2Url && m.bytes ? [[m.ktx2Url, m.bytes]] : [])));
  const pageOptions = {
    ktx2Urls: [...ktx2.keys()],
    ...(gltfMaps.length ? { mapEdge: tileEdge(gltfMaps.length) } : {}),
  };
  const server = await startCheckServer(serveRoot, bun, ktx2);

  let view: InstanceType<BunRuntime["WebView"]> | null = null;
  let tmpProfile: string | null = createWebViewProfile("real-asset-check-chrome-");
  let cleaned = false;
  const closeResources = () => {
    if (cleaned) return;
    cleaned = true;
    const hadView = view !== null;
    try {
      view?.close();
    } catch {}
    view = null;
    if (hadView && typeof bun.WebView.closeAll === "function") {
      needsWebViewPipeDrain = true;
      try {
        bun.WebView.closeAll();
      } catch {}
    }
    try {
      server.stop(true);
    } catch {}
    if (tmpProfile) {
      const profileDir = tmpProfile;
      tmpProfile = null;
      removeProfileDir(profileDir, bun.sleepSync);
    }
  };
  const detachSignals = () => {
    process.off("SIGINT", onSigInt);
    process.off("SIGTERM", onSigTerm);
  };
  const onSigInt = () => {
    detachSignals();
    closeResources();
    if (process.listenerCount("SIGINT") === 0) process.exit(130);
  };
  const onSigTerm = () => {
    detachSignals();
    closeResources();
    if (process.listenerCount("SIGTERM") === 0) process.exit(143);
  };
  process.on("SIGINT", onSigInt);
  process.on("SIGTERM", onSigTerm);

  let rendered: RenderResult;
  try {
    if (needsWebViewPipeDrain) {
      needsWebViewPipeDrain = false;
      await new Promise<void>((resolveDrain) => setTimeout(resolveDrain, 0));
    }
    view = new bun.WebView({
      backend: {
        type: "chrome",
        argv: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", ...CHROME_HYGIENE_ARGV],
      },
      dataStore: { directory: tmpProfile },
    });
    const timeoutMs = checkRenderTimeoutMs(opts.timeoutMs);
    const deadlineAt = Date.now() + timeoutMs;
    const remainingMs = (step: string) => {
      const left = deadlineAt - Date.now();
      if (left <= 0) throw new Error(`check render timed out after ${timeoutMs} ms (${step})`);
      return left;
    };
    await withTimeout(view.navigate(server.url.href), remainingMs("navigate"), "navigate");
    const bootState = (await withTimeout(
      view.evaluate(
        `(async () => { for (let i = 0; i < 100; i++) { if (typeof window.renderCheckViews === "function") return "ok"; if (window.__bootErr) return "err:" + window.__bootErr; await new Promise(r => setTimeout(r, 50)); } return "timeout:" + (window.__bootErr || "renderCheckViews not defined"); })()`,
      ),
      remainingMs("boot"),
      "boot",
    )) as string;
    if (bootState !== "ok") throw new Error(`check page failed to boot (${bootState})`);
    rendered = (await withTimeout(
      view.evaluate(
        `renderCheckViews(${JSON.stringify(assetUrl)}, ${JSON.stringify(pageOptions)})`,
      ),
      remainingMs("renderCheckViews"),
      "renderCheckViews",
    )) as RenderResult;
  } finally {
    detachSignals();
    closeResources();
  }

  if (!report.size && rendered.runtimeSize && rendered.runtimeMin && rendered.runtimeMax) {
    report.size = rendered.runtimeSize;
    report.min = rendered.runtimeMin;
    report.max = rendered.runtimeMax;
    report.warnings.push(
      ...evaluateBoundsWarnings(abs, report.size, report.min, report.max, 0, opts.label),
    );
  }
  if (rendered.runtimeErrors.length) {
    for (const err of rendered.runtimeErrors) {
      report.warnings.push({
        code: "runtime-error",
        severity: "error",
        message: `WebGL runtime error: ${err}`,
      });
    }
    report.ok = false;
  }

  if (rendered.views.length) {
    const safeStem = basename(abs, extname(abs)).replace(/[^\w.-]+/g, "_");
    const outPath = opts.out
      ? resolve(opts.out)
      : join(tmpdir(), "real-asset-check", `${safeStem}.jpg`);
    const drawn = rendered.maps ?? [];
    const sources = isFbx
      ? drawn.map((map) => drawnSource(map, "texture did not load"))
      : gltfMaps.map((map) => {
          const page = drawn.find((d) => d.source === map.ktx2Url);
          return page ? { ...drawnSource(page, "KTX2 did not transcode"), materials: map.materials } : map;
        });
    if (sources.length) {
      const mapSheet = `${outPath.slice(0, outPath.length - extname(outPath).length)}-maps.jpg`;
      mkdirSync(dirname(mapSheet), { recursive: true });
      report.colourMaps = await writeColourMapSheet(sources, mapSheet);
      report.mapSheet = mapSheet;
      for (const map of report.colourMaps.filter((m) => m.unreadable))
        report.warnings.push({
          code: "unreadable-colour-map",
          severity: "warn",
          message: `cannot read the colour map of ${map.materials.join(", ")}: ${map.unreadable}`,
        });
    }
    await composeSheet(rendered.views, report, outPath);
    report.sheet = outPath;
  }
  report.next = nextAction(report);
  return report;
}

export function checkText(report: ModelCheckReport): string {
  const dims = report.size
    ? `${report.size.join(" x ")} m`
    : report.skins
      ? "rigged"
      : "no geometry";
  const bounds =
    report.min && report.max ? ` at [${report.min.join(", ")}]..[${report.max.join(", ")}]` : "";
  const status = !report.ok
    ? "FAIL"
    : report.warnings.length
      ? `WARN (${report.warnings.length})`
      : "OK";
  const instNote =
    report.drawnTriangles !== undefined && report.drawnTriangles !== report.triangles
      ? `, ${report.drawnTriangles.toLocaleString("en-US")} drawn tris (${report.drawnPrimitives ?? 0} prims)`
      : "";
  const lines = [
    `${status}  ${basename(report.file)}  (${report.fileMB} MB)`,
    `size: ${dims}${bounds}`,
    `mesh: ${report.triangles.toLocaleString("en-US")} tris${instNote}, ${report.meshes} mesh(es), ${report.parts} part(s), layout ${report.layout}${report.skins ? `, ${report.skins} skin(s), ${report.shapes} shape(s)` : ""}${report.clips ? `, ${report.clips} clip(s)` : ""}`,
    `materials: ${report.materials} (${report.texturedMaterials} textured)${report.maxTexPx ? `, max texture ${report.maxTexPx}px (~${report.vramMB} MB VRAM)` : ""}`,
    ...report.warnings.map((w) => `  [${w.severity.toUpperCase()} ${w.code}] ${w.message}`),
    ...(report.sheet ? [`sheet: ${report.sheet}`] : []),
    ...(report.mapSheet ? [`colour maps: ${report.mapSheet}`] : []),
    `next: ${report.next}`,
  ];
  return lines.join("\n");
}
