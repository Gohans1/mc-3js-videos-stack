import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";

import sharp from "sharp";

import { partPath, renameWithRetrySync } from "./atomic";
import { UsageError } from "./usage-error";

export function bleedRgba(
  data: Uint8Array | Buffer,
  width: number,
  height: number,
  solidThreshold = 200,
): void {
  const total = width * height;
  if (total <= 0 || data.length < total * 4) return;
  const done = new Uint8Array(total);
  let edge: number[] = [];
  for (let i = 0; i < total; i++) {
    if ((data[i * 4 + 3] ?? 0) >= solidThreshold) {
      done[i] = 1;
      edge.push(i);
    }
  }
  if (!edge.length || edge.length === total) return;
  while (edge.length) {
    const next: number[] = [];
    for (const i of edge) {
      const x = i % width;
      const y = Math.floor(i / width);
      const srcOff = i * 4;
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ] as const) {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const n = ny * width + nx;
        if (done[n]) continue;
        done[n] = 1;
        const dstOff = n * 4;
        data[dstOff] = data[srcOff]!;
        data[dstOff + 1] = data[srcOff + 1]!;
        data[dstOff + 2] = data[srcOff + 2]!;
        next.push(n);
      }
    }
    edge = next;
  }
}

export async function bleedPngBuffer(bytes: Uint8Array): Promise<Uint8Array> {
  const pic = sharp(bytes);
  const meta = await pic.metadata();
  if (!meta.hasAlpha) return bytes;
  const { data, info } = await pic
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  bleedRgba(data, info.width, info.height);
  const out = await sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();
  return new Uint8Array(out);
}

type EncodeToKtx2Fn = (
  input: Uint8Array,
  opts: {
    isUASTC?: boolean;
    uastcLDRQualityLevel?: number;
    generateMipmap?: boolean;
    needSupercompression?: boolean;
    isNormalMap?: boolean;
    isPerceptual?: boolean;
    isSetKTX2SRGBTransferFunc?: boolean;
    enableDebug?: boolean;
    imageDecoder: () => Promise<{ width: number; height: number; data: Uint8Array }>;
  },
) => Promise<Uint8Array>;

let cachedKtx2Encoder: EncodeToKtx2Fn | null | undefined;
let cachedToktxAvailable: boolean | undefined;

export function hasToktxBinary(): boolean {
  if (cachedToktxAvailable !== undefined) return cachedToktxAvailable;
  const probe = spawnSync("toktx", ["--version"], { timeout: 10_000, windowsHide: true });
  cachedToktxAvailable = !probe.error && probe.status === 0;
  return cachedToktxAvailable;
}

async function loadKtx2Encoder(): Promise<EncodeToKtx2Fn | null> {
  if (cachedKtx2Encoder !== undefined) return cachedKtx2Encoder;
  try {
    const pkgName = "ktx2-encoder";
    const mod = (await import(pkgName)) as { encodeToKTX2?: EncodeToKtx2Fn };
    if (typeof mod.encodeToKTX2 === "function") {
      cachedKtx2Encoder = mod.encodeToKTX2;
      return cachedKtx2Encoder;
    }
  } catch {
  }
  const probeRoots = [process.cwd(), resolve(import.meta.dir, "../..")];
  for (const root of probeRoots) {
    try {
      const req = createRequire(join(root, "package.json"));
      const resolved = req.resolve("ktx2-encoder");
      const mod = (await import(resolved)) as { encodeToKTX2?: EncodeToKtx2Fn };
      if (typeof mod.encodeToKTX2 === "function") {
        cachedKtx2Encoder = mod.encodeToKTX2;
        return cachedKtx2Encoder;
      }
    } catch {
    }
  }
  cachedKtx2Encoder = null;
  return null;
}

export async function canUseKtx2Fallback(): Promise<boolean> {
  return (await loadKtx2Encoder()) !== null;
}

let logSuppressDepth = 0;
let savedConsoleLog: typeof console.log | null = null;
let encodeChain: Promise<unknown> = Promise.resolve();

