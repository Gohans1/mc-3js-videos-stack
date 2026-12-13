import { computeScopesFromRgba, DEFAULT_MAX_HEIGHT, DEFAULT_MAX_WIDTH } from "../src/scopes-math.ts";

export const LIGHTING_QC = {
  glareFailAbove245Pct: 1.5,
  glareFailAbove235Pct: 2.5,
  glareFailCell235Pct: 15,
  glareFailP95Ire: 85,
  glareFailP99Ire: 95,
  glareFailMinSec: 0.4,
  glareWarnAbove245Pct: 0.8,
  glareWarnAbove245MinShoulder220Pct: 2.0,
  glareWarnAbove220Pct: 3.0,
  glareWarnCell220Pct: 15,
  glareWarnP95Ire: 86,
  glareWarnMinSec: 0.5,
  crushedFailBelowBlackPct: 18,
  crushedFailP10Ire: 0.5,
  crushedFailP50Ire: 10,
  crushedFailMinSec: 0.4,
  crushedFailFloorMinSec: 0.5,
  crushedWarnBelowBlackPct: 10,
  crushedWarnMinSec: 0.4,
  flatStillFailSpreadIre: 15,
  flatStillMilkyP05Ire: 25,
  flatStillMilkySpreadIre: 22,
  flatSeqFailMedianSpreadIre: 18,
  flatSeqFailSpreadIre: 10,
  flatSeqFailMinSec: 4.0,
  flatSeqWarnSpreadIre: 14,
  flatSeqWarnMinSec: 3.0,
  flatWarnSpreadIre: 20,
  liftedDarkP50MaxIre: 32,
  liftedDarkP05MinIre: 12,
  liftedDarkP10MinIre: 15,
  liftedDarkMinSec: 1.2,
  bgBlowoutCenterMaxIre: 35,
  bgBlowoutOuter235Pct: 18,
  bgBlowoutMinSec: 0.5,
  lowSepMaxDeltaIre: 3.5,
  lowSepMaxSpreadIre: 18,
  lowSepMinSec: 1.5,
  washedPastelP50MinIre: 68,
  washedPastelP05MinIre: 22,
  washedPastelMinSec: 1.5,
  jumpFailIre: 22,
  jumpWarnIre: 15,
  jumpStepShareMin: 0.78,
  jumpFlankMaxRatio: 0.35,
  cutIgnoreWindowSec: 0.15,
  defaultSkipStartSec: 0.4,
} as const;

export type LightingFindingKind =
  | "blown-highlights"
  | "crushed-blacks"
  | "flat-contrast"
  | "lifted-blacks"
  | "background-blowout"
  | "low-separation"
  | "washed-blacks"
  | "lighting-jump";

export type LightingSeverity = "warn" | "fail";
export type LightingStatus = "pass" | "warn" | "fail";

export interface LightingHotspotCell {
  row: number;
  col: number;
  label: string;
  rect: [number, number, number, number];
  above245Pct: number;
  above235Pct: number;
  above220Pct: number;
  meanLumaIre: number;
}

export interface LightingFrameMetrics {
  width: number;
  height: number;
  p05: number;
  p10: number;
  p50: number;
  p90: number;
  p95: number;
  p99: number;
  meanIre: number;
  spreadIre: number;
  dynamicRange: number;
  aboveWhitePct: number;
  above245Pct: number;
  above235Pct: number;
  above220Pct: number;
  belowBlackPct: number;
  hotspot: LightingHotspotCell;
  centerMeanIre: number;
  outerMeanIre: number;
  outerMax235Pct: number;
}

export interface LightingFinding {
  kind: LightingFindingKind;
  severity: LightingSeverity;
  t?: number;
  to?: number;
  region?: LightingHotspotCell;
  message: string;
  metrics: Record<string, number>;
}

export interface LightingQcSummary {
  frameCount: number;
  maxAbove245Pct: number;
  maxAbove235Pct: number;
  maxAbove220Pct: number;
  maxCell235Pct: number;
  maxCell220Pct: number;
  maxP95Ire: number;
  maxP99Ire: number;
  maxBelowBlackPct: number;
  minSpreadIre: number;
  maxJumpIre: number;
}

export interface LightingQcResult {
  status: LightingStatus;
  summary: string;
  findings: LightingFinding[];
  metrics: LightingQcSummary;
}

export interface LightingSequenceOptions {
  fps?: number;
  cuts?: readonly number[];
  fadeWindows?: ReadonlyArray<readonly [number, number]>;
  skipStartSec?: number;
}

const ROW_LABELS = ["top", "middle", "bottom"] as const;
const COL_LABELS = ["left", "center", "right"] as const;

const round2 = (v: number): number => Math.round(v * 100) / 100;
const round4 = (v: number): number => Math.round(v * 10000) / 10000;

function cellLabel(row: number, col: number): string {
  if (row === 1 && col === 1) return "center";
  return `${ROW_LABELS[row]}-${COL_LABELS[col]}`;
}

