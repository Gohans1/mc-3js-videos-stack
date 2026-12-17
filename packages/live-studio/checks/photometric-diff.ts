import { mkdirSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

import sharp from "sharp";

export interface PhotometricHotspot {
  x: number;
  y: number;
  width: number;
  height: number;
  mae8: number;
}

export interface PhotometricDiffOptions {
  normalizeExposure?: boolean;
  tileSize?: number;
  fgThreshold?: number;
  pictureHeight?: number;
  saveHotspotDir?: string;
}

export function resolveSafeRefPath(rawRef: string, projectRoot: string): string | null {
  if (!rawRef || rawRef.includes("\0")) return null;
  const trimmed = rawRef.trim();
  if (!trimmed) return null;
  try {
    const rootReal = realpathSync(projectRoot);
    const candidate = resolve(rootReal, trimmed);
    const candidateReal = realpathSync(candidate);
    const rel = relative(rootReal, candidateReal);
    if (!rel || rel === ".." || rel.startsWith("../") || rel.startsWith("..\\") || isAbsolute(rel)) {
      return null;
    }
    if (!statSync(candidateReal).isFile()) return null;
    return candidateReal;
  } catch {
    return null;
  }
}

export interface PhotometricDiffReport {
  width: number;
  height: number;
  evApprox: number;
  castRgb8: [number, number, number];
  castRgb8Raw: [number, number, number];
  castRgb8Normalized: [number, number, number];
  contrastRatio: number;
  detail8: [number, number];
  bboxOffset: [number, number, number];
  mae8: number;
  hotspots: PhotometricHotspot[];
  hotspotPaths?: string[];
}

const SRGB_TO_LINEAR = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgbByte(lin: number): number {
  const c = Math.max(0, Math.min(1, lin));
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, s * 255));
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

function percentileSorted(arr: Float64Array, q: number): number {
  if (arr.length === 0) return 0;
  const idx = Math.min(arr.length - 1, Math.max(0, Math.floor((arr.length - 1) * q)));
  return arr[idx]!;
}

function medianFloat32(arr: Float32Array): number {
  if (arr.length === 0) return 0;
  arr.sort();
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 === 1 ? arr[mid]! : (arr[mid - 1]! + arr[mid]!) * 0.5;
}

function medianByte(values: number[]): number {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)]!;
}

function computeDetail8(buf: Buffer, width: number, height: number): number {
  const bx = Math.floor(width / 2);
  const by = Math.floor(height / 2);
  if (bx === 0 || by === 0) return 0;
  const diffs = new Float32Array(bx * by);
  let k = 0;
  for (let y = 0; y + 1 < height; y += 2) {
    for (let x = 0; x + 1 < width; x += 2) {
      const i00 = (y * width + x) * 3;
      const i10 = (y * width + x + 1) * 3;
      const i01 = ((y + 1) * width + x) * 3;
      const i11 = ((y + 1) * width + (x + 1)) * 3;
      const l00 = 0.2126 * buf[i00]! + 0.7152 * buf[i00 + 1]! + 0.0722 * buf[i00 + 2]!;
      const l10 = 0.2126 * buf[i10]! + 0.7152 * buf[i10 + 1]! + 0.0722 * buf[i10 + 2]!;
      const l01 = 0.2126 * buf[i01]! + 0.7152 * buf[i01 + 1]! + 0.0722 * buf[i01 + 2]!;
      const l11 = 0.2126 * buf[i11]! + 0.7152 * buf[i11 + 1]! + 0.0722 * buf[i11 + 2]!;
      diffs[k++] = Math.max(Math.abs(l00 - l10), Math.abs(l00 - l01), Math.abs(l00 - l11));
    }
  }
  return round3(medianFloat32(diffs));
}

function extractForegroundStats(
  buf: Buffer,
  width: number,
  height: number,
  threshold: number,
): { count: number; cx: number; cy: number; diag: number } {
  const borderPad = Math.max(1, Math.min(2, Math.floor(Math.min(width, height) / 4)));
  const bgR: number[] = [];
  const bgG: number[] = [];
  const bgB: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < borderPad || x >= width - borderPad || y < borderPad || y >= height - borderPad) {
        const i = (y * width + x) * 3;
        bgR.push(buf[i]!);
        bgG.push(buf[i + 1]!);
        bgB.push(buf[i + 2]!);
      }
    }
  }
  const mr = medianByte(bgR);
  const mg = medianByte(bgG);
  const mb = medianByte(bgB);

  let count = 0;
  let sumX = 0;
  let sumY = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const d = Math.max(
        Math.abs(buf[i]! - mr),
        Math.abs(buf[i + 1]! - mg),
        Math.abs(buf[i + 2]! - mb),
      );
      if (d > threshold) {
        count++;
        sumX += x + 0.5;
        sumY += y + 0.5;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (count === 0) return { count: 0, cx: 0.5, cy: 0.5, diag: 0 };
  const cx = sumX / (count * width);
  const cy = sumY / (count * height);
  const diag = Math.hypot((maxX - minX + 1) / width, (maxY - minY + 1) / height);
  return { count, cx, cy, diag };
}

