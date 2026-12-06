export const SKIN_TONE_DEG = 123.0;
export const VECTOR_EXTENT = 0.6;
export const DEFAULT_MAX_WIDTH = 480;
export const DEFAULT_MAX_HEIGHT = 270;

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
    luma: Array<ColumnStats | null>;
    parade: {
      r: Array<ColumnStats | null>;
      g: Array<ColumnStats | null>;
      b: Array<ColumnStats | null>;
    };
  };
  histogram: {
    r: HistogramStats;
    g: HistogramStats;
    b: HistogramStats;
    luma: HistogramStats;
  };
  vectorscope: VectorscopeStats;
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

  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  const histY = new Uint32Array(256);

  const colLuma = new Uint32Array(cols * 256);
  const colR = new Uint32Array(cols * 256);
  const colG = new Uint32Array(cols * 256);
  const colB = new Uint32Array(cols * 256);
  const colCounts = new Uint32Array(cols);

  const vCounts = new Uint32Array(vectorSize * vectorSize);
  const vCbSum = new Float64Array(vectorSize * vectorSize);
  const vCrSum = new Float64Array(vectorSize * vectorSize);
  const satValues = new Float32Array(sampleCount);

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
    const rowOff = y * width * 4;
    for (let sx = 0; sx < sampledWidth; sx++) {
      const x = shouldDecimate ? Math.floor((sx * width) / sampledWidth) : sx;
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
    }
  }

  const waveLuma: Array<ColumnStats | null> = [];
  const paradeR: Array<ColumnStats | null> = [];
  const paradeG: Array<ColumnStats | null> = [];
  const paradeB: Array<ColumnStats | null> = [];
  for (let col = 0; col < cols; col++) {
    const cnt = colCounts[col]!;
    const off = col * 256;
    waveLuma.push(summarizeColumnBins(colLuma, off, cnt));
    paradeR.push(summarizeColumnBins(colR, off, cnt));
    paradeG.push(summarizeColumnBins(colG, off, cnt));
    paradeB.push(summarizeColumnBins(colB, off, cnt));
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
      luma: waveLuma,
      parade: {
        r: paradeR,
        g: paradeG,
        b: paradeB,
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
    channels: {
      r: channelLevelFromHistogram(hR),
      g: channelLevelFromHistogram(hG),
      b: channelLevelFromHistogram(hB),
      luma: channelLevelFromHistogram(hY),
    },
    clipping: {
      blackPct: hY.belowBlackPct,
      whitePct: hY.aboveWhitePct,
    },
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