function percentileIre(bins: readonly number[], total: number, q: number): number {
  if (total <= 0) return 0;
  const target = Math.max(0, Math.min(1, q)) * (total - 1);
  let cum = 0;
  for (let i = 0; i < 256; i++) {
    cum += bins[i] ?? 0;
    if (cum > target) return round2((i / 255) * 100);
  }
  return 100;
}

function tailPct(bins: readonly number[], total: number, minBin: number): number {
  if (total <= 0) return 0;
  let sum = 0;
  for (let i = minBin; i < 256; i++) sum += bins[i] ?? 0;
  return round4((sum / total) * 100);
}

export function measureLightingFrame(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  opts: { maxWidth?: number; maxHeight?: number; decimate?: boolean } = {},
): LightingFrameMetrics {
  const maxWidth = opts.maxWidth ?? DEFAULT_MAX_WIDTH;
  const maxHeight = opts.maxHeight ?? DEFAULT_MAX_HEIGHT;
  const scopes = computeScopesFromRgba(rgba, width, height, {
    maxWidth,
    maxHeight,
    decimate: opts.decimate,
    cols: 8,
    vectorSize: 32,
    peakCount: 1,
  });

  const bins = scopes.histogram.luma.bins;
  const total = scopes.dimensions.sampleCount;
  const p05 = percentileIre(bins, total, 0.05);
  const p10 = percentileIre(bins, total, 0.1);
  const p50 = percentileIre(bins, total, 0.5);
  const p90 = percentileIre(bins, total, 0.9);
  const p95 = percentileIre(bins, total, 0.95);
  const p99 = percentileIre(bins, total, 0.99);

  const shouldDecimate = opts.decimate !== false && (width > maxWidth || height > maxHeight);
  const sampledWidth = scopes.dimensions.sampledWidth;
  const sampledHeight = scopes.dimensions.sampledHeight;

  const cellCounts = new Uint32Array(9);
  const cell245 = new Uint32Array(9);
  const cell235 = new Uint32Array(9);
  const cell220 = new Uint32Array(9);
  const cellLuma = new Float64Array(9);

  for (let sy = 0; sy < sampledHeight; sy++) {
    const y = shouldDecimate ? Math.floor((sy * height) / sampledHeight) : sy;
    const gr = Math.min(2, Math.floor((sy * 3) / sampledHeight));
    const rowOff = y * width * 4;
    for (let sx = 0; sx < sampledWidth; sx++) {
      const x = shouldDecimate ? Math.floor((sx * width) / sampledWidth) : sx;
      const gc = Math.min(2, Math.floor((sx * 3) / sampledWidth));
      const gi = gr * 3 + gc;
      const idx = rowOff + x * 4;
      const luma = 0.2126 * rgba[idx]! + 0.7152 * rgba[idx + 1]! + 0.0722 * rgba[idx + 2]!;
      cellCounts[gi]!++;
      cellLuma[gi]! += luma;
      if (luma >= 220) {
        cell220[gi]!++;
        if (luma >= 235) {
          cell235[gi]!++;
          if (luma >= 245) cell245[gi]!++;
        }
      }
    }
  }

  let hotspot: LightingHotspotCell = {
    row: 0,
    col: 0,
    label: "top-left",
    rect: [0, 0, 1 / 3, 1 / 3],
    above245Pct: 0,
    above235Pct: 0,
    above220Pct: 0,
    meanLumaIre: 0,
  };
  let outerMax235Pct = 0;
  let outerMeanSum = 0;
  let centerMeanIre = 0;

  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const gi = r * 3 + c;
      const cnt = Math.max(1, cellCounts[gi]!);
      const cell: LightingHotspotCell = {
        row: r,
        col: c,
        label: cellLabel(r, c),
        rect: [c / 3, r / 3, 1 / 3, 1 / 3],
        above245Pct: round4((cell245[gi]! / cnt) * 100),
        above235Pct: round4((cell235[gi]! / cnt) * 100),
        above220Pct: round4((cell220[gi]! / cnt) * 100),
        meanLumaIre: round2((cellLuma[gi]! / cnt / 255) * 100),
      };
      if (r === 1 && c === 1) centerMeanIre = cell.meanLumaIre;
      else {
        outerMeanSum += cell.meanLumaIre;
        if (cell.above235Pct > outerMax235Pct) outerMax235Pct = cell.above235Pct;
      }

      if (
        cell.above235Pct > hotspot.above235Pct ||
        (cell.above235Pct === hotspot.above235Pct && cell.above220Pct > hotspot.above220Pct) ||
        (cell.above235Pct === hotspot.above235Pct &&
          cell.above220Pct === hotspot.above220Pct &&
          cell.meanLumaIre > hotspot.meanLumaIre)
      ) {
        hotspot = cell;
      }
    }
  }

  return {
    width,
    height,
    p05,
    p10,
    p50,
    p90,
    p95,
    p99,
    meanIre: scopes.histogram.luma.meanIre,
    spreadIre: round2(p90 - p10),
    dynamicRange: scopes.histogram.luma.dynamicRange,
    aboveWhitePct: scopes.histogram.luma.aboveWhitePct,
    above245Pct: tailPct(bins, total, 245),
    above235Pct: tailPct(bins, total, 235),
    above220Pct: tailPct(bins, total, 220),
    belowBlackPct: scopes.histogram.luma.belowBlackPct,
    hotspot,
    centerMeanIre,
    outerMeanIre: round2(outerMeanSum / 8),
    outerMax235Pct,
  };
}

