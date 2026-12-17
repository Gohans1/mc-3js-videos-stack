export const THRESHOLD_SEAM_EPSILON_M = 1e-5;
export const DEFAULT_THRESHOLD_SEAM_MAX_MEAN_LUMA_DELTA = 0.012;
export const DEFAULT_THRESHOLD_SEAM_MAX_P99_DELTA = 0.05;
export const DEFAULT_THRESHOLD_SEAM_BLOCK_SIZE = 8;

export type RgbaBuffer = Uint8Array | Uint8ClampedArray;
export type Vec3Tuple = [number, number, number];

export interface ThresholdSeamPairOptions {
  maxMeanLumaDelta?: number;
  maxP99Delta?: number;
  maxBlockDelta?: number;
  blockSize?: number;
}

export interface ThresholdSeamPairResult {
  width: number;
  height: number;
  pixelCount: number;
  meanAbsLumaDelta: number;
  medianAbsRgbDelta: number;
  p99AbsPixelDelta: number;
  maxBlockDelta: number;
  maxPixelDelta: number;
  blockSize: number;
  pass: boolean;
  reasons: string[];
}

export interface ThresholdPortalSpec {
  name?: string;
  pos: Vec3Tuple;
  normal: Vec3Tuple;
  t?: number;
  fov?: number;
  roll?: number;
  lookDistance?: number;
  maxMeanLumaDelta?: number;
  maxP99Delta?: number;
  maxBlockDelta?: number;
}

export interface ThresholdSeamCameraPose {
  p: Vec3Tuple;
  l: Vec3Tuple;
  fov?: number;
  roll?: number;
}

export interface ThresholdSeamCameraPair {
  portalName: string;
  direction: "forward" | "reverse";
  t?: number;
  epsilonM: number;
  camA: ThresholdSeamCameraPose;
  camB: ThresholdSeamCameraPose;
  maxMeanLumaDelta?: number;
  maxP99Delta?: number;
  maxBlockDelta?: number;
}

function percentileFromHist(hist: Uint32Array, total: number, quantile: number): number {
  const rank = Math.min(total, Math.max(1, Math.ceil(total * quantile)));
  let acc = 0;
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i]!;
    if (acc >= rank) return i;
  }
  return hist.length - 1;
}

function finiteThreshold(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

export function analyzeThresholdSeamPair(
  rgbaA: RgbaBuffer,
  rgbaB: RgbaBuffer,
  width: number,
  height: number,
  opts: ThresholdSeamPairOptions = {},
): ThresholdSeamPairResult {
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new RangeError(`threshold-seam: invalid image dimensions ${width}x${height}`);
  }
  const pixelCount = width * height;
  const requiredBytes = pixelCount * 4;
  if (rgbaA.length < requiredBytes || rgbaB.length < requiredBytes) {
    throw new RangeError(
      `threshold-seam: expected at least ${requiredBytes} RGBA bytes for ${width}x${height}, got ${rgbaA.length} and ${rgbaB.length}`,
    );
  }

  const blockSize =
    typeof opts.blockSize === "number" && Number.isInteger(opts.blockSize) && opts.blockSize > 0
      ? opts.blockSize
      : DEFAULT_THRESHOLD_SEAM_BLOCK_SIZE;
  const maxMeanLumaDelta = finiteThreshold(
    opts.maxMeanLumaDelta,
    DEFAULT_THRESHOLD_SEAM_MAX_MEAN_LUMA_DELTA,
  );
  const maxP99Delta = finiteThreshold(opts.maxP99Delta, DEFAULT_THRESHOLD_SEAM_MAX_P99_DELTA);
  const maxBlockThreshold =
    typeof opts.maxBlockDelta === "number" && Number.isFinite(opts.maxBlockDelta) && opts.maxBlockDelta >= 0
      ? opts.maxBlockDelta
      : null;

  const maxChannelHist = new Uint32Array(256);
  const sumRgbHist = new Uint32Array(766);
  let sumLumaDelta = 0;
  let maxPixelDiffByte = 0;

  for (let i = 0; i < requiredBytes; i += 4) {
    const rA = rgbaA[i]!;
    const gA = rgbaA[i + 1]!;
    const bA = rgbaA[i + 2]!;
    const rB = rgbaB[i]!;
    const gB = rgbaB[i + 1]!;
    const bB = rgbaB[i + 2]!;

    const dr = rA >= rB ? rA - rB : rB - rA;
    const dg = gA >= gB ? gA - gB : gB - gA;
    const db = bA >= bB ? bA - bB : bB - bA;
    const maxCh = dr >= dg ? (dr >= db ? dr : db) : dg >= db ? dg : db;
    const sumCh = dr + dg + db;

    maxChannelHist[maxCh]!++;
    sumRgbHist[sumCh]!++;
    if (maxCh > maxPixelDiffByte) maxPixelDiffByte = maxCh;

    const lumaA = 0.2126 * rA + 0.7152 * gA + 0.0722 * bA;
    const lumaB = 0.2126 * rB + 0.7152 * gB + 0.0722 * bB;
    sumLumaDelta += lumaA >= lumaB ? lumaA - lumaB : lumaB - lumaA;
  }

  let maxBlockDelta = 0;
  for (let y0 = 0; y0 < height; y0 += blockSize) {
    const y1 = Math.min(height, y0 + blockSize);
    for (let x0 = 0; x0 < width; x0 += blockSize) {
      const x1 = Math.min(width, x0 + blockSize);
      let blockSum = 0;
      let blockPixels = 0;
      for (let y = y0; y < y1; y++) {
        let idx = (y * width + x0) * 4;
        for (let x = x0; x < x1; x++) {
          const rA = rgbaA[idx]!;
          const gA = rgbaA[idx + 1]!;
          const bA = rgbaA[idx + 2]!;
          const rB = rgbaB[idx]!;
          const gB = rgbaB[idx + 1]!;
          const bB = rgbaB[idx + 2]!;
          blockSum +=
            (rA >= rB ? rA - rB : rB - rA) +
            (gA >= gB ? gA - gB : gB - gA) +
            (bA >= bB ? bA - bB : bB - bA);
          blockPixels++;
          idx += 4;
        }
      }
      const blockDelta = blockSum / (blockPixels * 765);
      if (blockDelta > maxBlockDelta) maxBlockDelta = blockDelta;
    }
  }

  const meanAbsLumaDelta = sumLumaDelta / (pixelCount * 255);
  const medianAbsRgbDelta = percentileFromHist(sumRgbHist, pixelCount, 0.5) / 765;
  const p99AbsPixelDelta = percentileFromHist(maxChannelHist, pixelCount, 0.99) / 255;
  const maxPixelDelta = maxPixelDiffByte / 255;

  const reasons: string[] = [];
  if (meanAbsLumaDelta > maxMeanLumaDelta) {
    reasons.push(`meanAbsLumaDelta ${meanAbsLumaDelta.toFixed(4)} > ${maxMeanLumaDelta}`);
  }
  if (p99AbsPixelDelta > maxP99Delta) {
    reasons.push(`p99AbsPixelDelta ${p99AbsPixelDelta.toFixed(4)} > ${maxP99Delta}`);
  }
  if (maxBlockThreshold !== null && maxBlockDelta > maxBlockThreshold) {
    reasons.push(`maxBlockDelta ${maxBlockDelta.toFixed(4)} > ${maxBlockThreshold}`);
  }

  return {
    width,
    height,
    pixelCount,
    meanAbsLumaDelta,
    medianAbsRgbDelta,
    p99AbsPixelDelta,
    maxBlockDelta,
    maxPixelDelta,
    blockSize,
    pass: reasons.length === 0,
    reasons,
  };
}

