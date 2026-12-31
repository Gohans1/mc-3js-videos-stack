const QC_W = 96;
const QC_H = 54;
const QC_PIXELS = QC_W * QC_H;
const BLOCK_W = 16;
const BLOCK_H = 18;
const BLOCK_PIXELS = BLOCK_W * BLOCK_H;

const unwrapFrame = (entry) =>
  entry && typeof entry === "object" && "data" in entry ? entry.data : entry;

const toGray96x54 = (entry, opts = {}) => {
  const frame = unwrapFrame(entry);
  const len = frame.length;
  let w = opts.width ?? entry?.width;
  let h = opts.height ?? entry?.height;
  if (!(w > 0 && h > 0)) {
    if (len === QC_PIXELS || len === QC_PIXELS * 3 || len === QC_PIXELS * 4) {
      w = QC_W;
      h = QC_H;
    } else {
      throw new RangeError(
        `Frame length ${len} requires explicit opts.width and opts.height when not 96x54`,
      );
    }
  }
  const channels = len / (w * h);
  if (channels !== 1 && channels !== 3 && channels !== 4) {
    throw new RangeError(`Expected 1, 3, or 4 channels for ${w}x${h}, got ${len} elements`);
  }
  const out = new Float32Array(QC_PIXELS);
  if (w === QC_W && h === QC_H) {
    for (let i = 0; i < QC_PIXELS; i++) {
      if (channels === 1) {
        out[i] = frame[i];
      } else {
        const p = i * channels;
        out[i] = 0.2126 * frame[p] + 0.7152 * frame[p + 1] + 0.0722 * frame[p + 2];
      }
    }
    return out;
  }
  for (let gy = 0; gy < QC_H; gy++) {
    const sy0 = Math.floor((gy * h) / QC_H);
    const sy1 = Math.max(sy0 + 1, Math.floor(((gy + 1) * h) / QC_H));
    for (let gx = 0; gx < QC_W; gx++) {
      const sx0 = Math.floor((gx * w) / QC_W);
      const sx1 = Math.max(sx0 + 1, Math.floor(((gx + 1) * w) / QC_W));
      let sum = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const row = sy * w;
        for (let sx = sx0; sx < sx1; sx++) {
          const idx = row + sx;
          if (channels === 1) {
            sum += frame[idx];
          } else {
            const p = idx * channels;
            sum += 0.2126 * frame[p] + 0.7152 * frame[p + 1] + 0.0722 * frame[p + 2];
          }
          count++;
        }
      }
      out[gy * QC_W + gx] = sum / count;
    }
  }
  return out;
};

const blockMeanDiff = (a, b, x0, y0) => {
  let sum = 0;
  for (let y = y0; y < y0 + BLOCK_H; y++) {
    const row = y * QC_W;
    for (let x = x0; x < x0 + BLOCK_W; x++) {
      sum += Math.abs(a[row + x] - b[row + x]);
    }
  }
  return sum / BLOCK_PIXELS;
};

export function detectStrayBlockFlashes(frames, opts = {}) {
  const fps = opts.fps ?? 30;
  const maxSpan = opts.maxSpan ?? 3;
  const minJump = opts.minJump ?? 3;
  const returnRatio = opts.returnRatio ?? 0.3;
  const cuts = opts.cuts ?? [];
  const known = opts.known ?? {};
  const knownSeconds = Array.isArray(known)
    ? known.map(Number)
    : Object.keys(known).map(Number);

  const ring = [];
  const raw = [];
  for (let n = 0; n < frames.length; n++) {
    ring.push(toGray96x54(frames[n], opts));
    if (ring.length > maxSpan + 3) ring.shift();
    for (let k = 1; k <= maxSpan; k++) {
      if (ring.length < k + 2) continue;
      const a = ring.at(-k - 2);
      const b = ring.at(-k - 1);
      const y = ring.at(-2);
      const z = ring.at(-1);
      let blocks = 0;
      let maxJump = 0;
      for (let by = 0; by < 3; by++) {
        for (let bx = 0; bx < 6; bx++) {
          const x0 = bx * BLOCK_W;
          const y0 = by * BLOCK_H;
          const dIn = blockMeanDiff(a, b, x0, y0);
          const dOut = blockMeanDiff(y, z, x0, y0);
          const dAcross = blockMeanDiff(a, z, x0, y0);
          const jump = Math.min(dIn, dOut);
          if (jump >= minJump && dAcross <= returnRatio * jump) {
            blocks++;
            if (jump > maxJump) maxJump = jump;
          }
        }
      }
      if (blocks > 0) {
        const frame = n - k;
        raw.push({ frame, span: k, t: frame / fps, blocks, maxJump });
        break;
      }
    }
  }

  const filtered = raw
    .filter((hit) => {
      const isKnown = knownSeconds.some((sec) => Math.abs(sec - hit.t) < 0.06);
      if (isKnown) return false;
      const nearCut = cuts.some((c) => Math.abs(c - hit.t) <= 1.5 / fps);
      return !nearCut;
    })
    .sort((a, b) => a.frame - b.frame || b.span - a.span || b.maxJump - a.maxJump);

  const kept = [];
  let lastKeptEnd = -Infinity;
  for (const hit of filtered) {
    if (hit.frame <= lastKeptEnd) continue;
    kept.push(hit);
    lastKeptEnd = hit.frame + hit.span;
  }
  return kept;
}

