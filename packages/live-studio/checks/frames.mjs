export const DARK = 0.02;
export const FLASH = 0.03;
export const JUMP = 6;
export const JUMP_MIN = 0.02;
export const WOBBLE = 6 / 255;
export const SHIMMER = 0.01;
export const SHIMMER_LONG = 0.3;
export const SAME = 0.0005;
export const FROZEN_LONG = 1;

// Math.min(...xs) runs out of stack near 600 000 values in Bun (5.5 h at 30 fps)
const least = (xs) => xs.reduce((a, b) => (b < a ? b : a), Infinity);
const most = (xs) => xs.reduce((a, b) => (b > a ? b : a), -Infinity);
const luma = (f, i) => (0.2126 * f[i * 3] + 0.7152 * f[i * 3 + 1] + 0.0722 * f[i * 3 + 2]) / 255;

export function meter(w, h, mask = () => true) {
  const keep = [];
  for (let i = 0; i < w * h; i++) if (mask(i % w, Math.floor(i / w))) keep.push(i);
  const L = [],
    D = [],
    S = [];
  let z = null,
    a = null,
    b = null,
    lz = 0,
    la = 0,
    lb = 0;
  return {
    push(frame) {
      const c = new Float32Array(keep.length);
      let sum = 0,
        diff = 0,
        wob = 0;
      for (let k = 0; k < keep.length; k++) {
        c[k] = luma(frame, keep[k]);
        sum += c[k];
      }
      const lc = sum / keep.length;
      if (b)
        for (let k = 0; k < keep.length; k++) {
          diff += Math.abs(c[k] - b[k]);
          if (!z) continue;
          const d0 = a[k] - z[k] - (la - lz),
            d1 = b[k] - a[k] - (lb - la),
            d2 = c[k] - b[k] - (lc - lb);
          const back1 = b[k] - z[k] - (lb - lz),
            back2 = c[k] - a[k] - (lc - la);
          if (
            Math.min(Math.abs(d0), Math.abs(d1), Math.abs(d2)) > WOBBLE &&
            Math.sign(d0) !== Math.sign(d1) &&
            Math.sign(d1) !== Math.sign(d2) &&
            Math.abs(back1) < WOBBLE / 2 &&
            Math.abs(back2) < WOBBLE / 2
          )
            wob++;
        }
      L.push(lc);
      D.push(b ? diff / keep.length : 0);
      if (z) S[L.length - 2] = wob / keep.length;
      z = a;
      a = b;
      b = c;
      lz = la;
      la = lb;
      lb = lc;
    },
    report(fps, cuts = [], times, lastDuration) {
      const n = L.length,
        t = (i) => times?.[i] ?? i / fps,
        f = (x) => x.toFixed(2),
        faults = [];
      const duration = (i) => (i + 1 < n ? t(i + 1) - t(i) : lastDuration || 1 / fps);
      const nearCut = (i) => {
        const tolerance = times
          ? Math.min(0.075, 1.5 * Math.min(duration(i), duration(i - 1)))
          : 1.5 / fps;
        return cuts.some((c) => Math.abs(c - t(i)) <= tolerance);
      };
      const runs = (test, long, kind, say) => {
        for (let i = 0; i < n;) {
          if (!test(i)) {
            i++;
            continue;
          }
          let j = i;
          while (j + 1 < n && test(j + 1)) j++;
          const end = t(j) + duration(j);
          if (end - t(i) >= long - 1e-9)
            faults.push({ kind, t: t(i), to: kind === "FROZEN" ? end : t(j), say: say(i, j) });
          i = j + 1;
        }
      };
      runs(
        (i) => L[i] < DARK,
        0,
        "BLACK",
        (i, j) => `${j - i + 1} frame(s) with brightness ${f(least(L.slice(i, j + 1)))}`,
      );
      const flashSteps = new Set();
      for (let i = 1; i + 1 < n; i++) {
        const up = L[i] - L[i - 1],
          down = L[i + 1] - L[i];
        const localFrame = Math.max(duration(i - 1), i + 2 < n ? duration(i + 1) : 0);
        const aroundD = [...D.slice(Math.max(1, i - 5), i), ...D.slice(i + 2, i + 7)].sort(
          (x, y) => x - y,
        );
        const medD = aroundD[Math.floor(aroundD.length / 2)] ?? 0;
        const flashMin = medD >= 0.08 ? Math.max(FLASH, medD * 0.8) : FLASH;
        if (
          L[i] >= DARK &&
          duration(i) <= Math.min(0.125, 1.5 * localFrame) + 1e-9 &&
          Math.abs(up) > flashMin &&
          Math.abs(down) > flashMin &&
          Math.sign(up) !== Math.sign(down) &&
          !nearCut(i) &&
          !nearCut(i + 1)
        ) {
          faults.push({
            kind: "FLASH",
            t: t(i),
            say: `one frame ${up > 0 ? "brighter" : "darker"}: ${f(L[i - 1])} -> ${f(L[i])} -> ${f(L[i + 1])}`,
          });
          flashSteps.add(i);
          flashSteps.add(i + 1);
        }
      }
      for (let i = 1; i < n; i++) {
        if (flashSteps.has(i) || L[i] < DARK || L[i - 1] < DARK) continue;
        const around = [...D.slice(Math.max(1, i - 5), i), ...D.slice(i + 1, i + 6)].sort(
          (x, y) => x - y,
        );
        const med = around[Math.floor(around.length / 2)] ?? 0;
        if (D[i] > JUMP_MIN && D[i] > JUMP * Math.max(med, 0.002) && !nearCut(i))
          faults.push({
            kind: "JUMP",
            t: t(i),
            say: `changes ${f(D[i] * 100)}% in one frame, ${f(med * 100)}% around it`,
          });
      }
      runs(
        (i) => (S[i] ?? 0) > SHIMMER,
        SHIMMER_LONG,
        "SHIMMER",
        (i, j) =>
          `up to ${f(most(S.slice(i, j + 1)) * 100)}% of the picture flickering frame to frame`,
      );
      for (let i = 0; i < n;) {
        let j = i;
        while (j + 1 < n && D[j + 1] < SAME) j++;
        const end = t(j) + duration(j);
        if (end - t(i) >= FROZEN_LONG - 1e-9)
          faults.push({
            kind: "FROZEN",
            t: t(i),
            to: end,
            say: `the same picture for ${f(end - t(i))} s (a still the film means?)`,
          });
        i = j + 1;
      }
      faults.sort((x, y) => x.t - y.t);
      const lines = [
        `${n} frames, ${f(n ? t(n - 1) - t(0) + duration(n - 1) : 0)} s at ${fps} fps${n ? `: brightness ${f(least(L))}-${f(most(L))}` : ""}, ${cuts.length} cuts known`,
      ];
      for (const x of faults)
        lines.push(
          `  ${x.kind} ${f(x.t)}${x.to !== undefined && x.to > x.t ? `-${f(x.to)}` : ""}: ${x.say}`,
        );
      if (!faults.length) lines.push("  no black, flash, jump, shimmer or frozen frames");
      return { lines, faults, L, D, S };
    },
  };
}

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
