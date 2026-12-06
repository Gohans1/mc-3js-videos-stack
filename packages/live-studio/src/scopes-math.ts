export const SKIN_TONE_DEG = 123.0;
export const VECTOR_EXTENT = 0.6;
export const DEFAULT_MAX_WIDTH = 480;
export const DEFAULT_MAX_HEIGHT = 270;

export type WaveformMode = "luma" | "yc" | "ycNoChroma";
export type ParadeMode = "rgb" | "yuv" | "rgbWhite";

export const RED_ANGLE_BT709_DEG = (() => {
  const y = 0.2126;
  const cb = (0 - y) / 1.8556;
  const cr = (1 - y) / 1.5748;
  const deg = (Math.atan2(cr, cb) * 180) / Math.PI;
  return deg < 0 ? deg + 360 : deg;
})();

export interface ScopesOptions {
  cols?: number;
  vectorSize?: number;
  peakCount?: number;
  minPeakShare?: number;
  skinToleranceDeg?: number;
  minSkinChromaPct?: number;
  blackThreshold?: number;
  whiteThreshold?: number;
  maxWidth?: number;
  maxHeight?: number;
  decimate?: boolean;
  waveformMode?: WaveformMode;
  paradeMode?: ParadeMode;
  includeHls?: boolean;
}

export interface ColumnStats {
  min: number;
  max: number;
  mean: number;
  p10: number;
  p90: number;
  samples: number;
}

export interface ChannelLevel {
  min: number;
  max: number;
  mean: number;
  p10: number;
  p90: number;
  stdDev: number;
}

export interface HistogramStats {
  bins: number[];
  belowBlackPct: number;
  aboveWhitePct: number;
  peakBin: number;
  mean: number;
  meanIre: number;
  stdDev: number;
  min: number;
  max: number;
  p10: number;
  p90: number;
  dynamicRange: number;
  effectiveRange: number;
}

export interface VectorPeakCluster {
  x: number;
  y: number;
  cb: number;
  cr: number;
  angleDeg: number;
  radius: number;
  share: number;
  count: number;
}

export interface SaturationStats {
  min: number;
  max: number;
  mean: number;
  p50: number;
  p90: number;
  p95: number;
}

export interface VectorscopeStats {
  cbMean: number;
  crMean: number;
  meanAngleDeg: number;
  meanRadius: number;
  peakClusters: VectorPeakCluster[];
  skinToneLinePct: number;
  skinToneChromaticPct: number;
  saturationStats: SaturationStats;
}

export interface VectorscopeHlsCluster {
  x: number;
  y: number;
  hueDeg: number;
  saturationPct: number;
  angleDeg: number;
  radius: number;
  share: number;
  count: number;
}

export interface VectorscopeHlsStats {
  meanAngleDeg: number;
  meanHueDeg: number;
  meanRadius: number;
  meanSaturationPct: number;
  peakClusters: VectorscopeHlsCluster[];
  hueHistogram: number[];
}

export interface TonalZones {
  shadowsPct: number;
  midtonesPct: number;
  highlightsPct: number;
  contrastRatio: number;
  p10Ire: number;
  p90Ire: number;
  spreadIre: number;
}

export interface ClippingGridCell {
  row: number;
  col: number;
  belowBlackPct: number;
  aboveWhitePct: number;
  meanLumaIre: number;
  samples: number;
}

export interface ScopesReport {
  dimensions: {
    width: number;
    height: number;
    sampledWidth: number;
    sampledHeight: number;
    sampleCount: number;
  };
  waveform: {
    cols: number;
    mode: WaveformMode;
    paradeMode: ParadeMode;
    luma: Array<ColumnStats | null>;
    chroma?: Array<ColumnStats | null>;
    parade: {
      r: Array<ColumnStats | null>;
      g: Array<ColumnStats | null>;
      b: Array<ColumnStats | null>;
      luma?: Array<ColumnStats | null>;
      y?: Array<ColumnStats | null>;
      cb?: Array<ColumnStats | null>;
      cr?: Array<ColumnStats | null>;
    };
  };
  histogram: {
    r: HistogramStats;
    g: HistogramStats;
    b: HistogramStats;
    luma: HistogramStats;
  };
  vectorscope: VectorscopeStats;
  vectorscopeHls?: VectorscopeHlsStats;
  channels: {
    r: ChannelLevel;
    g: ChannelLevel;
    b: ChannelLevel;
    luma: ChannelLevel;
  };
  clipping: {
    blackPct: number;
    whitePct: number;
  };
  tonalZones: TonalZones;
  clippingGrid: ClippingGridCell[][];
}

export type ScopesConsistencyVerdict = "stable" | "minor-drift" | "drift" | "flicker";

export interface ScopesConsistencyFrame {
  t: number;
  lumaMean: number;
  rMean: number;
  gMean: number;
  bMean: number;
  saturationMean: number;
  meanAngleDeg: number;
  cbMean: number;
  crMean: number;
  blackPct: number;
  whitePct: number;
  tonalZones: TonalZones;
}