function isGlareFail(m: LightingFrameMetrics): boolean {
  return (
    m.above245Pct > LIGHTING_QC.glareFailAbove245Pct ||
    m.above235Pct > LIGHTING_QC.glareFailAbove235Pct ||
    m.hotspot.above235Pct > LIGHTING_QC.glareFailCell235Pct ||
    (m.p95 > LIGHTING_QC.glareFailP95Ire && m.p99 > LIGHTING_QC.glareFailP99Ire)
  );
}

function isGlareWarn(m: LightingFrameMetrics): boolean {
  return (
    (m.above245Pct > LIGHTING_QC.glareWarnAbove245Pct &&
      m.above220Pct > LIGHTING_QC.glareWarnAbove245MinShoulder220Pct) ||
    m.above220Pct > LIGHTING_QC.glareWarnAbove220Pct ||
    m.hotspot.above220Pct > LIGHTING_QC.glareWarnCell220Pct ||
    m.p95 > LIGHTING_QC.glareWarnP95Ire
  );
}

function isCrushedFailPct(m: LightingFrameMetrics): boolean {
  return m.belowBlackPct > LIGHTING_QC.crushedFailBelowBlackPct;
}

function isCrushedFailFloor(m: LightingFrameMetrics): boolean {
  return m.p10 <= LIGHTING_QC.crushedFailP10Ire && m.p50 < LIGHTING_QC.crushedFailP50Ire;
}

function isCrushedWarn(m: LightingFrameMetrics): boolean {
  return m.belowBlackPct > LIGHTING_QC.crushedWarnBelowBlackPct;
}

function isFlatStillFail(m: LightingFrameMetrics): boolean {
  return (
    m.spreadIre < LIGHTING_QC.flatStillFailSpreadIre ||
    (m.p05 > LIGHTING_QC.flatStillMilkyP05Ire && m.spreadIre < LIGHTING_QC.flatStillMilkySpreadIre)
  );
}

function isFlatWarn(m: LightingFrameMetrics): boolean {
  return m.spreadIre < LIGHTING_QC.flatWarnSpreadIre;
}

function isLiftedDarkWarn(m: LightingFrameMetrics): boolean {
  return (
    m.p50 < LIGHTING_QC.liftedDarkP50MaxIre &&
    m.p05 > LIGHTING_QC.liftedDarkP05MinIre &&
    m.p10 > LIGHTING_QC.liftedDarkP10MinIre
  );
}

function isBgBlowoutWarn(m: LightingFrameMetrics): boolean {
  return (
    m.centerMeanIre < LIGHTING_QC.bgBlowoutCenterMaxIre &&
    m.outerMax235Pct > LIGHTING_QC.bgBlowoutOuter235Pct
  );
}

function isLowSeparationWarn(m: LightingFrameMetrics): boolean {
  return (
    Math.abs(m.centerMeanIre - m.outerMeanIre) < LIGHTING_QC.lowSepMaxDeltaIre &&
    m.spreadIre < LIGHTING_QC.lowSepMaxSpreadIre
  );
}

function isWashedPastelWarn(m: LightingFrameMetrics): boolean {
  return (
    m.p50 > LIGHTING_QC.washedPastelP50MinIre &&
    m.p05 > LIGHTING_QC.washedPastelP05MinIre
  );
}

function statusFromFindings(findings: readonly LightingFinding[]): LightingStatus {
  if (findings.some((f) => f.severity === "fail")) return "fail";
  if (findings.some((f) => f.severity === "warn")) return "warn";
  return "pass";
}

function summarizeStatus(status: LightingStatus, findings: readonly LightingFinding[]): string {
  if (!findings.length) return "ok (no glare, washout, crushed blacks, or lighting jumps)";
  const fails = findings.filter((f) => f.severity === "fail").length;
  const warns = findings.filter((f) => f.severity === "warn").length;
  const first = findings.find((f) => f.severity === "fail") ?? findings[0]!;
  return `${status === "fail" ? `${fails} fail` : "0 fail"}${warns ? `, ${warns} warn` : ""}: ${first.message}`;
}