export async function compareRenderToReference(
  renderPath: string,
  refPath: string,
  opts: PhotometricDiffOptions = {},
): Promise<PhotometricDiffReport> {
  let renderPipe = sharp(renderPath);
  if (
    typeof opts.pictureHeight === "number" &&
    Number.isFinite(opts.pictureHeight) &&
    opts.pictureHeight > 0
  ) {
    const cropH = Math.floor(opts.pictureHeight);
    const meta = await renderPipe.metadata();
    if (meta.width && meta.height && cropH > 0 && cropH < meta.height) {
      renderPipe = renderPipe.extract({ left: 0, top: 0, width: meta.width, height: cropH });
    }
  }
  const renderImg = await renderPipe
    .toColorspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const width = renderImg.info.width;
  const height = renderImg.info.height;
  const pixelCount = width * height;

  const refBuf = await sharp(refPath)
    .toColorspace("srgb")
    .resize(width, height, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();
  const renderBuf = renderImg.data;

  const logLumaRender = new Float64Array(pixelCount);
  const logLumaRef = new Float64Array(pixelCount);

  let sumLumaRender = 0;
  let sumLumaRef = 0;
  let sumRRender = 0;
  let sumGRender = 0;
  let sumBRender = 0;
  let sumRRef = 0;
  let sumGRef = 0;
  let sumBRef = 0;
  let sumAbsRgb = 0;

  for (let p = 0; p < pixelCount; p++) {
    const i = p * 3;
    const r1 = renderBuf[i]!;
    const g1 = renderBuf[i + 1]!;
    const b1 = renderBuf[i + 2]!;
    const r2 = refBuf[i]!;
    const g2 = refBuf[i + 1]!;
    const b2 = refBuf[i + 2]!;

    sumRRender += r1;
    sumGRender += g1;
    sumBRender += b1;
    sumRRef += r2;
    sumGRef += g2;
    sumBRef += b2;
    sumAbsRgb += Math.abs(r1 - r2) + Math.abs(g1 - g2) + Math.abs(b1 - b2);

    const l1 =
      0.2126 * SRGB_TO_LINEAR[r1]! + 0.7152 * SRGB_TO_LINEAR[g1]! + 0.0722 * SRGB_TO_LINEAR[b1]!;
    const l2 =
      0.2126 * SRGB_TO_LINEAR[r2]! + 0.7152 * SRGB_TO_LINEAR[g2]! + 0.0722 * SRGB_TO_LINEAR[b2]!;
    sumLumaRender += l1;
    sumLumaRef += l2;
    logLumaRender[p] = Math.log10(Math.max(l1, 1e-4));
    logLumaRef[p] = Math.log10(Math.max(l2, 1e-4));
  }

  const meanLumaRender = sumLumaRender / Math.max(1, pixelCount);
  const meanLumaRef = sumLumaRef / Math.max(1, pixelCount);
  const evApprox =
    meanLumaRender <= 1e-7 && meanLumaRef <= 1e-7
      ? 0
      : round3(Math.log2(Math.max(meanLumaRender, 1e-7) / Math.max(meanLumaRef, 1e-7)));

  const evScale =
    meanLumaRender > 1e-7 && meanLumaRef > 1e-7 ? meanLumaRef / meanLumaRender : 1;
  let sumRNorm = 0;
  let sumGNorm = 0;
  let sumBNorm = 0;
  for (let p = 0; p < pixelCount; p++) {
    const i = p * 3;
    sumRNorm += linearToSrgbByte(SRGB_TO_LINEAR[renderBuf[i]!]! * evScale);
    sumGNorm += linearToSrgbByte(SRGB_TO_LINEAR[renderBuf[i + 1]!]! * evScale);
    sumBNorm += linearToSrgbByte(SRGB_TO_LINEAR[renderBuf[i + 2]!]! * evScale);
  }

  const invN = 1 / Math.max(1, pixelCount);
  const castRgb8Raw: [number, number, number] = [
    round3((sumRRender - sumRRef) * invN),
    round3((sumGRender - sumGRef) * invN),
    round3((sumBRender - sumBRef) * invN),
  ];
  const castRgb8Normalized: [number, number, number] = [
    round3((sumRNorm - sumRRef) * invN),
    round3((sumGNorm - sumGRef) * invN),
    round3((sumBNorm - sumBRef) * invN),
  ];
  const castRgb8 = opts.normalizeExposure ? castRgb8Normalized : castRgb8Raw;

  logLumaRender.sort();
  logLumaRef.sort();
  const spreadRender = percentileSorted(logLumaRender, 0.9) - percentileSorted(logLumaRender, 0.1);
  const spreadRef = percentileSorted(logLumaRef, 0.9) - percentileSorted(logLumaRef, 0.1);
  const contrastRatio =
    spreadRef <= 1e-6
      ? spreadRender <= 1e-6
        ? 1
        : round3(spreadRender / 1e-6)
      : round3(spreadRender / spreadRef);

  const detail8: [number, number] = [
    computeDetail8(renderBuf, width, height),
    computeDetail8(refBuf, width, height),
  ];

  const fgThresh = opts.fgThreshold ?? 18;
  const fgRender = extractForegroundStats(renderBuf, width, height, fgThresh);
  const fgRef = extractForegroundStats(refBuf, width, height, fgThresh);
  const bboxOffset: [number, number, number] =
    fgRender.count > 0 && fgRef.count > 0
      ? [
          round3(fgRender.cx - fgRef.cx),
          round3(fgRender.cy - fgRef.cy),
          round3(fgRender.diag / Math.max(fgRef.diag, 1e-6)),
        ]
      : [0, 0, 1];

  const mae8 = round3(sumAbsRgb / Math.max(1, pixelCount * 3));

  const rawTileSize =
    opts.tileSize ??
    (Math.min(width, height) >= 256 ? 128 : Math.max(8, Math.floor(Math.min(width, height) / 2)));
  const tileSize = Math.max(1, Math.floor(Number.isFinite(rawTileSize) ? rawTileSize : 128));
  const candidates: Array<PhotometricHotspot & { mse: number }> = [];
  for (let ty = 0; ty < height; ty += tileSize) {
    const th = Math.min(tileSize, height - ty);
    for (let tx = 0; tx < width; tx += tileSize) {
      const tw = Math.min(tileSize, width - tx);
      let tileAbs = 0;
      let tileSq = 0;
      for (let y = ty; y < ty + th; y++) {
        for (let x = tx; x < tx + tw; x++) {
          const i = (y * width + x) * 3;
          const dr = renderBuf[i]! - refBuf[i]!;
          const dg = renderBuf[i + 1]! - refBuf[i + 1]!;
          const db = renderBuf[i + 2]! - refBuf[i + 2]!;
          tileAbs += Math.abs(dr) + Math.abs(dg) + Math.abs(db);
          tileSq += dr * dr + dg * dg + db * db;
        }
      }
      const denom = Math.max(1, tw * th * 3);
      const tileMae = tileAbs / denom;
      if (tileMae > 0) {
        candidates.push({
          x: tx,
          y: ty,
          width: tw,
          height: th,
          mae8: round3(tileMae),
          mse: tileSq / denom,
        });
      }
    }
  }
  candidates.sort((a, b) => b.mse - a.mse || b.mae8 - a.mae8);
  const hotspots: PhotometricHotspot[] = candidates
    .slice(0, 2)
    .map(({ x, y, width: tw, height: th, mae8: tileMae }) => ({
      x,
      y,
      width: tw,
      height: th,
      mae8: tileMae,
    }));

  const report: PhotometricDiffReport = {
    width,
    height,
    evApprox,
    castRgb8,
    castRgb8Raw,
    castRgb8Normalized,
    contrastRatio,
    detail8,
    bboxOffset,
    mae8,
    hotspots,
  };

  if (opts.saveHotspotDir && hotspots.length > 0) {
    mkdirSync(opts.saveHotspotDir, { recursive: true });
    const hotspotPaths: string[] = [];
    for (let idx = 0; idx < hotspots.length; idx++) {
      const h = hotspots[idx]!;
      const refCrop = await sharp(refBuf, { raw: { width, height, channels: 3 } })
        .extract({ left: h.x, top: h.y, width: h.width, height: h.height })
        .png()
        .toBuffer();
      const renderCrop = await sharp(renderBuf, { raw: { width, height, channels: 3 } })
        .extract({ left: h.x, top: h.y, width: h.width, height: h.height })
        .png()
        .toBuffer();
      const outFile = join(opts.saveHotspotDir, `hotspot_${idx}.png`);
      await sharp({
        create: {
          width: h.width * 2,
          height: h.height,
          channels: 3,
          background: { r: 0, g: 0, b: 0 },
        },
      })
        .composite([
          { input: refCrop, left: 0, top: 0 },
          { input: renderCrop, left: h.width, top: 0 },
        ])
        .png()
        .toFile(outFile);
      hotspotPaths.push(outFile);
    }
    report.hotspotPaths = hotspotPaths;
  }

  return report;
}