export interface ScopesConsistencyCutJump {
  cutAt: number;
  beforeT: number;
  afterT: number;
  lumaDelta: number;
  hueDeltaDeg: number;
  saturationDelta: number;
  rDelta: number;
  gDelta: number;
  bDelta: number;
  verdict: ScopeComparisonVerdict;
  issues: string[];
}

export interface ScopesConsistencyReport {
  frameCount: number;
  maxLumaDrift: number;
  maxRgbDrift: number;
  maxSaturationDrift: number;
  maxHueDriftDeg: number;
  flickerScore: number;
  frames: ScopesConsistencyFrame[];
  cutJumps: ScopesConsistencyCutJump[];
  verdict: ScopesConsistencyVerdict;
  issues: string[];
}

export type ScopeComparisonVerdict = "match" | "close" | "drift" | "mismatch";

export interface ScopesComparison {
  lumaDelta: number;
  contrastDelta: number;
  stdDevDelta: number;
  saturationDelta: number;
  hueDeltaDeg: number;
  rDelta: number;
  gDelta: number;
  bDelta: number;
  clippingDelta: {
    blackPct: number;
    whitePct: number;
  };
  skinToneDeltaPct: number;
  verdict: ScopeComparisonVerdict;
  issues: string[];
}

const round2 = (v: number): number => Math.round(v * 100) / 100;
const round4 = (v: number): number => Math.round(v * 10000) / 10000;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

const angleDeg = (cb: number, cr: number): number => {
  if (Math.abs(cb) < 1e-12 && Math.abs(cr) < 1e-12) return 0;
  const deg = (Math.atan2(cr, cb) * 180) / Math.PI;
  return deg < 0 ? deg + 360 : deg;
};

const shortestAngleDiff = (a: number, b: number): number => {
  let d = ((a - b + 180) % 360 + 360) % 360 - 180;
  if (d < -180) d += 360;
  return d;
};

const srgbByteToLinear = (v: number): number => {
  const s = clamp(v / 255, 0, 1);
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

const rgbToHsl = (r255: number, g255: number, b255: number): [number, number, number] => {
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) * 0.5;
  const d = max - min;
  if (d < 1e-12) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h, clamp(s, 0, 1), clamp(l, 0, 1)];
};

const VALID_WAVEFORM_MODES = new Set<WaveformMode>(["luma", "yc", "ycNoChroma"]);
const VALID_PARADE_MODES = new Set<ParadeMode>(["rgb", "yuv", "rgbWhite"]);

const percentileFromBins = (bins: Uint32Array, total: number, q: number): number => {
  if (total <= 0) return 0;
  const target = clamp(q, 0, 1) * (total - 1);
  let cum = 0;
  for (let i = 0; i < 256; i++) {
    cum += bins[i]!;
    if (cum > target) return i;
  }
  return 255;
};

const summarizeBins = (
  bins: Uint32Array,
  total: number,
  sum: number,
  sumSq: number,
  belowCount: number,
  aboveCount: number,
  minVal: number,
  maxVal: number,
): HistogramStats => {
  let peakBin = 0;
  let peakCount = -1;
  const outBins = Array.from(bins);
  for (let i = 0; i < 256; i++) {
    const c = bins[i]!;
    if (c > peakCount) {
      peakCount = c;
      peakBin = i;
    }
  }
  const n = Math.max(1, total);
  const mean = sum / n;
  const variance = Math.max(0, sumSq / n - mean * mean);
  const p01 = percentileFromBins(bins, total, 0.01);
  const p10 = percentileFromBins(bins, total, 0.1);
  const p90 = percentileFromBins(bins, total, 0.9);
  const p99 = percentileFromBins(bins, total, 0.99);
  return {
    bins: outBins,
    belowBlackPct: round4((belowCount / n) * 100),
    aboveWhitePct: round4((aboveCount / n) * 100),
    peakBin,
    mean: round2(mean),
    meanIre: round2((mean / 255) * 100),
    stdDev: round2(Math.sqrt(variance)),
    min: round2(minVal),
    max: round2(maxVal),
    p10,
    p90,
    dynamicRange: round2(((maxVal - minVal) / 255) * 100),
    effectiveRange: round2(((p99 - p01) / 255) * 100),
  };
};

const channelLevelFromHistogram = (h: HistogramStats): ChannelLevel => ({
  min: round2((h.min / 255) * 100),
  max: round2((h.max / 255) * 100),
  mean: h.meanIre,
  p10: round2((h.p10 / 255) * 100),
  p90: round2((h.p90 / 255) * 100),
  stdDev: round2((h.stdDev / 255) * 100),
});

const summarizeColumnBins = (colBins: Uint32Array, colOffset: number, count: number): ColumnStats | null => {
  if (count <= 0) return null;
  let minBin = 255;
  let maxBin = 0;
  let sum = 0;
  for (let i = 0; i < 256; i++) {
    const c = colBins[colOffset + i]!;
    if (c > 0) {
      if (i < minBin) minBin = i;
      if (i > maxBin) maxBin = i;
      sum += i * c;
    }
  }
  const p10Target = 0.1 * (count - 1);
  const p90Target = 0.9 * (count - 1);
  let cum = 0;
  let p10 = minBin;
  let p90 = maxBin;
  let got10 = false;
  for (let i = 0; i < 256; i++) {
    cum += colBins[colOffset + i]!;
    if (!got10 && cum > p10Target) {
      p10 = i;
      got10 = true;
    }
    if (cum > p90Target) {
      p90 = i;
      break;
    }
  }
  const toIre = (v: number) => round2((v / 255) * 100);
  return {
    min: toIre(minBin),
    max: toIre(maxBin),
    mean: toIre(sum / count),
    p10: toIre(p10),
    p90: toIre(p90),
    samples: count,
  };
};

