import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { type Node, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { getBounds } from "@gltf-transform/functions";
import { MeshoptDecoder } from "meshoptimizer";
import sharp, { type OverlayOptions } from "sharp";

import type { RenderResult } from "../../packages/film-stage/src/check-page";
import { gltfPieceLayout } from "./fab";
import { SPEC_GLOSS, UNLIT } from "./glb";
import { modelParts } from "./parts";

export type CheckSeverity = "error" | "warn";
export type CheckWarning = { code: string; severity: CheckSeverity; message: string };
export type Size3 = [number, number, number];

export interface ModelCheckReport {
  file: string;
  sheet: string | null;
  ok: boolean;
  size: Size3 | null;
  min: Size3 | null;
  max: Size3 | null;
  triangles: number;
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

function readImageDimensions(bytes: Uint8Array): [number, number] | null {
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

function nextAction(report: Omit<ModelCheckReport, "next">): string {
  const codes = new Set(report.warnings.map((w) => w.code));
  if (
    codes.has("missing-file") ||
    codes.has("empty") ||
    codes.has("spec-gloss") ||
    codes.has("runtime-error")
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
  return hints.length ? hints.join("; ") : "ready to load with loadModel(...)";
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
  }

  let maxTexPx = 0;
  let vramBytes = 0;
  for (const tex of usedTextures) {
    const img = tex.getImage();
    if (!img) continue;
    const dims = tex.getSize() ?? readImageDimensions(img);
    if (!dims) continue;
    const [tw, th] = dims;
    if (tw > maxTexPx) maxTexPx = tw;
    if (th > maxTexPx) maxTexPx = th;
    vramBytes += tw * th * 4 * 1.33;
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

  const warnings = evaluateWarnings({
    filePath: abs,
    label: opts.label,
    size,
    min,
    max,
    triangles,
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
  });

  const base = {
    file: abs,
    sheet: null,
    ok: !warnings.some((w) => w.severity === "error"),
    size,
    min,
    max,
    triangles,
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
  ".fbx": "application/octet-stream",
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
  WebView: new (opts: { backend: { type: string; argv: string[] } }) => {
    navigate(url: string): Promise<void>;
    evaluate(expr: string): Promise<unknown>;
    close(): void;
  };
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
  const title = `${basename(report.file)}  |  ${dims}  |  ${report.triangles.toLocaleString("en-US")} tris  |  ${report.materials} mat (${report.maxTexPx ? `${report.maxTexPx}px, ~${report.vramMB} MB` : "no tex"})  |  1m grid`;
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

export async function checkModel(
  filePath: string,
  opts: { render?: boolean; out?: string; label?: string } = {},
): Promise<ModelCheckReport> {
  const abs = resolve(filePath);
  const report = await inspectModel(abs, { label: opts.label });
  if (opts.render === false || !report.ok) return report;

  const { files, entryJs } = await getBundledPage();
  const serveRoot = assetServeRoot(abs);
  const assetUrl = `/asset/${relative(serveRoot, abs)
    .split(sep)
    .map(encodeURIComponent)
    .join("/")}`;
  const bun = bunRuntime();
  const server = bun.serve({
    port: 0,
    fetch: (req: Request) => {
      const pathname = new URL(req.url).pathname;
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

  const view = new bun.WebView({
    backend: { type: "chrome", argv: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] },
  });
  let rendered: RenderResult;
  try {
    await view.navigate(server.url.href);
    const bootState = (await view.evaluate(
      `(async () => { for (let i = 0; i < 100; i++) { if (typeof window.renderCheckViews === "function") return "ok"; if (window.__bootErr) return "err:" + window.__bootErr; await new Promise(r => setTimeout(r, 50)); } return "timeout:" + (window.__bootErr || "renderCheckViews not defined"); })()`,
    )) as string;
    if (bootState !== "ok") throw new Error(`check page failed to boot (${bootState})`);
    rendered = (await view.evaluate(
      `renderCheckViews(${JSON.stringify(assetUrl)})`,
    )) as RenderResult;
  } finally {
    view.close();
    server.stop(true);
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
  const lines = [
    `${status}  ${basename(report.file)}  (${report.fileMB} MB)`,
    `size: ${dims}${bounds}`,
    `mesh: ${report.triangles.toLocaleString("en-US")} tris, ${report.meshes} mesh(es), ${report.parts} part(s), layout ${report.layout}${report.skins ? `, ${report.skins} skin(s), ${report.shapes} shape(s)` : ""}${report.clips ? `, ${report.clips} clip(s)` : ""}`,
    `materials: ${report.materials} (${report.texturedMaterials} textured)${report.maxTexPx ? `, max texture ${report.maxTexPx}px (~${report.vramMB} MB VRAM)` : ""}`,
    ...report.warnings.map((w) => `  [${w.severity.toUpperCase()} ${w.code}] ${w.message}`),
    ...(report.sheet ? [`sheet: ${report.sheet}`] : []),
    `next: ${report.next}`,
  ];
  return lines.join("\n");
}
