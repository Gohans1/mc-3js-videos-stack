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

export const median = (values) => summarize(values).p50;

export const MIN_PAIRS = 6;
export const MIN_EFFECT = 0.05;
const TAIL = 0.025;

const seeded = (seed) => {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const bootstrap = (draw, { resamples = 4000, seed = 1 } = {}) => {
  const random = seeded(seed);
  const found = Array.from({ length: resamples }, () => draw(random)).toSorted((x, y) => x - y);
  return [found[Math.floor(resamples * TAIL)], found[Math.ceil(resamples * (1 - TAIL)) - 1]];
};

const ascending = (values) => values.toSorted((x, y) => (x === y ? 0 : x - y));

const middle = (values) => {
  const sorted = ascending(values);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
};

export const medianInterval = (values) => {
  const n = values.length;
  let rank = 0,
    below = 0,
    term = 0.5 ** n;
  for (let i = 0; i < n; i++) {
    below += term;
    if (below > TAIL) break;
    rank = i + 1;
    term = (term * (n - i)) / (i + 1);
  }
  if (!rank) return null;
  const sorted = ascending(values);
  return [sorted[rank - 1], sorted[n - rank]];
};

const WALL_WORDS = ["faster", "slower"];

export const compareTimes = (a, b, words = WALL_WORDS) => {
  const ratios = [];
  for (let i = 0; i < Math.min(a.length, b.length); i++)
    if (typeof a[i] === "number" && typeof b[i] === "number" && (a[i] > 0 || b[i] > 0)) ratios.push(b[i] / a[i]);
  const n = ratios.length;
  if (!n) return { n, ratio: null, lo: null, hi: null, verdict: "not shown" };
  const [lo, hi] = medianInterval(ratios) ?? [null, null];
  const [better, worse] = words;
  let verdict = "not shown";
  if (n >= MIN_PAIRS && hi < 1 - MIN_EFFECT) verdict = better;
  if (n >= MIN_PAIRS && lo > 1 + MIN_EFFECT) verdict = worse;
  return { n, ratio: middle(ratios), lo, hi, verdict };
};

const MEASURES = {
  wall: { key: "wallMs", words: WALL_WORDS },
  cpu: { key: "cpuS", words: ["less CPU", "more CPU"] },
  lock: { key: "heldMs", words: ["less lock time", "more lock time"] },
};

export const judgeCase = ({ first, second, planned, picture }) => {
  let needsConfirm = false;
  const judged = Object.entries(MEASURES).map(([name, { key, words }]) => {
    const [better, worse] = words;
    const of = (set) => compareTimes(...set.map((rows) => rows.map((row) => row?.[key] ?? null)), words);
    const one = of(first);
    const two = second && of(second);
    const confirmed = Boolean(two) && two.n >= planned;
    const seen = one.n >= planned ? one.verdict : "not shown";
    let verdict = seen;
    if (seen === better) {
      if (picture !== "same") verdict = "not shown";
      else if (!confirmed) {
        verdict = "not shown";
        needsConfirm = true;
      } else if (two.verdict !== better) verdict = "not shown";
    }
    if (confirmed && two.verdict === worse) verdict = worse;
    return [name, { ...one, seen, verdict, confirm: two ?? null }];
  });
  return { ...Object.fromEntries(judged), needsConfirm };
};

export const weeklyHours = (cases, weights) => {
  const pairsOf = (c) => c.a.flatMap((a, i) => (a > 0 && c.b[i] > 0 ? [[a, c.b[i]]] : []));
  const weighted = cases.filter((c) => weights[c.id] > 0);
  const counted = weighted.filter((c) => pairsOf(c).length);
  const hoursOf = (sample) => {
    const sums = [0, 0];
    for (const c of counted) {
      const pairs = sample(pairsOf(c));
      const before = middle(pairs.map((pair) => pair[0]));
      const after = middle(pairs.map((pair) => pair[1]));
      sums[0] += (weights[c.id] * before) / 3600;
      sums[1] += (weights[c.id] * (c.picture === "same" ? after : Math.max(after, before))) / 3600;
    }
    return sums;
  };
  const [a, b] = hoursOf((pairs) => pairs);
  const [lo, hi] = counted.length
    ? bootstrap(
        (random) => {
          const [before, after] = hoursOf((pairs) => pairs.map(() => pairs[Math.floor(random() * pairs.length)]));
          return after / before;
        },
        { resamples: 1000 },
      )
    : [null, null];
  return {
    a: +a.toFixed(3),
    b: +b.toFixed(3),
    ratio: a ? b / a : null,
    lo,
    hi,
    counted: counted.map((c) => c.id),
    missing: weighted.filter((c) => !pairsOf(c).length).map((c) => c.id),
  };
};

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