export const computeScopesFromRgba = (
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  opts: ScopesOptions = {},
): ScopesReport => {
  if (!Number.isInteger(width) || width <= 0) {
    throw new Error(`Invalid frame width: ${String(width)}`);
  }
  if (!Number.isInteger(height) || height <= 0) {
    throw new Error(`Invalid frame height: ${String(height)}`);
  }
  const neededBytes = width * height * 4;
  if (!rgba || rgba.length < neededBytes) {
    throw new Error(`RGBA buffer too small: expected at least ${neededBytes} bytes, got ${rgba?.length ?? 0}`);
  }

  const maxWOpt = opts.maxWidth ?? DEFAULT_MAX_WIDTH;
  const maxHOpt = opts.maxHeight ?? DEFAULT_MAX_HEIGHT;
  if (!Number.isFinite(maxWOpt) || maxWOpt < 1 || !Number.isFinite(maxHOpt) || maxHOpt < 1) {
    throw new Error(`Invalid max dimensions: ${maxWOpt}x${maxHOpt}`);
  }
  const maxW = Math.max(1, Math.trunc(maxWOpt));
  const maxH = Math.max(1, Math.trunc(maxHOpt));
  const shouldDecimate = opts.decimate !== false && (width > maxW || height > maxH);
  const sampledWidth = shouldDecimate ? Math.min(width, maxW) : width;
  const sampledHeight = shouldDecimate ? Math.min(height, maxH) : height;
  const sampleCount = sampledWidth * sampledHeight;

  const colsOpt = opts.cols ?? 32;
  if (!Number.isFinite(colsOpt) || colsOpt < 1) {
    throw new Error(`Invalid cols: expected finite number >= 1, got ${colsOpt}`);
  }
  const vectorSizeOpt = opts.vectorSize ?? 64;
  if (!Number.isFinite(vectorSizeOpt) || vectorSizeOpt < 1) {
    throw new Error(`Invalid vectorSize: expected finite number >= 1, got ${vectorSizeOpt}`);
  }
  const peakCountOpt = opts.peakCount ?? 5;
  if (!Number.isFinite(peakCountOpt) || peakCountOpt < 1) {
    throw new Error(`Invalid peakCount: expected finite number >= 1, got ${peakCountOpt}`);
  }
  const cols = clamp(Math.trunc(colsOpt), 1, sampledWidth);
  const vectorSize = clamp(Math.trunc(vectorSizeOpt), 16, 256);
  const peakCount = clamp(Math.trunc(peakCountOpt), 1, 32);
  const minPeakShare = clamp(opts.minPeakShare ?? 0.005, 0, 1);
  const skinToleranceDeg = clamp(opts.skinToleranceDeg ?? 12, 1, 45);
  const minSkinChromaPct = clamp(opts.minSkinChromaPct ?? 2, 0, 100);
  const blackThreshold = opts.blackThreshold ?? 1.5;
  const whiteThreshold = opts.whiteThreshold ?? 253.5;
  const waveformMode: WaveformMode = opts.waveformMode ?? "luma";
  if (!VALID_WAVEFORM_MODES.has(waveformMode)) {
    throw new Error(`Invalid waveformMode "${String(waveformMode)}": expected luma, yc, or ycNoChroma`);
  }
  const paradeMode: ParadeMode = opts.paradeMode ?? "rgb";
  if (!VALID_PARADE_MODES.has(paradeMode)) {
    throw new Error(`Invalid paradeMode "${String(paradeMode)}": expected rgb, yuv, or rgbWhite`);
  }
  const includeHls = opts.includeHls === true;

  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  const histY = new Uint32Array(256);

  const colLuma = new Uint32Array(cols * 256);
  const colChroma = waveformMode === "yc" ? new Uint32Array(cols * 256) : null;
  const colChromaCounts = waveformMode === "yc" ? new Uint32Array(cols) : null;
  const colR = new Uint32Array(cols * 256);
  const colG = new Uint32Array(cols * 256);
  const colB = new Uint32Array(cols * 256);
  const colCb = paradeMode === "yuv" ? new Uint32Array(cols * 256) : null;
  const colCr = paradeMode === "yuv" ? new Uint32Array(cols * 256) : null;
  const colCounts = new Uint32Array(cols);

  const vCounts = new Uint32Array(vectorSize * vectorSize);
  const vCbSum = new Float64Array(vectorSize * vectorSize);
  const vCrSum = new Float64Array(vectorSize * vectorSize);
  const hlsCounts = includeHls ? new Uint32Array(vectorSize * vectorSize) : null;
  const hlsXSum = includeHls ? new Float64Array(vectorSize * vectorSize) : null;
  const hlsYSum = includeHls ? new Float64Array(vectorSize * vectorSize) : null;
  const hlsHueHist = includeHls ? new Uint32Array(12) : null;
  const satValues = new Float32Array(sampleCount);

  const gridCounts = new Uint32Array(9);
  const gridBelow = new Uint32Array(9);
  const gridAbove = new Uint32Array(9);
  const gridLumaSum = new Float64Array(9);

  let shadowCount = 0;
  let midtoneCount = 0;
  let highlightCount = 0;

  let hlsXTotal = 0;
  let hlsYTotal = 0;
  let hlsSatTotal = 0;

  const sums = [0, 0, 0, 0];
  const sumSqs = [0, 0, 0, 0];
  const mins = [Infinity, Infinity, Infinity, Infinity];
  const maxs = [-Infinity, -Infinity, -Infinity, -Infinity];
  const below = [0, 0, 0, 0];
  const above = [0, 0, 0, 0];

  let cbTotal = 0;
  let crTotal = 0;
  let chromaticCount = 0;
  let skinCount = 0;

  let satMin = Infinity;
  let satMax = -Infinity;
  let satSum = 0;

  let sampleIdx = 0;
  for (let sy = 0; sy < sampledHeight; sy++) {
    const y = shouldDecimate ? Math.floor((sy * height) / sampledHeight) : sy;
    const gr = Math.min(2, Math.floor((sy * 3) / sampledHeight));
    const rowOff = y * width * 4;
    for (let sx = 0; sx < sampledWidth; sx++) {
      const x = shouldDecimate ? Math.floor((sx * width) / sampledWidth) : sx;
      const gc = Math.min(2, Math.floor((sx * 3) / sampledWidth));
      const gIdx = gr * 3 + gc;
      const idx = rowOff + x * 4;
      const r = rgba[idx]!;
      const g = rgba[idx + 1]!;
      const b = rgba[idx + 2]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const lumaBin = clamp(Math.round(luma), 0, 255);

      histR[r]!++;
      histG[g]!++;
      histB[b]!++;
      histY[lumaBin]!++;

      if (luma < 85) shadowCount++;
      else if (luma <= 170) midtoneCount++;
      else highlightCount++;

      gridCounts[gIdx]!++;
      gridLumaSum[gIdx]! += luma;
      if (luma < blackThreshold) gridBelow[gIdx]!++;
      if (luma > whiteThreshold) gridAbove[gIdx]!++;

      const col = Math.min(cols - 1, Math.floor((sx * cols) / sampledWidth));
      const cOff = col * 256;
      colCounts[col]!++;
      colLuma[cOff + lumaBin]!++;
      colR[cOff + r]!++;
      colG[cOff + g]!++;
      colB[cOff + b]!++;

      const vals = [r, g, b, luma];
      for (let c = 0; c < 4; c++) {
        const v = vals[c]!;
        sums[c]! += v;
        sumSqs[c]! += v * v;
        if (v < mins[c]!) mins[c] = v;
        if (v > maxs[c]!) maxs[c] = v;
        if (v < blackThreshold) below[c]!++;
        if (v > whiteThreshold) above[c]!++;
      }

      const cb = (b - luma) / 1.8556 / 255;
      const cr = (r - luma) / 1.5748 / 255;
      cbTotal += cb;
      crTotal += cr;

      if (colChroma && colChromaCounts) {
        const amp = Math.hypot(cb, cr) * 255;
        const hiBin = clamp(Math.round(luma + amp), 0, 255);
        const loBin = clamp(Math.round(luma - amp), 0, 255);
        colChroma[cOff + hiBin]!++;
        colChroma[cOff + loBin]!++;
        colChromaCounts[col]! += 2;
      }

      if (colCb && colCr) {
        const cbBin = clamp(Math.round((cb + 0.5) * 255), 0, 255);
        const crBin = clamp(Math.round((cr + 0.5) * 255), 0, 255);
        colCb[cOff + cbBin]!++;
        colCr[cOff + crBin]!++;
      }

      const satPct = (Math.hypot(cb, cr) / 0.5) * 100;
      satValues[sampleIdx++] = satPct;
      satSum += satPct;
      if (satPct < satMin) satMin = satPct;
      if (satPct > satMax) satMax = satPct;

      if (satPct >= minSkinChromaPct) {
        chromaticCount++;
        const deg = angleDeg(cb, cr);
        if (Math.abs(shortestAngleDiff(deg, SKIN_TONE_DEG)) <= skinToleranceDeg) {
          skinCount++;
        }
      }

      const vx = clamp(Math.floor(((cb + VECTOR_EXTENT) / (2 * VECTOR_EXTENT)) * vectorSize), 0, vectorSize - 1);
      const vy = clamp(Math.floor(((VECTOR_EXTENT - cr) / (2 * VECTOR_EXTENT)) * vectorSize), 0, vectorSize - 1);
      const vk = vy * vectorSize + vx;
      vCounts[vk]!++;
      vCbSum[vk]! += cb;
      vCrSum[vk]! += cr;

      if (hlsCounts && hlsXSum && hlsYSum && hlsHueHist) {
        const [hueUnit, hlsSat] = rgbToHsl(r, g, b);
        const radAngle = ((RED_ANGLE_BT709_DEG + hueUnit * 360) * Math.PI) / 180;
        const rad = hlsSat * 0.5;
        const hx = rad * Math.cos(radAngle);
        const hy = rad * Math.sin(radAngle);
        hlsXTotal += hx;
        hlsYTotal += hy;
        hlsSatTotal += hlsSat * 100;
        if (hlsSat >= 0.02) {
          const hBin = Math.min(11, Math.floor(hueUnit * 12));
          hlsHueHist[hBin]!++;
        }
        const hgx = clamp(Math.floor(((hx + VECTOR_EXTENT) / (2 * VECTOR_EXTENT)) * vectorSize), 0, vectorSize - 1);
        const hgy = clamp(Math.floor(((VECTOR_EXTENT - hy) / (2 * VECTOR_EXTENT)) * vectorSize), 0, vectorSize - 1);
        const hgk = hgy * vectorSize + hgx;
        hlsCounts[hgk]!++;
        hlsXSum[hgk]! += hx;
        hlsYSum[hgk]! += hy;
      }
    }
  }

  const waveLuma: Array<ColumnStats | null> = [];
  const waveChroma: Array<ColumnStats | null> | undefined = colChroma ? [] : undefined;
  const paradeR: Array<ColumnStats | null> = [];
  const paradeG: Array<ColumnStats | null> = [];
  const paradeB: Array<ColumnStats | null> = [];
  const paradeCb: Array<ColumnStats | null> | undefined = colCb ? [] : undefined;
  const paradeCr: Array<ColumnStats | null> | undefined = colCr ? [] : undefined;
  for (let col = 0; col < cols; col++) {
    const cnt = colCounts[col]!;
    const off = col * 256;
    waveLuma.push(summarizeColumnBins(colLuma, off, cnt));
    if (waveChroma && colChroma && colChromaCounts) {
      waveChroma.push(summarizeColumnBins(colChroma, off, colChromaCounts[col]!));
    }
    paradeR.push(summarizeColumnBins(colR, off, cnt));
    paradeG.push(summarizeColumnBins(colG, off, cnt));
    paradeB.push(summarizeColumnBins(colB, off, cnt));
    if (paradeCb && paradeCr && colCb && colCr) {
      paradeCb.push(summarizeColumnBins(colCb, off, cnt));
      paradeCr.push(summarizeColumnBins(colCr, off, cnt));
    }
  }

  const hR = summarizeBins(histR, sampleCount, sums[0]!, sumSqs[0]!, below[0]!, above[0]!, mins[0]!, maxs[0]!);
  const hG = summarizeBins(histG, sampleCount, sums[1]!, sumSqs[1]!, below[1]!, above[1]!, mins[1]!, maxs[1]!);
  const hB = summarizeBins(histB, sampleCount, sums[2]!, sumSqs[2]!, below[2]!, above[2]!, mins[2]!, maxs[2]!);
  const hY = summarizeBins(histY, sampleCount, sums[3]!, sumSqs[3]!, below[3]!, above[3]!, mins[3]!, maxs[3]!);

  const cbMeanUnit = cbTotal / sampleCount;
  const crMeanUnit = crTotal / sampleCount;

  const occupied: Array<{ idx: number; count: number }> = [];
  for (let i = 0; i < vCounts.length; i++) {
    const count = vCounts[i]!;
    if (count > 0 && count / sampleCount >= minPeakShare) {
      occupied.push({ idx: i, count });
    }
  }
  occupied.sort((a, b) => b.count - a.count || a.idx - b.idx);

  const peakClusters: VectorPeakCluster[] = occupied.slice(0, peakCount).map(({ idx, count }) => {
    const x = idx % vectorSize;
    const y = Math.floor(idx / vectorSize);
    const cellCb = vCbSum[idx]! / count;
    const cellCr = vCrSum[idx]! / count;
    return {
      x,
      y,
      cb: round2(cellCb * 100),
      cr: round2(cellCr * 100),
      angleDeg: round2(angleDeg(cellCb, cellCr)),
      radius: round2((Math.hypot(cellCb, cellCr) / 0.5) * 100),
      share: round4(count / sampleCount),
      count,
    };
  });

  satValues.sort();
  const satAt = (q: number) => satValues[clamp(Math.round(q * (sampleCount - 1)), 0, sampleCount - 1)]!;

  const lumaChan = channelLevelFromHistogram(hY);
  const contrastRatio = round2((srgbByteToLinear(hY.p90) + 0.05) / (srgbByteToLinear(hY.p10) + 0.05));
  const tonalZones: TonalZones = {
    shadowsPct: round2((shadowCount / sampleCount) * 100),
    midtonesPct: round2((midtoneCount / sampleCount) * 100),
    highlightsPct: round2((highlightCount / sampleCount) * 100),
    contrastRatio,
    p10Ire: lumaChan.p10,
    p90Ire: lumaChan.p90,
    spreadIre: round2(lumaChan.p90 - lumaChan.p10),
  };

  const clippingGrid: ClippingGridCell[][] = [];
  for (let r = 0; r < 3; r++) {
    const rowCells: ClippingGridCell[] = [];
    for (let c = 0; c < 3; c++) {
      const gi = r * 3 + c;
      const cnt = gridCounts[gi]!;
      const denom = Math.max(1, cnt);
      rowCells.push({
        row: r,
        col: c,
        belowBlackPct: cnt > 0 ? round4((gridBelow[gi]! / denom) * 100) : 0,
        aboveWhitePct: cnt > 0 ? round4((gridAbove[gi]! / denom) * 100) : 0,
        meanLumaIre: cnt > 0 ? round2((gridLumaSum[gi]! / denom / 255) * 100) : 0,
        samples: cnt,
      });
    }
    clippingGrid.push(rowCells);
  }

  let vectorscopeHls: VectorscopeHlsStats | undefined;
  if (hlsCounts && hlsXSum && hlsYSum && hlsHueHist) {
    const hlsOccupied: Array<{ idx: number; count: number }> = [];
    for (let i = 0; i < hlsCounts.length; i++) {
      const count = hlsCounts[i]!;
      if (count > 0 && count / sampleCount >= minPeakShare) {
        hlsOccupied.push({ idx: i, count });
      }
    }
    hlsOccupied.sort((a, b) => b.count - a.count || a.idx - b.idx);
    const hlsClusters: VectorscopeHlsCluster[] = hlsOccupied.slice(0, peakCount).map(({ idx, count }) => {
      const x = idx % vectorSize;
      const y = Math.floor(idx / vectorSize);
      const cx = hlsXSum[idx]! / count;
      const cy = hlsYSum[idx]! / count;
      const deg = angleDeg(cx, cy);
      const radPct = (Math.hypot(cx, cy) / 0.5) * 100;
      const hueDeg = ((deg - RED_ANGLE_BT709_DEG) % 360 + 360) % 360;
      return {
        x,
        y,
        hueDeg: round2(radPct < 0.01 ? 0 : hueDeg),
        saturationPct: round2(radPct),
        angleDeg: round2(deg),
        radius: round2(radPct),
        share: round4(count / sampleCount),
        count,
      };
    });
    const meanHx = hlsXTotal / sampleCount;
    const meanHy = hlsYTotal / sampleCount;
    const meanAng = angleDeg(meanHx, meanHy);
    const meanRadPct = (Math.hypot(meanHx, meanHy) / 0.5) * 100;
    const meanHue = meanRadPct < 0.01 ? 0 : ((meanAng - RED_ANGLE_BT709_DEG) % 360 + 360) % 360;
    vectorscopeHls = {
      meanAngleDeg: round2(meanAng),
      meanHueDeg: round2(meanHue),
      meanRadius: round2(meanRadPct),
      meanSaturationPct: round2(hlsSatTotal / sampleCount),
      peakClusters: hlsClusters,
      hueHistogram: Array.from(hlsHueHist, (c) => round2((c / sampleCount) * 100)),
    };
  }

  return {
    dimensions: {
      width,
      height,
      sampledWidth,
      sampledHeight,
      sampleCount,
    },
    waveform: {
      cols,
      mode: waveformMode,
      paradeMode,
      luma: waveLuma,
      ...(waveChroma ? { chroma: waveChroma } : {}),
      parade: {
        r: paradeR,
        g: paradeG,
        b: paradeB,
        ...(paradeMode === "rgbWhite" ? { luma: waveLuma } : {}),
        ...(paradeMode === "yuv" && paradeCb && paradeCr ? { y: waveLuma, cb: paradeCb, cr: paradeCr } : {}),
      },
    },
    histogram: {
      r: hR,
      g: hG,
      b: hB,
      luma: hY,
    },
    vectorscope: {
      cbMean: round2(cbMeanUnit * 100),
      crMean: round2(crMeanUnit * 100),
      meanAngleDeg: round2(angleDeg(cbMeanUnit, crMeanUnit)),
      meanRadius: round2((Math.hypot(cbMeanUnit, crMeanUnit) / 0.5) * 100),
      peakClusters,
      skinToneLinePct: round2((skinCount / sampleCount) * 100),
      skinToneChromaticPct: chromaticCount > 0 ? round2((skinCount / chromaticCount) * 100) : 0,
      saturationStats: {
        min: round2(satMin),
        max: round2(satMax),
        mean: round2(satSum / sampleCount),
        p50: round2(satAt(0.5)),
        p90: round2(satAt(0.9)),
        p95: round2(satAt(0.95)),
      },
    },
    ...(vectorscopeHls ? { vectorscopeHls } : {}),
    channels: {
      r: channelLevelFromHistogram(hR),
      g: channelLevelFromHistogram(hG),
      b: channelLevelFromHistogram(hB),
      luma: lumaChan,
    },
    clipping: {
      blackPct: hY.belowBlackPct,
      whitePct: hY.aboveWhitePct,
    },
    tonalZones,
    clippingGrid,
  };
};