function assertVec3(v: Vec3Tuple, label: string): void {
  if (
    !Array.isArray(v) ||
    v.length !== 3 ||
    !Number.isFinite(v[0]) ||
    !Number.isFinite(v[1]) ||
    !Number.isFinite(v[2])
  ) {
    throw new RangeError(`threshold-seam: ${label} must be 3 finite numbers`);
  }
}

export function buildThresholdSeamCameraPairs(
  portal: ThresholdPortalSpec,
  opts: { epsilonM?: number; lookDistance?: number; defaultFov?: number } = {},
): [ThresholdSeamCameraPair, ThresholdSeamCameraPair] {
  assertVec3(portal.pos, "portal.pos");
  assertVec3(portal.normal, "portal.normal");
  const nx = portal.normal[0];
  const ny = portal.normal[1];
  const nz = portal.normal[2];
  const len = Math.hypot(nx, ny, nz);
  if (!(len > 1e-8)) {
    throw new RangeError("threshold-seam: portal.normal must have non-zero length");
  }
  const ux = nx / len;
  const uy = ny / len;
  const uz = nz / len;

  const epsilonM =
    typeof opts.epsilonM === "number" && Number.isFinite(opts.epsilonM) && opts.epsilonM > 0
      ? opts.epsilonM
      : THRESHOLD_SEAM_EPSILON_M;
  const rawLook = portal.lookDistance ?? opts.lookDistance ?? 2.0;
  const lookDistance =
    typeof rawLook === "number" && Number.isFinite(rawLook) && rawLook > epsilonM
      ? rawLook
      : Math.max(2.0, epsilonM * 10);

  const [px, py, pz] = portal.pos;
  const fov = portal.fov ?? opts.defaultFov;
  const roll = portal.roll;
  const portalName = portal.name || `portal(${px.toFixed(2)},${py.toFixed(2)},${pz.toFixed(2)})`;

  const makePair = (direction: "forward" | "reverse", sign: 1 | -1): ThresholdSeamCameraPair => {
    const dx = ux * sign;
    const dy = uy * sign;
    const dz = uz * sign;
    const lx = px + dx * lookDistance;
    const ly = py + dy * lookDistance;
    const lz = pz + dz * lookDistance;
    return {
      portalName,
      direction,
      ...(portal.t !== undefined ? { t: portal.t } : {}),
      epsilonM,
      camA: {
        p: [px - dx * epsilonM, py - dy * epsilonM, pz - dz * epsilonM],
        l: [lx, ly, lz],
        ...(fov !== undefined ? { fov } : {}),
        ...(roll !== undefined ? { roll } : {}),
      },
      camB: {
        p: [px + dx * epsilonM, py + dy * epsilonM, pz + dz * epsilonM],
        l: [lx, ly, lz],
        ...(fov !== undefined ? { fov } : {}),
        ...(roll !== undefined ? { roll } : {}),
      },
      ...(portal.maxMeanLumaDelta !== undefined
        ? { maxMeanLumaDelta: portal.maxMeanLumaDelta }
        : {}),
      ...(portal.maxP99Delta !== undefined ? { maxP99Delta: portal.maxP99Delta } : {}),
      ...(portal.maxBlockDelta !== undefined ? { maxBlockDelta: portal.maxBlockDelta } : {}),
    };
  };

  return [makePair("forward", 1), makePair("reverse", -1)];
}