export async function encodeKtx2Fallback(
  rgba: Uint8Array,
  width: number,
  height: number,
  srgb: boolean,
): Promise<Uint8Array | null> {
  const encode = await loadKtx2Encoder();
  if (!encode) return null;
  const task = encodeChain.then(async () => {
    if (logSuppressDepth === 0) {
      savedConsoleLog = console.log;
      console.log = () => {};
    }
    logSuppressDepth++;
    try {
      return await encode(new Uint8Array(1), {
        isUASTC: true,
        uastcLDRQualityLevel: 2,
        generateMipmap: true,
        needSupercompression: true,
        isNormalMap: false,
        isPerceptual: srgb,
        isSetKTX2SRGBTransferFunc: srgb,
        enableDebug: false,
        imageDecoder: () => Promise.resolve({ width, height, data: new Uint8Array(rgba) }),
      });
    } finally {
      logSuppressDepth--;
      if (logSuppressDepth === 0 && savedConsoleLog) {
        console.log = savedConsoleLog;
        savedConsoleLog = null;
      }
    }
  });
  encodeChain = task.catch(() => undefined);
  return await task;
}

export async function encodeImageToKtx2(
  imgBytes: Uint8Array | Buffer,
  opts: {
    maxPx: number;
    srgb: boolean;
    hasToktx?: boolean;
    scratchDir?: string;
    tag?: string;
  },
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const whole4 = (n: number) => Math.max(4, Math.round(n / 4) * 4);
  const pic = sharp(imgBytes);
  const meta = await pic.metadata();
  const w = meta.width ?? 4;
  const h = meta.height ?? 4;
  const scale = Math.min(1, opts.maxPx / Math.max(w, h));
  const rw = whole4(Math.max(4, Math.round(w * scale)));
  const rh = whole4(Math.max(4, Math.round(h * scale)));

  const useToktx = opts.hasToktx ?? hasToktxBinary();
  if (useToktx && opts.scratchDir) {
    const tag = opts.tag ?? "tex";
    const srcPng = join(opts.scratchDir, `${tag}.png`);
    const dstKtx = join(opts.scratchDir, `${tag}.ktx2`);
    await pic.resize(rw, rh, { fit: "fill" }).png().toFile(srcPng);
    const enc = spawnSync(
      "toktx",
      [
        "--t2",
        "--uastc",
        "2",
        "--genmipmap",
        "--zcmp",
        "5",
        ...(opts.srgb ? ["--assign_oetf", "srgb"] : ["--assign_oetf", "linear"]),
        dstKtx,
        srcPng,
      ],
      { windowsHide: true, encoding: "utf8", timeout: 300_000 },
    );
    if (enc.error || enc.status !== 0) {
      throw new Error(`toktx failed: ${enc.stderr || enc.error?.message || "unknown error"}`);
    }
    return { bytes: new Uint8Array(readFileSync(dstKtx)), width: rw, height: rh };
  }

  const { data, info } = await pic
    .resize(rw, rh, { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const ktx = await encodeKtx2Fallback(new Uint8Array(data), info.width, info.height, opts.srgb);
  if (!ktx) {
    throw new Error("ktx2-encoder fallback failed to encode texture");
  }
  return { bytes: ktx, width: info.width, height: info.height };
}

type GltfMaterialJson = {
  name?: string;
  alphaMode?: string;
  alphaCutoff?: number;
  pbrMetallicRoughness?: {
    baseColorTexture?: { index?: number };
  };
};

type GltfImageJson = {
  uri?: string;
  mimeType?: string;
  name?: string;
};

type GltfDocJson = {
  materials?: GltfMaterialJson[];
  textures?: { source?: number }[];
  images?: GltfImageJson[];
};

export const ALPHA_FILE = /_(?:alpha|opacity)(?:_\d+k)?\.(?:png|jpg|jpeg)$/i;

function alphaStem(alphaPath: string): string {
  const base = basename(alphaPath, extname(alphaPath));
  return base.replace(/_(?:alpha|opacity)(?:_\d+k)?$/i, "").toLowerCase();
}

export async function wireModelAlphaFiles(
  gltfPath: string,
  folder: string,
  alphaRels: string[],
): Promise<string[]> {
  if (!alphaRels.length || !existsSync(gltfPath)) return [];
  let doc: GltfDocJson;
  try {
    doc = JSON.parse(readFileSync(gltfPath, "utf8")) as GltfDocJson;
  } catch {
    return [];
  }
  const images = doc.images ?? [];
  const textures = doc.textures ?? [];
  const materials = doc.materials ?? [];
  const wired: string[] = [];
  const closestSet = alphaRels.toSorted((a, b) => alphaStem(b).length - alphaStem(a).length);

  for (const mat of materials) {
    const texIdx = mat.pbrMetallicRoughness?.baseColorTexture?.index;
    if (texIdx === undefined) continue;
    const imgIdx = textures[texIdx]?.source;
    if (imgIdx === undefined) continue;
    const img = images[imgIdx];
    if (!img?.uri || img.uri.startsWith("data:")) continue;
    const diffPath = resolve(dirname(gltfPath), decodeURIComponent(img.uri));
    if (!existsSync(diffPath)) continue;

    const matName = (mat.name ?? "").toLowerCase();
    const imgName = (img.name ?? "").toLowerCase();
    const diffBase = basename(diffPath, extname(diffPath)).toLowerCase();
    const isAlphaMat =
      mat.alphaMode === "MASK" ||
      mat.alphaMode === "BLEND" ||
      imgName.includes("alpha") ||
      /leaf|leaves|foliage|grass|fern|frond|petal|bush|shrub/.test(`${matName} ${imgName}`);
    if (!isAlphaMat) continue;

    const pickedRel =
      closestSet.find((rel) => {
        const stem = alphaStem(rel);
        const part = stem.split("_").pop() ?? stem;
        return (
          diffBase.startsWith(stem) ||
          (matName && (matName === stem || matName.endsWith(`_${part}`))) ||
          imgName.includes(`${stem}_alpha`) ||
          imgName.includes(`${stem}_opacity`)
        );
      }) ?? (alphaRels.length === 1 ? alphaRels[0] : undefined);
    if (!pickedRel) continue;

    const alphaPath = resolve(folder, pickedRel);
    if (!existsSync(alphaPath)) continue;

    try {
      const diffBytes = readFileSync(diffPath);
      const alphaBytes = readFileSync(alphaPath);
      const diffMeta = await sharp(diffBytes).metadata();
      const width = diffMeta.width;
      const height = diffMeta.height;
      if (!width || !height) continue;

      const rgbRaw = await sharp(diffBytes)
        .removeAlpha()
        .raw()
        .toBuffer();
      const alphaRaw = await sharp(alphaBytes)
        .resize(width, height, { fit: "fill" })
        .greyscale()
        .raw()
        .toBuffer();

      const rgba = Buffer.allocUnsafe(width * height * 4);
      for (let i = 0; i < width * height; i++) {
        rgba[i * 4] = rgbRaw[i * 3]!;
        rgba[i * 4 + 1] = rgbRaw[i * 3 + 1]!;
        rgba[i * 4 + 2] = rgbRaw[i * 3 + 2]!;
        rgba[i * 4 + 3] = alphaRaw[i]!;
      }
      bleedRgba(rgba, width, height, mat.alphaMode === "BLEND" ? 1 : undefined);

      const pngUri = img.uri.replace(/\.[^./\\]+$/, ".png");
      const pngPath = resolve(dirname(gltfPath), decodeURIComponent(pngUri));
      const tmpPath = partPath(pngPath, ".png");
      try {
        await sharp(rgba, { raw: { width, height, channels: 4 } })
          .png()
          .toFile(tmpPath);
        renameWithRetrySync(tmpPath, pngPath);
      } catch (err) {
        rmSync(tmpPath, { force: true });
        throw err;
      }
      img.uri = pngUri;
      img.mimeType = "image/png";
      if (!mat.alphaMode || mat.alphaMode === "OPAQUE") {
        mat.alphaMode = "MASK";
        mat.alphaCutoff ??= 0.5;
      }
      wired.push(basename(pickedRel));
    } catch {
      continue;
    }
  }

  if (wired.length) {
    const stageGltf = partPath(gltfPath, ".gltf");
    try {
      writeFileSync(stageGltf, JSON.stringify(doc, null, 2));
      renameWithRetrySync(stageGltf, gltfPath);
    } catch (err) {
      rmSync(stageGltf, { force: true });
      throw err;
    }
  }
  return [...new Set(wired)];
}

export function shouldKeepRawForReadback(
  label: string,
  keepPatterns: readonly string[],
  manifestKeepSet?: ReadonlySet<string>,
): boolean {
  const lower = label.toLowerCase();
  if (manifestKeepSet?.has(lower)) return true;
  if (keepPatterns.some((p) => p && lower.includes(p.toLowerCase()))) return true;
  return false;
}

export const scratchDir = (start: string) => {
  const dir = mkdtempSync(join(tmpdir(), start));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

export async function needKtx2(advice = "") {
  const hasToktx = hasToktxBinary();
  if (!hasToktx && !(await canUseKtx2Fallback()))
    throw new UsageError(
      `--ktx2 requires toktx (KTX-Software) on PATH or ktx2-encoder installed${advice}`,
    );
  return hasToktx;
}

export async function packArmChannelsToPng(
  sources: { ao?: string; rough?: string; metal?: string },
  maxDataSize: number,
): Promise<{ png: Buffer; width: number; height: number }> {
  const probeSrc = sources.ao ?? sources.rough ?? sources.metal!;
  const probeMeta = await sharp(probeSrc).metadata();
  const srcW = probeMeta.width ?? 1024;
  const srcH = probeMeta.height ?? 1024;
  const scale = Math.min(1, maxDataSize / srcW, maxDataSize / srcH);
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));
  const loadChan = async (src: string | undefined, fallback: number) => {
    if (!src) return new Uint8Array(targetW * targetH).fill(fallback);
    const { data } = await sharp(src)
      .resize(targetW, targetH, { fit: "fill" })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return new Uint8Array(data.buffer, data.byteOffset, targetW * targetH);
  };
  const [ao, rough, metal] = await Promise.all([
    loadChan(sources.ao, 255),
    loadChan(sources.rough, 255),
    loadChan(sources.metal, 0),
  ]);
  const rgb = new Uint8Array(targetW * targetH * 3);
  for (let i = 0; i < targetW * targetH; i++) {
    rgb[i * 3] = ao[i]!;
    rgb[i * 3 + 1] = rough[i]!;
    rgb[i * 3 + 2] = metal[i]!;
  }
  const png = await sharp(rgb, { raw: { width: targetW, height: targetH, channels: 3 } })
    .png()
    .toBuffer();
  return { png, width: targetW, height: targetH };
}

export type MapCoding = {
  name: string;
  from?: string;
  ao?: string;
  rough?: string;
  metal?: string;
  to: string;
  srgb: boolean;
  maxPx: number;
};

export async function codeMaps(maps: MapCoding[], form: { ktx2: boolean; light: boolean }) {
  const hasToktx = form.ktx2 && (await needKtx2());
  const scratch = form.ktx2 ? scratchDir("ra-surf-ktx2-") : "";
  for (const [i, map] of maps.entries()) {
    const { maxPx, srgb, to } = map;
    const raw = map.from ? readFileSync(map.from) : (await packArmChannelsToPng(map, maxPx)).png;
    if (form.ktx2) {
      const opts = { maxPx, srgb, hasToktx, scratchDir: scratch, tag: `map_${i}` };
      writeFileSync(to, (await encodeImageToKtx2(raw, opts)).bytes);
      continue;
    }
    const pic = sharp(raw).resize(maxPx, maxPx, { fit: "inside", withoutEnlargement: true });
    await (form.light ? pic.webp({ quality: 88 }) : pic.removeAlpha().jpeg({ quality: 94 })).toFile(to);
  }
}