export function evaluateLightingStill(
  m: LightingFrameMetrics,
  label = "frame",
): LightingQcResult {
  const findings: LightingFinding[] = [];

  if (isGlareFail(m)) {
    findings.push({
      kind: "blown-highlights",
      severity: "fail",
      region: m.hotspot,
      message: `${label}: blown highlights/AgX glare in ${m.hotspot.label} (above235=${m.above235Pct.toFixed(2)}%, above245=${m.above245Pct.toFixed(2)}%, cell235=${m.hotspot.above235Pct.toFixed(1)}%, p95=${m.p95.toFixed(1)}, p99=${m.p99.toFixed(1)} IRE) — replace ceiling PointLight with area light, raise bloom luminanceThreshold >= 2.5, or lower exposure`,
      metrics: {
        above245Pct: m.above245Pct,
        above235Pct: m.above235Pct,
        above220Pct: m.above220Pct,
        cell235Pct: m.hotspot.above235Pct,
        p95: m.p95,
        p99: m.p99,
      },
    });
  } else if (isGlareWarn(m)) {
    findings.push({
      kind: "blown-highlights",
      severity: "warn",
      region: m.hotspot,
      message: `${label}: milky highlight wash in ${m.hotspot.label} (above220=${m.above220Pct.toFixed(2)}%, above245=${m.above245Pct.toFixed(2)}%, cell220=${m.hotspot.above220Pct.toFixed(1)}%, p95=${m.p95.toFixed(1)} IRE) — raise bloom threshold or lower practical intensity/albedo`,
      metrics: {
        above245Pct: m.above245Pct,
        above220Pct: m.above220Pct,
        cell220Pct: m.hotspot.above220Pct,
        p95: m.p95,
      },
    });
  }

  if (isCrushedFailPct(m) || isCrushedFailFloor(m)) {
    findings.push({
      kind: "crushed-blacks",
      severity: "fail",
      message: `${label}: crushed shadows (belowBlack=${m.belowBlackPct.toFixed(2)}%, p10=${m.p10.toFixed(1)}, p50=${m.p50.toFixed(1)} IRE) — add motivated practical fill or bounce light`,
      metrics: { belowBlackPct: m.belowBlackPct, p10: m.p10, p50: m.p50 },
    });
  } else if (isCrushedWarn(m)) {
    findings.push({
      kind: "crushed-blacks",
      severity: "warn",
      message: `${label}: deep shadow clipping (belowBlack=${m.belowBlackPct.toFixed(2)}%, p10=${m.p10.toFixed(1)} IRE) — check shadow floor readability`,
      metrics: { belowBlackPct: m.belowBlackPct, p10: m.p10 },
    });
  }

  if (isFlatStillFail(m)) {
    findings.push({
      kind: "flat-contrast",
      severity: "fail",
      message: `${label}: flat/washed-out contrast (spread p90-p10=${m.spreadIre.toFixed(1)} IRE, p05=${m.p05.toFixed(1)} IRE) — lower indoor ambient/environmentIntensity and shape with directional key`,
      metrics: { spreadIre: m.spreadIre, p05: m.p05, p10: m.p10, p90: m.p90 },
    });
  } else if (isFlatWarn(m)) {
    findings.push({
      kind: "flat-contrast",
      severity: "warn",
      message: `${label}: narrow contrast range (spread p90-p10=${m.spreadIre.toFixed(1)} IRE) — increase key-to-fill contrast`,
      metrics: { spreadIre: m.spreadIre, p10: m.p10, p90: m.p90 },
    });
  }

  if (isLiftedDarkWarn(m)) {
    findings.push({
      kind: "lifted-blacks",
      severity: "warn",
      message: `${label}: muddy lifted night shadow floor (p05=${m.p05.toFixed(1)}, p10=${m.p10.toFixed(1)}, p50=${m.p50.toFixed(1)} IRE) — lower ambient/environmentIntensity and light with motivated night practicals`,
      metrics: { p05: m.p05, p10: m.p10, p50: m.p50 },
    });
  }

  if (isBgBlowoutWarn(m)) {
    findings.push({
      kind: "background-blowout",
      severity: "warn",
      region: m.hotspot,
      message: `${label}: blown outer background behind darker center subject (center=${m.centerMeanIre.toFixed(1)} IRE, outerMax235=${m.outerMax235Pct.toFixed(1)}%) — lower background exposure/emissive and separate subject with upstage key/rim`,
      metrics: { centerMeanIre: m.centerMeanIre, outerMeanIre: m.outerMeanIre, outerMax235Pct: m.outerMax235Pct },
    });
  }

  if (isLowSeparationWarn(m)) {
    findings.push({
      kind: "low-separation",
      severity: "warn",
      message: `${label}: low subject-vs-background separation (center=${m.centerMeanIre.toFixed(1)} vs outer=${m.outerMeanIre.toFixed(1)} IRE, spread=${m.spreadIre.toFixed(1)} IRE) — apply Salt & Pepper contrast (light subject against darker BG or rim separation)`,
      metrics: { centerMeanIre: m.centerMeanIre, outerMeanIre: m.outerMeanIre, spreadIre: m.spreadIre },
    });
  }

  if (isWashedPastelWarn(m)) {
    findings.push({
      kind: "washed-blacks",
      severity: "warn",
      message: `${label}: washed pastel frame missing Zone II-III dark anchor (p50=${m.p50.toFixed(1)}, p05=${m.p05.toFixed(1)} IRE) — add negative fill, lower environmentIntensity/exposure, or darken albedos`,
      metrics: { p50: m.p50, p05: m.p05 },
    });
  }

  const status = statusFromFindings(findings);
  return {
    status,
    summary: summarizeStatus(status, findings),
    findings,
    metrics: {
      frameCount: 1,
      maxAbove245Pct: m.above245Pct,
      maxAbove235Pct: m.above235Pct,
      maxAbove220Pct: m.above220Pct,
      maxCell235Pct: m.hotspot.above235Pct,
      maxCell220Pct: m.hotspot.above220Pct,
      maxP95Ire: m.p95,
      maxP99Ire: m.p99,
      maxBelowBlackPct: m.belowBlackPct,
      minSpreadIre: m.spreadIre,
      maxJumpIre: 0,
    },
  };
}

