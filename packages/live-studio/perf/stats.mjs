export function summarize(values) {
  const nums = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (nums.length === 0) {
    return { n: 0, min: null, p50: null, p95: null, max: null, mean: null };
  }
  const sorted = [...nums].sort((a, b) => a - b);
  const quantile = (q) => {
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  };
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    n: sorted.length,
    min: +sorted[0].toFixed(3),
    p50: +quantile(0.5).toFixed(3),
    p95: +quantile(0.95).toFixed(3),
    max: +sorted[sorted.length - 1].toFixed(3),
    mean: +(sum / sorted.length).toFixed(3),
  };
}

export function pctImprovement(baseVal, curVal, direction = "lower") {
  if (
    typeof baseVal !== "number" ||
    typeof curVal !== "number" ||
    !Number.isFinite(baseVal) ||
    !Number.isFinite(curVal)
  ) {
    return null;
  }
  if (baseVal === 0) return curVal === 0 ? 0 : null;
  if (direction === "higher") {
    return +(((curVal - baseVal) / Math.abs(baseVal)) * 100).toFixed(2);
  }
  return +(((baseVal - curVal) / Math.abs(baseVal)) * 100).toFixed(2);
}

export function target90(baseVal, direction = "lower") {
  if (typeof baseVal !== "number" || !Number.isFinite(baseVal)) return null;
  if (direction === "higher") return +(baseVal * 10).toFixed(3);
  return +(baseVal * 0.1).toFixed(3);
}

export function flattenMetrics(obj, prefix = "", out = {}) {
  if (!obj || typeof obj !== "object") return out;
  if ("p50" in obj && "mean" in obj && "n" in obj) {
    out[prefix] = obj.p50 ?? obj.mean;
    if (obj.p95 !== null && obj.p95 !== undefined && obj.n > 1) {
      out[`${prefix}.p95`] = obj.p95;
    }
    return out;
  }
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "number" && Number.isFinite(v)) {
      out[key] = v;
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      flattenMetrics(v, key, out);
    }
  }
  return out;
}

const HIGHER_IS_BETTER = /(^|\.)(fps|playbackFps|offlineRenderFps|throughput)$/i;
const INFO_ONLY = /(^|\.)(n|min|max|runs|port|timestamp|commit|renderer|width|height|frames|steps|domNodes|notesCount|scrubRenderedFrames|scrubUniqueTimes|playbackRenderedFrames)$/i;

export function metricDirection(key) {
  if (INFO_ONLY.test(key)) return "info";
  if (HIGHER_IS_BETTER.test(key)) return "higher";
  return "lower";
}

export function compareMetrics(currentMetrics, baselineMetrics) {
  const curFlat = flattenMetrics(currentMetrics);
  const baseFlat = flattenMetrics(baselineMetrics);
  const rows = [];
  for (const [key, baseVal] of Object.entries(baseFlat)) {
    const dir = metricDirection(key);
    if (dir === "info") continue;
    const curVal = curFlat[key];
    rows.push({
      metric: key,
      direction: dir,
      baseline: baseVal,
      target90: target90(baseVal, dir),
      current: curVal ?? null,
      improvementPct: curVal !== undefined ? pctImprovement(baseVal, curVal, dir) : null,
    });
  }
  return rows;
}