export const compareScopes = (ours: ScopesReport, ref: ScopesReport): ScopesComparison => {
  const lumaDelta = round2(ours.channels.luma.mean - ref.channels.luma.mean);
  const oursContrast = ours.channels.luma.p90 - ours.channels.luma.p10;
  const refContrast = ref.channels.luma.p90 - ref.channels.luma.p10;
  const contrastDelta = round2(oursContrast - refContrast);
  const stdDevDelta = round2(ours.channels.luma.stdDev - ref.channels.luma.stdDev);
  const saturationDelta = round2(
    ours.vectorscope.saturationStats.mean - ref.vectorscope.saturationStats.mean,
  );
  const hueDeltaDeg =
    ours.vectorscope.saturationStats.mean >= 1 && ref.vectorscope.saturationStats.mean >= 1
      ? round2(shortestAngleDiff(ours.vectorscope.meanAngleDeg, ref.vectorscope.meanAngleDeg))
      : 0;
  const rDelta = round2(ours.channels.r.mean - ref.channels.r.mean);
  const gDelta = round2(ours.channels.g.mean - ref.channels.g.mean);
  const bDelta = round2(ours.channels.b.mean - ref.channels.b.mean);
  const blackPct = round4(ours.clipping.blackPct - ref.clipping.blackPct);
  const whitePct = round4(ours.clipping.whitePct - ref.clipping.whitePct);
  const skinToneDeltaPct = round2(
    ours.vectorscope.skinToneLinePct - ref.vectorscope.skinToneLinePct,
  );

  const maxRgb = Math.max(Math.abs(rDelta), Math.abs(gDelta), Math.abs(bDelta));
  const maxClip = Math.max(Math.abs(blackPct), Math.abs(whitePct));
  const absLuma = Math.abs(lumaDelta);
  const absContrast = Math.abs(contrastDelta);
  const absSat = Math.abs(saturationDelta);

  let verdict: ScopeComparisonVerdict = "mismatch";
  if (absLuma <= 2 && absContrast <= 3 && absSat <= 4 && maxRgb <= 3 && maxClip <= 1) {
    verdict = "match";
  } else if (absLuma <= 6 && absContrast <= 8 && absSat <= 10 && maxRgb <= 7 && maxClip <= 3) {
    verdict = "close";
  } else if (absLuma <= 15 && absContrast <= 18 && absSat <= 22 && maxRgb <= 15) {
    verdict = "drift";
  }

  const issues: string[] = [];
  if (absLuma > 2) {
    issues.push(`luma ${lumaDelta > 0 ? "+" : ""}${lumaDelta} IRE vs ref`);
  }
  if (absContrast > 3) {
    issues.push(`contrast (p90-p10) ${contrastDelta > 0 ? "+" : ""}${contrastDelta} IRE vs ref`);
  }
  if (absSat > 4) {
    issues.push(`saturation ${saturationDelta > 0 ? "+" : ""}${saturationDelta}% vs ref`);
  }
  if (Math.abs(hueDeltaDeg) > 8) {
    issues.push(`mean hue shifted ${hueDeltaDeg > 0 ? "+" : ""}${hueDeltaDeg} deg`);
  }
  if (maxRgb > 3) {
    issues.push(`channel balance delta R:${rDelta} G:${gDelta} B:${bDelta} IRE`);
  }
  if (blackPct > 1) {
    issues.push(`black clipping +${round2(blackPct)}% vs ref`);
  }
  if (whitePct > 1) {
    issues.push(`white clipping +${round2(whitePct)}% vs ref`);
  }

  return {
    lumaDelta,
    contrastDelta,
    stdDevDelta,
    saturationDelta,
    hueDeltaDeg,
    rDelta,
    gDelta,
    bDelta,
    clippingDelta: {
      blackPct,
      whitePct,
    },
    skinToneDeltaPct,
    verdict,
    issues,
  };
};