interface TimedFrame {
  t: number;
  metrics: LightingFrameMetrics;
}

interface SustainedRun {
  from: number;
  to: number;
  peak: TimedFrame;
}

function spansOverlap(aFrom: number, aTo: number, bFrom: number, bTo: number): boolean {
  return aFrom <= bTo + 1e-6 && bFrom <= aTo + 1e-6;
}

export function evaluateLightingSequence(
  entries: ReadonlyArray<TimedFrame>,
  opts: LightingSequenceOptions = {},
): LightingQcResult {
  const frames = [...entries].sort((a, b) => a.t - b.t);
  const n = frames.length;
  if (n === 0) {
    return {
      status: "pass",
      summary: "ok (0 frames)",
      findings: [],
      metrics: {
        frameCount: 0,
        maxAbove245Pct: 0,
        maxAbove235Pct: 0,
        maxAbove220Pct: 0,
        maxCell235Pct: 0,
        maxCell220Pct: 0,
        maxP95Ire: 0,
        maxP99Ire: 0,
        maxBelowBlackPct: 0,
        minSpreadIre: 0,
        maxJumpIre: 0,
      },
    };
  }

  const cuts = [...(opts.cuts ?? [])].filter((c) => Number.isFinite(c)).sort((a, b) => a - b);
  const fadeWindows = opts.fadeWindows ?? [];
  const skipStartSec = opts.skipStartSec ?? LIGHTING_QC.defaultSkipStartSec;
  const fallbackDt =
    opts.fps && opts.fps > 0
      ? 1 / opts.fps
      : n > 1
        ? Math.max(1 / 120, frames[1]!.t - frames[0]!.t)
        : 1 / 30;
  const dtAt = (i: number): number =>
    i + 1 < n ? Math.max(1e-4, frames[i + 1]!.t - frames[i]!.t) : fallbackDt;

  const inFade = (t: number): boolean =>
    t < skipStartSec - 1e-6 || fadeWindows.some(([a, b]) => t >= a - 1e-6 && t <= b + 1e-6);
  const nearCut = (t: number): boolean =>
    cuts.some((c) => Math.abs(c - t) <= LIGHTING_QC.cutIgnoreWindowSec);
  const cutBetween = (tA: number, tB: number): boolean =>
    cuts.some((c) => c > tA - 1e-6 && c <= tB + 1e-6);

  const collectRuns = (
    pred: (m: LightingFrameMetrics) => boolean,
    minSec: number,
    score: (m: LightingFrameMetrics) => number,
  ): SustainedRun[] => {
    const runs: SustainedRun[] = [];
    let i = 0;
    while (i < n) {
      if (inFade(frames[i]!.t) || !pred(frames[i]!.metrics)) {
        i++;
        continue;
      }
      let j = i;
      let peak = frames[i]!;
      let peakScore = score(peak.metrics);
      while (j + 1 < n && !inFade(frames[j + 1]!.t) && pred(frames[j + 1]!.metrics)) {
        j++;
        const s = score(frames[j]!.metrics);
        if (s > peakScore) {
          peakScore = s;
          peak = frames[j]!;
        }
      }
      const from = frames[i]!.t;
      const to = frames[j]!.t + dtAt(j);
      if (to - from >= minSec - 1e-6) {
        runs.push({ from: round2(from), to: round2(to), peak });
      }
      i = j + 1;
    }
    return runs;
  };

  const findings: LightingFinding[] = [];

  const glareFails = collectRuns(
    isGlareFail,
    LIGHTING_QC.glareFailMinSec,
    (m) => Math.max(m.hotspot.above235Pct, m.above235Pct * 4, m.above245Pct * 6),
  );
  for (const run of glareFails) {
    const m = run.peak.metrics;
    findings.push({
      kind: "blown-highlights",
      severity: "fail",
      t: run.from,
      to: run.to,
      region: m.hotspot,
      message: `${run.from.toFixed(2)}-${run.to.toFixed(2)}s: blown highlights/AgX glare in ${m.hotspot.label} (peak @ ${run.peak.t.toFixed(2)}s: above235=${m.above235Pct.toFixed(2)}%, above245=${m.above245Pct.toFixed(2)}%, cell235=${m.hotspot.above235Pct.toFixed(1)}%, p95=${m.p95.toFixed(1)}, p99=${m.p99.toFixed(1)} IRE)`,
      metrics: {
        above245Pct: m.above245Pct,
        above235Pct: m.above235Pct,
        cell235Pct: m.hotspot.above235Pct,
        p95: m.p95,
        p99: m.p99,
      },
    });
  }

  const glareWarns = collectRuns(
    isGlareWarn,
    LIGHTING_QC.glareWarnMinSec,
    (m) => Math.max(m.hotspot.above220Pct, m.above220Pct * 4, m.p95),
  );
  for (const run of glareWarns) {
    if (glareFails.some((f) => spansOverlap(f.from, f.to, run.from, run.to))) continue;
    const m = run.peak.metrics;
    findings.push({
      kind: "blown-highlights",
      severity: "warn",
      t: run.from,
      to: run.to,
      region: m.hotspot,
      message: `${run.from.toFixed(2)}-${run.to.toFixed(2)}s: milky highlight wash in ${m.hotspot.label} (peak @ ${run.peak.t.toFixed(2)}s: above220=${m.above220Pct.toFixed(2)}%, above245=${m.above245Pct.toFixed(2)}%, cell220=${m.hotspot.above220Pct.toFixed(1)}%, p95=${m.p95.toFixed(1)} IRE)`,
      metrics: {
        above245Pct: m.above245Pct,
        above220Pct: m.above220Pct,
        cell220Pct: m.hotspot.above220Pct,
        p95: m.p95,
      },
    });
  }

  const crushedFailPct = collectRuns(
    isCrushedFailPct,
    LIGHTING_QC.crushedFailMinSec,
    (m) => m.belowBlackPct,
  );
  const crushedFailFloor = collectRuns(
    isCrushedFailFloor,
    LIGHTING_QC.crushedFailFloorMinSec,
    (m) => 100 - m.p50,
  );
  const crushedFails = [...crushedFailPct];
  for (const run of crushedFailFloor) {
    if (!crushedFails.some((f) => spansOverlap(f.from, f.to, run.from, run.to))) {
      crushedFails.push(run);
    }
  }
  for (const run of crushedFails) {
    const m = run.peak.metrics;
    findings.push({
      kind: "crushed-blacks",
      severity: "fail",
      t: run.from,
      to: run.to,
      message: `${run.from.toFixed(2)}-${run.to.toFixed(2)}s: crushed shadows (peak @ ${run.peak.t.toFixed(2)}s: belowBlack=${m.belowBlackPct.toFixed(2)}%, p10=${m.p10.toFixed(1)}, p50=${m.p50.toFixed(1)} IRE)`,
      metrics: { belowBlackPct: m.belowBlackPct, p10: m.p10, p50: m.p50 },
    });
  }

  const crushedWarns = collectRuns(
    isCrushedWarn,
    LIGHTING_QC.crushedWarnMinSec,
    (m) => m.belowBlackPct,
  );
  for (const run of crushedWarns) {
    if (crushedFails.some((f) => spansOverlap(f.from, f.to, run.from, run.to))) continue;
    const m = run.peak.metrics;
    findings.push({
      kind: "crushed-blacks",
      severity: "warn",
      t: run.from,
      to: run.to,
      message: `${run.from.toFixed(2)}-${run.to.toFixed(2)}s: deep shadow clipping (peak @ ${run.peak.t.toFixed(2)}s: belowBlack=${m.belowBlackPct.toFixed(2)}%, p10=${m.p10.toFixed(1)} IRE)`,
      metrics: { belowBlackPct: m.belowBlackPct, p10: m.p10 },
    });
  }

  const flatSeqFails = collectRuns(
    (m) => m.spreadIre < LIGHTING_QC.flatSeqFailSpreadIre,
    LIGHTING_QC.flatSeqFailMinSec,
    (m) => 100 - m.spreadIre,
  );
  for (const run of flatSeqFails) {
    const m = run.peak.metrics;
    findings.push({
      kind: "flat-contrast",
      severity: "fail",
      t: run.from,
      to: run.to,
      message: `${run.from.toFixed(2)}-${run.to.toFixed(2)}s: flat/washed-out contrast (worst @ ${run.peak.t.toFixed(2)}s: spread=${m.spreadIre.toFixed(1)} IRE, p05=${m.p05.toFixed(1)} IRE)`,
      metrics: { spreadIre: m.spreadIre, p05: m.p05, p10: m.p10, p90: m.p90 },
    });
  }

  const flatSeqWarns = collectRuns(
    (m) => m.spreadIre < LIGHTING_QC.flatSeqWarnSpreadIre,
    LIGHTING_QC.flatSeqWarnMinSec,
    (m) => 100 - m.spreadIre,
  );
  for (const run of flatSeqWarns) {
    if (flatSeqFails.some((f) => spansOverlap(f.from, f.to, run.from, run.to))) continue;
    const m = run.peak.metrics;
    findings.push({
      kind: "flat-contrast",
      severity: "warn",
      t: run.from,
      to: run.to,
      message: `${run.from.toFixed(2)}-${run.to.toFixed(2)}s: narrow contrast range (worst @ ${run.peak.t.toFixed(2)}s: spread=${m.spreadIre.toFixed(1)} IRE)`,
      metrics: { spreadIre: m.spreadIre, p10: m.p10, p90: m.p90 },
    });
  }

  const eligibleSpreads = frames
    .filter(({ t }) => !inFade(t))
    .map(({ metrics }) => metrics.spreadIre)
    .sort((a, b) => a - b);
  if (eligibleSpreads.length >= 6 && flatSeqFails.length === 0) {
    const medianSpread = eligibleSpreads[Math.floor(eligibleSpreads.length / 2)]!;
    if (medianSpread < LIGHTING_QC.flatSeqFailMedianSpreadIre) {
      findings.push({
        kind: "flat-contrast",
        severity: "fail",
        t: round2(frames.find(({ t }) => !inFade(t))?.t ?? 0),
        message: `overall video is flat/washed-out (median spread p90-p10=${medianSpread.toFixed(1)} IRE < ${LIGHTING_QC.flatSeqFailMedianSpreadIre} IRE)`,
        metrics: { medianSpreadIre: medianSpread },
      });
    }
  }

  const liftedDarkWarns = collectRuns(
    isLiftedDarkWarn,
    LIGHTING_QC.liftedDarkMinSec,
    (m) => m.p10 + m.p05,
  );
  for (const run of liftedDarkWarns) {
    const m = run.peak.metrics;
    findings.push({
      kind: "lifted-blacks",
      severity: "warn",
      t: run.from,
      to: run.to,
      message: `${run.from.toFixed(2)}-${run.to.toFixed(2)}s: muddy lifted night shadow floor (worst @ ${run.peak.t.toFixed(2)}s: p05=${m.p05.toFixed(1)}, p10=${m.p10.toFixed(1)}, p50=${m.p50.toFixed(1)} IRE)`,
      metrics: { p05: m.p05, p10: m.p10, p50: m.p50 },
    });
  }

  const bgBlowoutWarns = collectRuns(
    isBgBlowoutWarn,
    LIGHTING_QC.bgBlowoutMinSec,
    (m) => m.outerMax235Pct - m.centerMeanIre,
  );
  for (const run of bgBlowoutWarns) {
    const m = run.peak.metrics;
    findings.push({
      kind: "background-blowout",
      severity: "warn",
      t: run.from,
      to: run.to,
      region: m.hotspot,
      message: `${run.from.toFixed(2)}-${run.to.toFixed(2)}s: blown outer background behind darker center subject (peak @ ${run.peak.t.toFixed(2)}s: center=${m.centerMeanIre.toFixed(1)} IRE, outerMax235=${m.outerMax235Pct.toFixed(1)}%)`,
      metrics: { centerMeanIre: m.centerMeanIre, outerMeanIre: m.outerMeanIre, outerMax235Pct: m.outerMax235Pct },
    });
  }

  const lowSepWarns = collectRuns(
    isLowSeparationWarn,
    LIGHTING_QC.lowSepMinSec,
    (m) => 100 - m.spreadIre - Math.abs(m.centerMeanIre - m.outerMeanIre),
  );
  for (const run of lowSepWarns) {
    const m = run.peak.metrics;
    findings.push({
      kind: "low-separation",
      severity: "warn",
      t: run.from,
      to: run.to,
      message: `${run.from.toFixed(2)}-${run.to.toFixed(2)}s: low subject-vs-background separation (worst @ ${run.peak.t.toFixed(2)}s: center=${m.centerMeanIre.toFixed(1)} vs outer=${m.outerMeanIre.toFixed(1)} IRE, spread=${m.spreadIre.toFixed(1)} IRE)`,
      metrics: { centerMeanIre: m.centerMeanIre, outerMeanIre: m.outerMeanIre, spreadIre: m.spreadIre },
    });
  }

  const washedPastelWarns = collectRuns(
    isWashedPastelWarn,
    LIGHTING_QC.washedPastelMinSec,
    (m) => m.p50 + m.p05,
  );
  for (const run of washedPastelWarns) {
    const m = run.peak.metrics;
    findings.push({
      kind: "washed-blacks",
      severity: "warn",
      t: run.from,
      to: run.to,
      message: `${run.from.toFixed(2)}-${run.to.toFixed(2)}s: washed pastel frame missing Zone II-III dark anchor (worst @ ${run.peak.t.toFixed(2)}s: p50=${m.p50.toFixed(1)}, p05=${m.p05.toFixed(1)} IRE)`,
      metrics: { p50: m.p50, p05: m.p05 },
    });
  }

  let maxJumpIre = 0;
  const rawJumps: Array<{ t: number; delta: number; beforeIre: number; afterIre: number }> = [];
  for (let i = 2; i < n - 2; i++) {
    const cur = frames[i]!;
    const prev = frames[i - 1]!;
    const prev2 = frames[i - 2]!;
    const next = frames[i + 1]!;
    if (inFade(cur.t) || inFade(prev.t) || nearCut(cur.t) || nearCut(prev.t)) continue;
    if (cutBetween(prev.t, cur.t)) continue;

    const singleStep = cur.metrics.meanIre - prev.metrics.meanIre;
    const absStep = Math.abs(singleStep);
    if (absStep <= LIGHTING_QC.jumpWarnIre * LIGHTING_QC.jumpStepShareMin) continue;

    const flankBefore = Math.abs(prev.metrics.meanIre - prev2.metrics.meanIre);
    const flankAfter = Math.abs(next.metrics.meanIre - cur.metrics.meanIre);
    if (
      flankBefore > absStep * LIGHTING_QC.jumpFlankMaxRatio ||
      flankAfter > absStep * LIGHTING_QC.jumpFlankMaxRatio
    ) {
      continue;
    }

    const preVals: number[] = [];
    for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
      if (inFade(frames[k]!.t) || cutBetween(frames[k]!.t, cur.t)) break;
      preVals.push(frames[k]!.metrics.meanIre);
    }
    const postVals: number[] = [];
    for (let k = i; k < Math.min(n, i + 3); k++) {
      if (inFade(frames[k]!.t) || cutBetween(prev.t, frames[k]!.t)) break;
      postVals.push(frames[k]!.metrics.meanIre);
    }
    if (preVals.length < 2 || postVals.length < 2) continue;

    const preMean = preVals.reduce((s, v) => s + v, 0) / preVals.length;
    const postMean = postVals.reduce((s, v) => s + v, 0) / postVals.length;
    const delta = postMean - preMean;
    const absDelta = Math.abs(delta);
    const allShifted = postVals.every(
      (v) => Math.sign(v - preMean) === Math.sign(delta) && Math.abs(v - preMean) >= absDelta * 0.7,
    );
    if (!allShifted || absStep < absDelta * LIGHTING_QC.jumpStepShareMin) continue;

    if (absDelta > maxJumpIre) maxJumpIre = round2(absDelta);
    if (absDelta > LIGHTING_QC.jumpWarnIre) {
      rawJumps.push({
        t: round2(cur.t),
        delta: round2(delta),
        beforeIre: round2(preMean),
        afterIre: round2(postMean),
      });
    }
  }

  const mergedJumps: typeof rawJumps = [];
  for (const j of rawJumps) {
    const last = mergedJumps.at(-1);
    if (last && j.t - last.t <= 0.25) {
      if (Math.abs(j.delta) > Math.abs(last.delta)) mergedJumps[mergedJumps.length - 1] = j;
    } else {
      mergedJumps.push(j);
    }
  }
  for (const j of mergedJumps) {
    const severity: LightingSeverity =
      Math.abs(j.delta) > LIGHTING_QC.jumpFailIre ? "fail" : "warn";
    findings.push({
      kind: "lighting-jump",
      severity,
      t: j.t,
      message: `${j.t.toFixed(2)}s: sudden intra-shot lighting jump (${j.beforeIre.toFixed(1)} -> ${j.afterIre.toFixed(1)} IRE, ${j.delta > 0 ? "+" : ""}${j.delta.toFixed(1)} IRE with no cut)`,
      metrics: { deltaIre: j.delta, beforeIre: j.beforeIre, afterIre: j.afterIre },
    });
  }

  findings.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));

  let maxAbove245Pct = 0;
  let maxAbove235Pct = 0;
  let maxAbove220Pct = 0;
  let maxCell235Pct = 0;
  let maxCell220Pct = 0;
  let maxP95Ire = 0;
  let maxP99Ire = 0;
  let maxBelowBlackPct = 0;
  let minSpreadIre = 100;
  let sawEligible = false;

  for (const { t, metrics: m } of frames) {
    if (inFade(t)) continue;
    sawEligible = true;
    if (m.above245Pct > maxAbove245Pct) maxAbove245Pct = m.above245Pct;
    if (m.above235Pct > maxAbove235Pct) maxAbove235Pct = m.above235Pct;
    if (m.above220Pct > maxAbove220Pct) maxAbove220Pct = m.above220Pct;
    if (m.hotspot.above235Pct > maxCell235Pct) maxCell235Pct = m.hotspot.above235Pct;
    if (m.hotspot.above220Pct > maxCell220Pct) maxCell220Pct = m.hotspot.above220Pct;
    if (m.p95 > maxP95Ire) maxP95Ire = m.p95;
    if (m.p99 > maxP99Ire) maxP99Ire = m.p99;
    if (m.belowBlackPct > maxBelowBlackPct) maxBelowBlackPct = m.belowBlackPct;
    if (m.spreadIre < minSpreadIre) minSpreadIre = m.spreadIre;
  }

  const status = statusFromFindings(findings);
  return {
    status,
    summary: summarizeStatus(status, findings),
    findings,
    metrics: {
      frameCount: n,
      maxAbove245Pct,
      maxAbove235Pct,
      maxAbove220Pct,
      maxCell235Pct,
      maxCell220Pct,
      maxP95Ire,
      maxP99Ire,
      maxBelowBlackPct,
      minSpreadIre: sawEligible ? minSpreadIre : 0,
      maxJumpIre,
    },
  };
}