export function detectRepeatLook(frames, opts = {}) {
  const fps = opts.fps ?? 30;
  const sampleStep = Math.max(1, Math.round(opts.sampleEvery ?? (opts.sampleSec ?? 2) * fps));
  const minSpacingFrames = opts.minSpacingFrames ?? (opts.minSpacingSec ?? 8) * fps;
  const minNorm = opts.minNorm ?? 40;
  const threshold = opts.threshold ?? 0.96;
  const maxRepeats = opts.maxRepeats ?? 3;

  const looks = [];
  for (let n = 0; n < frames.length; n += sampleStep) {
    const g = toGray96x54(frames[n], opts);
    const vec = new Float32Array(144);
    for (let y = 0; y < QC_H; y++) {
      const gy = (y / 6) | 0;
      const row = y * QC_W;
      for (let x = 0; x < QC_W; x++) {
        vec[gy * 16 + ((x / 6) | 0)] += g[row + x] / 36;
      }
    }
    let mean = 0;
    for (let i = 0; i < 144; i++) mean += vec[i] / 144;
    let normSq = 1e-6;
    for (let i = 0; i < 144; i++) {
      vec[i] -= mean;
      normSq += vec[i] * vec[i];
    }
    const norm = Math.sqrt(normSq);
    if (norm > minNorm) {
      for (let i = 0; i < 144; i++) vec[i] /= norm;
      looks.push([n, vec]);
    }
  }

  const dot = (a, b) => {
    let sum = 0;
    for (let i = 0; i < 144; i++) sum += a[i] * b[i];
    return sum;
  };
  const groups = [];
  for (const [frameIndex, vec] of looks) {
    const group = groups.find((x) => dot(x.v, vec) > threshold);
    if (!group) {
      groups.push({ v: vec, at: [frameIndex], last: frameIndex });
    } else {
      if (frameIndex - group.last > minSpacingFrames) group.at.push(frameIndex);
      group.last = frameIndex;
    }
  }
  return groups
    .filter((g) => g.at.length > maxRepeats)
    .map((g) => ({
      frames: g.at,
      times: g.at.map((f) => f / fps),
      count: g.at.length,
    }));
}

export function classifyShimmerVsMotion(d1, d2, opts = {}) {
  const threshold = opts.threshold ?? 1.35;
  const minDelta = opts.minDelta ?? 1e-6;
  if (d1 <= minDelta && d2 <= minDelta) {
    return { kind: "static", isShimmer: false, ratio: 1 };
  }
  if (d1 <= minDelta) {
    return { kind: "motion", isShimmer: false, ratio: Infinity };
  }
  const ratio = d2 / d1;
  const isShimmer = ratio < threshold;
  return { kind: isShimmer ? "shimmer" : "motion", isShimmer, ratio };
}

export function detectDarkDrops(frames, opts = {}) {
  const fps = opts.fps ?? 30;
  const ratio = opts.ratio ?? 0.55;
  const minNeighborLuma = opts.minNeighborLuma ?? 1;
  const cuts = opts.cuts ?? [];
  const means = new Float64Array(frames.length);
  for (let i = 0; i < frames.length; i++) {
    const entry = frames[i];
    if (typeof entry === "number") {
      means[i] = entry;
      continue;
    }
    const g = toGray96x54(entry, opts);
    let sum = 0;
    for (let p = 0; p < QC_PIXELS; p++) sum += g[p];
    means[i] = sum / QC_PIXELS;
  }

  const drops = [];
  for (let i = 1; i < frames.length - 1; i++) {
    const prev = means[i - 1];
    const cur = means[i];
    const next = means[i + 1];
    if (prev <= minNeighborLuma || next <= minNeighborLuma) continue;
    if (cur < ratio * prev && cur < ratio * next) {
      const t = i / fps;
      if (cuts.some((c) => Math.abs(c - t) <= 1.5 / fps)) continue;
      drops.push({
        frame: i,
        t,
        luma: cur,
        prevLuma: prev,
        nextLuma: next,
        ratioToPrev: cur / prev,
        ratioToNext: cur / next,
      });
    }
  }
  return drops;
}