export const computeScopesConsistency = (
  entries: Array<{ t: number; scopes: ScopesReport }>,
  cuts: number[] = [],
): ScopesConsistencyReport => {
  const sorted = [...entries].sort((a, b) => a.t - b.t);
  const frames: ScopesConsistencyFrame[] = sorted.map(({ t, scopes }) => ({
    t: round4(t),
    lumaMean: scopes.channels.luma.mean,
    rMean: scopes.channels.r.mean,
    gMean: scopes.channels.g.mean,
    bMean: scopes.channels.b.mean,
    saturationMean: scopes.vectorscope.saturationStats.mean,
    meanAngleDeg: scopes.vectorscope.meanAngleDeg,
    cbMean: scopes.vectorscope.cbMean,
    crMean: scopes.vectorscope.crMean,
    blackPct: scopes.clipping.blackPct,
    whitePct: scopes.clipping.whitePct,
    tonalZones: scopes.tonalZones,
  }));

  if (frames.length <= 1) {
    return {
      frameCount: frames.length,
      maxLumaDrift: 0,
      maxRgbDrift: 0,
      maxSaturationDrift: 0,
      maxHueDriftDeg: 0,
      flickerScore: 0,
      frames,
      cutJumps: [],
      verdict: "stable",
      issues: [],
    };
  }

  let minL = Infinity;
  let maxL = -Infinity;
  let minR = Infinity;
  let maxR = -Infinity;
  let minG = Infinity;
  let maxG = -Infinity;
  let minB = Infinity;
  let maxB = -Infinity;
  let minSat = Infinity;
  let maxSat = -Infinity;

  for (const f of frames) {
    if (f.lumaMean < minL) minL = f.lumaMean;
    if (f.lumaMean > maxL) maxL = f.lumaMean;
    if (f.rMean < minR) minR = f.rMean;
    if (f.rMean > maxR) maxR = f.rMean;
    if (f.gMean < minG) minG = f.gMean;
    if (f.gMean > maxG) maxG = f.gMean;
    if (f.bMean < minB) minB = f.bMean;
    if (f.bMean > maxB) maxB = f.bMean;
    if (f.saturationMean < minSat) minSat = f.saturationMean;
    if (f.saturationMean > maxSat) maxSat = f.saturationMean;
  }

  const chromaticFrames = frames.filter((f) => f.saturationMean >= 1);
  let maxHueDriftDeg = 0;
  for (let i = 0; i < chromaticFrames.length; i++) {
    for (let j = i + 1; j < chromaticFrames.length; j++) {
      const diff = Math.abs(shortestAngleDiff(chromaticFrames[i]!.meanAngleDeg, chromaticFrames[j]!.meanAngleDeg));
      if (diff > maxHueDriftDeg) maxHueDriftDeg = diff;
    }
  }

  const lumaDiffs: number[] = [];
  let absStepSum = 0;
  let reversalEnergy = 0;
  for (let i = 1; i < frames.length; i++) {
    const d = frames[i]!.lumaMean - frames[i - 1]!.lumaMean;
    lumaDiffs.push(d);
    absStepSum += Math.abs(d);
    if (i >= 2) {
      const prev = lumaDiffs[i - 2]!;
      if (prev * d < 0) {
        reversalEnergy += Math.min(Math.abs(prev), Math.abs(d));
      }
    }
  }
  const meanStep = absStepSum / Math.max(1, lumaDiffs.length);
  const meanReversal = frames.length >= 3 ? reversalEnergy / (frames.length - 2) : 0;
  const flickerScore = round2(meanStep + meanReversal);

  const maxLumaDrift = round2(maxL - minL);
  const maxRgbDrift = round2(Math.max(maxR - minR, maxG - minG, maxB - minB));
  const maxSaturationDrift = round2(maxSat - minSat);
  const maxHue = round2(maxHueDriftDeg);

  const cutJumps: ScopesConsistencyCutJump[] = [];
  const validCuts = [...new Set(cuts.filter((c) => Number.isFinite(c)))].sort((a, b) => a - b);
  for (const cutAt of validCuts) {
    let beforeIdx = -1;
    let afterIdx = -1;
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i]!.t < cutAt - 1e-6) beforeIdx = i;
      if (afterIdx < 0 && sorted[i]!.t >= cutAt - 1e-6) afterIdx = i;
    }
    if (beforeIdx >= 0 && afterIdx >= 0 && beforeIdx !== afterIdx) {
      const cmp = compareScopes(sorted[afterIdx]!.scopes, sorted[beforeIdx]!.scopes);
      cutJumps.push({
        cutAt: round4(cutAt),
        beforeT: round4(sorted[beforeIdx]!.t),
        afterT: round4(sorted[afterIdx]!.t),
        lumaDelta: cmp.lumaDelta,
        hueDeltaDeg: cmp.hueDeltaDeg,
        saturationDelta: cmp.saturationDelta,
        rDelta: cmp.rDelta,
        gDelta: cmp.gDelta,
        bDelta: cmp.bDelta,
        verdict: cmp.verdict,
        issues: cmp.issues,
      });
    }
  }

  const issues: string[] = [];
  if (maxLumaDrift > 4) issues.push(`luma drifts ${maxLumaDrift} IRE across sampled frames`);
  if (maxRgbDrift > 5) issues.push(`RGB channel balance drifts up to ${maxRgbDrift} IRE`);
  if (maxHue > 10) issues.push(`mean hue shifts up to ${maxHue} deg`);
  if (maxSaturationDrift > 8) issues.push(`saturation drifts ${maxSaturationDrift}%`);
  if (flickerScore > 4) issues.push(`temporal flicker score ${flickerScore}`);
  for (const cj of cutJumps) {
    if (cj.verdict === "drift" || cj.verdict === "mismatch") {
      issues.push(`cut at ${cj.cutAt}s shows ${cj.verdict} (luma ${cj.lumaDelta} IRE, hue ${cj.hueDeltaDeg} deg)`);
    }
  }

  let verdict: ScopesConsistencyVerdict = "stable";
  if (flickerScore > 6 && meanReversal > 2) {
    verdict = "flicker";
  } else if (maxLumaDrift > 8 || maxHue > 18 || maxRgbDrift > 10 || maxSaturationDrift > 16 || cutJumps.some((c) => c.verdict === "mismatch")) {
    verdict = "drift";
  } else if (maxLumaDrift > 2.5 || maxHue > 6 || maxRgbDrift > 3.5 || maxSaturationDrift > 5 || flickerScore > 2 || cutJumps.some((c) => c.verdict === "drift")) {
    verdict = "minor-drift";
  }

  return {
    frameCount: frames.length,
    maxLumaDrift,
    maxRgbDrift,
    maxSaturationDrift,
    maxHueDriftDeg: maxHue,
    flickerScore,
    frames,
    cutJumps,
    verdict,
    issues,
  };
};
